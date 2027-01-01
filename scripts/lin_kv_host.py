#!/usr/bin/env python3
"""The `lin-kv` node: the application and the host obligations, in Python,
over the replica C ABI (`include/uvr.h`, `scripts/uvr_replica_ffi.py`).

Python owns everything a host owns and the library owns nothing of it: the
lin-kv application and its deterministic key-value semantics, the Maelstrom
JSON protocol on stdin and stdout, the identity mapping between Maelstrom
node names and the replica's 128-bit identities, the address book, routing of
released effects, the clock and its timeouts, persistence, the operator's two
signals and the node's observability. The library provides the sans-I/O
replica: `uvr_replica_provision`, `uvr_replica_step` and the effect queue,
plus the Planner's `uvr_plan` and the observations (`uvr_replica_progress`,
`uvr_replica_config_json`, `uvr_replica_journal`). No host obligation is
pushed back into Rust.

The library is named on the command line: `--library rust` is the default and
resolves `target/debug/libuvr.{dylib,so}`, any other value is a path to a
built library. That is the seam a second backend plugs into; no backend other
than the Rust one is available today.

Two host duties the deleted Rust host performed are not ported, each
because the seam cannot express them rather than because they were skipped:

  - retransmission of unacknowledged proposals. The host would have to read
    each peer datagram's tag and slot to know what it proposed and who
    acknowledged it, and the C ABI hands the host opaque message bytes with
    no decoding entry. The wire codec is the library's, not the host's.
  - the runtime-overlap kernel's gate and collector at an era boundary. The
    kernel opens only from a pivot a reconfiguration records, and
    `uvr_replica_step` carries `pivot: None` for every reconfigure input, so
    no boundary is ever derived and the collector never opens.

Stdout carries the protocol and nothing else. The node's ordinary diagnostics
go to the file `MAELSTROM_UVR_LOG` names, one line per event with the node's
name leading; an unset switch discards them and a path that cannot be opened
refuses the start. Ordinary refusals of this host, a refused address book
among them, are lines of that log, startup ones included. Stderr carries only
a refusal to start, a failed write-through and an unhandled failure: a
crash, a violation or an invariant breach, never a log.

Standard library only.
"""

import argparse
import json
import os
import selectors
import struct
import sys
import time

import operator_surface
import uvr_replica_ffi as ffi
from lin_kv_store import Store, StoreError, applied_operations

# One Maelstrom clock tick is 100 ms; every timeout is counted in ticks
# (`docs/architecture.md` S4).
TICK_SECONDS = 0.1
# Heartbeats suppress replica timeouts: a backup suspects a silent primary
# after this many ticks. Host policy, uniform across the cluster.
PRIMARY_TIMEOUT_TICKS = 25

# Maelstrom error codes this host answers with (`src/maelstrom-host/proto.rs`
# at the deletion, the `error` module).
TEMPORARILY_UNAVAILABLE = 11
MALFORMED_REQUEST = 12
KEY_DOES_NOT_EXIST = 20
PRECONDITION_FAILED = 22

# The environment this host reads, by the names the documents give them.
LOG_SWITCH = "MAELSTROM_UVR_LOG"
STATE_DIR = "MAELSTROM_UVR_STATE_DIR"

# The membership verbs the public surface accepts.
MEMBERSHIP_VERBS = ("join", "add", "promote", "demote", "remove", "leave",
                    "move")

# The wire discriminants of `SystemOperation` (`src/configuration-model.rs`),
# as the Planner's plan carries them.
INCREMENT, DECREMENT, DOUBLE, HALVE, JOIN, LEAVE, NOMINATE = (
    3, 4, 5, 6, 7, 8, 10)
# The reconfigure input's own encoding admits four of them
# (`src/c-abi-seam.rs`, `decode_system_operation`).
RECONFIGURE_KINDS = (INCREMENT, DECREMENT, JOIN, LEAVE)

# The Planner's statuses (`docs/solver-c-abi.md`).
(SOLVE_OK, SOLVE_NO_PLAN, SOLVE_MALFORMED, SOLVE_REFUSED, SOLVE_TOO_SMALL,
 SOLVE_PANICKED) = range(6)
SOLVE_NAMES = {
    SOLVE_OK: "UVR_SOLVE_OK",
    SOLVE_NO_PLAN: "UVR_SOLVE_NO_PLAN",
    SOLVE_MALFORMED: "UVR_SOLVE_MALFORMED",
    SOLVE_REFUSED: "UVR_SOLVE_REFUSED",
    SOLVE_TOO_SMALL: "UVR_SOLVE_TOO_SMALL",
    SOLVE_PANICKED: "UVR_SOLVE_PANICKED",
}

# The two plan refusals that mean "the cluster is mid-transition": the
# operation stays queued and the next ready flush proposes it, exactly as the
# deleted host treated them. The C ABI reports a refusal as its text, so the
# names are matched in that text.
OUTSTANDING = ("EraTransitionOutstanding", "ReconfigureOutstanding")

GENESIS_OFFSET = 0x6C62_272E_85BB_3AF6_7F53_7C4E_19A2_8D31
GENESIS_PRIME = 0x0000_0000_0100_0000_0000_0000_0000_01B3
U128 = (1 << 128) - 1


class StepRefusal(Exception):
    """A refused `uvr_replica_step`, with the seam's own reason text."""

    def __init__(self, status, reason):
        super().__init__(reason)
        self.status = status
        self.reason = reason


def genesis(roster, index):
    """The deterministic genesis identity every process in a run derives for
    roster position `index`: a fixed-offset multiply-xor hash over the
    protocol's own seed, the sorted names and the position
    (`docs/uvr-io-obligations.md`, the boot-gate chapter §5)."""
    seed = b"uvr-maelstrom-genesis\0"
    seed += b"".join(name.encode("utf-8") for name in roster)
    seed += index.to_bytes(8, "little")
    value = GENESIS_OFFSET
    for byte in seed:
        value ^= byte
        value = (value * GENESIS_PRIME) & U128
    return 1 if value == 0 else value


def client_number(src):
    """A Maelstrom client name such as `c7` into `7`; the number is the high
    word of the operation identity (`docs/architecture.md` B2)."""
    if not isinstance(src, str) or not src.startswith("c"):
        return None
    try:
        return int(src[1:])
    except ValueError:
        return None


def canonical(value):
    """One value as the canonical JSON text the key-value store keys on:
    sorted members, no insignificant whitespace."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


class Kv:
    """The replicated lin-kv service: deterministic, so every replica
    executing the same committed entry produces byte-identical output, and
    replay-safe, so re-executing a prefix converges to the same state."""

    def __init__(self):
        self.entries = {}

    def execute(self, operation, payload):
        """One committed entry against the service, answered as the
        response body the client sees. The envelope is cross-checked against
        the payload, so a mismatched envelope cannot execute silently."""
        client_id, request_num = operation
        try:
            request = json.loads(payload)
        except ValueError as reason:
            return failed(client_id, request_num,
                          TEMPORARILY_UNAVAILABLE, f"undecodable payload: {reason}")
        if not isinstance(request, dict) or (
            request.get("client_id"), request.get("request_num")
        ) != (client_id, request_num):
            return failed(client_id, request_num, TEMPORARILY_UNAVAILABLE,
                          "replication envelope does not match payload")
        kind = request.get("op")
        key = canonical(request.get("key"))
        if kind == "read":
            if key in self.entries:
                return {"type": "read_ok", "value": self.entries[key]}
            return failed(client_id, request_num, KEY_DOES_NOT_EXIST,
                          "key does not exist")
        if kind == "write":
            self.entries[key] = request.get("value")
            return {"type": "write_ok"}
        if kind == "cas":
            if key not in self.entries:
                return failed(client_id, request_num, KEY_DOES_NOT_EXIST,
                              "key does not exist")
            current = self.entries[key]
            if current == request.get("from"):
                self.entries[key] = request.get("to")
                return {"type": "cas_ok"}
            return failed(client_id, request_num, PRECONDITION_FAILED,
                          f"expected {canonical(request.get('from'))},"
                          f" but had {canonical(current)}")
        return failed(client_id, request_num, TEMPORARILY_UNAVAILABLE,
                      f"undecodable payload: unsupported op {kind!r}")


def failed(client_id, request_num, code, text):
    """The definite-failure body for one operation."""
    return {"type": "error", "code": code, "text": text}


class Log:
    """The node's ordinary diagnostics: one line per event, the node's name
    leading, appended to the file `MAELSTROM_UVR_LOG` names. An unset switch
    discards them; a path that cannot be opened refuses the start. A line
    written before the start opens the file, a startup refusal among them,
    is held and written when it does.

    Crash-class lines are not this channel's: a refusal to start, a failed
    write-through and an unhandled failure leave on the process's standard
    error, the descriptor the harness reads, which the node never
    redirects."""

    def __init__(self, path):
        self.path = path or ""
        self.node = ""
        self.handle = None
        self.pending = []

    def start(self, node):
        """Opens the switch's file under the node's name and writes the
        lines held before it. Raises `OSError` when the path cannot be
        opened."""
        self.node = node
        if not self.path:
            return
        self.handle = open(self.path, "a", encoding="utf-8")
        held, self.pending = self.pending, []
        for channel, text in held:
            self.line(channel, text)

    def line(self, channel, text):
        """One diagnostic line, discarded when the switch names no file;
        held until the start opens the file when the switch names one that
        is not open yet."""
        if not self.path:
            return
        if self.handle is None:
            self.pending.append((channel, text))
            return
        self.handle.write(f"{self.node} {channel}: {text}\n")
        self.handle.flush()

    def crash(self, text):
        """One crash-class line on standard error, the descriptor the
        harness reads."""
        print(text, file=sys.stderr)


class Identity:
    """Maps Maelstrom node names to the replica's 128-bit identities and
    back. The name is fixed across lives. A restored checkpoint continues the
    identity and advances the transport life; the table also retains older
    identities learned from configuration history (`docs/architecture.md` G2):
    a seat's one name resolves every identity that seat has held."""

    def __init__(self, roster):
        self.roster = list(roster)
        self.systems = {name: index + 1
                        for index, name in enumerate(self.roster)}
        self.current = {}
        self.lives = {}
        self.known = {}
        self.identity_lives = {}

    @staticmethod
    def system(index):
        """The system identifier of roster position `index`: positions are
        host identifiers, one-based and never zero."""
        return index + 1

    def attributed(self, name):
        """The identity this host attributes to a peer's name: the life the
        name currently holds, else any life the name's system has held."""
        if name in self.current:
            return self.current[name]
        if name not in self.roster:
            return None
        system = self.systems[name]
        for identity, held in self.known.items():
            if held == system:
                return identity
        return None

    def learn(self, name, identity, life):
        """Attributes one transport life to a roster name. A later life
        replaces the name's current identity; an earlier life, or a
        conflicting identity at the same life, is stale and refused."""
        if name not in self.roster or not 0 < identity < 1 << 128:
            return False
        if not isinstance(life, int) or isinstance(life, bool) or life < 1:
            return False
        current = self.current.get(name)
        current_life = self.lives.get(name, 0)
        if life < current_life:
            return False
        if life == current_life and current is not None and current != identity:
            return False
        self.current[name] = identity
        self.lives[name] = life
        self.known[identity] = self.systems[name]
        self.identity_lives[identity] = life
        return True

    def string_of(self, identity):
        """The roster seat an identity resolves to, or `None` for an
        identity outside the roster's reach (the transport drops it)."""
        for name, current in self.current.items():
            if current == identity and name in self.roster:
                return name
        system = self.known.get(identity)
        if system is None:
            return None
        for name in self.roster:
            if self.systems.get(name) == system:
                return name
        return None

    def system_of(self, identity):
        """The system an identity belongs to, or `None`."""
        if identity in self.known:
            return self.known[identity]
        for name, current in self.current.items():
            if current == identity:
                return self.systems.get(name)
        return None

    def observe(self, members, learned):
        """Reconstructs the transport attribution of configured peers from
        the replicated system-to-identity association, recording the names
        learned on the way (`docs/uvr-protocols.md`, the reincarnation
        chapter §6)."""
        for member in members:
            system = int(member["system"])
            identity = int(member["node"])
            self.known.setdefault(identity, system)
            name = self.string_of(identity)
            if name is not None:
                learned.add(name)
            for seat in self.roster:
                if self.systems.get(seat) == system:
                    life = self.identity_lives.setdefault(
                        identity, self.lives.get(seat, 1))
                    if life >= self.lives.get(seat, 0):
                        self.current[seat] = identity
                        self.lives[seat] = life
                    break


def encode_member(system, identity, weight):
    """One configuration member: host identifier, identity, weight, each
    fixed-width and big-endian (`docs/solver-c-abi.md`, byte layout)."""
    return (system.to_bytes(16, "big") + identity.to_bytes(16, "big")
            + struct.pack(">I", weight))


def encode_configuration(era, members):
    """A configuration: era, member count, members in succession order."""
    return (struct.pack(">II", era, len(members))
            + b"".join(members))


def encode_intent(kind, *fields):
    """One intent: its kind byte followed by what the kind names."""
    return bytes([kind]) + b"".join(fields)


def decode_operations(data, offset=0):
    """The operations of one operation list, as `(kind, fields)` with
    integer fields; returns them and the offset after the list."""
    (count,) = struct.unpack_from(">I", data, offset)
    offset += 4
    operations = []
    for _ in range(count):
        kind = data[offset]
        offset += 1
        fields = []
        if kind in (INCREMENT, DECREMENT, LEAVE):
            (value,) = struct.unpack_from(">16s", data, offset)
            offset += 16
            fields = [int.from_bytes(value, "big")]
        elif kind == JOIN:
            host, node, position = struct.unpack_from(">16s16sI", data, offset)
            offset += 36
            fields = [int.from_bytes(host, "big"),
                      int.from_bytes(node, "big"), position]
        elif kind == NOMINATE:
            fields = list(struct.unpack_from(">II", data, offset))
            offset += 8
        operations.append((kind, fields))
    return operations, offset


def fold_members(members, operations):
    """The membership an operation list reaches, in configuration order:
    `(identity, weight)` pairs, the fold's own reading of the path."""
    folded = list(members)
    for kind, fields in operations:
        if kind in (INCREMENT, DECREMENT):
            identity, = fields
            delta = 1 if kind == INCREMENT else -1
            folded = [(node, weight + delta if node == identity else weight)
                      for node, weight in folded]
        elif kind == JOIN:
            _host, node, position = fields
            folded.insert(position, (node, 0))
        elif kind == LEAVE:
            identity, = fields
            folded = [(node, weight) for node, weight in folded
                      if node != identity]
    return folded


def encode_reconfigure(operation):
    """One plan operation as the reconfigure input's payload, or `None`
    when the input's own encoding cannot carry the operation."""
    kind, fields = operation
    if kind == INCREMENT:
        return f"increment;{fields[0]}".encode("ascii")
    if kind == DECREMENT:
        return f"decrement;{fields[0]}".encode("ascii")
    if kind == LEAVE:
        return f"leave;{fields[0]}".encode("ascii")
    if kind == JOIN:
        host, node, position = fields
        return f"join;{host};{node};{position}".encode("ascii")
    return None


class LinKvSurface(operator_surface.OperatorSurface):
    """The operator's file and two signals over this host's own state: the
    handlers still record only, the pump's loop still performs, and the dump
    is the host's real state rather than a placeholder."""

    runner = None

    def state(self):
        """The host's state whole, as the dump writes it."""
        if self.runner is None:
            return super().state()
        return self.runner.dump_state()


class NodeRunner:
    """One node's host state and message handlers: the application, the
    protocol, the identity table, routing, the clock and persistence."""

    def __init__(self, api, log, surface):
        self.api = api
        self.log = log
        self.surface = surface
        self.id = ""
        # The identity table starts empty, exactly as a node that has not
        # been initialised has an empty roster: every pre-gate refuses.
        self.identity = Identity([])
        self.replica = None
        self.kv = Kv()
        self.next_msg_id = 0
        self.tick = 0
        self.life = 0
        # `(client_id, request_num)` of an in-flight operation -> where its
        # answer goes; the core returns the pair on the apply effect.
        self.waiting = {}
        # Membership verbs accepted but not yet answered.
        self.pending = []
        # The Planner's plan in flight: the operations still to propose.
        self.plan_queue = []
        # Names learned from peer traffic since startup.
        self.learned = set()
        self.store = None

    # -- the clock and the core ------------------------------------------

    def step(self, kind, **keywords):
        """One input through the seam, then the write-through barrier, then
        the effects that input released. Raises `StepRefusal` when the seam
        refuses the input."""
        if self.replica is None:
            return []
        self.tick += 1
        try:
            self.replica.step(kind, tick=self.tick, **keywords)
        except ffi.UvrStepError as error:
            reason = self.replica.last_refusal()
            raise StepRefusal(error.status,
                              reason or f"status {error.status}") from error
        try:
            self.persist()
        except StoreError as reason:
            self.die(str(reason))
        return self.drain()

    def drain(self):
        """The effects the seam owes, copied out of the C-owned buffers
        before they are released."""
        effects = []
        while True:
            effect = self.replica.next_effect()
            if effect is None:
                break
            with effect:
                if effect.kind == ffi.UVR_SEND:
                    effects.append(("send", effect.to, bytes(effect.message)))
                elif effect.kind == ffi.UVR_APPLY:
                    operation = effect.operation_id
                    effects.append((
                        "apply", effect.slot,
                        (int(operation.msb), int(operation.lsb)),
                        bytes(effect.payload),
                    ))
        return effects

    def drive(self, kind, **keywords):
        """Steps the core and routes what it releases. A refusal here is
        normal protocol weather and is dropped into the node's log."""
        try:
            effects = self.step(kind, **keywords)
        except StepRefusal as reason:
            self.log.line("core", f"input refused: {reason.reason}")
            return []
        self.route(effects)
        return effects

    def leads(self):
        """Whether this node is the normal primary of its current view: the
        only node a client operation may be proposed to."""
        if self.replica is None:
            return False
        return bool(self.api.uvr_replica_is_primary(self.replica.handle))

    def primary_identity(self):
        """The current view's primary identity, or zero."""
        if self.replica is None:
            return 0
        return self.api.uvr_replica_primary(self.replica.handle)

    def primary_name(self):
        """The current view's primary as a Maelstrom name, or `None`."""
        identity = self.primary_identity()
        if not identity or self.identity is None:
            return None
        return self.identity.string_of(identity)

    def progress(self):
        """The replica's progress snapshot."""
        return self.replica.progress()

    def config_records(self):
        """The configuration history as its records, oldest first."""
        return json.loads(self.replica.config_json()).get("records", [])

    def current_record(self):
        """The record of the configuration serving now, or `None` before a
        replica exists."""
        records = self.config_records()
        return records[-1] if records else None

    def config_view(self):
        """The node's configuration view, as every membership reply echoes
        it (`docs/uvr-durability-model.md` §8.7.1)."""
        if self.replica is None:
            return {"era": 0, "view_era": 0, "view": 0, "members": []}
        record = self.current_record()
        if record is None:
            return {"era": 0, "view_era": 0, "view": 0, "members": []}
        snapshot = self.progress()
        members = [
            {"node": self.identity.string_of(int(member["node"])),
             "weight": int(member["weight"])}
            for member in record["members"]
        ]
        return {"era": int(record["era"]), "view_era": int(snapshot.era),
                "view": int(snapshot.view), "members": members}

    # -- effects ---------------------------------------------------------

    def route(self, effects):
        """Executes released effects, including the applied feedback each
        apply effect cascades into. The core never answers a proposal, so
        the waiting client is answered here, at apply time."""
        pending = list(effects)
        while pending:
            effect = pending.pop(0)
            if effect[0] == "send":
                _kind, to, message = effect
                name = (self.identity.string_of(to)
                        if self.identity is not None else None)
                if name is None:
                    self.log.line(
                        "wire",
                        f"effect names identity {to:032x} outside the roster")
                    continue
                self.send_peer(name, message)
                continue
            _kind, slot, operation, payload = effect
            response = self.kv.execute(operation, payload)
            waiter = self.waiting.pop(operation, None)
            if waiter is not None:
                self.answer(waiter, response)
            try:
                more = self.step(ffi.UVR_APPLIED, slot=slot)
            except StepRefusal as reason:
                self.log.line("core",
                              f"applied acknowledgement refused: {reason.reason}")
                continue
            pending[0:0] = more

    # -- the public surface ---------------------------------------------

    def on_message(self, message):
        """Dispatches one decoded Maelstrom line, then flushes the
        membership answers and the plan's next operation."""
        body = message.get("body")
        if not isinstance(body, dict):
            self.log.line("wire", "message without a body")
            return
        kind = body.get("type")
        if kind == "init":
            self.on_init(message)
        elif kind == "vrr":
            self.on_peer(message)
        elif kind == "proxy":
            self.on_proxy(message)
        elif kind == "proxy_reply":
            self.on_proxy_reply(message)
        elif kind in ("read", "write", "cas"):
            self.on_client(message)
        elif kind in MEMBERSHIP_VERBS:
            self.on_membership(message)
        else:
            self.log.line("wire", f"ignoring unsupported message type {kind}")
        self.flush_membership()
        self.flush_plan()

    def on_init(self, message):
        """Handles `init`: a first life provisions the deterministic genesis
        identity; a persisted later life restores its complete checkpoint
        under the continuing identity and replays applied operations."""
        body = message.get("body", {})
        node_id = body.get("node_id")
        node_id = node_id if isinstance(node_id, str) else ""
        raw = body.get("node_ids")
        members = sorted(item for item in (raw or [])
                         if isinstance(item, str))
        self.id = node_id
        try:
            self.log.start(node_id)
        except OSError as reason:
            self.refuse_node(message,
                             f"the log {self.log.path} is unusable: {reason}")
        self.surface.node = node_id
        self.identity = Identity(members)
        if node_id not in members:
            self.log.line("uvr-init", f"cannot provision a replica for {node_id}")
            self.reply_error(message, TEMPORARILY_UNAVAILABLE,
                             "membership rejected")
            return
        index = members.index(node_id)
        system = Identity.system(index)
        roster = [ffi.UvrMember.of(*self.identity_member(members, position))
                  for position in range(len(members))]
        # Every seat's genesis identity enters the table at once: an effect
        # addressed to a peer released during the first drive must resolve
        # its name, or the boot's own announce would be dropped.
        for position in range(len(members)):
            identity = genesis(members, position)
            self.identity.known[identity] = Identity.system(position)
            self.identity.identity_lives[identity] = 1
            self.identity.current[members[position]] = identity
            self.identity.lives[members[position]] = 1
        directory = os.environ.get(STATE_DIR, "")
        previous = None
        if directory:
            try:
                self.store = Store.open(directory, node_id)
            except StoreError as reason:
                self.refuse_node(
                    message, f"the state dir {directory} is unusable: {reason}")
            if self.store.exists():
                try:
                    previous = self.store.read()
                except StoreError as reason:
                    self.refuse_node(
                        message,
                        f"the persisted state is unreadable: {reason}")
                if previous["roster"] != members:
                    self.refuse_node(
                        message, "the persisted state belongs to another roster")
        if previous is None:
            own = genesis(members, index)
            self.life = 1
            try:
                self.replica = ffi.Replica.provision(
                    self.api, own, roster, PRIMARY_TIMEOUT_TICKS)
            except ffi.UvrProvisionError as reason:
                self.refuse_node(message, f"provision refused: {reason.reason}")
            self.log.line(
                "uvr-init",
                "provisions the deterministic genesis identity"
                " (volatile mode; recycled across boots within a run)"
                if directory == "" else
                "provisions a fresh identity (first life)")
        else:
            own = int(previous["identity"])
            self.life = previous["life"] + 1
            self.tick = int(previous["tick"])
            snapshot = previous["progress"]
            progress = ffi.UvrProgress(
                era=int(snapshot["era"]), view=int(snapshot["view"]),
                retained_era=int(snapshot["retained_era"]),
                retained_view=int(snapshot["retained_view"]),
                status=int(snapshot["status"]),
                faulted=bool(snapshot["faulted"]),
                accepted=int(snapshot["accepted"]),
                committed=int(snapshot["committed"]),
                applied=int(snapshot["applied"]),
                checkpoint=int(snapshot["checkpoint"]),
                revision=int(snapshot["revision"]),
            )
            journal = ffi.pack_journal(
                [bytes.fromhex(entry) for entry in previous["journal"]])
            try:
                self.replica = ffi.Replica.restore(
                    self.api, own, progress, journal, PRIMARY_TIMEOUT_TICKS)
            except ffi.UvrRestoreError as reason:
                self.refuse_node(message, f"restore refused: {reason.reason}")
            try:
                for _slot, operation, payload in applied_operations(previous):
                    self.kv.execute(operation, payload)
            except StoreError as reason:
                self.refuse_node(
                    message, f"the persisted history is unreadable: {reason}")
            self.log.line(
                "uvr-init",
                f"restores the persisted checkpoint under the continuing"
                f" identity (life {self.life})")
        self.identity.known[own] = system
        self.identity.identity_lives[own] = self.life
        self.identity.current[node_id] = own
        self.identity.lives[node_id] = self.life
        try:
            self.persist()
        except StoreError as reason:
            self.refuse_node(message, f"the state file is unwritable: {reason}")
        msg_id = body.get("msg_id")
        if isinstance(msg_id, int):
            self.reply(message.get("src"), {"type": "init_ok"}, msg_id)
        # Answer init before the first protocol emission
        # (`docs/uvr-durability-model.md` §7).
        self.drive(ffi.UVR_TICK)

    @staticmethod
    def identity_member(members, position):
        """The genesis roster entry at one position: `(system, identity,
        weight)`, the system the position names and the identity every
        process derives for it."""
        return (Identity.system(position), genesis(members, position), 1)

    def on_peer(self, message):
        """Drives one peer datagram into the replica. The datagram is the
        library's own wire encoding carried as hex; this host attributes the
        sender from its identity table and never decodes the bytes."""
        body = message.get("body", {})
        wire_hex = body.get("wire")
        if not isinstance(wire_hex, str) or len(wire_hex) % 2:
            self.log.line("wire", "peer message without a decodable wire field")
            return
        try:
            wire = bytes.fromhex(wire_hex)
        except ValueError:
            self.log.line("wire", "peer message without a decodable wire field")
            return
        source = message.get("src")
        if not isinstance(source, str) or source not in self.identity.roster:
            self.log.line("wire", f"peer message from unknown node {source}")
            return
        raw_identity = body.get("identity")
        life = body.get("life")
        try:
            identity = (int(raw_identity) if isinstance(raw_identity, str)
                        else raw_identity)
        except ValueError:
            identity = None
        if (not isinstance(identity, int) or isinstance(identity, bool)
                or not isinstance(life, int) or isinstance(life, bool)
                or not self.identity.learn(source, identity, life)):
            self.log.line(
                "wire", f"stale or malformed peer life from {source}")
            return
        self.learned.add(source)
        self.drive(ffi.UVR_PEER, source=identity, payload=wire)

    def on_client(self, message):
        """Handles a client key-value request."""
        body = message.get("body", {})
        msg_id = body.get("msg_id")
        if not isinstance(msg_id, int):
            self.log.line("wire", "client op without msg_id")
            return
        client_id = client_number(message.get("src"))
        if client_id is None:
            self.log.line("wire",
                          f"unparseable client id {message.get('src')}")
            return
        waiter = ("client", message.get("src"), msg_id)
        self.submit(client_id, msg_id, body, waiter)

    def on_proxy(self, message):
        """Handles a client operation forwarded by a peer that believes this
        node leads."""
        body = message.get("body", {})
        client = body.get("client")
        client_msg_id = body.get("client_msg_id")
        op = body.get("op")
        client_id = client_number(client)
        if not isinstance(client, str) or not isinstance(client_msg_id, int):
            self.log.line("wire", "proxy without a client and client_msg_id")
            return
        if client_id is None:
            self.log.line("wire", f"proxy for unparseable client {client}")
            return
        if not isinstance(op, dict):
            self.log.line("wire", "proxy without an op")
            return
        waiter = ("forwarded", message.get("src"), client, client_msg_id)
        self.submit(client_id, client_msg_id, op, waiter)

    def on_proxy_reply(self, message):
        """Relays a primary's proxy reply to the client this node accepted
        the request from."""
        body = message.get("body", {})
        client = body.get("client")
        client_msg_id = body.get("client_msg_id")
        inner = body.get("body")
        if not isinstance(client, str) or not isinstance(client_msg_id, int):
            self.log.line("wire", "proxy_reply without a client and client_msg_id")
            return
        if not isinstance(inner, dict):
            self.log.line("wire", "proxy_reply without a body")
            return
        self.reply(client, inner, client_msg_id)

    def on_membership(self, message):
        """Handles a membership verb addressed by a client."""
        body = message.get("body", {})
        msg_id = body.get("msg_id")
        if not isinstance(msg_id, int):
            self.log.line("membership", "verb without msg_id")
            return
        waiter = ("client", message.get("src"), msg_id)
        self.submit_membership(body.get("type"), body, waiter)

    def submit(self, client_id, request_num, op, waiter):
        """Submits one client operation, forwarding to the primary when this
        node does not lead, so a client's random choice of node cannot starve
        the log."""
        kind = op.get("type")
        if kind in MEMBERSHIP_VERBS:
            self.submit_membership(kind, op, waiter)
            return
        if kind == "read":
            request = {"op": "read", "client_id": client_id,
                       "request_num": request_num, "key": op.get("key")}
        elif kind == "write":
            request = {"op": "write", "client_id": client_id,
                       "request_num": request_num, "key": op.get("key"),
                       "value": op.get("value")}
        elif kind == "cas":
            request = {"op": "cas", "client_id": client_id,
                       "request_num": request_num, "key": op.get("key"),
                       "from": op.get("from"), "to": op.get("to")}
        else:
            self.log.line("wire", f"unsupported client op {kind}")
            return
        if not self.leads():
            # Forward once. A node that received a forward and still does not
            # lead refuses rather than bouncing it on, so a stale view cannot
            # start a forwarding loop.
            primary = self.primary_name()
            if (waiter[0] == "client" and primary is not None
                    and primary != self.id):
                self.send(primary, {"type": "proxy", "client": waiter[1],
                                    "client_msg_id": waiter[2], "op": op})
            else:
                self.log.line("wire", "refused: not the primary")
                self.refuse(waiter, "not the primary")
            return
        payload = json.dumps(request, separators=(",", ":")).encode("utf-8")
        self.waiting[(client_id, request_num)] = waiter
        try:
            effects = self.step(ffi.UVR_PROPOSE,
                                operation_id=(client_id, request_num),
                                payload=payload)
        except StepRefusal as reason:
            # The seam refused before anything appended: the operation never
            # entered the log, so a definite failure is the honest answer.
            self.waiting.pop((client_id, request_num), None)
            self.log.line("core", f"proposal refused: {reason.reason}")
            self.refuse(waiter, "request refused by primary")
            return
        self.route(effects)

    def submit_membership(self, kind, request, waiter):
        """Submits one membership verb after the host's pre-gates and, at
        the primary, turns it into a reconfigure input. The reply leaves at
        the era fold, not at proposal time; an uncommitted establishing
        operation leaves it unanswered."""
        target = request.get("node_id")
        if not isinstance(target, str):
            self.membership_error(waiter, MALFORMED_REQUEST,
                                  "membership verb without a node_id")
            return
        record = self.current_record() if self.replica is not None else None
        if record is not None:
            for member in record["members"]:
                self.identity.known.setdefault(int(member["node"]),
                                               int(member["system"]))
        if target not in self.identity.roster:
            self.membership_error(
                waiter, MALFORMED_REQUEST,
                f"membership verb names {target}, which is not a bench node")
            return
        node = self.identity.attributed(target)
        if node is None:
            self.membership_error(
                waiter, MALFORMED_REQUEST,
                f"membership verb names {target}, which is not a bench node")
            return
        if not self.leads():
            primary = self.primary_name()
            if (waiter[0] == "client" and primary is not None
                    and primary != self.id):
                self.send(primary, {"type": "proxy", "client": waiter[1],
                                    "client_msg_id": waiter[2], "op": request})
            else:
                self.log.line("wire", "refused: not the primary")
                self.refuse(waiter, "not the primary")
            return
        if self.plan_queue:
            # One plan in flight: a second verb is a definite refusal, and
            # the client's honest retry follows the first verb's answer.
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                "a reconfiguration is already in flight")
            return
        # Who does what (`docs/planner-protocol.md`): this host states ONE
        # intent, the Planner computes the path and its nominations, and this
        # host submits the plan's establishing operations one at a time. It
        # names no view, no ballot and no nomination of its own.
        configuration = [(int(member["node"]), int(member["weight"]))
                         for member in record["members"]]
        systems = {int(member["node"]): int(member["system"])
                   for member in record["members"]}
        system = self.identity.system_of(node)
        if system is None:
            system = self.identity.systems[target]
        intent = self.intent_for(kind, node, system, configuration, systems,
                                 waiter)
        if intent is None:
            return
        snapshot = self.progress()
        encoded = encode_configuration(
            int(record["era"]),
            [encode_member(int(member["system"]), int(member["node"]),
                           int(member["weight"]))
             for member in record["members"]])
        status, plan = self.solver_call(
            "uvr_plan",
            struct.pack(">II", int(record["era"]), int(snapshot.view))
            + encoded + intent)
        if status == SOLVE_NO_PLAN:
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                "no plan for the intent: UVR_SOLVE_NO_PLAN")
            return
        if status != SOLVE_OK:
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                f"the planner refused: {SOLVE_NAMES.get(status, status)}")
            return
        try:
            operations, read = decode_operations(plan)
        except (IndexError, struct.error) as reason:
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                f"the planner's plan did not decode: {reason}")
            return
        if read != len(plan):
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                "the planner's plan was not read to its last byte")
            return
        reply_kind = f"{kind}_ok"
        if not operations:
            # An intent the configuration already satisfies plans empty and
            # answers without proposing anything (`docs/planner-protocol.md`).
            self.answer(waiter, {"type": reply_kind,
                                 "config": self.config_view()})
            return
        submitting = [operation for operation in operations
                      if operation[0] != NOMINATE]
        if not submitting:
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                "the plan carries only nominations, which the replica C"
                " ABI's reconfigure input cannot express")
            return
        unsupported = [operation for operation in submitting
                       if operation[0] not in RECONFIGURE_KINDS]
        if unsupported:
            self.membership_error(
                waiter, TEMPORARILY_UNAVAILABLE,
                "the plan carries an operation the replica C ABI's"
                " reconfigure input cannot express")
            return
        # The reply's era watch and the plan's target membership: the verb
        # answers at the fold of the plan's last establishing operation. The
        # watch counts from the configuration's own era, which is never
        # behind the view's, so an era the configuration already holds is
        # never mistaken for the one this plan establishes.
        watch_era = int(record["era"]) + len(submitting)
        tail_slot = int(snapshot.accepted) + len(submitting)
        target_shape = fold_members(configuration, submitting)
        head, queued = submitting[0], submitting[1:]
        self.plan_queue = queued
        pending = {"watch_era": watch_era, "slot": tail_slot,
                   "waiter": waiter, "reply_kind": reply_kind,
                   "target": target_shape}
        try:
            effects = self.step(
                ffi.UVR_RECONFIGURE, payload=encode_reconfigure(head))
        except StepRefusal as reason:
            if any(name in reason.reason for name in OUTSTANDING):
                # The cluster is mid-transition: the queue keeps the plan and
                # the next ready flush proposes it, while the verb waits for
                # the fold that answers it.
                self.plan_queue.insert(0, head)
                self.pending.append(pending)
            else:
                self.membership_error(
                    waiter, TEMPORARILY_UNAVAILABLE,
                    f"reconfiguration refused: {reason.reason}")
            return
        self.route(effects)
        self.pending.append(pending)

    def intent_for(self, kind, node, system, configuration, systems, waiter):
        """The one intent this verb states, or `None` after answering a
        definite refusal (`docs/planner-protocol.md`: four intents, and the
        host states an intent, never a target configuration)."""
        seated = dict(configuration)
        if kind in ("join", "add", "demote"):
            # The identity-table lookup decides add or replace: a joining
            # identity whose system the configuration holds under another
            # identity is that identity's replacement.
            held = next((member for member in configuration
                         if systems.get(member) == system
                         and member != node), None)
            if held is None:
                return encode_intent(1, system.to_bytes(16, "big"),
                                     node.to_bytes(16, "big"), bytes([0]))
            return encode_intent(
                3, system.to_bytes(16, "big"), node.to_bytes(16, "big"),
                held.to_bytes(16, "big"))
        if kind == "promote":
            have = seated.get(node)
            if have is None:
                self.membership_error(
                    waiter, MALFORMED_REQUEST,
                    f"membership verb names a member the configuration"
                    f" does not hold")
                return None
            return encode_intent(1, system.to_bytes(16, "big"),
                                 node.to_bytes(16, "big"),
                                 bytes([have + 1]))
        if kind in ("remove", "leave"):
            return encode_intent(2, node.to_bytes(16, "big"))
        if kind == "move":
            return encode_intent(4, self.replica.own.to_bytes(16, "big"),
                                 node.to_bytes(16, "big"))
        self.membership_error(waiter, MALFORMED_REQUEST,
                              f"unsupported membership verb {kind}")
        return None

    def solver_call(self, name, request):
        """One stateless solver call over caller-owned buffers: the status
        and the response bytes (`docs/solver-c-abi.md`)."""
        call = getattr(self.api.lib, name)
        needed = ffi.ctypes.c_size_t(0)
        status = call(request, len(request), None, 0,
                      ffi.ctypes.byref(needed))
        if status != SOLVE_TOO_SMALL:
            return status, b""
        out = ffi.ctypes.create_string_buffer(needed.value)
        written = ffi.ctypes.c_size_t(0)
        status = call(request, len(request), out, needed.value,
                      ffi.ctypes.byref(written))
        return status, out.raw[:written.value] if status == SOLVE_OK else b""

    def membership_error(self, waiter, code, text):
        """Answers a membership refusal with a Maelstrom error carrying the
        current configuration view, as every membership reply does."""
        self.log.line("membership", text)
        self.answer(waiter, {"type": "error", "code": code, "text": text,
                             "config": self.config_view()})

    def flush_membership(self):
        """Answers membership verbs whose establishing operation committed
        and folded. Runs after every driven input, because commits ride peer
        traffic and ticks; a proposal replaced by a view change is dropped
        without an answer."""
        if not self.pending:
            return
        if self.replica is None:
            self.pending.clear()
            return
        records = self.config_records()
        view = self.config_view()
        shape_now = [(int(member["node"]), int(member["weight"]))
                     for member in (self.current_record() or
                                    {"members": []})["members"]]
        answered = []
        settled = []
        for index, pending in enumerate(self.pending):
            matches = shape_now == pending["target"]
            established = next((record for record in records
                                if int(record["era"]) == pending["watch_era"]),
                               None)
            if established is not None:
                if matches:
                    served = True
                elif int(established["established_by"]) != pending["slot"]:
                    served = False
                else:
                    served = None
            elif matches and not self.plan_queue:
                served = True
            else:
                served = None
            if served is True:
                answered.append((pending["waiter"], pending["reply_kind"],
                                 view))
                settled.append(index)
            elif served is False:
                self.log.line(
                    "membership",
                    "verb lost: its establishing operation never committed")
                settled.append(index)
        for index in reversed(settled):
            self.pending.pop(index)
        for waiter, reply_kind, config in answered:
            self.answer(waiter, {"type": reply_kind, "config": config})

    def flush_plan(self):
        """Proposes the plan's next operation when the cluster is ready:
        the leader only, one establishing operation at a time."""
        if not self.plan_queue or not self.leads():
            return
        operation = self.plan_queue[0]
        payload = encode_reconfigure(operation)
        if payload is None:
            self.log.line("plan", "the plan carries an operation the"
                          " reconfigure input cannot express")
            self.plan_queue.clear()
            return
        try:
            effects = self.step(ffi.UVR_RECONFIGURE, payload=payload)
        except StepRefusal as reason:
            if any(name in reason.reason for name in OUTSTANDING):
                self.log.line("plan", f"deferred: {reason.reason}")
                return
            self.log.line("plan", f"refused: {reason.reason}")
            self.plan_queue.clear()
            return
        self.log.line("plan", "proposed")
        self.route(effects)
        self.plan_queue.pop(0)

    def observe_membership(self):
        """Reconstructs the transport attribution of configured peers from
        the replicated association, on every tick."""
        if self.replica is None or self.identity is None:
            return
        record = self.current_record()
        if record is None:
            return
        self.identity.observe(record["members"], self.learned)

    def on_tick(self):
        """Drives one host tick: the replica's clock, the membership
        answers and the plan's next operation."""
        if self.replica is None:
            return
        self.observe_membership()
        self.drive(ffi.UVR_TICK)
        self.flush_membership()
        self.flush_plan()

    # -- answers ---------------------------------------------------------

    def answer(self, waiter, body):
        """Routes one answer to the waiter, hopping back through the
        forwarding node when the operation arrived by proxy."""
        if waiter[0] == "client":
            self.reply(waiter[1], body, waiter[2])
        else:
            _kind, via, client, client_msg_id = waiter
            self.send(via, {"type": "proxy_reply", "client": client,
                            "client_msg_id": client_msg_id, "body": body})

    def refuse(self, waiter, text):
        """Answers a definite failure: the operation provably never entered
        the log."""
        self.answer(waiter, {"type": "error",
                             "code": TEMPORARILY_UNAVAILABLE, "text": text})

    def send(self, dest, body):
        """Allocates the next host message identifier, wraps the body in the
        Maelstrom envelope and writes one JSON line to stdout: the protocol's
        channel, and nothing else."""
        self.next_msg_id += 1
        envelope = {"src": self.id, "dest": dest,
                    "body": dict(body, msg_id=self.next_msg_id)}
        sys.stdout.write(json.dumps(envelope, separators=(",", ":")) + "\n")
        sys.stdout.flush()

    def reply(self, dest, body, in_reply_to=None):
        """Answers one request: `in_reply_to` names the request answered."""
        if isinstance(in_reply_to, int):
            body = dict(body, in_reply_to=in_reply_to)
        self.send(dest, body)

    def send_peer(self, peer, message):
        """Carries one library datagram to a peer as the hex `vrr` envelope
        (`docs/architecture.md` W3 and W4), with the sender's current
        identity and monotonic life so a restarted seat cannot be attributed
        to its predecessor."""
        self.send(peer, {"type": "vrr", "wire": message.hex(),
                         "identity": str(self.replica.own),
                         "life": self.life})

    def reply_error(self, message, code, text):
        """Answers one request with a definite failure."""
        body = message.get("body", {})
        self.reply(message.get("src"), {"type": "error", "code": code,
                                        "text": text},
                   body.get("msg_id"))

    def refuse_node(self, message, why):
        """Refuses to start: the reason in the node's log and on stderr
        (a refusal is a crash-class event, never an ordinary log), the init
        request answered `error`, and a nonzero exit so the harness
        restarts the node. Never a panic."""
        self.log.line("uvr-init", f"refuses to start: {why}")
        self.log.crash(f"{self.id or 'lin-kv'} refuses to start: {why}")
        body = message.get("body", {})
        if isinstance(body.get("msg_id"), int):
            self.reply(message.get("src"),
                       {"type": "error", "code": TEMPORARILY_UNAVAILABLE,
                        "text": f"node refuses to start: {why}"},
                       body.get("msg_id"))
        sys.stdout.flush()
        raise SystemExit(1)

    def die(self, why):
        """A write-through failure: the state the node serves can no longer
        be recorded, so the node stops rather than answers from state its
        record does not hold."""
        self.log.line("uvr-init", f"the state file failed write-through: {why}")
        self.log.crash(f"{self.id or 'lin-kv'} failed write-through: {why}")
        sys.stdout.flush()
        raise SystemExit(1)

    # -- persistence -----------------------------------------------------

    def record(self):
        """The running state as the state file holds it: the roster, the
        progress record, the configuration history and the journal's
        entries. The journal is the normative history and the application's
        state is replayed from it on a reopen, so the key-value table is
        deliberately not written beside it: one source of truth, never
        two."""
        snapshot = self.progress()
        journal = self.replica.journal()
        return {
            "roster": list(self.identity.roster),
            "identity": str(self.replica.own),
            "life": self.life,
            "progress": {
                "era": int(snapshot.era), "view": int(snapshot.view),
                "retained_era": int(snapshot.retained_era),
                "retained_view": int(snapshot.retained_view),
                "status": int(snapshot.status),
                "faulted": bool(snapshot.faulted),
                "accepted": int(snapshot.accepted),
                "committed": int(snapshot.committed),
                "applied": int(snapshot.applied),
                "checkpoint": int(snapshot.checkpoint),
                "revision": int(snapshot.revision),
            },
            "config": self.config_records(),
            "journal": [entry.hex() for entry in journal],
            "tick": self.tick,
        }

    def persist(self):
        """The write-through barrier: the published state reaches the file
        before the effects of the same step are routed. Volatile mode has no
        store and writes nothing. Raises `StoreError` to the caller, which
        decides how a failed barrier stops the node."""
        if self.replica is None or self.store is None:
            return None
        self.store.write(self.record())
        return self.store.path

    def clean_shutdown(self):
        """The EOF arm: the record is already written through, so a volatile
        node simply ends and a persisted node's file already holds its last
        published state."""
        if self.replica is None or self.store is None:
            return
        try:
            self.persist()
        except StoreError as reason:
            self.die(str(reason))

    # -- the operator's dump ---------------------------------------------

    def dump_state(self):
        """The host's state whole: the identity table, the progress record,
        the configuration history, the journal's size, the key-value state,
        the in-flight operations and the address book's three sets."""
        state = {
            "node": self.id,
            "address_book": {
                "static": list(self.identity.roster) if self.identity else [],
                "learned": sorted(self.learned),
                "operator": dict(self.surface.book),
            },
            "tick": self.tick,
            "kv": dict(self.kv.entries),
            "waiting": sorted([list(key) for key in self.waiting]),
            "plan_queue": [list(operation) for operation in self.plan_queue],
            "pending": [
                {"watch_era": pending["watch_era"],
                 "slot": pending["slot"],
                 "reply_kind": pending["reply_kind"],
                 "target": [list(member) for member in pending["target"]]}
                for pending in self.pending
            ],
        }
        if self.replica is None:
            state["replica"] = None
            return state
        snapshot = self.progress()
        state["replica"] = {
            "identity": f"{self.replica.own:032x}",
            "life": self.life,
            "primary": f"{self.primary_identity():032x}",
            "primary_is_self": self.leads(),
            "ballot": int(self.api.uvr_replica_ballot(self.replica.handle)),
            "progress": state_progress(snapshot),
            "config": self.config_records(),
            "journal_entries": len(self.replica.journal()),
        }
        return state


def state_progress(snapshot):
    """One progress snapshot as plain members, for the dump."""
    return {
        "era": int(snapshot.era), "view": int(snapshot.view),
        "retained_era": int(snapshot.retained_era),
        "retained_view": int(snapshot.retained_view),
        "status": int(snapshot.status), "faulted": bool(snapshot.faulted),
        "accepted": int(snapshot.accepted),
        "committed": int(snapshot.committed),
        "applied": int(snapshot.applied),
        "checkpoint": int(snapshot.checkpoint),
        "revision": int(snapshot.revision),
    }


def handle_line(runner, raw):
    """One line from stdin: decoded and dispatched, or logged and dropped.
    The protocol's channel is never answered with prose."""
    text = raw.decode("utf-8", "replace").strip()
    if not text:
        return
    try:
        message = json.loads(text)
    except ValueError as reason:
        runner.log.line("wire", f"undecodable Maelstrom line: {reason}")
        return
    if not isinstance(message, dict):
        runner.log.line("wire", "undecodable Maelstrom line: not an object")
        return
    runner.on_message(message)


def run(api, log, surface, stdin=None):
    """The node's loop: signal actions between the inputs it drives, one
    input as soon as stdin has a complete line, one tick every hundred
    milliseconds, and EOF as the clean stop."""
    runner = NodeRunner(api, log, surface)
    surface.runner = runner
    stream = sys.stdin if stdin is None else stdin
    descriptor = stream.fileno()
    os.set_blocking(descriptor, False)
    selector = selectors.DefaultSelector()
    selector.register(descriptor, selectors.EVENT_READ)
    buffer = b""
    deadline = time.monotonic() + TICK_SECONDS
    try:
        while True:
            surface.drain()
            now = time.monotonic()
            if now >= deadline:
                runner.on_tick()
                deadline = now + TICK_SECONDS
            try:
                events = selector.select(max(0.0, deadline - time.monotonic()))
            except InterruptedError:
                events = []
            if not events:
                continue
            chunk = os.read(descriptor, 65536)
            if not chunk:
                break
            buffer += chunk
            while b"\n" in buffer:
                line, buffer = buffer.split(b"\n", 1)
                handle_line(runner, line)
    finally:
        selector.close()
    runner.clean_shutdown()
    return 0


def main(argv=None):
    """The `lin-kv` node's entry: the library named on the command line,
    the operator's surface installed before the first input, then the loop."""
    parser = argparse.ArgumentParser(
        prog="lin-kv",
        description="a Maelstrom lin-kv node over the replica C ABI")
    parser.add_argument(
        "--library", default="rust", metavar="RUST|PATH",
        help="the replica library: `rust` names target/debug/libuvr"
             " (the built default), any other value is its path")
    arguments = parser.parse_args(argv)
    path = None if arguments.library == "rust" else arguments.library
    try:
        api = ffi.load(path)
    except ffi.UvrLoadError as reason:
        print(f"lin-kv: {reason}", file=sys.stderr)
        return 2
    log = Log(os.environ.get(LOG_SWITCH, ""))
    operator_surface.route(lambda reason: log.line("surface", reason))
    surface = LinKvSurface("")
    surface.install()
    return run(api, log, surface)


if __name__ == "__main__":
    sys.exit(main())
