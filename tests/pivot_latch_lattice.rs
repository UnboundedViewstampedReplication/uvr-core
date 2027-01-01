//! The pivot-latch lattice: the property layer's coverage of the leader's
//! `PlannedOverlap` evidence collection (§8.7.7 steps 4 to 6), the tracked
//! state inside the leading role that `docs/testing.md` names as the
//! pivot-latch property gap.
//!
//! The style is the trex-java relational-enum lattice, not a value
//! generator: no proptest, no randomness, no shrinking, nothing pruned.
//! The axes are the guard relations of `plan_planned_evidence` itself,
//! materialised as anchors around one arming state, and the whole
//! cross-product runs as a single `#[test]` with plain for-loops: the
//! guards fast-filter the junk, and dropping is doing nothing.
//!
//! The licence chain is explicit: the exhaustive shield
//! (`tests/exhaustive_backdown.rs`, #205 backing down, #206 the ingress
//! ratchet) has already proved that everything the alphabet omits (a
//! lower ballot, a foreign sender, an unsolicited answer, a malformed
//! suffix) is dropped by name and moves nothing. That proof is what
//! licenses the small alphabet here; the fence arm below re-states the
//! machine's collapse at this layer because a latch that dies
//! mid-collection is this machine's own property, not only the shield's.
//!
//! The arming state, rigged through the public interface only: a fresh
//! identity provisions at the unit weight §8.7.2 fixes for every
//! founding member, promotes itself to the primary of `(1, 0)`, and
//! commits the establishing `Increment(n0)` at slot 3 through a raise
//! pivot. Completing that pivot's planned latch enters era 2 with `n0`
//! at weight 2. The leader then proposes the establishing `Increment(n1)`
//! at slot 4 with the target pivot of the era's two tight quorums
//! (§8.7.6: `qI` a view-change quorum under `config(e+1)`, where the
//! operation raises `n1` to weight 2, `qII` a commit quorum under
//! `config(e)`, the intersection exactly `n0`), and the `qII` commit folds
//! era 3 and solicits planned evidence from `qI − {L}`. The quorum object
//! is swapped per cluster size, the owner's 3 to 6 sweep, and the
//! fixtures journal on a `SegmentedBlackboard`, the reference blackboard
//! fulfilment of the `Journal` contract.
//!
//! The latch law under test, per case: snapshot before, deliver, snapshot
//! after. The quorum completes iff every `qI` member has answered at
//! least once, at any slot, in any order; duplicates are no-ops; only
//! `qI` members count; and the switch (the casting vote plus
//! `StartView(v')`, §8.7.7 step 5's ONE published transition) appears
//! exactly once, on the completing answer, never before.
//!
//! The axes, per cluster size `N` with `k = |qI − {L}|` answerers:
//!
//! - the ordering axis: every permutation of the answerers (`k!`);
//! - the frontier axis: each answer's reported accepted frontier sits
//!   behind, at, one past, or a gap past the leader's committed frontier
//!   (§8.7.7: one answer from each at ANY slot, they cannot unpromise),
//!   crossed per answerer (`4^k`);
//! - the duplicate axis: whether the first answer is retransmitted
//!   immediately after it is collected (2); every completed case
//!   additionally delivers a retransmission of the completing answer
//!   past the switch;
//! - the fence axis: a higher-ballot fence vote from the very member
//!   whose answer the latch was next waiting on, delivered instead of
//!   that answer at every position short of completion, or never
//!   (`k + 1`);
//! - the intruder axis: a planned answer from each `qII`-only member,
//!   the commit vote set, delivered before any real answer (one per
//!   distinct intruder plus none; the membership guard is per-delivery
//!   and position-free, so one materialisation pins it).
//!
//! ```text
//! size | qI − {L}  | qII − {L}  | k | k! | 4^k | dup | fence | intruder | cases
//! -----+-----------+------------+---+----+-----+-----+-------+----------+------
//!   3  | n2        | n1         | 1 |  1 |   4 |  2  |   2   |    2     |    32
//!   4  | n2, n3    | n1         | 2 |  2 |  16 |  2  |   3   |    2     |   384
//!   5  | n3, n4    | n1, n2     | 2 |  2 |  16 |  2  |   3   |    3     |   576
//!   6  | n3, n4, n5 | n1, n2     | 3 |  6 |  64 |  2  |   4   |    3     |  9216
//! ```
//!
//! 10208 cases in all. The raise cycle is fixed setup, not a lattice
//! axis. Under its reached `config(e)`, `n0` weighs 2 and `Increment(n1)`
//! raises the total from `N + 1` to `N + 2`; the target pivot therefore
//! seats `ceil(N/2) - 1` non-leaders in `qII` and the remaining
//! `floor(N/2)` in `qI`. Each set weighs exactly its era's threshold,
//! every vote in it is needed, and the two intersect in `n0` alone.
//!
//! What each arm asserts, and the reason it can fail:
//!
//! 1. the quorum arm: the switch publishes on exactly the delivery whose
//!    sender is the last first-answerer of `qI − {L}`, and no earlier
//!    delivery moves the view. Fails if the latch counts deliveries
//!    instead of distinct senders, or completes early or never;
//! 2. the duplicate arm: a retransmission mid-collection and a
//!    retransmission past the switch both leave the published state
//!    byte-identical and never complete or re-announce. Fails if a
//!    duplicate re-counts its sender or re-fires the transition;
//! 3. the frontier arm: answers behind, at, contiguous with, or gapped
//!    past the committed frontier count equally. Fails if the latch keys
//!    on the reported frontier or the suffix instead of the sender;
//! 4. the intruder arm: a `qII`-only member's planned answer is refused
//!    `EvidenceNotCollected` and moves nothing. Fails if the latch counts
//!    a sender outside the vote set the pivot fixed;
//! 5. the fence arm: a higher-ballot fence mid-collection collapses the
//!    machine (`PlannedOverlapUpdate::Clear`, the volatile latch dies in
//!    one transition): the node enters `ViewChange` at the fence ballot,
//!    no switch ever publishes, and every later answer is refused
//!    `StaleEvidence` with the state unchanged. Fails if any lattice of
//!    the machine survives the fence. The fence rides a `StartViewChange`
//!    vote, the view-change class, which the ingress ruling
//!    (`src/ingress-policy.rs`) deliberately does not cover: the content
//!    class's slot law stops a higher ballot only at or below the
//!    committed frontier, and this arm's fence is above it, so the
//!    collapse the arm pins is the ruling's own Promise arm, unchanged
//!    by slot-drop-first;
//! 6. the exactly-once arm: the completing delivery's whole publication
//!    is one `StartView(v')` per non-leader member of config(e+1),
//!    routed under the successor era, and no second round ever exists.

#[path = "common/mod.rs"]
mod common;

use common::{TIMEOUT, member, n, op_id, system};

use std::iter::once;

use uvr::configuration::{Configuration, Member, SystemOperation};
use uvr::effects::{Effect, Stability};
use uvr::ids::{Ballot, Era, NodeId, Slot, Tick, View};
use uvr::journal::{Journal, JournalView, LogEntry, Payload, SegmentedBlackboard};
use uvr::message::{Body, EraProof, EvidenceKind, Message};
use uvr::observe::Diagnostic;
use uvr::progress::{ProgressSnapshot, Status};
use uvr::replica::{Input, Pivot, PublishOutcome, Replica, TimedInput, ViewChangeKnobs};
use uvr::wire::{Header, Tag};

/// The slot of the fixed weight-raising operation: genesis occupies slots
/// 1 and 2, `Increment(n0)` lands at slot 3, and the target establishing
/// `Increment(n1)` lands at slot 4.
const RAISE: u64 = 3;
const ESTABLISHING: u64 = 4;

/// The payload every fabricated answer entry carries.
const PAYLOAD: &[u8] = b"latch";

/// The suspicion knobs of every fixture: a voting member fences after
/// more than [`TIMEOUT`] ticks of primary silence (S4). No case delivers
/// a tick, so the suspicion never fires inside a case.
#[rustfmt::skip]
const KNOBS: ViewChangeKnobs = ViewChangeKnobs { primary_timeout: TIMEOUT, view_change_budget: usize::MAX };

/// The host tick of a case's first delivery, past every fixture's arming
/// ticks: a peer input never drives the suspicion machinery.
const CASE_TICK: u64 = 100;

/// The lattice's documented extent, cross-checked by the test itself so
/// the table above and the enumeration cannot drift apart.
const CASES: u64 = 10_208;

type TestReplica = Replica<SegmentedBlackboard>;

// ---------------------------------------------------------------------------
// The rigged quorum: the quorum object swapped per cluster size, 3 to 6.
// ---------------------------------------------------------------------------

/// The raise cycle's answerer count `k = |qI − {L}|`. Genesis is unit
/// weight, so `Increment(n0)` makes `qI = {n0, n1, …, nk}` weigh `k + 2`
/// under `config(e+1)` and `qII = {n0} ∪ {n(k+1), …}` weigh `N − k`
/// under `config(e)`. The strict-majority thresholds meet at
/// `k = ceil(N/2) - 1`; the non-leaders not in `qI` form `qII − {L}`.
const fn raise_answerer_count(size: u32) -> u32 {
    size.div_ceil(2) - 1
}

/// The raise cycle's `qII − {L}`: the non-leaders outside its answerers.
fn raise_qii_extras(size: u32) -> Vec<NodeId> {
    ((raise_answerer_count(size) + 1)..size).map(n).collect()
}

/// The raise cycle's `qI − {L}`: the first answerers after the leader.
fn raise_qi_minus_leader(size: u32) -> Vec<NodeId> {
    (1..=raise_answerer_count(size)).map(n).collect()
}

/// The target cycle's answerer count `k = |qI − {L}|`. The raise cycle
/// has made `n0` weight 2, so `Increment(n1)` leaves `config(e)` at total
/// `N + 1` and `config(e+1)` at total `N + 2`. Seating
/// `ceil(N/2) - 1` non-leaders in `qII` makes its weight exactly
/// `floor((N + 1)/2) + 1`; the remaining `floor(N/2)` non-leaders in `qI`
/// make its weight exactly `floor((N + 2)/2) + 1`.
const fn answerer_count(size: u32) -> u32 {
    size / 2
}

/// The target cycle's `qII − {L}`: the first non-leaders after `n0`.
fn qii_extras(size: u32) -> Vec<NodeId> {
    (1..=(size.div_ceil(2) - 1)).map(n).collect()
}

/// The target cycle's `qI − {L}`: every non-leader outside `qII − {L}`.
fn qi_minus_leader(size: u32) -> Vec<NodeId> {
    (size.div_ceil(2)..size).map(n).collect()
}

// The test-side stand-in for the Planner (`docs/planner-protocol.md`): the
/// nomination the plan carries for `op` at the replica's committed
/// configuration and serving view, the least positive offset whose view
/// re-elects the serving leader under the configuration the operation
/// reaches. The replica core computes none of it (`docs/architecture.md` Q3).
fn nomination_for(r: &TestReplica, op: &SystemOperation) -> (View, u32) {
    let progress = r.progress();
    let table = uvr::configuration::OverlapTable::clone(progress.config());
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

/// The fixed raise cycle's pivot: its intersection is exactly the leader
/// `n0`, `qI` is a view-change quorum under the configuration that raises
/// `n0` to weight 2, and `qII` is a commit quorum under unit genesis.
fn raise_pivot_of(size: u32) -> Pivot {
    let mut q_i = vec![n(0)];
    q_i.extend(raise_qi_minus_leader(size));
    let mut q_ii = vec![n(0)];
    q_ii.extend(raise_qii_extras(size));
    Pivot { q_i, q_ii }
}

/// The target cycle's pivot: its intersection is exactly the leader `n0`,
/// `qI` is a view-change quorum under the configuration that raises `n1`
/// to weight 2, and `qII` is a commit quorum under the raised order.
fn pivot_of(size: u32) -> Pivot {
    let mut q_i = vec![n(0)];
    q_i.extend(qi_minus_leader(size));
    let mut q_ii = vec![n(0)];
    q_ii.extend(qii_extras(size));
    Pivot { q_i, q_ii }
}

/// The era-1 membership order: every founding member at the unit weight
/// §8.7.2 fixes for genesis, `n0` first in succession. The fixed raise
/// cycle reaches `n0` weight 2 through the supported alphabet before the
/// target pivot is formed.
fn order_of(size: u32) -> Vec<Member> {
    (0..size).map(|id| member(id, 1)).collect()
}

/// The non-leader members of config(e+1): the announcement round's
/// recipients.
fn others(size: u32) -> Vec<NodeId> {
    (1..size).map(n).collect()
}

/// Whether two node lists hold the same set: identities are opaque and
/// carry no order, so an answer set is never compared by position.
fn same_set(a: &[NodeId], b: &[NodeId]) -> bool {
    a.len() == b.len() && a.iter().all(|node| b.contains(node))
}

/// Both pivot legs are tight in their own era, and the leader is their
/// only shared member. The arithmetic is checked before the lattice runs.
fn assert_pivot_weights(current: &Configuration, next: &Configuration, pivot: &Pivot) {
    let shared: Vec<NodeId> = pivot
        .q_i
        .iter()
        .copied()
        .filter(|node| pivot.q_ii.contains(node))
        .collect();
    assert_eq!(
        shared,
        vec![n(0)],
        "the pivot intersects only at its leader"
    );
    assert_eq!(
        next.weight_of_set(&pivot.q_i),
        Some(next.total() / 2 + 1),
        "qI weighs exactly the successor era's threshold"
    );
    assert_eq!(
        current.weight_of_set(&pivot.q_ii),
        Some(current.total() / 2 + 1),
        "qII weighs exactly the current era's threshold"
    );
}

/// The fixed two-cycle setup and the target lattice's exact geometry.
/// This runs once per cluster size before any case is enumerated.
fn assert_arming_geometry(size: u32, expected_cases: u64) {
    let genesis = Configuration::void()
        .apply(
            &SystemOperation::Init {
                order: order_of(size),
            },
            Slot(2),
        )
        .expect("unit genesis is legal");
    let raised = genesis
        .apply(&SystemOperation::Increment(n(0)), Slot(RAISE))
        .expect("the raise is legal");
    let target = raised
        .apply(&SystemOperation::Increment(n(1)), Slot(ESTABLISHING))
        .expect("the target operation is legal");
    assert_eq!(raised.weight_of(n(0)).map(|weight| weight.0), Some(2));
    assert_eq!(target.weight_of(n(1)).map(|weight| weight.0), Some(2));
    assert_eq!(raised.era(), Era::new(2));
    assert_eq!(target.era(), Era::new(3));

    let (expected_raise_qi, expected_raise_qii) = match size {
        3 => (vec![n(1)], vec![n(2)]),
        4 => (vec![n(1)], vec![n(2), n(3)]),
        5 => (vec![n(1), n(2)], vec![n(3), n(4)]),
        6 => (vec![n(1), n(2)], vec![n(3), n(4), n(5)]),
        other => panic!("unexpected cluster size {other}"),
    };
    let (expected_target_qi, expected_target_qii) = match size {
        3 => (vec![n(2)], vec![n(1)]),
        4 => (vec![n(2), n(3)], vec![n(1)]),
        5 => (vec![n(3), n(4)], vec![n(1), n(2)]),
        6 => (vec![n(3), n(4), n(5)], vec![n(1), n(2)]),
        other => panic!("unexpected cluster size {other}"),
    };
    assert_eq!(raise_qi_minus_leader(size), expected_raise_qi);
    assert_eq!(raise_qii_extras(size), expected_raise_qii);
    assert_eq!(qi_minus_leader(size), expected_target_qi);
    assert_eq!(qii_extras(size), expected_target_qii);
    assert_pivot_weights(&genesis, &raised, &raise_pivot_of(size));
    assert_pivot_weights(&raised, &target, &pivot_of(size));

    let k = answerer_count(size);
    assert_eq!(k as usize, expected_target_qi.len());
    let permutations = (1..=k).map(u64::from).product::<u64>();
    let cases =
        permutations * 4u64.pow(k) * 2 * (u64::from(k) + 1) * (qii_extras(size).len() as u64 + 1);
    assert_eq!(
        cases, expected_cases,
        "the documented per-size extent holds"
    );
}

// ---------------------------------------------------------------------------
// The driving vocabulary: a bare replica, plan + publish, one step at a
// time, exactly as tests/exhaustive_backdown.rs drives its fixtures.
// ---------------------------------------------------------------------------

/// A bare replica provisioned as the leader `n0`, fenced `Joining` at the
/// genesis view against the size's unit order.
fn provisioned(size: u32) -> TestReplica {
    Replica::provision(
        n(0),
        system(0),
        order_of(size),
        SegmentedBlackboard::new(),
        Stability::Volatile,
        KNOBS,
    )
    .expect("the unit order provisions at every size of the sweep")
}

/// One serialised transition: plan against the published journal view,
/// publish at once (a volatile replica never parks), return the effects.
fn step(r: &mut TestReplica, at: u64, event: Input) -> Vec<Effect> {
    let journal = r.journal().view();
    let planned = r
        .plan(
            &TimedInput {
                at: Tick(at),
                event,
            },
            &journal,
        )
        .expect("the plan computes against the published state");
    match r
        .publish(planned)
        .expect("a volatile replica publishes at once")
    {
        PublishOutcome::Published { effects, .. } => effects,
        PublishOutcome::Parked { .. } => panic!("a volatile replica never parks"),
    }
}

fn peer_step(r: &mut TestReplica, at: u64, from: NodeId, message: Message) -> Vec<Effect> {
    step(r, at, Input::Peer { from, message })
}

/// The protocol state of a snapshot, everything except the publication
/// `revision`: the pair every no-op delivery compares.
fn state(s: &ProgressSnapshot) -> (u32, u32, u32, u32, u32, bool, u64, u64, u64, u64) {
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

/// The configuration's primary of `ballot`: the public lookup that decides
/// whether the fixture leads the view it runs.
fn primary_of(r: &TestReplica, ballot: Ballot) -> Option<NodeId> {
    r.progress()
        .config()
        .record(ballot.era())
        .and_then(|record| record.config.primary(ballot.view()))
}

// ---------------------------------------------------------------------------
// The wire shapes: the establishing vote, the fence, and the planned
// answer at each frontier relation.
// ---------------------------------------------------------------------------

/// The genesis `Init` proof of the size's era-1 record (§8.7.8): the
/// raise cycle's planned answers speak from this era.
fn init_proof(size: u32) -> EraProof {
    EraProof {
        op: SystemOperation::Init {
            order: order_of(size),
        },
        committed_at: Slot(2),
    }
}

/// The `qII` member's commit vote for an establishing entry (§4): the
/// header carries the running view and the accepted slot.
fn prepare_ok(running: Ballot, slot: Slot) -> Message {
    Message {
        header: Header {
            tag: Tag::PrepareOk,
            view: running,
            slot,
        },
        body: Body::PrepareOk {},
    }
}

/// The higher-ballot fence vote that collapses the latch: one view past
/// the running one, from a legal member (§9's fence, never a planned
/// message).
fn fence_vote(next: Ballot) -> Message {
    Message {
        header: Header {
            tag: Tag::StartViewChange,
            view: next,
            slot: Slot::NONE,
        },
        body: Body::StartViewChange {},
    }
}

/// The frontier axis: where an answer's reported accepted frontier sits
/// against the leader's committed frontier. The latch law counts one
/// answer from each member at ANY slot, so the relation must not matter.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Frontier {
    /// Behind the leader's committed frontier: the responder never saw
    /// the establishing entry.
    Behind,
    /// At the leader's committed frontier.
    At,
    /// The frontier's successor, contiguous with the leader's history.
    Contiguous,
    /// A gap past the committed frontier: the responder holds entries the
    /// leader has not seen, with a hole between the two histories.
    Gapped,
}

const FRONTIER_ALL: [Frontier; 4] = [
    Frontier::Behind,
    Frontier::At,
    Frontier::Contiguous,
    Frontier::Gapped,
];

fn frontier_of(rel: Frontier) -> u64 {
    match rel {
        Frontier::Behind => ESTABLISHING - 1,
        Frontier::At => ESTABLISHING,
        Frontier::Contiguous => ESTABLISHING + 1,
        Frontier::Gapped => ESTABLISHING + 3,
    }
}

/// A qI member's planned answer (§8.7.7 step 3) at an explicit frontier.
/// The suffix content is never examined past its shape (no selection runs
/// over the planned suffixes), so the entry carries an ordinary operation
/// payload; its era still names the log era that contains the slot.
fn answer_at(
    frontier: Slot,
    target: Ballot,
    retained: Ballot,
    era_proof: EraProof,
    entry_era: Era,
) -> Message {
    Message {
        header: Header {
            tag: Tag::DoViewChange,
            view: target,
            slot: frontier,
        },
        body: Body::DoViewChange {
            retained,
            accepted: frontier,
            committed: frontier,
            suffix: vec![LogEntry {
                slot: frontier,
                era: entry_era,
                payload: Payload::Operation {
                    id: op_id(frontier.0),
                    payload: PAYLOAD.into(),
                },
            }],
            evidence: EvidenceKind::Planned,
            era_proof,
        },
    }
}

/// A target-cycle qI member's planned answer at the frontier relation's
/// slot. Slot 3 is the raise entry and belongs to era 1; the target and
/// later fabricated entries belong to the serving era.
fn answer(
    target: Ballot,
    serving: Ballot,
    behind_era: Era,
    era_proof: &EraProof,
    rel: Frontier,
) -> Message {
    let entry_era = if rel == Frontier::Behind {
        behind_era
    } else {
        serving.era()
    };
    answer_at(
        Slot(frontier_of(rel)),
        target,
        serving,
        era_proof.clone(),
        entry_era,
    )
}

// ---------------------------------------------------------------------------
// The fixture: the leanest public-interface drive to the solicited latch.
// ---------------------------------------------------------------------------

/// The leader with the target §8.7.7 machine SOLICITED, armed through the
/// public interface. The fixed raise cycle commits `Increment(n0)`,
/// completes its own planned latch, and enters era 2; the target cycle then
/// commits `Increment(n1)`, folds era 3, and solicits `qI − {L}`.
struct Solicited {
    replica: TestReplica,
    target: Ballot,
    serving: Ballot,
    behind_era: Era,
    proof: EraProof,
}

fn solicited(size: u32) -> Solicited {
    let mut r = provisioned(size);
    let mut at = 1;
    step(&mut r, at, Input::Tick);
    at += 1;
    let promoted = r.progress();
    let genesis_serving = promoted.current();
    assert_eq!(
        Status::from_word(promoted.to_snapshot().status),
        Some(Status::Normal),
        "the genesis primary promotes itself at size {size}"
    );
    assert_eq!(
        primary_of(&r, genesis_serving),
        Some(n(0)),
        "the fixture leads the view it runs"
    );

    let nomination = nomination_for(&r, &SystemOperation::Increment(n(0)));
    let effects = step(
        &mut r,
        at,
        Input::Reconfigure {
            op: SystemOperation::Increment(n(0)),
            pivot: Some(raise_pivot_of(size)),
            nomination: Some(nomination),
        },
    );
    at += 1;
    let recipients: Vec<NodeId> = effects
        .iter()
        .filter_map(|effect| match effect {
            Effect::Send { to, message, .. } if message.header.tag == Tag::Prepare => Some(*to),
            _ => None,
        })
        .collect();
    assert!(
        same_set(&recipients, &raise_qii_extras(size)),
        "the raise Prepare goes to its qII − {{L}} only: {recipients:?}"
    );
    assert_eq!(
        r.progress().accepted(),
        Slot(RAISE),
        "the raise proposal appends"
    );

    let mut effects = Vec::new();
    for from in raise_qii_extras(size) {
        effects.extend(peer_step(
            &mut r,
            at,
            from,
            prepare_ok(genesis_serving, Slot(RAISE)),
        ));
        at += 1;
    }
    let raised = r.progress();
    assert_eq!(
        raised.committed(),
        Slot(RAISE),
        "the raise entry committed through its qII"
    );
    assert_eq!(
        raised.config().current().era,
        Era::new(2),
        "the raise commit folded era 2"
    );

    let solicitations: Vec<NodeId> = effects
        .iter()
        .filter_map(|effect| match effect {
            Effect::Send { to, message, .. } if message.header.tag == Tag::PlannedViewChange => {
                Some(*to)
            }
            _ => None,
        })
        .collect();
    assert!(
        same_set(&solicitations, &raise_qi_minus_leader(size)),
        "the raise solicitation goes to its qI − {{L}} exactly: {solicitations:?}"
    );
    let raise_target = effects
        .iter()
        .find_map(|effect| match effect {
            Effect::Send { message, .. } if message.header.tag == Tag::PlannedViewChange => {
                Some(message.header.view)
            }
            _ => None,
        })
        .expect("the raise commit solicits the planned evidence");
    assert_eq!(
        raise_target.era(),
        Era::new(2),
        "the raise transition view sits in era 2"
    );
    assert_eq!(
        primary_of(&r, raise_target),
        Some(n(0)),
        "the raise overlap keeps the leader"
    );

    for from in raise_qi_minus_leader(size) {
        peer_step(
            &mut r,
            at,
            from,
            answer_at(
                Slot(RAISE),
                raise_target,
                genesis_serving,
                init_proof(size),
                Era::new(1),
            ),
        );
        at += 1;
    }
    let raised = r.progress();
    assert_eq!(
        Status::from_word(raised.to_snapshot().status),
        Some(Status::Normal),
        "the raise latch completes"
    );
    assert_eq!(
        raised.current(),
        raise_target,
        "the raise latch enters era 2"
    );
    assert_eq!(
        raised.retained(),
        raise_target,
        "retained joins the raise view"
    );
    assert_eq!(
        raised.config().current().era,
        raised.current().era(),
        "gate 3 has no outstanding era transition"
    );
    assert_eq!(
        raised
            .config()
            .current()
            .config
            .weight_of(n(0))
            .map(|w| w.0),
        Some(2)
    );

    let serving = raised.current();
    let nomination = nomination_for(&r, &SystemOperation::Increment(n(1)));
    let effects = step(
        &mut r,
        at,
        Input::Reconfigure {
            op: SystemOperation::Increment(n(1)),
            pivot: Some(pivot_of(size)),
            nomination: Some(nomination),
        },
    );
    at += 1;
    let recipients: Vec<NodeId> = effects
        .iter()
        .filter_map(|effect| match effect {
            Effect::Send { to, message, .. } if message.header.tag == Tag::Prepare => Some(*to),
            _ => None,
        })
        .collect();
    assert!(
        same_set(&recipients, &qii_extras(size)),
        "the establishing Prepare goes to qII − {{L}} only: {recipients:?}"
    );
    assert_eq!(
        r.progress().accepted(),
        Slot(ESTABLISHING),
        "the establishing proposal appends"
    );

    let mut effects = Vec::new();
    for from in qii_extras(size) {
        effects.extend(peer_step(
            &mut r,
            at,
            from,
            prepare_ok(serving, Slot(ESTABLISHING)),
        ));
        at += 1;
    }
    let committed = r.progress();
    assert_eq!(
        committed.committed(),
        Slot(ESTABLISHING),
        "the establishing entry committed through qII"
    );
    assert_eq!(
        committed.config().current().era,
        Era::new(3),
        "the commit folded the successor era"
    );

    let solicitations: Vec<NodeId> = effects
        .iter()
        .filter_map(|effect| match effect {
            Effect::Send { to, message, .. } if message.header.tag == Tag::PlannedViewChange => {
                Some(*to)
            }
            _ => None,
        })
        .collect();
    assert!(
        same_set(&solicitations, &qi_minus_leader(size)),
        "the solicitation goes to qI − {{L}} exactly: {solicitations:?}"
    );
    let target = effects
        .iter()
        .find_map(|effect| match effect {
            Effect::Send { message, .. } if message.header.tag == Tag::PlannedViewChange => {
                Some(message.header.view)
            }
            _ => None,
        })
        .expect("the commit cascade solicits the planned evidence");
    assert_eq!(
        target.era(),
        Era::new(3),
        "the transition view sits in era 3"
    );
    assert_eq!(
        primary_of(&r, target),
        Some(n(0)),
        "the overlap keeps the leader under the successor order"
    );
    let behind_era = r
        .journal()
        .view()
        .get(Slot(RAISE))
        .expect("the raise entry remains in the journal")
        .era;
    Solicited {
        replica: r,
        target,
        serving,
        behind_era,
        proof: EraProof {
            op: SystemOperation::Increment(n(0)),
            committed_at: Slot(RAISE),
        },
    }
}

// ---------------------------------------------------------------------------
// The lattice: the axes' enumeration and the case runner.
// ---------------------------------------------------------------------------

/// Every permutation of the answerers, the ordering axis. The answerers
/// number at most three, so the enumeration is a plain recursion.
fn permutations(members: &[NodeId]) -> Vec<Vec<NodeId>> {
    if members.is_empty() {
        return vec![Vec::new()];
    }
    let mut out = Vec::new();
    for (index, head) in members.iter().enumerate() {
        let mut rest = members.to_vec();
        rest.remove(index);
        for tail in permutations(&rest) {
            let mut ordering = vec![*head];
            ordering.extend(tail);
            out.push(ordering);
        }
    }
    out
}

/// Every assignment of a frontier relation to each answerer, the frontier
/// axis crossed per answerer.
fn frontier_cross(width: usize) -> Vec<Vec<Frontier>> {
    let mut out = vec![Vec::new()];
    for _ in 0..width {
        let mut next = Vec::new();
        for prefix in &out {
            for rel in FRONTIER_ALL {
                let mut assignment = prefix.clone();
                assignment.push(rel);
                next.push(assignment);
            }
        }
        out = next;
    }
    out
}

/// One scripted delivery of a case.
#[derive(Clone, Copy)]
enum Delivery {
    /// A qI member's first planned answer, at its axis frontier.
    Answer { from: NodeId, rel: Frontier },
    /// A retransmission of an already-collected answer.
    Duplicate { from: NodeId, rel: Frontier },
    /// A qII-only member's planned answer: inside the membership, outside
    /// the vote set the pivot fixed.
    Intruder { from: NodeId },
    /// A higher-ballot fence vote from the member whose answer the latch
    /// was next waiting on.
    Fence { from: NodeId },
}

/// The protocol state of the running case: which arm the lattice is in,
/// derived from the script's deliveries, never from the replica.
#[derive(PartialEq, Eq, Debug)]
enum Phase {
    /// Collecting, no fence yet, the switch not published.
    Collecting { answered: usize },
    /// The fence collapsed the latch; nothing ever completes.
    Fenced,
    /// The quorum completed and the switch published.
    Switched,
}

#[allow(clippy::too_many_arguments)]
fn run_case(
    size: u32,
    ordering: &[NodeId],
    frontiers: &[Frontier],
    duplicate: bool,
    fence_at: Option<usize>,
    intruder: Option<NodeId>,
) {
    let Solicited {
        replica: mut r,
        target,
        serving,
        behind_era,
        proof,
    } = solicited(size);
    let fence = Ballot::from_parts(serving.era(), View::new(serving.view().get() + 1));
    let answerers = ordering.len();
    let coordinates = format!(
        "size {size}, order {ordering:?}, frontiers {frontiers:?}, \
         duplicate {duplicate}, fence {fence_at:?}, intruder {intruder:?}"
    );

    // The script: the intruder first, then the answers in the ordering's
    // sequence, the fence arriving instead of the answer at `fence_at`,
    // and the first answer's retransmission immediately after it.
    let mut script: Vec<Delivery> = Vec::new();
    if let Some(from) = intruder {
        script.push(Delivery::Intruder { from });
    }
    for (position, &from) in ordering.iter().enumerate() {
        if fence_at == Some(position) {
            script.push(Delivery::Fence { from });
        }
        script.push(Delivery::Answer {
            from,
            rel: frontiers[position],
        });
        if duplicate && position == 0 {
            script.push(Delivery::Duplicate {
                from,
                rel: frontiers[0],
            });
        }
    }

    let mut phase = Phase::Collecting { answered: 0 };
    let mut announcements = 0usize;
    let mut at = CASE_TICK;

    for delivery in &script {
        let before = r.progress().to_snapshot();
        at += 1;
        let (from, message) = match delivery {
            Delivery::Answer { from, rel } => {
                (*from, answer(target, serving, behind_era, &proof, *rel))
            }
            Delivery::Duplicate { from, rel } => {
                (*from, answer(target, serving, behind_era, &proof, *rel))
            }
            Delivery::Intruder { from } => (
                *from,
                answer(target, serving, behind_era, &proof, Frontier::At),
            ),
            Delivery::Fence { from } => (*from, fence_vote(fence)),
        };
        let effects = peer_step(&mut r, at, from, message);
        let diagnostic = r.observer().read_diagnostic();
        let after = r.progress().to_snapshot();

        // The ratchet pair holds on every delivery, junk and legal alike.
        assert_eq!(
            after.revision,
            before.revision + 1,
            "one publication per delivery: {coordinates}"
        );
        assert!(
            !after.faulted,
            "a peer input never faults the leader: {coordinates}"
        );
        assert!(
            (after.era, after.view) >= (before.era, before.view),
            "the current view never regresses: {coordinates}"
        );
        assert!(
            after.committed >= before.committed,
            "the committed frontier never retreats: {coordinates}"
        );
        assert!(
            after.accepted >= before.accepted,
            "the accepted frontier never retreats: {coordinates}"
        );

        match delivery {
            Delivery::Intruder { from } => {
                // Arm 4: only qI members count. The refusal is named and
                // the state is unchanged, wherever in the membership the
                // sender sits.
                assert_eq!(
                    state(&after),
                    state(&before),
                    "a qII-only member's answer is not collected: {coordinates}"
                );
                assert_eq!(
                    diagnostic,
                    Diagnostic::EvidenceNotCollected {
                        sender: *from,
                        view: target
                    },
                    "the refusal names the sender: {coordinates}"
                );
                assert!(
                    effects.is_empty(),
                    "a refused answer sends nothing: {effects:?}"
                );
                assert_ne!(
                    phase,
                    Phase::Switched,
                    "an intruder past the switch cannot exist: {coordinates}"
                );
            }
            Delivery::Fence { from: _ } => {
                // Arm 5: the fence collapses the latch mid-collection.
                // #205 proved the fence at every role; this arm re-states
                // it as the latch's own death: the volatile machine dies
                // in one transition and never completes.
                assert!(
                    matches!(phase, Phase::Collecting { .. }),
                    "the lattice fences mid-collection only: {coordinates}"
                );
                phase = Phase::Fenced;
                assert_eq!(
                    Status::from_word(after.status),
                    Some(Status::ViewChange),
                    "the fence entered the view change: {coordinates}"
                );
                assert_eq!(
                    (after.era, after.view),
                    (fence.era().get(), fence.view().get()),
                    "the promise ratchets to the fence ballot: {coordinates}"
                );
                assert_eq!(
                    (after.retained_era, after.retained_view),
                    (before.retained_era, before.retained_view),
                    "the fence keeps the retained history: {coordinates}"
                );
                assert_eq!(
                    after.committed, before.committed,
                    "a fence moves no frontier: {coordinates}"
                );
                assert_eq!(
                    diagnostic,
                    Diagnostic::None,
                    "the fence is a legal transition: {coordinates}"
                );
                assert!(
                    effects.iter().any(|effect| matches!(effect,
                        Effect::Send { message, .. } if message.header.tag == Tag::StartViewChange)),
                    "the fence re-broadcasts its vote: {effects:?}"
                );
                assert!(
                    effects.iter().all(|effect| !matches!(effect,
                        Effect::Send { message, .. } if message.header.tag == Tag::StartView)),
                    "a fence never announces a switch: {effects:?}"
                );
            }
            Delivery::Answer { from: _, rel: _ } => {
                if phase == Phase::Fenced {
                    // Arm 5, the refusal: the cleared machine refuses its
                    // own solicited answer, the one message the §6
                    // membership discard would otherwise admit.
                    assert_eq!(
                        diagnostic,
                        Diagnostic::StaleEvidence {
                            got: target,
                            current: fence
                        },
                        "the cleared machine refuses the solicited answer: {coordinates}"
                    );
                    assert_eq!(
                        state(&after),
                        state(&before),
                        "the refusal moves nothing: {coordinates}"
                    );
                    assert!(
                        effects.is_empty(),
                        "a refused answer sends nothing: {effects:?}"
                    );
                } else {
                    let Phase::Collecting { answered } = phase else {
                        panic!("an answer past the switch cannot exist: {coordinates}");
                    };
                    phase = Phase::Collecting {
                        answered: answered + 1,
                    };
                    if answered + 1 == answerers {
                        // Arm 1 and 6: the switch publishes on exactly
                        // this delivery, the last first-answer, and its
                        // whole publication is one announcement round.
                        phase = Phase::Switched;
                        announcements += 1;
                        assert_eq!(
                            Status::from_word(after.status),
                            Some(Status::Normal),
                            "the switch resumes normal operation in v': {coordinates}"
                        );
                        assert_eq!(
                            (after.era, after.view),
                            (target.era().get(), target.view().get()),
                            "the casting vote and the switch are one transition: {coordinates}"
                        );
                        assert_eq!(
                            (after.retained_era, after.retained_view),
                            (target.era().get(), target.view().get()),
                            "retained joins current in the same step: {coordinates}"
                        );
                        assert_eq!(
                            after.committed, before.committed,
                            "the switch moves no frontier: {coordinates}"
                        );
                        assert_eq!(
                            after.accepted, before.accepted,
                            "the switch moves no frontier: {coordinates}"
                        );
                        assert_eq!(
                            diagnostic,
                            Diagnostic::None,
                            "the switch is a legal transition: {coordinates}"
                        );
                        let tos: Vec<NodeId> = effects
                            .iter()
                            .filter_map(|effect| match effect {
                                Effect::Send { to, message, .. }
                                    if message.header.tag == Tag::StartView =>
                                {
                                    Some(*to)
                                }
                                _ => None,
                            })
                            .collect();
                        assert_eq!(
                            tos.len(),
                            others(size).len(),
                            "one announcement per member of config(e+1): {coordinates}"
                        );
                        assert!(
                            same_set(&tos, &others(size)),
                            "the round covers the successor membership: {tos:?}"
                        );
                        assert!(
                            effects.iter().all(|effect| matches!(effect,
                                Effect::Send { era, message, .. }
                                    if *era == target.era()
                                        && message.header.tag == Tag::StartView
                                        && message.header.view == target)),
                            "the round is the whole publication: {effects:?}"
                        );
                    } else {
                        // Arm 1: never before. A collected answer moves
                        // nothing the snapshot can see, whatever frontier
                        // it reports (arm 3).
                        assert_eq!(
                            state(&after),
                            state(&before),
                            "a collected answer publishes nothing: {coordinates}"
                        );
                        assert_eq!(
                            (after.era, after.view),
                            (serving.era().get(), serving.view().get()),
                            "the latch holds the switch until the quorum completes: {coordinates}"
                        );
                        assert!(
                            effects.is_empty(),
                            "a collected answer sends nothing: {effects:?}"
                        );
                        assert_eq!(
                            diagnostic,
                            Diagnostic::None,
                            "a collected answer is a legal no-progress transition: {coordinates}"
                        );
                    }
                }
            }
            Delivery::Duplicate { from: _, rel: _ } => {
                if phase == Phase::Fenced {
                    assert_eq!(
                        diagnostic,
                        Diagnostic::StaleEvidence {
                            got: target,
                            current: fence
                        },
                        "the cleared machine refuses the retransmission: {coordinates}"
                    );
                    assert_eq!(
                        state(&after),
                        state(&before),
                        "the refusal moves nothing: {coordinates}"
                    );
                    assert!(
                        effects.is_empty(),
                        "a refused retransmission sends nothing: {effects:?}"
                    );
                } else if phase == Phase::Switched {
                    // Arm 2, past the switch: the machine is consumed.
                    assert_eq!(
                        diagnostic,
                        Diagnostic::StaleEvidence {
                            got: target,
                            current: target
                        },
                        "the switch consumed the machine: {coordinates}"
                    );
                    assert_eq!(
                        state(&after),
                        state(&before),
                        "the retransmission moves nothing: {coordinates}"
                    );
                    assert!(
                        effects.is_empty(),
                        "no second announcement round: {effects:?}"
                    );
                } else {
                    // Arm 2, mid-collection: a retransmission is a no-op.
                    // It must not count its sender twice, and it must not
                    // complete a quorum that is one answer short.
                    assert_eq!(
                        state(&after),
                        state(&before),
                        "a duplicate answer is a no-op: {coordinates}"
                    );
                    assert_eq!(
                        (after.era, after.view),
                        (serving.era().get(), serving.view().get()),
                        "a duplicate never completes the quorum: {coordinates}"
                    );
                    assert!(effects.is_empty(), "a duplicate sends nothing: {effects:?}");
                    assert_eq!(
                        diagnostic,
                        Diagnostic::None,
                        "a duplicate is silently absorbed: {coordinates}"
                    );
                }
            }
        }
    }

    // The terminal state is exactly one of the two, and the switch was
    // published exactly once if at all.
    if phase == Phase::Fenced {
        assert_eq!(
            announcements, 0,
            "a fenced latch never switches: {coordinates}"
        );
    } else {
        assert_eq!(
            phase,
            Phase::Switched,
            "every qI member answered and no fence intervened: {coordinates}"
        );
        assert_eq!(
            announcements, 1,
            "the switch published exactly once: {coordinates}"
        );
        // Arm 2 and 6: the completing answer's retransmission past the
        // switch. The machine is consumed, so it is refused by name and
        // no second round exists.
        let completing = ordering[ordering.len() - 1];
        let retransmission = answer(
            target,
            serving,
            behind_era,
            &proof,
            frontiers[frontiers.len() - 1],
        );
        let before = r.progress().to_snapshot();
        at += 1;
        let effects = peer_step(&mut r, at, completing, retransmission);
        assert_eq!(
            r.observer().read_diagnostic(),
            Diagnostic::StaleEvidence {
                got: target,
                current: target
            },
            "the switch consumed the machine: {coordinates}"
        );
        assert_eq!(
            state(&r.progress().to_snapshot()),
            state(&before),
            "the retransmission moves nothing: {coordinates}"
        );
        assert!(
            effects.is_empty(),
            "no second announcement round: {effects:?}"
        );
    }
}

#[test]
fn pivot_latch_lattice() {
    for (size, expected_cases) in [(3, 32), (4, 384), (5, 576), (6, 9_216)] {
        assert_arming_geometry(size, expected_cases);
    }
    let mut cases = 0u64;
    for size in 3..=6u32 {
        let answerers = qi_minus_leader(size);
        let k = answerers.len();
        let intruders: Vec<Option<NodeId>> = once(None)
            .chain(qii_extras(size).into_iter().map(Some))
            .collect();
        for ordering in permutations(&answerers) {
            for frontiers in frontier_cross(k) {
                for duplicate in [false, true] {
                    for fence_at in once(None).chain((0..k).map(Some)) {
                        for intruder in &intruders {
                            run_case(size, &ordering, &frontiers, duplicate, fence_at, *intruder);
                            cases += 1;
                        }
                    }
                }
            }
        }
    }
    assert_eq!(cases, CASES, "the lattice enumerated its documented extent");
}
