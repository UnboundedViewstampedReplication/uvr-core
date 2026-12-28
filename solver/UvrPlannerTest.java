// request running with -ea enable assertions for all testing everywhere to match rust panic
/// UvrPlannerTest: executable evidence for bounded plan construction.
/// Every certificate is replayed through all three reducer variants. The
/// checks include the consumed suffix and independent era, slot and view
/// movement, not just final membership. Leader plans also check primaryNode at
/// the final view. A refused candidate demonstrates that reaching a goal before
/// a bad suffix is not enough to make the candidate a plan.

import java.util.Arrays;

public final class UvrPlannerTest {

    private UvrPlannerTest() {}

    static void check(boolean condition, String what) {
        if (!condition) {
            throw new AssertionError("FAILED: " + what);
        }
    }

    static UvrSolver.Config config(long[] nodes, long[] weights) {
        return new UvrSolver.Config(nodes, weights);
    }

    static UvrSolver.Result replayAllThree(UvrSolver.Config c0,
                                           UvrPlanner.Result certificate,
                                           long expectedEras, long expectedSlots,
                                           long expectedViews, String scenario) {
        UvrSolver.Op[] plan = certificate.operations();
        check(plan.length > 0, scenario + ": a plan was constructed");
        check(certificate.goalSatisfied() && certificate.start() == c0,
            scenario + ": certificate names its proved start and goal satisfaction");
        UvrSolver.Result indexed = UvrSolver.reduceIndexed(c0, plan);
        UvrSolver.Result forEach = UvrSolver.reduceForEach(c0, plan);
        UvrSolver.Result recursive = UvrSolver.reduceRecursive(c0, plan);
        for (UvrSolver.Result other : new UvrSolver.Result[]{forEach, recursive}) {
            check(other.consumed() == indexed.consumed(), scenario + ": consumed agrees");
            check(other.remaining().length == indexed.remaining().length, scenario + ": remaining agrees");
            check(Arrays.equals(other.config().nodes(), indexed.config().nodes()), scenario + ": nodes agree");
            check(Arrays.equals(other.config().weights(), indexed.config().weights()), scenario + ": weights agree");
            check(other.eras() == indexed.eras() && other.slots() == indexed.slots()
                && other.views() == indexed.views(), scenario + ": counters agree");
        }
        check(indexed.remaining().length == 0, scenario + ": reducer consumed the whole plan");
        check(indexed.consumed() == plan.length, scenario + ": consumed count equals plan length");
        check(indexed.eras() == expectedEras && indexed.slots() == expectedSlots
            && indexed.views() == expectedViews, scenario + ": independent counter deltas");
        UvrSolver.Result witness = certificate.reduction();
        check(witness.remaining().length == 0 && witness.consumed() == plan.length,
            scenario + ": certificate carries the full-consumption report");
        check(witness.eras() == expectedEras && witness.slots() == expectedSlots
            && witness.views() == expectedViews, scenario + ": certificate carries counter movement");
        check(Arrays.equals(witness.config().nodes(), indexed.config().nodes())
            && Arrays.equals(witness.config().weights(), indexed.config().weights()),
            scenario + ": certificate and replay reach the same configuration");
        return indexed;
    }

    static void addNode() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrPlanner.Result certificate = UvrPlanner.plan(c0, 0, new UvrPlanner.Goal.Add(4));
        check(certificate.operations().length == 2, "add: join then increment");
        check(certificate.operations()[0] instanceof UvrSolver.Op.Join
            && certificate.operations()[1] instanceof UvrSolver.Op.Increment,
            "add: canonical operation order");
        UvrSolver.Result reduced = replayAllThree(c0, certificate, 2, 2, 0, "add");
        check(Arrays.equals(reduced.config().nodes(), new long[]{1, 2, 3, 4}),
            "add: newcomer installed");
        check(Arrays.equals(reduced.config().weights(), new long[]{1, 1, 1, 1}),
            "add: newcomer votes with weight one");
        System.out.println("add: consumed 2, eras 2, slots 2, views 0, membership [1,2,3,4]");
    }

    static void removeNode() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 2, 0});
        UvrPlanner.Result certificate = UvrPlanner.plan(c0, 0, new UvrPlanner.Goal.Remove(2));
        check(certificate.operations().length == 3, "remove: two decrements then leave");
        UvrSolver.Result reduced = replayAllThree(c0, certificate, 3, 3, 0, "remove");
        check(Arrays.equals(reduced.config().nodes(), new long[]{1, 3}),
            "remove: outgoing identity deleted");
        check(Arrays.equals(reduced.config().weights(), new long[]{1, 0}),
            "remove: other weights preserved");
        System.out.println("remove: consumed 3, eras 3, slots 3, views 0, membership [1,3]");
    }

    static void moveLeader() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrPlanner.Result certificate = UvrPlanner.plan(c0, 20,
            new UvrPlanner.Goal.MoveLeader(2));
        check(certificate.operations().length == 1
            && certificate.operations()[0] instanceof UvrSolver.Op.Nominate,
            "move leader: one standalone nomination");
        UvrSolver.Op.Nominate nominate = (UvrSolver.Op.Nominate) certificate.operations()[0];
        check(nominate.from() == 20 && nominate.offset() == 2,
            "move leader: least positive offset electing node 2 from view 20");
        UvrSolver.Result reduced = replayAllThree(c0, certificate, 0, 1, 2, "move leader");
        check(UvrSolver.primaryNode(reduced.config().nodes(), reduced.config().weights(),
            20 + reduced.views()) == 2, "move leader: final view elects node 2");
        System.out.println("move leader: consumed 1, eras 0, slots 1, views 2, primary 2");
    }

    static void replacement() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 2, 1});
        UvrPlanner.Result certificate = UvrPlanner.plan(c0, 0,
            new UvrPlanner.Goal.Replace(2, 4, 4));
        check(certificate.operations().length == 7,
            "replacement: six membership operations and one rider");
        check(certificate.operations()[0] instanceof UvrSolver.Op.Join,
            "replacement: addition precedes removal");
        check(certificate.operations()[5] instanceof UvrSolver.Op.Leave
            && certificate.operations()[6] instanceof UvrSolver.Op.Nominate,
            "replacement: leader movement is last");
        UvrSolver.Op.Nominate nominate = (UvrSolver.Op.Nominate) certificate.operations()[6];
        check(nominate.from() == 0 && nominate.offset() == 2,
            "replacement: rider elects the requested newcomer");
        UvrSolver.Result reduced = replayAllThree(c0, certificate, 6, 6, 2, "replacement");
        check(Arrays.equals(reduced.config().nodes(), new long[]{1, 3, 4}),
            "replacement: node 4 replaces node 2");
        check(Arrays.equals(reduced.config().weights(), new long[]{1, 1, 2}),
            "replacement: voting weight transferred");
        check(UvrSolver.primaryNode(reduced.config().nodes(), reduced.config().weights(),
            reduced.views()) == 4, "replacement: final primary is node 4");
        System.out.println("replacement: consumed 7, eras 6, slots 6, views 2, membership [1,3,4], primary 4");
    }

    static void noLegalPlan() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrPlanner.Result refusal = UvrPlanner.plan(c0, 0, new UvrPlanner.Goal.Remove(99));
        check(refusal.operations().length == 0 && !refusal.goalSatisfied(),
            "no plan: absent member has no removal plan");
        check(refusal.reduction().consumed() == 0 && refusal.reduction().remaining().length == 3,
            "no plan: final candidate was refused at its head");
        check(refusal.reduction().eras() == 0 && refusal.reduction().slots() == 0
            && refusal.reduction().views() == 0, "no plan: counters did not move");
        System.out.println("no plan: absent node, empty result, three operations remain, counters 0/0/0");
    }

    static void badCandidate() {
        UvrSolver.Config c0 = config(new long[]{1, 2, 3}, new long[]{1, 1, 1});
        UvrSolver.Op[] candidate = new UvrSolver.Op[]{
            new UvrSolver.Op.Decrement(3),
            new UvrSolver.Op.Leave(3),
            new UvrSolver.Op.Join(1)
        };
        UvrPlanner.Result refusal = UvrPlanner.validate(c0, 0,
            new UvrPlanner.Goal.Remove(3), candidate);
        check(refusal.operations().length == 0 && !refusal.goalSatisfied(),
            "bad candidate: planner withholds the plan");
        check(refusal.reduction().consumed() == 2, "bad candidate: two good operations consumed");
        check(refusal.reduction().remaining().length == 1
            && refusal.reduction().remaining()[0] instanceof UvrSolver.Op.Join,
            "bad candidate: remaining suffix names the illegal join");
        check(Arrays.equals(refusal.reduction().config().nodes(), new long[]{1, 2}),
            "bad candidate: configuration is the last good state");
        check(refusal.reduction().eras() == 2 && refusal.reduction().slots() == 2
            && refusal.reduction().views() == 0, "bad candidate: only legal prefix moved counters");
        System.out.println("bad candidate: refused after 2 operations, tail [Join(1)], eras 2, slots 2, views 0");
    }

    public static void main(String[] args) {
        addNode();
        removeNode();
        moveLeader();
        replacement();
        noLegalPlan();
        badCandidate();
        System.out.println("ALL PLANNER TESTS PASSED");
    }
}
