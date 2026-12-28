use vstd::prelude::*;

verus! {

/// Direct sequence sums: the loop contracts name `Seq::take`, not an indexed
/// prefix-recursion helper.
pub open spec fn bounded(weights: Seq<i64>) -> bool {
    forall|j: int| #![trigger weights[j]]
        0 <= j < weights.len() ==> 0 <= weights[j] <= 2
}

pub open spec fn direct_sum(values: Seq<i64>) -> int
    decreases values.len(),
{
    if values.len() == 0 {
        0
    } else {
        direct_sum(values.drop_last()) + values.last()
    }
}

pub open spec fn selected_prefix(
    weights: Seq<i64>,
    selected: Seq<bool>,
    n: int,
) -> Seq<i64>
    recommends
        weights.len() == selected.len(),
        0 <= n <= weights.len(),
{
    Seq::new(n as nat, |j: int| if selected[j] { weights[j] } else { 0 })
}

pub open spec fn total_value(weights: Seq<i64>) -> int {
    direct_sum(weights)
}

pub open spec fn masked_total_value(weights: Seq<i64>, selected: Seq<bool>) -> int
    recommends weights.len() == selected.len(),
{
    direct_sum(selected_prefix(weights, selected, weights.len() as int))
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
    let mut i = 0usize;
    while i < weights.len()
        invariant
            i <= weights.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            sum as int == direct_sum(weights@.take(i as int)),
            0 <= sum as int <= 2 * i as int,
        decreases weights@.len() - i,
    {
        proof {
            let next = weights@.take((i + 1) as int);
            assert(weights@.take(i as int) == next.drop_last());
            assert(next.last() == weights@[i as int]);
        }
        sum += weights[i];
        i += 1;
    }
    proof {
        assert(weights@.take(weights@.len() as int) == weights@);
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
    let mut i = 0usize;
    while i < weights.len()
        invariant
            weights@.len() == selected@.len(),
            i <= weights.len(),
            weights@.len() < i32::MAX,
            bounded(weights@),
            sum as int == direct_sum(selected_prefix(weights@, selected@, i as int)),
            0 <= sum as int <= 2 * i as int,
        decreases weights@.len() - i,
    {
        proof {
            let next = selected_prefix(weights@, selected@, (i + 1) as int);
            assert(next.drop_last() == selected_prefix(weights@, selected@, i as int));
            assert(next.last() == if selected@[i as int] { weights@[i as int] } else { 0 });
        }
        if selected[i] {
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
