// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Race strategy: prefix sums as array slots, with no \sum anywhere.
public final class ProofPrefix {
    private ProofPrefix() {}

    //@ requires weights != null;
    //@ requires weights.length < Integer.MAX_VALUE;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result.length == weights.length + 1;
    //@ ensures \result[0] == 0;
    //@ ensures (\forall int j; 0 <= j && j < weights.length;
    //@          \result[j + 1] == \result[j] + weights[j]);
    //@ ensures (\forall int j; 0 <= j && j <= weights.length;
    //@          0 <= \result[j] && \result[j] <= 2 * j);
    static long[] prefixSums(long[] weights) {
        long[] out = new long[weights.length + 1];
        out[0] = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining out[0] == 0;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              out[j + 1] == out[j] + weights[j]);
        //@ maintaining (\forall int j; 0 <= j && j <= i; 0 <= out[j] && out[j] <= 2 * j);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            out[i + 1] = out[i] + weights[i];
            i++;
        }
        return out;
    }

    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires weights.length < Integer.MAX_VALUE;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result.length == weights.length + 1;
    //@ ensures \result[0] == 0;
    //@ ensures (\forall int j; 0 <= j && j < weights.length;
    //@          \result[j + 1] == \result[j] + (selected[j] ? weights[j] : 0));
    //@ ensures (\forall int j; 0 <= j && j <= weights.length;
    //@          0 <= \result[j] && \result[j] <= 2 * j);
    static long[] maskedPrefixSums(long[] weights, boolean[] selected) {
        long[] out = new long[weights.length + 1];
        out[0] = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining out[0] == 0;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              out[j + 1] == out[j] + (selected[j] ? weights[j] : 0));
        //@ maintaining (\forall int j; 0 <= j && j <= i; 0 <= out[j] && out[j] <= 2 * j);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            out[i + 1] = out[i] + (selected[i] ? weights[i] : 0);
            i++;
        }
        return out;
    }

    //@ requires weights != null;
    //@ requires weights.length < Integer.MAX_VALUE;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long total(long[] weights) {
        return prefixSums(weights)[weights.length];
    }

    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires weights.length < Integer.MAX_VALUE;
    //@ requires (\forall int j; 0 <= j && j < weights.length; 0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    static long maskedTotal(long[] weights, boolean[] selected) {
        return maskedPrefixSums(weights, selected)[selected.length];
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
    //@ requires before.length < Integer.MAX_VALUE;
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
