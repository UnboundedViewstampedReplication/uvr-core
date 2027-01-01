"""The line pump's operator surface: both signals against this wrapper's own
dummy state, in one deterministic run with no Maelstrom harness and no
nemesis."""

import ctypes
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "scripts" / "maelstrom_driver.py"
SUFFIX = "dylib" if sys.platform == "darwin" else "so"
LIBRARY = ROOT / "target" / "debug" / f"libuvr.{SUFFIX}"
DUMP = "uvr-dump-n0.json"
REFUSAL = "maelstrom_driver:"
WAIT = 10.0
INIT = json.dumps({
    "src": "c1",
    "dest": "n0",
    "body": {
        "type": "init",
        "msg_id": 1,
        "node_id": "n0",
        "node_ids": ["n0", "n1"],
        "cluster": "lin-kv",
    },
}) + "\n"


def launcher_present():
    """Whether the built library exports the host launcher's line seam."""
    try:
        library = ctypes.CDLL(str(LIBRARY))
        library.uvr_host_line
    except (OSError, AttributeError):
        return False
    return True


def wait_for(predicate, deadline=WAIT):
    """Polls until the predicate holds; False when the deadline passes."""
    limit = time.monotonic() + deadline
    while True:
        if predicate():
            return True
        if time.monotonic() >= limit:
            return False
        time.sleep(0.02)


class OperatorSurfaceTests(unittest.TestCase):
    """One wrapper run: init, a dump of the startup book, a control dump
    after the file changed but before any signal, the reload, then EOF.
    The scenario runs once in `setUpClass`; the tests read what it left."""

    @classmethod
    def setUpClass(cls):
        if not launcher_present():
            raise AssertionError(
                f"{LIBRARY} exports no host launcher: build it with"
                " `cargo build --features c-abi,maelstrom`"
            )
        cls.scratch = tempfile.TemporaryDirectory(prefix="maelstrom-driver-")
        cls.addClassCleanup(cls.scratch.cleanup)
        cls.tmp = Path(cls.scratch.name)
        cls.book = cls.tmp / "hosts.json"
        cls.dump = cls.tmp / DUMP
        cls.wire = cls.tmp / "wire.jsonl"
        cls.log = cls.tmp / "node.log"
        cls.book.write_text(json.dumps({"hosts": ["n0", "n1"]}), encoding="utf-8")
        environment = dict(os.environ)
        for name in (
            "MAELSTROM_UVR_STATE_DIR",
            "MAELSTROM_UVR_DUMP_DIR",
            "MAELSTROM_UVR_TRACE",
        ):
            environment.pop(name, None)
        environment["MAELSTROM_UVR_ADDRESS_BOOK"] = str(cls.book)
        environment["UVR_C_ABI"] = "1"
        with cls.wire.open("w") as output, cls.log.open("w") as errors:
            cls.process = subprocess.Popen(
                [sys.executable, str(DRIVER), str(LIBRARY), "--name", "n0"],
                cwd=cls.tmp,
                env=environment,
                stdin=subprocess.PIPE,
                stdout=output,
                stderr=errors,
                text=True,
            )
        cls.addClassCleanup(cls._halt)
        try:
            cls.process.stdin.write(INIT)
            cls.process.stdin.flush()
        except OSError as reason:
            raise AssertionError(
                f"the wrapper stopped before the first line ({reason}): "
                + cls.log.read_text(encoding="utf-8")
            ) from None
        if not wait_for(lambda: "init_ok" in cls.wire.read_text(encoding="utf-8")):
            raise AssertionError(
                "the pump never fed the launcher: "
                + cls.log.read_text(encoding="utf-8")
            )
        cls.startup = cls._dump_once()
        cls.book.write_text(
            json.dumps({"hosts": ["n0", "n1", "n2"]}), encoding="utf-8"
        )
        cls.unsignalled = cls._dump_once()
        os.kill(cls.process.pid, signal.SIGHUP)
        cls.reloaded = cls.startup
        deadline = time.monotonic() + WAIT
        while "n2" not in cls.reloaded["address_book"] and time.monotonic() < deadline:
            cls.reloaded = cls._dump_once()
        cls.process.stdin.close()
        cls.process.wait(timeout=WAIT)

    @classmethod
    def _halt(cls):
        process = getattr(cls, "process", None)
        if process is not None and process.poll() is None:
            process.kill()
            process.wait(timeout=WAIT)

    @classmethod
    def _fingerprint(cls):
        """The dump as it stands now, `None` before the first one exists."""
        if not cls.dump.exists():
            return None
        stat = cls.dump.stat()
        return (stat.st_mtime_ns, cls.dump.read_text(encoding="utf-8"))

    @classmethod
    def _dump_once(cls):
        """SIGUSR1, then the dump the polling loop wrote whole."""
        before = cls._fingerprint()
        os.kill(cls.process.pid, signal.SIGUSR1)
        wait_for(lambda: cls._fingerprint() != before, deadline=2.0)
        return json.loads(cls.dump.read_text(encoding="utf-8"))

    def test_the_pump_feeds_every_line_to_the_launcher(self):
        lines = self.wire.read_text(encoding="utf-8").splitlines()
        self.assertTrue(lines, "the launcher answered nothing")
        self.assertEqual(json.loads(lines[0])["body"]["type"], "init_ok")

    def test_the_dump_holds_the_wrappers_state(self):
        self.assertEqual(self.startup["node"], "n0")
        self.assertEqual(
            self.startup["address_book"], {"n0": "operator", "n1": "operator"}
        )
        self.assertEqual(self.startup["commit"], "unconnected")

    def test_the_map_follows_the_file_only_after_the_signal(self):
        self.assertEqual(
            self.unsignalled["address_book"],
            {"n0": "operator", "n1": "operator"},
            "a rewritten file with no signal changed the map",
        )
        self.assertEqual(
            self.reloaded["address_book"],
            {"n0": "operator", "n1": "operator", "n2": "operator"},
        )

    def test_the_dump_file_is_named_by_the_node(self):
        self.assertEqual(
            sorted(path.name for path in self.tmp.glob("uvr-dump-*")), [DUMP]
        )

    def test_the_wrapper_wrote_nothing_to_stderr(self):
        self.assertEqual(self.log.read_text(encoding="utf-8"), "")

    def test_eof_stops_the_process_cleanly(self):
        self.assertEqual(
            self.process.returncode, 0, self.log.read_text(encoding="utf-8")
        )


if __name__ == "__main__":
    unittest.main()
