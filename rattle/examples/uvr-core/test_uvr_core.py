#!/usr/bin/env python3
"""Drive the proved UVR core through its C ABI."""

import ctypes
import pathlib
import unittest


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
        self.libc = ctypes.CDLL(None)
        self.libc.aligned_alloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
        self.libc.aligned_alloc.restype = ctypes.c_void_p
        self.libc.free.argtypes = [ctypes.c_void_p]
        align = self.lib.uvr_replica_align()
        size = self.lib.uvr_replica_size()
        self.state = self.libc.aligned_alloc(align, (size + align - 1) // align * align)
        self.assertTrue(self.state)
        self.lib.uvr_genesis(self.state)

    def tearDown(self):
        self.lib.uvr_clear(self.state)
        self.libc.free(self.state)

    def prepare(self, era, view):
        frame = era.to_bytes(4, "little") + view.to_bytes(4, "little")
        reply = ctypes.create_string_buffer(1)
        written = self.lib.uvr_prepare(self.state, frame, len(frame), reply, 1)
        self.assertEqual(written, 1)
        return reply.raw[0]

    def accept(self, slot, era, view, value):
        frame = b"".join(
            word.to_bytes(width, "little")
            for word, width in ((slot, 8), (era, 4), (view, 4), (value, 8))
        )
        reply = ctypes.create_string_buffer(1)
        written = self.lib.uvr_accept(self.state, frame, len(frame), reply, 1)
        self.assertEqual(written, 1)
        return reply.raw[0]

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

    def test_later_ballot_replaces_uncommitted_entry(self):
        self.assertEqual(self.prepare(1, 1), 1)
        self.assertEqual(self.accept(0, 1, 1, 42), 0)
        self.assertEqual(self.accept(1, 1, 1, 42), 1)
        self.assertEqual(self.prepare(2, 0), 1)
        self.assertEqual(self.accept(1, 2, 0, 99), 1)
        self.assertEqual(self.accept(1, 2, 0, 42), 0)


if __name__ == "__main__":
    unittest.main()
