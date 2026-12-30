//! Pivot construction and validation matrix (§8.7.6).
//!
//! The pivot condition splits the old and new memberships into two concrete
//! vote sets whose intersection is exactly the leader:
//!
//! ```text
//! qI ∩ qII = {L}
//! qI  legal under config(e+1), the crossing ballot's era (phase-one family)
//! qII legal under config(e)   (phase-two family of the old era)
//! ```
//!
//! For unweighted threshold quorums the cardinality rule is `|qI| + |qII| =
//! N + 1`. A leader that finds no split falls back to stop-the-world without
//! fault. A valid pivot never weakens the closed [`uvr::quorum::validate_transition`] gate.

mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{TIMEOUT, bootstrap, n, three_node_cluster};
use harness::StepOutcome;
use uvr::configuration::{Configuration, SystemOperation};
use uvr::ids::NodeId;
use uvr::ids::Slot;
use uvr::quorum::{Role, WeightedMajority};
use uvr::replica::Pivot;

// ---------------------------------------------------------------------
// Construction: the W/X/Y/Z membership sequence from §8.7.6
// ---------------------------------------------------------------------

/// Builds a configuration by applying a sequence of operations to genesis.
fn config_with_weights(order: &[NodeId], weights: &[(NodeId, u32)]) -> Configuration {
    let void = Configuration::void()
        .apply(&SystemOperation::Void, uvr::configuration::VOID_SLOT)
        .expect("Void at slot 1");
    let mut config = void
        .apply(
            &SystemOperation::Init {
                order: order
                    .iter()
                    .map(|&node| uvr::configuration::Member {
                        system: uvr::ids::HostId::new(node.0 + 1).expect("non-zero"),
                        node,
                        weight: uvr::configuration::Weight(1),
                    })
                    .collect(),
            },
            uvr::configuration::INIT_SLOT,
        )
        .expect("Init at slot 2");
    let mut slot = uvr::configuration::INIT_SLOT;
    for &(node, target_weight) in weights {
        let current = config.weight_of(node).expect("member exists").0;
        for _ in current..target_weight {
            slot = slot.next().expect("slot space");
            config = config
                .apply(&SystemOperation::Increment(node), slot)
                .expect("Increment folds");
        }
    }
    config
}

/// The W/X/Y/Z sequence: four nodes, era e has W=2 X=1 Y=1 Z=1, era e+1
/// has W=1 X=1 Y=2 Z=1 (weights inside the {0, 1, 2} domain, R1). The
/// leader W is pivotal under the crossed premise: the construction
/// enumerates the prospective phase-one set and derives `qII` as the
/// complement with the leader.
#[test]
fn construction_finds_pivot_in_wxyz_sequence() {
    let w = n(0);
    let x = n(1);
    let y = n(2);
    let z = n(3);

    let current = config_with_weights(&[w, x, y, z], &[(w, 2)]);
    let next = config_with_weights(&[w, x, y, z], &[(y, 2)]);

    // The construction must find a pivot for leader W.
    let pivot =
        uvr::replica::construct_pivot(&current, &next, w).expect("a pivotal leader finds a split");

    // The enumeration is deterministic, so the crossed shape is pinned:
    // `qI = {W, Y}` is the first subset in bitmask order that is a
    // view-change quorum under config(e+1) (weight 3 of threshold 3), and
    // the complement with the leader is `qII = {X, Z, W}`, a commit
    // quorum under config(e) (weight 4 of threshold 3).
    assert_eq!(pivot.q_i, vec![w, y]);
    assert_eq!(pivot.q_ii, vec![x, z, w]);

    // qI ∩ qII = {W}
    let intersection: Vec<NodeId> = pivot
        .q_i
        .iter()
        .filter(|node| pivot.q_ii.contains(node))
        .copied()
        .collect();
    assert_eq!(
        intersection,
        vec![w],
        "the intersection is exactly the leader"
    );

    // qI is a view-change quorum under config(e+1), the crossing
    // ballot's era
    assert!(
        WeightedMajority.is_quorum(Role::ViewChange, &next, &pivot.q_i),
        "qI is legal under config(e+1)"
    );

    // qII is a commit quorum under config(e), the old era's phase two
    assert!(
        WeightedMajority.is_quorum(Role::Commit, &current, &pivot.q_ii),
        "qII is legal under config(e)"
    );

    // Cardinality: |qI| + |qII| = N + 1
    assert_eq!(
        pivot.q_i.len() + pivot.q_ii.len(),
        5,
        "unweighted cardinality rule"
    );
}

/// The construction is deterministic: same inputs, same pivot, every time.
/// A member with no vote in either configuration, a node joined as a
/// standby, is never seated in the first-phase set: the leader counts no
/// answer from it, and the transition waits for every member of that set
/// other than the leader. The pair is still a quorum of each configuration.
#[test]
fn construction_never_seats_a_member_with_no_vote() {
    let current = config_with_weights(&[n(0), n(1), n(2)], &[]);
    let joined = current
        .apply(
            &uvr::configuration::SystemOperation::Join {
                system: common::system(3),
                node: n(3),
                position: 3,
            },
            Slot(0),
        )
        .expect("the standby joins");
    let pivot = uvr::replica::construct_pivot(&current, &joined, n(0))
        .expect("the three voters admit a pair");

    assert!(
        !pivot.q_i.contains(&n(3)) && !pivot.q_ii.contains(&n(3)),
        "the node the join seats is in neither set: {pivot:?}"
    );
    assert_eq!(
        (pivot.q_i.len(), pivot.q_ii.len()),
        (2, 2),
        "the cardinality rule counts the three voters: {pivot:?}"
    );
    assert!(WeightedMajority.is_quorum(Role::ViewChange, &joined, &pivot.q_i));
    assert!(WeightedMajority.is_quorum(Role::Commit, &current, &pivot.q_ii));
}

#[test]
fn construction_is_deterministic() {
    let w = n(0);
    let x = n(1);
    let y = n(2);
    let z = n(3);

    let current = config_with_weights(&[w, x, y, z], &[(w, 2)]);
    let next = config_with_weights(&[w, x, y, z], &[(y, 2)]);

    let first = uvr::replica::construct_pivot(&current, &next, w);
    let second = uvr::replica::construct_pivot(&current, &next, w);
    assert_eq!(first, second, "same inputs produce the same pivot");
}

/// A low-weight leader with no legal split gets `None`, fallback to
/// stop-the-world, never a fault.
#[test]
fn construction_falls_back_without_fault() {
    let w = n(0);
    let x = n(1);
    let y = n(2);
    let z = n(3);

    // Doubling: the crossing ballot's era weighs each member 2 (total 8,
    // threshold 5), and every complement-with-the-leader the enumeration
    // derives from a prospective set carries at most two singletons of
    // the old era: every qII misses config(e)'s threshold 3, so the
    // phase-two leg admits nothing and W has no legal split.
    let current = config_with_weights(&[w, x, y, z], &[]);
    let next = config_with_weights(&[w, x, y, z], &[(w, 2), (x, 2), (y, 2), (z, 2)]);

    let pivot = uvr::replica::construct_pivot(&current, &next, w);
    assert_eq!(pivot, None, "a non-pivotal leader falls back");
}

// ---------------------------------------------------------------------
// Validation: each invalid host pivot shape rejected by name
// ---------------------------------------------------------------------

/// A valid pivot for the W/X/Y/Z sequence, for mutation in the rejection
/// tests below.
fn valid_wxyz_pivot() -> (Configuration, Configuration, Pivot) {
    let w = n(0);
    let x = n(1);
    let y = n(2);
    let z = n(3);

    let current = config_with_weights(&[w, x, y, z], &[(w, 2)]);
    let next = config_with_weights(&[w, x, y, z], &[(y, 2)]);
    let pivot = uvr::replica::construct_pivot(&current, &next, w).expect("construction succeeds");
    (current, next, pivot)
}

#[test]
fn validation_rejects_duplicate_members() {
    let w = n(0);
    let (current, next, mut pivot) = valid_wxyz_pivot();
    pivot.q_i.push(w); // duplicate the leader in qI

    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("duplicate members are refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::DuplicateMember(w),
        "named by the duplicated member"
    );
}

#[test]
fn validation_rejects_intersection_not_exactly_leader() {
    let z = n(3);
    let (current, next, mut pivot) = valid_wxyz_pivot();
    // Add Z to qI: Z is already in qII from construction (the
    // complement-with-the-leader rule), so the intersection becomes
    // {W, Z}, not {W}.
    pivot.q_i.push(z);

    let w = n(0);
    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("an intersection past the leader is refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::IntersectionNotLeader,
        "named by the violation"
    );
}

#[test]
fn validation_rejects_leader_absent_from_qi() {
    let (current, next, mut pivot) = valid_wxyz_pivot();
    let w = n(0);
    pivot.q_i.retain(|&node| node != w);

    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("leader absent from qI is refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::LeaderAbsent,
        "named by the violation"
    );
}

#[test]
fn validation_rejects_leader_absent_from_qii() {
    let (current, next, mut pivot) = valid_wxyz_pivot();
    let w = n(0);
    pivot.q_ii.retain(|&node| node != w);

    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("leader absent from qII is refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::LeaderAbsent,
        "named by the violation"
    );
}

#[test]
fn validation_rejects_qi_not_legal_under_next() {
    let (current, next, mut pivot) = valid_wxyz_pivot();
    // qI = {W, X} is a view-change quorum under config(e) (weight 3 of
    // threshold 3) and NOT under config(e+1) (weight 2 < 3): the
    // prospective phase-one set answers to the crossing ballot's era.
    // qII = the complement with the leader, a commit quorum under
    // config(e), and the intersection stays {W}.
    let w = n(0);
    let x = n(1);
    pivot.q_i = vec![w, x];
    pivot.q_ii = vec![n(2), n(3), w];

    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("a qI that is not a view-change quorum under config(e+1) is refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::QiNotLegal,
        "named by the violation"
    );
}

#[test]
fn validation_rejects_sole_leader_qi() {
    let (current, next, mut pivot) = valid_wxyz_pivot();
    // Strip qI down to just the leader: weight 1 < threshold 3 under
    // config(e+1), the crossing ballot's era.
    let w = n(0);
    pivot.q_i = vec![w];

    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("a qI that is not a view quorum is refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::QiNotLegal,
        "named by the violation"
    );
}

#[test]
fn validation_rejects_qii_not_legal_under_current() {
    let (current, next, mut pivot) = valid_wxyz_pivot();
    // Strip qII down to just the leader: weight 2 < threshold 3 in era e,
    // the old era whose phase two commits the establishing operation.
    let w = n(0);
    pivot.q_ii = vec![w];

    let refusal = uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect_err("a qII that is not a commit quorum under config(e) is refused");
    assert_eq!(
        refusal,
        uvr::replica::PivotError::QiiNotLegalCurrent,
        "named by the violation"
    );
}

#[test]
fn validation_accepts_qii_only_current_legal() {
    let (current, next, mut pivot) = valid_wxyz_pivot();
    // qII = {W, X} is a commit quorum under config(e) (weight 3 of
    // threshold 3) and NOT under config(e+1) (weight 2 < 3): the crossed
    // premise asks the phase-two set only of the old era. The
    // complement-with-the-leader qI = {Y, Z, W} is the crossing ballot's
    // era quorum (weight 4 of threshold 3), and the intersection stays
    // {W}.
    let w = n(0);
    let x = n(1);
    pivot.q_ii = vec![w, x];
    pivot.q_i = vec![n(2), n(3), w];

    uvr::replica::validate_pivot(&current, &next, w, &pivot)
        .expect("the phase-two set is asked only of the old era");
}

// ---------------------------------------------------------------------
// Integration: plan_reconfigure with a valid pivot
// ---------------------------------------------------------------------

#[test]
fn plan_reconfigure_accepts_valid_pivot() {
    let mut h = three_node_cluster(TIMEOUT);
    bootstrap(&mut h);

    // A legal reconfiguration with a crossed pivot: `Increment(n1)` takes
    // the next config to weights [1, 2, 1] (threshold 3). The pivot
    // qI={n0, n1} is a view-change quorum under the next config (weight 3
    // of 3, the crossing ballot's era), qII={n0, n2} is a commit quorum
    // under the current config (weight 2 of 2), and |qI| + |qII| = 4 =
    // N+1. The proposal is planned, not refused.
    let outcome = h.reconfigure(
        n(0),
        SystemOperation::Increment(n(1)),
        Some(Pivot {
            q_i: vec![n(0), n(1)],
            q_ii: vec![n(0), n(2)],
        }),
    );
    // The operation is legal (Increment of a member), so the transition
    // gate passes. The pivot is valid for this configuration. The proposal
    // should be planned, not refused.
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "a valid pivot on a legal transition plans: {outcome:?}"
    );
}

/// Enumerates both quorum families through their public predicates, under
/// the crossed premise: the prospective phase-one set `qI` is measured in
/// the crossing ballot's era, the phase-two set `qII` in the current era.
/// The next configuration may admit or remove an identity, so unknown
/// members must be rejected by the predicates rather than treated as
/// zero-weight members.
fn legal_boundary_quorum_pairs(current: &Configuration, next: &Configuration) -> Vec<Pivot> {
    let members: Vec<_> = current
        .order()
        .iter()
        .chain(next.order())
        .map(|member| member.node)
        .collect();
    let mut unique = Vec::new();
    for member in members {
        if !unique.contains(&member) {
            unique.push(member);
        }
    }
    let members = unique;
    let subsets: Vec<Vec<NodeId>> = (0..(1usize << members.len()))
        .map(|mask| {
            members
                .iter()
                .enumerate()
                .filter(|(bit, _)| mask & (1 << bit) != 0)
                .map(|(_, node)| *node)
                .collect()
        })
        .collect();
    let mut pairs = Vec::new();
    for q_i in &subsets {
        if !WeightedMajority.is_quorum(Role::ViewChange, next, q_i) {
            continue;
        }
        for q_ii in &subsets {
            if WeightedMajority.is_quorum(Role::Commit, current, q_ii) {
                pairs.push(Pivot {
                    q_i: q_i.clone(),
                    q_ii: q_ii.clone(),
                });
            }
        }
    }
    pairs
}

fn minimum_overlap_without(pairs: &[Pivot], failed: NodeId) -> Option<usize> {
    pairs
        .iter()
        .filter(|pair| !pair.q_i.contains(&failed) && !pair.q_ii.contains(&failed))
        .map(|pair| {
            pair.q_i
                .iter()
                .filter(|node| pair.q_ii.contains(node))
                .count()
        })
        .min()
}

/// Turner gives the seven weighted rows for a three-node replacement in his
/// consensus-membership reconfiguration notes (raft-like-reconfiguration
/// branch, the weighted-rows section).
/// This checks their five-node extension against this crate's pivot contract:
/// qI is legal in the crossing ballot's era; qII is legal in the current era.
/// Safety of all six boundaries is distinct from availability of a live
/// singleton split. In particular, doubling cannot restore such a split
/// after the old node fails: both quorums still need three of the four
/// original survivors. The failed-node boundary expectations are the
/// crossed-leg arithmetic's own: at the departure boundary the successor
/// era does not carry the failed member, so a `qI` that rides the joined
/// standby's successor-era weight can share as little as one member with a
/// still-live `qII`.
#[test]
fn five_node_weighted_replacement_checks_safety_and_live_pivots_at_every_boundary() {
    let old = n(4);
    let new = n(5);
    let survivors = [n(0), n(1), n(2), n(3)];
    let initial = config_with_weights(&[n(0), n(1), n(2), n(3), old], &[]);
    let steps = uvr::replica::forced_steps(
        &initial,
        uvr::ids::HostId::new(old.0 + 1).expect("non-zero"),
        old,
        new,
    );
    assert_eq!(
        steps.len(),
        6,
        "the full weighted replacement has six boundaries"
    );

    let mut current = initial.clone();
    let mut slot = uvr::configuration::INIT_SLOT;
    let expected_failed_overlap = [2, 2, 2, 1, 1, 1];
    for (boundary, step) in steps.iter().enumerate() {
        slot = slot.next().expect("slot space");
        let next = current.apply(step, slot).expect("the weighted step folds");
        uvr::quorum::validate_transition(&current, &next)
            .expect("every weighted boundary preserves agreement safety");
        let pairs = legal_boundary_quorum_pairs(&current, &next);
        for leader in survivors {
            let valid_count = pairs
                .iter()
                .filter(|pivot| {
                    uvr::replica::validate_pivot(&current, &next, leader, pivot).is_ok()
                })
                .count();
            assert!(
                valid_count > 0,
                "healthy survivor {leader:?} has a singleton split at boundary {boundary}"
            );
        }
        assert_eq!(
            minimum_overlap_without(&pairs, old),
            Some(expected_failed_overlap[boundary]),
            "minimum live overlap after old fails at boundary {boundary}"
        );
        current = next;
    }

    // The shortened unit schedule is safe too, and its first boundary
    // keeps the same obstruction the doubled rows show: no singleton
    // split among the four survivors.
    let shortened = initial
        .apply(
            &SystemOperation::Batch(vec![
                SystemOperation::Decrement(old),
                SystemOperation::Join {
                    system: common::system(new.0 as u32),
                    node: new,
                    position: 4,
                },
            ]),
            uvr::configuration::INIT_SLOT.next().expect("slot space"),
        )
        .expect("the shortened first boundary folds");
    uvr::quorum::validate_transition(&initial, &shortened)
        .expect("the shortened first boundary preserves agreement safety");
    assert_eq!(
        minimum_overlap_without(&legal_boundary_quorum_pairs(&initial, &shortened), old),
        Some(2),
        "safety alone does not establish a live singleton split"
    );
}
