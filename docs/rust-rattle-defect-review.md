# Rust obligations checked against the formal model

Each formal obligation has a Rust guard and public-path regression. The table
describes the present system; git holds the review's history.

| Formal obligation | Rust mechanism | Public-path evidence |
| --- | --- | --- |
| One accepted slot has one operation | `src/replica/normal.rs` requires a held entry to equal a retransmitted proposal and names a conflict | `normal_operation::conflicting_reoffer_for_an_accepted_slot_is_a_named_drop`, `duplicate_prepare_is_idempotent`; `formal_defect_transfer::a_committed_and_applied_entry_cannot_be_overwritten` |
| A proposal comes from the view's primary | Ingress checks transport-attributed sender identity against the configured primary | `normal_operation` sender-attribution cases; `rattle-comparison-arm64` non-primary scenario |
| A commit names a choice at the slot | A PrepareOk is tied to the outstanding slot and current view; Rattle votes also carry the slot, ballot and value | `formal_defect_transfer::a_duplicate_acknowledgement_does_not_make_a_majority`; `rattle-comparison-arm64` wrong-ballot, wrong-slot and wrong-value scenario |
| An acknowledgement covers a contiguous prefix | `src/replica/normal.rs` admits only `accepted + 1`; a gap fetches | `normal_operation::out_of_order_prepare_gap_is_dropped_and_recovered`; `witness_stream_plays` |
| Commit is a quorum-backed prefix and application follows it | `src/replica/normal.rs`: `commit_cascade_frontier` stops at the first unbacked slot and keeps establishing batches atomic | `normal_operation::commit_cascade_orders_applies`, `commit_lands_on_a_weighted_majority_not_unanimity`; `exhaustive_commit*` |
| A later commit uses the old entry's own quorum | A cumulative PrepareOk vouches for every earlier slot | `formal_defect_transfer::a_later_commit_carries_the_old_entry_only_with_its_own_quorum` |
| A member's vote weighs once | `weight_of_set` rejects duplicate identities; the commit fold keeps one acknowledgement per member | `formal_defect_transfer::a_duplicate_acknowledgement_does_not_make_a_majority`; `configuration_contract::weight_of_set_rejects_unknown_and_duplicate_members`; `rattle-comparison-arm64` duplicate-vote and duplicate-configuration scenarios |
| An installed suffix is contiguous and one-based | `suffix_shape_ok` checks the offered entries against the accepted frontier | `higher_view_transfer::forged_new_state_is_rejected_and_never_faults`; `rattle-comparison-arm64` malformed-transfer scenario |
| Two strict majorities share a member | `WeightedMajority` uses strict integer weight thresholds over the same configuration | `quorum_contract::weighted_majority_threshold_matches_enumerated_minimum`, `weighted_majority_validates_every_reachable_era_and_transition` |
| View selection ranks retained view, then journal length | `select_history` compares `(retained, accepted)` in that order | `fuse_view_change::selection_is_view_first_not_length_first` |
| Install and transfer preserve committed entries | `src/replica/view_change.rs` and `src/replica/transfer.rs` check suffix agreement, contiguity and the committed frontier | `view_change::start_view_conflicting_at_a_committed_slot_faults`, `committed_entries_survive_a_mid_pipeline_crash`; `higher_view_transfer::forged_new_state_is_rejected_and_never_faults` |
| Eras follow the log | Acceptance and configuration folds enforce era/slot discipline and establishing slots | `reconfiguration_stepwise::era_slot_relation_is_enforced_at_accept`, `unsafe_transition_is_refused_pre_proposal_with_its_witness` |
| One view has one completed change | The view-change machine admits only its current target and one installation | `view_change::two_view_changes_for_one_view_cannot_both_complete` |
| Identity and ballot cross seams without narrowing | `src/ids-model.rs` uses opaque 128-bit identities and a private packed ballot word | `ids_identity`, `ids_contract::layout_matches_primitive`, `orderings_agree_on_legal_pairs`; `identity_association` |
| Clean and crashed recovery are distinct | Startup is read-only, clean stop writes the lifecycle markers, and a crashed identity cannot resume | `lifecycle_pair`, `lifecycle::a_crashed_identity_cannot_resume`, `cold_start`, `reincarnation` |
| A fused batch is atomic | Fuse validation and the contiguous accept frontier admit all of a batch or none | `fuse::malformed_fuse_is_dropped_without_partial_accept`; `wire_contract::fuse_count_mismatch_is_refused`; `fuse_jump_equivalence` |

The same scripted Maelstrom streams pass on the Rust and Rattle hosts. Both
hosts pass lin-kv with partition, kill and pause. This is behavioural evidence
at the integrated boundary, in addition to the public-path regressions.

`rattle/comparison-arm64/run.sh` also builds both committed cores on the Lima
AArch64 VM and drives their public C ABIs from Python. The scenarios compare
acceptance and retransmission, primary attribution, choice-bound commitment,
committed-and-applied finality, duplicate vote weight, configuration
distinctness, suffix shape and contiguous-prefix commitment. Rattle's read-only exports report the actual entry and frontiers;
the driver does not maintain a shadow protocol state. This is an additional
Lima lane, not a macOS test dependency.

## Verification

```sh
cargo test --features maelstrom \
  --test formal_defect_transfer \
  --test normal_operation --test view_change --test higher_view_transfer \
  --test reconfiguration_stepwise --test ids_identity --test lifecycle_pair \
  --test fuse_view_change --test witness_stream_plays --test reincarnation \
  --test quorum_contract --test progress_contract \
  --test exhaustive_prepare --test exhaustive_prepare_ok \
  --test exhaustive_commit --test exhaustive_start_view --test ids_contract
```

The full all-features suite and PR #246's complete CI matrix also pass on the
merged tree.
