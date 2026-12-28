// request running with -ea enable assertions for all testing everywhere to match rust panic
/// UvrPlanner: bounded construction of reconfiguration plans.
///
/// Abstract versus concrete. The abstract capability is that UVR solves to
/// create a plan; this file is the concrete planner half of that capability.
/// It constructs bounded candidate paths (add, remove, move leader, replace)
/// and returns a candidate only when UvrSolver's reducer consumes it fully
/// and reaches the goal. Solving — whether a legal plan exists — is separated
/// from applying: the reducer computes the resulting configuration, and a
/// host applies a returned plan by running the same reducer. Offline,
/// online or inline use is one algorithm, not three.
///
/// Every candidate is checked by UvrSolver's reducer before it can be
/// returned. The search is exhaustive over the three possible starting
/// weights (zero, one and two) for removal and replacement. Leader-moving
/// candidates exhaust the positive view offsets through one full voter cycle,
/// truncated at the u32 view boundary. No returned plan exceeds seven
/// operations.
///
/// A result with no operations means that no candidate in that finite space
/// was both consumed in full and reached the requested goal. Its reduction
/// still exposes the last attempt, including the remaining suffix and the
/// independent era, slot and view deltas. A host applies a non-empty result by
/// running the same reducer over the same starting configuration, view and
/// operations.
///
/// Replacement is addition then removal, with its nomination rider last.
/// MoveLeader and Replace both certify the primary selected by primaryNode at
/// the final view; no leader state is invented outside that reducer model.

public final class UvrPlanner {

    public static final long MAX_VIEW = 0xFFFFFFFFL;

    private UvrPlanner() {}

    /// The goals this bounded planner can certify. Replace names the primary
    /// to elect after the membership edit, so its final rider is explicit.
    /// TODO(deferred): a simple leader change needs no search — a standalone
    /// Nominate is sent directly and the reducer validates it. The MoveLeader
    /// goal exists for plans; the standalone path and its own-slot commitment
    /// rule are not yet modelled here.
    public sealed interface Goal permits Goal.Add, Goal.Remove, Goal.MoveLeader, Goal.Replace {
        record Add(long node) implements Goal {}
        record Remove(long node) implements Goal {}
        record MoveLeader(long node) implements Goal {}
        record Replace(long outgoing, long incoming, long leader) implements Goal {}
    }

    /// A self-describing certificate and its reducer report. Empty operations
    /// are a refusal. For a non-empty certificate the constructor requires the
    /// primitive goalSatisfied flag to equal goalMet over the named start and
    /// the reducer's resulting configuration, so the flag is not an assertion
    /// detached from the membership and primary state.
    public record Result(UvrSolver.Config start, long startView, Goal goal,
                         UvrSolver.Op[] operations, UvrSolver.Result reduction,
                         boolean goalSatisfied) {
        //@ requires start != null && start.nodes() != null && start.weights() != null;
        //@ requires goal != null && operations != null && reduction != null;
        //@ requires goal instanceof Goal.Add || goal instanceof Goal.Remove
        //@        || goal instanceof Goal.MoveLeader || goal instanceof Goal.Replace;
        //@ requires start.nodes().length == start.weights().length;
        //@ requires (\forall int j; 0 <= j && j < start.weights().length;
        //@           0 <= start.weights()[j] && start.weights()[j] <= 2);
        //@ requires 0 <= startView && startView <= MAX_VIEW;
        //@ requires operations.length == 0 ==> !goalSatisfied;
        //@ requires operations.length > 0 ==>
        //@   (reduction.config().nodes() != null && reduction.config().weights() != null
        //@   && reduction.config().nodes().length == reduction.config().weights().length
        //@   && (\forall int j; 0 <= j && j < reduction.config().weights().length;
        //@       0 <= reduction.config().weights()[j] && reduction.config().weights()[j] <= 2));
        //@ requires operations.length > 0 ==>
        //@   0 <= reduction.views() && reduction.views() <= MAX_VIEW - startView;
        //@ requires operations.length > 0 ==>
        //@   goalSatisfied == goalMet(start.nodes(), start.weights(), startView, goal,
        //@       reduction.config().nodes(), reduction.config().weights(),
        //@       startView + reduction.views());
        //@ assignable \nothing;
        //@ ensures start() == start && startView() == startView && goal() == goal;
        //@ ensures operations() == operations && reduction() == reduction;
        //@ ensures goalSatisfied() == goalSatisfied;
        //@ ensures operations().length > 0 ==>
        //@   goalSatisfied() == \old(goalMet(start.nodes(), start.weights(), startView, goal,
        //@       reduction.config().nodes(), reduction.config().weights(),
        //@       startView + reduction.views()));
        public Result {}
    }

    /// Specification-visible membership weight, delegated to the reducer.
    //@ requires nodes != null && weights != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == UvrSolver.weightOf(nodes, weights, node);
    //@ pure
    //@ spec_public
    static long weight(long[] nodes, long[] weights, long node) {
        return UvrSolver.weightOf(nodes, weights, node);
    }

    /// Specification-visible primary selection, delegated to the reducer.
    //@ requires nodes != null && weights != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ requires view >= 0;
    //@ assignable \nothing;
    //@ ensures \result == UvrSolver.primaryNode(nodes, weights, view);
    //@ pure
    //@ spec_public
    static long primary(long[] nodes, long[] weights, long view) {
        return UvrSolver.primaryNode(nodes, weights, view);
    }

    /// Whether a configuration is in the reducer's scalar-array domain.
    //@ assignable \nothing;
    //@ ensures \result <==> (c != null && c.nodes() != null && c.weights() != null
    //@   && c.nodes().length == c.weights().length
    //@   && (\forall int j; 0 <= j && j < c.weights().length;
    //@       0 <= c.weights()[j] && c.weights()[j] <= 2));
    //@ pure
    //@ spec_public
    static boolean inReducerDomain(UvrSolver.Config c) {
        if (c == null || c.nodes() == null || c.weights() == null
            || c.nodes().length != c.weights().length) {
            return false;
        }
        int i = 0;
        //@ maintaining 0 <= i && i <= c.weights().length;
        //@ maintaining (\forall int j; 0 <= j && j < i;
        //@              0 <= c.weights()[j] && c.weights()[j] <= 2);
        //@ decreasing c.weights().length - i;
        while (i < c.weights().length) {
            if (c.weights()[i] < 0 || c.weights()[i] > 2) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// The goal predicate over the starting state and reduced state. Addition
    /// creates a unit voter; removal deletes the identity; replacement also
    /// transfers the outgoing member's weight. Leader goals require an actual
    /// positive view movement and name the primary at the resulting view.
    //@ requires startNodes != null && startWeights != null;
    //@ requires endNodes != null && endWeights != null && goal != null;
    //@ requires goal instanceof Goal.Add || goal instanceof Goal.Remove
    //@        || goal instanceof Goal.MoveLeader || goal instanceof Goal.Replace;
    //@ requires startNodes.length == startWeights.length;
    //@ requires endNodes.length == endWeights.length;
    //@ requires (\forall int j; 0 <= j && j < startWeights.length;
    //@           0 <= startWeights[j] && startWeights[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < endWeights.length;
    //@           0 <= endWeights[j] && endWeights[j] <= 2);
    //@ requires 0 <= startView && startView <= finalView && finalView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures (goal instanceof Goal.Add) ==>
    //@   (\result <==> weight(endNodes, endWeights,
    //@       ((Goal.Add) goal).node()) == 1);
    //@ ensures (goal instanceof Goal.Remove) ==>
    //@   (\result <==> weight(endNodes, endWeights,
    //@       ((Goal.Remove) goal).node()) == -1);
    //@ ensures (goal instanceof Goal.MoveLeader) ==>
    //@   (\result <==> (finalView > startView
    //@   && primary(endNodes, endWeights, finalView)
    //@       == ((Goal.MoveLeader) goal).node()));
    //@ ensures (goal instanceof Goal.Replace) ==>
    //@   (\result <==> (weight(startNodes, startWeights,
    //@       ((Goal.Replace) goal).outgoing()) >= 0
    //@   && weight(endNodes, endWeights,
    //@       ((Goal.Replace) goal).outgoing()) == -1
    //@   && weight(endNodes, endWeights,
    //@       ((Goal.Replace) goal).incoming()) == weight(startNodes,
    //@       startWeights, ((Goal.Replace) goal).outgoing())
    //@   && finalView > startView
    //@   && primary(endNodes, endWeights, finalView)
    //@       == ((Goal.Replace) goal).leader()));
    //@ pure
    //@ spec_public
    static boolean goalMet(long[] startNodes, long[] startWeights, long startView,
                           Goal goal, long[] endNodes, long[] endWeights, long finalView) {
        if (goal instanceof Goal.Add) {
            return weight(endNodes, endWeights,
                ((Goal.Add) goal).node()) == 1;
        }
        if (goal instanceof Goal.Remove) {
            return weight(endNodes, endWeights,
                ((Goal.Remove) goal).node()) == -1;
        }
        if (goal instanceof Goal.MoveLeader) {
            return finalView > startView && primary(endNodes, endWeights,
                finalView) == ((Goal.MoveLeader) goal).node();
        }
        if (goal instanceof Goal.Replace) {
            return replacementGoalMet(startNodes, startWeights, startView,
                (Goal.Replace) goal, endNodes, endWeights, finalView);
        }
        return false;
    }

    /// The replacement predicate with its concrete goal type retained across
    /// the call boundary.
    //@ requires startNodes != null && startWeights != null;
    //@ requires endNodes != null && endWeights != null && goal != null;
    //@ requires startNodes.length == startWeights.length;
    //@ requires endNodes.length == endWeights.length;
    //@ requires (\forall int j; 0 <= j && j < startWeights.length;
    //@           0 <= startWeights[j] && startWeights[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < endWeights.length;
    //@           0 <= endWeights[j] && endWeights[j] <= 2);
    //@ requires 0 <= startView && startView <= finalView && finalView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures \result <==> (weight(startNodes, startWeights, goal.outgoing()) >= 0
    //@   && weight(endNodes, endWeights, goal.outgoing()) == -1
    //@   && weight(endNodes, endWeights, goal.incoming())
    //@       == weight(startNodes, startWeights, goal.outgoing())
    //@   && finalView > startView
    //@   && primary(endNodes, endWeights, finalView) == goal.leader());
    //@ pure
    static boolean replacementGoalMet(long[] startNodes, long[] startWeights, long startView,
                                      Goal.Replace goal, long[] endNodes, long[] endWeights,
                                      long finalView) {
        long oldWeight = weight(startNodes, startWeights, goal.outgoing());
        return oldWeight >= 0
            && weight(endNodes, endWeights, goal.outgoing()) == -1
            && weight(endNodes, endWeights, goal.incoming()) == oldWeight
            && finalView > startView
            && primary(endNodes, endWeights, finalView) == goal.leader();
    }

    /// Append the nomination rider that every leader-moving candidate ends
    /// with. The copy loop makes the candidate length and non-nullness explicit.
    //@ requires prefix != null && prefix.length < Integer.MAX_VALUE;
    //@ requires (\forall int j; 0 <= j && j < prefix.length; prefix[j] != null);
    //@ assignable \nothing;
    //@ ensures \result.length == prefix.length + 1;
    //@ ensures (\forall int j; 0 <= j && j < prefix.length;
    //@          \result[j] == prefix[j]);
    //@ ensures \result[prefix.length] instanceof UvrSolver.Op.Nominate;
    //@ ensures ((UvrSolver.Op.Nominate) \result[prefix.length]).from() == from;
    //@ ensures ((UvrSolver.Op.Nominate) \result[prefix.length]).offset() == offset;
    //@ ensures (\forall int j; 0 <= j && j < \result.length; \result[j] != null);
    static UvrSolver.Op[] withNomination(UvrSolver.Op[] prefix, long from, long offset) {
        UvrSolver.Op[] candidate = new UvrSolver.Op[prefix.length + 1];
        int i = 0;
        //@ maintaining 0 <= i && i <= prefix.length;
        //@ maintaining (\forall int j; 0 <= j && j < i; candidate[j] == prefix[j]);
        //@ decreasing prefix.length - i;
        while (i < prefix.length) {
            candidate[i] = prefix[i];
            i++;
        }
        candidate[prefix.length] = new UvrSolver.Op.Nominate(from, offset);
        return candidate;
    }

    /// Validate one candidate. Only a fully consumed, goal-reaching candidate
    /// with bounded counter movement is returned as a certificate. The reducer
    /// report is retained for both acceptance and refusal.
    //@ requires c0 != null && c0.nodes() != null && c0.weights() != null;
    //@ requires goal != null && candidate != null;
    //@ requires goal instanceof Goal.Add || goal instanceof Goal.Remove
    //@        || goal instanceof Goal.MoveLeader || goal instanceof Goal.Replace;
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < c0.nodes().length;
    //@           (\forall int k; j < k && k < c0.nodes().length;
    //@            c0.nodes()[j] != c0.nodes()[k]));
    //@ requires (\forall int j; 0 <= j && j < candidate.length; candidate[j] != null);
    //@ requires c0.nodes().length + candidate.length < Integer.MAX_VALUE;
    //@ requires 0 <= startView && startView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures \result != null && \result.operations() != null
    //@       && \result.reduction() != null;
    //@ ensures \result.operations().length == 0
    //@       || \result.operations() == candidate;
    //@ ensures \result.operations().length > 0 ==>
    //@   \result.reduction().remaining().length == 0
    //@   && \result.reduction().consumed() == candidate.length;
    //@ ensures \result.operations().length > 0 ==>
    //@   0 <= \result.reduction().eras()
    //@   && \result.reduction().eras() <= candidate.length
    //@   && 0 <= \result.reduction().slots()
    //@   && \result.reduction().slots() <= candidate.length
    //@   && 0 <= \result.reduction().views()
    //@   && \result.reduction().views() <= MAX_VIEW - startView;
    //@ ensures \result.operations().length > 0 ==>
    //@   (\result.reduction().config().nodes() != null
    //@   && \result.reduction().config().weights() != null
    //@   && \result.reduction().config().nodes().length
    //@       == \result.reduction().config().weights().length
    //@   && (\forall int j; 0 <= j && j < \result.reduction().config().weights().length;
    //@       0 <= \result.reduction().config().weights()[j]
    //@       && \result.reduction().config().weights()[j] <= 2));
    //@ ensures \result.start() == c0 && \result.startView() == startView
    //@       && \result.goal() == goal;
    //@ ensures \result.operations().length > 0 ==> \result.goalSatisfied();
    public static Result validate(UvrSolver.Config c0, long startView, Goal goal,
                                  UvrSolver.Op[] candidate) {
        UvrSolver.Result reduction = UvrSolver.reduceIndexed(c0, candidate);
        UvrSolver.Config end = reduction.config();
        if (candidate.length == 0
            || reduction.remaining().length != 0
            || reduction.consumed() != candidate.length
            || reduction.eras() < 0 || reduction.eras() > candidate.length
            || reduction.slots() < 0 || reduction.slots() > candidate.length
            || reduction.views() < 0 || reduction.views() > MAX_VIEW - startView) {
            return new Result(c0, startView, goal, new UvrSolver.Op[0], reduction, false);
        }
        if (!inReducerDomain(end)) {
            return new Result(c0, startView, goal, new UvrSolver.Op[0], reduction, false);
        }
        if (!goalMet(c0.nodes(), c0.weights(), startView, goal,
            end.nodes(), end.weights(), startView + reduction.views())) {
            return new Result(c0, startView, goal, new UvrSolver.Op[0], reduction, false);
        }
        return new Result(c0, startView, goal, candidate, reduction, true);
    }

    /// Exhaust the positive nomination offsets through one possible final
    /// voter cycle, or through the remaining u32 view domain when smaller.
    /// The same search serves MoveLeader (empty prefix) and Replace (the
    /// membership prefix), and every generated candidate goes through validate.
    //@ requires c0 != null && c0.nodes() != null && c0.weights() != null;
    //@ requires goal != null && prefix != null && prefix.length <= 6;
    //@ requires goal instanceof Goal.MoveLeader || goal instanceof Goal.Replace;
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < c0.nodes().length;
    //@           (\forall int k; j < k && k < c0.nodes().length;
    //@            c0.nodes()[j] != c0.nodes()[k]));
    //@ requires (\forall int j; 0 <= j && j < prefix.length; prefix[j] != null);
    //@ requires c0.nodes().length + prefix.length + 1 < Integer.MAX_VALUE;
    //@ requires 0 <= startView && startView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures \result != null && \result.operations() != null
    //@       && \result.reduction() != null;
    //@ ensures \result.operations().length == 0
    //@       || \result.operations().length == prefix.length + 1;
    //@ ensures \result.operations().length > 0 ==>
    //@   \result.reduction().remaining().length == 0
    //@   && \result.reduction().consumed() == \result.operations().length;
    //@ ensures \result.operations().length > 0 ==>
    //@   0 <= \result.reduction().eras()
    //@   && \result.reduction().eras() <= \result.operations().length
    //@   && 0 <= \result.reduction().slots()
    //@   && \result.reduction().slots() <= \result.operations().length
    //@   && 0 <= \result.reduction().views()
    //@   && \result.reduction().views() <= MAX_VIEW - startView;
    //@ ensures \result.operations().length > 0 ==>
    //@   (\result.reduction().config().nodes() != null
    //@   && \result.reduction().config().weights() != null
    //@   && \result.reduction().config().nodes().length
    //@       == \result.reduction().config().weights().length
    //@   && (\forall int j; 0 <= j && j < \result.reduction().config().weights().length;
    //@       0 <= \result.reduction().config().weights()[j]
    //@       && \result.reduction().config().weights()[j] <= 2));
    //@ ensures \result.start() == c0 && \result.startView() == startView
    //@       && \result.goal() == goal;
    //@ ensures \result.operations().length > 0 ==> \result.goalSatisfied();
    static Result searchNomination(UvrSolver.Config c0, long startView, Goal goal,
                                   UvrSolver.Op[] prefix) {
        long voterBound = (long) c0.nodes().length + 1;
        long viewBound = MAX_VIEW - startView;
        long maxOffset = voterBound < viewBound ? voterBound : viewBound;
        if (maxOffset == 0) {
            return validate(c0, startView, goal,
                withNomination(prefix, startView, 1));
        }
        long offset = 1;
        Result result = validate(c0, startView, goal,
            withNomination(prefix, startView, offset));
        //@ maintaining 1 <= offset && offset <= maxOffset;
        //@ maintaining result != null && result.operations() != null;
        //@ maintaining result.operations().length == 0
        //@   || result.operations().length == prefix.length + 1;
        //@ maintaining result.operations().length > 0 ==>
        //@   result.reduction().remaining().length == 0
        //@   && result.reduction().consumed() == result.operations().length;
        //@ maintaining result.operations().length > 0 ==>
        //@   0 <= result.reduction().eras()
        //@   && result.reduction().eras() <= result.operations().length
        //@   && 0 <= result.reduction().slots()
        //@   && result.reduction().slots() <= result.operations().length
        //@   && 0 <= result.reduction().views()
        //@   && result.reduction().views() <= MAX_VIEW - startView;
        //@ maintaining result.operations().length > 0 ==>
        //@   (result.reduction().config().nodes() != null
        //@   && result.reduction().config().weights() != null
        //@   && result.reduction().config().nodes().length
        //@       == result.reduction().config().weights().length
        //@   && (\forall int j; 0 <= j && j < result.reduction().config().weights().length;
        //@       0 <= result.reduction().config().weights()[j]
        //@       && result.reduction().config().weights()[j] <= 2));
        //@ maintaining result.start() == c0 && result.startView() == startView
        //@   && result.goal() == goal;
        //@ maintaining result.operations().length > 0 ==> result.goalSatisfied();
        //@ decreasing maxOffset - offset;
        while (result.operations().length == 0 && offset < maxOffset) {
            offset++;
            result = validate(c0, startView, goal,
                withNomination(prefix, startView, offset));
        }
        return result;
    }

    /// Exhaust the three removal shapes for one removal goal.
    //@ requires c0 != null && c0.nodes() != null && c0.weights() != null;
    //@ requires goal != null && goal instanceof Goal.Remove;
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < c0.nodes().length;
    //@           (\forall int k; j < k && k < c0.nodes().length;
    //@            c0.nodes()[j] != c0.nodes()[k]));
    //@ requires c0.nodes().length < Integer.MAX_VALUE - 3;
    //@ requires 0 <= startView && startView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures \result != null && \result.operations() != null
    //@       && \result.reduction() != null;
    //@ ensures \result.operations().length <= 3;
    //@ ensures \result.operations().length > 0 ==>
    //@   \result.reduction().remaining().length == 0
    //@   && \result.reduction().consumed() == \result.operations().length;
    //@ ensures \result.operations().length > 0 ==>
    //@   0 <= \result.reduction().eras()
    //@   && \result.reduction().eras() <= \result.operations().length
    //@   && 0 <= \result.reduction().slots()
    //@   && \result.reduction().slots() <= \result.operations().length
    //@   && 0 <= \result.reduction().views()
    //@   && \result.reduction().views() <= MAX_VIEW - startView;
    //@ ensures \result.operations().length > 0 ==>
    //@   (\result.reduction().config().nodes() != null
    //@   && \result.reduction().config().weights() != null
    //@   && \result.reduction().config().nodes().length
    //@       == \result.reduction().config().weights().length
    //@   && (\forall int j; 0 <= j && j < \result.reduction().config().weights().length;
    //@       0 <= \result.reduction().config().weights()[j]
    //@       && \result.reduction().config().weights()[j] <= 2));
    //@ ensures \result.start() == c0 && \result.startView() == startView
    //@       && \result.goal() == goal;
    //@ ensures \result.operations().length > 0 ==> \result.goalSatisfied();
    static Result planRemove(UvrSolver.Config c0, long startView, Goal goal) {
        long node = ((Goal.Remove) goal).node();
        Result zero = validate(c0, startView, goal, new UvrSolver.Op[]{
            new UvrSolver.Op.Leave(node)
        });
        if (zero.operations().length > 0) {
            return zero;
        }
        Result one = validate(c0, startView, goal, new UvrSolver.Op[]{
            new UvrSolver.Op.Decrement(node),
            new UvrSolver.Op.Leave(node)
        });
        if (one.operations().length > 0) {
            return one;
        }
        return validate(c0, startView, goal, new UvrSolver.Op[]{
            new UvrSolver.Op.Decrement(node),
            new UvrSolver.Op.Decrement(node),
            new UvrSolver.Op.Leave(node)
        });
    }

    /// Exhaust the three replacement prefixes for one replacement goal.
    //@ requires c0 != null && c0.nodes() != null && c0.weights() != null;
    //@ requires goal != null && goal instanceof Goal.Replace;
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < c0.nodes().length;
    //@           (\forall int k; j < k && k < c0.nodes().length;
    //@            c0.nodes()[j] != c0.nodes()[k]));
    //@ requires c0.nodes().length < Integer.MAX_VALUE - 7;
    //@ requires 0 <= startView && startView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures \result != null && \result.operations() != null
    //@       && \result.reduction() != null;
    //@ ensures \result.operations().length <= 7;
    //@ ensures \result.operations().length > 0 ==>
    //@   \result.reduction().remaining().length == 0
    //@   && \result.reduction().consumed() == \result.operations().length;
    //@ ensures \result.operations().length > 0 ==>
    //@   0 <= \result.reduction().eras()
    //@   && \result.reduction().eras() <= \result.operations().length
    //@   && 0 <= \result.reduction().slots()
    //@   && \result.reduction().slots() <= \result.operations().length
    //@   && 0 <= \result.reduction().views()
    //@   && \result.reduction().views() <= MAX_VIEW - startView;
    //@ ensures \result.operations().length > 0 ==>
    //@   (\result.reduction().config().nodes() != null
    //@   && \result.reduction().config().weights() != null
    //@   && \result.reduction().config().nodes().length
    //@       == \result.reduction().config().weights().length
    //@   && (\forall int j; 0 <= j && j < \result.reduction().config().weights().length;
    //@       0 <= \result.reduction().config().weights()[j]
    //@       && \result.reduction().config().weights()[j] <= 2));
    //@ ensures \result.start() == c0 && \result.startView() == startView
    //@       && \result.goal() == goal;
    //@ ensures \result.operations().length > 0 ==> \result.goalSatisfied();
    static Result planReplacement(UvrSolver.Config c0, long startView, Goal goal) {
        Goal.Replace replace = (Goal.Replace) goal;
        long outgoing = replace.outgoing();
        long incoming = replace.incoming();
        Result zero = searchNomination(c0, startView, goal, new UvrSolver.Op[]{
            new UvrSolver.Op.Join(incoming),
            new UvrSolver.Op.Leave(outgoing)
        });
        if (zero.operations().length > 0) {
            return zero;
        }
        Result one = searchNomination(c0, startView, goal, new UvrSolver.Op[]{
            new UvrSolver.Op.Join(incoming),
            new UvrSolver.Op.Increment(incoming),
            new UvrSolver.Op.Decrement(outgoing),
            new UvrSolver.Op.Leave(outgoing)
        });
        if (one.operations().length > 0) {
            return one;
        }
        return searchNomination(c0, startView, goal, new UvrSolver.Op[]{
            new UvrSolver.Op.Join(incoming),
            new UvrSolver.Op.Increment(incoming),
            new UvrSolver.Op.Increment(incoming),
            new UvrSolver.Op.Decrement(outgoing),
            new UvrSolver.Op.Decrement(outgoing),
            new UvrSolver.Op.Leave(outgoing)
        });
    }

    /// Construct and validate a plan. Add has one canonical candidate. Remove
    /// exhausts zero/one/two decrements before Leave. Replace exhausts the
    /// corresponding add-then-remove prefixes, each with its leader rider last.
    //@ requires c0 != null && c0.nodes() != null && c0.weights() != null;
    //@ requires goal != null;
    //@ requires goal instanceof Goal.Add || goal instanceof Goal.Remove
    //@        || goal instanceof Goal.MoveLeader || goal instanceof Goal.Replace;
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires (\forall int j; 0 <= j && j < c0.nodes().length;
    //@           (\forall int k; j < k && k < c0.nodes().length;
    //@            c0.nodes()[j] != c0.nodes()[k]));
    //@ requires c0.nodes().length < Integer.MAX_VALUE - 7;
    //@ requires 0 <= startView && startView <= MAX_VIEW;
    //@ assignable \nothing;
    //@ ensures \result != null && \result.operations() != null
    //@       && \result.reduction() != null;
    //@ ensures \result.operations().length <= 7;
    //@ ensures \result.operations().length > 0 ==>
    //@   \result.reduction().remaining().length == 0
    //@   && \result.reduction().consumed() == \result.operations().length;
    //@ ensures \result.operations().length > 0 ==>
    //@   0 <= \result.reduction().eras()
    //@   && \result.reduction().eras() <= \result.operations().length
    //@   && 0 <= \result.reduction().slots()
    //@   && \result.reduction().slots() <= \result.operations().length
    //@   && 0 <= \result.reduction().views()
    //@   && \result.reduction().views() <= MAX_VIEW - startView;
    //@ ensures \result.operations().length > 0 ==>
    //@   (\result.reduction().config().nodes() != null
    //@   && \result.reduction().config().weights() != null
    //@   && \result.reduction().config().nodes().length
    //@       == \result.reduction().config().weights().length
    //@   && (\forall int j; 0 <= j && j < \result.reduction().config().weights().length;
    //@       0 <= \result.reduction().config().weights()[j]
    //@       && \result.reduction().config().weights()[j] <= 2));
    //@ ensures \result.start() == c0 && \result.startView() == startView
    //@       && \result.goal() == goal;
    //@ ensures \result.operations().length > 0 ==> \result.goalSatisfied();
    public static Result plan(UvrSolver.Config c0, long startView, Goal goal) {
        if (goal instanceof Goal.Add) {
            long node = ((Goal.Add) goal).node();
            return validate(c0, startView, goal, new UvrSolver.Op[]{
                new UvrSolver.Op.Join(node),
                new UvrSolver.Op.Increment(node)
            });
        }
        if (goal instanceof Goal.Remove) {
            return planRemove(c0, startView, goal);
        }
        if (goal instanceof Goal.MoveLeader) {
            return searchNomination(c0, startView, goal, new UvrSolver.Op[0]);
        }
        if (goal instanceof Goal.Replace) {
            return planReplacement(c0, startView, goal);
        }
        throw new IllegalArgumentException("unknown sealed goal");
    }
}
