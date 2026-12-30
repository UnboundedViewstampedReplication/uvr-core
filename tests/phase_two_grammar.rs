//! The phase-two grammar's scenarios (`docs/phase-two-forever.md`;
//! `docs/testing.md`, the matrix), driven over the support in
//! `tests/support/phase_two.rs`: a manual clock, every send routed and
//! scanned, no crash machinery anywhere in a run.

mod harness;
// The support is shared: a target uses the part its scenarios need, and
// every method is exercised by the support's own demonstration.
#[allow(dead_code)]
#[path = "support/phase_two.rs"]
mod phase_two;

use phase_two::{PRIMARY_TIMEOUT, PhaseTwo, leader_of, n};
use uvr::configuration::SystemOperation;
use uvr::conformance::harness::StepOutcome;
use uvr::ids::{Era, Slot, View};
use uvr::quorum::{Role, WeightedMajority};
use uvr::replica::Pivot;
use uvr::replica::PlanRefusal;
use uvr::solve::{self, Intent};
use uvr::wire::Tag;

/// The nominated failover. The leader asks the Planner for the one intent,
/// submits the plan's single nomination, and the view walks by it: the node
/// the intent names serves afterwards, the old leader does not, client
/// traffic completes on both sides, and no view change runs.
#[test]
fn the_nomination_moves_the_leadership_without_a_view_change() {
    let mut cluster = PhaseTwo::genesis(3);
    let old = cluster.leader();
    let new = n(1);
    assert_eq!(old, n(0));
    let before = cluster.view_of(old);
    cluster.write(b"balance", b"7");
    assert_eq!(cluster.read(b"balance").as_deref(), Some(b"7".as_slice()));

    // The Planner's answer to the intent: one nomination, nothing else.
    let configuration = cluster.configuration_at(old);
    let plan = solve::plan(
        &configuration,
        before.view(),
        &Intent::MoveLeadership { from: old, to: new },
    )
    .expect("the intent has a plan");
    assert_eq!(
        plan.len(),
        1,
        "a move of the leadership is one operation: {plan:?}"
    );
    let SystemOperation::Nominate { from, offset } = plan[0] else {
        panic!("the plan's one operation is a nomination: {plan:?}");
    };
    assert_eq!(
        from,
        before.view(),
        "the nomination compares against the serving view"
    );
    let after = View::new(from.get() + offset);
    assert_eq!(offset, 1, "the least view selecting the named node");
    assert_eq!(
        leader_of(&configuration, after),
        Some(new),
        "the rule names the node at the plan's view"
    );
    assert_eq!(leader_of(&configuration, before.view()), Some(old));

    cluster.submit(old, plan[0].clone(), None);
    cluster.settle();
    cluster.apply_everywhere();

    // The view walked by the nomination at every node, and the rule over the
    // same configuration names the new leader there.
    for id in cluster.roster() {
        assert_eq!(
            cluster.view_of(*id),
            after_ballot(before, offset),
            "{id:?} walks by the nomination"
        );
    }
    assert_eq!(cluster.leader(), new, "the node the intent names serves");
    assert_eq!(
        cluster.committed_at(old),
        cluster.committed_at(new),
        "the nomination committed everywhere"
    );

    // The new leader serves: a write proposed to it commits at every node.
    let committed = cluster.committed_at(new);
    cluster.write(b"balance", b"9");
    assert!(cluster.committed_at(new) > committed);
    assert_eq!(cluster.read(b"balance").as_deref(), Some(b"9".as_slice()));

    // The clock then passes the suspicion timeout with the client stream
    // running, one write each tick: every proposal and its commit announce
    // the live leader, so nothing fires.
    for round in 0..=PRIMARY_TIMEOUT {
        cluster.advance();
        let key = format!("steady-{round}");
        cluster.write(key.as_bytes(), b"1");
        assert_eq!(
            cluster.read(key.as_bytes()).as_deref(),
            Some(b"1".as_slice())
        );
    }
    assert_eq!(
        cluster.leader(),
        new,
        "the stream holds the new leader's view"
    );
    assert_eq!(
        cluster.view_of(new),
        after_ballot(before, offset),
        "no view moved"
    );

    cluster.assert_no_crash_machinery("the nominated failover");
    cluster.assert_safety();
}

/// The positive control: ordinary running never touches the crash
/// machinery. The leader submits a membership-preserving nomination, the one
/// that re-elects it, and the client stream runs on both sides.
#[test]
fn ordinary_running_never_touches_the_crash_machinery() {
    let mut cluster = PhaseTwo::genesis(3);
    let leader = cluster.leader();
    let before = cluster.view_of(leader);
    let configuration = cluster.configuration_at(leader);
    let voters = configuration
        .order()
        .iter()
        .filter(|member| member.weight.0 > 0)
        .count() as u32;
    assert_eq!(voters, 3);

    // The least positive view that selects the serving leader again is one
    // full turn of the voters.
    let again = View::new(before.view().get() + voters);
    assert_eq!(leader_of(&configuration, again), Some(leader));
    assert_eq!(
        leader_of(&configuration, View::new(before.view().get() + 1)),
        Some(n(1)),
        "the turn is the least such view"
    );
    cluster.write(b"first", b"1");
    cluster.submit(
        leader,
        SystemOperation::Nominate {
            from: before.view(),
            offset: voters,
        },
        None,
    );
    cluster.settle();
    cluster.apply_everywhere();
    for id in cluster.roster() {
        assert_eq!(
            cluster.view_of(*id),
            after_ballot(before, voters),
            "{id:?} walks by the nomination"
        );
    }
    assert_eq!(cluster.leader(), leader, "the serving leader is re-elected");

    for round in 0..=PRIMARY_TIMEOUT {
        let key = format!("steady-{round}");
        cluster.write(key.as_bytes(), key.as_bytes());
        assert_eq!(
            cluster.read(key.as_bytes()).as_deref(),
            Some(key.as_bytes())
        );
        cluster.advance();
    }
    assert_eq!(
        cluster.leader(),
        leader,
        "the stream holds the re-elected leader's view"
    );
    assert_eq!(
        cluster.view_of(leader),
        after_ballot(before, voters),
        "no view moved"
    );

    cluster.assert_no_crash_machinery("ordinary running");
    cluster.assert_safety();
}

/// The ballot `offset` views past `from`, in its era.
fn after_ballot(from: uvr::ids::Ballot, offset: u32) -> uvr::ids::Ballot {
    uvr::ids::Ballot::from_parts(
        uvr::ids::Era::new(from.era().get()),
        View::new(from.view().get() + offset),
    )
}

/// Runs one intent's plan on the serving leader, operation by operation,
/// with a client write committed around every step, and asserts the plan
/// kept the leader at each boundary: the rule over the configuration the
/// history then holds names the same node at the node's view.
fn run_intent(cluster: &mut PhaseTwo, intent: &Intent, label: &str) {
    let leader = cluster.leader();
    let plan = solve::plan(
        &cluster.configuration_at(leader),
        cluster.view_of(leader).view(),
        intent,
    )
    .unwrap_or_else(|| panic!("{label}: the intent has a plan"));
    assert!(!plan.is_empty(), "{label}: the plan changes something");
    for (index, operation) in plan.iter().enumerate() {
        let operation = operation.clone();
        let before = cluster.committed_at(leader);
        if matches!(operation, SystemOperation::Nominate { .. }) {
            cluster.submit(leader, operation.clone(), None);
        } else if let Some(SystemOperation::Nominate { from, offset }) = plan.get(index + 1) {
            // The non-stop transition: the core's own pivot construction
            // over the configuration the operation reaches, or no pivot.
            let current = cluster.configuration_at(leader);
            let reached = current
                .apply(&operation, Slot(0))
                .expect("the plan's operation applies to the configuration it was planned against");
            let pivot = voting_pivot(&current, &reached, leader)
                .unwrap_or_else(|| panic!("{label} step {index}: no pivot for {operation:?}"));
            let outcome =
                cluster.submit_overlapping(leader, operation.clone(), pivot, (*from, *offset));
            assert!(
                matches!(outcome, StepOutcome::Published { .. }),
                "{label} step {index}: the non-stop transition opens: {outcome:?}"
            );
        } else {
            cluster.submit(leader, operation.clone(), None);
        }
        cluster.settle();
        cluster.apply_everywhere();
        // The announcement may reach a member before its fetch of the
        // establishing slot returns; such a member retains the announcement
        // and installs it on its next tick. One tick, no traffic, lets the
        // install land before the stream resumes in the new view.
        cluster.advance();
        for _ in 0..2 * (PRIMARY_TIMEOUT + 1) {
            if converged(cluster, leader) {
                break;
            }
            let key = format!("{label}-settling");
            cluster.write(key.as_bytes(), key.as_bytes());
            cluster.advance();
        }
        assert!(
            converged(cluster, leader),
            "{label} step {index} ({operation:?}): every node reaches the leader's view and frontier\n{}",
            cluster.trace()
        );
        assert!(
            cluster.committed_at(leader) > before,
            "{label} step {index} commits"
        );
        let key = format!("{label}-{index}");
        cluster.write(key.as_bytes(), key.as_bytes());
        assert_eq!(
            cluster.read(key.as_bytes()).as_deref(),
            Some(key.as_bytes()),
            "{label} step {index}: the write after {operation:?} is served"
        );
        let view = cluster.view_of(leader);
        assert_eq!(
            leader_of(&cluster.configuration_at(leader), view.view()),
            Some(leader),
            "{label} step {index} ({operation:?}): the rule names the serving leader at view {view:?}"
        );
        assert_eq!(
            cluster.leader(),
            leader,
            "{label} step {index}: the leader is preserved"
        );
        cluster.assert_no_crash_machinery(label);
    }
}

/// The pivot pair a script submits for one non-stop transition: a
/// first-phase set and a second-phase set that intersect in the leader
/// alone, each a quorum of its own configuration, and whose answering
/// members are all voters of the configuration serving now. The crate's
/// constructor also applies an unweighted cardinality rule that can seat
/// a node with no vote yet in the first-phase set; such a node cannot
/// answer, so the script does not use that pair. The first pair in a
/// fixed enumeration order is returned.
fn voting_pivot(
    current: &uvr::configuration::Configuration,
    reached: &uvr::configuration::Configuration,
    leader: uvr::ids::NodeId,
) -> Option<Pivot> {
    let mut universe: Vec<uvr::ids::NodeId> = Vec::new();
    for member in current.order().iter().chain(reached.order()) {
        if !universe.contains(&member.node) {
            universe.push(member.node);
        }
    }
    // A member may answer when it is seated in the configuration serving
    // now; it votes in whichever configuration gives it weight.
    let seated =
        |set: &[uvr::ids::NodeId]| set.iter().all(|node| current.weight_of(*node).is_some());
    let voters = |configuration: &uvr::configuration::Configuration, set: &[uvr::ids::NodeId]| {
        set.iter().all(|node| {
            configuration
                .weight_of(*node)
                .is_some_and(|weight| weight.0 > 0)
        })
    };
    for first in 0..(1u32 << universe.len()) {
        let q_i: Vec<uvr::ids::NodeId> = universe
            .iter()
            .enumerate()
            .filter(|(bit, _)| first & (1 << bit) != 0)
            .map(|(_, node)| *node)
            .collect();
        if !q_i.contains(&leader) || !seated(&q_i) || !voters(reached, &q_i) {
            continue;
        }
        for second in 0..(1u32 << universe.len()) {
            let q_ii: Vec<uvr::ids::NodeId> = universe
                .iter()
                .enumerate()
                .filter(|(bit, _)| second & (1 << bit) != 0)
                .map(|(_, node)| *node)
                .collect();
            if !q_ii.contains(&leader)
                || !voters(current, &q_ii)
                || q_ii
                    .iter()
                    .any(|node| *node != leader && q_i.contains(node))
            {
                continue;
            }
            let pair = Pivot {
                q_i: q_i.clone(),
                q_ii: q_ii.clone(),
            };
            if WeightedMajority.is_quorum(Role::ViewChange, reached, &pair.q_i)
                && WeightedMajority.is_quorum(Role::Commit, current, &pair.q_ii)
            {
                return Some(pair);
            }
        }
    }
    None
}

/// Whether every node that is up holds the leader's view and frontier.
fn converged(cluster: &PhaseTwo, leader: uvr::ids::NodeId) -> bool {
    let view = cluster.view_of(leader);
    let committed = cluster.committed_at(leader);
    cluster
        .roster()
        .iter()
        .filter(|id| cluster.is_up(**id))
        .all(|id| cluster.view_of(*id) == view && cluster.committed_at(*id) == committed)
}

/// Growth from three to four under continuous traffic. The new node boots
/// first and runs throughout: it joins without a vote, is raised to a vote,
/// and from then on acknowledges the leader's proposals and applies what
/// commits. The leader asks the Planner for the two intents and submits
/// each plan through the non-stop transition; the client stream completes
/// around every step and across the clock; the earlier data is readable at
/// the end; no view change runs.
#[test]
fn three_grow_to_four_with_a_live_joiner_under_traffic() {
    let mut cluster = PhaseTwo::genesis(3);
    let leader = cluster.leader();
    assert_eq!(leader, n(0));
    for key in [b"balance".as_slice(), b"name"] {
        cluster.write(key, key);
    }
    let joiner = n(3);
    cluster.boot_joiner(joiner);
    assert!(
        cluster.is_up(joiner),
        "the joiner runs before the plan names it"
    );
    run_intent(
        &mut cluster,
        &Intent::Add {
            system: harness::provisioned_system(3),
            node: joiner,
            weight: 0,
        },
        "join",
    );
    run_intent(
        &mut cluster,
        &Intent::Add {
            system: harness::provisioned_system(3),
            node: joiner,
            weight: 1,
        },
        "raise",
    );

    for round in 0..=PRIMARY_TIMEOUT {
        cluster.advance();
        let key = format!("steady-{round}");
        cluster.write(key.as_bytes(), key.as_bytes());
        let committed = cluster.committed_at(leader);
        for id in cluster.roster() {
            assert!(cluster.is_up(*id), "{id:?} is up");
            assert_eq!(
                cluster.committed_at(*id),
                committed,
                "{id:?} commits with the leader"
            );
        }
        cluster.apply_everywhere();
    }

    let shape: Vec<(uvr::ids::NodeId, u32)> = cluster
        .configuration_at(leader)
        .order()
        .iter()
        .map(|member| (member.node, member.weight.0))
        .collect();
    assert_eq!(
        shape,
        (0..4).map(|index| (n(index), 1)).collect::<Vec<_>>(),
        "the final membership is four voters"
    );

    // The joiner took part: it received proposals and acknowledged them.
    let acknowledgements = cluster
        .sent()
        .iter()
        .filter(|event| event.from == joiner && event.tag == Tag::PrepareOk)
        .count();
    let proposals = cluster
        .sent()
        .iter()
        .filter(|event| event.to == joiner && event.tag == Tag::Prepare)
        .count();
    assert!(
        acknowledgements >= 2 && proposals >= 2,
        "the joiner is in the stream"
    );
    assert_eq!(cluster.undeliverable(), 0, "every send was delivered");
    // The non-stop transition's own evidence crossed the wire, and it is
    // planned evidence, which the guard does not count as the crash
    // machinery.
    assert!(
        cluster
            .sent()
            .iter()
            .any(|event| event.tag == Tag::DoViewChange),
        "the non-stop transition solicited its evidence"
    );

    assert_eq!(
        cluster.read(b"balance").as_deref(),
        Some(b"balance".as_slice())
    );
    assert_eq!(cluster.read(b"name").as_deref(), Some(b"name".as_slice()));
    assert_eq!(
        cluster.leader(),
        leader,
        "the growth never moved the leader"
    );
    cluster.assert_no_crash_machinery("the growth");
    cluster.assert_safety();
}

/// Why growth stops at four. With four voters of one vote each, the join of
/// a fifth node has no pair of vote sets: none from the crate's
/// constructor, and none made of seated members that is a quorum of both
/// configurations meeting in the leader alone. Submitted without a pair,
/// the join commits and the plan's own nomination is then refused until
/// the view has entered the new era.
#[test]
fn a_fifth_node_cannot_join_without_the_view_change_machinery() {
    let mut cluster = PhaseTwo::genesis(3);
    let leader = cluster.leader();
    cluster.boot_joiner(n(3));
    for weight in [0, 1] {
        run_intent(
            &mut cluster,
            &Intent::Add {
                system: harness::provisioned_system(3),
                node: n(3),
                weight,
            },
            "first joiner",
        );
    }

    cluster.boot_joiner(n(4));
    let intent = Intent::Add {
        system: harness::provisioned_system(4),
        node: n(4),
        weight: 0,
    };
    let current = cluster.configuration_at(leader);
    let plan = solve::plan(&current, cluster.view_of(leader).view(), &intent)
        .expect("the Planner returns the join and its nomination");
    let [join, nomination]: [SystemOperation; 2] = plan.clone().try_into().expect("two operations");
    let SystemOperation::Join { node, .. } = join else {
        panic!("the plan joins the node: {plan:?}");
    };

    let reached = current.apply(&join, Slot(0)).expect("the join applies");
    assert!(
        current.weight_of(node).is_none(),
        "the node is not yet a member"
    );
    assert_eq!(
        uvr::replica::construct_pivot(&current, &reached, leader),
        None,
        "the crate's constructor finds no pair for the join"
    );
    assert_eq!(
        voting_pivot(&current, &reached, leader),
        None,
        "no pair of seated members is a quorum of both configurations"
    );

    // Without a pair the join is a stop-the-world operation: it commits,
    // the stream is served in the old era, and the plan's nomination, the
    // operation that would carry the leader into the new era, is refused.
    cluster.submit(leader, join, None);
    cluster.settle();
    cluster.apply_everywhere();
    cluster.write(b"while-outstanding", b"1");
    assert_eq!(
        cluster.read(b"while-outstanding").as_deref(),
        Some(b"1".as_slice()),
        "the stream is served while the era is outstanding"
    );
    assert!(
        matches!(nomination, SystemOperation::Nominate { .. }),
        "the plan nominates"
    );
    let refused = cluster.offer(leader, nomination.clone(), None);
    assert_eq!(
        refused,
        StepOutcome::PlanRefused(PlanRefusal::EraTransitionOutstanding {
            view: Era::new(cluster.view_of(leader).era().get()),
            established: cluster.configuration_at(leader).era(),
        }),
        "the plan's nomination waits for the view change into the new era"
    );
    cluster.assert_no_crash_machinery("the stalled join");
    cluster.assert_safety();
}

/// The negative control: the joiner is never booted. Nothing in the run
/// depends on a live joiner up to the nomination, and the plan then stalls
/// at the same refusal; the scenario's machinery does not report a grown
/// cluster.
#[test]
fn a_joiner_that_never_boots_stalls_the_plan() {
    let mut cluster = PhaseTwo::genesis(3);
    let leader = cluster.leader();
    let intent = Intent::Add {
        system: harness::provisioned_system(3),
        node: n(3),
        weight: 0,
    };
    let plan = solve::plan(
        &cluster.configuration_at(leader),
        cluster.view_of(leader).view(),
        &intent,
    )
    .expect("the intent has a plan");
    let [join, nomination]: [SystemOperation; 2] = plan.clone().try_into().expect("two operations");
    let current = cluster.configuration_at(leader);
    let SystemOperation::Join { node, .. } = &join else {
        panic!("the plan joins the node: {plan:?}");
    };
    let reached = current.apply(&join, Slot(0)).expect("the join applies");
    assert_eq!(
        voting_pivot(&current, &reached, leader),
        Some(Pivot {
            q_i: vec![n(0), n(1)],
            q_ii: vec![n(0), n(2)],
        }),
        "a pair of seated members exists for the first join"
    );
    assert!(!cluster.is_up(*node), "the joiner was never booted");

    let mut stalled = false;
    for operation in [join, nomination] {
        match cluster.offer(leader, operation.clone(), None) {
            StepOutcome::Published { .. } => {
                cluster.settle();
                cluster.apply_everywhere();
                cluster.write(b"offered", b"1");
            }
            outcome => {
                println!("NOT BOOTED: {operation:?} was not proposed: {outcome:?}");
                stalled = true;
                break;
            }
        }
    }
    assert!(stalled, "the plan without the live node stalls visibly");
    assert!(
        cluster.configuration_at(leader).order().len() < 5,
        "the cluster did not grow to five: {:?}",
        cluster.configuration_at(leader).order()
    );
    cluster.assert_no_crash_machinery("the never-booted joiner");
    cluster.assert_safety();
}
