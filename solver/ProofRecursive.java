// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Race strategy: recursion instead of loops, with direct \sum contracts.
public final class ProofRecursive {
    private ProofRecursive() {}

    //@ requires weights != null;
    //@ requires 0 <= from && from <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == (\sum int j; from <= j && j < weights.length; weights[j]);
    //@ ensures 0 <= \result && \result <= 2 * (weights.length - from);
    //@ pure
    static long totalRange(long[] weights, int from) {
        if (from == weights.length) {
            return 0;
        }
        return weights[from] + totalRange(weights, from + 1);
    }

    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires 0 <= from && from <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == (\sum int j; from <= j && j < weights.length && selected[j]; weights[j]);
    //@ ensures 0 <= \result && \result <= 2 * (weights.length - from);
    //@ pure
    static long maskedRange(long[] weights, boolean[] selected, int from) {
        if (from == weights.length) {
            return 0;
        }
        if (selected[from]) {
            return weights[from] + maskedRange(weights, selected, from + 1);
        }
        return maskedRange(weights, selected, from + 1);
    }

    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == (\sum int j; 0 <= j && j < weights.length; weights[j]);
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long total(long[] weights) {
        return totalRange(weights, 0);
    }

    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == (\sum int j; 0 <= j && j < weights.length && selected[j]; weights[j]);
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long maskedTotal(long[] weights, boolean[] selected) {
        return maskedRange(weights, selected, 0);
    }

    //@ requires 0 <= quorumWeight && quorumWeight <= Long.MAX_VALUE / 2;
    //@ requires 0 <= totalWeight && totalWeight <= Long.MAX_VALUE / 2;
    //@ assignable \nothing;
    //@ ensures \result <==> 2 * quorumWeight > totalWeight;
    //@ pure
    static boolean strictMajority(long quorumWeight, long totalWeight) {
        return 2 * quorumWeight > totalWeight;
    }

    //@ requires before != null && after != null && responseSet != null;
    //@ requires before.length == after.length && after.length == responseSet.length;
    //@ requires (\forall int j; 0 <= j && j < before.length;
    //@           0 <= before[j] && before[j] <= 2 && 0 <= after[j] && after[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result <==> (strictMajority(maskedTotal(before, responseSet), total(before))
    //@                     && strictMajority(maskedTotal(after, responseSet), total(after)));
    //@ pure
    static boolean majorityAtBothEnds(long[] before, long[] after, boolean[] responseSet) {
        return strictMajority(maskedTotal(before, responseSet), total(before))
            && strictMajority(maskedTotal(after, responseSet), total(after));
    }
}
