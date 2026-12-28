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

The mirror deliberately matches `f60cbb1`; later Java nomination and quorum
arithmetic work is a separate phase, not silently included here.
