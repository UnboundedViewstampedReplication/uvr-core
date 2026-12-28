// request running with -ea enable assertions for all testing everywhere to match rust panic
/// UvrSolverTest: the executable demonstration for the reducer atom.
///
/// Not a proof of the maths: the intersection lemmas live in Lean. This is
/// the "hey buddy, how do you know it works" suite. It shows the reducer
/// consuming a legal replacement plan and moving the era, slot and view
/// counters, refusing a bad plan at the first violating operation with the
/// membership frozen at the last good state, and the three loop variants
/// agreeing on every scenario.

import java.util.Arrays;

public final class UvrSolverTest {

    private UvrSolverTest() {}

    static void check(boolean condition, String what) {
        if (!condition) {
            throw new AssertionError("FAILED: " + what);
        }
    }

    static UvrSolver.Config config(long[] nodes, long[] weights) {
        return new UvrSolver.Config(nodes, weights);
    }

    static UvrSolver.Op[] ops(UvrSolver.Op... ops) {
        return ops;
    }

    /// Every variant of the fold must agree: same configuration, same count
    /// consumed, same remaining tail. Returns the indexed variant's result
    /// after checking the other two against it.
    static UvrSolver.Result allThree(UvrSolver.Config c0, UvrSolver.Op[] ops, String scenario) {
        UvrSolver.Result indexed = UvrSolver.reduceIndexed(c0, ops);
        UvrSolver.Result forEach = UvrSolver.reduceForEach(c0, ops);
        UvrSolver.Result recursive = UvrSolver.reduceRecursive(c0, ops);
        for (UvrSolver.Result other : new UvrSolver.Result[]{forEach, recursive}) {
            check(other.consumed() == indexed.consumed(), scenario + ": consumed differs across variants");
            check(other.remaining().length == indexed.remaining().length, scenario + ": remaining differs across variants");
            check(Arrays.equals(other.config().nodes(), indexed.config().nodes()), scenario + ": nodes differ across variants");
            check(Arrays.equals(other.config().weights(), indexed.config().weights()), scenario + ": weights differ across variants");
            check(other.eras() == indexed.eras() && other.slots() == indexed.slots()
                && other.views() == indexed.views(), scenario + ": counters differ across variants");
        }
        return indexed;
    }

    static void replacement() {
        // Three unit voters; retire node 3 and bring in node 4. Join at zero,
        // increment the newcomer, decrement the old identity, then leave it.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Op[] plan = ops(
            new UvrSolver.Op.Join(4),
            new UvrSolver.Op.Increment(4),
            new UvrSolver.Op.Decrement(3),
            new UvrSolver.Op.Leave(3));
        UvrSolver.Result r = allThree(c0, plan, "replacement");
        check(r.remaining().length == 0, "replacement: the whole plan was consumed");
        check(r.consumed() == 4, "replacement: four operations consumed");
        check(Arrays.equals(r.config().nodes(), new long[]{1, 2, 4}), "replacement: node 4 replaced node 3");
        check(Arrays.equals(r.config().weights(), new long[]{1, 1, 1}), "replacement: all weights are one again");
        check(r.eras() == 4 && r.slots() == 4 && r.views() == 0,
            "replacement: era and slot bumped once per operation, view unmoved");
        System.out.println("replacement: consumed 4, eras 4, slots 4, views 0, membership [1,2,4] weights [1,1,1]");
    }

    static void scaling() {
        // Double then halve is a round trip through the exact scaling laws.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Result r = allThree(c0, ops(new UvrSolver.Op.Double(), new UvrSolver.Op.Halve()), "scaling");
        check(r.remaining().length == 0, "scaling: both operations consumed");
        check(Arrays.equals(r.config().weights(), new long[]{1, 1, 1}), "scaling: double then halve returns to ones");
        System.out.println("scaling: double then halve round-trips, consumed 2, eras 2");
    }

    static void badHalve() {
        // Increment node 1 to weight 2, then ask for a halve: an odd weight
        // is present, so the halve is refused at the head of the tail.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Op[] plan = ops(new UvrSolver.Op.Increment(1), new UvrSolver.Op.Halve());
        UvrSolver.Result r = allThree(c0, plan, "badHalve");
        check(r.consumed() == 1, "badHalve: stopped after one good operation");
        check(r.remaining().length == 1 && r.remaining()[0] instanceof UvrSolver.Op.Halve,
            "badHalve: the tail's head is the refused halve");
        check(Arrays.equals(r.config().weights(), new long[]{2, 1, 1}),
            "badHalve: membership is the last good state");
        check(r.eras() == 1 && r.slots() == 1, "badHalve: only the good operation moved the counters");
        System.out.println("badHalve: stopped at the odd-weight halve, tail names it, membership frozen at [2,1,1]");
    }

    static void badDouble() {
        // A weight-2 member makes the double illegal: the plan stops there.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Op[] plan = ops(new UvrSolver.Op.Increment(1), new UvrSolver.Op.Double());
        UvrSolver.Result r = allThree(c0, plan, "badDouble");
        check(r.consumed() == 1 && r.remaining().length == 1
            && r.remaining()[0] instanceof UvrSolver.Op.Double, "badDouble: refused at the double");
        System.out.println("badDouble: refused once a weight is 2");
    }

    static void badFirstOperation() {
        // A leave at nonzero weight is illegal at the head: nothing applies.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Result r = allThree(c0, ops(new UvrSolver.Op.Leave(1)), "badFirst");
        check(r.consumed() == 0, "badFirst: nothing consumed");
        check(r.remaining().length == 1, "badFirst: the whole plan is handed back");
        check(Arrays.equals(r.config().weights(), new long[]{1, 1, 1}), "badFirst: membership untouched");
        System.out.println("badFirst: leave at nonzero weight refused before anything moved");
    }

    static void badJoin() {
        // Joining an existing member is illegal.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Result r = allThree(c0, ops(new UvrSolver.Op.Join(1)), "badJoin");
        check(r.consumed() == 0 && r.remaining().length == 1, "badJoin: refused, nothing consumed");
        System.out.println("badJoin: joining an existing member refused");
    }

    static void nominationAndCounters() {
        // A replacement followed by a nomination rider: the rider consumes an
        // operation and moves only the view, never era or slot.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Op[] plan = ops(
            new UvrSolver.Op.Join(4),
            new UvrSolver.Op.Increment(4),
            new UvrSolver.Op.Decrement(3),
            new UvrSolver.Op.Leave(3),
            new UvrSolver.Op.Nominate(20, 5));
        UvrSolver.Result r = allThree(c0, plan, "nomination");
        check(r.remaining().length == 0, "nomination: the whole plan was consumed");
        check(r.consumed() == 5, "nomination: five operations including the rider");
        check(r.eras() == 4 && r.slots() == 4 && r.views() == 5,
            "nomination: era and slot 4, view advanced by the rider's 5");
        check(Arrays.equals(r.config().nodes(), new long[]{1, 2, 4}), "nomination: membership still replaced");
        System.out.println("nomination: consumed 5, eras 4, slots 4, views 5");
    }

    static void standaloneNomination() {
        // With no membership operation to carry it, a nomination occupies its
        // own slot, leaves the era unchanged and selects the requested leader.
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        for (int target = 0; target < 3; target++) {
            long offset = (target - 2 + 3) % 3;
            if (offset == 0) {
                offset = 3;
            }
            UvrSolver.Result r = allThree(c0,
                ops(new UvrSolver.Op.Nominate(20, offset)), "standaloneNomination");
            check(r.consumed() == 1 && r.remaining().length == 0,
                "standaloneNomination: the legal nomination is accepted without a plan");
            check(r.eras() == 0 && r.slots() == 1 && r.views() == offset,
                "standaloneNomination: own slot, unchanged era, positive view movement");
            check(UvrSolver.primaryNode(r.config().nodes(), r.config().weights(),
                20 + r.views()) == target + 1,
                "standaloneNomination: every leader position is selectable");
        }

        UvrSolver.Result twice = allThree(c0, ops(
            new UvrSolver.Op.Nominate(20, 1),
            new UvrSolver.Op.Nominate(21, 2)), "consecutiveStandaloneNominations");
        check(twice.consumed() == 2 && twice.remaining().length == 0,
            "consecutiveStandaloneNominations: both legal nominations are accepted");
        check(twice.eras() == 0 && twice.slots() == 2 && twice.views() == 3,
            "consecutiveStandaloneNominations: each nomination occupies its own slot");
        System.out.println("standaloneNomination: every leader selectable; two standalone nominations occupy two slots");
    }

    static void badNomination() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Result r = allThree(c0, ops(new UvrSolver.Op.Nominate(20, 0)), "badNomination");
        check(r.consumed() == 0 && r.remaining().length == 1, "badNomination: zero offset refused");
        check(r.eras() == 0 && r.slots() == 0 && r.views() == 0, "badNomination: no counter moved");
        System.out.println("badNomination: zero offset refused before anything moved");
    }

    static void primaryRotation() {
        long[] nodes = {1, 2, 3};
        long[] weights = {1, 0, 2};
        check(UvrSolver.primaryNode(nodes, weights, 0) == 1, "primary: view 0 elects node 1");
        check(UvrSolver.primaryNode(nodes, weights, 1) == 3, "primary: view 1 elects node 3");
        check(UvrSolver.primaryNode(nodes, weights, 2) == 1, "primary: view 2 wraps to node 1");
        check(UvrSolver.primaryNode(nodes, new long[]{0, 0, 0}, 4) == -1, "primary: no voters means no primary");
        System.out.println("primary: positive-weight voters rotate by view modulo their count");
    }

    public static void main(String[] args) {
        replacement();
        scaling();
        badHalve();
        badDouble();
        badFirstOperation();
        badJoin();
        nominationAndCounters();
        standaloneNomination();
        badNomination();
        primaryRotation();
        System.out.println("ALL TESTS PASSED");
    }
}
