# Handover: the Verus lane

## Lane

- Directory: `/Users/Shared/UnboundedViewstampedReplication/uvr-core-verus`
- Branch: `verus-core`
- Task: **Verus verification of the Rust code**, starting with the sans-I/O core
  and then extending to the pure-Rust Maelstrom example.
- Lean, TLA+, and the paper are semantic references for what to prove.

## Current state

The pinned Verus `0.2026.12.20.7c69201` toolchain and its Rust `1.100.1`
toolchain are installed. `sh verus/check.sh` runs
`cargo verus verify --features verus` on the production crate.

Section 1 of `.tmp/verus-proof-plan.md` is complete. The specifications in
`src/ids-model.rs` verify the production identifier, slot, and ballot laws:
**60 verified, 0 errors**. The default build, the serde build, the identifier
tests, and the manifest contract pass. `vstd` is optional and absent from the
default build; `#[verus_spec]`/`#[verus_verify]` annotations and proof blocks
are enabled only under `verus_only`.

The fields of `Era`, `View`, `Slot`, and `Ballot` are public so Verus can state
public postconditions without trusted type specifications. No
`external_body`, `assume`, or other proof hole was introduced.

## What remains in this lane

Follow `.tmp/verus-proof-plan.md` in order:

1. Ghost protocol history and `Inv`, matching Lean's Synod/Paxos definitions.
2. Guarded history events and invariant preservation.
3. Synod agreement: gap lemma, induction, then two choices carry one value.
4. Era discipline and quorum overlap across eras.
5. Normal-operation handlers and commit-frontier proofs.
6. View-change, transfer, and application safety.
7. Reconfiguration and identity lifecycle.
8. Reachable-execution agreement and the TLA+ safety predicates.
9. Maelstrom adapter fidelity and workloads.
10. Verification and no-holes gates in CI.

## Working rule

This lane is Rust + Verus only. No AnTT/Rattle implementation work without
explicit approval.
