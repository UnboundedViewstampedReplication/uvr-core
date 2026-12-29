//! The UVR solver's reducer atom, scalar-array model: the Verus mirror.
//!
//! Abstract versus concrete: as in `UvrSolver.java`, this is the concrete
//! reducer — an explicit iterative fold-left that validates and applies the
//! plan and computes the resulting configuration and counters. Abstractly
//! UVR solves to create a plan and folds it over the abstract configuration
//! structures; the planner half lives in `planner.rs`. The imperative fold
//! is the shape the prover carries, not a change to the mathematics.
//!
//! This mirrors `UvrSolver.java` in the `solver/` folder: the operation
//! alphabet, the legality rules, `applyOne`, the array helpers, `suffix`, and
//! the three fold variants. The membership is parallel arrays: `nodes[i]`
//! votes with `weights[i]`. The [`Op`], [`Config`] and [`Result`] records are
//! data carriers at the boundary; inside the proved core every quantified law
//! is arithmetic over array slots.
//!
//! The legality rules:
//!
//! - Void:      always legal, changes nothing.
//! - Join:      the node is not yet a member, joins at weight zero.
//! - Increment: the node is a member with weight below the cap 2.
//! - Decrement: the node is a member with weight above 0.
//! - Leave:     the node is a member at weight 0.
//! - Double:    global exact scaling by two; legal when every weight <= 1.
//! - Halve:     global exact scaling by a half; legal when every weight even.
//! - Nominate:  no membership change and no era advance. A rider immediately
//!   after an establishing operation stays co-located at that operation's
//!   slot; a standalone Nominate occupies the next slot of its own. Both move
//!   the view by a strictly positive offset that must not wrap the u32 view
//!   domain.
//!
//! The counters are independent: every non-Nominate operation consumed
//! advances era and slot by one; a Nominate rider advances neither era nor
//! slot, while a standalone Nominate advances only its slot. Every Nominate
//! advances the view by its offset. `consumed` counts every operation, riders
//! included. Primary selection is part of the reducer model: [`primary_node`]
//! names the serving primary at a view.
//!
//! At the first illegal operation the fold stops making changes and passes
//! the remaining tail through untouched, so the result names the first bad
//! operation and the membership is the last good state. The reducer appears
//! in three loop shapes: indexed while, for-each with a stop flag, and
//! head/tail recursion.
//!
//! The contracts are the JML contracts clause for clause. The mapping from
//! JML to Verus, and the handful of facts JML carried implicitly, are set out
//! in `README.md`. The planner sibling lives in [`planner`], a mirror of
//! `UvrPlanner.java`, and reuses this reducer as its legality oracle.

#![cfg_attr(verus_only, feature(proc_macro_hygiene))]
// The proof API deliberately uses &Vec rather than slices: spec-mode proof
// code cannot use the Vec-to-slice Deref coercion. The ordinary range and
// length forms are kept in the same shape as the proved Java contracts.
#![allow(clippy::ptr_arg)]
#![allow(clippy::manual_range_contains)]

#[cfg(verus_only)]
use vstd::prelude::*;

pub mod overlap;
pub mod planner;

// The mathematical functions the three pure methods denote. JML lets a pure
// method be called in a specification and means the method's own value;
// Verus separates the modes, so each pure method is dual-mode: the spec
// function below carries the definition and the executable carries
// `when_used_as_spec`, with the bridge clause in its contract.

#[cfg(verus_only)]
verus! {

/// The first index of a node in the prefix scan at `i`, or -1 when the scan
/// reaches the end without finding it. The definition folds in the scan
/// order, so one unfolding steps the scan by one slot.
pub open spec fn index_from(nodes: &Vec<i64>, node: i64, i: int) -> int
    decreases nodes@.len() - i,
{
    if 0 <= i < nodes@.len() {
        if nodes@[i] == node {
            i
        } else {
            index_from(nodes, node, i + 1)
        }
    } else {
        -1int
    }
}

/// The first index of a node, or -1 when absent: the mathematical function
/// the pure `indexOf` denotes.
pub open spec fn first_index(nodes: &Vec<i64>, node: i64) -> int {
    index_from(nodes, node, 0)
}

/// The weight a node votes with, or -1 when it is not a member: the
/// mathematical function the pure `weightOf` denotes.
pub open spec fn weight_value(nodes: &Vec<i64>, weights: &Vec<i64>, node: i64) -> i64 {
    let at = first_index(nodes, node);
    if at < 0 {
        -1i64
    } else {
        weights@[at as int]
    }
}

/// Whether one operation is legal against this configuration: the
/// mathematical function the pure `legal` denotes.
pub open spec fn is_legal(nodes: &Vec<i64>, weights: &Vec<i64>, op: Op) -> bool {
    match op {
        Op::Void => true,
        Op::Join(n) => weight_value(nodes, weights, n) < 0,
        Op::Increment(n) => {
            &&& 0 <= weight_value(nodes, weights, n)
            &&& weight_value(nodes, weights, n) < 2
        },
        Op::Decrement(n) => weight_value(nodes, weights, n) > 0,
        Op::Leave(n) => weight_value(nodes, weights, n) == 0,
        Op::Double => forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] <= 1),
        Op::Halve => forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] % 2 == 0),
        Op::Nominate(f, o) => 0 <= f && 0 < o && f <= 0xFFFFFFFF && o <= 0xFFFFFFFF - f,
    }
}

/// The view movement of one operation: a Nominate rider's offset, zero for
/// everything else.
pub open spec fn view_value(op: Op) -> i64 {
    match op {
        Op::Nominate(f, o) => o,
        _ => 0i64,
    }
}

/// Whether one operation establishes an era. A Nominate of either placement
/// leaves the era unchanged.
pub open spec fn establishes_era(op: Op) -> bool {
    match op {
        Op::Nominate(f, o) => false,
        _ => true,
    }
}

/// Whether one operation occupies a new slot. `carrier` records that the
/// immediately preceding consumed operation established a slot, so a Nominate
/// at this point is its co-located rider. Without a carrier the Nominate is
/// standalone and advances the slot; every other operation advances it.
pub open spec fn slot_value(op: Op, carrier: bool) -> bool {
    !matches!(op, Op::Nominate(_f, _o)) || !carrier
}

/// The number of positive-weight slots among the first `i` weights.
pub open spec fn positive_count(weights: &Vec<i64>, i: int) -> nat
    decreases i,
{
    if i <= 0 {
        0nat
    } else {
        (if weights@[i - 1] > 0 { 1nat } else { 0nat }) + positive_count(weights, i - 1)
    }
}

/// The index of the `k`-th positive-weight slot scanning from `i`, or -1 when
/// the scan reaches the end first.
pub open spec fn kth_positive_from(weights: &Vec<i64>, k: int, i: int) -> int
    decreases weights@.len() - i,
{
    if 0 <= i < weights@.len() {
        if weights@[i] > 0 {
            if k == 0 {
                i
            } else {
                kth_positive_from(weights, k - 1, i + 1)
            }
        } else {
            kth_positive_from(weights, k, i + 1)
        }
    } else {
        -1int
    }
}

/// The serving primary at a view: the mathematical function the pure
/// `primaryNode` denotes. Positive-weight voters in configuration order,
/// indexed by view modulo their count. No voters means no primary. The cycle
/// slot is computed in `i64` so the specification and the executable denote
/// the same modular reduction.
pub open spec fn primary_value(nodes: &Vec<i64>, weights: &Vec<i64>, view: int) -> i64 {
    let count = positive_count(weights, weights@.len() as int);
    if count == 0 {
        -1i64
    } else {
        let at = kth_positive_from(weights, ((view as i64) % (count as i64)) as int, 0);
        if at < 0 {
            -1i64
        } else {
            nodes@[at]
        }
    }
}

}

/// The operation alphabet the reducer consumes. Data carriers only.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Op {
    Void,
    Join(i64),
    Increment(i64),
    Decrement(i64),
    Leave(i64),
    Double,
    Halve,
    Nominate(i64, i64),
}

/// A configuration: parallel arrays, `nodes[i]` votes with `weights[i]`.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Config {
    pub nodes: Vec<i64>,
    pub weights: Vec<i64>,
}

/// What a fold hands back: the configuration it reached, the operations left
/// unconsumed (empty means the whole plan applied), how many it consumed, and
/// the counters it advanced. `remaining` is always the suffix of the input at
/// `consumed`, so its head is the first bad operation. The era, slot and view
/// counters are independent: a standalone Nominate advances only the slot, a
/// rider advances only the view, and every other operation advances era and
/// slot.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Result {
    pub config: Config,
    pub remaining: Vec<Op>,
    pub consumed: usize,
    pub eras: i64,
    pub slots: i64,
    pub views: i64,
}

/// The first index of a node, or -1 when absent.
#[cfg_attr(verus_only, verus_spec(r =>
    requires nodes@.len() < i32::MAX,
    ensures
        r == -1 || (0 <= r < nodes@.len()),
        r >= 0 ==> nodes@[r as int] == node,
        r as int == first_index(nodes, node),
))]
pub fn index_of(nodes: &Vec<i64>, node: i64) -> isize {
    index_of_from(nodes, node, 0)
}

/// The recursive executable scan, with the recursive specification as its
/// contract. This avoids an early-return loop proof for a definition that is
/// itself recursive.
#[cfg_attr(verus_only, verus_spec(r =>
    requires
        i <= nodes@.len(),
        nodes@.len() < i32::MAX,
    ensures
        r == -1 || (0 <= r < nodes@.len()),
        r >= 0 ==> nodes@[r as int] == node,
        r as int == index_from(nodes, node, i as int),
    decreases nodes@.len() - i,
))]
fn index_of_from(nodes: &Vec<i64>, node: i64, i: usize) -> isize {
    if i == nodes.len() {
        return -1;
    }
    if nodes[i] == node {
        let out = i as isize;
        return out;
    }
    index_of_from(nodes, node, i + 1)
}

/// The weight a node votes with, or -1 when it is not a member.
#[cfg_attr(verus_only, verus_spec(r =>
    requires
        nodes@.len() == weights@.len(),
        nodes@.len() < i32::MAX,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
    ensures
        r == -1 || (0 <= r <= 2),
        (r == -1) <==> first_index(nodes, node) < 0,
        r >= 0 ==> r == weights@[first_index(nodes, node)],
        r == weight_value(nodes, weights, node),
))]
pub fn weight_of(nodes: &Vec<i64>, weights: &Vec<i64>, node: i64) -> i64 {
    let at = index_of(nodes, node);
    if at < 0 { -1 } else { weights[at as usize] }
}

/// Whether every weight is at most one, so doubling stays in the domain.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result <==> (forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] <= 1)),
))]
pub fn all_at_most_one(weights: &Vec<i64>) -> bool {
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            forall|j: int| 0 <= j < i ==> weights@[j] <= 1,
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        if weights[i] > 1 {
            return false;
        }
        i += 1;
    }
    true
}

/// Whether every weight is even, so halving is exact.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result <==> (forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] % 2 == 0)),
))]
pub fn all_even(weights: &Vec<i64>) -> bool {
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            forall|j: int| 0 <= j < i ==> weights@[j] % 2 == 0,
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        if weights[i] % 2 != 0 {
            return false;
        }
        i += 1;
    }
    true
}

/// Whether one operation is legal against this configuration. The contract is
/// stated per operation so a caller can use it in a proof.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == weights@.len(),
        nodes@.len() < i32::MAX,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
    ensures
        op matches Op::Join(n) ==>
            (result <==> weight_value(nodes, weights, n) < 0),
        op matches Op::Increment(n) ==>
            (result <==> (0 <= weight_value(nodes, weights, n)
                && weight_value(nodes, weights, n) < 2)),
        op matches Op::Decrement(n) ==>
            (result <==> weight_value(nodes, weights, n) > 0),
        op matches Op::Leave(n) ==>
            (result <==> weight_value(nodes, weights, n) == 0),
        op matches Op::Double ==>
            (result <==> (forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] <= 1))),
        op matches Op::Halve ==>
            (result <==> (forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] % 2 == 0))),
        op matches Op::Nominate(f, o) ==>
            (result <==> (0 <= f && 0 < o && f <= 0xFFFFFFFF && o <= 0xFFFFFFFF - f)),
        result == is_legal(nodes, weights, op),
))]
pub fn legal(nodes: &Vec<i64>, weights: &Vec<i64>, op: Op) -> bool {
    match op {
        Op::Void => true,
        Op::Join(n) => weight_of(nodes, weights, n) < 0,
        Op::Increment(n) => {
            let w = weight_of(nodes, weights, n);
            w >= 0 && w < 2
        }
        Op::Decrement(n) => weight_of(nodes, weights, n) > 0,
        Op::Leave(n) => weight_of(nodes, weights, n) == 0,
        Op::Double => all_at_most_one(weights),
        Op::Halve => all_even(weights),
        Op::Nominate(f, o) => f >= 0 && o > 0 && f <= 0xFFFFFFFF && o <= 0xFFFFFFFF - f,
    }
}

/// The view movement of one operation: a Nominate rider's offset, zero for
/// everything else. The Java helper takes only the operation; the fold's i64
/// view counter carries the u32 view bound, so the mirror states legality
/// against the configuration and derives the bound per constructor. The
/// configuration bounds the rider only through the contract, so the default
/// build (contracts erased) sees the parameters as unused.
#[allow(unused_variables)]
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == weights@.len(),
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
        is_legal(nodes, weights, op),
    ensures
        op matches Op::Nominate(f, o) ==> result == o,
        !(op matches Op::Nominate(f, o)) ==> result == 0,
        result == view_value(op),
        0 <= result <= 0xFFFFFFFF,
))]
pub fn view_advance(nodes: &Vec<i64>, weights: &Vec<i64>, op: Op) -> i64 {
    match op {
        Op::Nominate(_f, o) => o,
        _ => 0,
    }
}

/// Whether one operation establishes an era. A Nominate of either placement
/// leaves the era unchanged.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures
        result <==> !(op matches Op::Nominate(f, o)),
        result == establishes_era(op),
))]
pub fn advances_era(op: Op) -> bool {
    !matches!(op, Op::Nominate(_f, _o))
}

/// Whether one operation occupies a new slot. `carrier` records that the
/// immediately preceding consumed operation established a slot, so a Nominate
/// at this point is its co-located rider. Without a carrier the Nominate is
/// standalone and advances the slot; every other operation advances it
/// regardless of `carrier`.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures
        result <==> (!(op matches Op::Nominate(f, o)) || !carrier),
        result == slot_value(op, carrier),
))]
pub fn advances_slot(op: Op, carrier: bool) -> bool {
    !matches!(op, Op::Nominate(_f, _o)) || !carrier
}

/// The executable scan for the `k`-th positive-weight slot. A recursive twin
/// in the shape `index_of_from` established: the contract is the recursive
/// specification directly, which avoids an early-return loop proof.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        i <= weights@.len(),
        weights@.len() < i32::MAX,
    ensures
        result as int == kth_positive_from(weights, k as int, i as int),
        result == -1 || (0 <= result < weights@.len() && weights@[result as int] > 0),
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

/// The serving primary at a view: positive-weight voters in configuration
/// order, indexed by view modulo their count. No voters means no primary.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == weights@.len(),
        weights@.len() < i32::MAX,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
        view >= 0,
    ensures
        result == -1 || (exists|j: int| 0 <= j < nodes@.len()
            && weights@[j] > 0 && nodes@[j] == result),
        (forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> weights@[j] <= 0))
            ==> result == -1,
        result == primary_value(nodes, weights, view as int),
))]
pub fn primary_node(nodes: &Vec<i64>, weights: &Vec<i64>, view: i64) -> i64 {
    let mut count: i64 = 0;
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            weights@.len() < i32::MAX,
            0 <= count <= i as int,
            count as int == positive_count(weights, i as int),
            count == 0 <==> (forall|j: int| #![trigger weights@[j]]
                (0 <= j < i ==> weights@[j] <= 0)),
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
    let at = kth_positive(weights, wanted as usize, 0);
    if at < 0 { -1 } else { nodes[at as usize] }
}

/// Append one element to a primitive array, returning the fresh copy.
#[cfg_attr(verus_only, verus_spec(result =>
    requires xs@.len() < i32::MAX,
    ensures
        result@.len() == xs@.len() + 1,
        forall|j: int| 0 <= j < xs@.len() ==> result@[j] == xs@[j],
        result@[xs@.len() as int] == x,
))]
pub fn append_long(xs: &[i64], x: i64) -> Vec<i64> {
    let mut out: Vec<i64> = vec![0i64; xs.len() + 1];
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= xs@.len(),
            out@.len() == xs@.len() + 1,
            forall|j: int| 0 <= j < i ==> out@[j] == xs@[j],
        decreases xs@.len() - i,
    ))]
    while i < xs.len() {
        out[i] = xs[i];
        i += 1;
    }
    out[xs.len()] = x;
    out
}

/// A copy of the weights with one index set to a new value.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        at < weights@.len(),
        0 <= w <= 2,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
    ensures
        result@.len() == weights@.len(),
        result@[at as int] == w,
        forall|j: int| 0 <= j < weights@.len() && j != at ==> result@[j] == weights@[j],
        forall|j: int| #![trigger result@[j]] (0 <= j < result@.len() ==> 0 <= result@[j] <= 2),
))]
pub fn with_weight_at(weights: &Vec<i64>, at: usize, w: i64) -> Vec<i64> {
    let mut out: Vec<i64> = vec![0i64; weights.len()];
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            out@.len() == weights@.len(),
            forall|j: int| 0 <= j < i ==> out@[j] == weights@[j],
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        out[i] = weights[i];
        i += 1;
    }
    out[at] = w;
    out
}

/// A copy of a primitive array with the element at `at` removed: prefix then
/// tail, so every array index is a provable bound.
#[cfg_attr(verus_only, verus_spec(result =>
    requires at < xs@.len(),
    ensures
        result@.len() == xs@.len() - 1,
        forall|j: int| 0 <= j < at ==> result@[j] == xs@[j],
        forall|j: int| at <= j < result@.len() ==> result@[j] == xs@[j + 1],
))]
pub fn remove_at(xs: &[i64], at: usize) -> Vec<i64> {
    let mut out: Vec<i64> = vec![0i64; xs.len() - 1];
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= at,
            at < xs@.len(),
            out@.len() == xs@.len() - 1,
            forall|j: int| 0 <= j < i ==> out@[j] == xs@[j],
        decreases at - i,
    ))]
    while i < at {
        out[i] = xs[i];
        i += 1;
    }
    i = at + 1;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            at < i <= xs@.len(),
            at < xs@.len(),
            out@.len() == xs@.len() - 1,
            forall|j: int| 0 <= j < at ==> out@[j] == xs@[j],
            forall|j: int| at < j < i ==> out@[j - 1] == xs@[j],
        decreases xs@.len() - i,
    ))]
    while i < xs.len() {
        out[i - 1] = xs[i];
        i += 1;
    }
    out
}

/// A copy of a primitive array. The Java `Config` record wraps the caller's
/// arrays by reference; these signatures borrow them, so the wrap sites copy
/// here. The contract is exactly the copy: `result@ == xs@`.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result@ == xs@,
))]
pub fn copy_long(xs: &[i64]) -> Vec<i64> {
    let mut out: Vec<i64> = Vec::new();
    out.extend_from_slice(xs);
    out
}

/// Join a node at weight zero: both arrays grow by one.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == weights@.len(),
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
        nodes@.len() < i32::MAX,
    ensures
        result.nodes@.len() == nodes@.len() + 1,
        result.weights@.len() == weights@.len() + 1,
        result.nodes@.len() == result.weights@.len(),
        forall|j: int| #![trigger result.weights@[j]] (0 <= j < result.weights@.len()
            ==> 0 <= result.weights@[j] <= 2),
))]
pub fn join(nodes: &Vec<i64>, weights: &Vec<i64>, node: i64) -> Config {
    Config {
        nodes: append_long(nodes, node),
        weights: append_long(weights, 0),
    }
}

/// Leave by node: both arrays shrink by one when the node is present.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == weights@.len(),
        nodes@.len() < i32::MAX,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
    ensures
        result.nodes@.len() == result.weights@.len(),
        result.nodes@.len() == nodes@.len() || result.nodes@.len() == nodes@.len() - 1,
        forall|j: int| #![trigger result.weights@[j]] (0 <= j < result.weights@.len()
            ==> 0 <= result.weights@[j] <= 2),
))]
pub fn leave(nodes: &Vec<i64>, weights: &Vec<i64>, node: i64) -> Config {
    let at = index_of(nodes, node);
    if at < 0 {
        Config {
            nodes: copy_long(nodes),
            weights: copy_long(weights),
        }
    } else {
        Config {
            nodes: remove_at(nodes, at as usize),
            weights: remove_at(weights, at as usize),
        }
    }
}

/// Double every weight: exact positive scaling, the global operation.
#[cfg_attr(verus_only, verus_spec(result =>
    requires forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 1),
    ensures
        result@.len() == weights@.len(),
        forall|j: int| 0 <= j < weights@.len() ==> result@[j] == 2 * weights@[j],
        forall|j: int| #![trigger result@[j]] (0 <= j < result@.len() ==> 0 <= result@[j] <= 2),
))]
pub fn double_all(weights: &Vec<i64>) -> Vec<i64> {
    let mut out: Vec<i64> = vec![0i64; weights.len()];
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            out@.len() == weights@.len(),
            forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 1),
            forall|j: int| 0 <= j < i ==> out@[j] == 2 * weights@[j],
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        out[i] = 2 * weights[i];
        i += 1;
    }
    out
}

/// Halve every weight: exact only when every weight is even, so an odd weight
/// is refused by legality, never rounded down towards zero.
#[cfg_attr(verus_only, verus_spec(result =>
    requires forall|j: int| #![trigger weights@[j]]
        (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2 && weights@[j] % 2 == 0),
    ensures
        result@.len() == weights@.len(),
        forall|j: int| 0 <= j < weights@.len() ==> result@[j] == weights@[j] / 2,
        forall|j: int| #![trigger result@[j]] (0 <= j < result@.len() ==> 0 <= result@[j] <= 2),
))]
pub fn halve_all(weights: &Vec<i64>) -> Vec<i64> {
    let mut out: Vec<i64> = vec![0i64; weights.len()];
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= weights@.len(),
            out@.len() == weights@.len(),
            forall|j: int| 0 <= j < weights@.len()
                ==> 0 <= weights@[j] <= 2 && weights@[j] % 2 == 0,
            forall|j: int| 0 <= j < i ==> out@[j] == weights@[j] / 2,
        decreases weights@.len() - i,
    ))]
    while i < weights.len() {
        out[i] = weights[i] / 2;
        i += 1;
    }
    out
}

/// Apply one operation, legal by the caller's guard, returning the new
/// configuration. The arithmetic is in range because the legality contract
/// bounds the weight before the increment and after the decrement, and the
/// configuration grows by at most one member.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        nodes@.len() == weights@.len(),
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
        is_legal(nodes, weights, op),
        nodes@.len() < i32::MAX,
    ensures
        result.nodes@.len() == result.weights@.len(),
        result.nodes@.len() <= nodes@.len() + 1,
        forall|j: int| #![trigger result.weights@[j]] (0 <= j < result.weights@.len()
            ==> 0 <= result.weights@[j] <= 2),
))]
pub fn apply_one(nodes: &Vec<i64>, weights: &Vec<i64>, op: Op) -> Config {
    match op {
        Op::Void => Config {
            nodes: copy_long(nodes),
            weights: copy_long(weights),
        },
        Op::Join(n) => join(nodes, weights, n),
        Op::Increment(n) => Config {
            nodes: copy_long(nodes),
            weights: with_weight_at(
                weights,
                index_of(nodes, n) as usize,
                weight_of(nodes, weights, n) + 1,
            ),
        },
        Op::Decrement(n) => Config {
            nodes: copy_long(nodes),
            weights: with_weight_at(
                weights,
                index_of(nodes, n) as usize,
                weight_of(nodes, weights, n) - 1,
            ),
        },
        Op::Leave(n) => leave(nodes, weights, n),
        Op::Double => Config {
            nodes: copy_long(nodes),
            weights: double_all(weights),
        },
        Op::Halve => Config {
            nodes: copy_long(nodes),
            weights: halve_all(weights),
        },
        Op::Nominate(_f, _o) => Config {
            nodes: copy_long(nodes),
            weights: copy_long(weights),
        },
    }
}

/// The suffix of the operations at `from`: what is left when `from` have been
/// consumed. Hand-rolled so its length is a proved fact.
#[cfg_attr(verus_only, verus_spec(result =>
    requires from <= ops@.len(),
    ensures result@.len() == ops@.len() - from,
))]
pub fn suffix(ops: &[Op], from: usize) -> Vec<Op> {
    let mut out: Vec<Op> = Vec::new();
    let mut i: usize = from;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            from <= i <= ops@.len(),
            out@.len() == i - from,
        decreases ops@.len() - i,
    ))]
    while i < ops.len() {
        out.push(ops[i]);
        i += 1;
    }
    out
}

/// Gallery one: the indexed while. The loop invariant and the variant are
/// written for the prover: `i` is the count consumed, the configuration is
/// always the last good state, and the remaining work decreases.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c0.nodes@.len() == c0.weights@.len(),
        forall|j: int| #![trigger c0.weights@[j]] (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
        c0.nodes@.len() + ops@.len() < i32::MAX,
    ensures
        result.consumed <= ops@.len(),
        result.remaining@.len() == ops@.len() - result.consumed,
        result.config.nodes@.len() + result.remaining@.len() < i32::MAX,
))]
pub fn reduce_indexed(c0: Config, ops: &[Op]) -> Result {
    let mut nodes = c0.nodes;
    let mut weights = c0.weights;
    let mut i: usize = 0;
    let mut eras: i64 = 0;
    let mut slots: i64 = 0;
    let mut views: i64 = 0;
    let mut carrier = false;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= ops@.len(),
            ops@.len() < i32::MAX,
            0 <= eras <= i as int,
            0 <= slots <= i as int,
            0 <= views <= 0xFFFFFFFF * (i as int),
            nodes@.len() == weights@.len(),
            forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
            nodes@.len() + (ops@.len() - i) < i32::MAX,
        decreases ops@.len() - i,
    ))]
    while i < ops.len() {
        let legal_now = legal(&nodes, &weights, ops[i]);
        if !legal_now {
            break;
        }
        #[cfg(verus_only)]
        proof! {
            assert(is_legal(&nodes, &weights, ops[i as int]));
        }
        let advance = view_advance(&nodes, &weights, ops[i]);
        let next = apply_one(&nodes, &weights, ops[i]);
        nodes = next.nodes;
        weights = next.weights;
        if advances_era(ops[i]) {
            eras += 1;
        }
        if advances_slot(ops[i], carrier) {
            slots += 1;
        }
        views += advance;
        carrier = advances_era(ops[i]);
        i += 1;
    }
    Result {
        config: Config { nodes, weights },
        remaining: suffix(ops, i),
        consumed: i,
        eras,
        slots,
        views,
    }
}

/// Gallery two: for-each with a stop flag. Same contract, same fold; the flag
/// is early termination without an index, and `iter.index()` is what the
/// prover counts iterations with.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c0.nodes@.len() == c0.weights@.len(),
        forall|j: int| #![trigger c0.weights@[j]] (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
        c0.nodes@.len() + ops@.len() < i32::MAX,
    ensures
        result.consumed <= ops@.len(),
        result.remaining@.len() == ops@.len() - result.consumed,
        result.config.nodes@.len() + result.remaining@.len() < i32::MAX,
))]
pub fn reduce_for_each(c0: Config, ops: &[Op]) -> Result {
    let mut nodes = c0.nodes;
    let mut weights = c0.weights;
    let mut consumed: usize = 0;
    let mut eras: i64 = 0;
    let mut slots: i64 = 0;
    let mut views: i64 = 0;
    let mut stopped = false;
    let mut carrier = false;
    #[cfg_attr(verus_only, verus_spec(iter =>
        invariant
            0 <= consumed <= iter.index(),
            iter.index() <= ops@.len(),
            ops@.len() < i32::MAX,
            0 <= eras <= consumed as int,
            0 <= slots <= consumed as int,
            0 <= views <= 0xFFFFFFFF * (consumed as int),
            nodes@.len() == weights@.len(),
            forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
            nodes@.len() + (ops@.len() - consumed) < i32::MAX,
    ))]
    for op in ops.iter() {
        let legal_now = legal(&nodes, &weights, *op);
        if stopped || !legal_now {
            stopped = true;
            continue;
        }
        #[cfg(verus_only)]
        proof! {
            assert(is_legal(&nodes, &weights, *op));
        }
        let advance = view_advance(&nodes, &weights, *op);
        let next = apply_one(&nodes, &weights, *op);
        nodes = next.nodes;
        weights = next.weights;
        if advances_era(*op) {
            eras += 1;
        }
        if advances_slot(*op, carrier) {
            slots += 1;
        }
        views += advance;
        carrier = advances_era(*op);
        consumed += 1;
    }
    Result {
        config: Config { nodes, weights },
        remaining: suffix(ops, consumed),
        consumed,
        eras,
        slots,
        views,
    }
}

/// Gallery three: head/tail recursion, the literal foldLeft shape. The tail
/// shrinks by one at every call, which is the termination measure.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c.nodes@.len() == c.weights@.len(),
        forall|j: int| #![trigger c.weights@[j]] (0 <= j < c.weights@.len() ==> 0 <= c.weights@[j] <= 2),
        consumed + tail@.len() < i32::MAX,
        c.nodes@.len() + tail@.len() < i32::MAX,
        0 <= eras <= consumed as int,
        0 <= slots <= consumed as int,
        0 <= views <= 0xFFFFFFFF * (consumed as int),
    ensures
        result.consumed >= consumed,
        result.remaining@.len() == tail@.len() + consumed - result.consumed,
        result.config.nodes@.len() + result.remaining@.len() < i32::MAX,
    decreases tail@.len(),
))]
pub fn fold_left(
    c: Config,
    tail: Vec<Op>,
    consumed: usize,
    eras: i64,
    slots: i64,
    views: i64,
    carrier: bool,
) -> Result {
    let stop = tail.is_empty() || !legal(&c.nodes, &c.weights, tail[0]);
    if stop {
        return Result {
            config: c,
            remaining: tail,
            consumed,
            eras,
            slots,
            views,
        };
    }
    #[cfg(verus_only)]
    proof! {
        assert(is_legal(&c.nodes, &c.weights, tail[0]));
    }
    let era_step: i64 = if advances_era(tail[0]) { 1 } else { 0 };
    let slot_step: i64 = if advances_slot(tail[0], carrier) {
        1
    } else {
        0
    };
    fold_left(
        apply_one(&c.nodes, &c.weights, tail[0]),
        suffix(&tail, 1),
        consumed + 1,
        eras + era_step,
        slots + slot_step,
        views + view_advance(&c.nodes, &c.weights, tail[0]),
        advances_era(tail[0]),
    )
}

/// Gallery three's entry point: the recursive fold from zero consumed.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c0.nodes@.len() == c0.weights@.len(),
        forall|j: int| #![trigger c0.weights@[j]] (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
        c0.nodes@.len() + ops@.len() < i32::MAX,
    ensures
        result.consumed <= ops@.len(),
        result.remaining@.len() == ops@.len() - result.consumed,
        result.config.nodes@.len() + result.remaining@.len() < i32::MAX,
))]
pub fn reduce_recursive(c0: Config, ops: Vec<Op>) -> Result {
    fold_left(c0, ops, 0, 0, 0, 0, false)
}
