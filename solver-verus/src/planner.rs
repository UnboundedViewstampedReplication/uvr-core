//! The UVR planner: bounded construction of reconfiguration plans, the
//! Verus mirror of `UvrPlanner.java`.
//!
//! Abstract versus concrete: the abstract capability is that UVR solves to
//! create a plan; this is the concrete planner half, constructing bounded
//! candidate paths and returning one only when the reducer consumes it
//! fully and reaches the goal. Solving is separated from applying: the host
//! applies a returned plan by running the same reducer.
//!
//! Every candidate is checked by the reducer in [`crate`] before it can be
//! returned. The search is exhaustive over the three possible starting
//! weights (zero, one and two) for removal and replacement. Leader-moving
//! candidates exhaust the positive view offsets through one full voter cycle,
//! truncated at the u32 view boundary. No returned plan exceeds seven
//! operations.
//!
//! A result with no operations means that no candidate in that finite space
//! was both consumed in full and reached the requested goal. Its reduction
//! still exposes the last attempt, including the remaining suffix and the
//! independent era, slot and view deltas. A host applies a non-empty result by
//! running the same reducer over the same starting configuration, view and
//! operations.
//!
//! Replacement is addition then removal, with its nomination rider last.
//! MoveLeader and Replace both certify the primary selected by
//! [`crate::primary_node`] at the final view; no leader state is invented
//! outside that reducer model.
//!
//! TODO(deferred): as in `UvrPlanner.java`, a simple leader change needs no
//! search — a standalone Nominate is sent directly and the reducer
//! validates it. The standalone path and its own-slot commitment rule are
//! not yet modelled here.
//!
//! The contracts are the JML contracts clause for clause. The mapping from
//! JML to Verus, and the handful of facts JML carried implicitly, are set out
//! in `README.md`.

#[cfg(verus_only)]
use crate::{primary_value, weight_value};
#[cfg(verus_only)]
use vstd::prelude::*;

use crate::{Config, Op, copy_long, primary_node, reduce_indexed, weight_of};

/// The u32 view domain's last legal view.
#[cfg_attr(verus_only, verus_verify)]
pub const MAX_VIEW: i64 = 0xFFFF_FFFF;

#[cfg(verus_only)]
verus! {

/// Whether the arrays are in the reducer's scalar-array domain. The Java
/// predicate is stated over the `Config` record's accessors; here it is
/// arithmetic over array slots, the reducer's own shape.
pub open spec fn in_domain(nodes: &Vec<i64>, weights: &Vec<i64>) -> bool {
    nodes@.len() == weights@.len()
        && forall|j: int| #![trigger weights@[j]]
            (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2)
}

/// The goal predicate over the starting state and reduced state. Addition
/// creates a unit voter; removal deletes the identity; replacement also
/// transfers the outgoing member's weight. Leader goals require an actual
/// positive view movement and name the primary at the resulting view.
pub open spec fn goal_holds(
    start_nodes: &Vec<i64>, start_weights: &Vec<i64>, start_view: int,
    goal: Goal,
    end_nodes: &Vec<i64>, end_weights: &Vec<i64>, final_view: int,
) -> bool {
    match goal {
        Goal::Add(n) => weight_value(end_nodes, end_weights, n) == 1,
        Goal::Remove(n) => weight_value(end_nodes, end_weights, n) == -1,
        Goal::MoveLeader(n) => {
            &&& final_view > start_view
            &&& primary_value(end_nodes, end_weights, final_view) == n
        },
        Goal::Replace(out, inc, leader) => {
            &&& weight_value(start_nodes, start_weights, out) >= 0
            &&& weight_value(end_nodes, end_weights, out) == -1
            &&& weight_value(end_nodes, end_weights, inc)
                == weight_value(start_nodes, start_weights, out)
            &&& final_view > start_view
            &&& primary_value(end_nodes, end_weights, final_view) == leader
        },
    }
}

}

/// The goals this bounded planner can certify. Replace names the primary to
/// elect after the membership edit, so its final rider is explicit.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Goal {
    Add(i64),
    Remove(i64),
    MoveLeader(i64),
    Replace(i64, i64, i64),
}

/// A self-describing certificate and its reducer report. Empty operations are
/// a refusal and have `goal_satisfied == false`; otherwise operations are
/// exactly the candidate witnessed by reduction and the goal is satisfied.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Result {
    pub start: Config,
    pub start_view: i64,
    pub goal: Goal,
    pub operations: Vec<Op>,
    pub reduction: crate::Result,
    pub goal_satisfied: bool,
}

/// Specification-visible membership weight, delegated to the reducer.
#[cfg_attr(verus_only, verus_spec(r =>
    requires
        nodes@.len() == weights@.len(),
        nodes@.len() < i32::MAX,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
    ensures r == weight_value(nodes, weights, node),
))]
pub fn weight(nodes: &Vec<i64>, weights: &Vec<i64>, node: i64) -> i64 {
    weight_of(nodes, weights, node)
}

/// Specification-visible primary selection, delegated to the reducer.
#[cfg_attr(verus_only, verus_spec(r =>
    requires
        nodes@.len() == weights@.len(),
        weights@.len() < i32::MAX,
        forall|j: int| #![trigger weights@[j]] (0 <= j < weights@.len() ==> 0 <= weights@[j] <= 2),
        view >= 0,
    ensures r == primary_value(nodes, weights, view as int),
))]
pub fn primary(nodes: &Vec<i64>, weights: &Vec<i64>, view: i64) -> i64 {
    primary_node(nodes, weights, view)
}

/// Whether a configuration is in the reducer's scalar-array domain.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result == in_domain(&c.nodes, &c.weights),
))]
pub fn in_reducer_domain(c: &Config) -> bool {
    if c.nodes.len() != c.weights.len() {
        return false;
    }
    let mut i: usize = 0;
    #[cfg_attr(verus_only, verus_spec(
        invariant
            0 <= i <= c.weights@.len(),
            c.nodes@.len() == c.weights@.len(),
            forall|j: int| #![trigger c.weights@[j]] (0 <= j < i ==> 0 <= c.weights@[j] <= 2),
        decreases c.weights@.len() - i,
    ))]
    while i < c.weights.len() {
        if c.weights[i] < 0 || c.weights[i] > 2 {
            return false;
        }
        i += 1;
    }
    true
}

/// The goal predicate, executable form. The contract is the goal predicate
/// itself plus the per-goal clauses OpenJML carries through the acceptance
/// path.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        start_nodes@.len() == start_weights@.len(),
        start_nodes@.len() < i32::MAX,
        end_nodes@.len() == end_weights@.len(),
        end_nodes@.len() < i32::MAX,
        forall|j: int| #![trigger start_weights@[j]]
            (0 <= j < start_weights@.len() ==> 0 <= start_weights@[j] <= 2),
        forall|j: int| #![trigger end_weights@[j]]
            (0 <= j < end_weights@.len() ==> 0 <= end_weights@[j] <= 2),
        0 <= start_view && start_view <= final_view && final_view <= MAX_VIEW,
    ensures
        result == goal_holds(start_nodes, start_weights, start_view as int, goal,
                            end_nodes, end_weights, final_view as int),
        goal matches Goal::Add(n) ==>
            (result <==> weight_value(end_nodes, end_weights, n) == 1),
        goal matches Goal::Remove(n) ==>
            (result <==> weight_value(end_nodes, end_weights, n) == -1),
        goal matches Goal::MoveLeader(n) ==>
            (result <==> (final_view > start_view
                && primary_value(end_nodes, end_weights, final_view as int) == n)),
        goal matches Goal::Replace(out, inc, leader) ==>
            (result <==> (weight_value(start_nodes, start_weights, out) >= 0
                && weight_value(end_nodes, end_weights, out) == -1
                && weight_value(end_nodes, end_weights, inc)
                    == weight_value(start_nodes, start_weights, out)
                && final_view > start_view
                && primary_value(end_nodes, end_weights, final_view as int) == leader)),
))]
pub fn goal_met(
    start_nodes: &Vec<i64>,
    start_weights: &Vec<i64>,
    start_view: i64,
    goal: Goal,
    end_nodes: &Vec<i64>,
    end_weights: &Vec<i64>,
    final_view: i64,
) -> bool {
    match goal {
        Goal::Add(n) => weight(end_nodes, end_weights, n) == 1,
        Goal::Remove(n) => weight(end_nodes, end_weights, n) == -1,
        Goal::MoveLeader(n) => {
            final_view > start_view && primary(end_nodes, end_weights, final_view) == n
        }
        Goal::Replace(out, inc, leader) => {
            let old_weight = weight(start_nodes, start_weights, out);
            old_weight >= 0
                && weight(end_nodes, end_weights, out) == -1
                && weight(end_nodes, end_weights, inc) == old_weight
                && final_view > start_view
                && primary(end_nodes, end_weights, final_view) == leader
        }
    }
}

/// A copy of the candidate's operations. The Java `Result` record aliases the
/// candidate array by reference; these signatures borrow it, so the accept
/// site copies here. The contract is exactly the copy: `result@ == ops@`.
#[cfg_attr(verus_only, verus_spec(result =>
    ensures result@ == ops@,
))]
fn copy_ops(ops: &[Op]) -> Vec<Op> {
    let mut out: Vec<Op> = Vec::new();
    out.extend_from_slice(ops);
    out
}

/// Append the nomination rider that every leader-moving candidate ends with.
/// The copy makes the candidate length and the rider's place explicit.
#[cfg_attr(verus_only, verus_spec(result =>
    requires prefix@.len() < i32::MAX,
    ensures
        result@.len() == prefix@.len() + 1,
        forall|j: int| 0 <= j < prefix@.len() ==> result@[j] == prefix@[j],
        result@[prefix@.len() as int] == Op::Nominate(from, offset),
))]
pub fn with_nomination(prefix: &[Op], from: i64, offset: i64) -> Vec<Op> {
    let mut candidate: Vec<Op> = Vec::new();
    candidate.extend_from_slice(prefix);
    candidate.push(Op::Nominate(from, offset));
    candidate
}

/// Validate one candidate. Only a fully consumed, goal-reaching candidate
/// with bounded counter movement is returned as a certificate. The reducer
/// report is retained for both acceptance and refusal.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c0.nodes@.len() == c0.weights@.len(),
        forall|j: int| #![trigger c0.weights@[j]]
            (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
        forall|j: int, k: int| #![trigger c0.nodes@[j], c0.nodes@[k]]
            (0 <= j < k < c0.nodes@.len() ==> c0.nodes@[j] != c0.nodes@[k]),
        candidate@.len() < i32::MAX,
        c0.nodes@.len() + candidate@.len() < i32::MAX,
        0 <= start_view && start_view <= MAX_VIEW,
    ensures
        result.start.nodes@ == c0.nodes@ && result.start.weights@ == c0.weights@,
        result.start_view == start_view && result.goal == goal,
        result.goal_satisfied == (result.operations@.len() > 0),
        result.operations@.len() == 0 || result.operations@ == candidate@,
        result.operations@.len() > 0 ==> result.reduction.remaining@.len() == 0
            && result.reduction.consumed == candidate@.len(),
        result.operations@.len() > 0 ==> 0 <= result.reduction.eras <= candidate@.len()
            && 0 <= result.reduction.slots <= candidate@.len()
            && 0 <= result.reduction.views <= MAX_VIEW - start_view,
        result.operations@.len() > 0 ==>
            in_domain(&result.reduction.config.nodes, &result.reduction.config.weights),
        result.operations@.len() > 0 ==>
            goal_holds(&c0.nodes, &c0.weights, start_view as int, goal,
                &result.reduction.config.nodes, &result.reduction.config.weights,
                (start_view + result.reduction.views) as int),
        goal matches Goal::Add(n) ==> (result.operations@.len() > 0 ==>
            weight_value(&result.reduction.config.nodes,
                &result.reduction.config.weights, n) == 1),
        goal matches Goal::Remove(n) ==> (result.operations@.len() > 0 ==>
            weight_value(&result.reduction.config.nodes,
                &result.reduction.config.weights, n) == -1),
        goal matches Goal::MoveLeader(n) ==> (result.operations@.len() > 0 ==>
            start_view + result.reduction.views > start_view
            && primary_value(&result.reduction.config.nodes,
                &result.reduction.config.weights,
                (start_view + result.reduction.views) as int) == n),
        goal matches Goal::Replace(out, inc, leader) ==> (result.operations@.len() > 0 ==>
            weight_value(&c0.nodes, &c0.weights, out) >= 0
            && weight_value(&result.reduction.config.nodes,
                &result.reduction.config.weights, out) == -1
            && weight_value(&result.reduction.config.nodes,
                &result.reduction.config.weights, inc)
                == weight_value(&c0.nodes, &c0.weights, out)
            && start_view + result.reduction.views > start_view
            && primary_value(&result.reduction.config.nodes,
                &result.reduction.config.weights,
                (start_view + result.reduction.views) as int) == leader),
))]
pub fn validate(c0: &Config, start_view: i64, goal: Goal, candidate: &[Op]) -> Result {
    let start = Config {
        nodes: copy_long(&c0.nodes),
        weights: copy_long(&c0.weights),
    };
    let reduction = reduce_indexed(
        Config {
            nodes: copy_long(&c0.nodes),
            weights: copy_long(&c0.weights),
        },
        candidate,
    );
    if candidate.is_empty()
        || !reduction.remaining.is_empty()
        || reduction.consumed != candidate.len()
        || reduction.eras < 0
        || reduction.eras > candidate.len() as i64
        || reduction.slots < 0
        || reduction.slots > candidate.len() as i64
        || reduction.views < 0
        || reduction.views > MAX_VIEW - start_view
    {
        return Result {
            start,
            start_view,
            goal,
            operations: Vec::new(),
            reduction,
            goal_satisfied: false,
        };
    }
    if !in_reducer_domain(&reduction.config) {
        return Result {
            start,
            start_view,
            goal,
            operations: Vec::new(),
            reduction,
            goal_satisfied: false,
        };
    }
    if !goal_met(
        &c0.nodes,
        &c0.weights,
        start_view,
        goal,
        &reduction.config.nodes,
        &reduction.config.weights,
        start_view + reduction.views,
    ) {
        return Result {
            start,
            start_view,
            goal,
            operations: Vec::new(),
            reduction,
            goal_satisfied: false,
        };
    }
    Result {
        start,
        start_view,
        goal,
        operations: copy_ops(candidate),
        reduction,
        goal_satisfied: true,
    }
}

/// Exhaust the positive nomination offsets through one possible final voter
/// cycle, or through the remaining u32 view domain when smaller. The same
/// search serves MoveLeader (empty prefix) and Replace (the membership
/// prefix), and every generated candidate goes through validate.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c0.nodes@.len() == c0.weights@.len(),
        forall|j: int| #![trigger c0.weights@[j]]
            (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
        forall|j: int, k: int| #![trigger c0.nodes@[j], c0.nodes@[k]]
            (0 <= j < k < c0.nodes@.len() ==> c0.nodes@[j] != c0.nodes@[k]),
        prefix@.len() <= 6,
        (goal matches Goal::MoveLeader(_)) || (goal matches Goal::Replace(_, _, _)),
        c0.nodes@.len() + prefix@.len() + 1 < i32::MAX,
        0 <= start_view && start_view <= MAX_VIEW,
    ensures
        result.start.nodes@ == c0.nodes@ && result.start.weights@ == c0.weights@,
        result.start_view == start_view && result.goal == goal,
        result.goal_satisfied == (result.operations@.len() > 0),
        result.operations@.len() == 0 || result.operations@.len() == prefix@.len() + 1,
        result.operations@.len() > 0 ==> result.reduction.remaining@.len() == 0
            && result.reduction.consumed == result.operations@.len(),
        result.operations@.len() > 0 ==> 0 <= result.reduction.eras <= result.operations@.len()
            && 0 <= result.reduction.slots <= result.operations@.len()
            && 0 <= result.reduction.views <= MAX_VIEW - start_view,
        result.operations@.len() > 0 ==> (
            in_domain(&result.reduction.config.nodes, &result.reduction.config.weights)
            && goal_holds(&c0.nodes, &c0.weights, start_view as int, goal,
                &result.reduction.config.nodes, &result.reduction.config.weights,
                (start_view + result.reduction.views) as int)),
))]
pub fn search_nomination(c0: &Config, start_view: i64, goal: Goal, prefix: &[Op]) -> Result {
    let voter_bound = c0.nodes.len() as i64 + 1;
    let view_bound = MAX_VIEW - start_view;
    let max_offset = if voter_bound < view_bound {
        voter_bound
    } else {
        view_bound
    };
    if max_offset == 0 {
        return validate(
            c0,
            start_view,
            goal,
            &with_nomination(prefix, start_view, 1),
        );
    }
    let mut offset: i64 = 1;
    let mut result = validate(
        c0,
        start_view,
        goal,
        &with_nomination(prefix, start_view, offset),
    );
    #[cfg_attr(verus_only, verus_spec(
        invariant
            1 <= offset <= max_offset,
            c0.nodes@.len() == c0.weights@.len(),
            forall|j: int| #![trigger c0.weights@[j]]
                (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
            forall|j: int, k: int| #![trigger c0.nodes@[j], c0.nodes@[k]]
                (0 <= j < k < c0.nodes@.len() ==> c0.nodes@[j] != c0.nodes@[k]),
            prefix@.len() <= 6,
            c0.nodes@.len() + prefix@.len() + 1 < i32::MAX,
            0 <= start_view && start_view <= MAX_VIEW,
            result.start.nodes@ == c0.nodes@ && result.start.weights@ == c0.weights@,
            result.start_view == start_view && result.goal == goal,
            result.goal_satisfied == (result.operations@.len() > 0),
            result.operations@.len() == 0 || result.operations@.len() == prefix@.len() + 1,
            result.operations@.len() > 0 ==> result.reduction.remaining@.len() == 0
                && result.reduction.consumed == result.operations@.len(),
            result.operations@.len() > 0 ==>
                0 <= result.reduction.eras <= result.operations@.len()
                && 0 <= result.reduction.slots <= result.operations@.len()
                && 0 <= result.reduction.views <= MAX_VIEW - start_view,
            result.operations@.len() > 0 ==> (
                in_domain(&result.reduction.config.nodes, &result.reduction.config.weights)
                && goal_holds(&c0.nodes, &c0.weights, start_view as int, goal,
                    &result.reduction.config.nodes, &result.reduction.config.weights,
                    (start_view + result.reduction.views) as int)),
        decreases max_offset - offset,
    ))]
    while result.operations.is_empty() && offset < max_offset {
        offset += 1;
        result = validate(
            c0,
            start_view,
            goal,
            &with_nomination(prefix, start_view, offset),
        );
    }
    result
}

/// Construct and validate a plan. Add has one canonical candidate. Remove
/// exhausts zero/one/two decrements before Leave. Replace exhausts the
/// corresponding add-then-remove prefixes, each with its leader rider last.
#[cfg_attr(verus_only, verus_spec(result =>
    requires
        c0.nodes@.len() == c0.weights@.len(),
        forall|j: int| #![trigger c0.weights@[j]]
            (0 <= j < c0.weights@.len() ==> 0 <= c0.weights@[j] <= 2),
        forall|j: int, k: int| #![trigger c0.nodes@[j], c0.nodes@[k]]
            (0 <= j < k < c0.nodes@.len() ==> c0.nodes@[j] != c0.nodes@[k]),
        c0.nodes@.len() < i32::MAX - 7,
        0 <= start_view && start_view <= MAX_VIEW,
    ensures
        result.start.nodes@ == c0.nodes@ && result.start.weights@ == c0.weights@,
        result.start_view == start_view && result.goal == goal,
        result.goal_satisfied == (result.operations@.len() > 0),
        result.operations@.len() <= 7,
        result.operations@.len() > 0 ==> result.reduction.remaining@.len() == 0
            && result.reduction.consumed == result.operations@.len(),
        result.operations@.len() > 0 ==> 0 <= result.reduction.eras <= result.operations@.len()
            && 0 <= result.reduction.slots <= result.operations@.len()
            && 0 <= result.reduction.views <= MAX_VIEW - start_view,
        result.operations@.len() > 0 ==> (
            in_domain(&result.reduction.config.nodes, &result.reduction.config.weights)
            && goal_holds(&c0.nodes, &c0.weights, start_view as int, goal,
                &result.reduction.config.nodes, &result.reduction.config.weights,
                (start_view + result.reduction.views) as int)),
))]
pub fn plan(c0: &Config, start_view: i64, goal: Goal) -> Result {
    match goal {
        Goal::Add(n) => validate(c0, start_view, goal, &[Op::Join(n), Op::Increment(n)]),
        Goal::Remove(n) => {
            let zero = validate(c0, start_view, goal, &[Op::Leave(n)]);
            if !zero.operations.is_empty() {
                return zero;
            }
            let one = validate(c0, start_view, goal, &[Op::Decrement(n), Op::Leave(n)]);
            if !one.operations.is_empty() {
                return one;
            }
            validate(
                c0,
                start_view,
                goal,
                &[Op::Decrement(n), Op::Decrement(n), Op::Leave(n)],
            )
        }
        Goal::MoveLeader(_) => search_nomination(c0, start_view, goal, &[]),
        Goal::Replace(out, inc, _) => {
            let zero = search_nomination(c0, start_view, goal, &[Op::Join(inc), Op::Leave(out)]);
            if !zero.operations.is_empty() {
                return zero;
            }
            let one = search_nomination(
                c0,
                start_view,
                goal,
                &[
                    Op::Join(inc),
                    Op::Increment(inc),
                    Op::Decrement(out),
                    Op::Leave(out),
                ],
            );
            if !one.operations.is_empty() {
                return one;
            }
            search_nomination(
                c0,
                start_view,
                goal,
                &[
                    Op::Join(inc),
                    Op::Increment(inc),
                    Op::Increment(inc),
                    Op::Decrement(out),
                    Op::Decrement(out),
                    Op::Leave(out),
                ],
            )
        }
    }
}
