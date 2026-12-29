//! The Leave pivot under the crossed premise: [`uvr::configuration::SystemOperation::Leave`]'s
//! pivot is `construct_pivot`'s own arithmetic, which places the departing
//! standby inside `qII`, the old era's phase-two commit set, and the
//! successor era's phase-one quorum `qI` inside the surviving members. The
//! departed standby receives and accepts the establishing `Prepare` at
//! weight zero; its acceptance carries no vote (R5: a leader counts no
//! response from a zero-weight member toward any vote), the establishing
//! operation's commit completes on the serving members' weight alone, and
//! the planned quorum completes from `qI − {L}` through the ordinary
//! state transfer. The membership-discard question the old premise staged
//! here — the departed identity's solicited planned answer — no longer
//! arises at a Leave boundary: the phase-one family the solicitation
//! answers into is the crossing ballot's era's, and the successor era does
//! not carry the departed identity.

mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{TIMEOUT, bootstrap, current_era, current_view, era2_view, n, snap, status_of};
use harness::{Harness, StepOutcome};
use uvr::configuration::{OverlapTable, SystemOperation};
use uvr::ids::{Ballot, Era, NodeId, Slot, View};
use uvr::progress::Status;
use uvr::quorum::construct_pivot;
use uvr::replica::ViewChangeKnobs;
use uvr::wire::Tag;

/// A view in era 3, the era the planned [`uvr::configuration::SystemOperation::Leave`] establishes.
fn era3_view(number: u32) -> Ballot {
    Ballot::from_parts(Era::new(3), View::new(number))
}

/// A four-node cluster whose view-change machinery is live.
fn cluster() -> Harness {
    Harness::with_knobs(
        4,
        ViewChangeKnobs {
            primary_timeout: TIMEOUT,
            view_change_budget: usize::MAX,
        },
    )
}

/// Delivers the queued datagram with `tag` to `id`, asserting it exists.
fn deliver(h: &mut Harness, id: NodeId, tag: Tag) -> harness::DeliveryOutcome {
    h.deliver_tag(id, tag)
        .unwrap_or_else(|| panic!("a {tag:?} is queued for n{}", id.0))
}

/// The overlap table one `Leave(n3)` past `table`: the fold the Leave's own
/// establishing slot would record. The slot is one past the primary's
/// accepted frontier, where the entry will sit.
fn era_after_leave(table: &OverlapTable, accepted: Slot) -> OverlapTable {
    table
        .extend(
            &SystemOperation::Leave(n(3)),
            accepted.next().expect("a frontier has a successor"),
        )
        .expect("the Leave folds at weight zero")
}

#[test]
fn the_departed_qi_members_solicited_planned_vote_is_counted() {
    let mut h = cluster();
    bootstrap(&mut h);

    // Stage 1: drive n3's weight to zero, the stop-the-world `DECREMENT`
    // commits at slot 3 and establishes era 2 (weights 1, 1, 1, 0), then
    // the ordinary view change carries the cluster into the established
    // era (§8.7.8). n1 is the primary of era-2 view 1: the voters are
    // n0, n1, n2 (§8.4; a standby is never the primary).
    let outcome = h.reconfigure(n(0), SystemOperation::Decrement(n(3)), None);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the DECREMENT publishes: {outcome:?}"
    );
    h.deliver_all();
    assert_eq!(current_era(&h, n(0)), Era::new(2));
    for _ in 0..=TIMEOUT {
        h.tick_all();
    }
    assert_eq!(status_of(&h, n(0)), Status::ViewChange, "the fence fires");
    while h.queued_len() > 0 {
        h.deliver_all();
    }
    for id in [n(0), n(1), n(2), n(3)] {
        assert_eq!(status_of(&h, id), Status::Normal, "{id:?} installs");
        assert_eq!(current_view(&h, id), era2_view(1), "{id:?} is in era 2");
        assert_eq!(current_era(&h, id), Era::new(2));
    }

    // Stage 2: the planned Leave. The pivot is `construct_pivot`'s own
    // answer for (config(e), config(e+1), leader n1) under the crossed
    // premise: qI = {n0, n1}, a view-change quorum under config(e+1) —
    // the era the Leave establishes — and qII = {n2, n3, n1}, a commit
    // quorum under config(e) (weight 2 of threshold 2, the departing
    // standby riding at weight zero), with the cardinality rule
    // |qI| + |qII| = N + 1 covering the whole membership.
    let table = h.overlap_table(n(1)).expect("the primary is live");
    let accepted = Slot(snap(&h, n(1)).accepted);
    let next = era_after_leave(&table, accepted);
    let pivot = construct_pivot(&table.current().config, &next.current().config, n(1))
        .expect("the Leave is plannable");
    assert_eq!(pivot.q_i, vec![n(0), n(1)]);
    // The vote sets are compared as sets: identities are opaque and carry
    // no order, so a pivot's members are enumerated in the configuration's
    // succession order and never sorted by identity; the constructor
    // derives qII as the complement of qI with the leader appended, so
    // the complement's members lead and the leader closes the set.
    assert_eq!(pivot.q_ii, vec![n(2), n(3), n(1)]);

    // The proposal routes its establishing Prepare to `qII − {L}` =
    // {n2, n3}; the departing standby holds the establishing entry at
    // weight zero and the serving member's acceptance completes qII
    // (weight 2 of threshold 2), the commit folds era 3 (n3 is gone)
    // and solicits `qI − {L}` = {n0}.
    let outcome = h.reconfigure(n(1), SystemOperation::Leave(n(3)), Some(pivot));
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the Leave publishes: {outcome:?}"
    );
    deliver(&mut h, n(2), Tag::Prepare);
    deliver(&mut h, n(3), Tag::Prepare);
    deliver(&mut h, n(1), Tag::PrepareOk);
    assert_eq!(
        current_era(&h, n(1)),
        Era::new(3),
        "the commit folded era 3"
    );
    assert_eq!(
        current_view(&h, n(1)),
        era2_view(1),
        "the view has not moved"
    );
    // The commit announcement reaches the era-2 members; the serving
    // acceptor folds era 3 from its own commit advance, the departing
    // standby's zero weight carrying nothing toward the quorum (R5).
    let c0 = deliver(&mut h, n(0), Tag::Commit);
    deliver(&mut h, n(2), Tag::Commit);
    assert!(
        matches!(c0.outcome, StepOutcome::Published { .. }),
        "the commit announcement publishes at n0: {:?}",
        c0.outcome
    );
    assert_eq!(
        current_era(&h, n(2)),
        Era::new(3),
        "n2 folds era 3 from the announcement: it accepted the establishing entry"
    );
    assert_eq!(
        current_era(&h, n(0)),
        Era::new(2),
        "n0 holds no slot 4: its fold waits for the offer route (§10)"
    );

    // The solicitation reaches exactly one recipient, the serving member
    // n0, and its planned evidence retains its view.
    deliver(&mut h, n(0), Tag::PlannedViewChange);

    // The answer completes the quorum (qI is the leader and n0): the
    // transition publishes as ONE step (the switch to v' and the
    // StartView to config(e+1)).
    deliver(&mut h, n(1), Tag::DoViewChange);
    assert_eq!(
        current_view(&h, n(1)),
        era3_view(4),
        "the planned quorum completed: the leader switched to v'"
    );
    assert_eq!(status_of(&h, n(1)), Status::Normal);
    assert!(
        h.peek_queued(n(0), Tag::StartView).is_some()
            && h.peek_queued(n(2), Tag::StartView).is_some(),
        "StartView(v') goes to every member of config(e+1)"
    );

    // The members install. n2 folded era 3 from its own commit advance,
    // so its offer installs directly. n0 holds no slot 4: its offer is
    // retained, the fetch it opened at the solicitation folds era 3
    // through the ordinary state transfer, and the tick re-runs the
    // retained ruling, the ordinary install (§10).
    deliver(&mut h, n(2), Tag::StartView);
    deliver(&mut h, n(0), Tag::StartView);
    assert_eq!(current_view(&h, n(2)), era3_view(4), "n2 installs v'");
    assert_eq!(current_view(&h, n(0)), era2_view(1), "n0 retains the offer");
    deliver(&mut h, n(1), Tag::GetState);
    deliver(&mut h, n(0), Tag::NewState);
    assert_eq!(
        current_era(&h, n(0)),
        Era::new(3),
        "the fetched commit folded era 3"
    );
    h.tick(n(0));
    assert_eq!(current_view(&h, n(0)), era3_view(4), "n0 installs v'");
    assert_eq!(status_of(&h, n(0)), Status::Normal);

    h.deliver_all();
    h.assert_safety();
    assert_eq!(
        current_era(&h, n(3)),
        Era::new(3),
        "the departing standby accepted the establishing entry and folded era 3 from its own commit advance; no StartView reaches it — config(e+1) does not carry it"
    );
}
