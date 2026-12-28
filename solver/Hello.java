// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Hello, OpenJML: the JML working set in the family style.
///
/// A log entry record, a sealed message sum with exhaustive matching, a
/// pure monotonicity checker over a replicated log, and one mutable tally.
/// Java 21 source level throughout: unused pattern bindings are named
/// `ignored`, never `_`.
///
/// Discipline from the tool brief: the pure core carries the contracts and
/// discharges them; `main` is the I/O shell and stays unannotated.
///
/// Style: every JML clause is a consecutive `//@` line, never a
/// `/*@ ... @*/` block, so the contracts read like the `///` Markdown
/// documentation comments above them.

public final class Hello {

    private Hello() {}

    /// A log entry: its index and the term that created it.
    public record Entry(int index, long term) {}

    /// The message sum the solver dispatches on.
    public sealed interface Msg permits Msg.Append, Msg.Catchup, Msg.Vote {

        /// Append `entry` at its own index.
        record Append(Entry entry) implements Msg {}

        /// Catch a follower up at `index`.
        record Catchup(int index) implements Msg {}

        /// A vote cast in `term`.
        record Vote(long term) implements Msg {}
    }

    /// The term of a vote; zero for every non-vote message.
    //@ requires m != null;
    //@ assignable \nothing;
    //@ ensures \result == (m instanceof Msg.Vote ? ((Msg.Vote) m).term() : 0);
    //@ pure
    public static long voteTerm(Msg m) {
        return switch (m) {
            case Msg.Append(Entry ignored) -> 0L;
            case Msg.Catchup(int ignored) -> 0L;
            case Msg.Vote(long term) -> term;
        };
    }

    /// Whether the log is monotone non-decreasing in term: the invariant a
    /// replicated log preserves across every transition.
    //@ requires xs != null;
    //@ requires (\forall int j; 0 <= j && j < xs.length; xs[j] != null);
    //@ assignable \nothing;
    //@ ensures \result <==> (\forall int i; 0 <= i && i < xs.length - 1;
    //@                       xs[i].term() <= xs[i + 1].term());
    //@ pure
    public static boolean monotone(Entry[] xs) {
        int i = 0;
        //@ maintaining 0 <= i && i <= xs.length;
        //@ maintaining (\forall int k; 0 <= k && k < i;
        //@                xs[k].term() <= xs[k + 1].term());
        //@ decreasing xs.length - i;
        while (i < xs.length - 1) {
            if (xs[i].term() > xs[i + 1].term()) {
                return false;
            }
            i++;
        }
        return true;
    }

    /// The tally: the hello world's single piece of mutable state.
    public static final class Tally {

        //@ public invariant count >= 0;

        //@ spec_public
        private int count;

        /// A zeroed tally.
        //@ ensures count == 0;
        public Tally() {
            count = 0;
        }

        /// Adds one.
        //@ requires count < Integer.MAX_VALUE;
        //@ assignable this.count;
        //@ ensures count == \old(count) + 1;
        public void increment() {
            count++;
        }

        /// The counting kernel: the number of entries whose term is at most
        /// `t`. The quantified characterisation of the count lives here, over
        /// a heap the loop never touches.
        //@ requires xs != null;
        //@ requires (\forall int j; 0 <= j && j < xs.length; xs[j] != null);
        //@ assignable \nothing;
        //@ ensures 0 <= \result && \result <= xs.length;
        //@ ensures \result == 0 ==>
        //@   (\forall int j; 0 <= j && j < xs.length; xs[j].term() > t);
        //@ ensures \result == xs.length ==>
        //@   (\forall int j; 0 <= j && j < xs.length; xs[j].term() <= t);
        //@ pure
        private static int countAtMost(Entry[] xs, long t) {
            int n = 0;
            int i = 0;
            //@ maintaining 0 <= i && i <= xs.length;
            //@ maintaining 0 <= n && n <= i;
            //@ maintaining (\forall int j; 0 <= j && j < i;
            //@                n != 0 || xs[j].term() > t);
            //@ maintaining (\forall int j; 0 <= j && j < i;
            //@                n < i || xs[j].term() <= t);
            //@ decreasing xs.length - i;
            while (i < xs.length) {
                if (xs[i].term() <= t) {
                    n++;
                }
                i++;
            }
            return n;
        }

        /// Counts the entries whose term is at most `t`, tallying each one.
        //@ requires xs != null;
        //@ requires (\forall int j; 0 <= j && j < xs.length; xs[j] != null);
        //@ requires count <= Integer.MAX_VALUE - xs.length;
        //@ assignable this.count;
        //@ ensures count == \old(count) + \result;
        //@ ensures 0 <= \result && \result <= xs.length;
        public int tallyAtMost(Entry[] xs, long t) {
            final int base = count;
            int n = countAtMost(xs, t);
            count = base + n;
            return n;
        }

        /// The current tally.
        //@ ensures \result == count;
        //@ pure
        public int count() {
            return count;
        }
    }

    /// The I/O shell. The brief's discipline is to annotate the pure core,
    /// not the I/O shell, so this method carries no contracts at all. The
    /// tally is laid down before the log: the log's quantified facts are
    /// established last and consumed while they are fresh.
    public static void main(String[] args) {
        Tally tally = new Tally();
        tally.increment();
        Entry[] log = {
            new Entry(0, 1),
            new Entry(1, 2),
            new Entry(2, 3),
        };
        boolean ordered = monotone(log);
        tally.tallyAtMost(log, 2);
        long term = voteTerm(new Msg.Vote(7));
        System.out.println("hello, OpenJML");
        System.out.println(ordered);
        System.out.println(tally.count());
        System.out.println(term);
    }
}
