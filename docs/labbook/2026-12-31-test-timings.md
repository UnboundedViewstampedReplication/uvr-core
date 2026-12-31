# Test timing observations, 31 December 2026

Worktree based on `dfc633d1bab9dd2a0a9d0b4009692d9539e68efa`, with uncommitted Java, Zig and gate changes. Host: macOS ARM64, Rust 1.96.0, pinned Zig 0.14.1 and Verus 0.2026.12.20.7c69201. Wall seconds include command startup and any compilation. Runs were sequential; the first may include a cold build. Means are arithmetic means of the three runs, not estimates for CI hosts.

| Command or lane | Run 1 | Run 2 | Run 3 | Mean | Outcome |
|---|---:|---:|---:|---:|---|
| `cargo test --lib --bins --tests --features serde` | 34.55 | 30.97 | 34.72 | 33.41 | passed; C ABI feature absent |
| `cargo test --all-features --lib --bins --tests` | 58.73 | 54.53 | 53.88 | 55.71 | passed; ignored tests remain ignored |
| C ABI Rust tests: `c_abi_refusals`, `overlap_c_abi`, `solve_adapter` | 2.59 | 1.34 | 1.42 | 1.78 | passed, `c-abi` enabled |
| `make solver-driver` | 1.68 | 0.66 | 0.63 | 0.99 | passed |
| `make overlap-driver` | 0.65 | 0.63 | 0.64 | 0.64 | passed |
| `make planner-tests` | 0.65 | 0.65 | 0.66 | 0.65 | passed |
| `make replica-self-check` | 4.42 | 0.85 | 0.88 | 2.05 | passed |
| `cargo test --manifest-path solver-verus/Cargo.toml --locked` | 1.60 | 0.06 | 0.06 | 0.57 | passed; executable tests, not verification |
| `sh solver-verus/verus/check.sh` | 20.36 | 15.53 | 15.87 | 17.25 | 153 verified, zero errors each time; includes vstd |
| Verus standalone `--no-cheating --crate-type lib src/lib.rs` | 1.02 | 0.98 | 0.99 | 1.00 | 153 verified, zero errors each time |
| `bash solver-verus/verus/race-quorum.sh` | 1.41 | 0.54 | 0.51 | 0.82 | six proof techniques passed each time, concurrently within each run |
| `make -C solver test` | 0.40 | 0.32 | 0.31 | 0.34 | passed |
| `make -C solver planner-test` | 0.34 | 0.36 | 0.34 | 0.35 | passed |
| `make -C solver overlap-test` | 0.29 | 0.29 | 0.28 | 0.29 | passed |
| `make -C solver overlap-exhaustive` | 0.28 | 0.28 | 0.28 | 0.28 | passed the currently implemented domains only |
| `make -C solver overlap-rac` | 5.87 | 3.17 | 3.09 | 4.04 | passed runtime assertion checks |
| `make -C solver overlap-mutation` | 207.69 | 207.54 | 207.41 | 207.55 | all 30 deliberate mutations detected in each run |
| `make -C solver solver-esc` | 6.39 | 5.73 | 5.82 | 5.98 | zero exit status, but two OpenJML switch-soundness warnings each run |
| `make -C solver planner-esc` | 43.14 | 43.54 | 43.43 | 43.37 | zero exit status, but two OpenJML switch-soundness warnings each run |
| `make -C solver overlap-esc` | 4.17 | 4.09 | 4.11 | 4.12 | zero exit status |
| `make zig` | 9.72 | 8.66 | 8.72 | 9.03 | 29 storage tests passed each run |
| Pinned Zig overlap helper tests, `-lc -target aarch64-macos.14.0` | 0.75 | 0.77 | 0.76 | 0.76 | two helper tests passed each run; no C ABI or full implementation yet |
| `cargo test --manifest-path uvr-timeline/Cargo.toml` | 2.90 | 0.27 | 0.27 | 1.15 | passed |
| `cargo fmt --check` | 0.32 | 0.24 | 0.24 | 0.27 | passed |
| `cargo clippy --all-targets -- -D warnings` | 3.98 | 0.06 | 0.05 | 1.36 | passed |

Rust test and lint lanes used `RUSTFLAGS=-D warnings`; test lanes also used `RUSTDOCFLAGS=-D warnings`. The Python driver targets include their Cargo build. The Java commands include compilation.

The browser gate required both WASM artefacts to be built first. One complete run passed in 39.43 seconds. The next two trials printed `240 passed, 0 failed`, then Bun 1.3.9 segfaulted before the gate completed; each failed in 18.51 seconds. There is no three-pass mean for the gate.

A release-style Docker image was built from this worktree in 113.65 seconds, including downloads. One clean five-node Maelstrom run at the default 180-second workload passed Knossos (`valid? true`) in 186.02 seconds. The partition, kill, resurrection, combined-nemesis and Python Maelstrom lanes were not measured. The Zig alternative does not yet exist.

Lean, TLA+, the full hook, documentation builds and the remaining feature combinations were not timed in these trials. The local solver seal is stale after the Java test and Makefile changes; passing tests here do not refresh it. The `.tmp/timing-*.log` files contain the local command output and are disposable scratch, not durable evidence.

## Formal and slow-lane appendix (same worktree run)

Lane | Runs | Mean | Outcome
---|---|---|---
`make lean` (lake build + axiom audit) | 8.22, 1.77, 1.74 s | 3.91 s | 521 jobs each; builds copied Mathlib warn on its local benchmark-script deletions (checkout hygiene, not a proof issue)
`make tla-build TLA_IMAGE=uvr-core-tla:zig-lab` | 1.05 s (cached) | 1.05 s | arm64 image verified
`make tla-run TLA_IMAGE=uvr-core-tla:zig-lab` (5 models: 3 positive + 3 negative defect controls) | 194.04 s | 194.04 s | all positives: no error found; all negatives: required invariant violations reproduced

Deterministic lanes were not repeated after their first full pass: TLC state exploration and the Verus/Lean builds are reproducible, and three identical passes add no information.

## Gate-assignment plan (evidence-based)

| Gate | Lanes | Local measured cost (mean) |
|---|---|---:|
| Pre-push fast lane | fmt, clippy, serde test suite, Verus executable tests, timeline tests, record checks | ~35 s clean, ~2 s warm |
| PR gate | push-gate lanes + Verus verification (17 s), all-features suite (56 s), Zig storage suite (9 s), browser gate (once Bun crash resolved) | ~1.5 min |
| Tag/release gate | full battery: OpenJML ESC lanes (~54 s), Verus proof + no-cheating, mutation battery (208 s), Lean, TLA+ (194 s), Maelstrom lanes (186 s+), publish | release-time lane as today |

The gap this plan exposes, not yet closed: the C ABI tests only run when the `c-abi` feature is enabled, which currently only the all-features suite does. The fast push lane needs an explicit `cargo test --features c-abi --lib --bins --tests` step (adds ~1.8 s over the serde suite) so the shipped ABI is exercised on push, not just at PR. That is the one change the timing evidence argues for beyond what is already committed in the working tree; it is not yet applied.

## Zig parity completion (same day, continuing work)

The Zig overlap kernel reached executable parity with the Verus mirror:

| Suite | Content | Placement | Wall (3 runs) |
|---|---|---|---|
| `zig/uvr/overlap.zig` + capi + solver + planner | 11 + 13 + 11 tests: every named refusal, cast/abort lifecycle, grids 160/23766/360/240/64/63, Java examples, planner candidates, malformed refusals | `make zig` and `make zig-test` | 11.04 / 11.11 / 11.15 s |
| `make check-abi-parity` | Rust shim vs Zig ABI, nine-step choreography, byte-for-byte diff over the golden `tests/compliance/zig-abi-golden.txt` | PR-eligible (currently runnable manually; not yet in hook/CI) | 1.59 s build+run |
| `cargo test --test overlap_cross_abi_differential` | Rust half of the same choreography, same output format | gated behind `c-abi` | 0.05 s warm |

Parity bugs caught by the parity tests during this pass: a transposed
`nodes`/`old_weights`/`new_weights` parameter order in the Zig `Runtime.cast`
(fixed; Java examples caught it), a wrong byte-offset assertion in the cast
answer check (fixed; the kernel was correct), and a Rust borrow error in the
differential's `pack` helper (fixed).
