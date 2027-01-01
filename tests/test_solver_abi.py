"""Python black-box parity for the stateless Reducer's C ABI.

The Zig library exports only the Reducer's `uvr_fold` from the solver family;
the Planner's `uvr_solve` and `uvr_plan` have no cross-implementation parity
here (`tests/solver_c_abi.rs` exercises the Rust half natively).
"""

import ctypes
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUFFIX = "dylib" if sys.platform == "darwin" else "so"
LIBRARIES = (
    ROOT / "target" / "debug" / f"libuvr.{SUFFIX}",
    ROOT / ".tmp" / f"libuvr-zig.{SUFFIX}",
)

OK, NO_PLAN, MALFORMED, REFUSED, TOO_SMALL, PANICKED = range(6)


def member(system, node, weight):
    return system.to_bytes(16, "big") + node.to_bytes(16, "big") + struct.pack(">I", weight)


def configuration(era, members):
    return struct.pack(">II", era, len(members)) + b"".join(members)


def op(tag, payload=b""):
    return bytes((tag,)) + payload


def node_op(tag, node):
    return op(tag, node.to_bytes(16, "big"))


def join(system, node, position):
    return op(
        7,
        system.to_bytes(16, "big")
        + node.to_bytes(16, "big")
        + struct.pack(">I", position),
    )


def nominate(from_view, offset):
    return op(10, struct.pack(">II", from_view, offset))


def batch(operations):
    return op(9, struct.pack(">I", len(operations)) + b"".join(operations))


def nested_empty_batches(count):
    """`count` batch wrappers around one empty batch, outermost first."""
    operation = batch([])
    for _ in range(count - 1):
        operation = batch([operation])
    return operation


def fold_request(era, view, slot, config, operations):
    return (
        struct.pack(">IIQ", era, view, slot)
        + config
        + struct.pack(">I", len(operations))
        + b"".join(operations)
    )


def call(library, request, capacity=0):
    function = library.uvr_fold
    function.argtypes = [
        ctypes.c_char_p,
        ctypes.c_size_t,
        ctypes.c_char_p,
        ctypes.c_size_t,
        ctypes.POINTER(ctypes.c_size_t),
    ]
    function.restype = ctypes.c_int32
    output = ctypes.create_string_buffer(capacity) if capacity else None
    written = ctypes.c_size_t(0)
    status = function(
        request,
        len(request),
        output,
        capacity,
        ctypes.byref(written),
    )
    response = output.raw[: written.value] if output and status == OK else b""
    return status, written.value, response


def exchange(library, request):
    status, needed, response = call(library, request)
    if status == TOO_SMALL:
        status, written, response = call(library, request, needed)
        return status, written, response
    return status, needed, response


def cases():
    trio = configuration(1, [member(9, 1, 1), member(9, 2, 1), member(9, 3, 1)])
    void = configuration(0, [])
    init_members = [member(9, n, 1) for n in (1, 2, 3)]
    return {
        "mixed_single_operations": fold_request(
            8,
            8,
            10,
            trio,
            [node_op(3, 1), nominate(7, 2), node_op(4, 2)],
        ),
        "zero_mass_batch_with_interior_join_and_leave": fold_request(
            2,
            4,
            20,
            trio,
            [batch([join(11, 4, 1), node_op(8, 4)])],
        ),
        "unit_mass_batch": fold_request(
            2,
            4,
            20,
            trio,
            [batch([join(11, 4, 1), node_op(3, 4)])],
        ),
        "scaling_operations": fold_request(
            3,
            5,
            30,
            configuration(2, [member(9, 1, 1), member(9, 2, 1), member(9, 3, 1)]),
            [op(5)],
        ),
        "genesis_pair": fold_request(
            0,
            0,
            0,
            void,
            [op(1), op(2, struct.pack(">I", 3) + b"".join(init_members))],
        ),
        "genesis_non_unit_weight_refusal": fold_request(
            0,
            0,
            0,
            void,
            [op(1), op(2, struct.pack(">I", 3) + member(9, 1, 2) + init_members[1] + init_members[2])],
        ),
        "genesis_duplicate_refusal": fold_request(
            0,
            0,
            0,
            void,
            [op(1), op(2, struct.pack(">I", 3) + init_members[0] + init_members[0] + init_members[2])],
        ),
        "genesis_membership_cap_refusal": fold_request(
            0,
            0,
            0,
            void,
            [
                op(
                    1,
                ),
                op(
                    2,
                    struct.pack(">I", 17)
                    + b"".join(member(9, node, 1) for node in range(1, 18)),
                ),
            ],
        ),
        "empty_init_refusal": fold_request(0, 0, 1, void, [op(2, struct.pack(">I", 0))]),
        "nested_batch_refusal": fold_request(2, 4, 20, trio, [batch([batch([])])]),
        "non_solitary_scaling_batch_refusal": fold_request(
            2, 4, 20, trio, [batch([op(5), node_op(3, 1)])]
        ),
        "missing_member_refusal": fold_request(1, 1, 2, trio, [node_op(3, 99)]),
        "batch_mass_refusal": fold_request(
            2,
            4,
            20,
            trio,
            [batch([join(11, 4, 1), node_op(3, 4), node_op(3, 4)])],
        ),
        "standalone_nomination_overflow": fold_request(
            2,
            0xFFFFFFFF,
            20,
            trio,
            [nominate(0xFFFFFFFF, 1)],
        ),
        "truncated_operation": fold_request(1, 1, 2, trio, [bytes((3,))]),
        "unknown_operation": fold_request(1, 1, 2, trio, [op(0)]),
        "trailing_request_byte": fold_request(1, 1, 2, trio, []) + b"\0",
        "zero_length_request": b"",
        "void_at_wrong_slot_refusal": fold_request(0, 0, 5, void, [op(1)]),
        "operation_on_void_refusal": fold_request(1, 1, 2, void, [node_op(3, 1)]),
        "void_era_with_members_refusal": fold_request(
            0, 0, 0, configuration(0, [member(9, 1, 1)]), [op(1)]
        ),
        "empty_membership_era_refusal": fold_request(1, 1, 2, configuration(1, []), [op(1)]),
        "config_weight_over_cap_refusal": fold_request(
            1, 1, 2, configuration(1, [member(9, 1, 3)]), [op(1)]
        ),
        "config_zero_system_refusal": fold_request(
            1, 1, 2, configuration(1, [member(0, 1, 1)]), [op(1)]
        ),
        "config_duplicate_node_refusal": fold_request(
            1, 1, 2, configuration(1, [member(9, 1, 1), member(9, 1, 1)]), [op(1)]
        ),
        "config_membership_cap_refusal": fold_request(
            1,
            1,
            2,
            configuration(1, [member(9, node, 1) for node in range(1, 18)]),
            [op(1)],
        ),
        "zero_offset_nomination_refusal": fold_request(1, 1, 2, trio, [nominate(1, 0)]),
        "batch_with_nomination_refusal": fold_request(
            2, 4, 20, trio, [batch([nominate(4, 1)])]
        ),
        "batch_with_void_refusal": fold_request(2, 4, 20, trio, [batch([op(1)])]),
        "batch_with_init_refusal": fold_request(
            2, 4, 20, trio, [batch([op(2, struct.pack(">I", 1) + member(9, 1, 1))])]
        ),
        "leave_positive_weight_refusal": fold_request(1, 1, 2, trio, [node_op(8, 1)]),
        "decrement_at_total_floor_refusal": fold_request(
            1, 1, 2, configuration(1, [member(9, 1, 1)]), [node_op(4, 1)]
        ),
        "decrement_leaves_total_two": fold_request(1, 1, 2, trio, [node_op(4, 3)]),
        "join_position_beyond_length_refusal": fold_request(
            1, 1, 2, trio, [join(11, 4, 4)]
        ),
        "join_existing_node_refusal": fold_request(1, 1, 2, trio, [join(11, 1, 1)]),
        "join_zero_system_refusal": fold_request(1, 1, 2, trio, [join(0, 4, 1)]),
        "era_overflow_refusal": fold_request(
            0xFFFFFFFF, 1, 2, trio, [node_op(3, 1)]
        ),
        "slot_overflow_refusal": fold_request(
            1, 1, 0xFFFFFFFFFFFFFFFF, trio, [node_op(3, 1)]
        ),
        # Standalone-nomination placement, asserted as Rust↔Zig equality only:
        # no slot number is expected here, so these hold under either slot
        # law and the resumption lane may harden them once the law is ruled.
        "nominate_first": fold_request(
            1, 1, 2, trio, [nominate(1, 1), node_op(3, 1)]
        ),
        "nominate_middle": fold_request(
            1, 1, 2, trio, [node_op(3, 1), nominate(1, 1), node_op(4, 3)]
        ),
        "nominate_last": fold_request(
            1, 1, 2, trio, [node_op(3, 1), nominate(1, 1)]
        ),
        "two_nominations": fold_request(
            1, 1, 2, trio, [nominate(1, 1), node_op(3, 1), nominate(2, 2)]
        ),
    }


class ReducerAbiParity(unittest.TestCase):
    def test_wire_cases_match_status_and_response(self):
        for library_path in LIBRARIES:
            self.assertTrue(library_path.is_file(), f"missing library: {library_path}")
        rust = ctypes.CDLL(str(LIBRARIES[0]))
        zig = ctypes.CDLL(str(LIBRARIES[1]))
        for name, request in cases().items():
            with self.subTest(case=name):
                self.assertEqual(
                    exchange(rust, request),
                    exchange(zig, request),
                    f"{name}: request {request.hex()}",
                )

    def test_null_request_pointer_reports_solver_malformed(self):
        # `req` may be null only when `req_len` is 0 (`docs/solver-c-abi.md`);
        # a non-zero length behind a null pointer is the solver's own
        # MALFORMED, not another family's numbering.
        for library_path in LIBRARIES:
            with self.subTest(library=library_path.name):
                library = ctypes.CDLL(str(library_path))
                function = library.uvr_fold
                function.argtypes = [
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.POINTER(ctypes.c_size_t),
                ]
                function.restype = ctypes.c_int32
                written = ctypes.c_size_t(0)
                self.assertEqual(
                    function(None, 1, None, 0, ctypes.byref(written)),
                    MALFORMED,
                )
                self.assertEqual(written.value, 0)

    def test_deeply_nested_empty_batches_parse_then_refuse(self):
        # The fold refuses a nested batch wherever it meets one, so the
        # wrappers only exercise the parser: 33 wrappers are the deepest
        # boundary that already agreed, 34 is the first that must agree too.
        trio = configuration(1, [member(9, 1, 1), member(9, 2, 1), member(9, 3, 1)])
        for count in (33, 34):
            request = fold_request(2, 4, 20, trio, [nested_empty_batches(count)])
            for library_path in LIBRARIES:
                with self.subTest(count=count, library=library_path.name):
                    library = ctypes.CDLL(str(library_path))
                    status, written, response = exchange(library, request)
                    self.assertEqual(status, REFUSED)
                    self.assertEqual(written, 0)
                    self.assertEqual(response, b"")

    def test_mixed_operation_fold_pins_the_current_c_abi_step_schedule(self):
        # Pins the exact step schedule of the CURRENT Rust and Zig C ABI fold
        # implementations under test (slots 11/12/13, eras 9/9/10). Zig's
        # native fold differs on this schedule. The expected bytes below are
        # not settled mathematics: the operator's slot-law ruling governs any
        # future change to them.
        request = cases()["mixed_single_operations"]
        results = [exchange(ctypes.CDLL(str(path)), request) for path in LIBRARIES]
        self.assertEqual(results[0], results[1])
        result = results[0]
        self.assertEqual(result[0], OK)
        expected = (
            struct.pack(">I", 3)
            + struct.pack(">QII", 11, 9, 8)
            + struct.pack(">I", 1)
            + node_op(3, 1)
            + struct.pack(">QII", 12, 9, 10)
            + struct.pack(">I", 1)
            + nominate(7, 2)
            + struct.pack(">QII", 13, 10, 10)
            + struct.pack(">I", 1)
            + node_op(4, 2)
        )
        self.assertEqual(result[2], expected)

    def test_short_buffer_reports_exact_size_and_null_length_is_allowed(self):
        request = cases()["mixed_single_operations"]
        for library_path in LIBRARIES:
            with self.subTest(library=library_path.name):
                library = ctypes.CDLL(str(library_path))
                status, needed, _ = call(library, request)
                self.assertEqual(status, TOO_SMALL)
                self.assertGreater(needed, 0)
                self.assertEqual(call(library, request, needed - 1)[:2], (TOO_SMALL, needed))
                self.assertEqual(call(library, request, needed)[0:2], (OK, needed))
                function = library.uvr_fold
                function.argtypes = [
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.POINTER(ctypes.c_size_t),
                ]
                function.restype = ctypes.c_int32
                # A null output pointer with a non-zero capacity still reports
                # the exact size, so the retry above stays the only protocol.
                written = ctypes.c_size_t(0)
                self.assertEqual(
                    function(request, len(request), None, needed, ctypes.byref(written)),
                    TOO_SMALL,
                )
                self.assertEqual(written.value, needed)
                # A null length pointer is allowed; it only forfeits the size.
                output = ctypes.create_string_buffer(needed)
                self.assertEqual(
                    function(
                        request,
                        len(request),
                        output,
                        needed,
                        ctypes.POINTER(ctypes.c_size_t)(),
                    ),
                    OK,
                )


if __name__ == "__main__":
    unittest.main()
