# UVR solver, Verus mirror

A Rust/Verus sibling of `solver/UvrSolver.java` at commit `f60cbb1`: the
operation alphabet, legality rules, `apply_one`, array helpers, `suffix`, and
three fold variants, with the contracts mirrored clause for clause. The
membership is parallel arrays: `nodes[i]` votes with `weights[i]`.

## Toolchain

- Ordinary build and tests use the repository's Rust `1.96.0` pin.
- Verification uses Verus `0.2026.12.20.7c69201` and rustup toolchain
  `1.100.1-aarch64-apple-darwin`, isolated to the verify lane by
  `RUSTUP_TOOLCHAIN`. The repository pin does not move.
- `vstd` is optional proof tooling behind the `verus` feature, not a default
  dependency. `verus/bootstrap.sh` unpacks the pinned release into the
  gitignored `.tmp/verus-toolchain/` directory and runs the macOS Gatekeeper
  helper shipped with it.

## Commands

```sh
# One-time or clean-checkout setup.
sh verus/bootstrap.sh

# Verify every contract in the mirror.
sh verus/check.sh

# Compile and run the executable demonstration with the repository toolchain.
cargo test
```

The verify lane runs `cargo verus verify --features verus -- --expand-errors`.
A green run reports `verification results:: 44 verified, 0 errors`. The test
lane reports six passing scenarios: replacement with counter movement, exact
scaling round trip, refusal at the first bad operation, and agreement of all
three fold variants.

## Proof shape

The mathematical functions `first_index`, `weight_value` and `is_legal` are
specification definitions; the executable functions carry matching contracts.
`index_of_from` is a recursive executable scan whose contract is the recursive
specification directly, which avoids an early-return loop proof. Quantifiers
that need them carry explicit slot triggers. There are no `assume`, `admit`,
`external_body`, `unimplemented!` or `todo!` escape hatches in the source.

The mirror deliberately matches `f60cbb1`; later Java nomination work is not
silently included here. The quorum invariant lives in independent proof files,
so the parity mirror remains unchanged.

## Quorum invariant proof race

Six self-contained techniques prove the same complete arithmetic contract:
the total and selected response-set weights are exact sums of their respective
coordinates, a strict majority is `2 * quorum_weight > total_weight`, and the
margin is `2 * response_weight - total_weight`. `majority_at_both_ends` proves
that one response set has a positive margin under both the before and after
weightings. No technique replaces this with a non-strict comparison, a division,
or an aggregate bound detached from the selected coordinates.

| File | Proof shape | Verified / errors | Wall time | Record |
| --- | --- | ---: | ---: | --- |
| `quorum/direct.rs` | direct sequence sums over `Seq::take` prefixes | 9 / 0 | 0.49 s | `verus/runs/quorum-direct.log` |
| `quorum/prefix.rs` | materialised prefix-sum vectors | 12 / 0 | 0.54 s | `verus/runs/quorum-prefix.log` |
| `quorum/recursive.rs` | recursive specification and executable suffix ranges | 10 / 0 | 0.51 s | `verus/runs/quorum-recursive.log` |
| `quorum/induction.rs` | explicit terminating induction lemmas for sum bounds | 12 / 0 | 0.50 s | `verus/runs/quorum-induction.log` |
| `quorum/ghost.rs` | ghost mathematical accumulators shadow executable sums | 10 / 0 | 0.48 s | `verus/runs/quorum-ghost.log` |
| `quorum/model.rs` | indexed recursive prefix model with loop accumulators | 10 / 0 | 0.49 s | `verus/runs/quorum-model.log` |

Run all six concurrently, with a 3600-second cap and one Verus worker per file:

```sh
sh verus/race-quorum.sh
```

The runner uses the pinned release directly, clears the Homebrew environment,
and passes `--no-cheating`, so assumptions, admissions and external bodies are
rejected rather than merely absent by convention. The equivalent single-file
command is:

```sh
/usr/bin/time -p timeout 3600 \
  env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH \
  RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin \
  .tmp/verus-toolchain/verus-arm64-macos/verus \
  --no-cheating --num-threads 1 --expand-errors quorum/model.rs
```

Every technique has its own full output record, including `real` wall time and
exit status. `verus/runs/quorum-race.log` is the parallel run's status and wall-
time summary. All six exited zero. At this sub-second resolution the race
demonstrates six complete proofs rather than a meaningful performance ordering.
