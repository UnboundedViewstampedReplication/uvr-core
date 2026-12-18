//! Exhaustive per-message properties: the [`uvr::wire::Tag::Commit`] any node receives (§4, §13.3).
//!
//! One message over the cross product of the dimensions the handler branches
//! on: the receiver's boot status, the message's view against its current
//! view, and the carried commit frontier against its committed frontier.
//! Exhaustive by construction under the host obligations: the identity law
//! (never recycled, so the receiver's durable frontiers are exactly what the
//! assembled state publishes), the boot-gate marker states (a halt
//! classifies `Clean` and reopens fenced [`uvr::progress::Status::Rejoining`], where the boot fence
//! holds the §10 carve-out), and the quorum gate fixed at construction (Q1).
//! The frontier never claims what the journal does not record (§5 invariant
//! 2), which the assembled accepted frontier makes exact here.

#[path = "harness/mod.rs"]
mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{REL_ALL, Rel, TIMEOUT, n, rel, released, released_apply, view};

use harness::{Harness, StepOutcome, mint_pair};
use uvr::ids::{OperationId, Slot};
use uvr::message::{Body, Message};
use uvr::observe::Diagnostic;
use uvr::progress::Status;
use uvr::replica::ViewChangeKnobs;
use uvr::wire::{Header, Tag};

const PAYLOAD: &[u8] = b"carried";

/// The receiver's assembled boot status.
#[rustfmt::skip]
#[derive(Clone, Copy)]
enum Boot { Normal, Rejoining }

const BOOT_ALL: [Boot; 2] = [Boot::Normal, Boot::Rejoining];

/// What the handler does with the case, named by an exhaustive match.
#[rustfmt::skip]
enum Route { Mismatch, StaleSlot, AdoptIdle, Commit, Fence }

/// The route per the ingress ruling, slot-drop-first, with the boot
/// fence's carve-out: a serving node drops a commit announcement whose
/// carried frontier sits at or below its committed frontier before the
/// ballot is read (the no-information announcement no longer publishes a
/// `None` outcome, it is a named drop), while a boot-fenced member keeps
/// the fence's own ingress and adopts the view on the equal-frontier
/// announcement, the genesis bootstrap's own vehicle.
#[rustfmt::skip]
fn route(boot: Boot, v: Rel, f: Rel) -> Route {
    match boot {
        Boot::Normal => match f {
            Rel::Less | Rel::Equal => Route::StaleSlot,
            Rel::Greater => match v {
                Rel::Less => Route::Mismatch,
                Rel::Equal => Route::Commit,
                Rel::Greater => Route::Fence,
            },
        },
        Boot::Rejoining => match (v, f) {
            (Rel::Less, _) => Route::Mismatch,
            (Rel::Greater, _) => Route::Mismatch,
            (Rel::Equal, Rel::Greater) => Route::Commit,
            (Rel::Equal, _) => Route::AdoptIdle,
        },
    }
}

/// A three-node cluster at view 1, the receiver holding slot 3 accepted but
/// uncommitted, assembled [`uvr::progress::Status::Normal`] or reopened fenced from a halt.
#[rustfmt::skip]
fn assembled(boot: Boot, op: OperationId) -> Harness {
    let knobs = ViewChangeKnobs { primary_timeout: TIMEOUT, view_change_budget: usize::MAX };
    let mut h = Harness::with_knobs(3, knobs);
    h.tick_all();
    h.deliver_all();
    for _ in 0..=TIMEOUT { h.tick(n(1)); }
    h.deliver_all();
    h.propose(n(1), op, PAYLOAD);
    h.deliver_to_matching(n(2), Tag::Prepare, Slot(3));
    if let Boot::Rejoining = boot {
        h.halt(n(2)); h.restart_with(n(2)).expect("the halt classifies clean");
    }
    h
}

#[rustfmt::skip]
fn run_case(boot: Boot, v: Rel, f: Rel) {
    let (system, identity) = mint_pair();
    let op = OperationId { msb: u64::try_from(system.get()).unwrap_or(1), lsb: u64::try_from(identity.0 & u64::MAX as u128).unwrap_or(1) | 1 };
    assert!(op.msb != 0 && op.lsb != 0, "the mint never draws zero");
    let mut h = assembled(boot, op);
    let receiver = n(2);
    let before = h.snapshot(receiver).expect("the receiver is live");
    let committed = before.committed;
    let header_view = view(rel(v, u64::from(before.view)) as u32);
    let sender = n(rel(v, 1) as u32);
    let frontier = Slot(rel(f, committed));
    let header = Header { tag: Tag::Commit, view: header_view, slot: frontier };
    let body = Body::Commit { committed: frontier };
    let outcome = h.inject(sender, receiver, Message { header, body });
    let diagnostic = h.diagnostic(receiver);
    let after = h.snapshot(receiver).expect("the receiver is live");
    assert!(h.fault_of(receiver).is_none() && h.check_safety().is_ok());
    let sent = released(&outcome);
    let published = matches!(outcome, StepOutcome::Published { .. });
    let mismatch = matches!(diagnostic, Some(Diagnostic::ViewMismatch { got, .. }) if got == header_view);
    let normal = Status::from_word(after.status) == Some(Status::Normal);
    match route(boot, v, f) {
        Route::Mismatch => {
            assert!(published && sent.is_empty() && mismatch, "{sent:?} {diagnostic:?}");
            assert_eq!(after.committed, committed, "a drop moves no frontier");
        }
        Route::StaleSlot => {
            // The ingress ruling's first law: the carried frontier sits at
            // or below the committed frontier, so the announcement drops
            // whole before its ballot is read and nothing moves.
            assert!(published && sent.is_empty(), "{sent:?} {diagnostic:?}");
            assert!(matches!(diagnostic, Some(Diagnostic::StaleSlot { slot, committed: at })
                if slot == frontier && at == Slot(committed)),
                "{diagnostic:?}");
            assert_eq!(after.committed, committed, "a drop moves no frontier");
            assert_eq!(after.accepted, before.accepted);
        }
        Route::AdoptIdle => {
            assert!(published && sent.is_empty(), "{sent:?}");
            assert!(normal, "the boot-fenced member adopts the legitimate stream's view");
            assert_eq!(after.committed, committed);
        }
        Route::Commit => {
            assert!(published);
            assert_eq!(after.committed, committed + 1, "the frontier advanced to the carried one");
            assert_eq!(sent.len(), 0, "the newly committed operation applies, it does not send");
            assert!(
                matches!(released_apply(&outcome), Some((Slot(3), id)) if id == op),
                "the Apply carries the minted identity: {outcome:?}"
            );
        }
        Route::Fence => {
            assert!(published && sent.len() == 3, "two fences and the fetch: {sent:?}");
            assert_eq!(Status::from_word(after.status), Some(Status::ViewChange));
            assert_eq!(after.view, before.view + 1);
            assert!(sent.iter().any(|(to, m)| *to == sender && m.header.tag == Tag::GetState
                && matches!(&m.body, Body::GetState { from: Slot(x) } if *x == 4)), "{sent:?}");
        }
    }
}

#[test]
fn exhaustive_commit_at_a_backup() {
    for boot in BOOT_ALL {
        for v in REL_ALL {
            for f in REL_ALL {
                run_case(boot, v, f);
            }
        }
    }
}
