#!/usr/bin/env python3
"""Drive the proved UVR core through its C ABI."""

import ctypes
import pathlib
import unittest


class Ballot(ctypes.Structure):
    _fields_ = [("era", ctypes.c_uint32), ("view", ctypes.c_uint32)]


class Entry(ctypes.Structure):
    _fields_ = [("slot", ctypes.c_uint64), ("at", Ballot), ("value", ctypes.c_uint64)]


class Member(ctypes.Structure):
    _fields_ = [("id", ctypes.c_uint64), ("weight", ctypes.c_uint64)]


class Voted(ctypes.Structure):
    _fields_ = [("id", ctypes.c_uint64), ("slot", ctypes.c_uint64), ("at", Ballot), ("value", ctypes.c_uint64)]


ROOT = pathlib.Path(__file__).resolve().parents[2]
LIBRARY = ROOT / "bazel-bin/examples/uvr-core/uvr_core_lib"


class CoreTests(unittest.TestCase):
    def setUp(self):
        self.lib = ctypes.CDLL(str(LIBRARY))
        self.lib.uvr_replica_size.restype = ctypes.c_size_t
        self.lib.uvr_replica_align.restype = ctypes.c_size_t
        self.lib.uvr_genesis.argtypes = [ctypes.c_void_p]
        self.lib.uvr_clear.argtypes = [ctypes.c_void_p]
        self.lib.uvr_prepare.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_size_t,
            ctypes.c_void_p,
            ctypes.c_size_t,
        ]
        self.lib.uvr_prepare.restype = ctypes.c_size_t
        self.lib.uvr_accept.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_size_t,
            ctypes.c_void_p,
            ctypes.c_size_t,
        ]
        self.lib.uvr_accept.restype = ctypes.c_size_t
        for name in ("uvr_transfer", "uvr_install", "uvr_start_view"):
            getattr(self.lib, name).restype = ctypes.c_size_t
        self.lib.uvr_apply.restype = ctypes.c_size_t
        self.lib.uvr_commit.restype = ctypes.c_size_t
        slice5 = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]
        self.lib.uvr_transfer.argtypes = slice5
        self.lib.uvr_apply.argtypes = slice5
        slice7 = slice5 + [ctypes.c_void_p, ctypes.c_size_t]
        self.lib.uvr_install.argtypes = slice7
        self.lib.uvr_start_view.argtypes = slice7
        self.lib.uvr_select.argtypes = [ctypes.c_void_p, ctypes.c_size_t] * 3
        self.lib.uvr_select.restype = ctypes.c_size_t
        self.lib.uvr_commit.argtypes = slice7 + [ctypes.c_void_p, ctypes.c_size_t]
        self.libc = ctypes.CDLL(None)
        self.libc.aligned_alloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
        self.libc.aligned_alloc.restype = ctypes.c_void_p
        self.libc.free.argtypes = [ctypes.c_void_p]
        align = self.lib.uvr_replica_align()
        size = self.lib.uvr_replica_size()
        self.state = self.libc.aligned_alloc(align, (size + align - 1) // align * align)
        self.assertTrue(self.state)
        self.lib.uvr_genesis.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
        members = [Member(0, 1), Member(1, 1), Member(2, 1)]
        member_array = (Member * len(members))(*members)
        self.lib.uvr_genesis(self.state, member_array, len(members))

    def tearDown(self):
        self.lib.uvr_clear(self.state)
        self.libc.free(self.state)

    def prepare(self, era, view):
        frame = era.to_bytes(4, "little") + view.to_bytes(4, "little")
        reply = ctypes.create_string_buffer(1)
        written = self.lib.uvr_prepare(self.state, frame, len(frame), reply, 1)
        self.assertEqual(written, 1)
        return reply.raw[0]

    def accept(self, slot, era, view, value, sender=None):
        # The primary of a view is the positive-weight membership indexed by the view.
        sender = view % 3 if sender is None else sender
        frame = b"".join(
            word.to_bytes(width, "little")
            for word, width in ((sender, 8), (slot, 8), (era, 4), (view, 4), (value, 8))
        )
        reply = ctypes.create_string_buffer(1)
        written = self.lib.uvr_accept(self.state, frame, len(frame), reply, 1)
        self.assertEqual(written, 1)
        return reply.raw[0]

    def test_prepare_from_a_non_primary_is_refused(self):
        self.assertEqual(self.prepare(1, 1), 1)
        # Member 2 is not the primary of view 1 (1 mod 3).
        self.assertEqual(self.accept(1, 1, 1, 42, sender=2), 0)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)

    def test_promise_floor(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.prepare(1, 1), 0)
        self.assertEqual(self.prepare(0, 99), 0)
        self.assertEqual(self.prepare(1, 2), 1)
        self.assertEqual(self.prepare(1, 1), 0)
        self.assertEqual(self.prepare(2, 0), 1)

    def test_acceptance_guards_and_retransmission(self):
        self.assertEqual(self.accept(0, 1, 1, 42), 0)
        self.assertEqual(self.accept(1, 1, 1, 42), 0)
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        self.assertEqual(self.accept(1, 1, 1, 43), 0)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        self.assertEqual(self.accept(3, 1, 1, 99), 0)
        self.assertEqual(self.accept(2, 1, 1, 99), 1)
        self.assertEqual(self.accept(1, 0, 9, 7), 0)

    def test_malformed_frames_write_nothing(self):
        reply = ctypes.create_string_buffer(1)
        short = bytes(7)
        self.assertEqual(self.lib.uvr_prepare(self.state, short, len(short), reply, 1), 0)
        valid = (1).to_bytes(4, "little") + (1).to_bytes(4, "little")
        self.assertEqual(self.lib.uvr_prepare(self.state, valid, len(valid), reply, 0), 0)
        self.assertEqual(self.prepare(1, 1), 1)

    @staticmethod
    def pointer(value):
        return ctypes.c_void_p(ctypes.addressof(value))

    def one_byte_reply(self, name, frame, entries=(), members=None, votes=None):
        reply = ctypes.create_string_buffer(1)
        entry_array = (Entry * len(entries))(*entries)
        args = [self.state, frame, len(frame)]
        if name == "uvr_transfer":
            args = [self.state]
        if name in ("uvr_transfer", "uvr_install", "uvr_start_view"):
            args += [entry_array, len(entries)]
        if name == "uvr_commit":
            member_array = (Member * len(members))(*members)
            vote_array = (Voted * len(votes))(*votes)
            args += [member_array, len(members), vote_array, len(votes)]
        args += [reply, 1]
        written = getattr(self.lib, name)(*args)
        self.assertEqual(written, 1)
        return reply.raw[0]

    def test_commit_and_apply_frontiers(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        members = [Member(0, 1), Member(1, 1), Member(2, 1)]
        frame = (1).to_bytes(8, "little")
        at = Ballot(1, 1)
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=members, votes=[Voted(0, 1, at, 42)]), 0)
        # A majority of identities is not a choice: the votes must carry the entry's ballot and value.
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=members, votes=[Voted(0, 1, Ballot(2, 0), 42), Voted(1, 1, Ballot(2, 0), 42)]), 0)
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=members, votes=[Voted(0, 1, at, 99), Voted(1, 1, at, 99)]), 0)
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=members, votes=[Voted(0, 1, at, 42), Voted(1, 1, at, 42)]), 1)
        self.assertEqual(self.one_byte_reply("uvr_apply", frame), 1)
        self.assertEqual(self.one_byte_reply("uvr_apply", frame), 0)

    def test_duplicate_configuration_member_cannot_make_a_majority(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        duplicated = [Member(0, 1), Member(0, 1), Member(2, 1)]
        frame = (1).to_bytes(8, "little")
        at = Ballot(1, 1)
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=duplicated, votes=[Voted(0, 1, at, 42)]), 0)
        members = [Member(0, 1), Member(1, 1), Member(2, 1)]
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=members, votes=[Voted(0, 1, at, 42), Voted(1, 1, at, 42)]), 1)

    def test_transfer_empty_into_fresh_state(self):
        self.assertEqual(self.one_byte_reply("uvr_transfer", b"", []), 1)

    def test_transfer_before_commit(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        entry = Entry(1, Ballot(1, 1), 42)
        self.assertEqual(self.one_byte_reply("uvr_transfer", b"", [entry]), 1)

    def test_install_and_transfer_retain_commitment(self):
        self.test_commit_and_apply_frontiers()
        entry = Entry(1, Ballot(1, 1), 42)
        self.assertEqual(self.one_byte_reply("uvr_transfer", b"", [entry]), 1)
        self.assertEqual(self.one_byte_reply("uvr_transfer", b"", []), 0)
        self.assertEqual(self.one_byte_reply("uvr_install", bytes(8), [entry]), 1)
        conflict = Entry(1, Ballot(1, 1), 43)
        self.assertEqual(self.one_byte_reply("uvr_install", bytes(8), [conflict]), 0)

    def test_install_requires_contiguous_slots(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        malformed = Entry(3, Ballot(1, 1), 99)
        self.assertEqual(self.one_byte_reply("uvr_install", (1).to_bytes(8, "little"), [malformed]), 0)
        valid = Entry(2, Ballot(1, 1), 99)
        self.assertEqual(self.one_byte_reply("uvr_install", (1).to_bytes(8, "little"), [valid]), 1)

    def test_start_view_installs_the_selected_suffix(self):
        self.test_commit_and_apply_frontiers()
        entry = Entry(1, Ballot(1, 1), 42)
        frame = (2).to_bytes(4, "little") + (0).to_bytes(4, "little") + bytes(8)
        self.assertEqual(self.one_byte_reply("uvr_start_view", frame, [entry]), 1)
        self.assertEqual(self.one_byte_reply("uvr_start_view", frame, [entry]), 0)

    def test_start_view_admits_the_selected_new_ballot(self):
        self.assertEqual(self.prepare(1, 1), 1)
        entry = Entry(1, Ballot(2, 0), 42)
        frame = (2).to_bytes(4, "little") + bytes(4) + bytes(8)
        self.assertEqual(self.one_byte_reply("uvr_start_view", frame, [entry]), 1)
        self.assertEqual(self.accept(1, 2, 0, 42), 1)

    def test_installed_suffix_slots_are_contiguous(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        # A suffix for base 1 continues at slot 2; an entry numbered 5 there is not contiguous.
        wrong = Entry(5, Ballot(1, 1), 7)
        self.assertEqual(self.one_byte_reply("uvr_install", (1).to_bytes(8, "little"), [wrong]), 0)
        right = Entry(2, Ballot(1, 1), 7)
        self.assertEqual(self.one_byte_reply("uvr_install", (1).to_bytes(8, "little"), [right]), 1)
        wrong_transfer = Entry(5, Ballot(1, 1), 7)
        self.assertEqual(self.one_byte_reply("uvr_transfer", b"", [wrong_transfer]), 0)

    def test_select_uses_view_then_length(self):
        retained = (ctypes.c_uint64 * 4)(1, 3, 3, 2)
        lengths = (ctypes.c_uint64 * 4)(9, 2, 5, 8)
        reply = ctypes.create_string_buffer(8)
        written = self.lib.uvr_select(retained, 4, lengths, 4, reply, 8)
        self.assertEqual(written, 8)
        self.assertEqual(int.from_bytes(reply.raw, "little"), 2)

    def test_committed_entry_is_immutable(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        members = [Member(0, 1), Member(1, 1), Member(2, 1)]
        frame = (1).to_bytes(8, "little")
        self.assertEqual(self.one_byte_reply("uvr_commit", frame, members=members, votes=[0, 1]), 1)
        self.assertEqual(self.one_byte_reply("uvr_apply", frame), 1)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        self.assertEqual(self.prepare(2, 0), 1)
        self.assertEqual(self.accept(1, 2, 0, 99), 0)
        self.assertEqual(self.accept(1, 2, 0, 42), 0)

    def test_later_ballot_replaces_uncommitted_entry(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(0, 1, 1, 42), 0)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        self.assertEqual(self.prepare(2, 0), 1)
        self.assertEqual(self.accept(1, 2, 0, 99), 1)
        self.assertEqual(self.accept(1, 2, 0, 42), 0)

    def test_committed_entry_is_immutable(self):
        self.test_commit_and_apply_frontiers()
        self.assertEqual(self.prepare(2, 0), 1)
        self.assertEqual(self.accept(1, 2, 0, 99), 0)
        self.assertEqual(self.accept(1, 2, 0, 42), 0)
        self.assertEqual(self.accept(2, 2, 0, 99), 1)


if __name__ == "__main__":
    unittest.main()
