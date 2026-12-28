// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Race strategy: a recursive specification function, with executable loops
/// proved against it. No aggregate notation and no weakened postcondition.
public final class ProofModel {
    private ProofModel() {}

    /// The mathematical sum of the first n weights, recursively defined.
    //@ requires weights != null;
    //@ requires 0 <= n && n <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures n == 0 ==> \result == 0;
    //@ ensures n > 0 ==> \result == weights[n - 1] + sumTo(weights, n - 1);
    //@ ensures 0 <= \result && \result <= 2 * n;
    //@ pure
    static long sumTo(long[] weights, int n) {
        if (n == 0) {
            return 0;
        }
        return weights[n - 1] + sumTo(weights, n - 1);
    }

    /// The mathematical sum of selected weights among the first n entries.
    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires 0 <= n && n <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures n == 0 ==> \result == 0;
    //@ ensures n > 0 && selected[n - 1] ==>
    //@   \result == weights[n - 1] + maskedSumTo(weights, selected, n - 1);
    //@ ensures n > 0 && !selected[n - 1] ==>
    //@   \result == maskedSumTo(weights, selected, n - 1);
    //@ ensures 0 <= \result && \result <= 2 * n;
    //@ pure
    static long maskedSumTo(long[] weights, boolean[] selected, int n) {
        if (n == 0) {
            return 0;
        }
        if (selected[n - 1]) {
            return weights[n - 1] + maskedSumTo(weights, selected, n - 1);
        }
        return maskedSumTo(weights, selected, n - 1);
    }

    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == sumTo(weights, weights.length);
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long total(long[] weights) {
        long sum = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining sum == sumTo(weights, i);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            sum += weights[i];
            i++;
        }
        return sum;
    }

    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == maskedSumTo(weights, selected, selected.length);
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long maskedTotal(long[] weights, boolean[] selected) {
        long sum = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining sum == maskedSumTo(weights, selected, i);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            if (selected[i]) {
                sum += weights[i];
            }
            i++;
        }
        return sum;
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
