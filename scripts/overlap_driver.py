#!/usr/bin/env python3
"""The ctypes bindings and driver for the runtime-overlap C API
(`docs/runtime-overlap-c-abi.md`).

Solver, fold and pivot are the abstract capabilities; Planner, Reducer and
runtime-overlap kernel are their concrete expressions. This driver
exercises the pivot's overlap C API directly, playing the leader's host
during evidence collection, casting and certified resumption. Planning and
the eventual commit-side fold are separate interactions, illustrated in
docs/solver-c-abi.md. The Maelstrom Python host reaches this kernel through
the selected core library's C ABI.

Glue, and nothing more. The bindings load the built library and declare the
eight `uvr_overlap_*` calls. The driver then plays the host: it keeps the
boundary and the runtime bytes exactly as a host would keep them, walks the
collect, cast and install sequence of the Java example boundary, and offers the
mutations. Every status, returned state and guard is checked; any
surprise ends the script with a non-zero status. The script holds no protocol
logic and no state beyond the bytes the calls return. Standard library only.
"""

import ctypes
import argparse
import glob
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

OK = 0
UNKNOWN_SENDER, STALE_TARGET, DUPLICATE, NONMEMBER, LEADER = 1, 2, 3, 4, 5
KIND, STATE, REPORT, SLOT = 6, 7, 8, 9
REFUSED, MALFORMED, TOO_SMALL, PANICKED = -1, -2, -3, -4
NAMES = {
    OK: "UVR_OVERLAP_OK",
    UNKNOWN_SENDER: "UVR_OVERLAP_UNCHANGED_UNKNOWN_SENDER",
    STALE_TARGET: "UVR_OVERLAP_UNCHANGED_STALE_TARGET",
    DUPLICATE: "UVR_OVERLAP_UNCHANGED_DUPLICATE",
    NONMEMBER: "UVR_OVERLAP_UNCHANGED_NONMEMBER",
    LEADER: "UVR_OVERLAP_UNCHANGED_LEADER",
    KIND: "UVR_OVERLAP_UNCHANGED_KIND",
    STATE: "UVR_OVERLAP_UNCHANGED_STATE",
    REPORT: "UVR_OVERLAP_UNCHANGED_REPORT",
    SLOT: "UVR_OVERLAP_UNCHANGED_SLOT",
    REFUSED: "UVR_OVERLAP_REFUSED",
    MALFORMED: "UVR_OVERLAP_MALFORMED",
    TOO_SMALL: "UVR_OVERLAP_TOO_SMALL",
    PANICKED: "UVR_OVERLAP_PANICKED",
}

# The kernel's own states and evidence kinds, as the header names them.
COLLECTING, CAST, ABORTED = 0, 1, 2
PROMISE, ACCEPTANCE = 1, 2

CALLS = (
    "uvr_overlap_open",
    "uvr_overlap_promise",
    "uvr_overlap_acceptance",
    "uvr_overlap_ready",
    "uvr_overlap_cast",
    "uvr_overlap_abort",
    "uvr_overlap_guards",
    "uvr_overlap_install",
)


def load(path=None):
    """The `c-abi` library cargo built: the shared object on this platform."""
    if path:
        return ctypes.CDLL(path)
    candidates = sorted(
        glob.glob(os.path.join(ROOT, "target", "debug", "libuvr.dylib"))
        + glob.glob(os.path.join(ROOT, "target", "debug", "libuvr.so"))
    )
    if not candidates:
        raise SystemExit("no target/debug/libuvr.{dylib,so}: build with `cargo build --features c-abi`")
    return ctypes.CDLL(candidates[0])


def bind(lib):
    """Declares the eight calls; each takes bytes in, bytes out and a length."""
    signature = [
        ctypes.c_char_p,
        ctypes.c_size_t,
        ctypes.c_char_p,
        ctypes.c_size_t,
        ctypes.POINTER(ctypes.c_size_t),
    ]
    calls = {}
    for name in CALLS:
        call = getattr(lib, name)
        call.argtypes = signature
        call.restype = ctypes.c_int32
        calls[name] = call
    return calls


class Host:
    """The host's side of the API: one call per method, state held by the caller."""

    def __init__(self, calls):
        self.calls = calls
        self.checks = 0

    def call(self, name, request, out_cap):
        """One call. Returns the status, the response bytes and the length."""
        out = ctypes.create_string_buffer(out_cap) if out_cap else None
        out_len = ctypes.c_size_t(0)
        status = self.calls[name](request, len(request), out, out_cap, ctypes.byref(out_len))
        response = out.raw[: out_len.value] if status == OK and out else b""
        return status, response, out_len.value

    def exchange(self, name, request):
        """A call with a buffer that grows until the response fits."""
        status, response, needed = self.call(name, request, 0)
        if status == TOO_SMALL:
            status, response, needed = self.call(name, request, needed)
        if status != OK:
            raise SystemExit(f"{name}: wanted {NAMES[OK]}, got {NAMES.get(status, status)}")
        print(f"  {name}: {len(request)}-byte request -> {NAMES[status]}, {len(response)} bytes")
        return response

    def expect(self, name, request, wanted):
        """A call whose status is checked; returns the length it reported."""
        status, _, length = self.call(name, request, 0)
        if status != wanted:
            raise SystemExit(f"{name}: wanted {NAMES[wanted]}, got {NAMES.get(status, status)}")
        if status != TOO_SMALL and length != 0:
            raise SystemExit(f"{name}: {NAMES[status]} came back with a length of {length}")
        self.checks += 1
        print(f"  {name}: {NAMES[status]}")
        return length

    # -- encoders, the byte layout of docs/runtime-overlap-c-abi.md ------------

    @staticmethod
    def numbers(items):
        return struct.pack(">I", len(items)) + b"".join(struct.pack(">Q", item) for item in items)

    @staticmethod
    def flags(items):
        return struct.pack(">I", len(items)) + bytes(items)

    def boundary(self, nodes, old_weights, new_weights, active_q, q_prime, leader, old_era,
                 old_view, new_era, new_view, suffix_boundary):
        return (self.numbers(nodes) + self.numbers(old_weights) + self.numbers(new_weights)
                + self.flags(active_q) + self.flags(q_prime) + struct.pack(">I", leader)
                + self.numbers([old_era, old_view, new_era, new_view, suffix_boundary])[4:])

    def promise(self, runtime, kind, sender, era, view, valid):
        return runtime + struct.pack(">BIQQ?", kind, sender, era, view, valid)

    def acceptance(self, acceptors, members, slot, ballot, kind, sender, message_slot, era,
                   view, valid):
        return (self.flags(acceptors) + self.flags(members)
                + self.numbers([slot, ballot[0], ballot[1]])[4:]
                + struct.pack(">BI", kind, sender)
                + self.numbers([message_slot, era, view])[4:] + struct.pack(">?", valid))

    def cast_request(self, boundary, runtime, acceptors, committed=True, valid_suffix=True,
                     frontier=7, fence=False):
        guards = self.flags(acceptors) + struct.pack("??", committed, valid_suffix)
        return (boundary + runtime + guards + struct.pack(">Q", frontier) + struct.pack(">?", fence))

    # -- decoders ---------------------------------------------------------------

    @staticmethod
    def runtime(state):
        """The fields of a runtime, in the header's order."""
        (seen,) = struct.unpack_from(">I", state, 0)
        at = 4 + seen
        (prime,) = struct.unpack_from(">I", state, at)
        at += 4 + prime
        leader, status, promised, open_ = struct.unpack_from(">IB??", state, at)
        at += 7
        era, view, target_era, target_view, boundary = struct.unpack_from(">5Q", state, at)
        return {
            "seen_promise": list(state[4:4 + seen]),
            "q_prime": list(state[8 + seen:8 + seen + prime]),
            "leader": leader,
            "state": status,
            "self_promised": promised,
            "old_proposal_open": open_,
            "ballot": (era, view),
            "target": (target_era, target_view),
            "suffix_boundary": boundary,
        }


def boundary(host):
    """The Java example boundary: three nodes, the leader is the third."""
    return host.boundary([10, 20, 30], [1, 1, 1], [0, 1, 2], [1, 0, 1], [0, 1, 1], 2, 4, 0, 5, 1, 7)


def collected(host, surface):
    """A runtime that holds the one nonleader promise the witness needs."""
    empty = host.exchange("uvr_overlap_open", surface)
    return empty, host.exchange("uvr_overlap_promise",
                                host.promise(empty, PROMISE, 1, 5, 1, True))


def expect(actual, wanted, what):
    if actual != wanted:
        raise SystemExit(f"{what}: wanted {wanted}, got {actual}")
    print(f"  {what}: {actual}")


def sequence(host):
    """Collect, cast and install on the example boundary."""
    print("open: the example boundary starts a collection")
    surface = boundary(host)
    empty, state = collected(host, surface)
    fresh = host.runtime(empty)
    expect((fresh["state"], fresh["self_promised"], fresh["old_proposal_open"]),
           (COLLECTING, False, True), "a fresh runtime")
    expect((fresh["ballot"], fresh["target"], fresh["suffix_boundary"]), ((4, 0), (5, 1), 7),
           "the old ballot, the target and the boundary")
    expect(host.runtime(state)["seen_promise"], [0, 1, 0], "the admitted promise")

    print("ready: the witness is covered; before it, it is not")
    ready = lambda runtime, **guards: host.exchange(  # noqa: E731
        "uvr_overlap_ready", host.cast_request(surface, runtime, [0, 0, 0], **guards))[0]
    expect(ready(empty), 0, "no promise: not ready")
    expect(ready(state), 1, "the promise: ready")
    expect(ready(state, committed=False), 0, "successor uncommitted: not ready")
    expect(ready(state, valid_suffix=False), 0, "suffix report invalid: not ready")
    expect(ready(state, frontier=6), 0, "pipeline frontier behind the boundary: not ready")
    expect(ready(state, fence=True), 0, "a superseding fence: not ready")

    print("cast: not before readiness; once, and never twice")
    host.expect("uvr_overlap_cast", host.cast_request(surface, empty, [0, 0, 0]), REFUSED)
    cast_bytes = host.exchange("uvr_overlap_cast", host.cast_request(surface, state, [0, 0, 0]))
    cast = host.runtime(cast_bytes)
    expect((cast["state"], cast["self_promised"], cast["old_proposal_open"]),
           (CAST, True, False), "the cast runtime")
    expect((cast["ballot"], cast["seen_promise"]), ((5, 1), [0, 1, 0]),
           "the promise advanced with the ballot; the evidence is kept")
    host.expect("uvr_overlap_cast", host.cast_request(surface, cast_bytes, [0, 0, 0]), REFUSED)

    print("guards: the channel closes, the promise holds, phase one completes")
    guards = lambda runtime, era, view: list(  # noqa: E731
        host.exchange("uvr_overlap_guards", runtime + struct.pack(">QQ", era, view)))
    expect(guards(empty, 4, 0), [1, 1, 0], "while collecting")
    expect(guards(cast_bytes, 4, 0), [0, 0, 1], "below the promise")
    expect(guards(cast_bytes, 5, 1), [0, 1, 1], "at the promise")

    print("install: only the greatest reported value, only at the target era")
    reports = host.numbers([7, 7, 8]) + host.numbers([3, 4, 4]) + host.numbers([0, 0, 1]) \
        + host.numbers([100, 200, 300])
    install = lambda runtime, slot, era, value: host.exchange(  # noqa: E731
        "uvr_overlap_install", runtime + reports + struct.pack(">QQQ", slot, era, value))[0]
    expect(install(cast_bytes, 7, 5, 200), 1, "the greatest report for slot 7")
    expect(install(cast_bytes, 7, 5, 100), 0, "an older report's value")
    expect(install(cast_bytes, 9, 5, 999), 1, "a free slot")
    expect(install(cast_bytes, 7, 4, 200), 0, "the old era")
    expect(install(cast_bytes, 7, 6, 200), 1, "the target's next era")
    expect(install(cast_bytes, 7, 7, 200), 0, "an era beyond the target's next")
    expect(install(state, 7, 5, 200), 0, "before the cast")

    print("abort: only while collecting, and it advances nothing")
    aborted = host.exchange("uvr_overlap_abort", empty)
    fresh = host.runtime(aborted)
    expect((fresh["state"], fresh["self_promised"], fresh["old_proposal_open"], fresh["ballot"],
            fresh["seen_promise"]), (ABORTED, False, False, (4, 0), [0, 0, 0]), "an aborted runtime")
    host.expect("uvr_overlap_abort", aborted, REFUSED)
    host.expect("uvr_overlap_abort", cast_bytes, REFUSED)
    return surface, empty, state, cast_bytes


def refusals(host, surface, empty, state, cast_bytes):
    """Every named refusal of both admissions, and the malformed controls."""
    print("promise: every named refusal leaves the evidence unchanged")
    for kind, sender, era, valid, wanted in [
        (PROMISE, 1, 5, True, DUPLICATE),
        (PROMISE, 9, 5, True, UNKNOWN_SENDER),
        (PROMISE, 0, 5, True, NONMEMBER),
        (PROMISE, 2, 5, True, LEADER),
        (PROMISE, 1, 4, True, STALE_TARGET),
        (ACCEPTANCE, 0, 5, True, KIND),
    ]:
        status, _, _ = host.call("uvr_overlap_promise", host.promise(state, kind, sender, era, 1, valid), 0)
        if status != wanted:
            raise SystemExit(f"promise {kind}/{sender}/{era}: wanted {NAMES[wanted]}, got {NAMES.get(status, status)}")
        host.checks += 1
        print(f"  promise {kind}/{sender}/{era}: {NAMES[status]}")
    status, _, _ = host.call("uvr_overlap_promise", host.promise(empty, PROMISE, 1, 5, 1, False), 0)
    if status != REPORT:
        raise SystemExit(f"an invalid report: wanted {NAMES[REPORT]}, got {NAMES.get(status, status)}")
    host.checks += 1
    print(f"  an invalid report: {NAMES[status]}")
    host.expect("uvr_overlap_promise", host.promise(cast_bytes, PROMISE, 0, 5, 1, True), STATE)
    expect(host.runtime(state)["seen_promise"], [0, 1, 0], "the refusals recorded nothing")

    print("acceptance: every named refusal leaves the set unchanged")
    members = [1, 1, 1]
    acceptors = list(host.exchange(
        "uvr_overlap_acceptance",
        host.acceptance([0, 0, 0], members, 7, (4, 0), ACCEPTANCE, 2, 7, 4, 0, True))[4:])
    expect(acceptors, [0, 0, 1], "the admitted acceptance")
    for kind, sender, slot, era, valid, wanted in [
        (ACCEPTANCE, 2, 7, 4, True, DUPLICATE),
        (ACCEPTANCE, 9, 7, 4, True, UNKNOWN_SENDER),
        (ACCEPTANCE, 0, 7, 5, True, STALE_TARGET),
        (ACCEPTANCE, 0, 8, 4, True, SLOT),
        (PROMISE, 0, 7, 4, True, KIND),
        (ACCEPTANCE, 0, 7, 4, False, REPORT),
    ]:
        host.expect("uvr_overlap_acceptance",
                    host.acceptance(acceptors, members, 7, (4, 0), kind, sender, slot, era, 0, valid),
                    wanted)
    host.expect("uvr_overlap_acceptance",
                host.acceptance([0, 0, 0], [0, 1, 1], 7, (4, 0), ACCEPTANCE, 0, 7, 4, 0, True),
                NONMEMBER)

    print("malformed: a shape the kernel's contracts presuppose is refused, not evaluated")
    host.expect("uvr_overlap_open", surface[:-1], MALFORMED)
    host.expect("uvr_overlap_open", surface + b"\0", MALFORMED)
    host.expect("uvr_overlap_open", b"", MALFORMED)
    outside = bytearray(empty)
    outside[4] = 1
    host.expect("uvr_overlap_promise", host.promise(bytes(outside), PROMISE, 1, 5, 1, True), MALFORMED)
    unknown = bytearray(empty)
    unknown[18] = 9
    host.expect("uvr_overlap_abort", bytes(unknown), MALFORMED)
    host.expect("uvr_overlap_abort", empty + empty, MALFORMED)
    host.expect("uvr_overlap_acceptance",
                host.acceptance([1, 0, 0], [0, 1, 1], 7, (4, 0), ACCEPTANCE, 1, 7, 4, 0, True),
                MALFORMED)
    expect(host.runtime(empty)["seen_promise"], [0, 0, 0], "the malformed shapes recorded nothing")

    print("refused: a boundary that is not a valid surface")
    duplicate = bytearray(surface)
    duplicate[12:20] = duplicate[4:12]
    host.expect("uvr_overlap_open", bytes(duplicate), REFUSED)
    no_majority = bytearray(surface)
    no_majority[88:91] = bytes([1, 0, 0])
    host.expect("uvr_overlap_open", bytes(no_majority), REFUSED)

    print("too small: the size needed, then a buffer of exactly that size")
    needed = host.expect("uvr_overlap_open", surface, TOO_SMALL)
    status, response, _ = host.call("uvr_overlap_open", surface, needed - 1)
    if (status, len(response)) != (TOO_SMALL, 0):
        raise SystemExit(f"a short buffer: wanted {NAMES[TOO_SMALL]}, got {NAMES.get(status, status)}")
    status, response, length = host.call("uvr_overlap_open", surface, needed)
    if (status, length) != (OK, needed) or host.runtime(response) != host.runtime(empty):
        raise SystemExit("a buffer of the size needed did not return the same runtime")
    print(f"  {needed} bytes needed and sufficient")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--library", help="C ABI shared library to exercise")
    arguments = parser.parse_args()
    host = Host(bind(load(arguments.library)))
    surface, empty, state, cast_bytes = sequence(host)
    refusals(host, surface, empty, state, cast_bytes)
    print(f"all {host.checks} statuses as expected")
    return 0


if __name__ == "__main__":
    sys.exit(main())
