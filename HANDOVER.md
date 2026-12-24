# Handover: the Verus lane

## Lane

- Directory: `/Users/Shared/UnboundedViewstampedReplication/uvr-core-verus`
- Branch: `verus-core`
- Task: **Verus verification of the Rust code**, starting with the sans-I/O core
  and then extending to the pure-Rust Maelstrom example.
- Lean and the paper are semantic references for what to prove. Rattle and AnTT
  are not this lane's implementation work.

## Current state

The pinned Verus `0.2026.12.20.7c69201` and Z3 toolchain is installed locally,
with its required Rust `1.100.1` toolchain. `sh verus/check.sh` is the
repeatable verification command.

`verus/ids.rs` checks the identifier and slot laws: era, view, and slot
successors refuse overflow; slot predecessor refuses the sentinel; and slot
distance is exact and refuses backwards ranges. Ballot packing and
lexicographic ordering are also verified. The current result is 23 verified declarations and 0 errors.

The branch history contains earlier Rattle/AnTT work done by mistake in this
lane. Its two uncommitted edits were rolled back; their backup is in
`.tmp/rollback-backup/`. Do not continue or extend that work without explicit
approval.

## What remains in this lane

1. **Extend the verified Rust models.** The Verus toolchain and `ids.rs` are in
   place. Next prove ballot packing, lexicographic ordering, and legal
   succession, then `configuration-model`, `quorum-check`, `progress-model`,
   and `journal-seam`. State the predicates and invariants from the Lean
   development and the paper.
2. **Connect the checks directly to `src/`.** Keep the verified models and the
   production implementations in lockstep, and move verification onto the
   production functions without adding runtime dependencies to the shipped
   library.
4. **Verify the replica transition.** Cover normal operation first, then view
   change, transfer, reincarnation, and reconfiguration. Prove refusal leaves
   state unchanged and that the protocol's safety invariants are preserved.
5. **Prove the protocol obligations.** Committed entries are final; commits are
   backed by quorum evidence for the slot's entry; installed history is
   contiguous and preserves committed entries; only the view's primary may
   propose; and agreement follows from the promise, voting, and proposal rules.
6. **Extend to the pure-Rust Maelstrom example.** Verify its sans-I/O boundary
   and run the Maelstrom workloads against it.
7. **Make verification repeatable.** Add a local command and CI lane for the
   Verus checks, with warnings treated as errors.
8. **Handle defects in this lane only.** Raise an issue for each confirmed
   defect, reproduce it first, fix it locally, and pipeline the fix as a PR.

## Working rule

This lane is Rust + Verus only. No AnTT/Rattle implementation work without
explicit approval.
