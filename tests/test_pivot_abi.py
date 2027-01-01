"""Python-driven parity between the Rust and Zig pivot C ABIs.

Both shared libraries receive the same requests from the same host code. The
driver checks every status, returned runtime and malformed/refusal surface;
this test compares their complete observable transcripts.
"""

import struct
import subprocess
import sys
import unittest
from itertools import permutations, product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "scripts" / "overlap_driver.py"
SHARED_SUFFIX = "dylib" if sys.platform == "darwin" else "so"
RUST_LIBRARY = ROOT / "target" / "debug" / f"libuvr.{SHARED_SUFFIX}"
ZIG_LIBRARY = ROOT / ".tmp" / f"libuvr-zig.{SHARED_SUFFIX}"


class RuntimePivotAbiParity(unittest.TestCase):
    def test_python_host_observes_identical_rust_and_zig_abi_transcripts(self):
        transcripts = []
        for library in (RUST_LIBRARY, ZIG_LIBRARY):
            with self.subTest(library=library.name):
                self.assertTrue(library.is_file(), f"missing shared library: {library}")
                result = subprocess.run(
                    [sys.executable, str(DRIVER), "--library", str(library)],
                    cwd=ROOT,
                    check=False,
                    capture_output=True,
                    text=True,
                    timeout=30,
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                transcripts.append(result.stdout)
        self.assertEqual(transcripts[0], transcripts[1])

    def test_optional_c_pointers_have_the_same_status_and_length_semantics(self):
        from scripts import overlap_driver

        observations = []
        requests_by_library = []
        for library in (RUST_LIBRARY, ZIG_LIBRARY):
            with self.subTest(library=library.name):
                calls = overlap_driver.bind(overlap_driver.load(str(library)))
                host = overlap_driver.Host(calls)
                request = overlap_driver.boundary(host)
                empty = host.exchange("uvr_overlap_open", request)
                promise_request = host.promise(empty, overlap_driver.PROMISE, 1, 5, 1, True)
                state = host.exchange("uvr_overlap_promise", promise_request)
                cast_request = host.cast_request(request, state, [0, 0, 0])
                cast_state = host.exchange("uvr_overlap_cast", cast_request)
                reports = (
                    host.numbers([7, 7, 8])
                    + host.numbers([3, 4, 4])
                    + host.numbers([0, 0, 1])
                    + host.numbers([100, 200, 300])
                )
                requests_by_library.append(
                    {
                        "uvr_overlap_open": request,
                        "uvr_overlap_promise": promise_request,
                        "uvr_overlap_acceptance": host.acceptance(
                            [0, 0, 0], [1, 1, 1], 7, (4, 0),
                            overlap_driver.ACCEPTANCE, 2, 7, 4, 0, True,
                        ),
                        "uvr_overlap_ready": host.cast_request(
                            request, state, [0, 0, 0]
                        ),
                        "uvr_overlap_cast": cast_request,
                        "uvr_overlap_abort": empty,
                        "uvr_overlap_guards": cast_state + struct.pack(">QQ", 5, 1),
                        "uvr_overlap_install": (
                            cast_state + reports + struct.pack(">QQQ", 7, 5, 200)
                        ),
                    }
                )

        self.assertEqual(requests_by_library[0], requests_by_library[1])
        names = tuple(requests_by_library[0])
        for name in names:
            observations = []
            request = requests_by_library[0][name]
            for library in (RUST_LIBRARY, ZIG_LIBRARY):
                call = overlap_driver.bind(overlap_driver.load(str(library)))[name]
                out = overlap_driver.ctypes.create_string_buffer(256)
                written = overlap_driver.ctypes.c_size_t(0)
                status = call(
                    request,
                    len(request),
                    out,
                    len(out),
                    overlap_driver.ctypes.byref(written),
                )
                response = out.raw[: written.value]
                observations.append((status, written.value, response))

                out_without_length = overlap_driver.ctypes.create_string_buffer(256)
                status_without_length = call(
                    request, len(request), out_without_length, len(out_without_length), None
                )
                self.assertEqual(status_without_length, status, name)
                self.assertEqual(out_without_length.raw[: written.value], response, name)

                needed = overlap_driver.ctypes.c_size_t(0)
                status_without_output = call(
                    request,
                    len(request),
                    None,
                    256,
                    overlap_driver.ctypes.byref(needed),
                )
                self.assertEqual(
                    (status_without_output, needed.value),
                    (overlap_driver.TOO_SMALL, written.value),
                    name,
                )
            self.assertEqual(observations[0], observations[1], name)
            self.assertEqual(observations[0][0], overlap_driver.OK, name)

    def test_open_matches_over_the_closed_three_member_wire_domain(self):
        """Compare every three-member boundary encoding at the exported seam.

        The kernel's own Zig tests exhaust its transition lattice. This sweep
        exercises the wire decoder, C wrapper, refusal statuses and output
        buffer contract for every permutation of three identities, every pair
        of weight vectors in {0, 1, 2}^3, every pair of quorum masks, and each
        in-range or just-outside leader index. Ballot fields are fixed here;
        arithmetic boundary cases belong to the native kernel's exhaustive
        suite and the ABI choreography above.
        """
        from scripts import overlap_driver

        calls = []
        for library in (RUST_LIBRARY, ZIG_LIBRARY):
            self.assertTrue(library.is_file(), f"missing shared library: {library}")
            loaded = overlap_driver.load(str(library))
            call = loaded.uvr_overlap_open
            call.argtypes = [
                overlap_driver.ctypes.c_char_p,
                overlap_driver.ctypes.c_size_t,
                overlap_driver.ctypes.c_char_p,
                overlap_driver.ctypes.c_size_t,
                overlap_driver.ctypes.POINTER(overlap_driver.ctypes.c_size_t),
            ]
            call.restype = overlap_driver.ctypes.c_int32
            calls.append(call)

        weight_vectors = tuple(product(range(3), repeat=3))
        quorum_masks = tuple(product((False, True), repeat=3))
        identity_orders = tuple(permutations((10, 20, 30)))
        wire = overlap_driver.Host({})
        output_size = 128
        checked = 0

        for nodes in identity_orders:
            for old_weights in weight_vectors:
                for new_weights in weight_vectors:
                    for active_q in quorum_masks:
                        for q_prime in quorum_masks:
                            for leader in range(4):
                                request = wire.boundary(
                                    nodes,
                                    old_weights,
                                    new_weights,
                                    active_q,
                                    q_prime,
                                    leader,
                                    4,
                                    0,
                                    5,
                                    1,
                                    7,
                                )
                                observations = []
                                for call in calls:
                                    output = overlap_driver.ctypes.create_string_buffer(output_size)
                                    out_len = overlap_driver.ctypes.c_size_t(0)
                                    status = call(
                                        request,
                                        len(request),
                                        output,
                                        output_size,
                                        overlap_driver.ctypes.byref(out_len),
                                    )
                                    observations.append(
                                        (status, out_len.value, output.raw[:out_len.value])
                                    )
                                self.assertEqual(
                                    observations[0],
                                    observations[1],
                                    f"C ABI mismatch for nodes={nodes}, old={old_weights}, "
                                    f"new={new_weights}, active={active_q}, q_prime={q_prime}, "
                                    f"leader={leader}",
                                )
                                checked += 1

        self.assertEqual(1_119_744, checked)


if __name__ == "__main__":
    unittest.main()
