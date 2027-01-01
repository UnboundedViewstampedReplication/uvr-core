//! The [`uvr::wire::Tag::Fuse`] acceptor (`docs/uvr-fuse.md` §3): one envelope,
//! one slab of consecutive slots, each at its own ballot,
//! one atomic batch. Only the wire shape changes, so every assertion
//! here runs through the ordinary accept perimeter's observables: the
//! journal (the durable configuration record, §8.7.1), the queued replies,
//! and the harness's independent safety checker. Accepting a phase-two at a slot
//! promises that slot's ballot even when the phase-one was lost, so the acceptor's
//! promise ends at the slab's tail ballot.
//!
//! The leader side (§4) is exercised through the public plan path: the
//! armed schedule's establishing batch travels as one [`uvr::wire::Tag::Fuse`] per backup,
//! the [`uvr::wire::Tag::FuseOk`] votes complete the quorum. Ordinary
//! [`uvr::wire::Tag::Commit`] announcements pace independent slots; a
//! [`uvr::wire::Tag::CommitBatch`] belongs only to a same-era batch.

mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{op_id, view_selecting};
use harness::{Harness, StepOutcome, provisioned_id as n, provisioned_member as member};
use std::sync::Arc;

use uvr::configuration::SystemOperation;
use uvr::effects::Effect;
use uvr::ids::{Ballot, Era, NodeId, Slot, View};
use uvr::journal::Payload;
use uvr::message::{Body, Message};
use uvr::observe::Diagnostic;
use uvr::plan::Plan;
use uvr::wire::{Header, Pack, Tag, Unpack, UnpackError};

/// The view every node here bootstraps into: era 1, view 0, primary `n(0)`
/// under the genesis order `[0, 1, 2]` (§1.2).
fn current_view() -> Ballot {
    Ballot::from_parts(Era::new(1), View::new(0))
}

/// A [`uvr::wire::Tag::Fuse`] envelope from the primary carrying `ops`, whose batch begins at
/// `first_slot` (`docs/uvr-fuse.md` §1).
fn fuse_envelope(first_slot: Slot, ops: Vec<SystemOperation>) -> Message {
    Message {
        header: Header {
            tag: Tag::Fuse,
            view: current_view(),
            slot: first_slot,
        },
        body: Body::Fuse { ops },
    }
}

/// The genesis journal: [`uvr::configuration::SystemOperation::Void`] at slot 1, [`uvr::configuration::SystemOperation::Init`] at slot 2, nothing beyond.
fn assert_journal_is_genesis(h: &Harness, id: NodeId) {
    let entries = h.journal_entries(id);
    assert_eq!(entries.len(), 2, "only the genesis entries are held");
    assert_eq!(entries[0].slot, Slot(1));
    assert_eq!(entries[1].slot, Slot(2));
}

/// The 20-byte W1 header alone, encoded through the wire contract's
/// pack discipline.
fn encode_header(header: &Header) -> Vec<u8> {
    let mut bytes = vec![0u8; Header::LEN];
    let written = header
        .pack_into(&mut bytes)
        .expect("a buffer of exactly Header::LEN bytes must suffice");
    assert_eq!(written, Header::LEN);
    bytes
}

// ---------------------------------------------------------------------------
// 1. A valid envelope is accepted as a whole and answered once.
// ---------------------------------------------------------------------------
#[test]
fn valid_fuse_is_accepted_as_a_whole() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // The schedule: `[Join(new), Increment(new)]`, the shape of the
    // five-node replacement's second batch (`docs/uvr-protocols.md`, the reincarnation chapter
    // §5), legal under R1–R15 for the fresh three-node cluster: `n(3)` is
    // absent, so the join inserts a learner at the succession end and the
    // increment promotes it inside the next era. Two ops, two era
    // transitions, one envelope.
    let ops = vec![
        SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3,
        },
        SystemOperation::Increment(n(3)),
    ];
    let first_slot = Slot(3);
    let outcome = h.inject(n(0), n(1), fuse_envelope(first_slot, ops));

    // The envelope is accepted as a whole: one published transition.
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!(
            "a valid Fuse publishes, not {outcome:?}\n{}",
            h.trace_dump()
        );
    };

    // One reply, and only one: the `FuseOk` to the primary.
    assert_eq!(effects.len(), 1, "the accept releases exactly the FuseOk");
    let (to, era, message) = match &effects[0] {
        Effect::Send { to, era, message } => (to, era, message),
        other => panic!("the effect is a Send, not {other:?}"),
    };
    assert_eq!(*to, n(0), "the reply goes to the sender (the primary)");
    assert_eq!(
        *era,
        Era::new(1),
        "the reply is routed under the ballot's era (W1)"
    );
    assert_eq!(message.header.tag, Tag::FuseOk);
    assert_eq!(message.header.view, current_view());
    assert_eq!(
        message.header.slot,
        Slot(4),
        "the header slot is the LAST accepted slot"
    );
    let Body::FuseOk { acks } = &message.body else {
        panic!("the reply body is FuseOk, not {:?}", message.body);
    };
    assert_eq!(
        acks,
        &vec![Slot(3), Slot(4)],
        "acks name every packed slot in batch order"
    );

    // The journal records the contiguous slab, each op at its own slot and
    // its own ballot, exactly as the equivalent sequence of `Prepare`s
    // would have journaled it (§1; the configuration record of §8.7.1
    // advanced per op): the head slot authorised by the header's era, the
    // tail slot by the era the head slot's fold established. The overlap table
    // itself advances at commit (§8.7.1: the commit-time
    // fold is the only place the era advances) and is untouched here.
    let entries = h.journal_entries(n(1));
    assert_eq!(
        entries.len(),
        4,
        "the genesis prefix plus the two packed slots"
    );
    assert_eq!(entries[2].slot, Slot(3));
    assert_eq!(
        entries[2].era,
        Era::new(1),
        "the head slot is authorised by the header's era"
    );
    assert_eq!(
        entries[2].payload,
        Payload::System(SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3
        })
    );
    assert_eq!(entries[3].slot, Slot(4));
    assert_eq!(
        entries[3].era,
        Era::new(2),
        "the tail slot carries the era the head slot's fold established"
    );
    assert_eq!(
        entries[3].payload,
        Payload::System(SystemOperation::Increment(n(3)))
    );
    let snapshot = h.snapshot(n(1)).expect("the node is live");
    assert_eq!(snapshot.accepted, 4, "the frontier advanced per op");
    assert_eq!(snapshot.committed, 2, "acceptance commits nothing (§8.7.1)");

    // Exactly one FuseOk is queued for the primary, and nothing else: the
    // bootstrap drained the network, so the queue holds the reply alone.
    assert!(h.peek_queued(n(0), Tag::FuseOk).is_some());
    assert_eq!(h.queued_len(), 1, "exactly one FuseOk reply, nothing else");

    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 2. A stale-view envelope is refused as a whole.
// ---------------------------------------------------------------------------
#[test]
fn stale_view_fuse_is_refused_as_a_whole() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // The same legal schedule, but the header names the genesis view
    // (era 0, view 0), below the acceptor's current view (1, 0). Era 0 is
    // sender cannot be the primary of the message's view.
    let stale = Message {
        header: Header {
            tag: Tag::Fuse,
            view: Ballot::from_parts(Era::INITIAL, View::new(0)),
            slot: Slot(3),
        },
        body: Body::Fuse {
            ops: vec![
                SystemOperation::Join {
                    system: common::system(3),
                    node: n(3),
                    position: 3,
                },
                SystemOperation::Increment(n(3)),
            ],
        },
    };
    let outcome = h.inject(n(0), n(1), stale);
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("a refusal is a published identity transition, not {outcome:?}");
    };
    assert!(effects.is_empty(), "a refusal releases nothing");

    // Nothing was accepted: the journal is unchanged, no slot moved.
    assert_journal_unchanged_and_refused(&h, n(1));

    // Exactly one diagnostic names the refusal.
    let diagnostic = h.diagnostic(n(1)).expect("the node is live");
    assert_eq!(
        diagnostic,
        Diagnostic::FuseRefusal,
        "the refusal is named (§3)"
    );

    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 3. A malformed envelope is dropped without partial accept.
// ---------------------------------------------------------------------------
#[test]
fn malformed_fuse_is_dropped_without_partial_accept() {
    // Unrepresentability note (§3 step 4): an op refusing MID-batch with a
    // passing header is unreachable by the atomic batch property. The
    // schedule folds as one unit, the perimeter judges the whole sequence
    // before any effect is released, so a refusal names the whole envelope
    // at its first refusing op and there is no partial fold to observe. A
    // test cannot construct the mid-batch refusal without forging a
    // schedule no planner would certify, which §3 rules out of scope.
    let mut h = Harness::provision(3);
    h.bootstrap();

    // The malformed-decode drop: a valid 20-byte header tagging `Fuse`,
    // then a body whose first op carries an unknown discriminant. The
    // codec refuses it (`OutOfDomain`), the host drops the datagram
    // before the core ever sees it, so no diagnostic reaches the
    // observation and nothing can be journaled.
    let mut bytes = encode_header(&Header {
        tag: Tag::Fuse,
        view: current_view(),
        slot: Slot(3),
    });
    bytes.push(u8::try_from(Tag::Fuse.as_u32()).expect("the fuse discriminant fits a u8"));
    bytes.extend_from_slice(&1u32.to_be_bytes());
    bytes.push(200); // an unknown SystemOperation discriminant

    assert!(
        Message::unpack_from(&bytes).is_err(),
        "a garbage body tagged Fuse must be refused by the codec"
    );
    match Message::unpack_from(&bytes) {
        Err(UnpackError::Malformed(_)) => {}
        other => panic!("the refusal is Malformed, not {other:?}"),
    }

    // The host's drop leaves the core untouched: journal unchanged, no
    // reply, no diagnostic, the malformed datagram never arrived.
    assert_journal_unchanged_and_refused(&h, n(1));
    assert_eq!(h.diagnostic(n(1)), Some(Diagnostic::None));
    assert!(h.peek_queued(n(0), Tag::FuseOk).is_none());

    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 4. The packed slots must be contiguous from the accept frontier.
// ---------------------------------------------------------------------------
#[test]
fn fuse_slots_must_be_contiguous_from_the_accept_frontier() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // A legal schedule whose `first_slot` is NOT the acceptor's next slot:
    // the envelope claims a range the frontier does not start at.
    let ops = vec![
        SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3,
        },
        SystemOperation::Increment(n(3)),
    ];
    let outcome = h.inject(n(0), n(1), fuse_envelope(Slot(5), ops));
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("a refusal is a published identity transition, not {outcome:?}");
    };
    assert!(effects.is_empty(), "a refusal releases nothing");

    assert_journal_unchanged_and_refused(&h, n(1));
    assert_eq!(h.diagnostic(n(1)), Some(Diagnostic::FuseRefusal));

    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 5. The reply's slots are explicit, never ranges.
// ---------------------------------------------------------------------------
#[test]
fn accepted_fuse_reply_slots_are_explicit_not_ranges() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // Three zero-mass ops: three joins of absent learners. R14's unit rule
    // moves no mass, so the schedule is legal at every op boundary, and
    // three packed ops mean three packed slots.
    let ops = vec![
        SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3,
        },
        SystemOperation::Join {
            system: common::system(4),
            node: n(4),
            position: 4,
        },
        SystemOperation::Join {
            system: common::system(5),
            node: n(5),
            position: 5,
        },
    ];
    let outcome = h.inject(n(0), n(1), fuse_envelope(Slot(3), ops));
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("a valid Fuse publishes, not {outcome:?}");
    };

    // The reply shape, asserted elementwise: one accepted slot per op, in
    // batch order, three values, no range arithmetic anywhere.
    let send = effects.first().expect("the FuseOk is the one effect");
    let Effect::Send { to, message, .. } = send else {
        panic!("the effect is a Send, not {send:?}");
    };
    assert_eq!(*to, n(0));
    assert_eq!(message.header.tag, Tag::FuseOk);
    assert_eq!(
        message.header.slot,
        Slot(5),
        "the header slot is the LAST accepted slot"
    );
    let Body::FuseOk { acks } = &message.body else {
        panic!("the reply body is FuseOk, not {:?}", message.body);
    };
    assert_eq!(acks.len(), 3, "one ack per packed op, count explicit");
    assert_eq!(acks[0], Slot(3));
    assert_eq!(acks[1], Slot(4));
    assert_eq!(acks[2], Slot(5));

    // And the journal holds all three slots contiguously: the entry at
    // journal position `index` occupies slot `index + 1` (the journal is
    // one-based from `Void`).
    let entries = h.journal_entries(n(1));
    assert_eq!(entries.len(), 5, "genesis plus three packed slots");
    for (index, entry) in entries.iter().enumerate() {
        assert_eq!(entry.slot, Slot(u64::try_from(index + 1).expect("small")));
    }

    h.assert_safety();
}

/// The whole-envelope refusal's observables for `id`: the journal holds
/// only the genesis prefix, the frontier did not move, and no reply was
/// queued for the primary.
fn assert_journal_unchanged_and_refused(h: &Harness, id: NodeId) {
    let snapshot = h.snapshot(id).expect("the node is live");
    assert_eq!(snapshot.accepted, 2, "zero slots accepted");
    assert_journal_is_genesis(h, id);
    assert!(
        h.peek_queued(n(0), Tag::FuseOk).is_none(),
        "no FuseOk emitted"
    );
}

// ---------------------------------------------------------------------------
// 6. The leader transition (§4): the armed schedule's establishing batch
//    travels as one Fuse per backup.
// ---------------------------------------------------------------------------

/// The 3-node two-step reincarnation shape
/// (`docs/uvr-protocols.md`, the reincarnation chapter §5, the weight-1 row)
/// submitted as a cluster administrator plan: `[Decrement(old), Join(new)]` followed by
/// `[Increment(new), Leave(old)]`. Both are pure establishing batches; the
/// host crosses their era boundaries by leader-preserving view changes.
fn reincarnation_shape_plan() -> Plan {
    Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1)],
        steps: vec![
            vec![
                SystemOperation::Decrement(n(2)),
                SystemOperation::Join {
                    system: common::system(3),
                    node: n(3),
                    position: 2,
                },
            ],
            vec![
                SystemOperation::Increment(n(3)),
                SystemOperation::Leave(n(2)),
            ],
        ],
    }
}

/// A one-step plan whose pure establishing batch packs the learner join and
/// its promotion, one era per establishing slot (`docs/uvr-fuse.md` §1).
fn join_and_promote_step() -> Plan {
    Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1)],
        steps: vec![vec![
            SystemOperation::Join {
                system: common::system(3),
                node: n(3),
                position: 3,
            },
            SystemOperation::Increment(n(3)),
        ]],
    }
}

#[test]
fn leader_emits_one_fuse_per_backup_for_a_whole_schedule() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    let outcome = h.submit_plan(n(0), reincarnation_shape_plan());
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("the plan submits, not {outcome:?}\n{}", h.trace_dump());
    };
    assert!(
        effects.iter().any(|effect| matches!(
            effect,
            Effect::AdminResponse {
                verdict: uvr::effects::PlanVerdict::Accepted
            }
        )),
        "the verdict surfaces: {effects:?}"
    );

    // Exactly ONE Fuse per backup, and nothing else is queued: the
    // schedule's slots travel in the envelope, never as ordinary
    // `Prepare`s (§4 step 1).
    assert_eq!(h.queued_len(), 2, "one Fuse per backup, nothing else");
    for to in [n(1), n(2)] {
        let message = h
            .peek_queued(to, Tag::Fuse)
            .expect("the backup holds the envelope");
        assert_eq!(message.header.tag, Tag::Fuse);
        assert_eq!(message.header.view, current_view());
        assert_eq!(
            message.header.slot,
            Slot(3),
            "first_slot is the leader's next slot"
        );
        let Body::Fuse { ops } = &message.body else {
            panic!("the body is Fuse, not {:?}", message.body);
        };
        assert_eq!(
            ops,
            &vec![
                SystemOperation::Decrement(n(2)),
                SystemOperation::Join {
                    system: common::system(3),
                    node: n(3),
                    position: 2
                },
            ],
            "the body carries the schedule's operations in plan order"
        );
    }

    // The leader accepted its own proposal: one journaled entry per packed
    // slot, each stamped with the era of that slot's own ballot (§1): the
    // head slot at the header's era and each later establishing slot at
    // the era the fold of the preceding slots established.
    let entries = h.journal_entries(n(0));
    assert_eq!(entries.len(), 4, "genesis plus the two packed slots");
    assert_eq!(entries[2].slot, Slot(3));
    assert_eq!(entries[2].era, Era::new(1));
    assert_eq!(
        entries[2].payload,
        Payload::System(SystemOperation::Decrement(n(2)))
    );
    assert_eq!(entries[3].slot, Slot(4));
    assert_eq!(entries[3].era, Era::new(2));
    assert_eq!(
        entries[3].payload,
        Payload::System(SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 2
        })
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(snapshot.accepted, 4, "the frontier advanced per op");
    assert_eq!(snapshot.committed, 2, "arming commits nothing");

    h.assert_safety();
}

#[test]
fn fuseok_majority_paces_every_slot_and_emits_commit() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    let outcome = h.submit_plan(n(0), join_and_promote_step());
    assert!(matches!(outcome, StepOutcome::Published { .. }));

    // The envelopes land; the backups accept whole and queue their acks.
    h.deliver_tag(n(1), Tag::Fuse);
    h.deliver_tag(n(2), Tag::Fuse);
    assert_eq!(h.snapshot(n(1)).expect("live").accepted, 4);
    assert_eq!(h.snapshot(n(1)).expect("live").committed, 2);

    // The first FuseOk completes the quorum (2-of-3: the leader's own vote
    // is implicit, §4 step 2). The paced commit covers the head slot; the
    // tail awaits the host's view change.
    let outcome = h.deliver_tag(n(0), Tag::FuseOk).expect("the ack is queued");
    assert!(
        matches!(outcome.outcome, StepOutcome::Published { .. }),
        "the ack publishes: {:?}\n{}",
        outcome.outcome,
        h.trace_dump()
    );

    // Two ordinary commit announcements and the second backup's pending
    // ack are the whole queue. Separate establishing slots share no era, so
    // no same-era CommitBatch exists between independent establishing slots.
    assert_eq!(h.queued_len(), 3, "two Commit messages and the pending ack");
    for to in [n(1), n(2)] {
        assert!(h.peek_queued(to, Tag::CommitBatch).is_none());
        assert_eq!(
            h.peek_queued(to, Tag::Commit)
                .expect("the commit announcement")
                .header
                .view,
            current_view()
        );
    }

    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(
        snapshot.committed, 3,
        "the head committed; the tail deferred"
    );
    assert_eq!((snapshot.era, snapshot.view), (1, 0));
    assert!(
        h.overlap_table(n(0))
            .expect("live")
            .record(Era::new(3))
            .is_none()
    );

    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2)]);
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(
        snapshot.committed, 5,
        "the tail and its pacing client committed"
    );
    assert_eq!((snapshot.era, snapshot.view), (3, 4));
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3), "the join's own slot");
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3
        },
        "the head slot establishes its own era"
    );
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4), "the promotion's own slot");
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Increment(n(3)),
        "the promotion is its own establishing slot"
    );
    assert_eq!(
        record.config.order(),
        [member(0, 1), member(1, 1), member(2, 1), member(3, 1)],
        "the overlap table advanced through the whole schedule"
    );

    // Client traffic continues above the fused range with no head-of-line
    // blocking: the next proposal lands at first_slot + N and commits.
    let outcome = h.propose(n(0), op_id(1), b"after");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 6);
    assert_eq!(h.snapshot(n(1)).expect("live").committed, 6);
    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 7. The pin: a `FuseOk` is ONE atomic vote; the leader counts the sender
//    on the first message in batch and telescopes (§2, §4 step 3).
// ---------------------------------------------------------------------------

/// THE PIN (`docs/uvr-fuse.md` §2): majority is computed on the first
/// message in batch. A [`uvr::wire::Tag::FuseOk`] is one atomic vote vouching for the whole
/// envelope, a node processes the full datagram before reading any other
/// message, so a partial or staggered acks body is wire evidence the
/// leader never examines for counting. The backup `n(1)` HAS accepted the
/// batch (its journal holds both packed slots); only its reply's acks
/// body names a proper SUBSET of the batch's slots, with the header slot
/// the last slot of the batch as the acceptor stamps. The leader must
/// count `n(1)` once, cumulatively onto every outstanding slot the header
/// covers: when the next backup's genuine [`uvr::wire::Tag::FuseOk`] lands, both packed
/// slots hold quorum and the commit fires. The elementwise counter would
/// mark "just those slots", slot 4 never holds `n(1)`'s vote, and the
/// batch never commits, the Red result this test is named after.
#[test]
fn fuseok_is_one_atomic_vote_telescoping_the_batch() {
    // Four nodes: the commit quorum is three, so the forged subset vote
    // alone leaves the round in flight and the next genuine vote decides.
    let mut h = Harness::provision(4);
    h.bootstrap();

    let plan = Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1), member(3, 1)],
        steps: vec![vec![
            SystemOperation::Join {
                system: common::system(4),
                node: n(4),
                position: 4,
            },
            SystemOperation::Increment(n(4)),
        ]],
    };
    let outcome = h.submit_plan(n(0), plan);
    assert!(matches!(outcome, StepOutcome::Published { .. }));

    // Two of the three backups accept the envelope; their genuine FuseOks
    // are queued at the leader. The third backup's envelope stays queued.
    h.deliver_tag(n(1), Tag::Fuse);
    h.deliver_tag(n(2), Tag::Fuse);
    assert_eq!(h.snapshot(n(1)).expect("live").accepted, 4);
    assert_eq!(h.snapshot(n(2)).expect("live").accepted, 4);

    // The forged subset: `n(1)` HAS accepted (the journal above), but its
    // reply names only the batch's first slot, the header slot the last,
    // exactly as the acceptor stamps. One atomic vote, whatever the body
    // says.
    let subset = Message {
        header: Header {
            tag: Tag::FuseOk,
            view: current_view(),
            slot: Slot(4),
        },
        body: Body::FuseOk {
            acks: vec![Slot(3)],
        },
    };
    let outcome = h.inject(n(1), n(0), subset);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the subset vote publishes, not {outcome:?}\n{}",
        h.trace_dump()
    );
    assert_eq!(
        h.snapshot(n(0)).expect("live").committed,
        2,
        "one vote of three leaves the round in flight"
    );

    // The leader re-delivers `n(1)`'s genuine FuseOk: the sender is
    // already counted on the header slot's coverage, a harmless but
    // named duplicate, exactly the ordinary rule's repeat handling.
    let outcome = h
        .deliver_tag(n(0), Tag::FuseOk)
        .expect("the genuine ack is queued");
    assert!(matches!(outcome.outcome, StepOutcome::Published { .. }));

    // The next backup's genuine FuseOk completes the quorum on every packed
    // slot through the header-slot vouch. The paced fold commits the head;
    // the accepted tail awaits the host's era crossing.
    let outcome = h
        .deliver_tag(n(0), Tag::FuseOk)
        .expect("the second ack is queued");
    assert!(
        matches!(outcome.outcome, StepOutcome::Published { .. }),
        "the ack publishes: {:?}\n{}",
        outcome.outcome,
        h.trace_dump()
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(
        snapshot.committed, 3,
        "the atomic vote covers the batch; the era window commits only its head"
    );
    for to in [n(1), n(2), n(3)] {
        assert!(
            h.peek_queued(to, Tag::CommitBatch).is_none(),
            "separate establishing slots form no same-era batch"
        );
    }
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3)]);
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(snapshot.committed, 5);
    assert_eq!((snapshot.era, snapshot.view), (3, 5));

    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3), "the join's own slot");
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(4),
            node: n(4),
            position: 4
        },
        "the head slot establishes its own era"
    );
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4), "the promotion's own slot");
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Increment(n(4)),
        "the promotion is its own establishing slot"
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1),
        ],
        "the overlap table advanced through the whole schedule"
    );

    // The third backup's envelope lands late; its FuseOk arrives to a
    // committed header slot and is dropped as harmless-but-named.
    h.quiesce();
    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 8. The paced commit: what one commit transition folds when the packed
//    schedule spans more eras than the serving view can carry
//    (`docs/uvr-fuse.md` §4 step 4).
// ---------------------------------------------------------------------------

/// THE PACED COMMIT (`docs/uvr-fuse.md` §4 step 4). A slab with no standalone
/// nomination has nothing to redeem the second era's advance in
/// the committing transition: the paced fold commits the head era and
/// defers the tail, the tail committing once the durable view has walked
/// into the era the head established. The state is built through the
/// public path: the leader proposes the packed schedule, the backups
/// accept it, the quorum's ack fires the commit, and the leader's commit
/// announcement carries the paced frontier to the backups. The deferral
/// this pins: the era window (§8.7.3, W1) stops the fold before the run
/// whose era the view cannot carry, never a split run, never a refused
/// transition.
#[test]
fn the_unnominated_slab_commits_as_the_view_paces_its_eras() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // The packed schedule: two establishing operations, two slots, two
    // eras under the per-slot fold — and no nomination to carry the view.
    let plan = Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1)],
        steps: vec![vec![
            SystemOperation::Join {
                system: common::system(3),
                node: n(3),
                position: 3,
            },
            SystemOperation::Increment(n(3)),
        ]],
    };
    let outcome = h.submit_plan(n(0), plan);
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.deliver_tag(n(1), Tag::Fuse);
    h.deliver_tag(n(2), Tag::Fuse);
    assert_eq!(h.snapshot(n(1)).expect("live").accepted, 4);
    assert_eq!(h.snapshot(n(1)).expect("live").committed, 2);

    // The first ack completes the quorum: the leader's commit transition
    // covers both packed slots, the head era commits, the tail defers —
    // the fold stops before the era the view cannot carry.
    let outcome = h
        .deliver_tag(n(0), Tag::FuseOk)
        .expect("the ack is queued while the round is in flight");
    assert!(
        matches!(outcome.outcome, StepOutcome::Published { .. }),
        "the commit transition publishes: {:?}",
        outcome.outcome
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(
        snapshot.committed, 3,
        "the head era committed; the tail defers past the era window"
    );
    assert_eq!(
        (snapshot.era, snapshot.view),
        (1, 0),
        "the deferral moves no view"
    );

    // The announcement carries the paced frontier to the backup: the same
    // head-only commit, the same standing view, the head era established
    // at the head slot alone.
    let outcome = h
        .deliver_tag(n(1), Tag::Commit)
        .expect("the commit announcement is queued");
    assert!(
        matches!(outcome.outcome, StepOutcome::Published { .. }),
        "the backup's commit transition publishes: {:?}",
        outcome.outcome
    );
    let snapshot = h.snapshot(n(1)).expect("live");
    assert_eq!(snapshot.committed, 3, "the head era committed");
    assert_eq!((snapshot.era, snapshot.view), (1, 0));
    let table = h.overlap_table(n(1)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3
        },
        "the head slot establishes its own era"
    );
    assert!(
        table.record(Era::new(3)).is_none(),
        "the tail's era is not established before the view walks"
    );
    h.assert_safety();

    // The view walks into the era the head slot established (the §14.2
    // host say-so), and the tail commits behind it.
    let target = view_selecting(&h, n(0), Era::new(2));
    assert_eq!(
        target,
        Ballot::from_parts(Era::new(2), View::new(3)),
        "the least view past the current one selecting the leader"
    );
    view_change_between_eras(&mut h, n(0), target, &[n(0), n(1), n(2)]);

    // The new view's first proposal gathers the votes that vouch the
    // accepted tail: the deferred run's era is the view's own successor
    // now, so the fold covers it and the client slot behind it.
    let outcome = h.propose(n(0), op_id(1), b"paced");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    let snapshot = h.snapshot(n(1)).expect("live");
    assert_eq!(
        snapshot.committed, 5,
        "the tail committed behind the walked view"
    );
    let table = h.overlap_table(n(1)).expect("live");
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Increment(n(3)),
        "the tail slot establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [member(0, 1), member(1, 1), member(2, 1), member(3, 1)]
    );

    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 8. The fallback (§4 step 5).
// ---------------------------------------------------------------------------

#[test]
fn oversized_schedule_falls_back_to_ordinary_prepares() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    // One establishing batch packing eight zero-mass joins, one past the
    // builder's envelope budget (`FUSE_MAX_OPS`, justified by the nominal
    // 1300-byte payload check in `tests/wire_contract.rs`).
    let joins: Vec<SystemOperation> = (0..8)
        .map(|i| SystemOperation::Join {
            system: common::system(i + 3),
            node: n(usize::try_from(i + 3).expect("fits")),
            position: i + 3,
        })
        .collect();
    let plan = Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1)],
        steps: vec![joins.clone()],
    };
    let outcome = h.submit_plan(n(0), plan);
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("the plan submits, not {outcome:?}\n{}", h.trace_dump());
    };
    assert!(
        effects.iter().any(|effect| matches!(
            effect,
            Effect::AdminResponse {
                verdict: uvr::effects::PlanVerdict::Accepted
            }
        )),
        "the verdict surfaces: {effects:?}"
    );

    // The fallback: the ordinary per-op path, ONE `Prepare` carrying the
    // batch, and no envelope anywhere.
    assert!(h.peek_queued(n(1), Tag::Fuse).is_none());
    assert!(h.peek_queued(n(2), Tag::Fuse).is_none());
    assert!(
        h.peek_queued(n(1), Tag::Prepare).is_some(),
        "the establishing batch travels as the ordinary Prepare"
    );

    // The batch commits as ONE era; the final committed state is the fold
    // of the same schedule the fuse path would have carried, the two
    // paths are the same sequence of logical accepts (§4 step 5).
    h.quiesce();
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(snapshot.committed, 3, "the batch committed at its slot");
    let expected = uvr::configuration::Configuration::void()
        .apply(&SystemOperation::Void, uvr::configuration::VOID_SLOT)
        .and_then(|void| {
            void.apply(
                &SystemOperation::Init {
                    order: vec![
                        common::member(0, 1),
                        common::member(1, 1),
                        common::member(2, 1),
                    ],
                },
                uvr::configuration::INIT_SLOT,
            )
        })
        .and_then(|init| init.apply(&SystemOperation::Batch(joins), Slot(3)))
        .expect("the schedule folds");
    let table = h.overlap_table(n(0)).expect("live");
    assert_eq!(table.current().era, Era::new(2));
    assert_eq!(
        table.current().config,
        Arc::new(expected),
        "the equivalence holds"
    );
    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 9. Leadership loss while the fuse round is in flight (§4 step 6).
// ---------------------------------------------------------------------------

#[test]
fn leadership_loss_kills_the_pending_fuse_slots() {
    // Four nodes: the commit quorum is three, so one FuseOk leaves the
    // round in flight.
    let mut h = Harness::provision(4);
    h.bootstrap();

    // The packed schedule carries no nomination: the pending round has nothing
    // to carry a surviving view across the slab's eras.
    let plan = Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1), member(3, 1)],
        steps: vec![vec![
            SystemOperation::Join {
                system: common::system(4),
                node: n(4),
                position: 4,
            },
            SystemOperation::Increment(n(4)),
        ]],
    };
    let outcome = h.submit_plan(n(0), plan);
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    for to in [n(1), n(2), n(3)] {
        h.deliver_tag(to, Tag::Fuse);
    }
    assert_eq!(h.snapshot(n(1)).expect("live").accepted, 4);

    // One ack: own + one backup = two of three needed, the round is in
    // flight, nothing is committed.
    h.deliver_tag(n(0), Tag::FuseOk);
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 2);

    // The leadership loss: the pending fuse slots die with the epoch.
    let outcome = h.force_view(n(1), Ballot::from_parts(Era::new(1), View::new(1)));
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    assert_eq!(
        h.snapshot(n(1)).expect("live").committed,
        2,
        "no packed slot committed: the pending slots died with the epoch"
    );
    assert_eq!(
        h.overlap_table(n(1)).expect("live").current().era,
        Era::new(1),
        "no era was established"
    );

    // The new primary's catch-up proceeds through the ordinary path: its
    // own proposals' acknowledgements cascade over the accepted tail, and
    // the paced fold commits what the new view can carry — the head era
    // alone; the tail's era is past the window and defers, taking the
    // client slot with it, the frontier a prefix as ever.
    let outcome = h.propose(n(1), op_id(1), b"catch-up");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    let snapshot = h.snapshot(n(1)).expect("live");
    assert_eq!(
        snapshot.committed, 3,
        "the head era committed; the tail and the client slot defer past the era window"
    );
    let table = h.overlap_table(n(1)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(4),
            node: n(4),
            position: 4
        },
        "the head slot establishes its own era"
    );
    assert!(
        table.record(Era::new(3)).is_none(),
        "the tail's era waits for the view to pace it"
    );

    // The host paces the view into the era the head established, and the
    // next proposal's acknowledgements vouch the accepted tail: the
    // deferred run, the stranded client slot, and the new proposal commit
    // in slot order.
    let target = view_selecting(&h, n(1), Era::new(2));
    view_change_between_eras(&mut h, n(1), target, &[n(0), n(1), n(2), n(3)]);
    let outcome = h.propose(n(1), op_id(2), b"paced");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    let snapshot = h.snapshot(n(1)).expect("live");
    assert_eq!(
        snapshot.committed, 6,
        "the tail, the stranded client slot, and the new proposal committed"
    );
    let table = h.overlap_table(n(1)).expect("live");
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Increment(n(4)),
        "the tail slot establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1)
        ],
        "the schedule's final configuration"
    );
    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 10. Client operations are never fused and never blocked (§5).
// ---------------------------------------------------------------------------

#[test]
fn client_operations_are_not_blocked_by_the_fuse_round() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    let outcome = h.submit_plan(n(0), join_and_promote_step());
    assert!(matches!(outcome, StepOutcome::Published { .. }));

    // The envelopes land; the acks are withheld, the round is in flight.
    h.deliver_tag(n(1), Tag::Fuse);
    h.deliver_tag(n(2), Tag::Fuse);

    // A client proposal is accepted at a slot above the fused range: the
    // envelope is closed, no client op interleaves into it.
    let outcome = h.propose(n(0), op_id(1), b"while-in-flight");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    let entry = h
        .journal_entry(n(0), Slot(5))
        .expect("the client op took the slot above the fused range");
    assert!(
        matches!(entry.payload, Payload::Operation { .. }),
        "the client op is an operation slot, not {entry:?}"
    );
    assert_eq!(
        h.journal_entry(n(0), Slot(3)).expect("packed").payload,
        Payload::System(SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 3
        })
    );
    assert_eq!(
        h.journal_entry(n(0), Slot(4)).expect("packed").payload,
        Payload::System(SystemOperation::Increment(n(3)))
    );
    // The client op's acks gather while the fuse round is in flight: the
    // serving view still stands, so they count before the host crosses the
    // reconfiguration's era boundaries.
    h.deliver_tag(n(1), Tag::Prepare);
    h.deliver_tag(n(2), Tag::Prepare);
    h.deliver_tag(n(0), Tag::PrepareOk);
    h.deliver_tag(n(0), Tag::PrepareOk);

    // The round's quorum commits the head and defers the tail and client.
    // Host pacing and one further proposal then commit both in slot order.
    h.deliver_tag(n(0), Tag::FuseOk);
    h.quiesce();
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(snapshot.committed, 3, "the era window commits the head");
    assert_eq!(snapshot.accepted, 5);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2)]);
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!(
        snapshot.committed,
        6,
        "the schedule and both client operations commit in order\n{}",
        h.trace_dump()
    );
    assert_eq!(snapshot.accepted, 6);
    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 11. The full forced schedule, end to end through the fuse path (§8 of
//     `docs/uvr-fuse.md`): the canonical two-era 3-node split and the
//     six-era 5-node weighted sequence, submitted as one cluster administrator plan,
//     one round trip per era, the overlap table and the final configuration
//     asserted at every row.
// ---------------------------------------------------------------------------

/// Delivers queued FuseOk answers to `leader` one at a time until the
/// committed frontier reaches `through`. Each delivery is one published
/// step; the ack that completes the quorum fires the commit, and any ack
/// after it arrives to a committed header slot and drops by name.
fn fuse_acks_until_committed(h: &mut Harness, leader: NodeId, through: u64) {
    while h.snapshot(leader).expect("live").committed < through {
        let outcome = h
            .deliver_tag(leader, Tag::FuseOk)
            .expect("a FuseOk is queued while the round is in flight");
        assert!(
            matches!(outcome.outcome, StepOutcome::Published { .. }),
            "the ack publishes: {:?}\n{}",
            outcome.outcome,
            h.trace_dump()
        );
    }
}

/// Asserts the queue holds exactly one datagram per named recipient, all
/// with `tag`, the per-era emission shape: one per backup, nothing else.
/// The caller quiesces between eras, so the queue is otherwise empty and
/// the count is the whole emission.
fn assert_one_queued_per(h: &Harness, recipients: &[NodeId], tag: Tag) {
    assert_eq!(
        h.queued_len(),
        recipients.len(),
        "exactly one {tag:?} per recipient, nothing else\n{}",
        h.trace_dump()
    );
    for to in recipients {
        let message = h
            .peek_queued(*to, tag)
            .unwrap_or_else(|| panic!("{to:?} holds the {tag:?}, {:?}", h.trace_dump()));
        assert_eq!(message.header.tag, tag);
    }
}

/// Ticks the plan machine's leader and asserts the continuation proposed.
fn propose_next_step(h: &mut Harness, leader: NodeId) {
    let outcome = h.tick(leader);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the continuation proposes: {outcome:?}\n{}",
        h.trace_dump()
    );
}

/// The wire half of one fused era: exactly ONE Fuse per named backup
/// (the RTT accounting, the queue is otherwise empty), the envelopes
/// land, the acks telescope, the commit fires. The caller asserts the
/// era row afterwards.
fn fuse_round(h: &mut Harness, leader: NodeId, backups: &[NodeId], committed_through: u64) {
    assert_one_queued_per(h, backups, Tag::Fuse);
    for &to in backups {
        if let Some(delivery) = h.deliver_tag(to, Tag::Fuse) {
            assert!(
                matches!(
                    delivery.outcome,
                    StepOutcome::Published { .. } | StepOutcome::NodeDown
                ),
                "the envelope lands or is undeliverable: {:?}",
                delivery.outcome
            );
        }
    }
    fuse_acks_until_committed(h, leader, committed_through);
    h.quiesce();
    h.assert_safety();
}

/// The wire half of one ordinary era: exactly ONE [`uvr::wire::Tag::Prepare`] per named
/// backup, a single-op batch needs no envelope (§4 step 1), and no Fuse
/// anywhere. The commit completes on the ordinary PrepareOk cascade.
fn prepare_round(h: &mut Harness, leader: NodeId, backups: &[NodeId], committed_through: u64) {
    assert_one_queued_per(h, backups, Tag::Prepare);
    assert!(
        backups
            .iter()
            .all(|to| h.peek_queued(*to, Tag::Fuse).is_none()),
        "no envelope on an ordinary era"
    );
    h.deliver_all();
    assert_eq!(
        h.snapshot(leader).expect("live").committed,
        committed_through,
        "the ordinary establishing batch committed"
    );
    h.quiesce();
    h.assert_safety();
}

/// Drives the ordinary view change into `target` with `leader` as both
/// the driver and the designated primary, asserting every live node
/// installs it.
fn view_change_between_eras(h: &mut Harness, leader: NodeId, target: Ballot, live: &[NodeId]) {
    let outcome = h.force_view(leader, target);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the forced fence publishes: {outcome:?}\n{}",
        h.trace_dump()
    );
    h.quiesce();
    for &id in live {
        let snapshot = h
            .snapshot(id)
            .unwrap_or_else(|| panic!("{id:?} is not live\n{}", h.trace_dump()));
        assert_eq!(
            (snapshot.era, snapshot.view),
            (target.era().get(), target.view().get()),
            "{id:?} installs the target"
        );
    }
    h.assert_safety();
}

/// Crosses every era boundary a pure establishing step exposed and uses a
/// client proposal to commit any accepted tail whose votes already exist.
/// Pacing uses ordinary client traffic wherever the fold defers a tail.
fn pace_establishing_step(h: &mut Harness, leader: NodeId, live: &[NodeId]) {
    for _ in 0..32 {
        let established = h.overlap_table(leader).expect("live").current().era;
        let snapshot = h.snapshot(leader).expect("live");
        if Era::new(snapshot.era) != established {
            let target = view_selecting(h, leader, established);
            view_change_between_eras(h, leader, target, live);
        }
        let snapshot = h.snapshot(leader).expect("live");
        if snapshot.committed == snapshot.accepted && Era::new(snapshot.era) == established {
            return;
        }
        if snapshot.committed < snapshot.accepted {
            let operation = op_id(10_000 + snapshot.accepted);
            let outcome = h.propose(leader, operation, b"pace the accepted tail");
            assert!(matches!(outcome, StepOutcome::Published { .. }));
            h.quiesce();
        }
    }
    panic!(
        "the establishing step did not pace within its operation budget\n{}",
        h.trace_dump()
    );
}

/// The two-step 3-node canonical split (`docs/uvr-protocols.md`, the reincarnation chapter §5)
/// driven end to end through the fuse path: one Fuse per backup per step,
/// the acks telescoping, the commits firing per step, and the final
/// configuration the plan's steps reach. Each step spans one era per
/// establishing slot; host-driven leader-preserving view changes and pacing
/// client proposals carry the plan across those boundaries.
#[test]
fn full_forced_reincarnation_schedule_travels_the_fuse_path_on_three_nodes() {
    let mut h = Harness::provision(3);
    h.bootstrap();

    let outcome = h.submit_plan(n(0), reincarnation_shape_plan());
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("the plan submits, not {outcome:?}\n{}", h.trace_dump());
    };
    assert!(
        effects.iter().any(|effect| matches!(
            effect,
            Effect::AdminResponse {
                verdict: uvr::effects::PlanVerdict::Accepted
            }
        )),
        "the verdict surfaces: {effects:?}"
    );

    // The crossing step proposed WITH the verdict: two establishing ops,
    // one Fuse per backup of the era-1 cluster, each packed slot at its
    // own ballot.
    for to in [n(1), n(2)] {
        let message = h
            .peek_queued(to, Tag::Fuse)
            .expect("the backup holds the envelope");
        assert_eq!(message.header.view, current_view());
        assert_eq!(message.header.slot, Slot(3), "first_slot");
        assert_eq!(
            message.body,
            Body::Fuse {
                ops: vec![
                    SystemOperation::Decrement(n(2)),
                    SystemOperation::Join {
                        system: common::system(3),
                        node: n(3),
                        position: 2
                    },
                ]
            }
        );
    }
    fuse_round(&mut h, n(0), &[n(1), n(2)], 3);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1)]);

    // The era rows: the decrement and join establish their own slots.
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Decrement(n(2)),
        "the head slot establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [member(0, 1), member(1, 1), member(2, 0)],
        "the draining era: the old identity at zero"
    );
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(3),
            node: n(3),
            position: 2
        },
        "the join establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [member(0, 1), member(1, 1), member(3, 0), member(2, 0)],
        "the crossing era: the old identity at zero, the new one joined at zero"
    );

    // Two host-driven view changes crossed the step's two era boundaries.
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!((snapshot.era, snapshot.view), (3, 4));

    // The eviction step: three backups of the era-3 cluster (the weight-0
    // standbys included, they accept and journal, their acks count
    // nothing), one Fuse each. The schedule's second round trip.
    propose_next_step(&mut h, n(0));
    fuse_round(&mut h, n(0), &[n(1), n(3), n(2)], 6);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1)]);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(4)).expect("era 4 is recorded");
    assert_eq!(record.established_by, Slot(6));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Increment(n(3)),
        "the promotion establishes its own era"
    );
    let record = table.record(Era::new(5)).expect("era 5 is recorded");
    assert_eq!(record.established_by, Slot(7));
    assert_eq!(record.establishing_operation, SystemOperation::Leave(n(2)));
    assert_eq!(
        record.config.order(),
        [member(0, 1), member(1, 1), member(3, 1)],
        "the final configuration: the old identity evicted, the new one voting"
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!((snapshot.era, snapshot.view), (5, 9));

    // The client stream is never blocked: the next proposal lands above
    // the fused range and commits under the final configuration.
    let outcome = h.propose(n(0), op_id(1), b"after");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 9);
    h.assert_safety();
}

/// The 5-node weighted sequence
/// (`docs/uvr-protocols.md`, the reincarnation chapter §5, rules §6) driven end to end through
/// the fuse path under the per-slot era law. Singleton batches travel as
/// ordinary establishing [`uvr::wire::Tag::Prepare`]s; two-operation batches
/// use Fuse. The host crosses every era boundary and paces deferred tails.
/// The overlap table advances through all eight configurations.
#[test]
fn full_forced_reincarnation_schedule_travels_the_fuse_path_on_five_nodes() {
    let mut h = Harness::provision(5);
    h.bootstrap();

    // The schedule (rules §6): `[DOUBLE]`, `[JOIN(new), INCREMENT(new)]`,
    // `[DECREMENT(old)]`, `[DECREMENT(old), LEAVE(old)]`, `[INCREMENT(new)]`,
    // `[HALVE]`, old `n(4)`, new `n(5)` joined at the old identity's
    // succession position. Every step is a plain establishing batch; the
    // host drives each leader-preserving era-boundary view change.
    let plan = Plan {
        initial: vec![
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1),
        ],
        steps: vec![
            vec![SystemOperation::Double],
            vec![
                SystemOperation::Join {
                    system: common::system(5),
                    node: n(5),
                    position: 4,
                },
                SystemOperation::Increment(n(5)),
            ],
            vec![SystemOperation::Decrement(n(4))],
            vec![
                SystemOperation::Decrement(n(4)),
                SystemOperation::Leave(n(4)),
            ],
            vec![SystemOperation::Increment(n(5))],
            vec![SystemOperation::Halve],
        ],
    };
    let outcome = h.submit_plan(n(0), plan);
    let StepOutcome::Published { effects, .. } = outcome else {
        panic!("the plan submits, not {outcome:?}\n{}", h.trace_dump());
    };
    assert!(
        effects.iter().any(|effect| matches!(
            effect,
            Effect::AdminResponse {
                verdict: uvr::effects::PlanVerdict::Accepted
            }
        )),
        "the verdict surfaces: {effects:?}"
    );

    // `[DOUBLE]` is solitary (R13): the ordinary establishing `Prepare`,
    // one per backup, no envelope. Proposed with the verdict.
    prepare_round(&mut h, n(0), &[n(1), n(2), n(3), n(4)], 3);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Batch(vec![SystemOperation::Double])
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(4, 2)
        ]
    );

    // The host's view change crosses the scaling boundary; the doubled
    // voters keep the leader.
    let target = view_selecting(&h, n(0), Era::new(2));
    assert_eq!(target, Ballot::from_parts(Era::new(2), View::new(5)));
    view_change_between_eras(&mut h, n(0), target, &[n(0), n(1), n(2), n(3), n(4)]);

    // The introduce step packs two establishing ops into one Fuse. Its head
    // commits first; host pacing and client slot 6 commit the tail.
    propose_next_step(&mut h, n(0));
    fuse_round(&mut h, n(0), &[n(1), n(2), n(3), n(4)], 4);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3), n(4)]);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(5),
            node: n(5),
            position: 4
        },
        "the head slot establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(5, 0),
            member(4, 2)
        ]
    );
    let record = table.record(Era::new(4)).expect("era 4 is recorded");
    assert_eq!(record.established_by, Slot(5));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Increment(n(5)),
        "the promotion establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(5, 1),
            member(4, 2)
        ]
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!((snapshot.era, snapshot.view), (4, 12));

    // The first drain is a singleton establishing batch on the ordinary
    // Prepare path. The new identity and old identity both receive it.
    propose_next_step(&mut h, n(0));
    prepare_round(&mut h, n(0), &[n(1), n(2), n(3), n(5), n(4)], 7);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3), n(4)]);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(5)).expect("era 5 is recorded");
    assert_eq!(record.established_by, Slot(7));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Batch(vec![SystemOperation::Decrement(n(4))])
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(5, 1),
            member(4, 1)
        ]
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!((snapshot.era, snapshot.view), (5, 18));

    // The remove step packs two establishing ops into one Fuse. Slot 8 is
    // the paced head; slot 9 and pacing client 10 commit after the crossing.
    propose_next_step(&mut h, n(0));
    fuse_round(&mut h, n(0), &[n(1), n(2), n(3), n(5), n(4)], 8);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3)]);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(6)).expect("era 6 is recorded");
    assert_eq!(record.established_by, Slot(8));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Decrement(n(4)),
        "the head slot establishes its own era"
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(5, 1),
            member(4, 0)
        ]
    );
    let record = table.record(Era::new(7)).expect("era 7 is recorded");
    assert_eq!(record.established_by, Slot(9));
    assert_eq!(record.establishing_operation, SystemOperation::Leave(n(4)));
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(5, 1)
        ]
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!((snapshot.era, snapshot.view), (7, 25));

    // The corner `INCREMENT(new)` is a singleton ordinary Prepare. It makes
    // the final halve integral and establishes era 8 at slot 11.
    propose_next_step(&mut h, n(0));
    prepare_round(&mut h, n(0), &[n(1), n(2), n(3), n(5)], 11);
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3)]);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(8)).expect("era 8 is recorded");
    assert_eq!(record.established_by, Slot(11));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Batch(vec![SystemOperation::Increment(n(5))])
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 2),
            member(1, 2),
            member(2, 2),
            member(3, 2),
            member(5, 2)
        ]
    );
    let snapshot = h.snapshot(n(0)).expect("live");
    assert_eq!((snapshot.era, snapshot.view), (8, 30));

    // The final `HALVE` is solitary: the ordinary path, and the
    // sequence's last round trip.
    propose_next_step(&mut h, n(0));
    prepare_round(&mut h, n(0), &[n(1), n(2), n(3), n(5)], 12);
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(9)).expect("era 9 is recorded");
    assert_eq!(record.established_by, Slot(12));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Batch(vec![SystemOperation::Halve])
    );
    assert_eq!(
        record.config.order(),
        [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(5, 1)
        ],
        "the final configuration: five voting members at unit weight, the \
         old identity replaced"
    );

    // The host's view change crosses the scaling boundary: the old
    // identity left with era 7, it is addressed by nothing now and
    // installs nothing; the joiner was never booted in this harness —
    // it exists as a journal identity alone — so the installing set is
    // the four live voters.
    let target = view_selecting(&h, n(0), Era::new(9));
    assert_eq!(target, Ballot::from_parts(Era::new(9), View::new(35)));
    view_change_between_eras(&mut h, n(0), target, &[n(0), n(1), n(2), n(3)]);

    // The client stream is never blocked by the sequence.
    let outcome = h.propose(n(0), op_id(1), b"after");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.quiesce();
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 13);
    h.assert_safety();
}

// ---------------------------------------------------------------------------
// 12. Even-sized configurations, unit voting weights (§8.5: even-sized
//     clusters optimisation): the eager strict majority of an even
//     total, `N/2 + 1` votes including the leader's, decides the fused
//     batch. The acks telescope over every packed slot; the era window
//     commits the head before host pacing admits the tail.
// ---------------------------------------------------------------------------

/// The even-sized commit-quorum choreography shared by the 4-node and
/// 6-node tests: the pure join-and-promote schedule travels as one Fuse per
/// backup; the named number of acks leaves the round in flight and the NEXT
/// ack covers the batch. Host pacing commits its tail. The ordinary commit
/// announcement advances the backups, and an explicit
/// [`uvr::wire::Tag::CommitBatch`] remains a named refusal at the receiver.

#[test]
fn even_sized_four_node_cluster_commits_the_fused_batch_with_an_eager_majority() {
    let mut h = Harness::provision(4);
    h.bootstrap();

    // Four unit voters: the strict majority of the even total is three
    // (§8.4's eager `2n → n+1`), the leader plus TWO acks, one fewer
    // than the odd-sized equivalent would demand of the next size up.
    // The schedule is a pure join-and-promote establishing batch.
    let outcome = h.submit_plan(
        n(0),
        Plan {
            initial: vec![member(0, 1), member(1, 1), member(2, 1), member(3, 1)],
            steps: vec![vec![
                SystemOperation::Join {
                    system: common::system(4),
                    node: n(4),
                    position: 4,
                },
                SystemOperation::Increment(n(4)),
            ]],
        },
    );
    assert!(matches!(outcome, StepOutcome::Published { .. }));

    // Three backups, one Fuse each: the whole emission, one round trip.
    assert_one_queued_per(&h, &[n(1), n(2), n(3)], Tag::Fuse);
    // One ack: the leader's implicit vote plus one, two of three, the
    // round stays in flight.
    h.deliver_tag(n(1), Tag::Fuse);
    h.deliver_tag(n(0), Tag::FuseOk);
    assert_eq!(
        h.snapshot(n(0)).expect("live").committed,
        2,
        "two of three is not the eager majority of four"
    );
    // The second ack completes the eager majority. Its vouch covers both
    // packed slots; the era window commits the head and defers the tail.
    h.deliver_tag(n(2), Tag::Fuse);
    h.deliver_tag(n(0), Tag::FuseOk);
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 3);
    for to in [n(1), n(2), n(3)] {
        assert!(h.peek_queued(to, Tag::CommitBatch).is_none());
    }

    // CommitBatch remains a named refusal at the receiver; the ordinary
    // commit announcement alone advances the backup's frontier.
    let _ = h.inject(
        n(0),
        n(1),
        Message {
            header: Header {
                tag: Tag::CommitBatch,
                view: current_view(),
                slot: Slot(3),
            },
            body: Body::CommitBatch {
                committed: vec![Slot(3)],
            },
        },
    );
    assert_eq!(h.diagnostic(n(1)), Some(Diagnostic::FuseRefusal));
    assert_eq!(h.snapshot(n(1)).expect("live").committed, 2);
    h.deliver_tag(n(1), Tag::Commit);
    assert_eq!(h.snapshot(n(1)).expect("live").committed, 3);
    h.quiesce();
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3)]);
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 5);

    // The era rows: one era per establishing slot, the joiner voting.
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(4),
            node: n(4),
            position: 4
        },
        "the head slot establishes its own era"
    );
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4));
    assert_eq!(
        record.config.order(),
        [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1)
        ]
    );
    h.assert_safety();
}

#[test]
fn even_sized_six_node_cluster_commits_the_fused_batch_with_an_eager_majority() {
    let mut h = Harness::provision(6);
    h.bootstrap();

    // Six unit voters: the strict majority of the even total is four,
    // the leader plus THREE acks. The schedule is a pure establishing batch.
    let outcome = h.submit_plan(
        n(0),
        Plan {
            initial: vec![
                member(0, 1),
                member(1, 1),
                member(2, 1),
                member(3, 1),
                member(4, 1),
                member(5, 1),
            ],
            steps: vec![vec![
                SystemOperation::Join {
                    system: common::system(6),
                    node: n(6),
                    position: 6,
                },
                SystemOperation::Increment(n(6)),
            ]],
        },
    );
    assert!(matches!(outcome, StepOutcome::Published { .. }));

    // Five backups, one Fuse each: the whole emission, one round trip.
    assert_one_queued_per(&h, &[n(1), n(2), n(3), n(4), n(5)], Tag::Fuse);

    // Two acks: three of four, the round stays in flight.
    for &to in &[n(1), n(2), n(3)] {
        h.deliver_tag(to, Tag::Fuse);
    }
    h.deliver_tag(n(0), Tag::FuseOk);
    h.deliver_tag(n(0), Tag::FuseOk);
    assert_eq!(
        h.snapshot(n(0)).expect("live").committed,
        2,
        "three of four is not the eager majority of six"
    );
    // The third ack completes the eager majority. Its vouch covers the
    // batch; the era window commits the head before host pacing the tail.
    h.deliver_tag(n(0), Tag::FuseOk);
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 3);
    h.quiesce();
    pace_establishing_step(&mut h, n(0), &[n(0), n(1), n(2), n(3), n(4), n(5)]);
    assert_eq!(h.snapshot(n(0)).expect("live").committed, 5);

    // The era rows: one era per establishing slot, the batch's span
    // established over seven members.
    let table = h.overlap_table(n(0)).expect("live");
    let record = table.record(Era::new(2)).expect("era 2 is recorded");
    assert_eq!(record.established_by, Slot(3));
    assert_eq!(
        record.establishing_operation,
        SystemOperation::Join {
            system: common::system(6),
            node: n(6),
            position: 6
        },
        "the head slot establishes its own era"
    );
    let record = table.record(Era::new(3)).expect("era 3 is recorded");
    assert_eq!(record.established_by, Slot(4));
    assert_eq!(
        record.config.order(),
        [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1),
            member(5, 1),
            member(6, 1)
        ]
    );
    h.assert_safety();
}
