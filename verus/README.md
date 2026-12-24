# Verus verification

The pinned Verus toolchain verifies the pure Rust protocol models in this
directory. The proofs use the Lean development and the paper as their semantic
reference.

```sh
sh verus/check.sh
```

`verus/bootstrap.sh` installs Verus `0.2026.12.20.7c69201` and its Rust
`1.100.1` toolchain. The repository's own Rust toolchain pin is unchanged.

Current checks:

- `ids.rs`: era, view, and slot successors refuse overflow; slot predecessor
  refuses the sentinel; slot distance is exact and refuses backwards ranges.
