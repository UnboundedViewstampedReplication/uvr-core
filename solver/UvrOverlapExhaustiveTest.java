import java.util.Arrays;

/// Closed-domain checks of the overlap boundary and primary selection.
public final class UvrOverlapExhaustiveTest {
    private static long[] weights(int code, int n) {
        long[] result = new long[n];
        for (int i = 0; i < n; i++) {
            result[i] = code % 3;
            code /= 3;
        }
        return result;
    }

    private static boolean[] mask(int bits, int n) {
        boolean[] result = new boolean[n];
        for (int i = 0; i < n; i++) result[i] = (bits & (1 << i)) != 0;
        return result;
    }

    private static boolean majority(long[] weights, boolean[] mask) {
        long total = 0, selected = 0;
        for (int i = 0; i < weights.length; i++) {
            total += weights[i];
            if (mask[i]) selected += weights[i];
        }
        return 2 * selected > total;
    }

    private static int primary(long[] weights, int view) {
        int[] voters = new int[weights.length];
        int count = 0;
        for (int i = 0; i < weights.length; i++) {
            if (weights[i] > 0) voters[count++] = i;
        }
        return count == 0 ? -1 : voters[view % count];
    }

    private static int promiseCases() {
        int cases = 0;
        boolean[] prospective = {false, true, true};
        for (int state = 0; state < 3; state++) for (int kind = 0; kind < 3; kind++)
            for (int sender = -1; sender <= 3; sender++) for (int era = 4; era <= 5; era++)
                for (int duplicate = 0; duplicate < 2; duplicate++) for (int valid = 0; valid < 2; valid++) {
                    boolean[] seen = {false, duplicate != 0, false};
                    boolean[] before = seen.clone();
                    int expected;
                    if (state != UvrOverlap.COLLECTING) expected = UvrOverlap.UNCHANGED_STATE;
                    else if (kind != UvrOverlap.KIND_PROMISE) expected = UvrOverlap.UNCHANGED_KIND;
                    else if (sender < 0 || sender >= 3) expected = UvrOverlap.UNCHANGED_UNKNOWN_SENDER;
                    else if (era != 5) expected = UvrOverlap.UNCHANGED_STALE_TARGET;
                    else if (before[sender]) expected = UvrOverlap.UNCHANGED_DUPLICATE;
                    else if (sender == 2) expected = UvrOverlap.UNCHANGED_LEADER;
                    else if (!prospective[sender]) expected = UvrOverlap.UNCHANGED_NONMEMBER;
                    else if (valid == 0) expected = UvrOverlap.UNCHANGED_REPORT;
                    else expected = UvrOverlap.ADMITTED;
                    int actual = UvrOverlap.admitPromise(seen, prospective, 2, state, 5, 1,
                        kind, sender, era, 1, valid != 0);
                    if (expected == UvrOverlap.ADMITTED) before[sender] = true;
                    if (actual != expected || !Arrays.equals(seen, before))
                        throw new AssertionError("promise state=" + state + " kind=" + kind
                            + " sender=" + sender + " era=" + era + " duplicate=" + duplicate + " valid=" + valid);
                    cases++;
                }
        return cases;
    }

    public static void main(String[] args) {
        int primaryCases = 0, surfaceCases = 0;
        for (int n = 0; n <= 3; n++) {
            int combinations = (int) Math.pow(3, n);
            for (int code = 0; code < combinations; code++) {
                long[] w = weights(code, n);
                for (int view = 0; view < 4; view++) {
                    if (UvrOverlap.primaryIndex(w, view) != primary(w, view))
                        throw new AssertionError(Arrays.toString(w) + " view=" + view);
                    primaryCases++;
                }
            }
        }
        for (int n = 0; n <= 2; n++) {
            long[] nodes = new long[n];
            for (int i = 0; i < n; i++) nodes[i] = i;
            int combinations = (int) Math.pow(3, n);
            for (int a = 0; a < combinations; a++) for (int b = 0; b < combinations; b++)
                for (int x = 0; x < (1 << n); x++) for (int y = 0; y < (1 << n); y++)
                    for (int leader = 0; leader <= n; leader++) for (int view = 0; view < 3; view++)
                        for (int era = 4; era <= 5; era++) {
                            long[] old = weights(a, n), next = weights(b, n);
                            boolean[] active = mask(x, n), prospective = mask(y, n);
                            boolean intersection = leader < n;
                            for (int i = 0; i < n; i++)
                                if ((active[i] && prospective[i]) != (i == leader)) intersection = false;
                            boolean expected = leader < n && majority(old, active)
                                && majority(next, prospective) && intersection
                                && era == 5 && primary(next, view) == leader;
                            boolean actual = UvrOverlap.validSurface(nodes, old, next, active,
                                prospective, leader, 4, 0, era, view, 7);
                            if (actual != expected) throw new AssertionError("surface n=" + n
                                + " old=" + a + " new=" + b + " active=" + x
                                + " prospective=" + y + " leader=" + leader
                                + " view=" + view + " era=" + era);
                            surfaceCases++;
                        }
        }
        System.out.println("primary cases=" + primaryCases + ", surface cases=" + surfaceCases
            + ", promise cases=" + promiseCases());
    }
}
