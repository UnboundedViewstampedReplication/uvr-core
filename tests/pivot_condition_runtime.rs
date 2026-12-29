//! The pivot condition and the planned-evidence collection, through the
//! public runtime path (§8.7.6–§8.7.7). Three reproductions:
//!
//! 1. the proposal gate names the failing pivot leg before the log ever
//!    grows — `ReconfigurePivot` with its one named error, nothing
//!    proposed, the accepted frontier unchanged;
//! 2. the geometry the non-stop transition is built on survives the whole
//!    proposing round trip: `qI`, the prospective phase-one quorum, is
//!    measured in the crossing ballot's era (the successor era's
//!    configuration), so a `qI` that is legal under config(e+1) but NOT
//!    under config(e) both plans and solicits from its own members;
//! 3. at the armed leader, a stale target, a vote set the pivot never
//!    named and a forged era proof are each refused by name, move
//!    nothing, and leave the machine intact for the honest answer, whose
//!    arrival completes the casting vote, the switch and the installs.
//!
//! Every case is driven through the script harness over whole cluster
//! delivery; no replica field is reached into and no guard is duplicated.

#[path = "common/mod.rs"]
mod common;

#[path = "harness/mod.rs"]
mod harness;

use common::{
    TIMEOUT, bootstrap, current_view, era2_view, n, snap, status_of, three_node_cluster, view,
};

use harness::{Harness, StepOutcome};
use uvr::configuration::SystemOperation;
use uvr::effects::Effect;
use uvr::ids::{Ballot, Era, NodeId, Slot};
use uvr::journal::LogEntry;
use uvr::message::{Body, EraProof, EvidenceKind, Message};
use uvr::observe::Diagnostic;
use uvr::progress::Status;
use uvr::replica::{Pivot, PivotError, PlanRefusal};
use uvr::wire::{Header, Tag};

/// The proposal's vote sets (§8.7.6), the crossed premise: `qII = {n0,
/// n2}` is the phase-two commit quorum under config(e) (weight 2 of the
/// era-1 threshold 2), `qI = {n0, n1}` is the prospective phase-one
/// quorum under config(e+1) (weight 3 of the era-2 threshold 3), and the
/// two sets intersect in exactly the leader.
fn commit_set() -> Pivot {
    Pivot {
        q_i: vec![n(0), n(1)],
        q_ii: vec![n(0), n(2)],
    }
}

/// The transition view the era-2 order names (§8.7.7 step 5): the least
/// view past (1, 0) selecting position 0 under the era-2 order, view 3.
fn transition_view() -> Ballot {
    era2_view(3)
}

/// Drives the establishing operation to its commit at the leader: the
/// establishing proposal routed to `qII − {L}`, its acceptance, and the
/// commit cascade that folds the era and solicits from `qI − {L}`.
fn establish(h: &mut Harness) {
    assert!(
        matches!(
            h.reconfigure(n(0), SystemOperation::Increment(n(1)), Some(commit_set())),
            StepOutcome::Published { .. }
        ),
        "the establishing proposal publishes"
    );
    deliver(h, n(2), Tag::Prepare);
    deliver(h, n(0), Tag::PrepareOk);
}

/// Delivers the first queued datagram of `tag` to `id`, asserting one is
/// queued.
fn deliver(h: &mut Harness, id: NodeId, tag: Tag) {
    assert!(
        h.deliver_tag(id, tag).is_some(),
        "a {tag:?} is queued for n{}",
        id.0
    );
}

/// The protocol state of a snapshot: everything the drop contract speaks
/// about, without the publication revision a no-op delivery may bump.
fn protocol_state(id: &Harness, of: NodeId) -> (u32, u32, u32, u32, u32, bool, u64, u64, u64, u64) {
    let s = snap(id, of);
    (
        s.era,
        s.view,
        s.retained_era,
        s.retained_view,
        s.status,
        s.faulted,
        s.accepted,
        s.committed,
        s.applied,
        s.checkpoint,
    )
}

/// A planned [`uvr::message::EvidenceKind::Planned`] answer from `from`,
/// shaped honestly to its own journal: the reported frontiers are the
/// reporter's own, the suffix is its contiguous ascending run, and the
/// era proof is forged separately so the one guard under test is the one
/// that fires.
fn planned_evidence(
    h: &Harness,
    from: NodeId,
    accepted: Slot,
    target: Ballot,
    proof: EraProof,
) -> Message {
    let committed = accepted;
    let mut suffix: Vec<LogEntry> = Vec::new();
    let mut cursor = Slot(1);
    while cursor <= accepted {
        suffix.push(
            h.journal_entry(from, cursor)
                .unwrap_or_else(|| panic!("n{} holds slot {:?}", from.0, cursor)),
        );
        cursor = cursor
            .next()
            .expect("the reported frontier is representable");
    }
    Message {
        header: Header {
            tag: Tag::DoViewChange,
            view: target,
            slot: accepted,
        },
        body: Body::DoViewChange {
            retained: view(0),
            accepted,
            committed,
            suffix,
            evidence: EvidenceKind::Planned,
            era_proof: proof,
        },
    }
}

/// The era proof of the committed genesis era (§8.7.8): the establishing
/// operation the overlap table holds for era 1, committed at slot 2.
fn genesis_era_proof() -> EraProof {
    EraProof {
        op: SystemOperation::Init {
            order: vec![
                common::member(0, 1),
                common::member(1, 1),
                common::member(2, 1),
            ],
        },
        committed_at: Slot(2),
    }
}

/// A forgery: the same claimed slot, an operation the era record does not
/// hold, so [`uvr::observe::Diagnostic::MalformedViewChange`] is the only
/// guard the message can meet.
fn forged_era_proof() -> EraProof {
    EraProof {
        op: SystemOperation::Init {
            order: vec![common::member(0, 1), common::member(1, 1)],
        },
        committed_at: Slot(2),
    }
}

/// The delivery published but released no send: the collection's drop
/// outcomes are publish-with-zero-effects, the drop named at the
/// diagnostic observer.
fn a_silent_drop(outcome: &StepOutcome) {
    match outcome {
        StepOutcome::Published { effects, .. } => {
            assert!(
                effects
                    .iter()
                    .all(|effect| !matches!(effect, Effect::Send { .. })),
                "the drop releases nothing: {effects:?}"
            );
        }
        other => panic!("the drop publishes its no-op transition: {other:?}"),
    }
}

#[test]
fn pivot_legs_refuse_by_name_before_the_log() {
    let mut h = three_node_cluster(TIMEOUT);
    bootstrap(&mut h);

    // The legs in gate order (§8.7.6), each the only failing leg of its
    // pivot, against the era-1 threshold 2 and the era-2 threshold 3:
    //
    // - `qI = {n0}` carries weight 1: not a view-change quorum under
    //   config(e+1), the crossing ballot's era whose phase-one family
    //   the prospective set belongs to;
    // - `qII = {n0}` carries weight 1: not a commit quorum under
    //   config(e), the old era whose phase two commits the establishing
    //   operation;
    // - `qI = {n0, n2}` carries weight 2 under config(e) but 2 < 3
    //   under config(e+1): the superseded split's shape, refused now by
    //   the phase-one leg.
    let legs: Vec<(Pivot, PivotError, &str)> = vec![
        (
            Pivot {
                q_i: vec![n(0)],
                q_ii: vec![n(0), n(1)],
            },
            PivotError::QiNotLegal,
            "qI is not a view-change quorum under config(e+1)",
        ),
        (
            Pivot {
                q_i: vec![n(0), n(1)],
                q_ii: vec![n(0)],
            },
            PivotError::QiiNotLegalCurrent,
            "qII is not a commit quorum under config(e)",
        ),
        (
            Pivot {
                q_i: vec![n(0), n(2)],
                q_ii: vec![n(0), n(1)],
            },
            PivotError::QiNotLegal,
            "qI is not a view-change quorum under config(e+1)",
        ),
    ];
    for (pivot, leg, because) in legs {
        let accepted = snap(&h, n(0)).accepted;
        let outcome = h.reconfigure(n(0), SystemOperation::Increment(n(1)), Some(pivot));
        assert_eq!(
            outcome,
            StepOutcome::PlanRefused(PlanRefusal::ReconfigurePivot(leg)),
            "the failing leg is named: {because}"
        );
        assert!(
            h.peek_queued(n(1), Tag::Prepare).is_none()
                && h.peek_queued(n(2), Tag::Prepare).is_none(),
            "nothing was proposed: {because}"
        );
        assert_eq!(
            snap(&h, n(0)).accepted,
            accepted,
            "the operation never entered the log: {because}"
        );
    }
    h.assert_safety();
}

#[test]
fn the_prospective_phase_one_quorum_is_measured_in_the_crossing_ballot_s_era() {
    let mut h = three_node_cluster(TIMEOUT);
    bootstrap(&mut h);

    // The pivot's `qI = {n0, n1}` is a view-change quorum under
    // config(e+1) (weight 3, threshold 3), the crossing ballot's era the
    // gate measures. Under the superseded premise the gate measured
    // config(e) alone, and the superseded split `qI = {n0, n2}` (weight 2
    // of 2 under config(e), 2 < 3 under config(e+1)) planned while the
    // kernel rightly refused its boundary. The crossed pivot plans.
    let outcome = h.reconfigure(n(0), SystemOperation::Increment(n(1)), Some(commit_set()));
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the proposing gate measures qI in the crossing ballot's era: {outcome:?}"
    );
    assert!(
        h.peek_queued(n(2), Tag::Prepare).is_some(),
        "the establishing entry goes to qII − {{L}}"
    );
    assert!(
        h.peek_queued(n(1), Tag::Prepare).is_none(),
        "and to nobody outside it"
    );

    // The commit routes the solicitation from the very `qI` the pivot
    // named: `qI − {L}` is exactly n1, the era folds, and the leader's
    // own promise stays in (1, 0) — the casting vote advances the
    // promise, not the commit of the establishing operation.
    deliver(&mut h, n(2), Tag::Prepare);
    deliver(&mut h, n(0), Tag::PrepareOk);
    assert_eq!(current_view(&h, n(0)), view(0), "the promise is withheld");
    assert_eq!(status_of(&h, n(0)), Status::Normal);
    let record = h
        .overlap_table(n(0))
        .expect("the leader is live")
        .record(Era::new(2))
        .expect("the fold recorded era 2")
        .clone();
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.pivot,
        Some(commit_set()),
        "the pivot is threaded onto the era record at the fold"
    );
    let solicitation = h
        .peek_queued(n(1), Tag::PlannedViewChange)
        .expect("the solicitation is routed under the crossing ballot's era's qI");
    assert_eq!(solicitation.header.view, transition_view());
    assert!(
        h.peek_queued(n(2), Tag::PlannedViewChange).is_none(),
        "qII − {{L}} never sees the solicitation"
    );
    h.assert_safety();
}

#[test]
fn stale_and_invalid_planned_evidence_move_nothing_and_the_machine_survives() {
    let mut h = three_node_cluster(TIMEOUT);
    bootstrap(&mut h);
    establish(&mut h);
    let before = protocol_state(&h, n(0));

    // A plausible but stale target: an era-(e+1) ballot that is not the
    // pivot's `v'`. The collection answers only the transition view the
    // proposal named.
    let stale = planned_evidence(&h, n(1), Slot(2), era2_view(4), genesis_era_proof());
    let outcome = h.inject(n(1), n(0), stale);
    a_silent_drop(&outcome);
    assert_eq!(
        h.diagnostic(n(0)),
        Some(Diagnostic::StaleEvidence {
            got: era2_view(4),
            current: view(0),
        }),
        "the stale target is named"
    );

    // A well-shaped answer from a member the pivot never put in `qI`:
    // the phase-two acceptor is not a phase-one voter here, and
    // the collection refuses it by name, before any shape question.
    let intruder = planned_evidence(&h, n(2), Slot(3), transition_view(), genesis_era_proof());
    let outcome = h.inject(n(2), n(0), intruder);
    a_silent_drop(&outcome);
    assert_eq!(
        h.diagnostic(n(0)),
        Some(Diagnostic::EvidenceNotCollected {
            sender: n(2),
            view: transition_view(),
        }),
        "a sender outside the pivot's vote set is not collected"
    );

    // A `qI` member's answer carrying an era proof the leader's records
    // do not hold: invalid evidence, refused by name.
    let invalid = planned_evidence(&h, n(1), Slot(2), transition_view(), forged_era_proof());
    let outcome = h.inject(n(1), n(0), invalid);
    a_silent_drop(&outcome);
    assert_eq!(
        h.diagnostic(n(0)),
        Some(Diagnostic::MalformedViewChange),
        "an era proof the records contradict is invalid evidence"
    );

    // Nothing moved, and the machine survives: the honest `qI` answer,
    // delivered after every forgery, completes the quorum — the casting
    // vote, the switch to `v'` and the announcement as ONE transition.
    assert_eq!(
        protocol_state(&h, n(0)),
        before,
        "the refusals moved nothing"
    );
    deliver(&mut h, n(1), Tag::PlannedViewChange);
    deliver(&mut h, n(0), Tag::DoViewChange);
    assert_eq!(
        current_view(&h, n(0)),
        transition_view(),
        "the honest answer completes the cast"
    );
    assert_eq!(status_of(&h, n(0)), Status::Normal);
    let snapshot = snap(&h, n(0));
    assert_eq!(snapshot.retained_era, 2);
    assert_eq!(
        snapshot.retained_view, 3,
        "retained joined current in one step"
    );
    let announced = h
        .peek_queued(n(1), Tag::StartView)
        .expect("config(e+1) members are announced");
    assert!(
        announced.header.view == transition_view() && h.peek_queued(n(2), Tag::StartView).is_some(),
        "the announcement went to every member of config(e+1)"
    );
    // The member that accepted the establishing entry has its commit
    // announcement still queued (§13.3): its own commit advance folds the
    // successor era, and only then can its offer install. The responder
    // never saw the establishing entry, its answer's fetch is still
    // open: serving is read-only retransmission, the era folds at the
    // responder through the ordinary state transfer (§13.1, the
    // contiguous-prefix rule), and only then do the offers install.
    deliver(&mut h, n(2), Tag::Commit);
    deliver(&mut h, n(0), Tag::GetState);
    deliver(&mut h, n(1), Tag::NewState);
    assert_eq!(
        uvr::ids::Era::new(2),
        h.overlap_table(n(2)).expect("n2 is live").current().era,
        "n2's own commit advance folded the successor era"
    );
    assert_eq!(
        uvr::ids::Era::new(2),
        h.overlap_table(n(1)).expect("n1 is live").current().era,
        "the fetched history folded the successor era at n1"
    );
    deliver(&mut h, n(1), Tag::StartView);
    deliver(&mut h, n(2), Tag::StartView);
    for id in [n(1), n(2)] {
        assert_eq!(
            current_view(&h, id),
            transition_view(),
            "n{} installed the transition",
            id.0
        );
    }
    h.deliver_all();
    h.assert_safety();
    assert_eq!(
        h.journal_entries(n(1)),
        h.journal_entries(n(0)),
        "the qI member's history is the leader's"
    );
}
