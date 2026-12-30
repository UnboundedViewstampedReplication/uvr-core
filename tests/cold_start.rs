//! The cold-start corpus: the staggered genesis start, the post-genesis
//! cold restart through the marker machine, and the crash-shape Joining
//! pin.
//!
//! All shapes are deterministic and clockless: ticks only, no sleeps, no
//! RNG, the harness is the host (`tests/harness/mod.rs`). The knobs every
//! script runs: `primary_timeout = 3` host ticks, `view_change_budget`
//! unbounded, the same view-change knob values the other knob-driven
//! corpora use.
//!
//! # The staggered-provisioning expression
//!
//! The harness provisions a deployment at construction and offers no
//! provision-later entry point, so a node whose process starts later is
//! expressed as: crash it at epoch 0, before it ever ran, and `reopen`
//! it over the recorded disk when it starts. The disk of a node crashed at
//! epoch 0 is exactly [`uvr::replica::Replica::provision`]'s state (the pristine genesis), so the
//! reopened node and a freshly provisioned one are state-identical, and
//! the bootstrap rules treat them alike. Datagrams sent while the node is
//! down sit in the harness's queue and are delivered once it is back: the
//! script decides delivery, as in every corpus.
//!
//! # The shapes
//!
//! 1. **Staggered genesis start**: two weight-1 nodes, [`uvr::quorum::WeightedMajority`].
//!    n(0) alone through several `primary_timeout` windows, the machinery
//!    fires its first fence on the first timeout (a solo node's first firing
//!    moves it to [`uvr::progress::Status::ViewChange`]), and the armed attempt then
//!    re-arms every `primary_timeout` window whose ticks change no volatile
//!    record (§9.1's re-arm: the fences, evidence and selection are
//!    process state, nowhere in the journal, so a no-progress attempt is a
//!    lawful discard; an idle cluster churns views by design, the S4
//!    discipline), so the solo walk advances past the succession view
//!    whose primary is the absent n(1). Then n(1) starts; both tick in
//!    lockstep rounds, the mutual fence completes at the walk's later
//!    seat, and the arrival lands there. The pin: a leader is elected,
//!    a first value commits, both apply.
//! 2. **Post-genesis cold restart through the marker machine**
//!    (`docs/uvr-io-obligations.md`, the boot-gate chapter §2): committed normal
//!    operations past the genesis plus one committed reconfiguration era,
//!    then the HOST performs the controlled stop of each node,
//!    `begin_stop`, the drain, `finish_stop`, and the boot's read
//!    ([`uvr::lifecycle::SuperblockCopies::classify`]) answers the one question it asks: the
//!    2-of-4 [`uvr::lifecycle::Marker::Stopped`] verdict is the clean stop. The model's boot writes
//!    nothing (the host owes the resuming dirty write), the identity continues, and the node boots as [`uvr::progress::Status::Rejoining`], a member with complete state
//!    and no amnesia. Staggered: n(0) restarts and ticks ALONE through
//!    several timeout windows, it ticks the FULL protocol, so its first
//!    timeout fires the fence into the succession view, and the armed
//!    attempt re-arms every progress-free window (§9.1: an idle cluster
//!    churns views by design), advancing the solo walk past the succession
//!    view the folded era's order had named. No quorum
//!    evidence can arrive until n(1) restarts, then n(1) restarts, the
//!    mutually-heard fence completes, and the ordinary
//!    fence/evidence/install pipeline finishes the restart: a leader is
//!    elected at/beyond the folded era -- at the churned walk's later
//!    view -- a NEW value commits, both apply.
//!    There is NO `AdminForceView` anywhere: the tick does the work.
//! 3. **The crash-shape Joining pin**: a node restarted through the
//!    machine with a NON-stopped marker set receives a fresh host-supplied
//!    identity; the model writes nothing and the host owes the joining
//!    dirty write. The node enters [`uvr::progress::Status::Joining`]. It is not a member: it
//!    neither votes nor view-changes (its tick drives only its own
//!    re-drive, and its solo windows emit not one datagram), and anything
//!    it emits is dropped by the §6 membership checks, a fabricated
//!    fence vote from the bumped identity is discarded by name and
//!    disturbs nothing.

mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{
    TIMEOUT, applied_payloads, current_era, current_view, n, op_id, primary_of, snap, status_of,
};
use harness::{Harness, StepOutcome};
use uvr::configuration::{INIT_SLOT, SystemOperation};
use uvr::ids::{Ballot, Era, NodeId, Slot, View};
use uvr::lifecycle::{CopyState, Marker, RestartClass, SuperblockCopies};
use uvr::message::{Body, Message};
use uvr::observe::Diagnostic;
use uvr::progress::Status;
use uvr::wire::{Header, Tag};

/// The staggered-start window multiplier: several `primary_timeout`
/// windows per phase, so a phase that fires nothing fires nothing over a
/// span no reading of the knob could mistake for one.
const WINDOWS: u64 = 3;

/// A two-node weight-(1,1) cluster whose view-change machinery is live.
fn cluster() -> Harness {
    Harness::with_knobs(
        2,
        uvr::replica::ViewChangeKnobs {
            primary_timeout: TIMEOUT,
            view_change_budget: usize::MAX,
        },
    )
}

/// Bootstraps a live cluster: the genesis primary self-promotes on the
/// first tick and every backup adopts view (1, 0) from the promotion's
/// [`uvr::wire::Tag::Commit`] announcement (§13.3).
fn bootstrap(h: &mut Harness) {
    h.tick_all();
    h.deliver_all();
    for id in [n(0), n(1)] {
        assert_eq!(status_of(h, id), Status::Normal, "{id:?} is Normal");
    }
    h.assert_safety();
}

/// Drives the view change the fence machinery targets, asserting every
/// live node installs it (the `tests/reincarnation.rs` idiom).
fn drive_view_change(h: &mut Harness, live: &[NodeId]) -> Ballot {
    let current = current_view(h, live[0]);
    let target = Ballot::from_parts(current_era(h, live[0]), View::new(current.view().get() + 1));
    let driver = live
        .iter()
        .copied()
        .find(|&id| status_of(h, id) == Status::Normal)
        .expect("a live Normal member drives the fence");
    for _ in 0..=TIMEOUT {
        h.tick(driver);
    }
    h.deliver_all();
    for &id in live {
        assert_eq!(status_of(h, id), Status::Normal, "{id:?} installs");
        assert_eq!(current_view(h, id), target, "{id:?} is in the target");
    }
    h.assert_safety();
    target
}

/// Commits one client value at `primary` and applies it everywhere: the
/// §11.1 boundary runs, so the node's apply record holds the slot.
fn commit_one(h: &mut Harness, primary: NodeId, lsb: u64, payload: &[u8]) {
    let outcome = h.propose(primary, op_id(lsb), payload);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the proposal publishes: {outcome:?}"
    );
    h.deliver_all();
    for id in [n(0), n(1)] {
        let applies = h.execute_apply_effects(id);
        assert_eq!(applies.len(), 1, "one Apply at {id:?}: {applies:?}");
    }
}

/// Commits one client value at `primary` without exercising the §11.1
/// boundary: the cold-restart scripts assert frontiers, and the pending
/// [`uvr::effects::Effect::Apply`] effects are volatile host state that dies at the crash anyway.
fn commit_quiet(h: &mut Harness, primary: NodeId, lsb: u64, payload: &[u8]) {
    let outcome = h.propose(primary, op_id(lsb), payload);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the proposal publishes: {outcome:?}"
    );
    h.deliver_all();
}

/// One node's four superblock copies at the given incarnation, all four
/// carrying `marker`, the uniform 4x write shape every marker
/// transition leaves.
fn copies(marker: Marker, identity: u128) -> SuperblockCopies {
    SuperblockCopies {
        copies: [CopyState {
            identity: NodeId(identity),
            marker,
        }; 4],
    }
}

/// The HOST's controlled stop of one node (`docs/uvr-io-obligations.md`,
/// the boot-gate chapter §3): `begin_stop` (the node
/// has stopped sending, no disk flush sits on the protocol's hot path),
/// the drain (the host flushes WALs and grids, strictly between the two
/// marker writes, here it is work the host does outside the core, and it
/// is protocol-invisible), `finish_stop` (the drain's proof).
fn host_stop(identity: u128) -> (RestartClass, SuperblockCopies) {
    let stopping = copies(Marker::Resuming, identity).begin_stop();
    assert!(
        stopping
            .copies
            .iter()
            .all(|copy| copy.marker == Marker::Stopping),
        "the stop command wrote `Stopping` 4x"
    );
    let stopped = stopping.finish_stop();
    let (class, _) = stopped.classify().expect("a stopped quorum classifies");
    (class, stopped)
}

/// Builds the post-genesis history the cold restart reopens over: two
/// committed normal operations (slots 3–4), one committed reconfiguration
/// era, the stop-the-world [`uvr::configuration::SystemOperation::Double`] at slot 5, establishing era 2 with
/// weights (2, 2), the ordinary view change into that era, and one more
/// committed operation inside it (slot 6). Every node ends [`uvr::progress::Status::Normal`] at
/// era-2 view 1 with `accepted == committed == 6`.
fn post_genesis_history(h: &mut Harness) -> Ballot {
    bootstrap(h);
    commit_quiet(h, n(0), 1, b"one");
    commit_quiet(h, n(0), 2, b"two");

    let outcome = h.reconfigure(n(0), SystemOperation::Double, None);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the DOUBLE publishes: {outcome:?}"
    );
    h.deliver_all();
    assert_eq!(
        current_era(h, n(0)),
        Era::new(2),
        "the reconfiguration folded"
    );
    assert_eq!(
        current_era(h, n(1)),
        Era::new(2),
        "the commit announcement folded the era at the backup"
    );

    let folded = drive_view_change(h, &[n(0), n(1)]);
    assert_eq!(folded.era(), Era::new(2));
    commit_quiet(h, n(1), 3, b"three");

    for id in [n(0), n(1)] {
        let snapshot = snap(h, id);
        assert!(snapshot.accepted > INIT_SLOT.0, "post-genesis history");
        assert_eq!(snapshot.committed, 6, "the whole history committed");
    }
    h.assert_safety();
    folded
}

/// The staggered genesis start: n(0) provisioned and ticked alone through
/// several `primary_timeout` windows, then n(1); both tick. The solo
/// phase's one fence firing targets the succession view whose primary is
/// the absent n(1), so the completion is n(1)'s to carry once it starts:
/// it adopts the queued promotion [`uvr::wire::Tag::Commit`] (§4's bootstrap rule), joins
/// n(0)'s fence from the queued [`uvr::wire::Tag::StartViewChange`], wins the evidence
/// quorum as the target view's primary, and installs, the leader is
/// elected, a first value commits, both apply. The election completes in
/// the first lockstep round after n(1) starts; the serving round is
/// asserted before S4's idle-view churn (an idle primary's own timeout
/// deposes it) can move the view on.
#[test]
fn staggered_genesis_start_completes() {
    let mut h = cluster();
    // n(1) is down from epoch 0: its controlled halt records the pristine
    // genesis disk (the staggered-provisioning expression, see the module
    // docs) and the markers vouch the clean stop.
    h.halt(n(1));

    // The solo phase: n(0) promotes on the first tick, fires its fence at
    // the first timeout, and once a progress-free `primary_timeout` window
    // has elapsed the §9.1 re-arm discards the volatile attempt and
    // re-enters the successor view: an idle solo walk churns views by
    // design (S4). WINDOWS further windows elapse, so the walk lands past
    // the succession view, one later seat per re-arm.
    for _ in 0..(WINDOWS * (TIMEOUT + 1)) {
        h.tick(n(0));
    }
    assert_eq!(status_of(&h, n(0)), Status::ViewChange, "the fence fired");
    assert_eq!(
        current_view(&h, n(0)),
        Ballot::from_parts(Era::new(1), View::new(2)),
        "the walk re-armed past the succession view: the churn is the §9.1 \
         re-arm working, not a stall"
    );
    assert_eq!(
        h.queued_len(),
        3,
        "the promotion Commit, the succession fence vote, and the re-arm's \
         later fence vote"
    );

    // n(1) starts; both tick in lockstep rounds until a leader serves.
    // The loop stops at the FIRST serving round: an idle cluster churns
    // views by design (S4, an idle primary's own timeout deposes it
    // exactly like a backup's), so the leader assertion is about the
    // serving round, not about the view number settling.
    h.restart_with(n(1))
        .expect("n(1) reopens over the genesis disk");
    assert_eq!(status_of(&h, n(1)), Status::Rejoining, "fenced at birth");
    let mut elected = None;
    for _ in 0..8 {
        h.tick_all();
        h.deliver_all();
        if status_of(&h, n(0)) == Status::Normal && status_of(&h, n(1)) == Status::Normal {
            elected = Some(current_view(&h, n(1)));
            break;
        }
    }
    let elected = elected.unwrap_or_else(|| panic!("no leader elected\n{}", h.trace_dump()));

    // A leader is elected: the mutual fence completes at the walk's
    // LATER view (the §9.1 churn moved the walk past the succession
    // view), and its primary serves. The late starter's seat named the
    // succession view's primary; the churned arrival names the walker.
    assert_eq!(
        elected.era(),
        Era::new(1),
        "the election sits in the genesis era"
    );
    assert!(
        elected.view().get() > 1,
        "the arrival lands at the walk's later view ({elected:?}): the mutual \
         fence completes past the succession view, the re-arm's churn by design"
    );
    let serving = primary_of(&h, n(1), elected).expect("the arrival view names a primary");
    for id in [n(0), n(1)] {
        assert_eq!(
            status_of(&h, id),
            Status::Normal,
            "{id:?} is Normal (last diagnostic {:?})",
            h.diagnostic(id)
        );
        assert_eq!(current_view(&h, id), elected, "{id:?} is in the view");
    }
    assert_eq!(
        serving,
        n(1),
        "the churned arrival's rotation names the late starter's seat again"
    );
    assert_eq!(status_of(&h, n(0)), Status::Normal, "the leader serves");

    // A first value commits at the arrival view's primary; both apply it.
    commit_one(&mut h, serving, 1, b"first");
    for id in [n(0), n(1)] {
        let snapshot = snap(&h, id);
        assert_eq!(snapshot.committed, 3, "the value committed at {id:?}");
        assert_eq!(snapshot.applied, 3, "the application ran at {id:?}");
    }
    assert_eq!(applied_payloads(&h, n(0)), vec![b"first"]);
    assert_eq!(applied_payloads(&h, n(1)), vec![b"first"]);
    h.assert_safety();
}

/// The post-genesis cold restart through the marker machine: a [`uvr::progress::Status::Rejoining`] node
/// ticks the full protocol.
///
/// The boot-gate chapter §3: the HOST performs the stop, `begin_stop`, the drain,
/// `finish_stop`, and the identity
/// continues as [`uvr::progress::Status::Rejoining`], a member with complete state ticking the
/// full protocol. Staggered: n(0) restarts first and ticks ALONE through
/// several timeout windows; its first timeout fires the fence into the
/// succession view, the folded era's order names n(0) that view's
/// primary, and no quorum evidence can arrive while n(1) is down. n(1)
/// then restarts through the same machine; the queued and fresh
/// [`uvr::wire::Tag::StartViewChange`] votes mutually complete the fence, the target
/// primary's evidence quorum wins, and the ordinary install seats the
/// leader. The pin: a leader is elected at/beyond the folded era, the
/// restarted application walks the §11.1 catch-up, a NEW value commits at
/// the elected leader, and both apply it, with NO `AdminForceView`
/// anywhere.
#[test]
fn post_genesis_cold_restart_completes_through_the_machine() {
    let mut h = cluster();
    let folded = post_genesis_history(&mut h);
    let target = Ballot::from_parts(folded.era(), View::new(folded.view().get() + 1));
    assert_eq!(
        primary_of(&h, n(0), target),
        Some(n(0)),
        "the succession view's primary under the folded era's order"
    );

    // n(0) stops and boots through the machine: the host stop, then the
    // read continuing the identity as `Rejoining`.
    let (_, minted) = harness::mint_pair();
    let (class, stopped) = host_stop(minted.0);
    assert_eq!(
        class,
        RestartClass::Stopped,
        "the stopped quorum continues the identity"
    );
    assert!(
        stopped
            .copies
            .iter()
            .all(|copy| copy.marker == Marker::Stopped && copy.identity == minted),
        "the clean stop leaves the saved identity in stopped markers"
    );
    h.halt(n(0));
    h.restart_with(n(0))
        .expect("n(0) boots over its recorded disk");
    assert_eq!(
        status_of(&h, n(0)),
        Status::Rejoining,
        "a controlled shutdown restarts as Rejoining"
    );
    assert_eq!(
        current_era(&h, n(0)),
        Era::new(2),
        "the folded era persisted"
    );

    // The solo phase: n(0) ticks ALONE through several timeout windows,
    // and it ticks the FULL protocol now: its first timeout fires the
    // fence into the succession view, and every progress-free window
    // re-arms the attempt (§9.1), so the walk advances two views past
    // the succession target over WINDOWS windows. No quorum evidence can
    // arrive until n(1) restarts: the walk queues one fence vote per
    // entry, so the queued set carries the churn's fence votes.
    for _ in 0..(WINDOWS * (TIMEOUT + 1)) {
        h.tick(n(0));
    }
    assert_eq!(status_of(&h, n(0)), Status::ViewChange, "the fence fired");
    assert_eq!(
        current_view(&h, n(0)),
        Ballot::from_parts(folded.era(), View::new(4)),
        "the walk re-armed twice past the succession target: the §9.1 churn \
         is the design, not a stall"
    );
    assert_eq!(
        h.queued_len(),
        3,
        "one fence vote per walk entry: the succession's and the re-arms'"
    );

    // n(1) stops and boots through the machine the same way.
    let (_, minted) = harness::mint_pair();
    let (class, stopped) = host_stop(minted.0);
    assert_eq!(
        class,
        RestartClass::Stopped,
        "the stopped quorum continues the identity"
    );
    assert!(
        stopped
            .copies
            .iter()
            .all(|copy| copy.marker == Marker::Stopped && copy.identity == minted),
        "the clean stop leaves the saved identity in stopped markers"
    );
    h.halt(n(1));
    h.restart_with(n(1))
        .expect("n(1) boots over its recorded disk");
    assert_eq!(status_of(&h, n(1)), Status::Rejoining, "fenced at boot");
    assert_eq!(
        current_view(&h, n(1)),
        folded,
        "n(1) reopens at the folded view"
    );

    // Both tick in lockstep rounds until a leader serves. The loop stops
    // at the FIRST serving round: an idle cluster churns views by design
    // (S4, an idle primary's own timeout deposes it exactly like a
    // backup's). No `AdminForceView` anywhere: the tick did the work.
    let mut elected = None;
    for _ in 0..8 {
        h.tick_all();
        h.deliver_all();
        if status_of(&h, n(0)) == Status::Normal && status_of(&h, n(1)) == Status::Normal {
            elected = Some(current_view(&h, n(1)));
            break;
        }
    }
    let elected = elected.unwrap_or_else(|| panic!("no leader elected\n{}", h.trace_dump()));

    // A leader is elected at/beyond the folded era -- at the walk's
    // LATER view, the §9.1 churn's arrival -- and it serves.
    assert_eq!(
        elected.era(),
        folded.era(),
        "the election sits in the folded era"
    );
    assert!(
        elected.view().get() > target.view().get(),
        "the arrival lands at the churned walk's later view ({elected:?}), \
         not the succession target itself: the re-arm moved the walk past it"
    );
    for id in [n(0), n(1)] {
        assert_eq!(
            status_of(&h, id),
            Status::Normal,
            "{id:?} is Normal (last diagnostic {:?})",
            h.diagnostic(id)
        );
        assert_eq!(current_view(&h, id), elected, "{id:?} is in the view");
    }
    assert_eq!(
        primary_of(&h, n(1), elected),
        Some(n(1)),
        "the churned arrival's rotation names the walker's successor seat"
    );
    h.assert_safety();

    // The restarted application catches up first (§11.1): the restored
    // committed history is acknowledged slot by slot, the committed
    // reconfiguration slot is core-internal and walks itself (§11), so
    // the applied frontier lands on the folded history before new
    // traffic.
    for id in [n(0), n(1)] {
        for slot in [Slot(3), Slot(4), Slot(6)] {
            assert!(
                matches!(h.report_applied(id, slot), StepOutcome::Published { .. }),
                "the restored history acknowledges at n({}) s{}",
                id.0,
                slot.0
            );
        }
        assert_eq!(
            snap(&h, id).applied,
            6,
            "the application caught up at {id:?}"
        );
    }
    h.assert_safety();

    // A NEW value commits at the elected leader (the churned arrival's
    // serving seat), and both apply it.
    let serving = primary_of(&h, n(1), elected).expect("the arrival view names a primary");
    assert!(
        matches!(
            h.propose(serving, op_id(4), b"new"),
            StepOutcome::Published { .. }
        ),
        "the leader serves"
    );
    h.deliver_all();
    for id in [n(0), n(1)] {
        assert_eq!(
            snap(&h, id).committed,
            7,
            "the new value committed at {id:?}"
        );
    }
    h.assert_safety();
    for id in [n(0), n(1)] {
        let applies = h.execute_apply_effects(id);
        assert_eq!(applies.len(), 1, "one Apply at {id:?}: {applies:?}");
        assert_eq!(applies[0].slot, Slot(7), "the new value's upcall at {id:?}");
        assert!(
            matches!(applies[0].outcome, StepOutcome::Published { .. }),
            "the acknowledgement taken at n({})",
            id.0
        );
        assert_eq!(
            applied_payloads(&h, id),
            vec![b"new"],
            "the application ran the new value at {id:?}"
        );
        assert_eq!(
            snap(&h, id).applied,
            7,
            "the applied frontier passed the new commit at {id:?}"
        );
    }
}

/// The crash-shape Joining pin (the boot-gate chapter §2's anything-else
/// classification).
///
/// A running node's markers hold the [`uvr::lifecycle::Marker::Resuming`] 4x
/// left by its controlled stop, so a later crash leaves no 2-of-4
/// [`uvr::lifecycle::Marker::Stopped`]. The boot's read classifies the
/// identity as dead and the host supplies a fresh identity. The bumped node is NOT a member:
/// it neither votes nor view-changes, its tick drives only its own
/// re-drive, so its solo windows emit not one datagram, and anything it
/// emits is dropped by the §6 membership checks: a fabricated
/// [`uvr::wire::Tag::StartViewChange`] from the bumped identity is discarded by name
/// (`UnknownSender`) and disturbs the live member not at all.
#[test]
fn crash_shape_bumps_and_joins_without_membership() {
    let mut h = cluster();
    bootstrap(&mut h);
    commit_quiet(&mut h, n(0), 1, b"one");

    // The crash shape: n(1) died while running.
    h.crash(n(1));
    let (_, life) = harness::mint_pair();
    assert_eq!(
        copies(Marker::Resuming, life.0).classify(),
        Some((RestartClass::NotStopped, life)),
        "no stopped quorum kills the identity"
    );

    // The harness restart idiom for the bump: the new identity reopens
    // over the old disk, the dirty path's identity change.
    let bumped = NodeId(n(1).0 ^ (1u128 << 127));
    h.restart_as(n(1), bumped)
        .expect("the bumped identity reopens over the recorded disk");
    let member_view = current_view(&h, n(0));

    // Its tick drives only its own re-drive: through several timeout
    // windows it emits not one datagram, it cannot promote (it is not the
    // primary of any view it can name), it cannot suspect (§5.1: not a
    // member, no vote, no view change, and the suspicion gate is a voting
    // member's act), and it has no open fetch to re-run.
    for _ in 0..(WINDOWS * (TIMEOUT + 1)) {
        h.tick(bumped);
    }
    assert_eq!(h.queued_len(), 0, "the solo windows emitted nothing");

    // And no message of its regains eligibility: a fabricated fence vote
    // from the bumped identity is discarded by the §6 membership check
    // before it is ever counted, n(0) never arms a fence and stays Normal
    // in its view.
    let before = h.queued_len();
    h.inject(
        bumped,
        n(0),
        Message {
            header: Header {
                tag: Tag::StartViewChange,
                view: Ballot::from_parts(
                    current_era(&h, n(0)),
                    View::new(current_view(&h, n(0)).view().get() + 1),
                ),
                slot: Slot::NONE,
            },
            body: Body::StartViewChange {},
        },
    );
    assert_eq!(
        h.diagnostic(n(0)),
        Some(Diagnostic::UnknownSender { sender: bumped }),
        "the bumped identity is discarded by name"
    );
    assert_eq!(h.queued_len(), before, "nothing was queued by the drop");
    assert_eq!(
        status_of(&h, n(0)),
        Status::Normal,
        "n(0) was not disturbed"
    );
    assert_eq!(
        current_view(&h, n(0)),
        member_view,
        "n(0)'s view did not move"
    );

    // Further solo windows emit nothing more; the cluster is undisturbed.
    for _ in 0..(WINDOWS * (TIMEOUT + 1)) {
        h.tick(bumped);
        h.deliver_all();
    }
    assert_eq!(h.queued_len(), 0, "the dead identity emitted nothing more");
    assert_eq!(status_of(&h, n(0)), Status::Normal, "n(0) still serves");
    assert_eq!(status_of(&h, bumped), Status::Rejoining, "still fenced");
    h.assert_safety();
}
