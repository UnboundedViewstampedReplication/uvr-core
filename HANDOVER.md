# Handover: uvr-core Verus setup

## Stopped state

- Worktree: `/Users/Shared/UnboundedViewstampedReplication/uvr-core-verus`
- Branch: `verus-core`
- Archive tag requested by the operator: `20261224_verus`.
- Work is stopped. Do not resume the inherited protocol ladder.

The ordered programme is `.tmp/verus-proof-plan.md` and the accompanying
private gist. **Solver items 1–7 come first. Solver progress is 0/7.**
Overall progress on the expanded 36-item list is 2/36, but the two completed
items are inherited foundations and were a detour from the novel objective.

## Completed detours

- Item 26, ballot vocabulary: commit `51d7f46`.
- Item 27, ghost history: commit `33a7431`.
- Production-crate result: **63 verified, 0 errors**. The preceding 2408
  result is `vstd`, not 2408 protocol proofs.
- Default and serde builds, 15 identifier contract tests, 3 identity tests,
  8 manifest tests, Clippy, and the push gates passed for this work.
- No `external_body`, `assume`, `sorry`, `unimplemented!`, or unrecorded proof
  relaxation was introduced.

These results are useful infrastructure, but they are not evidence of velocity
on the solver, nomination, Fuse, or identity/witness contributions.

## Toolchain

- Verus: `0.2026.12.20.7c69201`, arm64 macOS release with bundled Z3.
- Verification Rust: `1.100.1-aarch64-apple-darwin`.
- Repository Rust remains pinned to `1.96.0`; do not update it for Verus.
- Install with `sh verus/bootstrap.sh`. The toolchain lives in disposable
  `.tmp/verus-toolchain/`, so purge means bootstrap again.
- Verify with `sh verus/check.sh`, which runs
  `cargo verus verify --features verus -- --expand-errors`.
- `vstd` is pinned to `=0.0.0-2026-12-20-0236` and optional behind the
  `verus` feature. The default dependency set remains empty.

## Production annotation decisions

- Verify the production bodies in place. Do not maintain a standalone mirror
  or a second implementation.
- Use `#[cfg_attr(verus_only, verus_spec(...))]` and
  `#[cfg_attr(verus_only, verus_verify)]`.
- Keep Verus-only proof assertions in `proof!` blocks. The default build's
  local no-op macro erases them; Verus supplies the real macro.
- Ghost-only modules are guarded by `#[cfg(verus_only)]`.
- Public postconditions cannot read private fields. `Era`, `View`, `Slot`, and
  `Ballot` therefore expose their numeric fields. This was the low-impact
  alternative to a trusted external type specification.
- No trusted assumption or relaxation is acceptable as a substitute for a
  proof.

## Clippy ruling

Verus cannot use tuple constructors such as `Era` as `Option::map` function
values. Explicit matches are retained and Clippy is weakened only at the
conflicting sites:

- `#[allow(clippy::manual_map)]` on the three affected impls;
- `#[allow(clippy::question_mark)]` as well on primary-view selection.

Do not disable Clippy globally. The allowances are commented at the sites and
recorded in `verus/README.md` and commit `51d7f46`. They change no proof
obligation.

## Verus lessons

- `assert ... by(bit_vector)` is context-free. Bind primitive fields to local
  variables and put required equalities in the assertion's `requires` clause.
- An executable or `const fn` cannot be called from a specification assertion;
  prove and use its postcondition instead.
- A `spec_fn` struct field is called `(h.field)(args)`, not `h.field(args)`.
- Pass a named spec function to a higher-order predicate as an explicit
  closure, and give relation quantifiers explicit triggers.
- Type parameters in contravariant `spec_fn` arguments need
  `#[verifier::reject_recursive_types]`.
- A green standalone proof is not production verification. Only the crate
  gate, ordinary builds, tests, Clippy, and hooks together establish the
  claimed state.
- Source comments cannot use the repository's banned protocol name. Section
  labels such as `S5:` and `S6:` can also be interpreted as documentation
  references by `doc_reference_contract`; name the clause instead.

## Resume target

Start with **item 1: solver command semantics** in `src/solve.rs`,
`src/reconfiguration-fold.rs`, and `src/configuration-model.rs`. Then proceed
through solver items 2–7 before nomination, Fuse, and identity/witness work.
Use the established protocol mathematics only where the novel mechanisms need
its supporting obligations.
