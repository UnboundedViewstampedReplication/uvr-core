//! Exhaustive per-message properties: the `Reincarnation` announcement the
//! leader acts on (`docs/uvr-protocols.md`, the reincarnation chapter §4, §7).
//!
//! One message over the cross product of the dimensions the handler branches
//! on: the receiver's role (only the leader drives the forced sequence), the
//! sender against the pair the announcement names (a forgery drops), the
//! announced pair's distinctness, and the past-life prepared frontier against
//! the leader's committed frontier (the immediate ack's extent). Exhaustive
//! by construction under the host obligations: the identity law (universally
//! unique, durable before emission and never recycled, so the minted old and
//! new identities name a pair no lawful life has held, and the mint check at
//! the flow's end verifies the halves never moved, reverted or read as zero),
//! the boot-gate marker states (the receiver was never halted, so it holds
//! its assembled [`uvr::progress::Status::Normal`] life), and the quorum gate fixed at construction
//! (Q1). Every node that hears the announcement records the sender as a
//! gossip witness, whatever its own transition's outcome.

#[path = "harness/mod.rs"]
mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{REL_ALL, Rel, assembled, n, rel, released};

use harness::{StepOutcome, mint_pair};
use uvr::ids::{Ballot, Era, NodeId, Slot, View};
use uvr::message::{Body, Message};
use uvr::observe::Diagnostic;
use uvr::wire::{Header, Tag};

/// The receiver's role against the current view's primary.
#[rustfmt::skip]
#[derive(Clone, Copy)]
enum Role { Leader, Backup }

const ROLE_ALL: [Role; 2] = [Role::Leader, Role::Backup];

/// The sender against the pair the announcement names.
#[rustfmt::skip]
#[derive(Clone, Copy)]
enum Sender { Matches, Mismatch }

const SENDER_ALL: [Sender; 2] = [Sender::Matches, Sender::Mismatch];

/// Whether the announced pair is distinct.
#[rustfmt::skip]
#[derive(Clone, Copy)]
enum Pair { Distinct, Same }

const PAIR_ALL: [Pair; 2] = [Pair::Distinct, Pair::Same];

/// What the handler does with the case, named by an exhaustive match.
#[rustfmt::skip]
enum Route { Refused, Armed { push: bool } }

#[rustfmt::skip]
fn route(role: Role, sender: Sender, pair: Pair, r: Rel) -> Route {
    match role {
        Role::Backup => Route::Refused,
        Role::Leader => match sender {
            Sender::Mismatch => Route::Refused,
            Sender::Matches => match pair {
                Pair::Same => Route::Refused,
                Pair::Distinct => match r {
                    Rel::Less => Route::Armed { push: true },
                    _ => Route::Armed { push: false },
                },
            },
        },
    }
}

/// A three-node cluster at view 1, every node [`uvr::progress::Status::Normal`].
#[rustfmt::skip]
fn run_case(role: Role, sender: Sender, pair: Pair, r: Rel) {
    let mut h = assembled();
    let receiver = match role { Role::Leader => n(1), Role::Backup => n(2) };
    // The announcement names the receiver's own member association: the
    // host identifier the committed configuration carries and the
    // identity it currently holds. The leader validates both against that
    // committed membership, so a randomised pair would be refused for the
    // wrong reason and exercise nothing.
    let old_system = h.system_of(receiver).expect("the receiver names a system");
    let old = receiver;
    let (_new_system, new_identity) = mint_pair();
    let mut new = new_identity;
    if new == old {
        // Two draws can land on one identity in one clock tick; a distinct
        // draw separates them.
        new = NodeId(new.0 ^ (1u128 << 127));
    }
    if let Pair::Same = pair { new = old; }
    assert!(old.is_lawful() && new.is_lawful(), "the mint draws strictly inside");
    let before = h.snapshot(receiver).expect("the receiver is live");
    let header_view = Ballot::from_parts(Era::new(before.era), View::new(before.view));
    // A mismatched sender must be demonstrably some other identity: the
    // clock-seeded mint can repeat inside one nanosecond, so the wrong
    // sender is derived from the announced identity rather than drawn.
    let announced = match sender {
        Sender::Matches => new,
        Sender::Mismatch => NodeId(new.0.wrapping_add(1).max(1)),
    };
    let prepared = Slot(rel(r, before.committed));
    let header = Header { tag: Tag::Reincarnation, view: header_view, slot: Slot::NONE };
    let body = Body::Reincarnation { system: old_system, old: Some(old), new, committed: Slot(2), prepared };
    let outcome = h.inject(announced, receiver, Message { header, body });
    let diagnostic = h.diagnostic(receiver);
    let after = h.snapshot(receiver).expect("the receiver is live");
    assert!(h.fault_of(receiver).is_none() && h.check_safety().is_ok());
    let sent = released(&outcome);
    let published = matches!(outcome, StepOutcome::Published { .. });
    // The gossip-witness list never names a voter: a sender that already
    // holds voting weight is listening, not joining.
    let voter = h
        .overlap_table(receiver)
        .expect("the receiver is live")
        .current()
        .config
        .weight_of(announced)
        .is_some_and(|weight| weight.0 >= 1);
    assert_eq!(
        h.witnesses(receiver).contains(&announced),
        !voter,
        "every node that hears a joining announcement records the sender"
    );
    match route(role, sender, pair, r) {
        Route::Refused => {
            assert!(published && sent.is_empty(), "a refused announcement emits nothing: {sent:?}");
            let named = matches!(diagnostic, Some(Diagnostic::ReincarnationRefused { sender: x, .. })
                if x == announced);
            assert!(named, "{diagnostic:?}");
            assert_eq!(after.committed, before.committed, "the machine never armed");
        }
        Route::Armed { push } => {
            assert!(published, "the armed sequence publishes: {outcome:?}");
            assert!(matches!(diagnostic, Some(Diagnostic::None)), "{diagnostic:?}");
            let expected = if push { 4 } else { 3 };
            assert_eq!(sent.len(), expected, "{sent:?}");
            if push {
                assert!(sent[0].0 == new && sent[0].1.header.tag == Tag::NewState
                    && sent[0].1.header.view == header_view,
                    "the immediate ack precedes the first step: {sent:?}");
            }
            assert!(sent.iter().any(|(to, m)| *to == new && m.header.tag == Tag::Prepare),
                "the memo stream's first beat rides the establishing prepare: {sent:?}");
            assert_eq!(after.accepted, 3, "the first forced step is proposed");
            let held = h.journal_entry(receiver, Slot(3)).expect("the entry is journaled");
            let joins = matches!(&held.payload, uvr::journal::Payload::System(
                uvr::configuration::SystemOperation::Batch(ops))
                if ops.iter().any(|op| matches!(op,
                    uvr::configuration::SystemOperation::Join { node, .. } if *node == new)));
            assert!(joins, "the joining identity joins at weight zero: {:?}", held.payload);
        }
    }
}

#[test]
fn exhaustive_reincarnation_at_a_node() {
    for role in ROLE_ALL {
        for sender in SENDER_ALL {
            for pair in PAIR_ALL {
                for r in REL_ALL {
                    run_case(role, sender, pair, r);
                }
            }
        }
    }
}
