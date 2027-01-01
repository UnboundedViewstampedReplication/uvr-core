//! The executable demonstration for the bounded planner, mirroring
//! `UvrPlannerTest.java`.
//!
//! Not a proof of the maths: the contracts are proved by Verus. This is the
//! "hey buddy, how do you know it works" suite. Every certificate is replayed
//! through all three reducer variants, and the checks include the consumed
//! suffix and the independent era, slot and view movement, not just final
//! membership. Leader plans also check `primary_node` at the final view. A
//! refused candidate demonstrates that reaching a goal before a bad suffix is
//! not enough to make the candidate a plan.

use solver_verus::planner::{self, Goal};
use solver_verus::{Config, Op, primary_node, reduce_for_each, reduce_indexed, reduce_recursive};

fn check(condition: bool, what: &str) {
    assert!(condition, "FAILED: {what}");
}

fn config(nodes: &[i64], weights: &[i64]) -> Config {
    Config {
        nodes: nodes.to_vec(),
        weights: weights.to_vec(),
    }
}

/// Every variant of the fold must agree with the indexed variant, the plan
/// must be consumed in full, and the counters must move as expected. Returns
/// the indexed variant's result after checking the certificate against it.
fn replay_all_three(
    c0: &Config,
    certificate: &planner::Result,
    expected_eras: i64,
    expected_slots: i64,
    expected_views: i64,
    scenario: &str,
) -> solver_verus::Result {
    let plan = &certificate.operations;
    check(
        !plan.is_empty(),
        &format!("{scenario}: a plan was constructed"),
    );
    check(
        certificate.goal_satisfied && &certificate.start == c0,
        &format!("{scenario}: certificate names its proved start and goal satisfaction"),
    );
    let indexed = reduce_indexed(c0.clone(), plan);
    let for_each = reduce_for_each(c0.clone(), plan);
    let recursive = reduce_recursive(c0.clone(), plan.to_vec());
    for other in [&for_each, &recursive] {
        check(
            other.consumed == indexed.consumed,
            &format!("{scenario}: consumed agrees"),
        );
        check(
            other.remaining.len() == indexed.remaining.len(),
            &format!("{scenario}: remaining agrees"),
        );
        check(
            other.config.nodes == indexed.config.nodes,
            &format!("{scenario}: nodes agree"),
        );
        check(
            other.config.weights == indexed.config.weights,
            &format!("{scenario}: weights agree"),
        );
        check(
            other.eras == indexed.eras
                && other.slots == indexed.slots
                && other.views == indexed.views,
            &format!("{scenario}: counters agree"),
        );
    }
    check(
        indexed.remaining.is_empty(),
        &format!("{scenario}: reducer consumed the whole plan"),
    );
    check(
        indexed.consumed == plan.len(),
        &format!("{scenario}: consumed count equals plan length"),
    );
    check(
        indexed.eras == expected_eras
            && indexed.slots == expected_slots
            && indexed.views == expected_views,
        &format!("{scenario}: independent counter deltas"),
    );
    let witness = &certificate.reduction;
    check(
        witness.remaining.is_empty() && witness.consumed == plan.len(),
        &format!("{scenario}: certificate carries the full-consumption report"),
    );
    check(
        witness.eras == expected_eras
            && witness.slots == expected_slots
            && witness.views == expected_views,
        &format!("{scenario}: certificate carries counter movement"),
    );
    check(
        witness.config.nodes == indexed.config.nodes
            && witness.config.weights == indexed.config.weights,
        &format!("{scenario}: certificate and replay reach the same configuration"),
    );
    indexed
}

#[test]
fn add_node() {
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let certificate = planner::plan(&c0, 0, Goal::Add(4));
    check(
        certificate.operations.len() == 2,
        "add: join then increment",
    );
    check(
        matches!(certificate.operations[0], Op::Join(_))
            && matches!(certificate.operations[1], Op::Increment(_)),
        "add: canonical operation order",
    );
    let reduced = replay_all_three(&c0, &certificate, 2, 2, 0, "add");
    check(
        reduced.config.nodes == vec![1, 2, 3, 4],
        "add: newcomer installed",
    );
    check(
        reduced.config.weights == vec![1, 1, 1, 1],
        "add: newcomer votes with weight one",
    );
}

#[test]
fn remove_node() {
    let c0 = config(&[1, 2, 3], &[1, 2, 0]);
    let certificate = planner::plan(&c0, 0, Goal::Remove(2));
    check(
        certificate.operations.len() == 3,
        "remove: two decrements then leave",
    );
    let reduced = replay_all_three(&c0, &certificate, 3, 3, 0, "remove");
    check(
        reduced.config.nodes == vec![1, 3],
        "remove: outgoing identity deleted",
    );
    check(
        reduced.config.weights == vec![1, 0],
        "remove: other weights preserved",
    );
}

#[test]
fn move_leader() {
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let certificate = planner::plan(&c0, 20, Goal::MoveLeader(2));
    check(
        certificate.operations.len() == 1
            && matches!(certificate.operations[0], Op::Nominate(_, _)),
        "move leader: one standalone nomination",
    );
    let Op::Nominate(from, offset) = certificate.operations[0] else {
        panic!("FAILED: move leader: the rider is a Nominate");
    };
    check(
        from == 20 && offset == 2,
        "move leader: least positive offset electing node 2 from view 20",
    );
    let reduced = replay_all_three(&c0, &certificate, 0, 1, 2, "move leader");
    check(
        primary_node(
            &reduced.config.nodes,
            &reduced.config.weights,
            20 + reduced.views,
        ) == 2,
        "move leader: final view elects node 2",
    );
}

#[test]
fn replacement() {
    let c0 = config(&[1, 2, 3], &[1, 2, 1]);
    let certificate = planner::plan(&c0, 0, Goal::Replace(2, 4, 4));
    check(
        certificate.operations.len() == 7,
        "replacement: six membership operations and one rider",
    );
    check(
        matches!(certificate.operations[0], Op::Join(_)),
        "replacement: addition precedes removal",
    );
    check(
        matches!(certificate.operations[5], Op::Leave(_))
            && matches!(certificate.operations[6], Op::Nominate(_, _)),
        "replacement: leader movement is last",
    );
    let Op::Nominate(from, offset) = certificate.operations[6] else {
        panic!("FAILED: replacement: the rider is a Nominate");
    };
    check(
        from == 0 && offset == 2,
        "replacement: rider elects the requested newcomer",
    );
    let reduced = replay_all_three(&c0, &certificate, 6, 7, 2, "replacement");
    check(
        reduced.config.nodes == vec![1, 3, 4],
        "replacement: node 4 replaces node 2",
    );
    check(
        reduced.config.weights == vec![1, 1, 2],
        "replacement: voting weight transferred",
    );
    check(
        primary_node(
            &reduced.config.nodes,
            &reduced.config.weights,
            reduced.views,
        ) == 4,
        "replacement: final primary is node 4",
    );
}

#[test]
fn no_legal_plan() {
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let refusal = planner::plan(&c0, 0, Goal::Remove(99));
    check(
        refusal.operations.is_empty() && !refusal.goal_satisfied,
        "no plan: absent member has no removal plan",
    );
    check(
        refusal.reduction.consumed == 0 && refusal.reduction.remaining.len() == 3,
        "no plan: final candidate was refused at its head",
    );
    check(
        refusal.reduction.eras == 0 && refusal.reduction.slots == 0 && refusal.reduction.views == 0,
        "no plan: counters did not move",
    );
}

#[test]
fn bad_candidate() {
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let candidate = [Op::Decrement(3), Op::Leave(3), Op::Join(1)];
    let refusal = planner::validate(&c0, 0, Goal::Remove(3), &candidate);
    check(
        refusal.operations.is_empty() && !refusal.goal_satisfied,
        "bad candidate: planner withholds the plan",
    );
    check(
        refusal.reduction.consumed == 2,
        "bad candidate: two good operations consumed",
    );
    check(
        refusal.reduction.remaining.len() == 1
            && matches!(refusal.reduction.remaining[0], Op::Join(_)),
        "bad candidate: remaining suffix names the illegal join",
    );
    check(
        refusal.reduction.config.nodes == vec![1, 2],
        "bad candidate: configuration is the last good state",
    );
    check(
        refusal.reduction.eras == 2 && refusal.reduction.slots == 2 && refusal.reduction.views == 0,
        "bad candidate: only legal prefix moved counters",
    );
}
