//! Exhaustive lattice over the guard comparisons: backing down (#205) and
//! the ingress ratchet (#206), the shield check `docs/testing.md` names as
//! the licence for the pivot property generator's prunes.
//!
//! The style is the exhaustive shield check: a plain `#[test]` with nested
//! for-loops over a closed domain — no proptest, no generation, no pruning —
//! where every case snapshots the public progress state BEFORE, publishes
//! one `uvr::replica::Input::Peer` through the public interface, snapshots
//! AFTER, and asserts the rule on the state pair: the after-state differs
//! from the before-state only for a legal transition, and a dropped
//! message leaves the protocol state exactly where it was (the publication
//! `revision` advances by one either way, §12's serialised interval, so the
//! pair comparison is over the progress record, not the counter).
//!
//! The lattice, every combination of:
//!
//! - the role/status axis: a `Normal` primary of the running view, a
//!   `Normal` backup, and a `ViewChange` participant with an unquorate
//!   fence attempt in progress — each armed through the public interface
//!   (a bare `Replica::provision` driven by ticks, proposals and peer
//!   inputs, never the scripted harness cluster);
//! - the tag axis: `Tag::Prepare`, `Tag::StartViewChange`,
//!   `Tag::DoViewChange` (ordinary evidence), `Tag::Commit` — the minimal
//!   legal body shape per tag, exactly as the per-tag matrices build them;
//! - the ballot axis: less, equal, greater than the running view/promise,
//!   materialised as anchors ±1 around `Ballot::from_parts(Era::new(1), View::new(1))`;
//! - the slot axis: below, at, above the committed frontier, anchored at
//!   `Slot(10)`;
//! - the sender axis: a peer member, the node itself, an identity outside
//!   the membership.
//!
//! 3 × 4 × 3 × 3 × 3 = 324 cases. What each arm asserts, named by the
//! guards the handlers actually run:
//!
//! 1. the ratchet invariants on every pair: the current view never
//!    regresses, the committed frontier never retreats, the accepted
//!    frontier never retreats, and a peer input never faults a live node;
//! 2. the junk arms (#206, the ingress ratchet): an outsider sender, a
//!    lower ballot, an illegal self-sender, an at-or-below-committed
//!    offer — each is dropped with its named diagnostic and the protocol
//!    state is unchanged;
//! 3. the ratchet arm: a HIGHER ballot from the sender the message's view
//!    legitimises fences the running view forward to exactly that ballot —
//!    `StartViewChange` by its fence vote, `Prepare`/`Commit` by the
//!    ingress ruling is slot-drop-first: a content message at or below the
//!    committed frontier is dropped whole before its ballot is read, so
//!    the slot relation stops the fence there and the promise never
//!    ratchets on committed-slot gossip; above the committed frontier the
//!    fence proceeds exactly as the §10 signal always did;
//! 4. the backing-down arm (#205): when the fixture is the primary of the
//!    running view, the higher-ballot fence leaves the node neither
//!    `Normal` nor the configuration's primary of its current view (the
//!    status word plus the public configuration lookup decide it), and
//!    the cleared leadership is asserted by observable refusal: the
//!    duplicate of the demoting input and a stale old-view message are
//!    both delivered again and both leave the state unchanged.
//!
//! The `PlannedOverlap` machine itself is volatile leader state with no
//! published field, but it IS armable through the public interface (the
//! `Input::Reconfigure` proposal of §8.7.6), so the second test below
//! asserts its clearance observably: the solicited planned evidence is
//! consumed by the live machine (the §8.7.7 step-5 switch), and the same
//! answer delivered after a backing-down is refused with
//! `Diagnostic::StaleEvidence` and no state change — the fence joined by
//! any member garbage-collects the machine in one transition. No new
//! public or test-only production API is used or needed anywhere here.

#[path = "common/mod.rs"]
mod common;

use common::{REL_ALL, Rel, TIMEOUT, member, n, rel, system, view};

use uvr::configuration::SystemOperation;
use uvr::conformance::harness::mint_id;
use uvr::effects::{Effect, Stability};
use uvr::ids::{Ballot, Era, NodeId, Operation, OperationId, Slot, Tick, View};
use uvr::journal::{Journal, LogEntry, Payload, SegmentedBlackboard};
use uvr::message::{Body, EraProof, EvidenceKind, Message};
use uvr::observe::Diagnostic;
use uvr::progress::{ProgressSnapshot, Status};
use uvr::replica::{Input, Pivot, PublishOutcome, Replica, TimedInput, ViewChangeKnobs};
use uvr::wire::{Header, Tag};

/// The committed-frontier anchor of the lattice: every fixture holds
/// `accepted == committed == Slot(10)` at the arming state.
const COMMITTED: u64 = 10;

/// The operation payload every fabricated entry carries.
const PAYLOAD: &[u8] = b"lattice";

/// The suspicion knobs of every fixture: a voting member fences after
/// more than [`TIMEOUT`] ticks of primary silence (S4).
#[rustfmt::skip]
const KNOBS: ViewChangeKnobs = ViewChangeKnobs { primary_timeout: TIMEOUT, view_change_budget: usize::MAX };

/// The host tick of a lattice case's delivery, past every fixture's
/// arming ticks: a peer input never drives the suspicion machinery.
const CASE_TICK: u64 = 1_000;

type TestReplica = Replica<SegmentedBlackboard>;

/// The role/status axis: the three arming states the lattice runs.
#[rustfmt::skip]
#[derive(Clone, Copy)]
enum Role { Primary, Backup, Participant }

#[rustfmt::skip]
const ROLE_ALL: [Role; 3] = [Role::Primary, Role::Backup, Role::Participant];

/// The tag axis: the four wire tags of the guard-comparison ontology.
#[rustfmt::skip]
const TAG_ALL: [Tag; 4] = [Tag::Prepare, Tag::StartViewChange, Tag::DoViewChange, Tag::Commit];

/// The sender axis: a peer member (`n(2)`, the primary of the greater
/// ballot's view), the fixture's own identity, a minted outsider.
#[rustfmt::skip]
#[derive(Clone, Copy)]
enum Sender { Peer, Own, Foreign }

#[rustfmt::skip]
const SENDER_ALL: [Sender; 3] = [Sender::Peer, Sender::Own, Sender::Foreign];

/// What the guards do with the case, named by an exhaustive match: the
/// ViewMismatch, StatusGate, StaleViewChange, StaleEvidence,
/// EvidenceNotCollected, StaleSlot), the legal no-progress transition,
/// the accept, and the fence.
#[rustfmt::skip]
enum Route {
    UnknownSender, ViewMismatch, StatusGate,
    StaleViewChange, StaleEvidence, EvidenceNotCollected, StaleSlot,
    Idle, Accept, Fence,
}

// ---------------------------------------------------------------------------
// The driving vocabulary: a bare replica, plan + publish, one step at a time.
// ---------------------------------------------------------------------------

/// The test member at index `i`: the shared convention `common` and the
/// conformance harness both speak, so the era-1 order is `[n(0), n(1), n(2)]`
/// and `primary(View(v))` is `n(v % 3)`.
#[rustfmt::skip]
fn order3() -> Vec<uvr::configuration::Member> {
    vec![member(0, 1), member(1, 1), member(2, 1)]
}

/// A bare replica provisioned as member `index`, fenced `Joining` at the
/// genesis view, exactly as the crate README shows.
#[rustfmt::skip]
fn provisioned(index: u32) -> TestReplica {
    Replica::provision(
        n(index), system(index), order3(),
        SegmentedBlackboard::new(), Stability::Volatile, KNOBS,
    ).expect("the era-1 order of three weight-1 members provisions")
}

/// One serialized transition: plan against the published journal view,
/// publish at once (a volatile replica never parks), return the effects.
#[rustfmt::skip]
fn step(r: &mut TestReplica, at: u64, event: Input) -> Vec<Effect> {
    let journal = r.journal().view();
    let planned = r.transition(&TimedInput { at: Tick(at), event }, &journal)
        .expect("the plan computes against the published state");
    match r.publish(planned).expect("a volatile replica publishes at once") {
        PublishOutcome::Published { effects, .. } => effects,
        PublishOutcome::Parked { .. } => panic!("a volatile replica never parks"),
    }
}

#[rustfmt::skip]
fn peer_step(r: &mut TestReplica, at: u64, from: NodeId, message: Message) -> Vec<Effect> {
    step(r, at, Input::Peer { from, message })
}

/// The protocol state of a snapshot, everything except the publication
/// `revision`: the pair the lattice compares.
#[rustfmt::skip]
fn state(s: &ProgressSnapshot) -> (u32, u32, u32, u32, u32, bool, u64, u64, u64, u64) {
    (s.era, s.view, s.retained_era, s.retained_view, s.status, s.faulted,
     s.accepted, s.committed, s.applied, s.checkpoint)
}

/// The configuration's primary of `ballot`: the public lookup that, with
/// the status word, decides whether a node is leading its current view.
#[rustfmt::skip]
fn primary_of(r: &TestReplica, ballot: Ballot) -> Option<NodeId> {
    r.progress().config().record(ballot.era())
        .and_then(|record| record.config.primary(ballot.view()))
}

// ---------------------------------------------------------------------------
// The wire shapes: the minimal legal body per tag, as the per-tag
// exhaustive matrices build them.
// ---------------------------------------------------------------------------

/// An operation identity: unique per slot, never zero, never recycled.
#[rustfmt::skip]
fn op_id(slot: u64) -> OperationId {
    OperationId { msb: 0, lsb: slot }
}

#[rustfmt::skip]
fn op_entry(slot: u64) -> LogEntry {
    LogEntry {
        slot: Slot(slot),
        era: Era::new(1),
        payload: Payload::Operation { id: op_id(slot), payload: PAYLOAD.into() },
    }
}

/// The era-1 proof every era-1 message carries: the real `Init`
/// operation committed at the genesis slot (§8.7.8).
#[rustfmt::skip]
fn init_proof() -> EraProof {
    EraProof { op: SystemOperation::Init { order: order3() }, committed_at: Slot(2) }
}

/// The legitimate era-1 primary's own stream message for `slot`: the
/// entry at the frontier's successor, carrying the sender's committed
/// frontier as it stood when the slot was proposed (§13.3 — a primary
/// never announces as committed the very entry it is still proposing).
#[rustfmt::skip]
fn primary_stream(slot: u64) -> Message {
    Message {
        header: Header { tag: Tag::Prepare, view: view(0), slot: Slot(slot) },
        body: Body::Prepare { entry: op_entry(slot), committed: Slot(2) },
    }
}

/// The primary's commit announcement (§13.3): the frontier the quorum
/// has committed, carried to every follower.
#[rustfmt::skip]
fn commit_announcement(ballot: Ballot, frontier: Slot) -> Message {
    Message {
        header: Header { tag: Tag::Commit, view: ballot, slot: frontier },
        body: Body::Commit { committed: frontier },
    }
}

#[rustfmt::skip]
fn prepare_ok(ballot: Ballot, slot: Slot) -> Message {
    Message { header: Header { tag: Tag::PrepareOk, view: ballot, slot }, body: Body::PrepareOk {} }
}

#[rustfmt::skip]
fn fence_vote(target: Ballot) -> Message {
    Message {
        header: Header { tag: Tag::StartViewChange, view: target, slot: Slot::NONE },
        body: Body::StartViewChange {},
    }
}

/// The genesis-short ordinary evidence the peer reports to complete the
/// evidence quorum: the shape rules of §13.1 over the real genesis run.
#[rustfmt::skip]
fn genesis_evidence(target: Ballot) -> Message {
    Message {
        header: Header { tag: Tag::DoViewChange, view: target, slot: Slot(2) },
        body: Body::DoViewChange {
            retained: view(0),
            accepted: Slot(2),
            committed: Slot(2),
            suffix: vec![
                LogEntry { slot: Slot(1), era: Era::INITIAL, payload: Payload::System(SystemOperation::Void) },
                LogEntry { slot: Slot(2), era: Era::new(1), payload: Payload::System(SystemOperation::Init { order: order3() }) },
            ],
            evidence: EvidenceKind::Ordinary,
            era_proof: init_proof(),
        },
    }
}

/// The new primary's installation offer: the selection exactly matches
/// the receiver's own history, so the empty suffix adopts it whole.
#[rustfmt::skip]
fn start_view_install(target: Ballot, frontier: Slot) -> Message {
    Message {
        header: Header { tag: Tag::StartView, view: target, slot: frontier },
        body: Body::StartView { suffix: Vec::new(), accepted: frontier, committed: frontier, era_proof: init_proof() },
    }
}

/// The lattice's message for one case: the minimal legal body the tag
/// admits, at `ballot`, its natural slot field set to `slot`.
#[rustfmt::skip]
fn lattice_message(tag: Tag, ballot: Ballot, slot: Slot) -> Message {
    match tag {
        Tag::Prepare => Message {
            header: Header { tag, view: ballot, slot },
            body: Body::Prepare { entry: op_entry(slot.0), committed: Slot(COMMITTED) },
        },
        Tag::StartViewChange => Message {
            header: Header { tag, view: ballot, slot: Slot::NONE },
            body: Body::StartViewChange {},
        },
        Tag::DoViewChange => Message {
            header: Header { tag, view: ballot, slot },
            body: Body::DoViewChange {
                retained: view(0),
                accepted: slot,
                committed: Slot(slot.0.min(COMMITTED)),
                suffix: vec![op_entry(slot.0)],
                evidence: EvidenceKind::Ordinary,
                era_proof: init_proof(),
            },
        },
        Tag::Commit => Message {
            header: Header { tag, view: ballot, slot },
            body: Body::Commit { committed: slot },
        },
        _ => unreachable!("the lattice enumerates the four guard-bearing tags"),
    }
}

// ---------------------------------------------------------------------------
// The fixtures: the leanest public-interface drive to each arming state.
// ---------------------------------------------------------------------------

/// A `Normal` node at view `(1, 0)` holding `accepted == committed ==
/// Slot(10)`: the legitimate era-1 primary's own stream adopted the view
/// (the bootstrap rule) and appended the entries (§4), and its §13.3
/// commit announcement walked the committed frontier over them.
#[rustfmt::skip]
fn adopted_at_view_zero(index: u32) -> TestReplica {
    let mut r = provisioned(index);
    for slot in 3..=COMMITTED {
        peer_step(&mut r, slot, n(0), primary_stream(slot));
    }
    peer_step(&mut r, COMMITTED + 1, n(0), commit_announcement(view(0), Slot(COMMITTED)));
    let p = r.progress();
    assert_eq!(p.status(), Status::Normal, "the bootstrap rule adopted the view");
    assert_eq!(p.current(), view(0));
    assert_eq!(p.accepted(), Slot(COMMITTED));
    assert_eq!(p.committed(), Slot(COMMITTED));
    r
}

/// The ViewChange participant: the adopted node after the silent-primary
/// suspicion fenced it into `(1, 1)`, the attempt in progress carrying
/// only its own fence vote.
#[rustfmt::skip]
fn participant() -> TestReplica {
    let mut r = adopted_at_view_zero(1);
    step(&mut r, COMMITTED + TIMEOUT + 2, Input::Tick);
    let p = r.progress();
    assert_eq!(p.status(), Status::ViewChange, "the suspicion fenced the silent primary's view");
    assert_eq!(p.current(), view(1));
    assert_eq!(p.committed(), Slot(COMMITTED));
    r
}

/// The `Normal` primary of `(1, 1)`: the participant's attempt closed its
/// fence quorum on the peer's vote and its evidence quorum on the peer's
/// genesis-short report, and the ranking rule (§1.3) selected this node's
/// own longer history, so the win installed it as the new view's primary.
#[rustfmt::skip]
fn primary() -> TestReplica {
    let mut r = participant();
    peer_step(&mut r, COMMITTED + TIMEOUT + 3, n(2), fence_vote(view(1)));
    peer_step(&mut r, COMMITTED + TIMEOUT + 4, n(2), genesis_evidence(view(1)));
    let p = r.progress();
    assert_eq!(p.status(), Status::Normal, "the evidence quorum installed the selection");
    assert_eq!(p.current(), view(1));
    assert_eq!(p.committed(), Slot(COMMITTED));
    assert_eq!(primary_of(&r, view(1)), Some(n(1)), "the fixture leads the view it runs");
    r
}

/// The `Normal` backup of `(1, 1)`: the demoted genesis primary, its
/// history proposed and committed under `(1, 0)` (one `PrepareOk`
/// carries the leader's implicit vote over the whole outstanding tail),
/// fenced by the same suspicion, installed by the new primary's
/// `StartView`.
#[rustfmt::skip]
fn backup() -> TestReplica {
    let mut r = provisioned(0);
    step(&mut r, 1, Input::Tick);
    assert_eq!(r.progress().status(), Status::Normal, "the genesis primary promotes itself");
    for slot in 3..=COMMITTED {
        step(&mut r, slot, Input::Propose {
            operation: Operation { id: op_id(slot), payload: PAYLOAD.into() },
        });
    }
    peer_step(&mut r, COMMITTED + 1, n(1), prepare_ok(view(0), Slot(COMMITTED)));
    assert_eq!(r.progress().committed(), Slot(COMMITTED), "the tail committed whole");
    step(&mut r, COMMITTED + TIMEOUT + 2, Input::Tick);
    assert_eq!(r.progress().status(), Status::ViewChange, "an idle primary suspects too");
    peer_step(&mut r, COMMITTED + TIMEOUT + 3, n(1), start_view_install(view(1), Slot(COMMITTED)));
    let p = r.progress();
    assert_eq!(p.status(), Status::Normal, "the new primary's offer installed the selection");
    assert_eq!(p.current(), view(1));
    assert_eq!(p.committed(), Slot(COMMITTED));
    assert_eq!(primary_of(&r, view(1)), Some(n(1)));
    assert_ne!(primary_of(&r, view(1)), Some(r.own()), "the fixture follows the view it runs");
    r
}

#[rustfmt::skip]
fn fixture(role: Role) -> TestReplica {
    match role {
        Role::Primary => primary(),
        Role::Backup => backup(),
        Role::Participant => participant(),
    }
}

// ---------------------------------------------------------------------------
// The route: what the guards do with each case, derived from the guard
// order of the handlers, not from their implementation outcomes.
// ---------------------------------------------------------------------------

#[rustfmt::skip]
fn route(role: Role, tag: Tag, ballot: Rel, slot: Rel, sender: Sender) -> Route {
    use Route::*;
    // The §6 membership discard fires before any handler: an outsider is
    // refused by name whatever the tag, ballot or slot carries.
    if let Sender::Foreign = sender {
        return UnknownSender;
    }
    match tag {
        Tag::Prepare | Tag::Commit => {
            // The ingress ruling, slot-drop-first: the content class's
            // slot relation precedes the ballot comparison, so an
            // at-or-below-committed offer drops whatever its ballot
            // carries (none of these fixtures sits at a boot fence, so
            // the plain guard applies at every role).
            match slot {
                Rel::Less | Rel::Equal => StaleSlot,
                Rel::Greater => match ballot {
                    Rel::Greater => Fence,
                    Rel::Less => ViewMismatch,
                    Rel::Equal => match role {
                        Role::Participant => StatusGate,
                        _ => match (tag, slot) {
                            (Tag::Prepare, Rel::Greater) => Accept,
                            _ => Idle,
                        },
                    },
                },
            }
        }
        Tag::StartViewChange => match (role, ballot) {
            (_, Rel::Greater) => Fence,
            (Role::Participant, Rel::Equal) => Idle,
            _ => StaleViewChange,
        },
        Tag::DoViewChange => match (role, ballot) {
            (Role::Participant, Rel::Equal) => Idle,
            (Role::Participant, Rel::Greater) => EvidenceNotCollected,
            _ => StaleEvidence,
        },
        _ => unreachable!("the lattice enumerates the four guard-bearing tags"),
    }
}

// ---------------------------------------------------------------------------
// The lattice case.
// ---------------------------------------------------------------------------

#[rustfmt::skip]
fn run_case(role: Role, tag: Tag, ballot: Rel, slot: Rel, sender: Sender) {
    let mut r = fixture(role);
    let own = r.own();
    let before = r.progress().to_snapshot();
    let ballot_view = view(rel(ballot, 1) as u32);
    let offered = Slot(rel(slot, COMMITTED));
    let from = match sender {
        Sender::Peer => n(2),
        Sender::Own => own,
        Sender::Foreign => mint_id(),
    };
    let message = lattice_message(tag, ballot_view, offered);
    let effects = peer_step(&mut r, CASE_TICK, from, message.clone());
    let diagnostic = r.observer().read_diagnostic();
    let after = r.progress().to_snapshot();

    // The ratchet invariants hold on every pair, junk and legal alike.
    assert!(!after.faulted, "a peer input never faults a live node");
    assert!(
        (after.era, after.view) >= (before.era, before.view),
        "the current view never regresses"
    );
    assert!(after.committed >= before.committed, "the committed frontier never retreats");
    assert!(after.accepted >= before.accepted, "the accepted frontier never retreats");
    assert_eq!(after.revision, before.revision + 1, "one transition per publication");

    match route(role, tag, ballot, slot, sender) {
        Route::UnknownSender => {
            assert_eq!(state(&after), state(&before), "a discarded message does nothing");
            assert_eq!(diagnostic, Diagnostic::UnknownSender { sender: from });
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::ViewMismatch => {
            assert_eq!(state(&after), state(&before), "a behind-the-view message does nothing");
            assert_eq!(diagnostic, Diagnostic::ViewMismatch { got: ballot_view, current: view(1) });
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::StatusGate => {
            assert_eq!(state(&after), state(&before), "a mid-attempt node serves no same-view traffic");
            assert_eq!(
                diagnostic,
                Diagnostic::StatusGate { got: ballot_view, current: view(1), status: Status::ViewChange }
            );
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::StaleViewChange => {
            assert_eq!(state(&after), state(&before), "a behind-the-target fence vote does nothing");
            assert_eq!(diagnostic, Diagnostic::StaleViewChange { got: ballot_view, current: view(1) });
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::StaleEvidence => {
            assert_eq!(state(&after), state(&before), "unsolicited evidence does nothing");
            assert_eq!(diagnostic, Diagnostic::StaleEvidence { got: ballot_view, current: view(1) });
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::EvidenceNotCollected => {
            assert_eq!(state(&after), state(&before), "evidence past the attempt does nothing");
            assert_eq!(diagnostic, Diagnostic::EvidenceNotCollected { sender: from, view: ballot_view });
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::StaleSlot => {
            // The ingress ruling's first law: the offered slot sits at or
            // below the committed frontier, so the message drops whole
            // before its ballot is read, the promise is untouched, and
            // the published state is exactly the before-state.
            assert_eq!(state(&after), state(&before), "an at-or-below-committed offer does nothing");
            assert_eq!(
                diagnostic,
                Diagnostic::StaleSlot { slot: offered, committed: Slot(COMMITTED) },
                "{diagnostic:?}"
            );
            assert!(effects.is_empty(), "{effects:?}");
        }
        Route::Idle => {
            // A legal transition that moves no published progress: the
            // idempotent re-acknowledgement, the clamped commit frontier,
            // the fence vote or the evidence record of an unquorate
            // attempt. The publication is real (the revision moved), the
            // progress record is not.
            assert_eq!(state(&after), state(&before), "a legal no-progress transition publishes nothing new");
            assert_eq!(diagnostic, Diagnostic::None, "{diagnostic:?}");
        }
        Route::Accept => {
            // The one slot-relation arm that moves a frontier: the
            // primary's own view-matching Prepare at the accepted
            // frontier's successor, the sender the view legitimises being
            // the fixture itself.
            assert_eq!(after.accepted, before.accepted + 1, "the offered entry appends");
            assert_eq!(after.committed, before.committed, "the piggybacked frontier commits nothing past the journal");
            assert_eq!(Status::from_word(after.status), Some(Status::Normal));
            assert_eq!((after.era, after.view), (before.era, before.view));
            assert_eq!(diagnostic, Diagnostic::None, "{diagnostic:?}");
            assert!(
                effects.iter().any(|effect| matches!(effect,
                    Effect::Send { message, .. } if message.header.tag == Tag::PrepareOk)),
                "the acceptance re-acknowledges: {effects:?}"
            );
        }
        Route::Fence => {
            // The ratchet arm (#206) and, at the primary, the backing-down
            // arm (#205): the higher ballot fences the running view
            // forward to exactly itself, whatever the slot relation
            // carries (the higher-view guard precedes it).
            assert_eq!(Status::from_word(after.status), Some(Status::ViewChange), "the fence enters the view change");
            assert_eq!((after.era, after.view), (before.era, 2), "the promise ratchets to the higher ballot");
            assert_eq!(after.committed, before.committed, "a fence moves no frontier");
            assert_eq!(after.accepted, before.accepted, "a fence moves no frontier");
            assert_eq!(
                (after.retained_era, after.retained_view),
                (before.retained_era, before.retained_view),
                "the fence keeps the retained history"
            );
            assert_eq!(diagnostic, Diagnostic::None, "{diagnostic:?}");
            assert!(
                effects.iter().any(|effect| matches!(effect,
                    Effect::Send { message, .. } if message.header.tag == Tag::StartViewChange)),
                "the fence re-broadcasts its vote: {effects:?}"
            );
            if let Role::Primary = role {
                // #205: the demoted node is neither Normal nor the
                // configuration's primary of the view it now runs.
                assert_ne!(Status::from_word(after.status), Some(Status::Normal));
                assert_eq!(primary_of(&r, Ballot::from_parts(Era::new(after.era), View::new(after.view))), Some(n(2)));
                assert_ne!(primary_of(&r, Ballot::from_parts(Era::new(after.era), View::new(after.view))), Some(own));
            }
            // The cleared leadership, asserted by observable refusal: the
            // duplicate of the demoting input and a stale old-view message
            // are both delivered again, and both leave the state be.
            let fenced = r.progress().to_snapshot();
            peer_step(&mut r, CASE_TICK + 1, from, message);
            let duplicate = r.progress().to_snapshot();
            assert_eq!(state(&duplicate), state(&fenced), "the duplicate is dropped or silently absorbed");
            assert!(!duplicate.faulted);
            assert_eq!(duplicate.revision, fenced.revision + 1);
            peer_step(&mut r, CASE_TICK + 2, n(1), lattice_message(tag, view(1), Slot(COMMITTED)));
            let stale = r.progress().to_snapshot();
            assert_eq!(state(&stale), state(&fenced), "the ratchet drops same-or-lower ballots after the fence");
            assert!(!stale.faulted);
        }
    }
}

#[test]
fn exhaustive_backdown_and_ingress_ratchet() {
    for role in ROLE_ALL {
        for tag in TAG_ALL {
            for ballot in REL_ALL {
                for slot in REL_ALL {
                    for sender in SENDER_ALL {
                        run_case(role, tag, ballot, slot, sender);
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// #205's cleared machine: the solicited PlannedOverlap answer, consumed by
// the live machine, refused after the backing-down.
// ---------------------------------------------------------------------------

/// The §8.7.6 pivot the arming proposal runs: `qI = {n(1), n(2)}` is a
/// view-change quorum under the era-1 configuration, `qII = {n(1), n(0)}` is
/// a commit quorum under both configurations (weight 3 of 4 in era 2), and
/// the two sets intersect in exactly the leader `n(1)`.
/// The test-side stand-in for the Planner (`docs/planner-protocol.md`): the
/// nomination the plan carries for `op` at the replica's committed
/// configuration and serving view, the least positive offset whose view
/// re-elects the serving leader under the configuration the operation
/// reaches. The replica core computes none of it (`docs/architecture.md` Q3).
fn planned_nomination(r: &TestReplica, op: &SystemOperation) -> (View, u32) {
    let progress = r.progress();
    let table = r.progress().config().clone();
    let current = table.current().config.clone();
    let serving = progress.current().view();
    let next = table
        .extend(op, progress.accepted().next().expect("the slot space"))
        .expect("the operation folds")
        .current()
        .config
        .clone();
    let leader = current.primary(serving).expect("a voter serves");
    let voters = u32::try_from(
        next.order()
            .iter()
            .filter(|member| member.weight.0 != 0)
            .count(),
    )
    .expect("the voter count fits a u32");
    let offset = (1..=voters)
        .find(|offset| {
            serving
                .get()
                .checked_add(*offset)
                .and_then(|view| next.primary(View::new(view)))
                == Some(leader)
        })
        .expect("a voter is re-elected within one cycle of itself");
    (serving, offset)
}

fn pivot() -> Pivot {
    Pivot {
        q_i: vec![n(0), n(1)],
        q_ii: vec![n(2), n(1)],
    }
}

/// The leader with the §8.7.7 machine SOLICITED, armed through the public
/// interface: the establishing `Increment` proposal armed the overlap
/// machine, the commit cascade folded era 2, and the `PlannedViewChange`
/// solicitation left for `qI − {L}` — its header names the transition view
/// `v'`, the one observable fact the volatile machine publishes.
#[rustfmt::skip]
fn solicited_leader() -> (TestReplica, Ballot) {
    let mut r = primary();
    let nomination = planned_nomination(&r, &SystemOperation::Increment(n(0)));
    step(&mut r, 20, Input::Reconfigure {
        op: SystemOperation::Increment(n(0)),
        pivot: Some(pivot()),
        nomination: Some(nomination),
    });
    assert_eq!(r.progress().accepted(), Slot(COMMITTED + 1), "the establishing proposal appends");
    let effects = peer_step(&mut r, 21, n(2), prepare_ok(view(1), Slot(COMMITTED + 1)));
    assert_eq!(r.progress().committed(), Slot(COMMITTED + 1), "the establishing entry committed");
    assert_eq!(r.progress().config().current().era, Era::new(2), "the commit folded the successor era");
    let target = effects
        .iter()
        .find_map(|effect| match effect {
            Effect::Send { message, .. } if message.header.tag == Tag::PlannedViewChange => {
                Some(message.header.view)
            }
            _ => None,
        })
        .expect("the commit cascade solicits the planned evidence from qI − {L}");
    (r, target)
}

/// The pivot's solicited answer (§8.7.7 step 3): the bounded suffix ending
/// at the reported frontier, `EvidenceKind::Planned`, proved against the
/// era the responder still speaks from — its current view's era 1, whose
/// record the genesis `Init` establishes.
#[rustfmt::skip]
fn planned_answer(target: Ballot) -> Message {
    let frontier = Slot(COMMITTED + 1);
    Message {
        header: Header { tag: Tag::DoViewChange, view: target, slot: frontier },
        body: Body::DoViewChange {
            retained: view(1),
            accepted: frontier,
            committed: frontier,
            suffix: vec![LogEntry {
                slot: frontier,
                era: Era::new(1),
                payload: Payload::System(SystemOperation::Increment(n(0))),
            }],
            evidence: EvidenceKind::Planned,
            era_proof: init_proof(),
        },
    }
}

#[test]
fn backing_down_clears_the_solicited_overlap_machine() {
    // LIVENESS, the control: the solicited machine collects the pivot's
    // answer and switches to the transition view in ONE published
    // transition (§8.7.7 step 5), the leader retained under the new
    // order.
    let (mut live, target) = solicited_leader();
    assert_eq!(
        target.era(),
        Era::new(2),
        "the transition view sits in the established successor era"
    );
    let before = live.progress().to_snapshot();
    let answer = planned_answer(target);
    peer_step(&mut live, 22, n(0), answer.clone());
    let switched = live.progress().to_snapshot();
    assert_eq!(Status::from_word(switched.status), Some(Status::Normal));
    assert_eq!(
        (switched.era, switched.view),
        (target.era().get(), target.view().get()),
        "the switch installs v'"
    );
    assert!(switched.committed >= before.committed && switched.accepted >= before.accepted);
    assert_eq!(
        primary_of(
            &live,
            Ballot::from_parts(Era::new(switched.era), View::new(switched.view))
        ),
        Some(n(1)),
        "the overlap keeps the leader"
    );
    assert!(!switched.faulted);

    // The switch consumed the machine: a duplicate answer is refused
    // without state change.
    peer_step(&mut live, 23, n(0), answer);
    assert_eq!(
        live.observer().read_diagnostic(),
        Diagnostic::StaleEvidence {
            got: target,
            current: Ballot::from_parts(Era::new(switched.era), View::new(switched.view))
        }
    );
    assert_eq!(state(&live.progress().to_snapshot()), state(&switched));
    assert!(!live.progress().to_snapshot().faulted);

    // THE BACKING-DOWN (#205): the same solicited fixture, demoted by a
    // higher-ballot fence input from a legal peer before the answer
    // arrives. The fence garbage-collects the machine in one transition,
    // so the solicited answer — the one message the §6 membership discard
    // would otherwise admit — is refused by name, and nothing moves.
    let (mut demoted, target) = solicited_leader();
    peer_step(&mut demoted, 22, n(2), fence_vote(view(2)));
    let fenced = demoted.progress().to_snapshot();
    assert_eq!(
        Status::from_word(fenced.status),
        Some(Status::ViewChange),
        "the leader backed down"
    );
    assert_eq!((fenced.era, fenced.view), (1, 2));
    assert_eq!(primary_of(&demoted, view(2)), Some(n(2)));
    assert_ne!(primary_of(&demoted, view(2)), Some(demoted.own()));

    peer_step(&mut demoted, 23, n(0), planned_answer(target));
    let refused = demoted.progress().to_snapshot();
    assert_eq!(
        demoted.observer().read_diagnostic(),
        Diagnostic::StaleEvidence {
            got: target,
            current: view(2)
        },
        "the cleared machine refuses its own solicited answer"
    );
    assert_eq!(state(&refused), state(&fenced), "the refusal moves nothing");
    assert!(!refused.faulted);
    assert_eq!(refused.revision, fenced.revision + 1);
}
