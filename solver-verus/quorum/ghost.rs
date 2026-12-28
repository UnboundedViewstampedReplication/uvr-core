use vstd::prelude::*;

verus! {

/// Ghost mathematical accumulators shadow each executable sum. The ghost state
/// carries the exact prefix value and its bounds across every transition.
pub open spec fn bounded(weights: Seq<i64>) -> bool {
    forall|j: int| #![trigger weights[j]]
        0 <= j < weights.len() ==> 0 <= weights[j] <= 2
}

pub open spec fn sum_to(weights: Seq<i64>, n: int) -> int
    recommends 0 <= n <= weights.len(),
    decreases n
        when 0 <= n <= weights.len()
{
    if n == 0 {
        0
    } else {
        weights[n - 1] + sum_to(weights, n - 1)
    }
}

pub open spec fn masked_sum_to(weights: Seq<i64>, selected: Seq<bool>, n: int) -> int
    recommends
        weights.len() == selected.len(),
        0 <= n <= weights.len(),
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

pub open spec fn total_value(weights: Seq<i64>) -> int {
    sum_to(weights, weights.len() as int)
}

pub open spec fn masked_total_value(weights: Seq<i64>, selected: Seq<bool>) -> int
    recommends weights.len() == selected.len(),
{
    masked_sum_to(weights, selected, weights.len() as int)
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

fn total(weights: &Vec<i64>) -> (result: i64)
    requires
        weights@.len() < i32::MAX,
        bounded(weights@),
    ensures
        result as int == total_value(weights@),
        0 <= result as int <= 2 * weights@.len(),
{
    let mut sum = 0i64;
    let ghost mut mathematical_sum: int = 0int;
    let mut i = 0usize;
    while i < weights.len()
        invariant
            i <= weights.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            mathematical_sum == sum_to(weights@, i as int),
            sum as int == mathematical_sum,
            0 <= mathematical_sum <= 2 * i as int,
        decreases weights@.len() - i,
    {
        proof {
            mathematical_sum = mathematical_sum + weights@[i as int] as int;
        }
        sum += weights[i];
        i += 1;
    }
    sum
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
    let mut sum = 0i64;
    let ghost mut mathematical_sum: int = 0int;
    let mut i = 0usize;
    while i < weights.len()
        invariant
            weights@.len() == selected@.len(),
            i <= weights.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            mathematical_sum == masked_sum_to(weights@, selected@, i as int),
            sum as int == mathematical_sum,
            0 <= mathematical_sum <= 2 * i as int,
        decreases weights@.len() - i,
    {
        if selected[i] {
            proof {
                mathematical_sum = mathematical_sum + weights@[i as int] as int;
            }
            sum += weights[i];
        }
        i += 1;
    }
    sum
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
