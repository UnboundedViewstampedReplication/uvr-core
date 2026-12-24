# Rust defect review against the Rattle core

This review maps the defect classes named in the session record to the Rust
guard and its public-path regression. A new observation requires a failing
reproduction before any production change. The present review introduces no
speculative implementation change.

## Historical evidence

The review covers the project sessions in Pi, OpenCode, Codex and Vibe. It uses
the repository's commit dates to bound the reading: the December 22 Sev1 and
lifecycle work, the December 23/24 protocol and Rattle work, and the earlier
identity and lifecycle fixes. The principal bounded sessions are:

- Pi `01a2a3f1-158e-709e-9359-4fbe1399b0ce`, with queries `same ballot
  conflicting value`, `contiguous prefix hole`, `view change committed entry`
  and `wrong acceptance bug`.
- OpenCode `ses_d63cd7800ffetN8ZtkI8v13EjL`, including its December 22 Sev1
  and final-audit record.
- Codex `01a2869c-5b3f-73e2-8c15-98fed2a6d191` and
  `01a2a27b-a31b-7ba1-8f59-db2c8238da21`, for the protocol and harness work.
- Vibe `699c7a63-1362-009c-8a10-91b05adda7aa` and
  `c0edc6b6-6cd9-c6c3-611f-318e0cbb607b`, filtered from the session store by
  `uvr-core` and read by date.

## Guards and regressions

| Defect class | Rust guard | Public-path regression |
| --- | --- | --- |
| A different operation replaces an entry at the same slot and ballot | `src/replica/normal.rs`: a held entry must equal the proposal, otherwise `ConflictingEntry`; equality is an idempotent retransmission | `normal_operation::conflicting_reoffer_for_an_accepted_slot_is_a_named_drop`, `duplicate_prepare_is_idempotent` |
| An acknowledgement vouches for a missing prefix | `src/replica/normal.rs`: only `accepted + 1` may append; a gap is `GapDetected` and fetches | `normal_operation::out_of_order_prepare_gap_is_dropped_and_recovered`; `witness_stream_plays` |
| A later commit skips an earlier quorum | `src/replica/normal.rs`: `commit_cascade_frontier` stops at the first slot without a commit quorum and keeps establishing batches atomic | `normal_operation::commit_cascade_orders_applies`, `commit_lands_on_a_weighted_majority_not_unanimity`; `exhaustive_commit*` |
| View selection prefers a longer log over a newer retained view | `src/replica/view_change.rs`: retained view ranks first, journal length breaks the tie | `fuse_view_change::selection_is_view_first_not_length_first` |
| StartView or transfer drops or changes a committed entry | `src/replica/view_change.rs` and `src/replica/transfer.rs`: suffix agreement, contiguity and committed-frontier checks | `view_change::start_view_conflicting_at_a_committed_slot_faults`, `committed_entries_survive_a_mid_pipeline_crash`; `higher_view_transfer::forged_new_state_is_rejected_and_never_faults` |
| A view or slot carries an illegal era | `src/replica/normal.rs`: `era(view) <= era(entry) <= era(view) + 1`; configuration folds enforce the establishing slots | `reconfiguration_stepwise::era_slot_relation_is_enforced_at_accept`; `reconfiguration_stepwise::unsafe_transition_is_refused_pre_proposal_with_its_witness` |
| Two view changes complete for one view | The view-change machine admits only the current target and one completed installation | `view_change::two_view_changes_for_one_view_cannot_both_complete` |
| Identity or ballot loses width or ordering at a seam | `src/ids-model.rs`: opaque 128-bit identity and private packed ballot word; whole-value comparisons | `ids_identity`, `ids_contract::layout_matches_primitive`, `orderings_agree_on_legal_pairs`; `identity_association` |
| Recovery writes or resumes the wrong lifecycle state | Startup is read-only; clean stop performs the two marker writes; a crashed identity cannot resume | `lifecycle_pair`, `lifecycle::a_crashed_identity_cannot_resume`, `cold_start`, `reincarnation` |
| A fused batch is partially accepted or miscounted | Atomic fuse validation and the contiguous accept frontier | `fuse::malformed_fuse_is_dropped_without_partial_accept`; `wire_contract::fuse_count_mismatch_is_refused`; `fuse_jump_equivalence` |

The same scripted Maelstrom streams pass on the Rust and Rattle hosts, and both
hosts pass the partition, kill and pause lin-kv analysis. This differential
coverage is additional evidence, not a substitute for the named regressions.

## Verification

The review lane is:

```sh
cargo test --features maelstrom \
  --test normal_operation --test view_change --test higher_view_transfer \
  --test reconfiguration_stepwise --test ids_identity --test lifecycle_pair \
  --test fuse_view_change --test witness_stream_plays --test reincarnation
```

All nine suites pass. The full all-features suite and PR #246's CI gate also
pass. No unresolved code-review observation remains from this pass.
