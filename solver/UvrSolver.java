// request running with -ea enable assertions for all testing everywhere to match rust panic
/// UvrSolver: the UVR solver's reducer atom, scalar-array model.
///
/// Abstract versus concrete. Abstractly UVR solves to create a plan and
/// folds that plan over the abstract configuration structures; that is a
/// capability statement in any language. This file is one concrete
/// implementation of the fold: the reducer, an explicit iterative fold-left
/// over the operation array that validates and applies each operation and
/// computes the resulting configuration with independent era, slot and view
/// counters. The idealised fold-left is written imperatively because the
/// prover carries explicit loops with invariants and measures, not an
/// abstract fold combinator; that is a proof-shape choice, not a change to
/// the mathematics. The reducer answers what a plan computes and whether
/// every operation is legal. It does not search for plans: that is
/// UvrPlanner, and a host applies a returned plan with this same reducer.
///
/// A one-file sandbox. The membership is parallel primitive arrays:
/// nodes[i] votes with weights[i]. The Op, Config and Result records are
/// data carriers at the boundary; inside the proved core there are no
/// record-accessor chains and no allocation inside any loop, so every
/// quantified law is arithmetic over array slots, the shape the prover
/// discharges. This replaces the record-based model, whose scaling laws
/// needed assumptions.
///
/// A note on the model. Rich objects were the first try: records with
/// accessors, and the prover could not cope with the field chains through
/// allocation. So the core is primitive arrays, which implies a mapping back
/// to rich objects at the boundary. The point of the exercise is code that
/// is proven to maintain its constraints and never produces an invalid
/// result. That includes the unglamorous constraints: a loop can run off the
/// end of an array, and the prover is there to spot exactly that bug before
/// Java ever throws IndexOutOfBounds. BoundsBug.java is the deliberate
/// counterexample that shows it doing so.
///
/// The legality rules:
///   Void:      always legal, changes nothing.
///   Join:      the node is not yet a member, joins at weight zero.
///   Increment: the node is a member with weight below the cap 2.
///   Decrement: the node is a member with weight above 0.
///   Leave:     the node is a member at weight 0.
///   Double:    global exact scaling by two; legal when every weight <= 1.
///   Halve:     global exact scaling by a half; legal when every weight even.
///   Nominate:  no membership change and no era advance. A rider immediately
///              after an establishing operation stays co-located at that
///              operation's slot; a standalone Nominate occupies the next slot
///              of its own. Both move the view by a strictly positive offset
///              that must not wrap the u32 view domain.
///
/// The counters are independent: every non-Nominate operation consumed
/// advances era and slot by one; a Nominate rider advances neither era nor
/// slot, while a standalone Nominate advances only its slot. Every Nominate
/// advances the view by its offset. `consumed` counts every operation, riders
/// included.
///
/// At the first illegal operation the fold stops making changes and passes
/// the remaining tail through untouched, so the result names the first bad
/// operation and the membership is the last good state. The reducer appears
/// in three loop shapes: indexed while, for-each with a stop flag, and
/// head/tail recursion.

public final class UvrSolver {

    private UvrSolver() {}

    /// The operation alphabet the reducer consumes. Data carriers only.
    public sealed interface Op permits Op.Void, Op.Join, Op.Increment, Op.Decrement, Op.Leave, Op.Double, Op.Halve, Op.Nominate {
        record Void() implements Op {}
        record Join(long node) implements Op {}
        record Increment(long node) implements Op {}
        record Decrement(long node) implements Op {}
        record Leave(long node) implements Op {}
        record Double() implements Op {}
        record Halve() implements Op {}
        record Nominate(long from, long offset) implements Op {}
    }

    /// A configuration: parallel arrays, nodes[i] votes with weights[i].
    public record Config(long[] nodes, long[] weights) {
        //@ assignable \nothing;
        //@ ensures nodes() == nodes && weights() == weights;
        public Config {}
    }

    /// What a fold hands back: the configuration it reached, the operations
    /// left unconsumed (empty means the whole plan applied), how many it
    /// consumed, and the independent era, slot and view counters it advanced.
    /// `remaining` is always the suffix of the input at `consumed`, so its head
    /// is the first bad operation.
    public record Result(Config config, Op[] remaining,
                         int consumed, long eras, long slots, long views) {
        //@ assignable \nothing;
        //@ ensures config() == config && remaining() == remaining;
        //@ ensures consumed() == consumed && eras() == eras;
        //@ ensures slots() == slots && views() == views;
        public Result {}
    }

    /// The first index of a node, or -1 when absent.
    //@ requires nodes != null;
    //@ assignable \nothing;
    //@ ensures \result == -1 || (0 <= \result && \result < nodes.length);
    //@ ensures \result >= 0 ==> nodes[\result] == node;
    //@ pure
    static int indexOf(long[] nodes, long node) {
        int i = 0;
        //@ maintaining 0 <= i && i <= nodes.length;
        //@ decreasing nodes.length - i;
        while (i < nodes.length) {
            if (nodes[i] == node) {
                return i;
            }
            i++;
        }
        return -1;
    }

    /// The weight a node votes with, or -1 when it is not a member.
    //@ requires nodes != null && weights != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == -1 || (0 <= \result && \result <= 2);
    //@ ensures (\result == -1) <==> indexOf(nodes, node) < 0;
    //@ ensures \result >= 0 ==> \result == weights[indexOf(nodes, node)];
    //@ pure
    static long weightOf(long[] nodes, long[] weights, long node) {
        int at = indexOf(nodes, node);
        return at < 0 ? -1 : weights[at];
    }

    /// Whether every weight is at most one, so doubling stays in the domain.
    //@ requires weights != null;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < weights.length;
    //@                       weights[j] <= 1);
    //@ pure
    static boolean allAtMostOne(long[] weights) {
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < i; weights[j] <= 1);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            if (weights[i] > 1) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Whether every weight is even, so halving is exact.
    //@ requires weights != null;
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int j; 0 <= j && j < weights.length;
    //@                       weights[j] % 2 == 0);
    //@ pure
    static boolean allEven(long[] weights) {
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < i; weights[j] % 2 == 0);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            if (weights[i] % 2 != 0) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// Whether one operation is legal against this configuration. The
    /// contract is stated per operation so a caller can use it in a proof.
    //@ requires nodes != null && weights != null && op != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures (op instanceof Op.Join) ==>
    //@   (\result <==> weightOf(nodes, weights, ((Op.Join) op).node()) < 0);
    //@ ensures (op instanceof Op.Increment) ==>
    //@   (\result <==> (0 <= weightOf(nodes, weights, ((Op.Increment) op).node())
    //@                && weightOf(nodes, weights, ((Op.Increment) op).node()) < 2));
    //@ ensures (op instanceof Op.Decrement) ==>
    //@   (\result <==> weightOf(nodes, weights, ((Op.Decrement) op).node()) > 0);
    //@ ensures (op instanceof Op.Leave) ==>
    //@   (\result <==> weightOf(nodes, weights, ((Op.Leave) op).node()) == 0);
    //@ ensures (op instanceof Op.Double) ==>
    //@   (\result <==> (\forall int j; 0 <= j && j < weights.length; weights[j] <= 1));
    //@ ensures (op instanceof Op.Halve) ==>
    //@   (\result <==> (\forall int j; 0 <= j && j < weights.length; weights[j] % 2 == 0));
    //@ ensures (op instanceof Op.Nominate) ==>
    //@   (\result <==> (((Op.Nominate) op).from() >= 0
    //@                && ((Op.Nominate) op).offset() > 0
    //@                && ((Op.Nominate) op).from() <= 0xFFFFFFFFL
    //@                && ((Op.Nominate) op).offset() <= 0xFFFFFFFFL - ((Op.Nominate) op).from()));
    //@ pure
    static boolean legal(long[] nodes, long[] weights, Op op) {
        return switch (op) {
            case Op.Void ignored -> true;
            case Op.Join(long n) -> weightOf(nodes, weights, n) < 0;
            case Op.Increment(long n) -> {
                long w = weightOf(nodes, weights, n);
                yield w >= 0 && w < 2;
            }
            case Op.Decrement(long n) -> weightOf(nodes, weights, n) > 0;
            case Op.Leave(long n) -> weightOf(nodes, weights, n) == 0;
            case Op.Double ignored -> allAtMostOne(weights);
            case Op.Halve ignored -> allEven(weights);
            case Op.Nominate(long from, long offset) -> from >= 0 && offset > 0
                && from <= 0xFFFFFFFFL && offset <= 0xFFFFFFFFL - from;
        };
    }

    /// The view movement of one operation: a Nominate rider's offset, zero
    /// for everything else.
    //@ requires op != null;
    //@ assignable \nothing;
    //@ ensures (op instanceof Op.Nominate) ==>
    //@   (\result == ((Op.Nominate) op).offset());
    //@ ensures (!(op instanceof Op.Nominate)) ==> \result == 0;
    //@ pure
    static long viewAdvance(Op op) {
        return op instanceof Op.Nominate n ? n.offset() : 0;
    }

    /// Whether an operation establishes an era. A Nominate of either placement
    /// leaves the era unchanged.
    //@ requires op != null;
    //@ assignable \nothing;
    //@ ensures \result <==> !(op instanceof Op.Nominate);
    //@ pure
    static boolean advancesEra(Op op) {
        return !(op instanceof Op.Nominate);
    }

    /// Whether an operation occupies a new slot. `carrier` records that the
    /// immediately preceding consumed operation established a slot, so a
    /// Nominate at this point is its co-located rider. Without a carrier the
    /// Nominate is standalone and advances the slot; every other operation
    /// advances it regardless of `carrier`.
    //@ requires op != null;
    //@ assignable \nothing;
    //@ ensures \result <==> (!(op instanceof Op.Nominate) || !carrier);
    //@ pure
    static boolean advancesSlot(Op op, boolean carrier) {
        return !(op instanceof Op.Nominate) || !carrier;
    }

    /// The first positive-weight member's index, or -1 when nobody votes.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == -1 || (0 <= \result && \result < weights.length
    //@                        && weights[\result] > 0);
    //@ ensures \result == -1 ==>
    //@   (\forall int j; 0 <= j && j < weights.length; weights[j] <= 0);
    //@ pure
    static int firstPositive(long[] weights) {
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

    /// The serving primary at a view: positive-weight voters in configuration
    /// order, indexed by view modulo their count. No voters means no primary.
    /// This sequence is zero-indexed. TLA+ expresses the same selection with
    /// `(view % Len(order)) + 1` because TLA+ sequences are one-indexed.
    //@ requires nodes != null && weights != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ requires view >= 0;
    //@ assignable \nothing;
    //@ ensures \result == -1 || (\exists int j; 0 <= j && j < nodes.length;
    //@                        weights[j] > 0 && nodes[j] == \result);
    //@ ensures (\forall int j; 0 <= j && j < weights.length; weights[j] <= 0) ==>
    //@   \result == -1;
    //@ pure
    static long primaryNode(long[] nodes, long[] weights, long view) {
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
                    return nodes[i];
                }
                seen++;
            }
            i++;
        }
        return -1;
    }

    /// Append one element to a primitive array, returning the fresh copy.
    //@ requires xs != null;
    //@ requires xs.length < Integer.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures \result.length == xs.length + 1;
    //@ ensures (\forall int j; 0 <= j && j < xs.length; \result[j] == xs[j]);
    //@ ensures \result[xs.length] == x;
    static long[] appendLong(long[] xs, long x) {
        long[] out = new long[xs.length + 1];
        int i = 0;
        //@ maintaining 0 <= i && i <= xs.length;
        //@ maintaining (\forall int j; 0 <= j && j < i; out[j] == xs[j]);
        //@ decreasing xs.length - i;
        while (i < xs.length) {
            out[i] = xs[i];
            i++;
        }
        out[xs.length] = x;
        return out;
    }

    /// A copy of the weights with one index set to a new value.
    //@ requires weights != null;
    //@ requires 0 <= at && at < weights.length;
    //@ requires 0 <= w && w <= 2;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result.length == weights.length;
    //@ ensures \result[at] == w;
    //@ ensures (\forall int j; 0 <= j && j < weights.length && j != at;
    //@          \result[j] == weights[j]);
    //@ ensures (\forall int j; 0 <= j && j < \result.length;
    //@          0 <= \result[j] && \result[j] <= 2);
    static long[] withWeightAt(long[] weights, int at, long w) {
        long[] out = new long[weights.length];
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < i; out[j] == weights[j]);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            out[i] = weights[i];
            i++;
        }
        out[at] = w;
        return out;
    }

    /// A copy of a primitive array with the element at `at` removed: prefix
    /// then tail, so every array index is a provable bound.
    //@ requires xs != null;
    //@ requires 0 <= at && at < xs.length;
    //@ assignable \nothing;
    //@ ensures \result.length == xs.length - 1;
    //@ ensures (\forall int j; 0 <= j && j < at; \result[j] == xs[j]);
    //@ ensures (\forall int j; at <= j && j < \result.length; \result[j] == xs[j + 1]);
    static long[] removeAt(long[] xs, int at) {
        long[] out = new long[xs.length - 1];
        int i = 0;
        //@ maintaining 0 <= i && i <= at;
        //@ maintaining (\forall int j; 0 <= j && j < i; out[j] == xs[j]);
        //@ decreasing at - i;
        while (i < at) {
            out[i] = xs[i];
            i++;
        }
        i = at + 1;
        //@ maintaining at < i && i <= xs.length;
        //@ maintaining (\forall int j; 0 <= j && j < at; out[j] == xs[j]);
        //@ maintaining (\forall int j; at < j && j < i; out[j - 1] == xs[j]);
        //@ decreasing xs.length - i;
        while (i < xs.length) {
            out[i - 1] = xs[i];
            i++;
        }
        return out;
    }

    /// Join a node at weight zero: both arrays grow by one.
    //@ requires nodes != null && weights != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ requires nodes.length < Integer.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures \result.nodes().length == nodes.length + 1;
    //@ ensures \result.weights().length == weights.length + 1;
    //@ ensures \result.nodes().length == \result.weights().length;
    //@ ensures (\forall int j; 0 <= j && j < \result.weights().length;
    //@          0 <= \result.weights()[j] && \result.weights()[j] <= 2);
    static Config join(long[] nodes, long[] weights, long node) {
        return new Config(appendLong(nodes, node), appendLong(weights, 0));
    }

    /// Leave by node: both arrays shrink by one when the node is present.
    //@ requires nodes != null && weights != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result.nodes().length == \result.weights().length;
    //@ ensures \result.nodes().length == nodes.length
    //@       || \result.nodes().length == nodes.length - 1;
    //@ ensures (\forall int j; 0 <= j && j < \result.weights().length;
    //@          0 <= \result.weights()[j] && \result.weights()[j] <= 2);
    static Config leave(long[] nodes, long[] weights, long node) {
        int at = indexOf(nodes, node);
        if (at < 0) {
            return new Config(nodes, weights);
        }
        return new Config(removeAt(nodes, at), removeAt(weights, at));
    }

    /// Double every weight: exact positive scaling, the global operation.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 1);
    //@ assignable \nothing;
    //@ ensures \result.length == weights.length;
    //@ ensures (\forall int j; 0 <= j && j < weights.length;
    //@          \result[j] == 2 * weights[j]);
    //@ ensures (\forall int j; 0 <= j && j < \result.length;
    //@          0 <= \result[j] && \result[j] <= 2);
    static long[] doubleAll(long[] weights) {
        long[] out = new long[weights.length];
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < weights.length;
        //@              0 <= weights[j] && weights[j] <= 1);
        //@ maintaining (\forall int j; 0 <= j && j < i; out[j] == 2 * weights[j]);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            out[i] = 2 * weights[i];
            i++;
        }
        return out;
    }

    /// Halve every weight: exact only when every weight is even, so an odd
    /// weight is refused by legality, never rounded down towards zero.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2 && weights[j] % 2 == 0);
    //@ assignable \nothing;
    //@ ensures \result.length == weights.length;
    //@ ensures (\forall int j; 0 <= j && j < weights.length;
    //@          \result[j] == weights[j] / 2);
    //@ ensures (\forall int j; 0 <= j && j < \result.length;
    //@          0 <= \result[j] && \result[j] <= 2);
    static long[] halveAll(long[] weights) {
        long[] out = new long[weights.length];
        int i = 0;
        //@ maintaining 0 <= i && i <= weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < weights.length;
        //@              0 <= weights[j] && weights[j] <= 2 && weights[j] % 2 == 0);
        //@ maintaining (\forall int j; 0 <= j && j < i; out[j] == weights[j] / 2);
        //@ decreasing weights.length - i;
        while (i < weights.length) {
            out[i] = weights[i] / 2;
            i++;
        }
        return out;
    }

    /// Apply one operation, legal by the caller's guard, returning the new
    /// configuration. The arithmetic is in range because the legality
    /// contract bounds the weight before the increment and after the
    /// decrement, and the configuration grows by at most one member.
    //@ requires nodes != null && weights != null && op != null;
    //@ requires nodes.length == weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
    //@ requires legal(nodes, weights, op);
    //@ requires nodes.length < Integer.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures \result.nodes().length == \result.weights().length;
    //@ ensures \result.nodes().length <= nodes.length + 1;
    //@ ensures (\forall int j; 0 <= j && j < \result.weights().length;
    //@          0 <= \result.weights()[j] && \result.weights()[j] <= 2);
    static Config applyOne(long[] nodes, long[] weights, Op op) {
        return switch (op) {
            case Op.Void ignored -> new Config(nodes, weights);
            case Op.Join(long n) -> join(nodes, weights, n);
            case Op.Increment(long n) ->
                new Config(nodes, withWeightAt(weights, indexOf(nodes, n),
                    weightOf(nodes, weights, n) + 1));
            case Op.Decrement(long n) ->
                new Config(nodes, withWeightAt(weights, indexOf(nodes, n),
                    weightOf(nodes, weights, n) - 1));
            case Op.Leave(long n) -> leave(nodes, weights, n);
            case Op.Double ignored -> new Config(nodes, doubleAll(weights));
            case Op.Halve ignored -> new Config(nodes, halveAll(weights));
            case Op.Nominate ignored -> new Config(nodes, weights);
        };
    }

    /// The suffix of the operations at `from`: what is left when `from` have
    /// been consumed. Hand-rolled so its length is a proved fact.
    //@ requires ops != null;
    //@ requires (\forall int j; 0 <= j && j < ops.length; ops[j] != null);
    //@ requires 0 <= from && from <= ops.length;
    //@ assignable \nothing;
    //@ ensures \result.length == ops.length - from;
    //@ ensures (\forall int j; 0 <= j && j < \result.length; \result[j] != null);
    static Op[] suffix(Op[] ops, int from) {
        Op[] out = new Op[ops.length - from];
        int i = from;
        //@ maintaining from <= i && i <= ops.length;
        //@ maintaining (\forall int j; 0 <= j && j < i - from; out[j] != null);
        //@ decreasing ops.length - i;
        while (i < ops.length) {
            out[i - from] = ops[i];
            i++;
        }
        return out;
    }

    /// The quorum arithmetic, from the paper's eq:majority and the margin
    /// form. A quorum holds strictly more than half the voting mass:
    /// twice its weight exceeds the total. Recursive specification functions
    /// define the sums; the executable loops are proved against them. There
    /// is no aggregate notation and no assumption. The intersection theorems
    /// themselves are the Lean side.

    /// The mathematical sum of the first n weights, recursively defined.
    //@ requires weights != null;
    //@ requires 0 <= n && n <= weights.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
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
    static long maskedSumTo(long[] weights, boolean[] selected, int n) {
        if (n == 0) {
            return 0;
        }
        if (selected[n - 1]) {
            return weights[n - 1] + maskedSumTo(weights, selected, n - 1);
        }
        return maskedSumTo(weights, selected, n - 1);
    }

    /// The total voting mass of a configuration.
    //@ requires weights != null;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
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

    /// The voting mass of a selection of members, for example a quorum or a
    /// response set.
    //@ requires weights != null && selected != null;
    //@ requires weights.length == selected.length;
    //@ requires (\forall int j; 0 <= j && j < weights.length;
    //@           0 <= weights[j] && weights[j] <= 2);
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

    /// The quorum predicate itself: strictly more than half the voting mass.
    //@ requires 0 <= quorumWeight && quorumWeight <= Long.MAX_VALUE / 2;
    //@ requires 0 <= totalWeight && totalWeight <= Long.MAX_VALUE / 2;
    //@ assignable \nothing;
    //@ ensures \result <==> 2 * quorumWeight > totalWeight;
    //@ pure
    static boolean strictMajority(long quorumWeight, long totalWeight) {
        return 2 * quorumWeight > totalWeight;
    }

    /// The mathematical absolute change among the first n members.
    //@ requires before != null && after != null;
    //@ requires before.length == after.length;
    //@ requires 0 <= n && n <= before.length;
    //@ requires (\forall int j; 0 <= j && j < before.length;
    //@           0 <= before[j] && before[j] <= 2 && 0 <= after[j] && after[j] <= 2);
    //@ assignable \nothing;
    //@ ensures n == 0 ==> \result == 0;
    //@ ensures n > 0 ==> \result ==
    //@   (before[n - 1] >= after[n - 1] ? before[n - 1] - after[n - 1]
    //@                                  : after[n - 1] - before[n - 1])
    //@   + absoluteChangeTo(before, after, n - 1);
    //@ ensures 0 <= \result && \result <= 2 * n;
    //@ pure
    static long absoluteChangeTo(long[] before, long[] after, int n) {
        if (n == 0) {
            return 0;
        }
        long delta = before[n - 1] >= after[n - 1]
            ? before[n - 1] - after[n - 1] : after[n - 1] - before[n - 1];
        return delta + absoluteChangeTo(before, after, n - 1);
    }

    /// The total per-node absolute weight change between two configurations.
    /// The one-unit rule: when this is at most one, strict majorities of the
    /// successive configurations intersect.
    //@ requires before != null && after != null;
    //@ requires before.length == after.length;
    //@ requires (\forall int j; 0 <= j && j < before.length;
    //@           0 <= before[j] && before[j] <= 2 && 0 <= after[j] && after[j] <= 2);
    //@ assignable \nothing;
    //@ ensures \result == absoluteChangeTo(before, after, before.length);
    //@ ensures 0 <= \result && \result <= 2 * before.length;
    //@ pure
    static long absoluteChange(long[] before, long[] after) {
        long sum = 0;
        int i = 0;
        //@ maintaining 0 <= i && i <= before.length;
        //@ maintaining sum == absoluteChangeTo(before, after, i);
        //@ decreasing before.length - i;
        while (i < before.length) {
            sum += before[i] >= after[i] ? before[i] - after[i] : after[i] - before[i];
            i++;
        }
        return sum;
    }

    /// The before-and-after margin: one response set that is a strict
    /// majority against both weightings. Such a set is the physical witness
    /// that the two eras' quorums overlap.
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

    /// Gallery one: the indexed while. The loop invariant and the variant are
    /// written for the prover: `i` is the count consumed, the configuration
    /// is always the last good state, and the remaining work decreases.
    //@ requires c0 != null && ops != null;
    //@ requires (\forall int j; 0 <= j && j < ops.length; ops[j] != null);
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires c0.nodes().length + ops.length < Integer.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures 0 <= \result.consumed() && \result.consumed() <= ops.length;
    //@ ensures \result.remaining().length == ops.length - \result.consumed();
    static Result reduceIndexed(Config c0, Op[] ops) {
        long[] nodes = c0.nodes();
        long[] weights = c0.weights();
        int i = 0;
        long eras = 0;
        long slots = 0;
        long views = 0;
        boolean carrier = false;
        //@ maintaining 0 <= i && i <= ops.length;
        //@ maintaining 0 <= eras && eras <= i;
        //@ maintaining 0 <= slots && slots <= i;
        //@ maintaining 0 <= views && views <= 0xFFFFFFFFL * i;
        //@ maintaining nodes.length == weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < weights.length;
        //@              0 <= weights[j] && weights[j] <= 2);
        //@ maintaining nodes.length + (ops.length - i) < Integer.MAX_VALUE;
        //@ decreasing ops.length - i;
        while (i < ops.length && legal(nodes, weights, ops[i])) {
            Config next = applyOne(nodes, weights, ops[i]);
            nodes = next.nodes();
            weights = next.weights();
            eras += advancesEra(ops[i]) ? 1 : 0;
            slots += advancesSlot(ops[i], carrier) ? 1 : 0;
            views += viewAdvance(ops[i]);
            carrier = advancesEra(ops[i]);
            i++;
        }
        return new Result(new Config(nodes, weights), suffix(ops, i), i, eras, slots, views);
    }

    /// Gallery two: for-each with a stop flag. Same contract, same fold; the
    /// flag is early termination without an index, and `\index` is what the
    /// prover counts iterations with.
    //@ requires c0 != null && ops != null;
    //@ requires (\forall int j; 0 <= j && j < ops.length; ops[j] != null);
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires c0.nodes().length + ops.length < Integer.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures 0 <= \result.consumed() && \result.consumed() <= ops.length;
    //@ ensures \result.remaining().length == ops.length - \result.consumed();
    static Result reduceForEach(Config c0, Op[] ops) {
        long[] nodes = c0.nodes();
        long[] weights = c0.weights();
        int consumed = 0;
        long eras = 0;
        long slots = 0;
        long views = 0;
        boolean stopped = false;
        boolean carrier = false;
        //@ maintaining 0 <= consumed && consumed <= \index;
        //@ maintaining \index <= ops.length;
        //@ maintaining 0 <= eras && eras <= consumed;
        //@ maintaining 0 <= slots && slots <= consumed;
        //@ maintaining 0 <= views && views <= 0xFFFFFFFFL * consumed;
        //@ maintaining nodes.length == weights.length;
        //@ maintaining (\forall int j; 0 <= j && j < weights.length;
        //@              0 <= weights[j] && weights[j] <= 2);
        //@ maintaining nodes.length + (ops.length - consumed) < Integer.MAX_VALUE;
        for (Op op : ops) {
            if (stopped || !legal(nodes, weights, op)) {
                stopped = true;
                continue;
            }
            Config next = applyOne(nodes, weights, op);
            nodes = next.nodes();
            weights = next.weights();
            eras += advancesEra(op) ? 1 : 0;
            slots += advancesSlot(op, carrier) ? 1 : 0;
            views += viewAdvance(op);
            carrier = advancesEra(op);
            consumed++;
        }
        return new Result(new Config(nodes, weights), suffix(ops, consumed), consumed, eras, slots, views);
    }

    /// Gallery three: head/tail recursion, the literal foldLeft shape. The
    /// tail shrinks by one at every call, which is the termination measure.
    /// OpenJML 21.0.30 takes `decreasing` on loops only, so the recursion's
    /// measure stays a prose argument here.
    //@ requires c != null && tail != null;
    //@ requires (\forall int j; 0 <= j && j < tail.length; tail[j] != null);
    //@ requires c.nodes().length == c.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c.weights().length;
    //@           0 <= c.weights()[j] && c.weights()[j] <= 2);
    //@ requires 0 <= consumed && consumed + tail.length < Integer.MAX_VALUE;
    //@ requires c.nodes().length + tail.length < Integer.MAX_VALUE;
    //@ requires 0 <= eras && eras <= consumed;
    //@ requires 0 <= slots && slots <= consumed;
    //@ requires 0 <= views && views <= 0xFFFFFFFFL * consumed;
    //@ assignable \nothing;
    //@ ensures \result.consumed() >= consumed;
    //@ ensures \result.remaining().length == tail.length + consumed - \result.consumed();
    static Result foldLeft(Config c, Op[] tail, int consumed, long eras, long slots, long views,
                           boolean carrier) {
        if (tail.length == 0 || !legal(c.nodes(), c.weights(), tail[0])) {
            return new Result(c, tail, consumed, eras, slots, views);
        }
        long eraStep = advancesEra(tail[0]) ? 1 : 0;
        long slotStep = advancesSlot(tail[0], carrier) ? 1 : 0;
        return foldLeft(applyOne(c.nodes(), c.weights(), tail[0]), suffix(tail, 1),
            consumed + 1, eras + eraStep, slots + slotStep, views + viewAdvance(tail[0]),
            advancesEra(tail[0]));
    }

    /// Gallery three's entry point: the recursive fold from zero consumed.
    //@ requires c0 != null && ops != null;
    //@ requires (\forall int j; 0 <= j && j < ops.length; ops[j] != null);
    //@ requires c0.nodes().length == c0.weights().length;
    //@ requires (\forall int j; 0 <= j && j < c0.weights().length;
    //@           0 <= c0.weights()[j] && c0.weights()[j] <= 2);
    //@ requires c0.nodes().length + ops.length < Integer.MAX_VALUE;
    //@ assignable \nothing;
    //@ ensures 0 <= \result.consumed() && \result.consumed() <= ops.length;
    //@ ensures \result.remaining().length == ops.length - \result.consumed();
    static Result reduceRecursive(Config c0, Op[] ops) {
        return foldLeft(c0, ops, 0, 0, 0, 0, false);
    }
}
