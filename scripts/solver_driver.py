#!/usr/bin/env python3
"""The driver for the solver's C API (`docs/solver-c-abi.md`).

Solver, fold and pivot are the abstract capabilities; Planner, Reducer and
runtime-overlap kernel are their concrete expressions. This driver
exercises the Planner and Reducer directly through the C API. The Planner
checks candidates with the Reducer; a host uses that same Reducer at the
committed reconfiguration upcall. The leader's runtime pivot is exercised
separately by overlap_driver.py and by the assembled Maelstrom host.

Glue, and nothing more: the script loads the built library with `ctypes`,
declares `uvr_solve` and `uvr_fold`, and sends them four requests: the
replacement of one member of a three-member configuration, the fold of the
path that came back, a malformed request and a target no legal path reaches.
Each status is checked and each response is printed; any surprise ends the
script with a non-zero status. It plays the host: it states the target
configuration and asks the Planner for a path, and never selects a view, a
ballot or a nomination (`docs/architecture.md` Q3). Standard library only.
"""

import ctypes
import glob
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

OK, NO_PLAN, MALFORMED, REFUSED, TOO_SMALL, PANICKED = range(6)
NAMES = {
    OK: "UVR_SOLVE_OK",
    NO_PLAN: "UVR_SOLVE_NO_PLAN",
    MALFORMED: "UVR_SOLVE_MALFORMED",
    REFUSED: "UVR_SOLVE_REFUSED",
    TOO_SMALL: "UVR_SOLVE_TOO_SMALL",
    PANICKED: "UVR_SOLVE_PANICKED",
}

# The wire discriminants of `SystemOperation` (`src/configuration-model.rs`).
OPERATIONS = {
    1: ("Void", ""),
    2: ("Init", "N"),
    3: ("Increment", "id"),
    4: ("Decrement", "id"),
    5: ("Double", ""),
    6: ("Halve", ""),
    7: ("Join", "host id u32"),
    8: ("Leave", "id"),
    9: ("Batch", "N"),
    10: ("Nominate", "u32 u32"),
}


def load():
    """The `c-abi` library cargo built: the shared object on this platform."""
    candidates = sorted(
        glob.glob(os.path.join(ROOT, "target", "debug", "libuvr.dylib"))
        + glob.glob(os.path.join(ROOT, "target", "debug", "libuvr.so"))
    )
    if not candidates:
        raise SystemExit("no target/debug/libuvr.{dylib,so}: build with `cargo build --features c-abi`")
    return ctypes.CDLL(candidates[0])


def declare(lib):
    """Declares the two calls; each takes bytes in, bytes out and a length."""
    signature = [
        ctypes.c_char_p,
        ctypes.c_size_t,
        ctypes.c_char_p,
        ctypes.c_size_t,
        ctypes.POINTER(ctypes.c_size_t),
    ]
    for name in ("uvr_solve", "uvr_fold"):
        call = getattr(lib, name)
        call.argtypes = signature
        call.restype = ctypes.c_int32
    return lib.uvr_solve, lib.uvr_fold


def call(fn, name, request, out_cap):
    """One call. Returns the status and the response bytes."""
    out = ctypes.create_string_buffer(out_cap) if out_cap else None
    out_len = ctypes.c_size_t(0)
    status = fn(request, len(request), out, out_cap, ctypes.byref(out_len))
    return status, (out.raw[: out_len.value] if status == OK and out else b""), out_len.value


def exchange(fn, name, request):
    """A call with a buffer that grows until the response fits."""
    status, response, needed = call(fn, name, request, 0)
    if status == TOO_SMALL:
        status, response, needed = call(fn, name, request, needed)
    print(f"{name}: {len(request)}-byte request -> {NAMES.get(status, status)}, {len(response)} bytes")
    return status, response


def member(system, node, weight):
    return system.to_bytes(16, "big") + node.to_bytes(16, "big") + struct.pack(">I", weight)


def configuration(era, members):
    return struct.pack(">II", era, len(members)) + b"".join(members)


def read_operations(data, offset):
    """Reads an operation list; returns the operations read and the next offset."""
    (count,) = struct.unpack_from(">I", data, offset)
    offset += 4
    operations = []
    for _ in range(count):
        discriminant = data[offset]
        offset += 1
        name, fields = OPERATIONS[discriminant]
        values = []
        for field in fields.split():
            # `id` and `host` are 16-byte identifiers, `u32` a four-byte
            # integer and `N` a nested operation list.
            width = {"id": 16, "host": 16, "u32": 4}.get(field)
            if width:
                (value,) = struct.unpack_from(f">{width}s", data, offset)
                offset += width
                values.append(str(int.from_bytes(value, "big")))
            else:
                inner, offset = read_operations(data, offset)
                values.append("[" + ", ".join(inner) + "]")
        operations.append(name + "(" + ", ".join(values) + ")")
    return operations, offset


def describe_operations(data):
    operations, offset = read_operations(data, 0)
    if offset != len(data):
        raise SystemExit(f"the path holds {len(data)} bytes and {offset} were read")
    for index, operation in enumerate(operations):
        print(f"  path[{index}]: {operation}")
    return operations


def describe_steps(data):
    (count,) = struct.unpack_from(">I", data, 0)
    offset = 4
    for _ in range(count):
        (slot, era, view) = struct.unpack_from(">QII", data, offset)
        offset += 16
        operations, offset = read_operations(data, offset)
        print(f"  slot {slot}: era {era}, view {view}, operations {', '.join(operations)}")
    if offset != len(data):
        raise SystemExit(f"the fold holds {len(data)} bytes and {offset} were read")


def expect(actual, wanted, what):
    if actual != wanted:
        raise SystemExit(f"{what}: wanted {NAMES[wanted]}, got {NAMES.get(actual, actual)}")
    print(f"  {what}: {NAMES[actual]}")


def main():
    solve, fold = declare(load())

    current = configuration(1, [member(9, 1, 1), member(9, 2, 1), member(9, 3, 1)])
    target = configuration(1, [member(9, 1, 1), member(9, 2, 1), member(9, 4, 1)])

    print("plan: replace member 3 by member 4 in a three-member configuration")
    status, path = exchange(solve, "uvr_solve", current + target)
    expect(status, OK, "the replacement is reachable")
    if not path:
        raise SystemExit("the path is empty")
    describe_operations(path)

    print("fold: the planned path from era 1, view 1, slot 2")
    request = struct.pack(">IIQ", 1, 1, 2) + current + path
    status, steps = exchange(fold, "uvr_fold", request)
    expect(status, OK, "the planned path folds")
    describe_steps(steps)

    print("malformed: a request too short to hold two configurations")
    status, _ = exchange(solve, "uvr_solve", current[: current.index(b"", 20) - 1][: 7])
    expect(status, MALFORMED, "a truncated request")

    print("no plan: from the three-member configuration to the empty one")
    status, response = exchange(solve, "uvr_solve", current + configuration(0, []))
    expect(status, NO_PLAN, "no member leaves for an empty era 0")
    if response:
        raise SystemExit(f"no plan came back with {len(response)} bytes")

    print("all statuses as expected")
    return 0


if __name__ == "__main__":
    sys.exit(main())
