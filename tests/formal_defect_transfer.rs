//! Formal-defect transfer scenarios for the Rust core.

mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{op_id, snap};
use harness::{Harness, provisioned_id as n};
use uvr::configuration::SystemOperation;
use uvr::ids::Slot;
use uvr::wire::Tag;

/// A later-era commit cannot use the new quorum to carry an old client entry
/// without the old quorum. The cumulative PrepareOk is the mechanism: an
/// acknowledgement for the reconfiguration vouches for every earlier slot.
#[test]
fn a_later_commit_carries_the_old_entry_only_with_its_own_quorum() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // The client entry is accepted everywhere but has no acknowledgement at
    // the primary, so it is not committed yet.
    h.propose(n(0), op_id(91), b"old-era-client-entry");
    for backup in [n(1), n(2)] {
        h.deliver_tag(backup, Tag::Prepare);
    }
    assert_eq!(snap(&h, n(0)).committed, 2);

    // One acknowledgement for the later reconfiguration is enough for the
    // old three-member quorum: the leader and n(1). It vouches for the client
    // entry as well as the reconfiguration, so both commit in slot order.
    h.reconfigure(n(0), SystemOperation::Increment(n(2)), None);
    for backup in [n(1), n(2)] {
        h.deliver_tag(backup, Tag::Prepare);
    }
    h.deliver_to_matching(n(0), Tag::PrepareOk, Slot(4));

    let snapshot = snap(&h, n(0));
    assert_eq!(
        snapshot.committed,
        4,
        "snapshot={snapshot:?} queued={:?}",
        h.queued_envelopes()
    );
    assert!(h.journal_entry(n(0), Slot(3)).is_some());
    h.assert_safety();
}

/// A duplicate vote weighs nothing again. Five members need three votes;
/// the leader and one acknowledged backup are only two.
#[test]
fn a_duplicate_acknowledgement_does_not_make_a_majority() {
    let mut h = Harness::provision(5);
    h.bootstrap();
    h.propose(n(0), op_id(92), b"count-once");
    h.deliver_tag(n(1), Tag::Prepare);

    let duplicate = h.peek_queued(n(0), Tag::PrepareOk).expect("the first vote");
    h.deliver_to_matching(n(0), Tag::PrepareOk, Slot(3));
    h.send(n(1), n(0), duplicate);
    h.deliver_to_matching(n(0), Tag::PrepareOk, Slot(3));

    assert_eq!(snap(&h, n(0)).committed, 2);
    h.assert_safety();
}
