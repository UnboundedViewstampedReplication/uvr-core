// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Race baseline: plain accumulators, no aggregate contracts at all.
public final class ProofAccumulator {
    private ProofAccumulator() {}

    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long total(long[] weights) {
        long sum = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining 0 <= sum && sum <= 2 * i;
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
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long maskedTotal(long[] weights, boolean[] selected) {
        long sum = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining 0 <= sum && sum <= 2 * i;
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
