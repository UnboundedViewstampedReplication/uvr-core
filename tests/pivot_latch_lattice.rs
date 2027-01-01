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
//! founding member, promotes itself to the primary of `(1, 0)`,
//! proposes the establishing `Increment(n1)` with the pivot of the
//! era's two tight quorums (§8.7.6: `qI` a view-change quorum under
//! `config(e+1)`, where the operation raises `n1` to weight 2, `qII` a
//! commit quorum under `config(e)`, the intersection exactly `n0`), and
//! the `qII` commit folds era 2 and solicits planned evidence from
//! `qI − {L}`. The quorum object is swapped per cluster size, the
//! owner's 3 to 6 sweep, and the fixtures journal on a
//! `SegmentedBlackboard`, the reference blackboard fulfilment of the
//! `Journal` contract.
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
//!   3  | n1        | n2         | 1 |  1 |   4 |  2  |   2   |    2     |    32
//!   4  | n1        | n2, n3     | 1 |  1 |   4 |  2  |   2   |    3     |    48
//!   5  | n1, n2    | n3, n4     | 2 |  2 |  16 |  2  |   3   |    3     |   576
//!   6  | n1, n2    | n3, n4, n5 | 2 |  2 |  16 |  2  |   3   |    4     |   768
//! ```
//!
//! 1424 cases in all. The split is arithmetic, not a choice: under a
//! unit-weight genesis `qI` must reach `config(e+1)`'s threshold with
//! `n1` raised to 2 and `qII` must reach `config(e)`'s with every
//! member at 1, and [`answerer_count`] shows those two bounds meet at
//! one `k` at every size — so each set weighs exactly its era's
//! threshold, every vote in it is needed, and the intersection is the
//! leader alone.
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

use common::{TIMEOUT, member, n, op_id, system, view};

use std::iter::once;

use uvr::configuration::{Member, SystemOperation};
use uvr::effects::{Effect, Stability};
use uvr::ids::{Ballot, Era, NodeId, Slot, Tick};
use uvr::journal::{Journal, LogEntry, Payload, SegmentedBlackboard};
use uvr::message::{Body, EraProof, EvidenceKind, Message};
use uvr::observe::Diagnostic;
use uvr::progress::{ProgressSnapshot, Status};
use uvr::replica::{Input, Pivot, PublishOutcome, Replica, TimedInput, ViewChangeKnobs};
use uvr::wire::{Header, Tag};

/// The committed frontier of every arming state: genesis occupies slots 1
/// and 2, the establishing `Increment` lands at slot 3.
const ESTABLISHING: u64 = 3;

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
const CASES: u64 = 1_424;

type TestReplica = Replica<SegmentedBlackboard>;

// ---------------------------------------------------------------------------
// The rigged quorum: the quorum object swapped per cluster size, 3 to 6.
// ---------------------------------------------------------------------------

/// The answerer count `k = |qI − {L}|`, the one number both legs of the
/// §8.7.6 pivot condition pin at once. Genesis is unit weight, so
/// `qI = {n0, n1, …, nk}` weighs `k + 2` under `config(e+1)` — the
/// establishing `Increment(n1)` raises `n1` to 2 — and must reach that
/// era's threshold `(N + 1)/2 + 1`, while `qII = {n0} ∪ {n(k+1), …}`
/// weighs `N − k` under `config(e)` and must reach `N/2 + 1`. Solving
/// the two bounds gives this same `k` for every `N`: at even `N = 2m`
/// both are `m − 1`, at odd `N = 2m + 1` both are `m`. Each set
/// therefore weighs exactly its era's threshold, every vote in it is
/// needed, and the two intersect in `n0` alone.
const fn answerer_count(size: u32) -> u32 {
    size.div_ceil(2) - 1
}

/// The `qII − {L}` vote set: the members whose `PrepareOk` commits the
/// establishing entry, the old era's phase two — every member of the
/// succession the leader and the answerers are not.
fn qii_extras(size: u32) -> Vec<NodeId> {
    ((answerer_count(size) + 1)..size).map(n).collect()
}

/// The `qI − {L}` answerers: the members the latch waits on, the first
/// [`answerer_count`] members of the succession after the leader.
fn qi_minus_leader(size: u32) -> Vec<NodeId> {
    (1..=answerer_count(size)).map(n).collect()
}

// The pivot of the size's arming proposal: the intersection is exactly
// the leader `n0`, `qI` a view-change quorum under config(e+1) — the
// crossing ballot's era — `qII` a commit quorum under config(e), the old
// era's phase two (§8.7.6).
//
// The test-side stand-in for the Planner (`docs/planner-protocol.md`): the
/// nomination the plan carries for `op` at the replica's committed
/// configuration and serving view, the least positive offset whose view
/// re-elects the serving leader under the configuration the operation
/// reaches. The replica core computes none of it (`docs/architecture.md` Q3).
fn nomination_for(r: &TestReplica, op: &SystemOperation) -> (uvr::ids::View, u32) {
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
                .and_then(|view| next.primary(uvr::ids::View::new(view)))
                == Some(leader)
        })
        .expect("a voter is re-elected within one cycle of itself");
    (serving, offset)
}

fn pivot_of(size: u32) -> Pivot {
    let mut q_i = vec![n(0)];
    q_i.extend(qi_minus_leader(size));
    let mut q_ii = vec![n(0)];
    q_ii.extend(qii_extras(size));
    Pivot { q_i, q_ii }
}

/// The era-1 membership order: every founding member at the unit weight
/// §8.7.2 fixes for genesis, `n0` first in succession. The pivot carries
/// no rigged weight — [`answerer_count`] is what the two quorum legs of
/// §8.7.6 force out of a unit order at each size of the sweep.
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

// ---------------------------------------------------------------------------
// The driving vocabulary: a bare replica, plan + publish, one step at a
// time, exactly as tests/exhaustive_backdown.rs drives its fixtures.
// ---------------------------------------------------------------------------

/// A bare replica provisioned as the leader `n0`, fenced `Joining` at the
/// genesis view against the size's rigged order.
fn provisioned(size: u32) -> TestReplica {
    Replica::provision(
        n(0),
        system(0),
        order_of(size),
        SegmentedBlackboard::new(),
        Stability::Volatile,
        KNOBS,
    )
    .expect("the rigged order provisions at every size of the sweep")
}

/// One serialized transition: plan against the published journal view,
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

/// The genesis `Init` proof of the size's era-1 record (§8.7.8): the era
/// every planned answer speaks from, and the one the answer's proof must
/// match.
fn init_proof(size: u32) -> EraProof {
    EraProof {
        op: SystemOperation::Init {
            order: order_of(size),
        },
        committed_at: Slot(2),
    }
}

/// The `qII` member's commit vote for the establishing entry (§4): the
/// header carries the running view and the accepted slot.
fn prepare_ok(slot: Slot) -> Message {
    Message {
        header: Header {
            tag: Tag::PrepareOk,
            view: view(0),
            slot,
        },
        body: Body::PrepareOk {},
    }
}

/// The higher-ballot fence vote that collapses the latch: one view past
/// the running one, from a legal member (§9's fence, never a planned
/// message).
fn fence_vote() -> Message {
    Message {
        header: Header {
            tag: Tag::StartViewChange,
            view: view(1),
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

/// A qI member's planned answer (§8.7.7 step 3): the bounded suffix
/// ending at the reported frontier, `EvidenceKind::Planned`, proved
/// against the era the responder still speaks from. The suffix content is
/// never examined past its shape (no selection runs over the planned
/// suffixes), so the entry carries an ordinary operation payload.
fn answer(size: u32, target: Ballot, rel: Frontier) -> Message {
    let frontier = Slot(frontier_of(rel));
    Message {
        header: Header {
            tag: Tag::DoViewChange,
            view: target,
            slot: frontier,
        },
        body: Body::DoViewChange {
            retained: view(0),
            accepted: frontier,
            committed: frontier,
            suffix: vec![LogEntry {
                slot: frontier,
                era: Era::new(1),
                payload: Payload::Operation {
                    id: op_id(frontier.0),
                    payload: PAYLOAD.into(),
                },
            }],
            evidence: EvidenceKind::Planned,
            era_proof: init_proof(size),
        },
    }
}

// ---------------------------------------------------------------------------
// The fixture: the leanest public-interface drive to the solicited latch.
// ---------------------------------------------------------------------------

/// The leader with the §8.7.7 machine SOLICITED, armed through the public
/// interface: the self-promotion made the fixture the primary of
/// `(1, 0)`, the establishing `Increment(n1)` proposal armed the machine,
/// the `qII` commit folded era 2, and the `PlannedViewChange` solicitation
/// left for `qI − {L}`, naming the transition view `v'`.
fn solicited(size: u32) -> (TestReplica, Ballot) {
    let mut r = provisioned(size);
    step(&mut r, 1, Input::Tick);
    let promoted = r.progress();
    assert_eq!(
        Status::from_word(promoted.to_snapshot().status),
        Some(Status::Normal),
        "the genesis primary promotes itself at size {size}"
    );
    assert_eq!(
        primary_of(&r, view(0)),
        Some(n(0)),
        "the fixture leads the view it runs"
    );

    let nomination = nomination_for(&r, &SystemOperation::Increment(n(1)));
    let effects = step(
        &mut r,
        2,
        Input::Reconfigure {
            op: SystemOperation::Increment(n(1)),
            pivot: Some(pivot_of(size)),
            nomination: Some(nomination),
        },
    );
    // The pivot routes the establishing Prepare to `qII − {L}` and nowhere
    // else (§8.7.6): the rig's split, or the fixture is not the lattice's
    // arming state.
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
    for (i, from) in qii_extras(size).into_iter().enumerate() {
        effects.extend(peer_step(
            &mut r,
            3 + i as u64,
            from,
            prepare_ok(Slot(ESTABLISHING)),
        ));
    }
    let committed = r.progress();
    assert_eq!(
        committed.committed(),
        Slot(ESTABLISHING),
        "the establishing entry committed through qII"
    );
    assert_eq!(
        committed.config().current().era,
        Era::new(2),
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
        Era::new(2),
        "the transition view sits in era 2"
    );
    assert_eq!(
        primary_of(&r, target),
        Some(n(0)),
        "the overlap keeps the leader under the successor order"
    );
    (r, target)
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
    let (mut r, target) = solicited(size);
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
            Delivery::Answer { from, rel } => (*from, answer(size, target, *rel)),
            Delivery::Duplicate { from, rel } => (*from, answer(size, target, *rel)),
            Delivery::Intruder { from } => (*from, answer(size, target, Frontier::At)),
            Delivery::Fence { from } => (*from, fence_vote()),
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
                    (1, 1),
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
                            current: view(1)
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
                                    if *era == Era::new(2)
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
                            (1, 0),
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
                            current: view(1)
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
                        (1, 0),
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
        let retransmission = answer(size, target, frontiers[frontiers.len() - 1]);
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
