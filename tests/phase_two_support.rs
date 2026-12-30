//! The phase-two support's own demonstration (`docs/phase-two-forever.md`;
//! `docs/testing.md`, the matrix): the genesis cluster serves with no crash
//! machinery, the guard that says so records a view change when one runs, and
//! the leader lookup is the pinned rule.

mod harness;
// The support is shared: a target uses the part its scenarios need, and
// every method is exercised by this file's demonstration.
#[allow(dead_code)]
#[path = "support/phase_two.rs"]
mod phase_two;

use phase_two::{PRIMARY_TIMEOUT, PhaseTwo, leader_of, n};
use uvr::configuration::SystemOperation;
use uvr::ids::Slot;
use uvr::ids::{Ballot, Era, View};
use uvr::message::{Body, Message};
use uvr::wire::{Header, Tag};
/// At genesis every node holds the genesis ballot, the preordained leader is
/// the configuration's first voter, and a write proposed to it commits and
/// applies at every node. Nothing in the run is a view change.
#[test]
fn the_genesis_leader_serves_and_no_crash_machinery_runs() {
    let mut cluster = PhaseTwo::genesis(3);
    cluster.assert_safety();
    let genesis = Ballot::from_parts(Era::new(1), View::new(0));
    for id in cluster.roster() {
        assert_eq!(
            cluster.view_of(*id),
            genesis,
            "every node holds the genesis ballot"
        );
    }
    let leader = cluster.leader();
    assert_eq!(leader, n(0), "the genesis order preordains the first voter");

    cluster.write(b"balance", b"7");
    cluster.write(b"balance", b"9");

    assert_eq!(cluster.read(b"balance").as_deref(), Some(b"9".as_slice()));
    let committed = cluster.committed_at(leader);
    for id in cluster.roster() {
        assert_eq!(
            cluster.committed_at(*id),
            committed,
            "{id:?} commits with the leader"
        );
    }
    cluster.assert_no_crash_machinery("the genesis writes");
    assert_eq!(
        cluster.sent_count(Tag::PrepareOk),
        4,
        "each of the two writes is accepted by both backups: {:?}",
        cluster.sent()
    );
    cluster.assert_safety();
}

/// The guard fails for a stated reason. A leader cut off past the suspicion
/// timeout is the crash path: the backups' fences are recorded by tag. This
/// is the negative control, not a phase-two scenario.
#[test]
fn the_guard_records_the_crash_machinery() {
    let mut cluster = PhaseTwo::genesis(3);
    assert_eq!(cluster.leader(), n(0));
    assert_eq!(cluster.sent_count(Tag::StartViewChange), 0);

    cluster.cut(n(0));
    for _ in 0..=PRIMARY_TIMEOUT {
        cluster.advance();
    }

    let fences = cluster
        .crash_machinery()
        .iter()
        .filter(|event| event.tag == Tag::StartViewChange)
        .count();
    assert!(
        fences >= 1,
        "the cut leader's backups start a view change: {:?}",
        cluster.crash_machinery()
    );
}

/// Every control the support exposes is driven once on the healthy path: one
/// node stops cleanly and resumes under the same identity, a write commits
/// while it is down, a stale datagram is force-fed and moves nothing, a
/// fresh joiner boots and its join is submitted, and the run holds no crash
/// machinery throughout.
#[test]
fn the_controls_drive_the_healthy_path() {
    let mut cluster = PhaseTwo::genesis(3);
    cluster.write(b"before", b"1");

    // The clean stop of one backup; the leader keeps committing without it.
    let stopped = n(2);
    cluster.stop(stopped);
    assert!(!cluster.is_up(stopped));
    cluster.write(b"while-down", b"2");
    let committed = cluster.committed_at(cluster.leader());

    // The same identity resumes and catches up by the state fetch, with no
    // tick passing.
    cluster.resume(stopped);
    assert!(cluster.is_up(stopped));
    cluster.write(b"after", b"3");
    assert_eq!(
        cluster.committed_at(stopped),
        cluster.committed_at(cluster.leader())
    );
    assert_eq!(cluster.read(b"after").as_deref(), Some(b"3".as_slice()));

    // A stale datagram force-fed to a backup moves nothing.
    let held = cluster.committed_at(n(1));
    cluster.feed(
        n(0),
        n(1),
        Message {
            header: Header {
                tag: Tag::Commit,
                view: cluster.view_of(n(1)),
                slot: Slot(0),
            },
            body: Body::Commit { committed: Slot(0) },
        },
    );
    assert_eq!(
        cluster.committed_at(n(1)),
        held,
        "a stale commit moves nothing"
    );
    assert!(committed < cluster.committed_at(cluster.leader()));

    // A fresh joiner boots over the genesis knowledge and joins at its seat.
    // It comes last: the safety check's applied-contiguity rule does not yet
    // step over a membership entry, so nothing applies after it here.
    let joiner = n(3);
    cluster.boot_joiner(joiner);
    assert!(cluster.is_up(joiner));
    cluster.submit(
        cluster.leader(),
        SystemOperation::Join {
            system: harness::provisioned_system(3),
            node: joiner,
            position: 3,
        },
        None,
    );
    cluster.settle();
    let reached = cluster.configuration_at(cluster.leader());
    let members = reached.order();
    assert!(
        members.iter().any(|member| member.node == joiner),
        "the joiner is a member: {members:?}"
    );
    assert_eq!(cluster.leader(), n(0), "the join keeps the serving leader");

    cluster.assert_no_crash_machinery("the healthy path");
    cluster.assert_safety();
}

/// The leader lookup is the pinned rule over the positive-weight voters in
/// configuration order, called directly.
#[test]
fn the_leader_lookup_is_the_pinned_rule() {
    let cluster = PhaseTwo::genesis(3);
    let configuration = cluster.configuration_at(n(0));
    assert_eq!(leader_of(&configuration, View::new(0)), Some(n(0)));
    assert_eq!(leader_of(&configuration, View::new(1)), Some(n(1)));
    assert_eq!(leader_of(&configuration, View::new(2)), Some(n(2)));
    assert_eq!(leader_of(&configuration, View::new(3)), Some(n(0)));
}
