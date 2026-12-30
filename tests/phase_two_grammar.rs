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
use uvr::ids::View;
use uvr::solve::{self, Intent};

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
