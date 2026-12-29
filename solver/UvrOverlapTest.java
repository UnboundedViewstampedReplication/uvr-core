// request running with -ea enable assertions for all testing everywhere to match rust panic
/// Bounded executable examples for the standalone overlap proof ladder.
public final class UvrOverlapTest {

    private UvrOverlapTest() {}

    static UvrOverlap.Boundary boundary() {
        return new UvrOverlap.Boundary(
            new long[] {10, 20, 30},
            new long[] {1, 1, 1},
            new long[] {0, 1, 2},
            new boolean[] {true, false, true},
            new boolean[] {false, true, true},
            2,
            4, 0, 5, 1,
            7);
    }

    static void step0Surface() {
        UvrOverlap.Boundary b = boundary();
        assert UvrOverlap.validSurface(b.nodes(), b.oldWeights(), b.newWeights(),
            b.activeQ(), b.prospectiveQPrime(), b.leader(), b.oldEra(), b.oldView(),
            b.newEra(), b.newView(), b.suffixBoundary());
        assert b.leader() == 2;
        assert UvrOverlap.primaryIndex(b.newWeights(), b.newView()) == b.leader();
        assert UvrOverlap.sumTo(b.oldWeights(), 3) == 3;
        assert UvrOverlap.maskedSumTo(b.oldWeights(), b.activeQ(), 3) == 2;
        assert UvrOverlap.maskedSumTo(b.oldWeights(), b.prospectiveQPrime(), 3) == 2;
    }

    static void step1Arithmetic() {
        UvrOverlap.Boundary b = boundary();
        assert UvrOverlap.total(b.oldWeights()) == 3;
        assert UvrOverlap.maskedTotal(b.oldWeights(), b.activeQ()) == 2;
        assert UvrOverlap.strictMajority(2, 3);
        assert !UvrOverlap.strictMajority(2, 4);
        assert UvrOverlap.singletonAtLeader(b.activeQ(), b.prospectiveQPrime(), b.leader());
        assert UvrOverlap.validPaperPivot(b.nodes(), b.oldWeights(), b.newWeights(),
            b.activeQ(), b.prospectiveQPrime(), b.leader(), b.oldEra(), b.oldView(),
            b.newEra(), b.newView(), b.suffixBoundary());

        // The singleton prospective set is a new-era majority only: a member
        // of the crossing ballot's phase-one family. G1 accepts it.
        assert UvrOverlap.strictMajority(
            UvrOverlap.maskedTotal(b.newWeights(), new boolean[] {false, false, true}),
            UvrOverlap.total(b.newWeights()));
        assert UvrOverlap.validPaperPivot(b.nodes(), b.oldWeights(), b.newWeights(),
            b.activeQ(), new boolean[] {false, false, true}, b.leader(),
            b.oldEra(), b.oldView(), b.newEra(), b.newView(), b.suffixBoundary());
    }

    static void step2EvidenceAdmission() {
        UvrOverlap.Boundary b = boundary();
        boolean[] promises = new boolean[3];
        int admitted = UvrOverlap.admitPromise(promises, b.prospectiveQPrime(), b.leader(),
            UvrOverlap.COLLECTING, b.newEra(), b.newView(), UvrOverlap.KIND_PROMISE,
            1, b.newEra(), b.newView(), true);
        assert admitted == UvrOverlap.ADMITTED;
        assert promises[1] && !promises[0] && !promises[2];
        assert UvrOverlap.admitPromise(promises, b.prospectiveQPrime(), b.leader(),
            UvrOverlap.COLLECTING, b.newEra(), b.newView(), UvrOverlap.KIND_PROMISE,
            1, b.newEra(), b.newView(), true) == UvrOverlap.UNCHANGED_DUPLICATE;
        assert UvrOverlap.admitPromise(promises, b.prospectiveQPrime(), b.leader(),
            UvrOverlap.COLLECTING, b.newEra(), b.newView(), UvrOverlap.KIND_PROMISE,
            9, b.newEra(), b.newView(), true) == UvrOverlap.UNCHANGED_UNKNOWN_SENDER;
        assert UvrOverlap.admitPromise(promises, b.prospectiveQPrime(), b.leader(),
            UvrOverlap.COLLECTING, b.newEra(), b.newView(), UvrOverlap.KIND_PROMISE,
            1, b.oldEra(), b.newView(), true) == UvrOverlap.UNCHANGED_STALE_TARGET;
        assert UvrOverlap.admitPromise(promises, b.prospectiveQPrime(), b.leader(),
            UvrOverlap.COLLECTING, b.newEra(), b.newView(), UvrOverlap.KIND_PROMISE,
            0, b.newEra(), b.newView(), true) == UvrOverlap.UNCHANGED_NONMEMBER;
        assert UvrOverlap.admitPromise(promises, b.prospectiveQPrime(), b.leader(),
            UvrOverlap.COLLECTING, b.newEra(), b.newView(), UvrOverlap.KIND_PROMISE,
            2, b.newEra(), b.newView(), true) == UvrOverlap.UNCHANGED_LEADER;

        boolean[] acceptors = new boolean[3];
        boolean[] members = {true, true, true};
        assert UvrOverlap.admitAcceptance(acceptors, members, 7, b.oldEra(), b.oldView(),
            UvrOverlap.KIND_ACCEPTANCE, 2, 7, b.oldEra(), b.oldView(), true)
            == UvrOverlap.ADMITTED;
        assert acceptors[2] && !acceptors[1];
        assert promises[1] && !promises[2];
        assert UvrOverlap.admitAcceptance(acceptors, members, 7, b.oldEra(), b.oldView(),
            UvrOverlap.KIND_ACCEPTANCE, 2, 7, b.oldEra(), b.oldView(), true)
            == UvrOverlap.UNCHANGED_DUPLICATE;

        boolean[] wrongKind = new boolean[3];
        assert UvrOverlap.admitAcceptance(wrongKind, members, 7, b.oldEra(), b.oldView(),
            UvrOverlap.KIND_PROMISE, 0, 7, b.oldEra(), b.oldView(), true)
            == UvrOverlap.UNCHANGED_KIND;
        assert !wrongKind[0] && !wrongKind[1] && !wrongKind[2];
    }

    static boolean ready(UvrOverlap.Boundary b, boolean[] promises, boolean[] acceptors) {
        return UvrOverlap.readyCast(b.nodes(), b.oldWeights(), b.newWeights(),
            b.activeQ(), b.prospectiveQPrime(), b.leader(), b.oldEra(), b.oldView(),
            b.newEra(), b.newView(), b.suffixBoundary(), promises, acceptors,
            UvrOverlap.COLLECTING, false, true, true, b.suffixBoundary(), false);
    }

    static void step3Readiness() {
        UvrOverlap.Boundary b = boundary();
        boolean[] promises = {false, true, false};
        boolean[] noAcceptances = new boolean[3];
        assert UvrOverlap.promisesCoverProspective(promises, b.prospectiveQPrime(), b.leader());
        assert UvrOverlap.noninterference(b.activeQ(), b.prospectiveQPrime(), promises, b.leader());
        assert ready(b, promises, noAcceptances);

        boolean[] missing = new boolean[3];
        boolean[] acceptancesOnly = {true, true, true};
        assert !UvrOverlap.promisesCoverProspective(missing, b.prospectiveQPrime(), b.leader());
        assert !ready(b, missing, acceptancesOnly);
    }

    static boolean cast(UvrOverlap.Boundary b, UvrOverlap.Runtime runtime) {
        return runtime.cast(b.nodes(), b.oldWeights(), b.newWeights(), b.activeQ(),
            b.oldEra(), b.oldView(), new boolean[3], true, true, b.suffixBoundary(), false);
    }

    static UvrOverlap.Runtime runtime(UvrOverlap.Boundary b, boolean[] promises) {
        return new UvrOverlap.Runtime(promises, b.prospectiveQPrime(), b.leader(),
            b.oldEra(), b.oldView(), b.newEra(), b.newView(), b.suffixBoundary());
    }

    static void step4AtomicCast() {
        UvrOverlap.Boundary b = boundary();
        UvrOverlap.Runtime early = runtime(b, new boolean[3]);
        assert !cast(b, early);
        assert early.state == UvrOverlap.COLLECTING && !early.selfPromised;

        UvrOverlap.Runtime runtime = runtime(b, new boolean[] {false, true, false});
        assert runtime.mayEmitOldProposal();
        assert cast(b, runtime);
        assert runtime.state == UvrOverlap.CAST && runtime.selfPromised;
        assert runtime.currentEra == b.newEra() && runtime.currentView == b.newView();
        assert runtime.suffixBoundary == b.suffixBoundary();
        assert UvrOverlap.phaseOneComplete(runtime.seenPromise, runtime.prospectiveQPrime,
            runtime.leader, runtime.selfPromised);
        assert !runtime.mayEmitOldProposal();
        assert !runtime.mayAcceptAtLeader(b.oldEra(), b.oldView());
        assert runtime.mayAcceptAtLeader(b.newEra(), b.newView());
        assert !cast(b, runtime);
        assert UvrOverlap.admitPromise(runtime.seenPromise, runtime.prospectiveQPrime,
            runtime.leader, runtime.state, runtime.targetEra, runtime.targetView,
            UvrOverlap.KIND_PROMISE, 1, runtime.targetEra, runtime.targetView, true)
            == UvrOverlap.UNCHANGED_STATE;

        UvrOverlap.Runtime aborted = runtime(b, new boolean[] {false, true, false});
        aborted.abort();
        assert aborted.state == UvrOverlap.ABORTED && !aborted.selfPromised;
        assert !aborted.mayEmitOldProposal();
        assert !UvrOverlap.phaseOneComplete(aborted.seenPromise, aborted.prospectiveQPrime,
            aborted.leader, aborted.selfPromised);
        assert !aborted.seenPromise[0] && !aborted.seenPromise[1] && !aborted.seenPromise[2];
    }

    static void step5ReportsAndChoice() {
        UvrOverlap.Boundary b = boundary();
        UvrOverlap.Runtime runtime = runtime(b, new boolean[] {false, true, false});
        assert cast(b, runtime);
        long[] slots = {7, 7, 8};
        long[] reportEras = {3, 4, 4};
        long[] reportViews = {0, 0, 1};
        long[] values = {100, 200, 300};
        assert UvrOverlap.validSuffixReports(slots, reportEras, reportViews, values,
            b.suffixBoundary(), b.newEra(), b.newView());
        assert UvrOverlap.greatestReportForSlot(slots, reportEras, reportViews, values, 7) == 1;
        assert UvrOverlap.greatestReportForSlot(slots, reportEras, reportViews, values, 8) == 2;
        assert UvrOverlap.greatestReportForSlot(slots, reportEras, reportViews, values, 9) == -1;
        assert UvrOverlap.mayProposeAtNewBallot(runtime, slots, reportEras, reportViews, values,
            7, b.newEra(), 200);
        assert !UvrOverlap.mayProposeAtNewBallot(runtime, slots, reportEras, reportViews, values,
            7, b.newEra(), 100);
        assert UvrOverlap.mayProposeAtNewBallot(runtime, slots, reportEras, reportViews, values,
            9, b.newEra(), 999);

        long[][] rows = {{2, 0, 0}, {0, 2, 0}};
        boolean[] firstOnly = {true, false, false};
        boolean[] noPromises = new boolean[3];
        assert UvrOverlap.mayChooseAtSlot(rows, 0, firstOnly, noPromises, 4, 5);
        assert !UvrOverlap.mayChooseAtSlot(rows, 1, firstOnly, noPromises, 4, 5);
        long[][] ordinary = {{1, 1, 1}};
        assert !UvrOverlap.mayChooseAtSlot(ordinary, 0, new boolean[3],
            new boolean[] {true, true, true}, 4, 4);

        long[][] tailWeights = {{1, 1, 1}, {0, 1, 2}};
        boolean[][] tailAcceptors = {{true, false, true}, {false, true, true}};
        boolean[][] prefixes = {{true, true, false}, {true, true, true}};
        assert UvrOverlap.atomicResponderPrefixes(prefixes);
        assert UvrOverlap.mayChooseTail(tailWeights, tailAcceptors, prefixes,
            new long[] {4, 5}, 4);
        boolean[][] gapped = {{true, false, true}, {true, true, true}};
        assert !UvrOverlap.contiguousPrefix(gapped[0]);
        assert !UvrOverlap.mayChooseTail(tailWeights, tailAcceptors, gapped,
            new long[] {4, 5}, 4);
    }

    static void step6ResponseSetPreservation() {
        boolean[] response = {true, false};
        assert UvrOverlap.responseSetPreserved(new long[][] {{2, 0}, {1, 0}}, response);
        long[][] equalTotalSwap = {{2, 0}, {0, 2}};
        assert UvrOverlap.strictMajority(
            UvrOverlap.maskedTotal(equalTotalSwap[0], response),
            UvrOverlap.total(equalTotalSwap[0]));
        assert UvrOverlap.total(equalTotalSwap[0]) == UvrOverlap.total(equalTotalSwap[1]);
        assert !UvrOverlap.responseSetPreserved(equalTotalSwap, response);
    }

    public static void main(String[] args) {
        step0Surface();
        step1Arithmetic();
        step2EvidenceAdmission();
        step3Readiness();
        step4AtomicCast();
        step5ReportsAndChoice();
        step6ResponseSetPreservation();
        System.out.println("UvrOverlap bounded examples passed through step 6");
    }
}
