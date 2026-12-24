#!/usr/bin/env python3
"""Run the same protocol scenarios through the Rust and Rattle C ABIs.

This suite is executed by run.sh on the AArch64 Lima VM. It is deliberately
not part of the macOS test lanes.
"""

import ctypes
import pathlib
import sys
import unittest


def cid(number):
    return CId((ctypes.c_ubyte * 16).from_buffer_copy(number.to_bytes(16, "big")))


class CId(ctypes.Structure):
    _fields_ = [("bytes", ctypes.c_ubyte * 16)]


class CMember(ctypes.Structure):
    _fields_ = [("system", CId), ("node", CId), ("weight", ctypes.c_uint32)]


class CBytes(ctypes.Structure):
    _fields_ = [("data", ctypes.c_void_p), ("len", ctypes.c_size_t)]


class COperationId(ctypes.Structure):
    _fields_ = [("msb", ctypes.c_uint64), ("lsb", ctypes.c_uint64)]


class CInput(ctypes.Structure):
    _fields_ = [
        ("kind", ctypes.c_uint32), ("tick", ctypes.c_uint64), ("from", CId),
        ("operation_id", COperationId), ("payload", CBytes),
        ("slot", ctypes.c_uint64), ("ballot", ctypes.c_uint64),
    ]


class CEffect(ctypes.Structure):
    _fields_ = [
        ("kind", ctypes.c_uint32), ("to", CId), ("message", CBytes),
        ("slot", ctypes.c_uint64), ("operation_id", COperationId), ("payload", CBytes),
    ]


class Progress(ctypes.Structure):
    _fields_ = [
        ("era", ctypes.c_uint32), ("view", ctypes.c_uint32),
        ("retained_era", ctypes.c_uint32), ("retained_view", ctypes.c_uint32),
        ("status", ctypes.c_uint32), ("faulted", ctypes.c_bool),
        ("accepted", ctypes.c_uint64), ("committed", ctypes.c_uint64),
        ("applied", ctypes.c_uint64), ("checkpoint", ctypes.c_uint64),
        ("revision", ctypes.c_uint64),
    ]


class Ballot(ctypes.Structure):
    _fields_ = [("era", ctypes.c_uint32), ("view", ctypes.c_uint32)]


class Entry(ctypes.Structure):
    _fields_ = [("slot", ctypes.c_uint64), ("at", Ballot), ("value", ctypes.c_uint64)]


class Member(ctypes.Structure):
    _fields_ = [("id", ctypes.c_uint64), ("weight", ctypes.c_uint64)]


class Voted(ctypes.Structure):
    _fields_ = [("id", ctypes.c_uint64), ("slot", ctypes.c_uint64), ("at", Ballot), ("value", ctypes.c_uint64)]


def id_number(value):
    return int.from_bytes(bytes(value.bytes), "big")


def message_tag(message):
    return int.from_bytes(message[:4], "big")


def conflicting_prepare(message):
    changed = bytearray(message)
    # A one-byte operation payload begins at byte 54 in this Prepare frame.
    assert changed[20] == 2 and int.from_bytes(changed[50:54], "big") == 1
    changed[54] = ord("B")
    return bytes(changed)


def operation_entry(slot, payload, era=1):
    return (slot.to_bytes(8, "big") + era.to_bytes(4, "big") + b"\x01" +
            bytes(16) + len(payload).to_bytes(4, "big") + payload)


def message(tag, view, slot, body):
    return (tag.to_bytes(4, "big") + view.to_bytes(8, "big") + slot.to_bytes(8, "big") +
            bytes([tag]) + body)


def prepare_message(view, slot, payload, committed=2):
    return message(2, view, slot, operation_entry(slot, payload) + committed.to_bytes(8, "big"))


def new_state_message(view, entries, through, committed=2):
    body = (len(entries).to_bytes(4, "big") + b"".join(entries) +
            through.to_bytes(8, "big") + committed.to_bytes(8, "big") + b"\x00")
    return message(10, view, through, body)


class RustWorld:
    """Rust replicas driven through the public C ABI."""

    def __init__(self, library, count=3, duplicate=False):
        self.lib = ctypes.CDLL(str(library))
        self.lib.uvr_replica_provision.argtypes = [
            CId, ctypes.POINTER(CMember), ctypes.c_size_t, ctypes.c_uint64,
            ctypes.c_void_p, ctypes.c_size_t,
        ]
        self.lib.uvr_replica_provision.restype = ctypes.c_void_p
        self.lib.uvr_replica_free.argtypes = [ctypes.c_void_p]
        self.lib.uvr_replica_step.argtypes = [ctypes.c_void_p, ctypes.POINTER(CInput)]
        self.lib.uvr_replica_step.restype = ctypes.c_int
        self.lib.uvr_replica_next_effect.argtypes = [ctypes.c_void_p]
        self.lib.uvr_replica_next_effect.restype = ctypes.POINTER(CEffect)
        self.lib.uvr_effect_free.argtypes = [ctypes.POINTER(CEffect)]
        self.lib.uvr_replica_progress.argtypes = [ctypes.c_void_p]
        self.lib.uvr_replica_progress.restype = Progress
        self.lib.uvr_replica_journal.argtypes = [ctypes.c_void_p]
        self.lib.uvr_replica_journal.restype = ctypes.POINTER(CBytes)
        self.lib.uvr_journal_free.argtypes = [ctypes.POINTER(CBytes)]
        ids = [0, 0, *range(2, count)] if duplicate else list(range(count))
        members = (CMember * count)(*[CMember(cid(1), cid(n), 1) for n in ids])
        self.nodes = []
        for n in range(count):
            error = ctypes.create_string_buffer(256)
            node = self.lib.uvr_replica_provision(cid(n), members, count, 10, error, 256)
            if not node:
                raise RuntimeError(error.value.decode())
            self.nodes.append(node)
        self.bootstrap()

    def bootstrap(self):
        pending = []
        for node in range(len(self.nodes)):
            assert self.step(node, 0, tick=10) == 0
            pending.extend((node, to, message) for _, to, message in self.drain(node))
        for _ in range(8):
            if not pending:
                return
            following = []
            for sender, to, message in pending:
                effects = self.deliver(to, message, sender=sender)
                following.extend((to, target, reply) for _, target, reply in effects)
            pending = following
        raise AssertionError("genesis bootstrap did not quiesce")

    def close(self):
        for node in self.nodes:
            self.lib.uvr_replica_free(node)
        self.nodes = []

    def drain(self, node):
        effects = []
        while True:
            pointer = self.lib.uvr_replica_next_effect(self.nodes[node])
            if not pointer:
                return effects
            effect = pointer.contents
            message = ctypes.string_at(effect.message.data, effect.message.len)
            effects.append((effect.kind, id_number(effect.to), message))
            self.lib.uvr_effect_free(pointer)

    def step(self, node, kind, payload=b"", sender=0, slot=0, operation=1, tick=0):
        buf = ctypes.create_string_buffer(payload) if payload else None
        event = CInput(
            kind=kind, tick=tick, operation_id=COperationId(0, operation),
            payload=CBytes(ctypes.addressof(buf) if buf else None, len(payload)),
            slot=slot, ballot=0,
        )
        setattr(event, "from", cid(sender))
        return self.lib.uvr_replica_step(self.nodes[node], ctypes.byref(event))

    def propose(self, payload, operation=1):
        assert self.step(0, 1, payload, operation=operation) == 0
        return self.drain(0)

    def deliver(self, node, message, sender=0):
        assert self.step(node, 2, message, sender=sender) == 0
        return self.drain(node)

    @staticmethod
    def accepted(effects):
        return any(effect_kind == 0 and message_tag(message) == 3 for effect_kind, _, message in effects)

    def progress(self, node):
        return self.lib.uvr_replica_progress(self.nodes[node])

    def operation(self, node, wanted_slot):
        pointer = self.lib.uvr_replica_journal(self.nodes[node])
        assert pointer
        data = ctypes.string_at(pointer.contents.data, pointer.contents.len)
        self.lib.uvr_journal_free(pointer)
        cursor = 0
        while cursor < len(data):
            size = int.from_bytes(data[cursor:cursor + 4], "big")
            cursor += 4
            entry = data[cursor:cursor + size]
            cursor += size
            slot = int.from_bytes(entry[:8], "big")
            if slot == wanted_slot:
                assert entry[12] == 1
                length = int.from_bytes(entry[29:33], "big")
                return entry[33:33 + length]
        raise AssertionError(f"slot {wanted_slot} is absent")


class RattleWorld:
    def __init__(self, library, count=3):
        self.lib = ctypes.CDLL(str(library))
        self.count = count
        self.lib.uvr_replica_size.restype = ctypes.c_size_t
        self.lib.uvr_replica_align.restype = ctypes.c_size_t
        self.lib.uvr_genesis.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
        self.lib.uvr_clear.argtypes = [ctypes.c_void_p]
        five = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]
        for name in ("uvr_prepare", "uvr_accept", "uvr_apply", "uvr_transfer"):
            getattr(self.lib, name).argtypes = five
            getattr(self.lib, name).restype = ctypes.c_size_t
        self.lib.uvr_commit.argtypes = five + [ctypes.c_void_p, ctypes.c_size_t]
        self.lib.uvr_commit.restype = ctypes.c_size_t
        self.lib.uvr_frontiers.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
        self.lib.uvr_frontiers.restype = ctypes.c_size_t
        self.lib.uvr_entry.argtypes = five
        self.lib.uvr_entry.restype = ctypes.c_size_t
        self.libc = ctypes.CDLL(None)
        self.libc.aligned_alloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
        self.libc.aligned_alloc.restype = ctypes.c_void_p
        self.libc.free.argtypes = [ctypes.c_void_p]
        align = self.lib.uvr_replica_align()
        size = self.lib.uvr_replica_size()
        self.state = self.libc.aligned_alloc(align, (size + align - 1) // align * align)
        assert self.state
        members = (Member * count)(*[Member(n, 1) for n in range(count)])
        self.lib.uvr_genesis(self.state, members, count)

    def close(self):
        self.lib.uvr_clear(self.state)
        self.libc.free(self.state)

    def call(self, name, frame, members=(), votes=()):
        reply = ctypes.create_string_buffer(1)
        args = [self.state, frame, len(frame)]
        if name == "uvr_commit":
            ms = (Member * len(members))(*members)
            vs = (Voted * len(votes))(*votes)
            args += [ms, len(members), vs, len(votes)]
        args += [reply, 1]
        assert getattr(self.lib, name)(*args) == 1
        return reply.raw[0]

    def prepare(self, era=1, view=0):
        return self.call("uvr_prepare", era.to_bytes(4, "little") + view.to_bytes(4, "little"))

    def accept(self, slot, value, era=1, view=0, sender=None):
        sender = view % self.count if sender is None else sender
        frame = b"".join(word.to_bytes(width, "little") for word, width in
                         ((sender, 8), (slot, 8), (era, 4), (view, 4), (value, 8)))
        return self.call("uvr_accept", frame)

    def transfer(self, entries):
        reply = ctypes.create_string_buffer(1)
        source = (Entry * len(entries))(*entries)
        assert self.lib.uvr_transfer(self.state, source, len(entries), reply, 1) == 1
        return reply.raw[0]

    def commit(self, slot, votes, members=None):
        members = [Member(n, 1) for n in range(self.count)] if members is None else members
        return self.call("uvr_commit", slot.to_bytes(8, "little"), members, votes)

    def apply(self, slot):
        return self.call("uvr_apply", slot.to_bytes(8, "little"))

    def progress(self):
        reply = ctypes.create_string_buffer(16)
        assert self.lib.uvr_frontiers(self.state, reply, 16) == 16
        return int.from_bytes(reply.raw[:8], "little"), int.from_bytes(reply.raw[8:], "little")

    def operation(self, slot):
        reply = ctypes.create_string_buffer(24)
        assert self.lib.uvr_entry(self.state, slot.to_bytes(8, "little"), len(slot.to_bytes(8, "little")), reply, 24) == 24
        return int.from_bytes(reply.raw[16:], "little")


class ComparisonTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path.cwd()
        cls.rust_library = root / "target/debug/libuvr.so"
        cls.rattle_library = root / "rattle/bazel-bin/examples/uvr-core/uvr_core_lib"

    def rust(self, count=3, duplicate=False):
        world = RustWorld(self.rust_library, count, duplicate)
        self.addCleanup(world.close)
        return world

    def rattle(self, count=3):
        world = RattleWorld(self.rattle_library, count)
        self.addCleanup(world.close)
        return world

    def test_acceptance_guards_and_retransmission(self):
        rust = self.rust()
        prepare = next(message for _, to, message in rust.propose(b"A") if to == 1)
        rust_actual = [
            int(rust.accepted(rust.deliver(1, prepare))),
            int(rust.accepted(rust.deliver(1, conflicting_prepare(prepare)))),
            int(rust.accepted(rust.deliver(1, prepare))),
        ]
        gap = bytearray(next(message for _, to, message in rust.propose(b"C", 2) if to == 1))
        gap[12:20] = (6).to_bytes(8, "big")
        gap[21:29] = (6).to_bytes(8, "big")
        rust_actual.append(int(rust.accepted(rust.deliver(1, bytes(gap)))))

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        rattle_actual = [rattle.accept(1, 42), rattle.accept(1, 43), rattle.accept(1, 42), rattle.accept(3, 7)]
        self.assertEqual(rust_actual, rattle_actual)

    def test_prepare_from_a_non_primary_is_refused(self):
        rust = self.rust()
        prepare = next(message for _, to, message in rust.propose(b"A") if to == 1)
        rust_actual = [
            int(rust.accepted(rust.deliver(1, prepare, sender=2))),
            int(rust.accepted(rust.deliver(1, prepare, sender=0))),
        ]

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        rattle_actual = [rattle.accept(1, 65, sender=2), rattle.accept(1, 65, sender=0)]
        self.assertEqual(rust_actual, rattle_actual)
        self.assertEqual(rust_actual, [0, 1])

    def test_commit_requires_a_choice_at_the_entry(self):
        rust = self.rust()
        prepare = next(message for _, to, message in rust.propose(b"A") if to == 1)
        acknowledgement = next(message for _, _, message in rust.deliver(1, prepare) if message_tag(message) == 3)
        wrong_ballot = bytearray(acknowledgement)
        wrong_ballot[4:12] = ((1 << 32) | 1).to_bytes(8, "big")
        wrong_slot = bytearray(acknowledgement)
        wrong_slot[12:20] = (4).to_bytes(8, "big")
        rust.deliver(0, bytes(wrong_ballot), sender=1)
        rust.deliver(0, bytes(wrong_slot), sender=1)
        rust_invalid = rust.progress(0).committed - 2
        rust.deliver(0, acknowledgement, sender=1)
        rust_valid = rust.progress(0).committed - 2

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        self.assertEqual(rattle.accept(1, 65), 1)
        at = Ballot(1, 0)
        wrong_ballot_votes = [Voted(0, 1, Ballot(1, 1), 65), Voted(1, 1, Ballot(1, 1), 65)]
        wrong_slot_votes = [Voted(0, 2, at, 65), Voted(1, 2, at, 65)]
        wrong_value_votes = [Voted(0, 1, at, 66), Voted(1, 1, at, 66)]
        self.assertEqual(rattle.commit(1, wrong_ballot_votes), 0)
        self.assertEqual(rattle.commit(1, wrong_slot_votes), 0)
        self.assertEqual(rattle.commit(1, wrong_value_votes), 0)
        rattle_invalid = rattle.progress()[0]
        valid_votes = [Voted(0, 1, at, 65), Voted(1, 1, at, 65)]
        self.assertEqual(rattle.commit(1, valid_votes), 1)
        self.assertEqual((rust_invalid, rust_valid), (rattle_invalid, rattle.progress()[0]))
        self.assertEqual((rust_invalid, rust_valid), (0, 1))

    def test_committed_and_applied_entry_is_final(self):
        rust = self.rust()
        prepare = next(message for _, to, message in rust.propose(b"A") if to == 1)
        acknowledgement = next(message for _, _, message in rust.deliver(1, prepare) if message_tag(message) == 3)
        commits = rust.deliver(0, acknowledgement, sender=1)
        commit = next(message for _, to, message in commits if to == 1 and message_tag(message) == 4)
        rust.deliver(1, commit)
        assert rust.step(1, 3, slot=3) == 0
        conflict = int(rust.accepted(rust.deliver(1, conflicting_prepare(prepare))))
        rust.deliver(1, prepare)
        progress = rust.progress(1)
        rust_actual = (progress.committed - 2, progress.applied - 2, rust.operation(1, 3), conflict)

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        self.assertEqual(rattle.accept(1, 65), 1)
        self.assertEqual(rattle.commit(1, [Voted(0, 1, Ballot(1, 0), 65), Voted(1, 1, Ballot(1, 0), 65)]), 1)
        self.assertEqual(rattle.apply(1), 1)
        conflict = rattle.accept(1, 66)
        rattle.accept(1, 65)
        committed, applied = rattle.progress()
        rattle_actual = (committed, applied, rattle.operation(1).to_bytes(1, "big"), conflict)
        self.assertEqual(rust_actual, rattle_actual)
        self.assertEqual(rust_actual, (1, 1, b"A", 0))

    def test_duplicate_acknowledgement_is_not_a_majority(self):
        rust = self.rust(5)
        prepare = next(message for _, to, message in rust.propose(b"A") if to == 1)
        acknowledgement = next(message for _, _, message in rust.deliver(1, prepare) if message_tag(message) == 3)
        rust.deliver(0, acknowledgement, sender=1)
        rust.deliver(0, acknowledgement, sender=1)
        rust_committed = rust.progress(0).committed - 2

        rattle = self.rattle(5)
        self.assertEqual(rattle.prepare(), 1)
        self.assertEqual(rattle.accept(1, 42), 1)
        self.assertEqual(rattle.commit(1, [Voted(0, 1, Ballot(1, 0), 42), Voted(1, 1, Ballot(1, 0), 42), Voted(1, 1, Ballot(1, 0), 42)]), 0)
        self.assertEqual(rust_committed, rattle.progress()[0])

    def test_duplicate_configuration_member_cannot_make_a_majority(self):
        with self.assertRaises(RuntimeError):
            self.rust(duplicate=True)

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        self.assertEqual(rattle.accept(1, 42), 1)
        duplicated = [Member(0, 1), Member(0, 1), Member(2, 1)]
        self.assertEqual(rattle.commit(1, [Voted(0, 1, Ballot(1, 0), 42)], duplicated), 0)
        self.assertEqual(rattle.progress(), (0, 0))

    def test_transfer_requires_contiguous_slots(self):
        rust = self.rust()
        higher = prepare_message((1 << 32) | 1, 3, b"A")
        fetch = rust.deliver(0, higher, sender=1)
        self.assertTrue(any(message_tag(reply) == 9 for _, _, reply in fetch))
        malformed = new_state_message((1 << 32) | 1, [operation_entry(4, b"A")], 4)
        rust.deliver(0, malformed, sender=1)
        malformed_frontier = rust.progress(0).accepted - 2
        valid = new_state_message((1 << 32) | 1, [operation_entry(3, b"A")], 3)
        rust.deliver(0, valid, sender=1)
        valid_frontier = rust.progress(0).accepted - 2

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        malformed_result = rattle.transfer([Entry(2, Ballot(1, 0), 65)])
        valid_result = rattle.transfer([Entry(1, Ballot(1, 0), 65)])
        self.assertEqual((malformed_frontier, valid_frontier), (malformed_result, valid_result))
        self.assertEqual((malformed_frontier, valid_frontier), (0, 1))

    def test_commit_is_a_contiguous_prefix(self):
        rust = self.rust()
        first = next(message for _, to, message in rust.propose(b"A", 1) if to == 1)
        second = next(message for _, to, message in rust.propose(b"B", 2) if to == 1)
        rust.deliver(1, first)
        self.assertTrue(message_tag(first) == 2)
        acknowledgement = next(message for _, _, message in rust.deliver(1, second) if message_tag(message) == 3)
        rust.deliver(0, acknowledgement, sender=1)
        rust_frontier = rust.progress(0).committed - 2

        rattle = self.rattle()
        self.assertEqual(rattle.prepare(), 1)
        self.assertEqual(rattle.accept(1, 42), 1)
        self.assertEqual(rattle.accept(2, 43), 1)
        self.assertEqual(rattle.commit(2, [Voted(0, 2, Ballot(1, 0), 43), Voted(1, 2, Ballot(1, 0), 43)]), 0)
        self.assertEqual(rattle.commit(1, [Voted(0, 1, Ballot(1, 0), 42), Voted(1, 1, Ballot(1, 0), 42)]), 1)
        self.assertEqual(rattle.commit(2, [Voted(0, 2, Ballot(1, 0), 43), Voted(1, 2, Ballot(1, 0), 43)]), 1)
        self.assertEqual(rust_frontier, rattle.progress()[0])
        self.assertEqual(rust_frontier, 2)


if __name__ == "__main__":
    argv = sys.argv[:1]
    unittest.main(argv=argv)
