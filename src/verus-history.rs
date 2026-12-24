//! Ghost protocol history for the Verus proof.
//!
//! This is the formal development's `Synod`/core history in specification
//! form: no runtime state and no second protocol implementation. The module exists only under
//! `verus_only`.

use crate::ids::{Ballot, Slot, ballot_era, ballot_view, ballot_word_order_is_lexicographic};
use vstd::prelude::*;
use vstd::relations::strict_total_ordering;

verus! {

/// A phase-one and phase-two quorum family for each era.
#[verifier::reject_recursive_types(A)]
pub struct Topology<A> {
    /// The phase-one quorum family, indexed by era.
    pub qi: spec_fn(u32, Set<A>) -> bool,
    /// The phase-two quorum family, indexed by era.
    pub qii: spec_fn(u32, Set<A>) -> bool,
}

/// The protocol-visible global history. Acceptors may accept one slot at
/// several increasing ballots; the value is determined by the proposal.
#[verifier::reject_recursive_types(A)]
pub struct History<A, V> {
    /// The era-indexed quorum topology.
    pub topology: Topology<A>,
    /// The era governing each log slot.
    pub slot_era: spec_fn(Slot) -> u32,
    /// A promise with no earlier acceptance to report.
    pub promised_free: spec_fn(Slot, A, Ballot) -> bool,
    /// A promise reporting the member's greatest earlier acceptance.
    pub promised_prev: spec_fn(Slot, A, Ballot, Ballot) -> bool,
    /// Values proposed at a slot and ballot.
    pub proposed: spec_fn(Slot, Ballot) -> bool,
    /// Acceptances cast by each member.
    pub accepted: spec_fn(Slot, A, Ballot) -> bool,
    /// Quorum-backed choices.
    pub chosen: spec_fn(Slot, Ballot) -> bool,
    /// The value associated with each proposal.
    pub value: spec_fn(Slot, Ballot) -> V,
}

/// The whole-word ballot order.
pub open spec fn ballot_lt(a: Ballot, b: Ballot) -> bool {
    a.0 < b.0
}

/// Two quorum families intersect.
pub open spec fn frown<A>(
    first: spec_fn(Set<A>) -> bool,
    second: spec_fn(Set<A>) -> bool,
) -> bool {
    forall|q: Set<A>, r: Set<A>| #![trigger first(q), second(r)]
        first(q) && second(r) ==>
            exists|a: A| q.contains(a) && r.contains(a)
}

/// Every phase-one and phase-two quorum is nonempty.
pub open spec fn nonempty_quorums<A>(t: Topology<A>) -> bool {
    &&& forall|era: u32, q: Set<A>| #![trigger (t.qi)(era, q)]
        (t.qi)(era, q) ==> exists|a: A| q.contains(a)
    &&& forall|era: u32, q: Set<A>| #![trigger (t.qii)(era, q)]
        (t.qii)(era, q) ==> exists|a: A| q.contains(a)
}

/// S1: a later proposal's phase-one quorum intersects the choice's phase-two
/// quorum. Era discipline supplies the concrete overlap.
pub open spec fn s1<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, later: Ballot, earlier: Ballot|
        #![trigger (h.proposed)(i, later), (h.chosen)(i, earlier)]
        (h.proposed)(i, later) && (h.chosen)(i, earlier) && ballot_lt(earlier, later) ==>
            frown(
                |q: Set<A>| (h.topology.qi)(ballot_era(later.0), q),
                |q: Set<A>| (h.topology.qii)((h.slot_era)(i), q),
            )
}

/// S2: a promise fences every lower acceptance.
pub open spec fn s2<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, a: A, b: Ballot, lower: Ballot|
        #![trigger (h.promised_free)(i, a, b), (h.accepted)(i, a, lower)]
        (h.promised_free)(i, a, b) && ballot_lt(lower, b) ==>
            !(h.accepted)(i, a, lower)
}

/// S3: a report names the greatest earlier acceptance.
pub open spec fn s3<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, a: A, b: Ballot, previous: Ballot|
        #![trigger (h.promised_prev)(i, a, b, previous)]
        (h.promised_prev)(i, a, b, previous) ==>
            ballot_lt(previous, b)
                && (h.accepted)(i, a, previous)
                && forall|middle: Ballot| #![trigger (h.accepted)(i, a, middle)]
                    ballot_lt(previous, middle) && ballot_lt(middle, b) ==>
                        !(h.accepted)(i, a, middle)
}

/// S4: a proposal has a phase-one quorum and selects the greatest reported
/// value when any member reports an earlier acceptance.
pub open spec fn s4<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, b: Ballot| #![trigger (h.proposed)(i, b)] (h.proposed)(i, b) ==>
        exists|q: Set<A>| #![trigger (h.topology.qi)(ballot_era(b.0), q)]
            (h.topology.qi)(ballot_era(b.0), q)
                && forall|a: A| #![trigger q.contains(a)] q.contains(a) ==>
                    (h.promised_free)(i, a, b)
                        || exists|previous: Ballot| #![trigger (h.promised_prev)(i, a, b, previous)]
                            (h.promised_prev)(i, a, b, previous)
                && (
                    exists|a: A, previous: Ballot|
                        #![trigger (h.promised_prev)(i, a, b, previous)]
                        q.contains(a) && (h.promised_prev)(i, a, b, previous)
                ) ==>
                    exists|greatest: Ballot| #![trigger (h.value)(i, greatest)]
                        (exists|a: A| #![trigger (h.promised_prev)(i, a, b, greatest)]
                            q.contains(a) && (h.promised_prev)(i, a, b, greatest))
                            && forall|a: A, previous: Ballot|
                                #![trigger (h.promised_prev)(i, a, b, previous)]
                                q.contains(a) && (h.promised_prev)(i, a, b, previous) ==>
                                    !ballot_lt(greatest, previous)
                            && (h.value)(i, b) == (h.value)(i, greatest)
}

/// Acceptance provenance: every acceptance refers to a proposal.
pub open spec fn s5<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, a: A, b: Ballot| #![trigger (h.accepted)(i, a, b)]
        (h.accepted)(i, a, b) ==> (h.proposed)(i, b)
}

/// Choice evidence: every choice has phase-two quorum evidence at the slot's era.
pub open spec fn s6<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, b: Ballot| #![trigger (h.chosen)(i, b)] (h.chosen)(i, b) ==>
        exists|q: Set<A>| #![trigger (h.topology.qii)((h.slot_era)(i), q)]
            (h.topology.qii)((h.slot_era)(i), q)
                && forall|a: A| #![trigger (h.accepted)(i, a, b)] q.contains(a) ==>
                    (h.accepted)(i, a, b)
}

/// Era order is monotone in the ballot order.
pub open spec fn era_monotone<A, V>(h: History<A, V>) -> bool {
    forall|later: Ballot, earlier: Ballot| #![trigger ballot_lt(earlier, later)]
        ballot_lt(earlier, later) ==> ballot_era(earlier.0) <= ballot_era(later.0)
}

/// Every promise is bounded by the slot's era.
pub open spec fn promised_topology<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, a: A, b: Ballot| #![trigger (h.promised_free)(i, a, b)]
        ((h.promised_free)(i, a, b)
            || exists|previous: Ballot| #![trigger (h.promised_prev)(i, a, b, previous)]
                (h.promised_prev)(i, a, b, previous)) ==>
            ballot_era(b.0) <= (h.slot_era)(i)
}

/// A choice's slot era is at most its ballot's era plus one.
pub open spec fn choice_epoch<A, V>(h: History<A, V>) -> bool {
    forall|i: Slot, b: Ballot| #![trigger (h.chosen)(i, b)]
        (h.chosen)(i, b) ==> (h.slot_era)(i) <= ballot_era(b.0) + 1
}

/// The complete history invariant, corresponding to the formal core invariant.
pub open spec fn inv<A, V>(h: History<A, V>) -> bool {
    &&& strict_total_ordering(|a: Ballot, b: Ballot| ballot_lt(a, b))
    &&& nonempty_quorums(h.topology)
    &&& era_monotone(h)
    &&& promised_topology(h)
    &&& choice_epoch(h)
    &&& s1(h)
    &&& s2(h)
    &&& s3(h)
    &&& s4(h)
    &&& s5(h)
    &&& s6(h)
}

/// The agreement proposition for one slot.
pub open spec fn agreement<A, V>(h: History<A, V>, i: Slot, b: Ballot, c: Ballot) -> bool {
    (h.chosen)(i, b) && (h.chosen)(i, c) ==> (h.value)(i, b) == (h.value)(i, c)
}

/// The empty history: no promises, proposals, acceptances or choices.
pub open spec fn empty_history<A, V>(
    topology: Topology<A>,
    slot_era: spec_fn(Slot) -> u32,
    default: V,
) -> History<A, V> {
    History {
        topology,
        slot_era,
        promised_free: |i: Slot, a: A, b: Ballot| false,
        promised_prev: |i: Slot, a: A, b: Ballot, previous: Ballot| false,
        proposed: |i: Slot, b: Ballot| false,
        accepted: |i: Slot, a: A, b: Ballot| false,
        chosen: |i: Slot, b: Ballot| false,
        value: |i: Slot, b: Ballot| default,
    }
}

/// The packed-word order is a strict total order on ballots.
pub proof fn ballot_order_is_strict_total()
    ensures strict_total_ordering(|a: Ballot, b: Ballot| ballot_lt(a, b))
{
    assert forall|a: Ballot, b: Ballot| ballot_lt(a, b) == (
        ballot_era(a.0) < ballot_era(b.0)
            || (ballot_era(a.0) == ballot_era(b.0) && ballot_view(a.0) < ballot_view(b.0))
    ) by {
        ballot_word_order_is_lexicographic(a.0, b.0);
    };
}

/// Ballot order is monotone in its high era word.
pub proof fn ballot_lt_era_monotone(earlier: Ballot, later: Ballot)
    requires ballot_lt(earlier, later)
    ensures ballot_era(earlier.0) <= ballot_era(later.0)
{
    ballot_word_order_is_lexicographic(earlier.0, later.0);
}

/// The empty history satisfies every message-history clause. Static topology
/// nonemptiness is a parameter, exactly as in Lean's `emptyHistory_inv`.
pub proof fn empty_history_inv<A, V>(
    topology: Topology<A>,
    slot_era: spec_fn(Slot) -> u32,
    default: V,
)
    requires nonempty_quorums(topology)
    ensures inv(empty_history(topology, slot_era, default))
{
    ballot_order_is_strict_total();
    assert forall|later: Ballot, earlier: Ballot|
        ballot_lt(earlier, later) implies ballot_era(earlier.0) <= ballot_era(later.0)
    by {
        ballot_lt_era_monotone(earlier, later);
    };
}

}
