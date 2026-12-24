# Handover: the Verus lane

## Lane and goal

- Directory: `/Users/Shared/UnboundedViewstampedReplication/uvr-core-verus`
- Branch: `verus-core`
- Task: **Verus verification of the Rust code**, beginning with the sans-I/O
  core and then the pure-Rust Maelstrom example.
- Lean, TLA+, and `paper/paper.tex` supply the protocol invariants. They are
  references, not implementation work for this lane.

The ordered proof programme is `.tmp/verus-proof-plan.md`.

## Green baseline

Commit `51d7f46` (`Verify identifier and ballot laws in production Rust`) is
pushed. Sections 1 and 2 of the plan are proved; Section 2 is in the current
working tree awaiting its commit:

- `src/ids-model.rs` carries Verus specifications on the production functions.
- `src/verus-history.rs` defines Lean's `Synod`/`Paxos` ghost topology and
  history, S1–S6, era invariants, agreement, strict-total ballot order, and the
  empty-history invariant.
- `sh verus/check.sh` reports **63 verified, 0 errors** for the crate, after
  `vstd` reports 2408 verified, 0 errors.
- Era/view/slot exhaustion, exact slot distance, ballot packing and
  lexicographic order, legal succession, and primary-view selection are proved.
- The default and serde builds pass. Identifier/identity tests pass 15 + 3;
  the manifest contract passes 8/8. Clippy is green and the proof-hole audit
  finds no holes.

Logs: `.tmp/verus-section-2-final.log`,
`.tmp/verus-section-2-tests.log`, and `.tmp/verus-section-2-clippy.log`.

## Next work: Section 3, guarded history events

Add free promise, bound promise, phase-one proposal, acceptance, and choice
transitions over the ghost history. Prove that every guarded event preserves
`inv`, with unchanged fields made explicit. Then connect the production Rust
handlers to these events in Section 6.

## Toolchain and annotation rules

- Verus is pinned to `0.2026.12.20.7c69201`; its Rust toolchain is `1.100.1`.
  `verus/bootstrap.sh` installs both. The repository Rust pin remains `1.96.0`.
- Run the real gate with `sh verus/check.sh`, which executes
  `cargo verus verify --features verus -- --expand-errors`.
- Attach specifications directly to production Rust using
  `#[cfg_attr(verus_only, verus_spec(...))]` and
  `#[cfg_attr(verus_only, verus_verify)]`.
- `vstd` is optional behind `verus = ["dep:vstd"]`; the default build has no
  Verus dependency. Do not make it a normal dependency: the manifest contract
  rejects that.
- Do not maintain a duplicate source file or a parallel implementation. The
  verified body is the production body.
- Default-build proof erasure uses the local no-op `proof!` macro under
  `not(verus_only)`; Verus supplies the real macro. Keep proof assertions inside
  `proof!` blocks so the default build never parses Verus-only assertions.
- `Era`, `View`, `Slot`, and `Ballot` have public numeric fields so public
  postconditions need no trusted external type specification. Protocol code
  still uses the whole-value API.
- No `external_body`, `assume`, `sorry`, `unimplemented!`, or unrecorded proof
  relaxation is acceptable.

## Lessons learnt

- Follow the established invariant proof, not implementation-shaped side
  quests. The protocol proof is Lean's guarded events plus Synod induction;
  packed-word arithmetic is only the ballot-order instantiation.
- `assert ... by(bit_vector)` is context-free. Bind fields to local variables
  and state needed equalities in its `requires` clause; struct field expressions
  inside the solver assertion are not supported.
- An `exec`/`const fn` cannot be called in a specification assertion. Give the
  production function a postcondition and use that postcondition instead.
- Public Verus postconditions cannot read private fields. Public fields were
  the low-impact fix; a trusted external type specification would have been a
  proof hole.
- Verus cannot use tuple constructors as `Option::map` function values. Keep
  explicit matches and use narrowly scoped `#[allow(clippy::manual_map)]`;
  primary-view selection also allows `clippy::question_mark`. These are the
  only weakened Clippy checks, documented in `verus/README.md`.
- A `spec_fn` stored in a struct field is called as `(h.field)(args)`, not
  `h.field(args)`. Pass a named spec function to a higher-order predicate as an
  explicit closure, and add explicit quantifier triggers for relation fields.
  Type parameters occurring in contravariant `spec_fn` arguments need
  `#[verifier::reject_recursive_types]`.
- A green standalone proof file is not a green production proof. The gate that
  matters is `cargo verus verify` on the crate itself, followed by the default
  build, serde build, tests, Clippy, and pre-push hook.
- The earlier AnTT edits were rolled back and backed up under
  `.tmp/rollback-backup/`; do not resume them without explicit approval.

## Resume here

1. Implement Section 3's guarded history events and invariant preservation.
2. Re-run `sh verus/check.sh`; require zero errors and no holes.
3. Run the default/serde builds and affected Rust tests.
4. Tick Section 3 in `.tmp/verus-proof-plan.md`, update this handover, and
   commit only when green.
