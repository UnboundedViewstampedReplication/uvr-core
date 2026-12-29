//! Runtime overlap vote counting, a direct Verus port of `solver/UvrOverlap.java`.
//!
//! The fixed little-q witnesses are distinct from response evidence. The active
//! phase-two set is measured under the old era's configuration; the prospective
//! phase-one set is measured under the crossing ballot's era, the new era's
//! configuration. The ordinary Rust build runs these same bodies with
//! specification code erased.
//!
//! Who does what (`docs/architecture.md` Q3): this kernel admits, refuses,
//! casts, aborts and certifies; it names no view. The Planner names the view a
//! transition enters, in the nomination its plan carries, over the
//! positive-weight voters. The kernel checks that answer: `valid_paper_pivot`
//! requires the boundary's target view to select its leader, and a boundary
//! whose target view selects another node is refused, never repaired here.

// The checked Java kernel deliberately uses parallel scalar arrays rather than
// record parameters in the proved core; the port retains those exact surfaces.
#![allow(clippy::too_many_arguments)]

#[cfg(verus_only)]
use vstd::prelude::*;

/// Runtime is still collecting nonleader promises.
#[cfg_attr(verus_only, verus_verify)]
pub const COLLECTING: i32 = 0;
/// The leader has cast its vote and advanced its own promise.
#[cfg_attr(verus_only, verus_verify)]
pub const CAST: i32 = 1;
/// The attempt was aborted without a self-promise.
#[cfg_attr(verus_only, verus_verify)]
pub const ABORTED: i32 = 2;

/// Phase-one promise evidence.
#[cfg_attr(verus_only, verus_verify)]
pub const KIND_PROMISE: i32 = 1;
/// Phase-two acceptance evidence.
#[cfg_attr(verus_only, verus_verify)]
pub const KIND_ACCEPTANCE: i32 = 2;

/// One previously unseen valid identity was admitted.
#[cfg_attr(verus_only, verus_verify)]
pub const ADMITTED: i32 = 0;
/// The sender index is outside the fixed array.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_UNKNOWN_SENDER: i32 = 1;
/// The message ballot is not the fixed target.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_STALE_TARGET: i32 = 2;
/// The sender has already supplied this evidence.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_DUPLICATE: i32 = 3;
/// The sender is outside the selected vote set.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_NONMEMBER: i32 = 4;
/// The leader's deferred vote cannot be admitted early.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_LEADER: i32 = 5;
/// The message kind does not match the evidence set.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_KIND: i32 = 6;
/// The runtime is no longer collecting.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_STATE: i32 = 7;
/// The promise or acceptance report is invalid.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_REPORT: i32 = 8;
/// The acceptance is for another slot.
#[cfg_attr(verus_only, verus_verify)]
pub const UNCHANGED_SLOT: i32 = 9;

#[cfg(verus_only)]
verus! {

/// Every weight is in the scalar domain used by the Java proof.
pub open spec fn bounded(weights: Seq<i64>) -> bool {
    forall|j: int| #![trigger weights[j]]
        0 <= j < weights.len() ==> 0 <= weights[j] <= 2
}

/// Mathematical sum of the first `n` weights.
pub open spec fn sum_to(weights: Seq<i64>, n: int) -> int
    recommends 0 <= n <= weights.len(),
    decreases n
        when 0 <= n <= weights.len()
{
    if n == 0 { 0 } else { weights[n - 1] + sum_to(weights, n - 1) }
}

/// Mathematical sum of selected weights among the first `n` entries.
pub open spec fn masked_sum_to(weights: Seq<i64>, selected: Seq<bool>, n: int) -> int
    recommends weights.len() == selected.len(), 0 <= n <= weights.len(),
    decreases n
        when weights.len() == selected.len() && 0 <= n <= weights.len()
{
    if n == 0 {
        0
    } else if selected[n - 1] {
        weights[n - 1] + masked_sum_to(weights, selected, n - 1)
    } else {
        masked_sum_to(weights, selected, n - 1)
    }
}

/// Number of positive-weight entries in the prefix.
pub open spec fn positive_count(weights: &Vec<i64>, n: int) -> nat
    decreases n
{
    if n <= 0 {
        0nat
    } else {
        (if weights@[n - 1] > 0 { 1nat } else { 0nat }) + positive_count(weights, n - 1)
    }
}

/// Number of positive-weight entries in the suffix beginning at `i`.
pub open spec fn positive_count_from(weights: &Vec<i64>, i: int) -> nat
    decreases weights@.len() - i
{
    if 0 <= i < weights@.len() {
        (if weights@[i] > 0 { 1nat } else { 0nat }) + positive_count_from(weights, i + 1)
    } else {
        0nat
    }
}

/// Index of the `k`th positive-weight entry at or after `i`.
pub open spec fn kth_positive_from(weights: &Vec<i64>, k: int, i: int) -> int
    decreases weights@.len() - i
{
    if 0 <= i < weights@.len() {
        if weights@[i] > 0 {
            if k == 0 { i } else { kth_positive_from(weights, k - 1, i + 1) }
        } else {
            kth_positive_from(weights, k, i + 1)
        }
    } else {
        -1int
    }
}

/// The serving primary's index in configuration order, or -1 if empty.
pub open spec fn primary_index_value(weights: &Vec<i64>, view: int) -> int {
    let count = positive_count(weights, weights@.len() as int);
    if count == 0 {
        -1int
    } else {
        let at = kth_positive_from(weights, ((view as i64) % (count as i64)) as int, 0);
        if at < 0 { -1int } else { at }
    }
}

/// Mathematical form of the fixed casting witness.
pub open spec fn valid_paper_pivot_value(
    nodes: Seq<i64>, old_weights: Seq<i64>, new_weights: &Vec<i64>,
    active_q: Seq<bool>, prospective_q_prime: Seq<bool>, leader: int,
    old_era: int, new_era: int, new_view: int,
) -> bool {
    &&& (forall|i: int, j: int|
        0 <= i < nodes.len() && 0 <= j < nodes.len() && i < j ==> nodes[i] != nodes[j])
    &&& 2 * masked_sum_to(old_weights, active_q, nodes.len() as int)
        > sum_to(old_weights, nodes.len() as int)
    &&& 2 * masked_sum_to(new_weights@, prospective_q_prime, nodes.len() as int)
        > sum_to(new_weights@, nodes.len() as int)
    &&& active_q[leader] && prospective_q_prime[leader]
    &&& (forall|j: int| 0 <= j < active_q.len() && j != leader
        ==> !(active_q[j] && prospective_q_prime[j]))
    &&& new_era == old_era + 1
    &&& primary_index_value(new_weights, new_view) == leader
}

/// Admission invariant for the nonleader evidence array.
pub open spec fn promise_evidence_invariant(
    seen_promise: Seq<bool>, prospective_q_prime: Seq<bool>, leader: int,
) -> bool {
    forall|j: int| #![trigger prospective_q_prime[j]] 0 <= j < seen_promise.len()
        ==> seen_promise[j] ==> prospective_q_prime[j] && j != leader
}

/// Mathematical prospective-promise coverage.
pub open spec fn promises_cover_value(
    seen_promise: Seq<bool>, prospective_q_prime: Seq<bool>, leader: int,
) -> bool {
    forall|j: int| 0 <= j < seen_promise.len()
        ==> prospective_q_prime[j] && j != leader ==> seen_promise[j]
}

/// Mathematical phase-one completion.
pub open spec fn phase_one_complete_value(
    seen_promise: Seq<bool>, prospective_q_prime: Seq<bool>, leader: int, self_promised: bool,
) -> bool {
    self_promised && promises_cover_value(seen_promise, prospective_q_prime, leader)
}

/// Mathematical strict ballot ordering.
pub open spec fn ballot_less_value(
    left_era: int, left_view: int, right_era: int, right_view: int,
) -> bool {
    left_era < right_era || left_era == right_era && left_view < right_view
}

/// Mathematical P4 report shape.
pub open spec fn valid_suffix_reports_value(
    slots: Seq<i64>, ballot_eras: Seq<i64>, ballot_views: Seq<i64>,
    suffix_boundary: int, target_era: int, target_view: int,
) -> bool {
    forall|j: int| 0 <= j < slots.len()
        ==> suffix_boundary <= slots[j] && 0 <= ballot_eras[j] && 0 <= ballot_views[j]
            && ballot_less_value(ballot_eras[j] as int, ballot_views[j] as int, target_era, target_view)
}

/// First greatest report in the scanned prefix, or -1 for a free report.
pub open spec fn greatest_report_prefix(
    slots: Seq<i64>, ballot_eras: Seq<i64>, ballot_views: Seq<i64>, slot: int, n: int,
) -> int
    recommends
        slots.len() == ballot_eras.len(),
        slots.len() == ballot_views.len(),
        0 <= n <= slots.len(),
    decreases n
        when slots.len() == ballot_eras.len() && slots.len() == ballot_views.len()
            && 0 <= n <= slots.len()
{
    if n == 0 {
        -1int
    } else {
        let best = greatest_report_prefix(slots, ballot_eras, ballot_views, slot, n - 1);
        if slots[n - 1] == slot && (best < 0
            || ballot_eras[best] < ballot_eras[n - 1]
            || ballot_eras[best] == ballot_eras[n - 1]
                && ballot_views[best] < ballot_views[n - 1]) {
            n - 1
        } else {
            best
        }
    }
}

/// Mathematical greatest-report selection for one value.
pub open spec fn report_permits_value_spec(
    slots: Seq<i64>, ballot_eras: Seq<i64>, ballot_views: Seq<i64>, values: Seq<i64>,
    slot: int, value: int,
) -> bool
    recommends slots.len() == ballot_eras.len() && slots.len() == ballot_views.len()
        && slots.len() == values.len()
{
    let greatest = greatest_report_prefix(slots, ballot_eras, ballot_views, slot, slots.len() as int);
    greatest < 0 || value == values[greatest]
}

/// Mathematical contiguous-prefix predicate.
pub open spec fn contiguous_prefix_value(accepted: Seq<bool>) -> bool {
    forall|j: int| 0 <= j < accepted.len()
        ==> accepted[j] ==> (forall|k: int| 0 <= k < j ==> accepted[k])
}

/// Mathematical atomicity of every responder prefix.
pub open spec fn atomic_responder_prefixes_value(responder_prefixes: Seq<Vec<bool>>) -> bool {
    forall|j: int| 0 <= j < responder_prefixes.len()
        ==> contiguous_prefix_value(responder_prefixes[j]@)
}

/// The admission relation preserves the nonleader evidence invariant. Its
/// premises are exactly the executable transition's unchanged, single-sender
/// and membership postconditions.
pub proof fn promise_admission_preserves_invariant(
    old_seen: Seq<bool>, new_seen: Seq<bool>, prospective: Seq<bool>, leader: int,
    sender: int, admitted: bool,
)
    requires
        old_seen.len() == prospective.len(),
        new_seen.len() == prospective.len(),
        0 <= leader < old_seen.len(),
        promise_evidence_invariant(old_seen, prospective, leader),
        !admitted ==> new_seen == old_seen,
        admitted ==> 0 <= sender < old_seen.len() && !old_seen[sender] && new_seen[sender],
        admitted ==> prospective[sender] && sender != leader,
        admitted ==> (forall|j: int| 0 <= j < new_seen.len() && j != sender
            ==> new_seen[j] == old_seen[j]),
    ensures
        promise_evidence_invariant(new_seen, prospective, leader),
{
}

}

/// The mathematical sum of the first `n` weights, exposed as a checked recursive twin.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        0 <= n <= weights@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == sum_to(weights@, n as int),
        0 <= result as int <= 2 * n,
    decreases n,
))]
pub fn sum_to_checked(weights: &Vec<i64>, n: usize) -> i64 {
    if n == 0 {
        0
    } else {
        weights[n - 1] + sum_to_checked(weights, n - 1)
    }
}

/// The mathematical sum of selected weights among the first `n` entries.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        weights@.len() == selected@.len(),
        0 <= n <= weights@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == masked_sum_to(weights@, selected@, n as int),
        0 <= result as int <= 2 * n,
    decreases n,
))]
pub fn masked_sum_to_checked(weights: &Vec<i64>, selected: &Vec<bool>, n: usize) -> i64 {
    if n == 0 {
        0
    } else if selected[n - 1] {
        weights[n - 1] + masked_sum_to_checked(weights, selected, n - 1)
    } else {
        masked_sum_to_checked(weights, selected, n - 1)
    }
}

/// Whether no positive-weight member occurs before the requested result.
#[cfg_attr(verus_only, verus_spec(result =>
    requires weights@.len() < i32::MAX, bounded(weights@),
    ensures
        result == -1 || (0 <= result < weights@.len() && weights@[result as int] > 0),
        result == -1 ==> (forall|j: int| #![trigger weights@[j]]
            0 <= j < weights@.len() ==> weights@[j] <= 0),
))]
#[allow(unused_variables)]
pub fn first_positive(weights: &Vec<i64>) -> isize {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            forall|j: int| 0 <= j < i ==> weights@[j] <= 0,
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        if weights[i] > 0 {
            return i as isize;
        }
        i += 1;
    }
    -1
}

#[cfg_attr(verus_only, verus_spec(result =>
    requires
        i <= weights@.len(),
        weights@.len() < i32::MAX,
        0 <= (k as int) < positive_count_from(weights, i as int),
    ensures
        result as int == kth_positive_from(weights, k as int, i as int),
        0 <= result < weights@.len() && weights@[result as int] > 0,
    decreases weights@.len() - i,
))]
fn kth_positive(weights: &Vec<i64>, k: usize, i: usize) -> isize {
    if i == weights.len() {
        return -1;
    }
    if weights[i] > 0 {
        if k == 0 {
            return i as isize;
        }
        return kth_positive(weights, k - 1, i + 1);
    }
    kth_positive(weights, k, i + 1)
}

/// The serving primary's index in configuration order, or -1 if empty.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        weights@.len() < i32::MAX,
        bounded(weights@),
        view >= 0,
    ensures
        result == -1 || (0 <= result < weights@.len() && weights@[result as int] > 0),
        result == -1 ==> (forall|j: int| #![trigger weights@[j]]
            0 <= j < weights@.len() ==> weights@[j] <= 0),
        result as int == primary_index_value(weights, view as int),
))]
#[cfg_attr(verus_only, verifier::spinoff_prover)]
pub fn primary_index(weights: &Vec<i64>, view: i64) -> isize {
    let mut count = 0i64;
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            0 <= count <= i as int,
            count as int == positive_count(weights, i as int),
            count as int + positive_count_from(weights, i as int)
                == positive_count_from(weights, 0),
            count == 0 <==> (forall|j: int| #![trigger weights@[j]]
                0 <= j < i ==> weights@[j] <= 0),
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        if weights[i] > 0 {
            count += 1;
        }
        i += 1;
    }
    if count == 0 {
        return -1;
    }
    let wanted = view % count;
    kth_positive(weights, wanted as usize, 0)
}

/// Whether ordered node identities are pairwise distinct.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result <==> (forall|i: int, j: int|
        0 <= i < nodes@.len() && 0 <= j < nodes@.len() && i < j ==> nodes@[i] != nodes@[j]),
))]
pub fn unique_nodes(nodes: &Vec<i64>) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= nodes@.len(),
            forall|a: int, b: int| 0 <= a < i && 0 <= b < nodes@.len() && a < b
                ==> nodes@[a] != nodes@[b],
        decreases nodes@.len() - i,
    ))]
    while i < nodes.len() {
        let mut j = i + 1;
        #[cfg_attr(verus_only, verus_spec(
            invariant
                i + 1 <= j <= nodes@.len(),
                forall|b: int| i < b < j ==> nodes@[i as int] != nodes@[b],
                forall|a: int, b: int| 0 <= a < i && 0 <= b < nodes@.len() && a < b
                    ==> nodes@[a] != nodes@[b],
            decreases nodes@.len() - j,
        ))]
        while j < nodes.len() {
            if nodes[i] == nodes[j] {
                return false;
            }
            j += 1;
        }
        i += 1;
    }
    true
}

/// Whether both configurations use the bounded scalar weight domain.
#[cfg_attr(verus_only, verus_spec(result =>
    requires old_weights@.len() == new_weights@.len(),
    ensures result <==> (bounded(old_weights@) && bounded(new_weights@)),
))]
pub fn weights_in_range(old_weights: &Vec<i64>, new_weights: &Vec<i64>) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= old_weights@.len(),
            old_weights@.len() == new_weights@.len(),
            forall|j: int| #![trigger old_weights@[j]] 0 <= j < i ==> 0 <= old_weights@[j] <= 2,
            forall|j: int| #![trigger new_weights@[j]] 0 <= j < i ==> 0 <= new_weights@[j] <= 2,
        decreases old_weights@.len() - i,
    ))]
    while i < old_weights.len() {
        if old_weights[i] < 0 || old_weights[i] > 2 || new_weights[i] < 0 || new_weights[i] > 2 {
            return false;
        }
        i += 1;
    }
    true
}

/// Whether the two certified sets intersect at exactly the leader.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        active_q@.len() == prospective_q_prime@.len(),
        0 <= leader < active_q@.len(),
    ensures result <==> (active_q@[leader as int] && prospective_q_prime@[leader as int]
        && (forall|j: int| 0 <= j < active_q@.len() && j != leader
            ==> !(active_q@[j] && prospective_q_prime@[j]))),
))]
pub fn singleton_at_leader(
    active_q: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
) -> bool {
    if !active_q[leader] || !prospective_q_prime[leader] {
        return false;
    }
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= active_q@.len(),
            active_q@.len() == prospective_q_prime@.len(),
            0 <= leader < active_q@.len(),
            active_q@[leader as int] && prospective_q_prime@[leader as int],
            forall|j: int| 0 <= j < i && j != leader
                ==> !(active_q@[j] && prospective_q_prime@[j]),
        decreases active_q@.len() - i,
    ))]
    while i < active_q.len() {
        if i != leader && active_q[i] && prospective_q_prime[i] {
            return false;
        }
        i += 1;
    }
    true
}

/// The total voting mass of a configuration.
#[cfg_attr(verus_only, verus_spec(result =>
    requires weights@.len() < i32::MAX, bounded(weights@),
    ensures
        result as int == sum_to(weights@, weights@.len() as int),
        0 <= result as int <= 2 * weights@.len(),
))]
pub fn total(weights: &Vec<i64>) -> i64 {
    let mut sum = 0i64;
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            sum as int == sum_to(weights@, i as int),
            0 <= sum as int <= 2 * i as int,
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        sum += weights[i];
        i += 1;
    }
    sum
}

/// The voting mass of one fixed identity set.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        weights@.len() == selected@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == masked_sum_to(weights@, selected@, weights@.len() as int),
        0 <= result as int <= 2 * weights@.len(),
))]
pub fn masked_total(weights: &Vec<i64>, selected: &Vec<bool>) -> i64 {
    let mut sum = 0i64;
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            weights@.len() == selected@.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            sum as int == masked_sum_to(weights@, selected@, i as int),
            0 <= sum as int <= 2 * i as int,
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        if selected[i] {
            sum += weights[i];
        }
        i += 1;
    }
    sum
}

/// Strict weighted majority, never non-strict equality at exact half.
#[cfg_attr(verus_only, verus_spec(result =>
    requires 0 <= quorum_weight <= i64::MAX / 2, 0 <= total_weight <= i64::MAX / 2,
    ensures result <==> 2 * quorum_weight > total_weight,
))]
pub fn strict_majority(quorum_weight: i64, total_weight: i64) -> bool {
    2 * quorum_weight > total_weight
}

/// The geometric casting witness. The active phase-two set is an old-era
/// majority; the prospective phase-one set is a new-era majority of the
/// crossing ballot's era, and the new weights select the target primary.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == old_weights@.len(),
        nodes@.len() == new_weights@.len(),
        nodes@.len() == active_q@.len(),
        nodes@.len() == prospective_q_prime@.len(),
        nodes@.len() < i32::MAX,
        bounded(old_weights@),
        bounded(new_weights@),
        0 <= leader < nodes@.len(),
        0 <= old_era < i64::MAX,
        old_view >= 0,
        new_view >= 0,
        suffix_boundary >= 0,
    ensures result <==> valid_paper_pivot_value(nodes@, old_weights@, new_weights,
        active_q@, prospective_q_prime@, leader as int, old_era as int, new_era as int, new_view as int),
))]
#[allow(unused_variables)]
pub fn valid_paper_pivot(
    nodes: &Vec<i64>,
    old_weights: &Vec<i64>,
    new_weights: &Vec<i64>,
    active_q: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
) -> bool {
    let old_total = total(old_weights);
    let new_total = total(new_weights);
    unique_nodes(nodes)
        && strict_majority(masked_total(old_weights, active_q), old_total)
        && strict_majority(masked_total(new_weights, prospective_q_prime), new_total)
        && singleton_at_leader(active_q, prospective_q_prime, leader)
        && new_era == old_era + 1
        && primary_index(new_weights, new_view) == leader as isize
}

/// Admit one nonleader promise into the fixed-target evidence set.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        seen_promise@.len() == prospective_q_prime@.len(),
        0 <= leader < seen_promise@.len(),
        state == COLLECTING || state == CAST || state == ABORTED,
        promise_evidence_invariant(seen_promise@, prospective_q_prime@, leader as int),
    ensures
        result != ADMITTED ==> final(seen_promise)@ == old(seen_promise)@,
        result == ADMITTED ==> 0 <= sender < final(seen_promise)@.len()
            && !old(seen_promise)@[sender as int] && final(seen_promise)@[sender as int],
        result == ADMITTED ==> kind == KIND_PROMISE
            && message_era == target_era && message_view == target_view
            && prospective_q_prime@[sender as int] && sender != leader && valid_report,
        result == ADMITTED ==> (forall|j: int| 0 <= j < final(seen_promise)@.len() && j != sender
            ==> final(seen_promise)@[j] == old(seen_promise)@[j]),
))]
#[cfg_attr(verus_only, verifier::spinoff_prover)]
#[cfg_attr(verus_only, verifier::rlimit(100))]
pub fn admit_promise(
    seen_promise: &mut Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
    state: i32,
    target_era: i64,
    target_view: i64,
    kind: i32,
    sender: isize,
    message_era: i64,
    message_view: i64,
    valid_report: bool,
) -> i32 {
    let outcome = if state != COLLECTING {
        UNCHANGED_STATE
    } else if kind != KIND_PROMISE {
        UNCHANGED_KIND
    } else if sender < 0 || sender as usize >= seen_promise.len() {
        UNCHANGED_UNKNOWN_SENDER
    } else if message_era != target_era || message_view != target_view {
        UNCHANGED_STALE_TARGET
    } else if seen_promise[sender as usize] {
        UNCHANGED_DUPLICATE
    } else if sender as usize == leader {
        UNCHANGED_LEADER
    } else if !prospective_q_prime[sender as usize] {
        UNCHANGED_NONMEMBER
    } else if !valid_report {
        UNCHANGED_REPORT
    } else {
        ADMITTED
    };
    if outcome == ADMITTED {
        seen_promise[sender as usize] = true;
    }
    outcome
}

/// Admit phase-two acceptance evidence into a separate per-slot set.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        acceptors@.len() == members@.len(),
        forall|j: int| #![trigger members@[j]] 0 <= j < acceptors@.len()
            ==> acceptors@[j] ==> members@[j],
    ensures
        result != ADMITTED ==> final(acceptors)@ == old(acceptors)@,
        result == ADMITTED ==> 0 <= sender < final(acceptors)@.len()
            && !old(acceptors)@[sender as int] && final(acceptors)@[sender as int],
        result == ADMITTED ==> kind == KIND_ACCEPTANCE
            && message_era == ballot_era && message_view == ballot_view
            && message_slot == slot && members@[sender as int] && valid_acceptance,
        result == ADMITTED ==> (forall|j: int| 0 <= j < final(acceptors)@.len() && j != sender
            ==> final(acceptors)@[j] == old(acceptors)@[j]),
        forall|j: int| #![trigger members@[j]] 0 <= j < final(acceptors)@.len()
            ==> final(acceptors)@[j] ==> members@[j],
))]
pub fn admit_acceptance(
    acceptors: &mut Vec<bool>,
    members: &Vec<bool>,
    slot: i64,
    ballot_era: i64,
    ballot_view: i64,
    kind: i32,
    sender: isize,
    message_slot: i64,
    message_era: i64,
    message_view: i64,
    valid_acceptance: bool,
) -> i32 {
    if kind != KIND_ACCEPTANCE {
        return UNCHANGED_KIND;
    }
    if sender < 0 || sender as usize >= acceptors.len() {
        return UNCHANGED_UNKNOWN_SENDER;
    }
    if message_era != ballot_era || message_view != ballot_view {
        return UNCHANGED_STALE_TARGET;
    }
    if message_slot != slot {
        return UNCHANGED_SLOT;
    }
    let sender = sender as usize;
    if acceptors[sender] {
        return UNCHANGED_DUPLICATE;
    }
    if !members[sender] {
        return UNCHANGED_NONMEMBER;
    }
    if !valid_acceptance {
        return UNCHANGED_REPORT;
    }
    acceptors[sender] = true;
    ADMITTED
}

/// Checked-prefix scan for q' without the leader being covered by promises.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        seen_promise@.len() == prospective_q_prime@.len(),
        0 <= leader < seen_promise@.len(),
    ensures result <==> (forall|j: int| 0 <= j < seen_promise@.len()
        ==> prospective_q_prime@[j] && j != leader ==> seen_promise@[j]),
))]
pub fn promises_cover_prospective(
    seen_promise: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= seen_promise@.len(),
            seen_promise@.len() == prospective_q_prime@.len(),
            0 <= leader < seen_promise@.len(),
            forall|j: int| 0 <= j < i
                ==> prospective_q_prime@[j] && j != leader ==> seen_promise@[j],
        decreases seen_promise@.len() - i,
    ))]
    while i < seen_promise.len() {
        if prospective_q_prime[i] && i != leader && !seen_promise[i] {
            return false;
        }
        i += 1;
    }
    true
}

/// Singleton geometry and admission imply old-path noninterference.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        active_q@.len() == prospective_q_prime@.len(),
        active_q@.len() == seen_promise@.len(),
        0 <= leader < active_q@.len(),
        active_q@[leader as int] && prospective_q_prime@[leader as int],
        forall|j: int| 0 <= j < active_q@.len() && j != leader
            ==> !(active_q@[j] && prospective_q_prime@[j]),
        forall|j: int| 0 <= j < seen_promise@.len()
            ==> seen_promise@[j] ==> prospective_q_prime@[j] && j != leader,
    ensures
        result <==> (forall|j: int| 0 <= j < active_q@.len()
            ==> active_q@[j] && j != leader ==> !seen_promise@[j]),
        result,
))]
#[allow(unused_variables)]
pub fn noninterference(
    active_q: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    seen_promise: &Vec<bool>,
    leader: usize,
) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= active_q@.len(),
            active_q@.len() == prospective_q_prime@.len(),
            active_q@.len() == seen_promise@.len(),
            0 <= leader < active_q@.len(),
            active_q@[leader as int] && prospective_q_prime@[leader as int],
            forall|j: int| 0 <= j < active_q@.len() && j != leader
                ==> !(active_q@[j] && prospective_q_prime@[j]),
            forall|j: int| 0 <= j < seen_promise@.len()
                ==> seen_promise@[j] ==> prospective_q_prime@[j] && j != leader,
            forall|j: int| 0 <= j < i ==> active_q@[j] && j != leader ==> !seen_promise@[j],
        decreases active_q@.len() - i,
    ))]
    while i < active_q.len() {
        if active_q[i] && i != leader && seen_promise[i] {
            return false;
        }
        i += 1;
    }
    true
}

/// ReadyCast is evidence coverage plus the live boundary guards.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == old_weights@.len(),
        nodes@.len() == new_weights@.len(),
        nodes@.len() == active_q@.len(),
        nodes@.len() == prospective_q_prime@.len(),
        nodes@.len() == seen_promise@.len(),
        nodes@.len() == phase_two_acceptors@.len(),
        nodes@.len() < i32::MAX,
        bounded(old_weights@),
        bounded(new_weights@),
        0 <= leader < nodes@.len(),
        0 <= old_era < i64::MAX,
        old_view >= 0,
        new_view >= 0,
        suffix_boundary >= 0,
        state == COLLECTING || state == CAST || state == ABORTED,
        forall|j: int| 0 <= j < seen_promise@.len()
            ==> seen_promise@[j] ==> prospective_q_prime@[j] && j != leader,
    ensures
        result ==> valid_paper_pivot_value(nodes@, old_weights@, new_weights,
            active_q@, prospective_q_prime@, leader as int, old_era as int, new_era as int, new_view as int),
        result ==> promises_cover_value(seen_promise@, prospective_q_prime@, leader as int),
        result ==> (forall|j: int| 0 <= j < active_q@.len()
            ==> active_q@[j] && j != leader ==> !seen_promise@[j]),
        result ==> state == COLLECTING && !self_promised,
        result ==> successor_committed && valid_suffix_report && !superseding_fence,
        result ==> pipeline_frontier == suffix_boundary,
))]
#[allow(unused_variables)]
pub fn ready_cast(
    nodes: &Vec<i64>,
    old_weights: &Vec<i64>,
    new_weights: &Vec<i64>,
    active_q: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
    seen_promise: &Vec<bool>,
    phase_two_acceptors: &Vec<bool>,
    state: i32,
    self_promised: bool,
    successor_committed: bool,
    valid_suffix_report: bool,
    pipeline_frontier: i64,
    superseding_fence: bool,
) -> bool {
    state == COLLECTING
        && !self_promised
        && successor_committed
        && valid_suffix_report
        && pipeline_frontier == suffix_boundary
        && !superseding_fence
        && valid_paper_pivot(
            nodes,
            old_weights,
            new_weights,
            active_q,
            prospective_q_prime,
            leader,
            old_era,
            old_view,
            new_era,
            new_view,
            suffix_boundary,
        )
        && promises_cover_prospective(seen_promise, prospective_q_prime, leader)
}

/// Phase-one completion is external coverage and the deferred self-promise.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        seen_promise@.len() == prospective_q_prime@.len(),
        0 <= leader < seen_promise@.len(),
    ensures result <==> phase_one_complete_value(seen_promise@, prospective_q_prime@,
        leader as int, self_promised),
))]
pub fn phase_one_complete(
    seen_promise: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
    self_promised: bool,
) -> bool {
    self_promised && promises_cover_prospective(seen_promise, prospective_q_prime, leader)
}

/// Serialised runtime state. The leader's promise is separate from receipts.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Runtime {
    /// Nonleader phase-one receipts.
    pub seen_promise: Vec<bool>,
    /// Fixed prospective new-era vote set.
    pub prospective_q_prime: Vec<bool>,
    /// Casting leader's array index.
    pub leader: usize,
    /// `COLLECTING`, `CAST` or `ABORTED`.
    pub state: i32,
    /// Whether the leader has advanced its own promise.
    pub self_promised: bool,
    /// Current era.
    pub current_era: i64,
    /// Current view.
    pub current_view: i64,
    /// Fixed target era.
    pub target_era: i64,
    /// Fixed target view.
    pub target_view: i64,
    /// First retained suffix slot.
    pub suffix_boundary: i64,
    /// Whether old-ballot proposals may still be emitted.
    pub old_proposal_open: bool,
}

/// Start collecting at the old ballot with the target still deferred.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        seen_promise@.len() == prospective_q_prime@.len(),
        0 <= leader < seen_promise@.len(),
        suffix_boundary >= 0,
        0 <= target_era < i64::MAX,
        target_view >= 0,
        current_era >= 0,
        current_view >= 0,
        forall|j: int| 0 <= j < seen_promise@.len()
            ==> seen_promise@[j] ==> prospective_q_prime@[j] && j != leader,
    ensures
        result.seen_promise@ == seen_promise@,
        result.prospective_q_prime@ == prospective_q_prime@,
        result.leader == leader,
        result.state == COLLECTING && !result.self_promised,
        result.current_era == current_era && result.current_view == current_view,
        result.target_era == target_era && result.target_view == target_view,
        result.suffix_boundary == suffix_boundary && result.old_proposal_open,
))]
pub fn runtime(
    seen_promise: Vec<bool>,
    prospective_q_prime: Vec<bool>,
    leader: usize,
    current_era: i64,
    current_view: i64,
    target_era: i64,
    target_view: i64,
    suffix_boundary: i64,
) -> Runtime {
    Runtime {
        seen_promise,
        prospective_q_prime,
        leader,
        state: COLLECTING,
        self_promised: false,
        current_era,
        current_view,
        target_era,
        target_view,
        suffix_boundary,
        old_proposal_open: true,
    }
}

impl Runtime {
    /// The one serialised cast transition. False is an unchanged refusal.
    #[cfg_attr(verus_only, verus_spec(result =>
        requires
            nodes@.len() == old_weights@.len(),
            nodes@.len() == new_weights@.len(),
            nodes@.len() == active_q@.len(),
            nodes@.len() == self.seen_promise@.len(),
            nodes@.len() == phase_two_acceptors@.len(),
            self.seen_promise@.len() == self.prospective_q_prime@.len(),
            nodes@.len() < i32::MAX,
            bounded(old_weights@),
            bounded(new_weights@),
            0 <= self.leader < nodes@.len(),
            0 <= old_era < i64::MAX,
            old_view >= 0,
            self.target_view >= 0,
            self.suffix_boundary >= 0,
            self.state == COLLECTING || self.state == CAST || self.state == ABORTED,
            forall|j: int| 0 <= j < self.seen_promise@.len()
                ==> self.seen_promise@[j] ==> self.prospective_q_prime@[j] && j != self.leader,
        ensures
            !result ==> final(self).state == old(self).state
                && final(self).self_promised == old(self).self_promised,
            !result ==> final(self).current_era == old(self).current_era
                && final(self).current_view == old(self).current_view,
            !result ==> final(self).old_proposal_open == old(self).old_proposal_open,
            result ==> final(self).state == CAST && final(self).self_promised
                && !final(self).old_proposal_open,
            result ==> final(self).current_era == final(self).target_era
                && final(self).current_view == final(self).target_view,
            result ==> phase_one_complete_value(final(self).seen_promise@,
                final(self).prospective_q_prime@, final(self).leader as int, final(self).self_promised),
            final(self).target_era == old(self).target_era
                && final(self).target_view == old(self).target_view,
            final(self).suffix_boundary == old(self).suffix_boundary,
    ))]
    pub fn cast(
        &mut self,
        nodes: &Vec<i64>,
        old_weights: &Vec<i64>,
        new_weights: &Vec<i64>,
        active_q: &Vec<bool>,
        old_era: i64,
        old_view: i64,
        phase_two_acceptors: &Vec<bool>,
        successor_committed: bool,
        valid_suffix_report: bool,
        pipeline_frontier: i64,
        superseding_fence: bool,
    ) -> bool {
        if !ready_cast(
            nodes,
            old_weights,
            new_weights,
            active_q,
            &self.prospective_q_prime,
            self.leader,
            old_era,
            old_view,
            self.target_era,
            self.target_view,
            self.suffix_boundary,
            &self.seen_promise,
            phase_two_acceptors,
            self.state,
            self.self_promised,
            successor_committed,
            valid_suffix_report,
            pipeline_frontier,
            superseding_fence,
        ) {
            return false;
        }
        self.self_promised = true;
        self.current_era = self.target_era;
        self.current_view = self.target_view;
        self.old_proposal_open = false;
        self.state = CAST;
        true
    }

    /// Abort clears volatile receipts without advancing the local promise.
    #[cfg_attr(verus_only, verus_spec(
        requires
            self.state == COLLECTING,
            !self.self_promised,
            self.old_proposal_open,
        ensures
            final(self).state == ABORTED && !final(self).self_promised
                && !final(self).old_proposal_open,
            forall|j: int| 0 <= j < final(self).seen_promise@.len()
                ==> !final(self).seen_promise@[j],
            final(self).current_era == old(self).current_era
                && final(self).current_view == old(self).current_view,
            final(self).target_era == old(self).target_era
                && final(self).target_view == old(self).target_view,
            final(self).suffix_boundary == old(self).suffix_boundary,
    ))]
    pub fn abort(&mut self) {
        let mut i = 0usize;
        #[cfg_attr(verus_only, verus_spec(
            invariant
                0 <= i <= self.seen_promise@.len(),
                forall|j: int| 0 <= j < i ==> !self.seen_promise@[j],
                self.state == COLLECTING && !self.self_promised && self.old_proposal_open,
            decreases self.seen_promise@.len() - i,
        ))]
        while i < self.seen_promise.len() {
            self.seen_promise[i] = false;
            i += 1;
        }
        self.self_promised = false;
        self.old_proposal_open = false;
        self.state = ABORTED;
    }

    /// The old proposal channel is open only while collecting.
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            result <==> self.state == COLLECTING && self.old_proposal_open,
            self.state == CAST || self.state == ABORTED ==> !result,
    ))]
    pub fn may_emit_old_proposal(&self) -> bool {
        self.state == COLLECTING && self.old_proposal_open
    }

    /// After the cast, the leader refuses every acceptance below its promise.
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures self.state == CAST && result ==>
            ballot_era > self.target_era
                || ballot_era == self.target_era && ballot_view >= self.target_view,
    ))]
    pub fn may_accept_at_leader(&self, ballot_era: i64, ballot_view: i64) -> bool {
        if self.state != CAST {
            return true;
        }
        ballot_era > self.target_era
            || ballot_era == self.target_era && ballot_view >= self.target_view
    }
}

/// Strict lexicographic ballot ordering.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result <==> (left_era < right_era
        || left_era == right_era && left_view < right_view),
))]
pub fn ballot_less(left_era: i64, left_view: i64, right_era: i64, right_view: i64) -> bool {
    left_era < right_era || left_era == right_era && left_view < right_view
}

/// Every report belongs to the retained suffix and is below the target.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        slots@.len() == ballot_eras@.len(),
        slots@.len() == ballot_views@.len(),
        slots@.len() == values@.len(),
        suffix_boundary >= 0,
        target_era >= 0,
        target_view >= 0,
    ensures result <==> (forall|j: int| 0 <= j < slots@.len()
        ==> suffix_boundary <= slots@[j] && 0 <= ballot_eras@[j] && 0 <= ballot_views@[j]
            && ballot_less_value(ballot_eras@[j] as int, ballot_views@[j] as int, target_era as int, target_view as int)),
))]
#[allow(unused_variables)]
pub fn valid_suffix_reports(
    slots: &Vec<i64>,
    ballot_eras: &Vec<i64>,
    ballot_views: &Vec<i64>,
    values: &Vec<i64>,
    suffix_boundary: i64,
    target_era: i64,
    target_view: i64,
) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= slots@.len(),
            slots@.len() == ballot_eras@.len(),
            slots@.len() == ballot_views@.len(),
            slots@.len() == values@.len(),
            suffix_boundary >= 0,
            target_era >= 0,
            target_view >= 0,
            forall|j: int| 0 <= j < i
                ==> suffix_boundary <= slots@[j] && 0 <= ballot_eras@[j] && 0 <= ballot_views@[j]
                    && ballot_less_value(ballot_eras@[j] as int, ballot_views@[j] as int, target_era as int, target_view as int),
        decreases slots@.len() - i,
    ))]
    while i < slots.len() {
        if slots[i] < suffix_boundary
            || ballot_eras[i] < 0
            || ballot_views[i] < 0
            || !ballot_less(ballot_eras[i], ballot_views[i], target_era, target_view)
        {
            return false;
        }
        i += 1;
    }
    true
}

/// Greatest lower acceptance report for one slot, or -1 for a free report.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        slots@.len() == ballot_eras@.len(),
        slots@.len() == ballot_views@.len(),
        slots@.len() == values@.len(),
        slots@.len() < i32::MAX,
    ensures
        result as int == greatest_report_prefix(slots@, ballot_eras@, ballot_views@,
            slot as int, slots@.len() as int),
        slots@.len() == 0 ==> result == -1,
        result == -1 <==> (forall|j: int| 0 <= j < slots@.len() ==> slots@[j] != slot),
        result >= 0 ==> 0 <= result < slots@.len() && slots@[result as int] == slot,
        result >= 0 ==> (forall|j: int| 0 <= j < slots@.len() && slots@[j] == slot ==>
            ballot_eras@[j] < ballot_eras@[result as int]
                || ballot_eras@[j] == ballot_eras@[result as int]
                    && ballot_views@[j] <= ballot_views@[result as int]),
))]
#[allow(unused_variables)]
pub fn greatest_report_for_slot(
    slots: &Vec<i64>,
    ballot_eras: &Vec<i64>,
    ballot_views: &Vec<i64>,
    values: &Vec<i64>,
    slot: i64,
) -> isize {
    let mut best = -1isize;
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= slots@.len(),
            slots@.len() == ballot_eras@.len(),
            slots@.len() == ballot_views@.len(),
            slots@.len() == values@.len(),
            slots@.len() < i32::MAX,
            best as int == greatest_report_prefix(slots@, ballot_eras@, ballot_views@,
                slot as int, i as int),
            best == -1 || 0 <= best < i,
            best >= 0 ==> slots@[best as int] == slot,
            best == -1 ==> (forall|j: int| 0 <= j < i ==> slots@[j] != slot),
            best >= 0 ==> (forall|j: int| 0 <= j < i && slots@[j] == slot ==>
                ballot_eras@[j] < ballot_eras@[best as int]
                    || ballot_eras@[j] == ballot_eras@[best as int]
                        && ballot_views@[j] <= ballot_views@[best as int]),
        decreases slots@.len() - i,
    ))]
    while i < slots.len() {
        if slots[i] == slot
            && (best < 0
                || ballot_eras[best as usize] < ballot_eras[i]
                || ballot_eras[best as usize] == ballot_eras[i]
                    && ballot_views[best as usize] < ballot_views[i])
        {
            best = i as isize;
        }
        i += 1;
    }
    best
}

/// Whether P5 permits this value at the greatest report for the slot.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        slots@.len() == ballot_eras@.len(),
        slots@.len() == ballot_views@.len(),
        slots@.len() == values@.len(),
        slots@.len() < i32::MAX,
    ensures result <==> report_permits_value_spec(slots@, ballot_eras@, ballot_views@,
        values@, slot as int, value as int),
))]
#[allow(unused_variables)]
pub fn report_permits_value(
    slots: &Vec<i64>,
    ballot_eras: &Vec<i64>,
    ballot_views: &Vec<i64>,
    values: &Vec<i64>,
    slot: i64,
    value: i64,
) -> bool {
    let greatest = greatest_report_for_slot(slots, ballot_eras, ballot_views, values, slot);
    greatest < 0 || value == values[greatest as usize]
}

/// New-ballot proposal authority is exposed only after the cast and P5 selection.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        runtime.seen_promise@.len() == runtime.prospective_q_prime@.len(),
        0 <= runtime.leader < runtime.seen_promise@.len(),
        slots@.len() == ballot_eras@.len(),
        slots@.len() == ballot_views@.len(),
        slots@.len() == values@.len(),
        slots@.len() < i32::MAX,
        runtime.suffix_boundary >= 0,
        runtime.target_era >= 0,
        runtime.target_era < i64::MAX,
        runtime.target_view >= 0,
        slot_era >= 0,
    ensures result <==> (
        runtime.state == CAST
        && phase_one_complete_value(runtime.seen_promise@, runtime.prospective_q_prime@,
            runtime.leader as int, runtime.self_promised)
        && valid_suffix_reports_value(slots@, ballot_eras@, ballot_views@,
            runtime.suffix_boundary as int, runtime.target_era as int, runtime.target_view as int)
        && runtime.target_era <= slot_era <= runtime.target_era + 1
        && report_permits_value_spec(slots@, ballot_eras@, ballot_views@, values@,
            slot as int, value as int)
    ),
))]
pub fn may_propose_at_new_ballot(
    runtime: &Runtime,
    slots: &Vec<i64>,
    ballot_eras: &Vec<i64>,
    ballot_views: &Vec<i64>,
    values: &Vec<i64>,
    slot: i64,
    slot_era: i64,
    value: i64,
) -> bool {
    runtime.state == CAST
        && phase_one_complete(
            &runtime.seen_promise,
            &runtime.prospective_q_prime,
            runtime.leader,
            runtime.self_promised,
        )
        && valid_suffix_reports(
            slots,
            ballot_eras,
            ballot_views,
            values,
            runtime.suffix_boundary,
            runtime.target_era,
            runtime.target_view,
        )
        && runtime.target_era <= slot_era
        && slot_era <= runtime.target_era + 1
        && report_permits_value(slots, ballot_eras, ballot_views, values, slot, value)
}

/// P7-style choice from phase-two acceptors at the slot's own era row.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        0 <= era_row < configuration_rows@.len(),
        acceptors@.len() == seen_promise@.len(),
        forall|r: int| 0 <= r < configuration_rows@.len()
            ==> configuration_rows@[r].len() == acceptors@.len()
                && bounded(configuration_rows@[r]@),
        acceptors@.len() < i32::MAX,
        0 <= ballot_era < i64::MAX,
        slot_era >= 0,
    ensures result <==> (ballot_era <= slot_era <= ballot_era + 1
        && 2 * masked_sum_to(configuration_rows@[era_row as int]@, acceptors@,
                acceptors@.len() as int)
            > sum_to(configuration_rows@[era_row as int]@, acceptors@.len() as int)),
))]
#[allow(unused_variables)]
pub fn may_choose_at_slot(
    configuration_rows: &Vec<Vec<i64>>,
    era_row: usize,
    acceptors: &Vec<bool>,
    seen_promise: &Vec<bool>,
    ballot_era: i64,
    slot_era: i64,
) -> bool {
    ballot_era <= slot_era
        && slot_era <= ballot_era + 1
        && strict_majority(
            masked_total(&configuration_rows[era_row], acceptors),
            total(&configuration_rows[era_row]),
        )
}

/// One responder's accepted slots form a prefix, never a tail with a gap.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result <==> (forall|j: int| 0 <= j < accepted@.len()
        ==> accepted@[j] ==> (forall|k: int| 0 <= k < j ==> accepted@[k])),
))]
pub fn contiguous_prefix(accepted: &Vec<bool>) -> bool {
    let mut gap = false;
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= accepted@.len(),
            gap <==> (exists|j: int| 0 <= j < i && !accepted@[j]),
            forall|j: int| 0 <= j < i
                ==> accepted@[j] ==> (forall|k: int| 0 <= k < j ==> accepted@[k]),
        decreases accepted@.len() - i,
    ))]
    while i < accepted.len() {
        if !accepted[i] {
            gap = true;
        } else if gap {
            return false;
        }
        i += 1;
    }
    true
}

/// Every responder prefix is atomic for a fused tail.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result <==> atomic_responder_prefixes_value(responder_prefixes@),
))]
pub fn atomic_responder_prefixes(responder_prefixes: &Vec<Vec<bool>>) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= responder_prefixes@.len(),
            forall|j: int| 0 <= j < i ==> contiguous_prefix_value(responder_prefixes@[j]@),
        decreases responder_prefixes@.len() - i,
    ))]
    while i < responder_prefixes.len() {
        if !contiguous_prefix(&responder_prefixes[i]) {
            return false;
        }
        i += 1;
    }
    true
}

/// A fused tail requires atomic prefixes and P7 evidence at every slot row.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        weight_rows@.len() == acceptor_rows@.len(),
        weight_rows@.len() == slot_eras@.len(),
        forall|i: int| 0 <= i < weight_rows@.len() ==>
            weight_rows@[i].len() == acceptor_rows@[i].len()
                && weight_rows@[i].len() < i32::MAX
                && bounded(weight_rows@[i]@)
                && slot_eras@[i] >= 0,
        0 <= ballot_era < i64::MAX,
    ensures
        result ==> atomic_responder_prefixes_value(responder_prefixes@),
        result ==> (forall|i: int| 0 <= i < weight_rows@.len() ==>
            ballot_era <= slot_eras@[i] <= ballot_era + 1
                && 2 * masked_sum_to(weight_rows@[i]@, acceptor_rows@[i]@,
                        weight_rows@[i].len() as int)
                    > sum_to(weight_rows@[i]@, weight_rows@[i].len() as int)),
))]
pub fn may_choose_tail(
    weight_rows: &Vec<Vec<i64>>,
    acceptor_rows: &Vec<Vec<bool>>,
    responder_prefixes: &Vec<Vec<bool>>,
    slot_eras: &Vec<i64>,
    ballot_era: i64,
) -> bool {
    if !atomic_responder_prefixes(responder_prefixes) {
        return false;
    }
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weight_rows@.len(),
            weight_rows@.len() == acceptor_rows@.len(),
            weight_rows@.len() == slot_eras@.len(),
            forall|r: int| 0 <= r < weight_rows@.len() ==>
                weight_rows@[r].len() == acceptor_rows@[r].len()
                    && weight_rows@[r].len() < i32::MAX
                    && bounded(weight_rows@[r]@)
                    && slot_eras@[r] >= 0,
            0 <= ballot_era < i64::MAX,
            atomic_responder_prefixes_value(responder_prefixes@),
            forall|j: int| 0 <= j < i ==>
                ballot_era <= slot_eras@[j] <= ballot_era + 1
                    && 2 * masked_sum_to(weight_rows@[j]@, acceptor_rows@[j]@,
                            weight_rows@[j].len() as int)
                        > sum_to(weight_rows@[j]@, weight_rows@[j].len() as int),
        decreases weight_rows@.len() - i,
    ))]
    while i < weight_rows.len() {
        if slot_eras[i] < ballot_era
            || slot_eras[i] > ballot_era + 1
            || !strict_majority(
                masked_total(&weight_rows[i], &acceptor_rows[i]),
                total(&weight_rows[i]),
            )
        {
            return false;
        }
        i += 1;
    }
    true
}

/// A fixed response set remains a strict majority at every finite row.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        configuration_rows@.len() > 0,
        forall|r: int| 0 <= r < configuration_rows@.len() ==>
            configuration_rows@[r].len() == response_set@.len()
                && configuration_rows@[r].len() < i32::MAX
                && bounded(configuration_rows@[r]@),
    ensures result <==> (forall|r: int| 0 <= r < configuration_rows@.len()
        ==> 2 * masked_sum_to(configuration_rows@[r]@, response_set@,
                response_set@.len() as int)
            > sum_to(configuration_rows@[r]@, response_set@.len() as int)),
))]
pub fn response_set_preserved(
    configuration_rows: &Vec<Vec<i64>>,
    response_set: &Vec<bool>,
) -> bool {
    let mut i = 0usize;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= configuration_rows@.len(),
            configuration_rows@.len() > 0,
            forall|r: int| 0 <= r < configuration_rows@.len() ==>
                configuration_rows@[r].len() == response_set@.len()
                    && configuration_rows@[r].len() < i32::MAX
                    && bounded(configuration_rows@[r]@),
            forall|r: int| 0 <= r < i
                ==> 2 * masked_sum_to(configuration_rows@[r]@, response_set@,
                        response_set@.len() as int)
                    > sum_to(configuration_rows@[r]@, response_set@.len() as int),
        decreases configuration_rows@.len() - i,
    ))]
    while i < configuration_rows.len() {
        if !strict_majority(
            masked_total(&configuration_rows[i], response_set),
            total(&configuration_rows[i]),
        ) {
            return false;
        }
        i += 1;
    }
    true
}

/// Total validity predicate for the frozen surface.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures
        result ==> nodes@.len() == old_weights@.len(),
        result ==> nodes@.len() == new_weights@.len(),
        result ==> nodes@.len() == active_q@.len(),
        result ==> nodes@.len() == prospective_q_prime@.len(),
        result ==> (forall|i: int, j: int|
            0 <= i < nodes@.len() && 0 <= j < nodes@.len() && i < j ==> nodes@[i] != nodes@[j]),
        result ==> 2 * masked_sum_to(old_weights@, active_q@, nodes@.len() as int)
            > sum_to(old_weights@, nodes@.len() as int),
        result ==> 2 * masked_sum_to(new_weights@, prospective_q_prime@, nodes@.len() as int)
            > sum_to(new_weights@, nodes@.len() as int),
        result ==> active_q@[leader as int] && prospective_q_prime@[leader as int],
        result ==> (forall|j: int| 0 <= j < active_q@.len() && j != leader
            ==> !(active_q@[j] && prospective_q_prime@[j])),
        result ==> new_era == old_era + 1,
        result ==> primary_index_value(new_weights, new_view as int) == leader,
        result ==> suffix_boundary >= 0,
))]
pub fn valid_surface(
    nodes: &Vec<i64>,
    old_weights: &Vec<i64>,
    new_weights: &Vec<i64>,
    active_q: &Vec<bool>,
    prospective_q_prime: &Vec<bool>,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
) -> bool {
    nodes.len() == old_weights.len()
        && nodes.len() == new_weights.len()
        && nodes.len() == active_q.len()
        && nodes.len() == prospective_q_prime.len()
        && nodes.len() < i32::MAX as usize
        && unique_nodes(nodes)
        && weights_in_range(old_weights, new_weights)
        && leader < nodes.len()
        && strict_majority(masked_total(old_weights, active_q), total(old_weights))
        && strict_majority(
            masked_total(new_weights, prospective_q_prime),
            total(new_weights),
        )
        && singleton_at_leader(active_q, prospective_q_prime, leader)
        && old_era >= 0
        && old_era < i64::MAX
        && old_view >= 0
        && new_view >= 0
        && new_era == old_era + 1
        && primary_index(new_weights, new_view) == leader as isize
        && suffix_boundary >= 0
}

/// Frozen mathematical surface for one era boundary. Construction admits no evidence.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Boundary {
    /// Ordered node identities.
    pub nodes: Vec<i64>,
    /// Old-era weights.
    pub old_weights: Vec<i64>,
    /// New-era weights, used for target-primary selection.
    pub new_weights: Vec<i64>,
    /// Active old-era commit witness.
    pub active_q: Vec<bool>,
    /// Prospective phase-one witness, measured in the new era.
    pub prospective_q_prime: Vec<bool>,
    /// Leader index.
    pub leader: usize,
    /// Old era.
    pub old_era: i64,
    /// Old view.
    pub old_view: i64,
    /// Target era.
    pub new_era: i64,
    /// Target view.
    pub new_view: i64,
    /// First retained suffix slot.
    pub suffix_boundary: i64,
}
