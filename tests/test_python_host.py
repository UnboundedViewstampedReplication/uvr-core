"""The Python `lin-kv` host as a black box: node processes driven through
their stdin/stdout JSON transport, exactly as the harness drives them.

The scripted transport stands in for the network: node processes are spawned,
the lines they emit are relayed to the node each line addresses, client
replies are collected for assertion, and `init` and lin-kv client operations
are injected. What is asserted is the host's own end of the integration: the
init handshake, the bootstrap to a serving primary, replication through the
hex-carried binary datagrams, forwarding from a backup to the primary, the
membership verbs, the operator's two signals, the state directory and the
library-selection seam.

    cargo build --features c-abi
    timeout 30 python3 -m unittest tests.test_python_host -v
"""

import json
import os
import queue
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIN_KV = ROOT / "scripts" / "lin-kv"
LIBRARY = ROOT / "target" / "debug" / (
    "libuvr.dylib" if sys.platform == "darwin" else "libuvr.so")
SCRATCH = ROOT / ".tmp" / "python_host_tests"
SCRATCH.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "scripts"))

# How long one reply may take, and how long a whole scripted cluster may
# keep serving. The bootstrap fires on the first tick (100 ms); a membership
# verb rides an era transition of `PRIMARY_TIMEOUT_TICKS` ticks each.
REPLY_TIMEOUT = 10.0
CLUSTER_TIMEOUT = 20.0
BOOT_WAIT = 0.6


class Node:
    """One spawned `lin-kv` process: lines in through `stdin`, lines out on
    `out` (parsed), the node's own diagnostics on `stderr`."""

    def __init__(self, label, directory, library=None, env=None):
        self.label = label
        self.directory = directory
        self.out = queue.Queue()
        self.stderr = queue.Queue()
        self.emitted = []
        self.lock = threading.Lock()
        environment = dict(os.environ)
        for name in ("MAELSTROM_UVR_STATE_DIR", "MAELSTROM_UVR_ADDRESS_BOOK",
                     "MAELSTROM_UVR_DUMP_DIR", "MAELSTROM_UVR_LOG"):
            environment.pop(name, None)
        environment["MAELSTROM_UVR_LOG"] = str(
            Path(directory) / f"{label}.log")
        environment.update(env or {})
        command = [sys.executable, str(LIN_KV)]
        if library is not None:
            command += ["--library", str(library)]
        self.process = subprocess.Popen(
            command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, env=environment, cwd=str(directory))
        self.readers = [
            threading.Thread(target=self._read_stdout, daemon=True),
            threading.Thread(target=self._read_stderr, daemon=True),
        ]
        for thread in self.readers:
            thread.start()

    def _read_stdout(self):
        for raw in self.process.stdout:
            text = raw.decode("utf-8", "replace").rstrip("\n")
            self.emitted.append(text)
            try:
                self.out.put(json.loads(text))
            except ValueError:
                self.out.put({"undecodable": text})

    def _read_stderr(self):
        for raw in self.process.stderr:
            self.stderr.put(raw.decode("utf-8", "replace").rstrip("\n"))

    def send(self, src, dest, body):
        """One line into the node's stdin."""
        line = json.dumps({"src": src, "dest": dest, "body": body})
        with self.lock:
            self.process.stdin.write(line.encode("utf-8") + b"\n")
            self.process.stdin.flush()

    def recv(self, timeout=REPLY_TIMEOUT):
        """The next line this node emitted, parsed."""
        return self.out.get(timeout=timeout)

    def init(self, node_id, node_ids, src=None):
        """The init handshake: the request, then `init_ok` addressed to its
        source."""
        source = node_id if src is None else src
        self.send(source, node_id, {"type": "init", "msg_id": 1,
                                    "node_id": node_id,
                                    "node_ids": list(node_ids)})
        reply = self.recv()
        assert reply.get("dest") == source, f"the init reply: {reply}"
        body = reply.get("body", {})
        assert body.get("in_reply_to") == 1, f"the init reply: {reply}"
        assert body.get("type") == "init_ok", f"the init reply: {reply}"
        return body

    def init_refusal(self, node_id, node_ids):
        """An init that must be refused, returning its error body."""
        self.send(node_id, node_id, {"type": "init", "msg_id": 1,
                                     "node_id": node_id,
                                     "node_ids": list(node_ids)})
        reply = self.recv()
        body = reply.get("body", {})
        assert body.get("in_reply_to") == 1, f"the init reply: {reply}"
        assert body.get("type") == "error", f"the init reply: {reply}"
        return body

    def wait_exit(self, timeout=REPLY_TIMEOUT):
        """The process's exit status, waiting the reply timeout for it."""
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            status = self.process.poll()
            if status is not None:
                return status
            time.sleep(0.02)
        return self.process.poll()

    def stderr_lines(self):
        """Every line the node has written to stderr so far."""
        lines = []
        while True:
            try:
                lines.append(self.stderr.get_nowait())
            except queue.Empty:
                return lines

    def kill(self):
        """A kill the way a nemesis kills: SIGKILL, the pipes closed, the
        process reaped."""
        if self.process.poll() is None:
            self.process.kill()
        self.process.wait(timeout=REPLY_TIMEOUT)
        self._close_streams()

    def stop(self):
        """Closes stdin so the node takes its EOF arm, then reaps it."""
        if self.process.poll() is None:
            try:
                self.process.stdin.close()
                self.process.wait(timeout=REPLY_TIMEOUT)
            except (OSError, subprocess.TimeoutExpired):
                self.process.kill()
                self.process.wait(timeout=REPLY_TIMEOUT)
        self._close_streams()

    def _close_streams(self):
        """Joins the reader threads at the pipe's end, then releases the
        descriptors, so no file object outlives the test."""
        for thread in self.readers:
            thread.join(timeout=1.0)
        for stream in (self.process.stdin, self.process.stdout,
                       self.process.stderr):
            if stream is None:
                continue
            try:
                stream.close()
            except OSError:
                pass

    @property
    def alive(self):
        return self.process.poll() is None

    def logfile(self):
        """The node's own diagnostic file, as text."""
        return (Path(self.directory) / f"{self.label}.log").read_text(
            encoding="utf-8")


class Cluster:
    """The scripted transport: each node's emitted lines go to the node
    each line addresses, and client-addressed lines join the shared
    collector."""

    def __init__(self, nodes, timeout=CLUSTER_TIMEOUT):
        self.nodes = list(nodes)
        self.clients = queue.Queue()
        self.deadline = time.monotonic() + timeout
        self.threads = []
        for node in self.nodes:
            thread = threading.Thread(target=self._relay, args=(node,),
                                      daemon=True)
            thread.start()
            self.threads.append(thread)

    def _relay(self, node):
        while True:
            line = node.out.get()
            if line is None:
                return
            dest = line.get("dest", "")
            if str(dest).startswith("c"):
                self.clients.put(line)
                continue
            target = next((peer for peer in self.nodes
                           if peer.label == dest), None)
            if target is None:
                continue
            if target.process.poll() is not None:
                # A dead node's lines are dropped, as a network partition
                # drops them: the sender's own stream keeps flowing.
                continue
            with target.lock:
                try:
                    target.process.stdin.write(
                        (json.dumps(line) + "\n").encode("utf-8"))
                    target.process.stdin.flush()
                except (OSError, ValueError):
                    continue

    def send(self, src, dest, body):
        """A client's request, addressed to one node of the cluster."""
        target = next(peer for peer in self.nodes if peer.label == dest)
        target.send(src, dest, body)

    def recv_client(self, timeout=None):
        """The next client reply within the cluster's deadline."""
        remaining = self.deadline - time.monotonic()
        if timeout is not None:
            remaining = min(remaining, timeout)
        assert remaining > 0, "the cluster did not serve in time"
        return self.clients.get(timeout=remaining)

    def request(self, src, dest, body, timeout=None):
        """One request and its reply, matched on `in_reply_to`."""
        self.send(src, dest, body)
        want = body.get("msg_id")
        deadline = time.monotonic() + (timeout or CLUSTER_TIMEOUT)
        while True:
            assert time.monotonic() < deadline, (
                f"no reply to {body} within the deadline")
            reply = self.recv_client(timeout=deadline - time.monotonic())
            seen = reply.get("body", {}).get("in_reply_to")
            if seen == want:
                return reply.get("body", {})

    def close(self):
        """Stops the relays."""
        for node in self.nodes:
            node.out.put(None)
        for thread in self.threads:
            thread.join(timeout=1.0)


def members_of(body):
    """The member order and weights of an echoed configuration view."""
    config = body.get("config") or {}
    return [(member["node"], member["weight"])
            for member in config.get("members", [])]


class PythonHostCase(unittest.TestCase):
    """One scratch directory and a registry of nodes to reap."""

    def setUp(self):
        self.directory = tempfile.mkdtemp(prefix="lin-kv-",
                                          dir=str(SCRATCH))
        self.nodes = []
        self.cluster = None

    def tearDown(self):
        if self.cluster is not None:
            self.cluster.close()
        for node in self.nodes:
            node.stop()
            if node.alive:
                node.kill()
        shutil.rmtree(self.directory, ignore_errors=True)

    def spawn(self, count, library=None, env=None):
        """`count` nodes, labelled `n0`.., sharing this test's directory."""
        nodes = [Node(f"n{index}", self.directory, library=library, env=env)
                 for index in range(count)]
        self.nodes.extend(nodes)
        for index, node in enumerate(nodes):
            node.init(f"n{index}", [f"n{i}" for i in range(count)])
        return nodes

    def serve(self, nodes):
        """The scripted cluster over initialised nodes, past the bootstrap
        to a serving primary."""
        self.cluster = Cluster(nodes)
        time.sleep(BOOT_WAIT)
        return self.cluster


class LinKvServes(PythonHostCase):
    """Scenario one: three nodes boot from one roster and serve lin-kv."""

    def test_init_reply_is_addressed_to_the_requesting_client(self):
        node = Node("n0", self.directory)
        self.nodes.append(node)
        node.init("n0", ["n0"], src="c0")

    def test_three_nodes_boot_and_serve_lin_kv(self):
        nodes = self.spawn(3)
        cluster = self.serve(nodes)

        written = cluster.request(
            "c1", "n0", {"type": "write", "msg_id": 2, "key": 7,
                         "value": 42})
        self.assertEqual(written.get("type"), "write_ok", written)

        # A read addressed to a backup: it forwards to the primary, the
        # write replicates through the hex-carried datagrams, and the reply
        # hops back through the forwarding node.
        read = cluster.request("c1", "n1",
                               {"type": "read", "msg_id": 3, "key": 7})
        self.assertEqual(read.get("type"), "read_ok", read)
        self.assertEqual(read.get("value"), 42, read)

        # The compare-and-set, and the read that proves it took.
        compared = cluster.request(
            "c2", "n2", {"type": "cas", "msg_id": 4, "key": 7, "from": 42,
                         "to": 5})
        self.assertEqual(compared.get("type"), "cas_ok", compared)
        reread = cluster.request("c2", "n0", {"type": "read", "msg_id": 5,
                                              "key": 7})
        self.assertEqual(reread.get("value"), 5, reread)

        # A stale compare-and-set is a definite precondition failure, so the
        # linear order the log fixed is the order the checker sees.
        stale = cluster.request(
            "c2", "n0", {"type": "cas", "msg_id": 6, "key": 7, "from": 42,
                         "to": 9})
        self.assertEqual(stale.get("type"), "error", stale)
        self.assertEqual(stale.get("code"), 22, stale)

        # A missing key is the named definite failure.
        missing = cluster.request("c3", "n0",
                                  {"type": "read", "msg_id": 7, "key": 99})
        self.assertEqual(missing.get("type"), "error", missing)
        self.assertEqual(missing.get("code"), 20, missing)

        # stdout carries the protocol and nothing else; stderr carries no
        # ordinary logs.
        for node in nodes:
            for text in node.emitted:
                json.loads(text)
            self.assertEqual(node.stderr_lines(), [],
                             f"{node.label} wrote to stderr")


class LinKvReconfiguration(PythonHostCase):
    """Scenario two: the deleted adapter test's deterministic cluster
    reconfiguration, ported: the host's pre-gate, a voter removed, the
    already-satisfied verb, and the member joined back as a learner."""

    def membership_ok(self, cluster, kind, target, msg_id):
        """One membership RPC, retried until the cluster answers
        `<kind>_ok`: a refusal is definite (the operation never entered the
        log), and a retry is also how a verb whose establishing operation is
        still in flight is driven."""
        deadline = time.monotonic() + CLUSTER_TIMEOUT
        while time.monotonic() < deadline:
            msg_id += 1
            body = cluster.request(
                "c1", "n0", {"type": kind, "msg_id": msg_id,
                             "node_id": target},
                timeout=deadline - time.monotonic())
            if body.get("type") == f"{kind}_ok":
                return body, msg_id
        self.fail(f"{kind} {target} committed within the cluster timeout")

    def test_reconfiguration_removes_and_rejoins_a_member(self):
        nodes = self.spawn(3)
        cluster = self.serve(nodes)

        # The host's pre-gate runs before the core is touched: a verb
        # naming an id outside the bench roster is a definite
        # malformed-request, answered with the configuration view.
        refused = cluster.request(
            "c1", "n0", {"type": "join", "msg_id": 2, "node_id": "n9"})
        self.assertEqual(refused.get("type"), "error", refused)
        self.assertEqual(refused.get("code"), 12, refused)
        self.assertIsInstance(refused.get("config"), dict, refused)

        msg_id = 2
        removed, msg_id = self.membership_ok(cluster, "remove", "n2", msg_id)
        self.assertNotIn("n2", [name for name, _ in members_of(removed)],
                         removed)

        # An intent the configuration already satisfies answers without
        # proposing anything.
        left, msg_id = self.membership_ok(cluster, "leave", "n2", msg_id)
        self.assertNotIn("n2", [name for name, _ in members_of(left)], left)

        joined, msg_id = self.membership_ok(cluster, "join", "n2", msg_id)
        self.assertEqual(members_of(joined),
                         [("n0", 1), ("n1", 1), ("n2", 0)], joined)

        # The removed and rejoined cluster still serves: the join appended a
        # learner, and the two voters carry the log.
        written = cluster.request(
            "c4", "n0", {"type": "write", "msg_id": msg_id + 1, "key": 3,
                         "value": 9})
        self.assertEqual(written.get("type"), "write_ok", written)
        read = cluster.request("c4", "n1",
                               {"type": "read", "msg_id": msg_id + 2,
                                "key": 3})
        self.assertEqual(read.get("value"), 9, read)

        # The era transitions the verbs rode defer and retry, which is
        # ordinary protocol weather: it belongs in the node's log, never on
        # the harness's error channel.
        for node in nodes:
            self.assertEqual(node.stderr_lines(), [],
                             f"{node.label} wrote to stderr")


class LinKvSignals(PythonHostCase):
    """Scenario three: the operator's two signals over the real state."""

    def test_sighup_reloads_and_sigusr1_dumps_the_real_state(self):
        book = Path(self.directory) / "book.json"
        book.write_text(json.dumps({"hosts": ["n0", "n1"]}),
                        encoding="utf-8")
        dump_dir = Path(self.directory) / "dumps"
        dump_dir.mkdir()
        env = {"MAELSTROM_UVR_ADDRESS_BOOK": str(book),
               "MAELSTROM_UVR_DUMP_DIR": str(dump_dir)}
        nodes = self.spawn(2, env=env)
        cluster = self.serve(nodes)

        written = cluster.request(
            "c1", "n0", {"type": "write", "msg_id": 2, "key": 7,
                         "value": 42})
        self.assertEqual(written.get("type"), "write_ok", written)

        dump_path = dump_dir / "uvr-dump-n0.json"

        # A changed, valid file replaces the held operator set whole.
        book.write_text(json.dumps({"hosts": ["n0", "n1", "n2"]}),
                        encoding="utf-8")
        os.kill(nodes[0].process.pid, signal.SIGHUP)
        time.sleep(0.3)
        os.kill(nodes[0].process.pid, signal.SIGUSR1)
        self.wait_for(dump_path)
        state = json.loads(dump_path.read_text(encoding="utf-8"))
        self.assertEqual(state.get("node"), "n0", state)
        self.assertEqual(state["address_book"]["operator"],
                         {"n0": "operator", "n1": "operator",
                          "n2": "operator"}, state)
        # The dump is the host's real state, not a placeholder.
        self.assertNotIn("commit", state, state)
        replica = state.get("replica") or {}
        self.assertIn("progress", replica, state)
        self.assertIn("journal_entries", replica, state)
        self.assertEqual(state["kv"], {"7": 42}, state)

        # A refused file keeps the set already held, whole.
        book.write_text("this is not JSON", encoding="utf-8")
        dump_path.unlink()
        os.kill(nodes[0].process.pid, signal.SIGHUP)
        time.sleep(0.3)
        os.kill(nodes[0].process.pid, signal.SIGUSR1)
        self.wait_for(dump_path)
        kept = json.loads(dump_path.read_text(encoding="utf-8"))
        self.assertEqual(kept["address_book"]["operator"],
                         {"n0": "operator", "n1": "operator",
                          "n2": "operator"}, kept)

        # The process survived both signals and still serves.
        self.assertTrue(nodes[0].alive, "the node survived the signals")
        read = cluster.request("c1", "n0",
                               {"type": "read", "msg_id": 3, "key": 7})
        self.assertEqual(read.get("value"), 42, read)
        self.assertEqual(nodes[0].stderr_lines(), [],
                         "the signals produced no ordinary diagnostics")

    def wait_for(self, path, timeout=REPLY_TIMEOUT):
        """Polls for one file the node writes."""
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if path.exists():
                return
            time.sleep(0.02)
        self.fail(f"{path} was never written")


class LinKvPersistence(PythonHostCase):
    """Scenario four: killed persisted processes restore their complete
    checkpoints under continuing identities and replay committed state."""

    def test_state_is_written_through_and_a_killed_node_rejoins(self):
        nodes = self.spawn(3, env={"MAELSTROM_UVR_STATE_DIR": self.directory})
        cluster = self.serve(nodes)

        # The first life creates the file at init, and every step writes
        # through before the effects of that step are routed.
        state_path = Path(self.directory) / "n2.uvr-state"
        self.assertTrue(state_path.exists(), "init writes the state file")
        written = cluster.request(
            "c1", "n0", {"type": "write", "msg_id": 2, "key": 7,
                         "value": 42})
        self.assertEqual(written.get("type"), "write_ok", written)
        deadline = time.monotonic() + REPLY_TIMEOUT
        record = None
        while time.monotonic() < deadline:
            record = json.loads(state_path.read_text(encoding="utf-8"))
            entries = [bytes.fromhex(entry) for entry in record["journal"]]
            if (any(b'"value":42' in entry for entry in entries)
                    and record["progress"]["applied"]
                    >= record["progress"]["committed"]):
                break
            time.sleep(0.05)
        entries = [bytes.fromhex(entry) for entry in record["journal"]]
        self.assertTrue(any(b'"value":42' in entry for entry in entries),
                        "the committed write reaches the journal in the file")
        self.assertGreaterEqual(record["progress"]["committed"], 1, record)
        self.assertGreaterEqual(record["progress"]["applied"],
                                record["progress"]["committed"], record)
        self.assertEqual(record["roster"], ["n0", "n1", "n2"], record)
        self.assertEqual(record["life"], 1, record)
        old_identity = int(record["identity"])
        # The journal is the record's single source of truth: no second copy
        # of the application state sits beside it to disagree with it.
        self.assertNotIn("kv", record, record)

        # Kill the process, then start its replacement against the same
        # state directory. The complete checkpoint continues the identity;
        # the higher transport life rejects datagrams from the dead process.
        victim = nodes[2]
        victim.kill()
        cluster.close()
        replacement = Node("n2", self.directory,
                           env={"MAELSTROM_UVR_STATE_DIR": self.directory})
        self.nodes.append(replacement)
        replacement.init("n2", ["n0", "n1", "n2"])
        cluster = Cluster([nodes[0], nodes[1], replacement])
        self.cluster = cluster

        deadline = time.monotonic() + CLUSTER_TIMEOUT
        restored = None
        while time.monotonic() < deadline:
            record = json.loads(state_path.read_text(encoding="utf-8"))
            entries = [bytes.fromhex(entry) for entry in record["journal"]]
            if (int(record["identity"]) == old_identity
                    and record["life"] == 2
                    and record["progress"]["status"] == 0
                    and record["progress"]["applied"]
                    >= record["progress"]["committed"]
                    and any(b'"value":42' in entry for entry in entries)):
                restored = record
                break
            time.sleep(0.05)
        self.assertIsNotNone(restored,
                             "the replacement did not restore and replay state")
        self.assertEqual(int(restored["identity"]), old_identity, restored)
        self.assertEqual(restored["life"], 2, restored)

        # The rejoined node serves through the same public client path.
        reread = cluster.request(
            "c5", "n2", {"type": "read", "msg_id": 9, "key": 7},
            timeout=CLUSTER_TIMEOUT)
        self.assertEqual(reread.get("type"), "read_ok", reread)
        self.assertEqual(reread.get("value"), 42, reread)
        again = cluster.request(
            "c5", "n2", {"type": "write", "msg_id": 10, "key": 8,
                         "value": 64},
            timeout=CLUSTER_TIMEOUT)
        self.assertEqual(again.get("type"), "write_ok", again)

    def test_all_nodes_restore_persisted_checkpoints(self):
        nodes = self.spawn(3, env={"MAELSTROM_UVR_STATE_DIR": self.directory})
        cluster = self.serve(nodes)

        written = cluster.request(
            "c1", "n0", {"type": "write", "msg_id": 2, "key": 7,
                          "value": 42})
        self.assertEqual(written.get("type"), "write_ok", written)
        state_paths = [Path(self.directory) / f"n{index}.uvr-state"
                       for index in range(3)]
        deadline = time.monotonic() + REPLY_TIMEOUT
        records = None
        while time.monotonic() < deadline:
            records = [json.loads(path.read_text(encoding="utf-8"))
                       for path in state_paths]
            if all(any(b'"value":42' in bytes.fromhex(entry)
                       for entry in record["journal"])
                   and record["progress"]["applied"]
                   >= record["progress"]["committed"]
                   for record in records):
                break
            time.sleep(0.05)
        self.assertIsNotNone(records)
        for record in records:
            self.assertTrue(any(b'"value":42' in bytes.fromhex(entry)
                                for entry in record["journal"]), record)
            self.assertGreaterEqual(record["progress"]["applied"],
                                    record["progress"]["committed"], record)
        identities = [int(record["identity"]) for record in records]

        for node in nodes:
            node.kill()
        cluster.close()
        replacements = [Node(f"n{index}", self.directory,
                             env={"MAELSTROM_UVR_STATE_DIR": self.directory})
                        for index in range(3)]
        self.nodes.extend(replacements)
        for index, node in enumerate(replacements):
            node.init(f"n{index}", ["n0", "n1", "n2"])
        cluster = Cluster(replacements)
        self.cluster = cluster

        deadline = time.monotonic() + CLUSTER_TIMEOUT
        msg_id = 10
        last = None
        while time.monotonic() < deadline:
            msg_id += 1
            try:
                last = cluster.request(
                    "c2", "n0", {"type": "write", "msg_id": msg_id,
                                  "key": 8, "value": 64},
                    timeout=min(1.0, deadline - time.monotonic()))
            except AssertionError:
                time.sleep(0.05)
                continue
            if last.get("type") == "write_ok":
                break
            time.sleep(0.05)
        self.assertEqual((last or {}).get("type"), "write_ok", last)

        preserved = cluster.request(
            "c2", "n1", {"type": "read", "msg_id": msg_id + 1, "key": 7},
            timeout=CLUSTER_TIMEOUT)
        self.assertEqual(preserved.get("type"), "read_ok", preserved)
        self.assertEqual(preserved.get("value"), 42, preserved)

        deadline = time.monotonic() + REPLY_TIMEOUT
        for path, identity in zip(state_paths, identities):
            while time.monotonic() < deadline:
                record = json.loads(path.read_text(encoding="utf-8"))
                if (int(record["identity"]) == identity
                        and record["life"] == 2
                        and record["progress"]["status"] == 0):
                    break
                time.sleep(0.05)
            self.assertEqual(int(record["identity"]), identity, record)
            self.assertEqual(record["life"], 2, record)
            self.assertEqual(record["progress"]["status"], 0, record)


class LinKvLibrarySelection(PythonHostCase):
    """Scenario five: the library named on the command line runs the same
    host."""

    def test_an_explicit_library_path_serves_the_same_traffic(self):
        self.assertTrue(LIBRARY.exists(),
                        f"build the library first: {LIBRARY}")
        nodes = self.spawn(2, library=LIBRARY)
        cluster = self.serve(nodes)
        written = cluster.request(
            "c1", "n0", {"type": "write", "msg_id": 2, "key": 3,
                         "value": 9})
        self.assertEqual(written.get("type"), "write_ok", written)
        read = cluster.request("c1", "n1",
                               {"type": "read", "msg_id": 3, "key": 3})
        self.assertEqual(read.get("value"), 9, read)
        for node in nodes:
            self.assertEqual(node.stderr_lines(), [],
                             f"{node.label} wrote to stderr")


class LinKvStartupRefusal(PythonHostCase):
    """Scenario six: an invalid address book at startup is an ordinary
    refusal — one line in the node's log, naming the reason and the file,
    and no line on the harness's error channel, which crash-class lines
    alone occupy."""

    def test_an_invalid_address_book_is_refused_in_the_log(self):
        book = Path(self.directory) / "book.json"
        book.write_text("this is not JSON", encoding="utf-8")
        nodes = self.spawn(1, env={"MAELSTROM_UVR_ADDRESS_BOOK": str(book)})
        node = nodes[0]

        # The refusal fires while the process starts, before `init` opens
        # the log, and it is still a line of that log once init has run.
        time.sleep(0.2)
        self.assertEqual(node.stderr_lines(), [],
                         "an ordinary refusal is never on stderr")
        log = node.logfile()
        self.assertIn("address book", log, log)
        self.assertIn(str(book), log, log)


if __name__ == "__main__":
    unittest.main()
