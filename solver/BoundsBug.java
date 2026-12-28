// request running with -ea enable assertions for all testing everywhere to match rust panic
/// BoundsBug: the deliberate counterexample. This file is not part of the
/// solver; it exists to show that the prover spots a loop that runs off the
/// end of an array. `make bounds-bug` fails, and that failure is the result.
public final class BoundsBug {

    private BoundsBug() {}

    /// The same doubling operation as the solver, with the off-by-one the
    /// prover is meant to catch: `<=` where the solver has `<`.
    //@ requires weights != null;
    //@ assignable \nothing;
    static long[] doubleAllOffByOne(long[] weights) {
        long[] out = new long[weights.length];
        int i = 0;
        while (i <= weights.length) {
            out[i] = 2 * weights[i];
            i++;
        }
        return out;
    }
}
