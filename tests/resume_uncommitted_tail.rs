//! The uncommitted tail resumes under the current view (VRR's behaviour,
//! `docs/architecture.md`, "The VRR default"): a primary re-proposes the
//! proposed-but-uncommitted entries of its log under its current view
//! through the ordinary proposal path. The primary's own proposal is lost
//! on the wire, the view walks, and the new primary's `StartView` installs;
//! the entries still commit, because the new primary re-proposes them at
//! its current ballot and the backups acknowledge under that ballot.

#[path = "common/mod.rs"]
mod common;
mod harness;

use common::{commit_one, current_view, n, op_id, snap, view};
use harness::Harness;
use uvr::ids::Slot;
use uvr::message::Body;
use uvr::progress::Status;
use uvr::wire::Tag;

/// The view the rotation gives back to the first node: three voters, so
/// three view changes return the primaryship to where the proposal was
/// made. The primary that re-proposes is therefore the node that proposed,
/// under a view it did not propose under.
fn walked_view() -> uvr::ids::Ballot {
    view(3)
}

#[test]
fn the_uncommitted_tail_resumes_under_the_current_view() {
    let mut h = Harness::with_knobs(
        3,
        uvr::replica::ViewChangeKnobs {
            primary_timeout: common::TIMEOUT,
            view_change_budget: usize::MAX,
        },
    );
    common::bootstrap(&mut h);
    commit_one(&mut h, n(0), 1, b"committed");
    let committed_before = Slot(snap(&h, n(0)).committed);
    let tail = Slot(committed_before.0 + 1);

    // The proposal every backup accepts but whose acknowledgements never
    // reach the primary: the tail is journaled everywhere and acknowledged
    // nowhere, so a view change selects it and installs it uncommitted.
    h.propose(n(0), op_id(2), b"acknowledgements lost on the wire");
    for backup in [n(1), n(2)] {
        assert!(
            h.deliver_to(backup).is_some(),
            "the backup accepts the tail"
        );
    }
    assert_eq!(h.drop_queued(n(0)), 2, "both acknowledgements are lost");
    for id in [n(0), n(1), n(2)] {
        assert_eq!(
            Slot(snap(&h, id).accepted),
            tail,
            "{id:?} journals the tail"
        );
    }
    assert_eq!(Slot(snap(&h, n(0)).committed), committed_before);
    h.assert_safety();

    // The view walks three times; every node installs each view, and the
    // last one seats the proposer as primary again.
    for _ in 0..3 {
        common::drive_view_change(&mut h, &[n(0), n(1), n(2)]);
    }
    assert_eq!(current_view(&h, n(0)), walked_view());
    assert_eq!(common::status_of(&h, n(0)), Status::Normal);
    // The walked view installed the tail and left it uncommitted.
    assert_eq!(Slot(snap(&h, n(0)).accepted), tail);
    assert_eq!(Slot(snap(&h, n(0)).committed), committed_before);
    assert!(
        h.journal_entry(n(0), tail).is_some(),
        "the tail is journaled"
    );
    h.assert_safety();

    // The resumed proposal: the same `Prepare` datagram, at the primary's
    // current ballot, for the uncommitted slot.
    h.tick(n(0));
    let resumed = h
        .queued_envelopes()
        .into_iter()
        .filter(|(from, _, message)| {
            *from == n(0) && message.header.tag == Tag::Prepare && message.header.slot == tail
        })
        .map(|(_, to, message)| (to, message.header.view))
        .collect::<Vec<_>>();
    let walked = walked_view();
    assert!(
        resumed.len() == 2 && resumed.iter().all(|(_, ballot)| *ballot == walked),
        "the primary re-proposes the uncommitted slot at its current ballot {walked:?} to both backups, got {resumed:?}\n{}",
        h.trace_dump()
    );
    let prepared = h
        .queued_envelopes()
        .into_iter()
        .find(|(_, _, message)| message.header.tag == Tag::Prepare && message.header.slot == tail)
        .map(|(_, _, message)| message)
        .expect("the resumed proposal is queued");
    assert!(
        matches!(prepared.body, Body::Prepare { .. }),
        "the resumed proposal is the ordinary Prepare: {prepared:?}"
    );

    // One tick, one proposal: the same tick proposes the slot once.
    let before = h.queued_len();
    h.tick(n(0));
    assert_eq!(
        h.queued_len(),
        before,
        "an entry already proposed under the current view is not proposed again:\n{}",
        h.trace_dump()
    );

    // The tail commits: the backups acknowledge under the current ballot
    // and the frontier reaches slot 3 everywhere.
    h.deliver_all();
    h.execute_apply_effects(n(0));
    h.deliver_all();
    for id in [n(0), n(1), n(2)] {
        assert_eq!(
            Slot(snap(&h, id).committed),
            tail,
            "{id:?} commits the resumed slot\n{}",
            h.trace_dump()
        );
    }
    h.assert_safety();
    // The service continues at the walked view: a fresh operation commits.
    commit_one(&mut h, n(0), 3, b"after the walk");
    assert_eq!(Slot(snap(&h, n(1)).committed), Slot(tail.0 + 1));
}

/// The era discipline for a re-proposal (`docs/architecture.md`, "The VRR
/// default"): an entry journaled under an earlier era is accepted when it
/// arrives in a `Prepare` bearing the current view's certified ballot; a
/// `Prepare` bearing a stale ballot is refused whatever era its entry
/// carries; and where the receiver already holds the slot, the content must
/// match.
#[test]
fn an_earlier_era_entry_is_accepted_under_a_current_ballot_reproposal() {
    use uvr::configuration::SystemOperation;
    use uvr::ids::Ballot;
    use uvr::ids::Era;
    use uvr::ids::View;
    use uvr::journal::{LogEntry, Payload};
    use uvr::message::Message;
    use uvr::wire::Header;

    let mut h = Harness::with_knobs(
        3,
        uvr::replica::ViewChangeKnobs {
            primary_timeout: common::TIMEOUT,
            view_change_budget: usize::MAX,
        },
    );
    common::bootstrap(&mut h);
    // An establishing operation founds era 2; the view then crosses into it,
    // so every node serves under a view whose era is one above era 1.
    h.reconfigure(n(0), SystemOperation::Decrement(n(2)), None);
    h.quiesce();
    h.execute_apply_effects(n(0));
    h.quiesce();
    let established = h.overlap_table(n(0)).expect("n(0) is live").current().era;
    assert_eq!(established, Era::new(2), "the decrement founds era 2");
    let mut current = current_view(&h, n(0));
    if current.era() != established {
        current = Ballot::from_parts(established, View::new(current.view().get() + 3));
        h.force_view(n(0), current);
        h.quiesce();
    }
    for id in [n(0), n(1), n(2)] {
        assert_eq!(
            current_view(&h, id),
            current,
            "{id:?} serves under the walked view"
        );
    }
    let accepted = Slot(snap(&h, n(1)).accepted);
    let tail = Slot(accepted.0 + 1);
    let earlier = LogEntry {
        slot: tail,
        era: Era::new(1),
        payload: Payload::Operation {
            id: op_id(7),
            payload: b"journaled under era one".to_vec().into(),
        },
    };
    let prepare = |view: Ballot, entry: LogEntry| Message {
        header: Header {
            tag: Tag::Prepare,
            view,
            slot: entry.slot,
        },
        body: Body::Prepare {
            entry,
            committed: accepted,
        },
    };

    // A stale ballot is refused: the entry's era does not buy admission.
    let stale = Ballot::from_parts(current.era(), View::new(current.view().get() - 1));
    h.inject(n(0), n(1), prepare(stale, earlier.clone()));
    h.quiesce();
    assert_eq!(
        Slot(snap(&h, n(1)).accepted),
        accepted,
        "a Prepare bearing a stale ballot is refused"
    );

    // The current ballot admits the earlier-era entry.
    h.inject(n(0), n(1), prepare(current, earlier.clone()));
    h.quiesce();
    assert_eq!(
        Slot(snap(&h, n(1)).accepted),
        tail,
        "the earlier-era entry is accepted under the current ballot"
    );
    let resumed = h
        .journal_entries(n(1))
        .into_iter()
        .find(|entry| entry.slot == tail)
        .expect("the entry is journaled");
    assert_eq!(
        resumed, earlier,
        "the entry is journaled as it was proposed, not re-stamped"
    );
    h.assert_safety();

    // Where the slot is held, the content must match: the same entry is
    // re-acknowledged, a different one at the same slot is refused.
    let acknowledged = common::released(&h.inject(n(0), n(1), prepare(current, earlier.clone())))
        .into_iter()
        .any(|(_, message)| message.header.tag == Tag::PrepareOk);
    assert!(acknowledged, "the held entry is re-acknowledged");
    let conflicting = LogEntry {
        payload: Payload::Operation {
            id: op_id(8),
            payload: b"another operation".to_vec().into(),
        },
        ..earlier.clone()
    };
    let refused = common::released(&h.inject(n(0), n(1), prepare(current, conflicting)))
        .into_iter()
        .any(|(_, message)| message.header.tag == Tag::PrepareOk);
    assert!(!refused, "a different entry at a held slot is refused");
    assert_eq!(
        h.journal_entry(n(1), tail),
        Some(earlier),
        "the held entry stands"
    );
    h.assert_safety();
}
