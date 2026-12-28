use vstd::prelude::*;

verus! {

/// Head/tail recursion for both the mathematical ranges and their executable
/// implementations. No loop carries the sum contract.
pub open spec fn bounded(weights: Seq<i64>) -> bool {
    forall|j: int| #![trigger weights[j]]
        0 <= j < weights.len() ==> 0 <= weights[j] <= 2
}

pub open spec fn sum_from(weights: Seq<i64>, from: int) -> int
    recommends 0 <= from <= weights.len(),
    decreases weights.len() - from
        when 0 <= from <= weights.len()
{
    if from == weights.len() {
        0
    } else {
        weights[from] + sum_from(weights, from + 1)
    }
}

pub open spec fn masked_sum_from(
    weights: Seq<i64>,
    selected: Seq<bool>,
    from: int,
) -> int
    recommends
        weights.len() == selected.len(),
        0 <= from <= weights.len(),
    decreases weights.len() - from
        when weights.len() == selected.len() && 0 <= from <= weights.len()
{
    if from == weights.len() {
        0
    } else if selected[from] {
        weights[from] + masked_sum_from(weights, selected, from + 1)
    } else {
        masked_sum_from(weights, selected, from + 1)
    }
}

pub open spec fn total_value(weights: Seq<i64>) -> int {
    sum_from(weights, 0)
}

pub open spec fn masked_total_value(weights: Seq<i64>, selected: Seq<bool>) -> int
    recommends weights.len() == selected.len(),
{
    masked_sum_from(weights, selected, 0)
}

pub open spec fn strict_majority_value(quorum_weight: int, total_weight: int) -> bool {
    2 * quorum_weight > total_weight
}

pub open spec fn margin_value(weights: Seq<i64>, selected: Seq<bool>) -> int
    recommends weights.len() == selected.len(),
{
    2 * masked_total_value(weights, selected) - total_value(weights)
}

pub open spec fn majority_at_both_ends_value(
    before: Seq<i64>,
    after: Seq<i64>,
    response_set: Seq<bool>,
) -> bool
    recommends
        before.len() == after.len(),
        after.len() == response_set.len(),
{
    &&& strict_majority_value(masked_total_value(before, response_set), total_value(before))
    &&& strict_majority_value(masked_total_value(after, response_set), total_value(after))
}

fn total_range(weights: &Vec<i64>, from: usize) -> (result: i64)
    requires
        from <= weights@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == sum_from(weights@, from as int),
        0 <= result as int <= 2 * (weights@.len() - from as int),
    decreases weights@.len() - from,
{
    if from == weights.len() {
        0
    } else {
        let tail = total_range(weights, from + 1);
        weights[from] + tail
    }
}

fn total(weights: &Vec<i64>) -> (result: i64)
    requires
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == total_value(weights@),
        0 <= result as int <= 2 * weights@.len(),
{
    total_range(weights, 0)
}

fn masked_range(
    weights: &Vec<i64>,
    selected: &Vec<bool>,
    from: usize,
) -> (result: i64)
    requires
        weights@.len() == selected@.len(),
        from <= weights@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == masked_sum_from(weights@, selected@, from as int),
        0 <= result as int <= 2 * (weights@.len() - from as int),
    decreases weights@.len() - from,
{
    if from == weights.len() {
        0
    } else {
        let tail = masked_range(weights, selected, from + 1);
        if selected[from] {
            weights[from] + tail
        } else {
            tail
        }
    }
}

fn masked_total(weights: &Vec<i64>, selected: &Vec<bool>) -> (result: i64)
    requires
        weights@.len() == selected@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == masked_total_value(weights@, selected@),
        0 <= result as int <= 2 * weights@.len(),
{
    masked_range(weights, selected, 0)
}

fn strict_majority(quorum_weight: i64, total_weight: i64) -> (result: bool)
    requires
        0 <= quorum_weight <= i64::MAX / 2,
        0 <= total_weight <= i64::MAX / 2,
    ensures
        result == strict_majority_value(quorum_weight as int, total_weight as int),
{
    2 * quorum_weight > total_weight
}

fn margin(weights: &Vec<i64>, selected: &Vec<bool>) -> (result: i64)
    requires
        weights@.len() == selected@.len(),
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == margin_value(weights@, selected@),
        (result > 0) == strict_majority_value(
            masked_total_value(weights@, selected@),
            total_value(weights@),
        ),
{
    let quorum_weight = masked_total(weights, selected);
    let total_weight = total(weights);
    2 * quorum_weight - total_weight
}

fn majority_at_both_ends(
    before: &Vec<i64>,
    after: &Vec<i64>,
    response_set: &Vec<bool>,
) -> (result: bool)
    requires
        before@.len() == after@.len(),
        after@.len() == response_set@.len(),
        before@.len() < i32::MAX,
        bounded(before@),
        bounded(after@),
    ensures
        result == majority_at_both_ends_value(before@, after@, response_set@),
        result == (margin_value(before@, response_set@) > 0
            && margin_value(after@, response_set@) > 0),
{
    let before_quorum = masked_total(before, response_set);
    let before_total = total(before);
    let after_quorum = masked_total(after, response_set);
    let after_total = total(after);
    strict_majority(before_quorum, before_total) && strict_majority(after_quorum, after_total)
}

fn main() {
}

}
