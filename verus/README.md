# Verus verification

The pinned Verus toolchain verifies specifications attached directly to the
production Rust code. `#[verus_spec]` and `#[verus_verify]` are enabled only
under `verus_only`; the default Cargo build contains no Verus dependency.
Lean and the paper supply the protocol invariants.

```sh
sh verus/check.sh
```

`verus/bootstrap.sh` installs Verus `0.2026.12.20.7c69201` and its Rust
`1.100.1` toolchain. The repository's own Rust toolchain pin is unchanged.

Current checks in `src/ids-model.rs`:

- era, view, and slot successors refuse overflow;
- slot predecessor refuses the sentinel and distance is exact;
- ballot packing resolves to the original era and view;
- packed-word order is exactly lexicographic `(era, view)` order;
- legal succession strictly increases the view and permits only the same era
  or its immediate successor;
- primary-view selection returns a later view selecting the requested member,
  and refuses invalid or exhausted arithmetic.

## Clippy interaction

Verus cannot use tuple constructors such as `Era` as `Option::map` function
values. The affected impls therefore use explicit matches with narrowly scoped
`#[allow(clippy::manual_map)]`; primary-view selection also allows
`clippy::question_mark`. These are the only weakened Clippy checks. They change
no proof obligation and leave the rest of the crate's lint gate unchanged.
