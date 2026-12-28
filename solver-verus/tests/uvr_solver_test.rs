//! The executable demonstration for the reducer atom, mirroring
//! `UvrSolverTest.java`.
//!
//! Not a proof of the maths: the constraints are proved by Verus. This is the
//! "hey buddy, how do you know it works" suite. It shows the reducer
//! consuming a legal replacement plan and moving the era, slot and view
//! counters, refusing a bad plan at the first violating operation with the
//! membership frozen at the last good state, and the three loop variants
//! agreeing on every scenario.

use solver_verus::{
    Config, Op, Result, primary_node, reduce_for_each, reduce_indexed, reduce_recursive,
};

fn check(condition: bool, what: &str) {
    assert!(condition, "FAILED: {what}");
}

fn config(nodes: &[i64], weights: &[i64]) -> Config {
    Config {
        nodes: nodes.to_vec(),
        weights: weights.to_vec(),
    }
}

/// Every variant of the fold must agree: same configuration, same count
/// consumed, same remaining tail. Returns the indexed variant's result after
/// checking the other two against it.
fn all_three(c0: &Config, plan: &[Op], scenario: &str) -> Result {
    let indexed = reduce_indexed(c0.clone(), plan);
    let for_each = reduce_for_each(c0.clone(), plan);
    let recursive = reduce_recursive(c0.clone(), plan.to_vec());
    for other in [&for_each, &recursive] {
        check(
            other.consumed == indexed.consumed,
            &format!("{scenario}: consumed differs across variants"),
        );
        check(
            other.remaining.len() == indexed.remaining.len(),
            &format!("{scenario}: remaining differs across variants"),
        );
        check(
            other.config.nodes == indexed.config.nodes,
            &format!("{scenario}: nodes differ across variants"),
        );
        check(
            other.config.weights == indexed.config.weights,
            &format!("{scenario}: weights differ across variants"),
        );
        check(
            other.eras == indexed.eras
                && other.slots == indexed.slots
                && other.views == indexed.views,
            &format!("{scenario}: counters differ across variants"),
        );
    }
    indexed
}

#[test]
fn replacement() {
    // Three unit voters; retire node 3 and bring in node 4. Join at zero,
    // increment the newcomer, decrement the old identity, then leave it.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let plan = vec![
        Op::Join(4),
        Op::Increment(4),
        Op::Decrement(3),
        Op::Leave(3),
    ];
    let r = all_three(&c0, &plan, "replacement");
    check(
        r.remaining.is_empty(),
        "replacement: the whole plan was consumed",
    );
    check(r.consumed == 4, "replacement: four operations consumed");
    check(
        r.config.nodes == vec![1, 2, 4],
        "replacement: node 4 replaced node 3",
    );
    check(
        r.config.weights == vec![1, 1, 1],
        "replacement: all weights are one again",
    );
    check(
        r.eras == 4 && r.slots == 4 && r.views == 0,
        "replacement: era and slot bumped once per operation, view unmoved",
    );
}

#[test]
fn scaling() {
    // Double then halve is a round trip through the exact scaling laws.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let r = all_three(&c0, &[Op::Double, Op::Halve], "scaling");
    check(r.remaining.is_empty(), "scaling: both operations consumed");
    check(
        r.config.weights == vec![1, 1, 1],
        "scaling: double then halve returns to ones",
    );
}

#[test]
fn bad_halve() {
    // Increment node 1 to weight 2, then ask for a halve: an odd weight is
    // present, so the halve is refused at the head of the tail.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let plan = vec![Op::Increment(1), Op::Halve];
    let r = all_three(&c0, &plan, "badHalve");
    check(
        r.consumed == 1,
        "badHalve: stopped after one good operation",
    );
    check(
        r.remaining.len() == 1 && matches!(r.remaining[0], Op::Halve),
        "badHalve: the tail's head is the refused halve",
    );
    check(
        r.config.weights == vec![2, 1, 1],
        "badHalve: membership is the last good state",
    );
    check(
        r.eras == 1 && r.slots == 1,
        "badHalve: only the good operation moved the counters",
    );
}

#[test]
fn bad_double() {
    // A weight-2 member makes the double illegal: the plan stops there.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let plan = vec![Op::Increment(1), Op::Double];
    let r = all_three(&c0, &plan, "badDouble");
    check(
        r.consumed == 1 && r.remaining.len() == 1 && matches!(r.remaining[0], Op::Double),
        "badDouble: refused at the double",
    );
}

#[test]
fn bad_first_operation() {
    // A leave at nonzero weight is illegal at the head: nothing applies.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let r = all_three(&c0, &[Op::Leave(1)], "badFirst");
    check(r.consumed == 0, "badFirst: nothing consumed");
    check(
        r.remaining.len() == 1,
        "badFirst: the whole plan is handed back",
    );
    check(
        r.config.weights == vec![1, 1, 1],
        "badFirst: membership untouched",
    );
}

#[test]
fn bad_join() {
    // Joining an existing member is illegal.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    let r = all_three(&c0, &[Op::Join(1)], "badJoin");
    check(
        r.consumed == 0 && r.remaining.len() == 1,
        "badJoin: refused, nothing consumed",
    );
}

#[test]
fn standalone_nomination() {
    // With no membership operation to carry it, a nomination occupies its
    // own slot, leaves the era unchanged and selects the requested leader.
    let c0 = config(&[1, 2, 3], &[1, 1, 1]);
    for target in 0..3i64 {
        let mut offset = (target - 2 + 3) % 3;
        if offset == 0 {
            offset = 3;
        }
        let r = all_three(&c0, &[Op::Nominate(20, offset)], "standaloneNomination");
        check(
            r.consumed == 1 && r.remaining.is_empty(),
            "standaloneNomination: the legal nomination is accepted without a plan",
        );
        check(
            r.eras == 0 && r.slots == 1 && r.views == offset,
            "standaloneNomination: own slot, unchanged era, positive view movement",
        );
        check(
            primary_node(&r.config.nodes, &r.config.weights, 20 + r.views) == target + 1,
            "standaloneNomination: every leader position is selectable",
        );
    }

    let twice = all_three(
        &c0,
        &[Op::Nominate(20, 1), Op::Nominate(21, 2)],
        "consecutiveStandaloneNominations",
    );
    check(
        twice.consumed == 2 && twice.remaining.is_empty(),
        "consecutiveStandaloneNominations: both legal nominations are accepted",
    );
    check(
        twice.eras == 0 && twice.slots == 2 && twice.views == 3,
        "consecutiveStandaloneNominations: each nomination occupies its own slot",
    );
}
