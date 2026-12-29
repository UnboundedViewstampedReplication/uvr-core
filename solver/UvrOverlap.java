// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Standalone scalar-array expression of the paper/Lean runtime overlap transition.
///
/// The certified little-q sets are fixed witnesses; they are not redefined as
/// whichever responses arrive. The active phase-two set is measured under the
/// old era's configuration; the prospective phase-one set is measured under the
/// crossing ballot's era, the new era's configuration.
public final class UvrOverlap {

    public static final int COLLECTING = 0;
    public static final int CAST = 1;
    public static final int ABORTED = 2;

    public static final int KIND_PROMISE = 1;
    public static final int KIND_ACCEPTANCE = 2;

    public static final int ADMITTED = 0;
    public static final int UNCHANGED_UNKNOWN_SENDER = 1;
    public static final int UNCHANGED_STALE_TARGET = 2;
    public static final int UNCHANGED_DUPLICATE = 3;
    public static final int UNCHANGED_NONMEMBER = 4;
    public static final int UNCHANGED_LEADER = 5;
    public static final int UNCHANGED_KIND = 6;
    public static final int UNCHANGED_STATE = 7;
    public static final int UNCHANGED_REPORT = 8;
    public static final int UNCHANGED_SLOT = 9;

    private UvrOverlap() {}

    /// The mathematical sum of the first n weights.
    //@ requires weights != null;
    //@ requires 0 <= n && n <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures n == 0 ==> \result == 0;
    //@ ensures n > 0 ==> \result == weights[n - 1] + sumTo(weights, n - 1);
    //@ ensures 0 <= \result && \result <= 2 * n;
    //@ pure
    public static long sumTo(long[] weights, int n) {
        if (n == 0) {
            return 0;
        }
        return weights[n - 1] + sumTo(weights, n - 1);
    }

    /// The mathematical sum of selected weights among the first n entries.
    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires 0 <= n && n <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures n == 0 ==> \result == 0;
    //@ ensures n > 0 && selected[n - 1] ==>
    //@   \result == weights[n - 1] + maskedSumTo(weights, selected, n - 1);
    //@ ensures n > 0 && !selected[n - 1] ==>
    //@   \result == maskedSumTo(weights, selected, n - 1);
    //@ ensures 0 <= \result && \result <= 2 * n;
    //@ pure
    public static long maskedSumTo(long[] weights, boolean[] selected, int n) {
        if (n == 0) {
            return 0;
        }
        if (selected[n - 1]) {
            return weights[n - 1] + maskedSumTo(weights, selected, n - 1);
        }
        return maskedSumTo(weights, selected, n - 1);
    }

    /// Whether no positive-weight member occurs before the requested index.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == -1 || (0 <= \result && \result < weights.length
    //@                        && weights[\result] > 0);
    //@ ensures \result == -1 ==>
    //@   (\forall int j; 0 <= j && j < weights.length; weights[j] <= 0);
    //@ pure
    public static int firstPositive(long[] weights) {
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < i; weights[j] <= 0);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            if (weights[i] > 0) {
                return i;
            }
            i++;
        }
        return -1;
    }

    /// The serving primary's index in configuration order, or -1 if empty.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ requires view >= 0;
    //@ assignable \nothing;
    //@ ensures \result == -1 || (0 <= \result && \result < weights.length
    //@                        && weights[\result] > 0);
    //@ ensures (\forall int j; 0 <= j && j < weights.length; weights[j] <= 0) ==>
    //@   \result == -1;
    //@ pure
    public static int primaryIndex(long[] weights, long view) {
        if (firstPositive(weights) < 0) {
            return -1;
        }
        int count = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining 0 <= count && count <= i;
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            if (weights[i] > 0) {
                count++;
            }
            i++;
        }
        if (count == 0) {
            return -1;
        }
        int wanted = (int) (view % count);
        int seen = 0;
        i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining 0 <= wanted && wanted < count;
        //@ maintaining 0 <= seen && seen <= wanted;
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            if (weights[i] > 0) {
                if (seen == wanted) {
                    return i;
                }
                seen++;
            }
            i++;
        }
        return -1;
    }

    /// Whether ordered node identities are pairwise distinct.
    //@ requires nodes != null;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int i; 0 <= i && i < nodes.length;
    //@           (\forall int j; 0 <= j && j < nodes.length;
    //@            i < j ==> nodes[i] != nodes[j]));
    //@ pure
    static boolean uniqueNodes(long[] nodes) {
        int i = 0;
        //@ maintaining 0 <= i && i <= nodes.length;
        //@ maintaining (\forall int a; 0 <= a && a < i;
        //@              (\forall int b; 0 <= b && b < nodes.length;
        //@               a < b ==> nodes[a] != nodes[b]));
        //@ decreasing nodes.length - i;
        while (i < nodes.length) {
            int j = i + 1;
            //@ maintaining i + 1 <= j && j <= nodes.length;
            //@ maintaining (\forall int b; i < b && b < j; nodes[i] != nodes[b]);
            //@ maintaining (\forall int a; 0 <= a && a < i;
            //@              (\forall int b; 0 <= b && b < nodes.length;
            //@               a < b ==> nodes[a] != nodes[b]));
            //@ decreasing nodes.length - j;
            while (j < nodes.length) {
                if (nodes[i] == nodes[j]) {
                    return false;
                }
                j++;
            }
            i++;
        }
        return true;
    }

    /// Whether both configurations use the bounded scalar weight domain.
    //@ requires oldWeights != null && newWeights != null;
    //@ requires oldWeights.length == newWeights.length;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < oldWeights.length;
    //@           0 <= oldWeights[j] && oldWeights[j] <= 2
    //@           && 0 <= newWeights[j] && newWeights[j] <= 2);
    //@ pure
    static boolean weightsInRange(long[] oldWeights, long[] newWeights) {
        int i = 0;
        //@ maintaining 0 <= i && i <= oldWeights.length;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              0 <= oldWeights[j] && oldWeights[j] <= 2
        //@              && 0 <= newWeights[j] && newWeights[j] <= 2);
        //@ decreasing oldWeights.length - i;
        while (i < oldWeights.length) {
            if (oldWeights[i] < 0 || oldWeights[i] > 2
                || newWeights[i] < 0 || newWeights[i] > 2) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Whether the two certified sets intersect at exactly the leader.
    //@ requires activeQ != null && prospectiveQPrime != null;
    //@ requires activeQ.length == prospectiveQPrime.length;
    //@ requires 0 <= leader && leader < activeQ.length;
    //@ assignable \nothing;
    //@ ensures \result <==> (activeQ[leader] && prospectiveQPrime[leader]
    //@           && (\forall int j; 0 <= j && j < activeQ.length;
    //@               j != leader ==> !(activeQ[j] && prospectiveQPrime[j])));
    //@ pure
    static boolean singletonAtLeader(boolean[] activeQ, boolean[] prospectiveQPrime, int leader) {
        if (!activeQ[leader] || !prospectiveQPrime[leader]) {
            return false;
        }
        int i = 0;
        //@ maintaining 0 <= i && i <= activeQ.length;
        //@ maintaining activeQ[leader] && prospectiveQPrime[leader];
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              j != leader ==> !(activeQ[j] && prospectiveQPrime[j]));
        //@ decreasing activeQ.length - i;
        while (i < activeQ.length) {
            if (i != leader && activeQ[i] && prospectiveQPrime[i]) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// The total voting mass of a configuration.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == sumTo(weights, weights.length);
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    public static long total(long[] weights) {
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

    /// The voting mass of one fixed identity set.
    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == maskedSumTo(weights, selected, selected.length);
    //@ ensures 0 <= \result && \result <= 2 * weights.length;
    //@ pure
    public static long maskedTotal(long[] weights, boolean[] selected) {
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

    /// Strict weighted majority, never non-strict equality at exact half.
    //@ requires 0 <= quorumWeight && quorumWeight <= Long.MAX_VALUE / 2;
    //@ requires 0 <= totalWeight && totalWeight <= Long.MAX_VALUE / 2;
    //@ assignable \nothing;
    //@ ensures \result <==> 2 * quorumWeight > totalWeight;
    //@ pure
    public static boolean strictMajority(long quorumWeight, long totalWeight) {
        return 2 * quorumWeight > totalWeight;
    }

    /// The geometric casting witness. The active phase-two set is an old-era
    /// majority; the prospective phase-one set is a new-era majority of the
    /// crossing ballot's era, and the new weights select the target primary.
    //@ requires nodes != null && oldWeights != null && newWeights != null;
    //@ requires activeQ != null && prospectiveQPrime != null;
    //@ requires nodes.length == oldWeights.length && nodes.length == newWeights.length;
    //@ requires nodes.length == activeQ.length && nodes.length == prospectiveQPrime.length;
    //@ requires (\forall int j; 0 <= j && j < nodes.length;
    //@           0 <= oldWeights[j] && oldWeights[j] <= 2
    //@           && 0 <= newWeights[j] && newWeights[j] <= 2);
    //@ requires 0 <= leader && leader < nodes.length;
    //@ requires 0 <= oldEra && oldEra < Long.MAX_VALUE;
    //@ requires 0 <= oldView && 0 <= newView;
    //@ requires 0 <= suffixBoundary;
    //@ assignable \nothing;
    //@ ensures \result <==> (uniqueNodes(nodes)
    //@           && strictMajority(maskedTotal(oldWeights, activeQ), total(oldWeights))
    //@           && strictMajority(maskedTotal(newWeights, prospectiveQPrime), total(newWeights))
    //@           && singletonAtLeader(activeQ, prospectiveQPrime, leader)
    //@           && newEra == oldEra + 1
    //@           && primaryIndex(newWeights, newView) == leader);
    //@ pure
    static boolean validPaperPivot(
        long[] nodes, long[] oldWeights, long[] newWeights,
        boolean[] activeQ, boolean[] prospectiveQPrime, int leader,
        long oldEra, long oldView, long newEra, long newView,
        long suffixBoundary) {
        long oldTotal = total(oldWeights);
        long newTotal = total(newWeights);
        return uniqueNodes(nodes)
            && strictMajority(maskedTotal(oldWeights, activeQ), oldTotal)
            && strictMajority(maskedTotal(newWeights, prospectiveQPrime), newTotal)
            && singletonAtLeader(activeQ, prospectiveQPrime, leader)
            && newEra == oldEra + 1
            && primaryIndex(newWeights, newView) == leader;
    }

    /// Admit one nonleader promise into the fixed-target evidence set. Every
    /// refusal is a named, unchanged outcome; set semantics suppress duplicates.
    //@ requires seenPromise != null && prospectiveQPrime != null;
    //@ requires seenPromise.length == prospectiveQPrime.length;
    //@ requires 0 <= leader && leader < seenPromise.length;
    //@ requires state == COLLECTING || state == CAST || state == ABORTED;
    //@ requires (\forall int j; 0 <= j && j < seenPromise.length;
    //@           seenPromise[j] ==> prospectiveQPrime[j] && j != leader);
    //@ assignable seenPromise[*];
    //@ ensures \result == ADMITTED || \result == UNCHANGED_UNKNOWN_SENDER
    //@       || \result == UNCHANGED_STALE_TARGET || \result == UNCHANGED_DUPLICATE
    //@       || \result == UNCHANGED_NONMEMBER || \result == UNCHANGED_LEADER
    //@       || \result == UNCHANGED_KIND || \result == UNCHANGED_STATE
    //@       || \result == UNCHANGED_REPORT;
    //@ ensures state != COLLECTING ==> \result == UNCHANGED_STATE;
    //@ ensures \result != ADMITTED ==> (\forall int j; 0 <= j && j < seenPromise.length;
    //@           seenPromise[j] == \old(seenPromise[j]));
    //@ ensures \result == ADMITTED ==> 0 <= sender && sender < seenPromise.length
    //@       && !\old(seenPromise[sender]);
    //@ ensures \result == ADMITTED ==> 0 <= sender && sender < seenPromise.length
    //@       && seenPromise[sender];
    //@ ensures \result == ADMITTED ==> kind == KIND_PROMISE
    //@       && messageEra == targetEra && messageView == targetView
    //@       && prospectiveQPrime[sender] && sender != leader && validReport;
    //@ ensures \result == ADMITTED ==> (\forall int j; 0 <= j && j < seenPromise.length;
    //@           j != sender ==> seenPromise[j] == \old(seenPromise[j]));
    //@ ensures (\forall int j; 0 <= j && j < seenPromise.length;
    //@           seenPromise[j] ==> prospectiveQPrime[j] && j != leader);
    static int admitPromise(
        boolean[] seenPromise, boolean[] prospectiveQPrime, int leader, int state,
        long targetEra, long targetView, int kind, int sender,
        long messageEra, long messageView, boolean validReport) {
        if (state != COLLECTING) {
            return UNCHANGED_STATE;
        }
        if (kind != KIND_PROMISE) {
            return UNCHANGED_KIND;
        }
        if (sender < 0 || sender >= seenPromise.length) {
            return UNCHANGED_UNKNOWN_SENDER;
        }
        if (messageEra != targetEra || messageView != targetView) {
            return UNCHANGED_STALE_TARGET;
        }
        if (seenPromise[sender]) {
            return UNCHANGED_DUPLICATE;
        }
        if (sender == leader) {
            return UNCHANGED_LEADER;
        }
        if (!prospectiveQPrime[sender]) {
            return UNCHANGED_NONMEMBER;
        }
        if (!validReport) {
            return UNCHANGED_REPORT;
        }
        seenPromise[sender] = true;
        return ADMITTED;
    }

    /// Admit phase-two acceptance evidence into a separate per-slot set.
    //@ requires acceptors != null && members != null;
    //@ requires acceptors.length == members.length;
    //@ requires (\forall int j; 0 <= j && j < acceptors.length;
    //@           acceptors[j] ==> members[j]);
    //@ assignable acceptors[*];
    //@ ensures \result == ADMITTED || \result == UNCHANGED_UNKNOWN_SENDER
    //@       || \result == UNCHANGED_STALE_TARGET || \result == UNCHANGED_DUPLICATE
    //@       || \result == UNCHANGED_NONMEMBER || \result == UNCHANGED_KIND
    //@       || \result == UNCHANGED_SLOT || \result == UNCHANGED_REPORT;
    //@ ensures \result != ADMITTED ==> (\forall int j; 0 <= j && j < acceptors.length;
    //@           acceptors[j] == \old(acceptors[j]));
    //@ ensures \result == ADMITTED ==> 0 <= sender && sender < acceptors.length
    //@       && !\old(acceptors[sender]);
    //@ ensures \result == ADMITTED ==> 0 <= sender && sender < acceptors.length
    //@       && acceptors[sender];
    //@ ensures \result == ADMITTED ==> kind == KIND_ACCEPTANCE
    //@       && messageEra == ballotEra && messageView == ballotView && messageSlot == slot
    //@       && members[sender] && validAcceptance;
    //@ ensures \result == ADMITTED ==> (\forall int j; 0 <= j && j < acceptors.length;
    //@           j != sender ==> acceptors[j] == \old(acceptors[j]));
    //@ ensures (\forall int j; 0 <= j && j < acceptors.length;
    //@           acceptors[j] ==> members[j]);
    static int admitAcceptance(
        boolean[] acceptors, boolean[] members, long slot, long ballotEra, long ballotView,
        int kind, int sender, long messageSlot, long messageEra, long messageView,
        boolean validAcceptance) {
        if (kind != KIND_ACCEPTANCE) {
            return UNCHANGED_KIND;
        }
        if (sender < 0 || sender >= acceptors.length) {
            return UNCHANGED_UNKNOWN_SENDER;
        }
        if (messageEra != ballotEra || messageView != ballotView) {
            return UNCHANGED_STALE_TARGET;
        }
        if (messageSlot != slot) {
            return UNCHANGED_SLOT;
        }
        if (acceptors[sender]) {
            return UNCHANGED_DUPLICATE;
        }
        if (!members[sender]) {
            return UNCHANGED_NONMEMBER;
        }
        if (!validAcceptance) {
            return UNCHANGED_REPORT;
        }
        acceptors[sender] = true;
        return ADMITTED;
    }

    /// Checked-prefix scan for q' without the leader being covered by promises.
    //@ requires seenPromise != null && prospectiveQPrime != null;
    //@ requires seenPromise.length == prospectiveQPrime.length;
    //@ requires 0 <= leader && leader < seenPromise.length;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < seenPromise.length;
    //@           prospectiveQPrime[j] && j != leader ==> seenPromise[j]);
    //@ pure
    static boolean promisesCoverProspective(
        boolean[] seenPromise, boolean[] prospectiveQPrime, int leader) {
        int i = 0;
        //@ maintaining 0 <= i && i <= seenPromise.length;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              prospectiveQPrime[j] && j != leader ==> seenPromise[j]);
        //@ decreasing seenPromise.length - i;
        while (i < seenPromise.length) {
            if (prospectiveQPrime[i] && i != leader && !seenPromise[i]) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Old-path noninterference follows from singleton geometry and the
    /// admission invariant: no active nonleader can be a new-ballot promiser.
    //@ requires activeQ != null && prospectiveQPrime != null && seenPromise != null;
    //@ requires activeQ.length == prospectiveQPrime.length;
    //@ requires activeQ.length == seenPromise.length;
    //@ requires 0 <= leader && leader < activeQ.length;
    //@ requires singletonAtLeader(activeQ, prospectiveQPrime, leader);
    //@ requires (\forall int j; 0 <= j && j < seenPromise.length;
    //@           seenPromise[j] ==> prospectiveQPrime[j] && j != leader);
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < activeQ.length;
    //@           activeQ[j] && j != leader ==> !seenPromise[j]);
    //@ ensures \result;
    //@ pure
    static boolean noninterference(
        boolean[] activeQ, boolean[] prospectiveQPrime, boolean[] seenPromise, int leader) {
        int i = 0;
        //@ maintaining 0 <= i && i <= activeQ.length;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              activeQ[j] && j != leader ==> !seenPromise[j]);
        //@ decreasing activeQ.length - i;
        while (i < activeQ.length) {
            if (activeQ[i] && i != leader && seenPromise[i]) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// ReadyCast is evidence coverage plus the live boundary guards. The
    /// phase-two acceptor set is deliberately not evidence of phase one.
    //@ requires nodes != null && oldWeights != null && newWeights != null;
    //@ requires activeQ != null && prospectiveQPrime != null && seenPromise != null;
    //@ requires phaseTwoAcceptors != null;
    //@ requires nodes.length == oldWeights.length && nodes.length == newWeights.length;
    //@ requires nodes.length == activeQ.length && nodes.length == prospectiveQPrime.length;
    //@ requires nodes.length == seenPromise.length && nodes.length == phaseTwoAcceptors.length;
    //@ requires (\forall int j; 0 <= j && j < nodes.length;
    //@           0 <= oldWeights[j] && oldWeights[j] <= 2
    //@           && 0 <= newWeights[j] && newWeights[j] <= 2);
    //@ requires 0 <= leader && leader < nodes.length;
    //@ requires 0 <= oldEra && oldEra < Long.MAX_VALUE;
    //@ requires 0 <= oldView && 0 <= newView && 0 <= suffixBoundary;
    //@ requires state == COLLECTING || state == CAST || state == ABORTED;
    //@ requires (\forall int j; 0 <= j && j < seenPromise.length;
    //@           seenPromise[j] ==> prospectiveQPrime[j] && j != leader);
    //@ assignable \nothing;
    //@ ensures \result ==> validPaperPivot(nodes, oldWeights, newWeights,
    //@           activeQ, prospectiveQPrime, leader, oldEra, oldView, newEra, newView, suffixBoundary);
    //@ ensures \result ==> promisesCoverProspective(seenPromise, prospectiveQPrime, leader);
    //@ ensures \result ==> noninterference(activeQ, prospectiveQPrime, seenPromise, leader);
    //@ ensures \result ==> state == COLLECTING && !selfPromised;
    //@ ensures \result ==> successorCommitted && validSuffixReport && !supersedingFence;
    //@ ensures \result ==> pipelineFrontier == suffixBoundary;
    //@ pure
    static boolean readyCast(
        long[] nodes, long[] oldWeights, long[] newWeights,
        boolean[] activeQ, boolean[] prospectiveQPrime, int leader,
        long oldEra, long oldView, long newEra, long newView, long suffixBoundary,
        boolean[] seenPromise, boolean[] phaseTwoAcceptors,
        int state, boolean selfPromised, boolean successorCommitted,
        boolean validSuffixReport, long pipelineFrontier, boolean supersedingFence) {
        return state == COLLECTING
            && !selfPromised
            && successorCommitted
            && validSuffixReport
            && pipelineFrontier == suffixBoundary
            && !supersedingFence
            && validPaperPivot(nodes, oldWeights, newWeights,
                activeQ, prospectiveQPrime, leader,
                oldEra, oldView, newEra, newView, suffixBoundary)
            && promisesCoverProspective(seenPromise, prospectiveQPrime, leader);
    }

    /// Phase-one completion is the external coverage and the deferred self-promise.
    //@ requires seenPromise != null && prospectiveQPrime != null;
    //@ requires seenPromise.length == prospectiveQPrime.length;
    //@ requires 0 <= leader && leader < seenPromise.length;
    //@ assignable \nothing;
    //@ ensures \result <==> (selfPromised
    //@           && promisesCoverProspective(seenPromise, prospectiveQPrime, leader));
    //@ pure
    static boolean phaseOneComplete(
        boolean[] seenPromise, boolean[] prospectiveQPrime, int leader, boolean selfPromised) {
        return selfPromised && promisesCoverProspective(seenPromise, prospectiveQPrime, leader);
    }

    /// Serialised runtime state. The leader's promise is separate from the
    /// nonleader receipt mask, including after the cast.
    static final class Runtime {
        //@ public invariant seenPromise != null && prospectiveQPrime != null;
        //@ public invariant seenPromise.length == prospectiveQPrime.length;
        //@ public invariant 0 <= leader && leader < seenPromise.length;
        //@ public invariant 0 <= suffixBoundary && 0 <= targetEra && targetEra < Long.MAX_VALUE;
        //@ public invariant 0 <= targetView && 0 <= currentEra && 0 <= currentView;
        //@ public invariant state == COLLECTING || state == CAST || state == ABORTED;
        //@ public invariant selfPromised <==> state == CAST;
        //@ public invariant oldProposalOpen <==> state == COLLECTING;
        //@ public invariant state == CAST ==>
        //@     currentEra == targetEra && currentView == targetView;
        //@ public invariant (\forall int j; 0 <= j && j < seenPromise.length;
        //@     seenPromise[j] ==> prospectiveQPrime[j] && j != leader);

        //@ spec_public
        boolean[] seenPromise;
        //@ spec_public
        boolean[] prospectiveQPrime;
        //@ spec_public
        int leader;
        //@ spec_public
        int state;
        //@ spec_public
        boolean selfPromised;
        //@ spec_public
        long currentEra;
        //@ spec_public
        long currentView;
        //@ spec_public
        long targetEra;
        //@ spec_public
        long targetView;
        //@ spec_public
        long suffixBoundary;
        //@ spec_public
        boolean oldProposalOpen;

        /// Start collecting at the old ballot with the target still deferred.
        //@ requires seenPromise != null && prospectiveQPrime != null;
        //@ requires seenPromise.length == prospectiveQPrime.length;
        //@ requires 0 <= leader && leader < seenPromise.length;
        //@ requires 0 <= suffixBoundary && 0 <= targetEra && targetEra < Long.MAX_VALUE;
        //@ requires 0 <= targetView && 0 <= currentEra && 0 <= currentView;
        //@ requires (\forall int j; 0 <= j && j < seenPromise.length;
        //@           seenPromise[j] ==> prospectiveQPrime[j] && j != leader);
        //@ ensures this.seenPromise == seenPromise && this.prospectiveQPrime == prospectiveQPrime;
        //@ ensures this.leader == leader && state == COLLECTING && !selfPromised;
        //@ ensures this.currentEra == currentEra && this.currentView == currentView;
        //@ ensures this.targetEra == targetEra && this.targetView == targetView;
        //@ ensures this.suffixBoundary == suffixBoundary && oldProposalOpen;
        Runtime(boolean[] seenPromise, boolean[] prospectiveQPrime, int leader,
                long currentEra, long currentView, long targetEra, long targetView,
                long suffixBoundary) {
            this.seenPromise = seenPromise;
            this.prospectiveQPrime = prospectiveQPrime;
            this.leader = leader;
            this.state = COLLECTING;
            this.selfPromised = false;
            this.currentEra = currentEra;
            this.currentView = currentView;
            this.targetEra = targetEra;
            this.targetView = targetView;
            this.suffixBoundary = suffixBoundary;
            this.oldProposalOpen = true;
        }

        /// The one serialised cast transition. False is an unchanged refusal.
        //@ requires nodes != null && oldWeights != null && newWeights != null;
        //@ requires activeQ != null && phaseTwoAcceptors != null;
        //@ requires nodes.length == oldWeights.length && nodes.length == newWeights.length;
        //@ requires nodes.length == activeQ.length && nodes.length == seenPromise.length;
        //@ requires nodes.length == phaseTwoAcceptors.length;
        //@ requires (\forall int j; 0 <= j && j < nodes.length;
        //@           0 <= oldWeights[j] && oldWeights[j] <= 2
        //@           && 0 <= newWeights[j] && newWeights[j] <= 2);
        //@ requires 0 <= oldEra && oldEra < Long.MAX_VALUE;
        //@ requires 0 <= oldView && 0 <= targetView && 0 <= suffixBoundary;
        //@ assignable state, selfPromised, currentEra, currentView, oldProposalOpen;
        //@ ensures !\result ==> state == \old(state) && selfPromised == \old(selfPromised);
        //@ ensures !\result ==> currentEra == \old(currentEra) && currentView == \old(currentView);
        //@ ensures !\result ==> oldProposalOpen == \old(oldProposalOpen);
        //@ ensures \result ==> \old(readyCast(nodes, oldWeights, newWeights,
        //@       activeQ, prospectiveQPrime, leader, oldEra, oldView, targetEra, targetView,
        //@       suffixBoundary, seenPromise, phaseTwoAcceptors, state, selfPromised,
        //@       successorCommitted, validSuffixReport, pipelineFrontier, supersedingFence));
        //@ ensures \result ==> state == CAST && selfPromised && !oldProposalOpen;
        //@ ensures \result ==> currentEra == targetEra && currentView == targetView;
        //@ ensures \result ==> phaseOneComplete(seenPromise, prospectiveQPrime, leader, selfPromised);
        //@ ensures targetEra == \old(targetEra) && targetView == \old(targetView);
        //@ ensures suffixBoundary == \old(suffixBoundary);
        boolean cast(
            long[] nodes, long[] oldWeights, long[] newWeights, boolean[] activeQ,
            long oldEra, long oldView, boolean[] phaseTwoAcceptors,
            boolean successorCommitted, boolean validSuffixReport,
            long pipelineFrontier, boolean supersedingFence) {
            if (!readyCast(nodes, oldWeights, newWeights,
                    activeQ, prospectiveQPrime, leader, oldEra, oldView, targetEra, targetView,
                    suffixBoundary, seenPromise, phaseTwoAcceptors, state, selfPromised,
                    successorCommitted, validSuffixReport, pipelineFrontier, supersedingFence)) {
                return false;
            }
            selfPromised = true;
            currentEra = targetEra;
            currentView = targetView;
            oldProposalOpen = false;
            state = CAST;
            return true;
        }

        /// Abort clears volatile receipts without advancing the local promise.
        //@ requires state == COLLECTING;
        //@ assignable seenPromise[*], state, selfPromised, oldProposalOpen;
        //@ ensures state == ABORTED && !selfPromised && !oldProposalOpen;
        //@ ensures (\forall int j; 0 <= j && j < seenPromise.length; !seenPromise[j]);
        //@ ensures !phaseOneComplete(seenPromise, prospectiveQPrime, leader, selfPromised);
        //@ ensures currentEra == \old(currentEra) && currentView == \old(currentView);
        //@ ensures targetEra == \old(targetEra) && targetView == \old(targetView);
        //@ ensures suffixBoundary == \old(suffixBoundary);
        void abort() {
            int i = 0;
            //@ maintaining 0 <= i && i <= seenPromise.length;
            //@ maintaining (\forall int j; 0 <= j && j < i; !seenPromise[j]);
            //@ maintaining state == COLLECTING && !selfPromised && oldProposalOpen;
            //@ decreasing seenPromise.length - i;
            while (i < seenPromise.length) {
                seenPromise[i] = false;
                i++;
            }
            selfPromised = false;
            oldProposalOpen = false;
            state = ABORTED;
        }

        /// The old proposal channel is open only while collecting.
        //@ assignable \nothing;
        //@ ensures \result <==> state == COLLECTING && oldProposalOpen;
        //@ ensures state == CAST || state == ABORTED ==> !\result;
        //@ pure
        boolean mayEmitOldProposal() {
            return state == COLLECTING && oldProposalOpen;
        }

        /// After the cast, the leader refuses every acceptance below its promise.
        //@ assignable \nothing;
        //@ ensures state == CAST && \result ==>
        //@     ballotEra > targetEra
        //@     || ballotEra == targetEra && ballotView >= targetView;
        //@ pure
        boolean mayAcceptAtLeader(long ballotEra, long ballotView) {
            if (state != CAST) {
                return true;
            }
            return ballotEra > targetEra
                || ballotEra == targetEra && ballotView >= targetView;
        }
    }

    /// Strict lexicographic ballot ordering.
    //@ assignable \nothing;
    //@ ensures \result <==> (leftEra < rightEra
    //@           || leftEra == rightEra && leftView < rightView);
    //@ pure
    static boolean ballotLess(long leftEra, long leftView, long rightEra, long rightView) {
        return leftEra < rightEra || leftEra == rightEra && leftView < rightView;
    }

    /// Every report belongs to the retained suffix and is below the target.
    //@ requires slots != null && ballotEras != null && ballotViews != null && values != null;
    //@ requires slots.length == ballotEras.length && slots.length == ballotViews.length;
    //@ requires slots.length == values.length;
    //@ requires 0 <= suffixBoundary && 0 <= targetEra && 0 <= targetView;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < slots.length;
    //@           suffixBoundary <= slots[j] && 0 <= ballotEras[j] && 0 <= ballotViews[j]
    //@           && ballotLess(ballotEras[j], ballotViews[j], targetEra, targetView));
    //@ pure
    static boolean validSuffixReports(
        long[] slots, long[] ballotEras, long[] ballotViews, long[] values,
        long suffixBoundary, long targetEra, long targetView) {
        int i = 0;
        //@ maintaining 0 <= i && i <= slots.length;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              suffixBoundary <= slots[j] && 0 <= ballotEras[j] && 0 <= ballotViews[j]
        //@              && ballotLess(ballotEras[j], ballotViews[j], targetEra, targetView));
        //@ decreasing slots.length - i;
        while (i < slots.length) {
            if (slots[i] < suffixBoundary || ballotEras[i] < 0 || ballotViews[i] < 0
                || !ballotLess(ballotEras[i], ballotViews[i], targetEra, targetView)) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Greatest lower acceptance report for one slot, or -1 for a free report.
    //@ requires slots != null && ballotEras != null && ballotViews != null && values != null;
    //@ requires slots.length == ballotEras.length && slots.length == ballotViews.length;
    //@ requires slots.length == values.length;
    //@ assignable \nothing;
    //@ ensures slots.length == 0 ==> \result == -1;
    //@ ensures \result == -1 ==> (\forall int j; 0 <= j && j < slots.length; slots[j] != slot);
    //@ ensures \result >= 0 ==> 0 <= \result && \result < slots.length && slots[\result] == slot;
    //@ ensures \result >= 0 ==> (\forall int j; 0 <= j && j < slots.length;
    //@           slots[j] == slot ==>
    //@               (ballotEras[j] < ballotEras[\result]
    //@                || ballotEras[j] == ballotEras[\result]
    //@                   && ballotViews[j] <= ballotViews[\result]));
    //@ pure
    static int greatestReportForSlot(
        long[] slots, long[] ballotEras, long[] ballotViews, long[] values, long slot) {
        int best = -1;
        int i = 0;
        //@ maintaining 0 <= i && i <= slots.length;
        //@ maintaining best == -1 || 0 <= best && best < i;
        //@ maintaining best >= 0 ==> slots[best] == slot;
        //@ maintaining best == -1 ==> (\forall int j; 0 <= j && j < i; slots[j] != slot);
        //@ maintaining best >= 0 ==> (\forall int j; 0 <= j && j < i;
        //@              slots[j] == slot ==>
        //@                  (ballotEras[j] < ballotEras[best]
        //@                   || ballotEras[j] == ballotEras[best]
        //@                      && ballotViews[j] <= ballotViews[best]));
        //@ decreasing slots.length - i;
        while (i < slots.length) {
            if (slots[i] == slot && (best < 0
                    || ballotEras[best] < ballotEras[i]
                    || ballotEras[best] == ballotEras[i] && ballotViews[best] < ballotViews[i])) {
                best = i;
            }
            i++;
        }
        return best;
    }

    /// Whether P5 permits this value: any value for a free report, otherwise
    /// exactly the value carried by a greatest report for the same slot.
    //@ requires slots != null && ballotEras != null && ballotViews != null && values != null;
    //@ requires slots.length == ballotEras.length && slots.length == ballotViews.length;
    //@ requires slots.length == values.length;
    //@ assignable \nothing;
    //@ ensures greatestReportForSlot(slots, ballotEras, ballotViews, values, slot) < 0 ==> \result;
    //@ ensures \result && greatestReportForSlot(slots, ballotEras, ballotViews, values, slot) >= 0 ==>
    //@     value == values[greatestReportForSlot(slots, ballotEras, ballotViews, values, slot)];
    //@ pure
    static boolean reportPermitsValue(
        long[] slots, long[] ballotEras, long[] ballotViews, long[] values,
        long slot, long value) {
        int greatest = greatestReportForSlot(slots, ballotEras, ballotViews, values, slot);
        return greatest < 0 || value == values[greatest];
    }

    /// New-ballot proposal authority is exposed only after the cast and P5 selection.
    //@ requires slots != null && ballotEras != null && ballotViews != null && values != null;
    //@ requires slots.length == ballotEras.length && slots.length == ballotViews.length;
    //@ requires slots.length == values.length;
    //@ requires 0 <= slotEra;
    //@ assignable \nothing;
    //@ ensures \result <==> (runtime.state == CAST
    //@           && phaseOneComplete(runtime.seenPromise, runtime.prospectiveQPrime,
    //@               runtime.leader, runtime.selfPromised)
    //@           && validSuffixReports(slots, ballotEras, ballotViews, values,
    //@               runtime.suffixBoundary, runtime.targetEra, runtime.targetView)
    //@           && runtime.targetEra <= slotEra && slotEra <= runtime.targetEra + 1
    //@           && reportPermitsValue(slots, ballotEras, ballotViews, values, slot, value));
    //@ pure
    static boolean mayProposeAtNewBallot(
        Runtime runtime, long[] slots, long[] ballotEras, long[] ballotViews, long[] values,
        long slot, long slotEra, long value) {
        return runtime.state == CAST
            && phaseOneComplete(runtime.seenPromise, runtime.prospectiveQPrime,
                runtime.leader, runtime.selfPromised)
            && validSuffixReports(slots, ballotEras, ballotViews, values,
                runtime.suffixBoundary, runtime.targetEra, runtime.targetView)
            && runtime.targetEra <= slotEra && slotEra <= runtime.targetEra + 1
            && reportPermitsValue(slots, ballotEras, ballotViews, values, slot, value);
    }

    /// P7-style choice from phase-two acceptors at the slot's own era row.
    //@ requires configurationRows != null && 0 <= eraRow && eraRow < configurationRows.length;
    //@ requires acceptors != null && seenPromise != null && acceptors.length == seenPromise.length;
    //@ requires (\forall int r; 0 <= r && r < configurationRows.length;
    //@           configurationRows[r] != null && configurationRows[r].length == acceptors.length);
    //@ requires (\forall int r; 0 <= r && r < configurationRows.length;
    //@           (\forall int j; 0 <= j && j < configurationRows[r].length;
    //@            0 <= configurationRows[r][j] && configurationRows[r][j] <= 2));
    //@ requires 0 <= ballotEra && ballotEra < Long.MAX_VALUE && 0 <= slotEra;
    //@ assignable \nothing;
    //@ ensures \result <==> (ballotEra <= slotEra && slotEra <= ballotEra + 1
    //@           && strictMajority(maskedTotal(configurationRows[eraRow], acceptors),
    //@               total(configurationRows[eraRow])));
    //@ pure
    static boolean mayChooseAtSlot(
        long[][] configurationRows, int eraRow, boolean[] acceptors, boolean[] seenPromise,
        long ballotEra, long slotEra) {
        return ballotEra <= slotEra && slotEra <= ballotEra + 1
            && strictMajority(maskedTotal(configurationRows[eraRow], acceptors),
                total(configurationRows[eraRow]));
    }

    /// One responder's accepted slots form a prefix, never a tail with a gap.
    //@ requires accepted != null;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < accepted.length;
    //@           accepted[j] ==> (\forall int k; 0 <= k && k < j; accepted[k]));
    //@ pure
    static boolean contiguousPrefix(boolean[] accepted) {
        boolean gap = false;
        int i = 0;
        //@ maintaining 0 <= i && i <= accepted.length;
        //@ maintaining gap <==> (\exists int j; 0 <= j && j < i; !accepted[j]);
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              accepted[j] ==> (\forall int k; 0 <= k && k < j; accepted[k]));
        //@ decreasing accepted.length - i;
        while (i < accepted.length) {
            if (!accepted[i]) {
                gap = true;
            } else if (gap) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Every responder prefix is atomic for a fused tail.
    //@ requires responderPrefixes != null;
    //@ requires (\forall int j; 0 <= j && j < responderPrefixes.length;
    //@           responderPrefixes[j] != null);
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < responderPrefixes.length;
    //@           contiguousPrefix(responderPrefixes[j]));
    //@ pure
    static boolean atomicResponderPrefixes(boolean[][] responderPrefixes) {
        int i = 0;
        //@ maintaining 0 <= i && i <= responderPrefixes.length;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              contiguousPrefix(responderPrefixes[j]));
        //@ decreasing responderPrefixes.length - i;
        while (i < responderPrefixes.length) {
            if (!contiguousPrefix(responderPrefixes[i])) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// A fused tail requires atomic prefixes and P7 evidence at every slot row.
    //@ requires weightRows != null && acceptorRows != null && responderPrefixes != null;
    //@ requires slotEras != null;
    //@ requires weightRows.length == acceptorRows.length && weightRows.length == slotEras.length;
    //@ requires (\forall int i; 0 <= i && i < weightRows.length;
    //@           weightRows[i] != null && acceptorRows[i] != null
    //@           && weightRows[i].length == acceptorRows[i].length && 0 <= slotEras[i]);
    //@ requires (\forall int i; 0 <= i && i < weightRows.length;
    //@           (\forall int j; 0 <= j && j < weightRows[i].length;
    //@            0 <= weightRows[i][j] && weightRows[i][j] <= 2));
    //@ requires (\forall int j; 0 <= j && j < responderPrefixes.length;
    //@           responderPrefixes[j] != null);
    //@ requires 0 <= ballotEra && ballotEra < Long.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures \result ==> atomicResponderPrefixes(responderPrefixes);
    //@ ensures \result ==> (\forall int i; 0 <= i && i < weightRows.length;
    //@           ballotEra <= slotEras[i] && slotEras[i] <= ballotEra + 1
    //@           && strictMajority(maskedTotal(weightRows[i], acceptorRows[i]), total(weightRows[i])));
    //@ pure
    static boolean mayChooseTail(
        long[][] weightRows, boolean[][] acceptorRows, boolean[][] responderPrefixes,
        long[] slotEras, long ballotEra) {
        if (!atomicResponderPrefixes(responderPrefixes)) {
            return false;
        }
        int i = 0;
        //@ maintaining 0 <= i && i <= weightRows.length;
        //@ maintaining atomicResponderPrefixes(responderPrefixes);
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              ballotEra <= slotEras[j] && slotEras[j] <= ballotEra + 1
        //@              && strictMajority(maskedTotal(weightRows[j], acceptorRows[j]), total(weightRows[j])));
        //@ decreasing weightRows.length - i;
        while (i < weightRows.length) {
            if (slotEras[i] < ballotEra || slotEras[i] > ballotEra + 1
                || !strictMajority(maskedTotal(weightRows[i], acceptorRows[i]), total(weightRows[i]))) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// A fixed response set remains a strict majority at every finite row.
    //@ requires configurationRows != null && configurationRows.length > 0 && responseSet != null;
    //@ requires (\forall int r; 0 <= r && r < configurationRows.length;
    //@           configurationRows[r] != null && configurationRows[r].length == responseSet.length);
    //@ requires (\forall int r; 0 <= r && r < configurationRows.length;
    //@           (\forall int j; 0 <= j && j < configurationRows[r].length;
    //@            0 <= configurationRows[r][j] && configurationRows[r][j] <= 2));
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int r; 0 <= r && r < configurationRows.length;
    //@           strictMajority(maskedTotal(configurationRows[r], responseSet),
    //@               total(configurationRows[r])));
    //@ pure
    static boolean responseSetPreserved(long[][] configurationRows, boolean[] responseSet) {
        int i = 0;
        //@ maintaining 0 <= i && i <= configurationRows.length;
        //@ maintaining (\forall int r; 0 <= r && r < i;
        //@              strictMajority(maskedTotal(configurationRows[r], responseSet),
        //@                  total(configurationRows[r])));
        //@ decreasing configurationRows.length - i;
        while (i < configurationRows.length) {
            if (!strictMajority(maskedTotal(configurationRows[i], responseSet),
                    total(configurationRows[i]))) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Total validity predicate for the frozen surface. Malformed shapes are
    /// ordinary false outcomes rather than partial arithmetic.
    //@ requires nodes != null && oldWeights != null && newWeights != null;
    //@ requires activeQ != null && prospectiveQPrime != null;
    //@ assignable \nothing;
    //@ ensures \result ==> nodes.length == oldWeights.length;
    //@ ensures \result ==> nodes.length == newWeights.length;
    //@ ensures \result ==> nodes.length == activeQ.length;
    //@ ensures \result ==> nodes.length == prospectiveQPrime.length;
    //@ ensures \result ==> (\forall int i; 0 <= i && i < nodes.length;
    //@           (\forall int j; 0 <= j && j < nodes.length;
    //@            i < j ==> nodes[i] != nodes[j]));
    //@ ensures \result ==> 2 * maskedSumTo(oldWeights, activeQ, nodes.length)
    //@           > sumTo(oldWeights, nodes.length);
    //@ ensures \result ==> 2 * maskedSumTo(newWeights, prospectiveQPrime, nodes.length)
    //@           > sumTo(newWeights, nodes.length);
    //@ ensures \result ==> activeQ[leader] && prospectiveQPrime[leader];
    //@ ensures \result ==> (\forall int j; 0 <= j && j < nodes.length;
    //@           j != leader ==> !(activeQ[j] && prospectiveQPrime[j]));
    //@ ensures \result ==> newEra == oldEra + 1;
    //@ ensures \result ==> primaryIndex(newWeights, newView) == leader;
    //@ ensures \result ==> suffixBoundary >= 0;
    //@ pure
    static boolean validSurface(
        long[] nodes, long[] oldWeights, long[] newWeights,
        boolean[] activeQ, boolean[] prospectiveQPrime, int leader,
        long oldEra, long oldView, long newEra, long newView,
        long suffixBoundary) {
        return nodes.length == oldWeights.length
            && nodes.length == newWeights.length
            && nodes.length == activeQ.length
            && nodes.length == prospectiveQPrime.length
            && uniqueNodes(nodes)
            && weightsInRange(oldWeights, newWeights)
            && 0 <= leader && leader < nodes.length
            && 2 * maskedSumTo(oldWeights, activeQ, nodes.length)
                > sumTo(oldWeights, nodes.length)
            && 2 * maskedSumTo(newWeights, prospectiveQPrime, nodes.length)
                > sumTo(newWeights, nodes.length)
            && singletonAtLeader(activeQ, prospectiveQPrime, leader)
            && 0 <= oldEra && oldEra < Long.MAX_VALUE
            && 0 <= oldView && 0 <= newView
            && newEra == oldEra + 1
            && primaryIndex(newWeights, newView) == leader
            && 0 <= suffixBoundary;
    }

    /// Frozen mathematical surface for one era boundary. No runtime evidence
    /// is admitted by constructing this value.
    public record Boundary(
        long[] nodes,
        long[] oldWeights,
        long[] newWeights,
        boolean[] activeQ,
        boolean[] prospectiveQPrime,
        int leader,
        long oldEra,
        long oldView,
        long newEra,
        long newView,
        long suffixBoundary) {

        //@ requires nodes != null && oldWeights != null && newWeights != null;
        //@ requires activeQ != null && prospectiveQPrime != null;
        //@ requires nodes.length == oldWeights.length;
        //@ requires nodes.length == newWeights.length;
        //@ requires nodes.length == activeQ.length;
        //@ requires nodes.length == prospectiveQPrime.length;
        //@ requires (\forall int i; 0 <= i && i < nodes.length;
        //@           (\forall int j; 0 <= j && j < nodes.length;
        //@            i < j ==> nodes[i] != nodes[j]));
        //@ requires (\forall int j; 0 <= j && j < nodes.length;
        //@           0 <= oldWeights[j] && oldWeights[j] <= 2
        //@           && 0 <= newWeights[j] && newWeights[j] <= 2);
        //@ requires 0 <= leader && leader < nodes.length;
        //@ requires 2 * maskedSumTo(oldWeights, activeQ, nodes.length)
        //@           > sumTo(oldWeights, nodes.length);
        //@ requires 2 * maskedSumTo(newWeights, prospectiveQPrime, nodes.length)
        //@           > sumTo(newWeights, nodes.length);
        //@ requires activeQ[leader] && prospectiveQPrime[leader];
        //@ requires (\forall int j; 0 <= j && j < nodes.length;
        //@           j != leader ==> !(activeQ[j] && prospectiveQPrime[j]));
        //@ requires 0 <= oldEra && oldEra < Long.MAX_VALUE;
        //@ requires 0 <= oldView && 0 <= newView;
        //@ requires newEra == oldEra + 1;
        //@ requires primaryIndex(newWeights, newView) == leader;
        //@ requires 0 <= suffixBoundary;
        //@ assignable \nothing;
        //@ ensures nodes() == nodes && oldWeights() == oldWeights && newWeights() == newWeights;
        //@ ensures activeQ() == activeQ && prospectiveQPrime() == prospectiveQPrime;
        //@ ensures leader() == leader && oldEra() == oldEra && oldView() == oldView;
        //@ ensures newEra() == newEra && newView() == newView && suffixBoundary() == suffixBoundary;
        //@ ensures nodes().length == oldWeights().length;
        //@ ensures nodes().length == newWeights().length;
        //@ ensures nodes().length == activeQ().length;
        //@ ensures nodes().length == prospectiveQPrime().length;
        //@ ensures (\forall int i; 0 <= i && i < nodes().length;
        //@           (\forall int j; 0 <= j && j < nodes().length;
        //@            i < j ==> nodes()[i] != nodes()[j]));
        //@ ensures activeQ()[leader()] && prospectiveQPrime()[leader()];
        //@ ensures (\forall int j; 0 <= j && j < nodes().length;
        //@           j != leader() ==> !(activeQ()[j] && prospectiveQPrime()[j]));
        //@ ensures newEra() == oldEra() + 1;
        //@ ensures suffixBoundary() >= 0;
        public Boundary {}
    }
}
