//! Scalar-array operations shared by the runtime overlap kernel.

const std = @import("std");

/// The serving primary's index in configuration order, or null if empty.
pub fn primaryIndex(weights: []const i64, view: u64) ?usize {
    var count: usize = 0;
    for (weights) |weight| {
        if (weight > 0) count += 1;
    }
    if (count == 0) return null;
    const wanted = view % count;
    var seen: usize = 0;
    for (weights, 0..) |weight, i| {
        if (weight > 0) {
            if (seen == wanted) return i;
            seen += 1;
        }
    }
    unreachable;
}

/// Whether ordered node identities are pairwise distinct.
pub fn uniqueNodes(nodes: []const i64) bool {
    for (nodes, 0..) |node, i| {
        for (nodes[i + 1 ..]) |other| {
            if (node == other) return false;
        }
    }
    return true;
}

test "primary selection across bounded weight configurations" {
    var weights: [5]i64 = undefined;
    for (0..243) |configuration| {
        var digits = configuration;
        var positive: [5]usize = undefined;
        var count: usize = 0;
        for (&weights, 0..) |*weight, i| {
            weight.* = @intCast(digits % 3);
            digits /= 3;
            if (weight.* > 0) {
                positive[count] = i;
                count += 1;
            }
        }
        for (0..20) |view| {
            const expected: ?usize = if (count == 0) null else positive[view % count];
            try std.testing.expectEqual(expected, primaryIndex(&weights, view));
        }
    }
}

test "uniqueness across bounded identity configurations" {
    var nodes: [4]i64 = undefined;
    for (0..256) |configuration| {
        var digits = configuration;
        var mask: u8 = 0;
        var expected = true;
        for (&nodes) |*node| {
            const value: u3 = @intCast(digits % 4);
            digits /= 4;
            node.* = value;
            const bit = @as(u8, 1) << value;
            if (mask & bit != 0) expected = false;
            mask |= bit;
        }
        try std.testing.expectEqual(expected, uniqueNodes(&nodes));
    }
}

// ---------------------------------------------------------------------------
// The scalar-array runtime overlap kernel (UvrOverlap).
// ---------------------------------------------------------------------------

/// Frozen surface: the fixed surface constants and outcome codes, in
/// discriminant order. Refusals are named unchanged outcomes.
pub const COLLECTING: i32 = 0;
pub const CAST: i32 = 1;
pub const ABORTED: i32 = 2;
pub const KIND_PROMISE: i32 = 1;
pub const KIND_ACCEPTANCE: i32 = 2;

pub const ADMITTED: i32 = 0;
pub const UNCHANGED_UNKNOWN_SENDER: i32 = 1;
pub const UNCHANGED_STALE_TARGET: i32 = 2;
pub const UNCHANGED_DUPLICATE: i32 = 3;
pub const UNCHANGED_NONMEMBER: i32 = 4;
pub const UNCHANGED_LEADER: i32 = 5;
pub const UNCHANGED_KIND: i32 = 6;
pub const UNCHANGED_STATE: i32 = 7;
pub const UNCHANGED_REPORT: i32 = 8;
pub const UNCHANGED_SLOT: i32 = 9;

/// The mathematical sum of the first n weights.
pub fn sumTo(weights: []const i64, n: usize) i64 {
    var sum: i64 = 0;
    var i: usize = 0;
    while (i < n) : (i += 1) sum += weights[i];
    return sum;
}

/// The mathematical sum of selected weights among the first n entries.
pub fn maskedSumTo(weights: []const i64, selected: []const bool, n: usize) i64 {
    var sum: i64 = 0;
    var i: usize = 0;
    while (i < n) : (i += 1) {
        if (selected[i]) sum += weights[i];
    }
    return sum;
}

/// The total voting mass of a configuration.
pub fn total(weights: []const i64) i64 {
    return sumTo(weights, weights.len);
}

/// The voting mass of one fixed identity set.
pub fn maskedTotal(weights: []const i64, selected: []const bool) i64 {
    return maskedSumTo(weights, selected, selected.len);
}

/// Strict weighted majority; never equality at an exact half.
pub fn strictMajority(quorum_weight: i64, total_weight: i64) bool {
    return 2 * quorum_weight > total_weight;
}

/// Weight domain: both configurations inside the bounded scalar range.
pub fn weightsInRange(old_weights: []const i64, new_weights: []const i64) bool {
    for (old_weights, new_weights) |old, new| {
        if (old < 0 or old > 2 or new < 0 or new > 2) return false;
    }
    return true;
}

/// Whether the two certified sets intersect at exactly the leader.
pub fn singletonAtLeader(active_q: []const bool, prospective_q_prime: []const bool, leader: usize) bool {
    if (!active_q[leader] or !prospective_q_prime[leader]) return false;
    for (active_q, prospective_q_prime, 0..) |active, prospective, i| {
        if (i != leader and active and prospective) return false;
    }
    return true;
}

/// The mathematical geometric witness.
pub fn validPaperPivot(
    nodes: []const i64,
    old_weights: []const i64,
    new_weights: []const i64,
    active_q: []const bool,
    prospective_q_prime: []const bool,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
) bool {
    _ = old_era;
    _ = old_view;
    _ = new_era;
    _ = suffix_boundary;
    return uniqueNodes(nodes)
        and strictMajority(maskedTotal(old_weights, active_q), total(old_weights))
        and strictMajority(maskedTotal(new_weights, prospective_q_prime), total(new_weights))
        and singletonAtLeader(active_q, prospective_q_prime, leader)
        and primaryIndex(new_weights, @intCast(new_view)) == leader;
    // (newEra == oldEra + 1 is checked by validSurface; see Java for the split.)
}

/// Admit one nonleader promise into the fixed-target evidence set.
pub fn admitPromise(
    seen_promise: []bool,
    prospective_q_prime: []const bool,
    leader: usize,
    state: i32,
    target_era: i64,
    target_view: i64,
    kind: i32,
    sender: i64,
    message_era: i64,
    message_view: i64,
    valid_report: bool,
) i32 {
    if (state != COLLECTING) return UNCHANGED_STATE;
    if (kind != KIND_PROMISE) return UNCHANGED_KIND;
    if (sender < 0 or sender >= @as(i64, @intCast(seen_promise.len))) return UNCHANGED_UNKNOWN_SENDER;
    if (message_era != target_era or message_view != target_view) return UNCHANGED_STALE_TARGET;
    const at: usize = @intCast(sender);
    if (seen_promise[at]) return UNCHANGED_DUPLICATE;
    if (at == leader) return UNCHANGED_LEADER;
    if (!prospective_q_prime[at]) return UNCHANGED_NONMEMBER;
    if (!valid_report) return UNCHANGED_REPORT;
    seen_promise[at] = true;
    return ADMITTED;
}

/// Admit phase-two acceptance evidence into a separate per-slot set.
pub fn admitAcceptance(
    acceptors: []bool,
    members: []const bool,
    slot: i64,
    ballot_era: i64,
    ballot_view: i64,
    kind: i32,
    sender: i64,
    message_slot: i64,
    message_era: i64,
    message_view: i64,
    valid_acceptance: bool,
) i32 {
    if (kind != KIND_ACCEPTANCE) return UNCHANGED_KIND;
    if (sender < 0 or sender >= @as(i64, @intCast(acceptors.len))) return UNCHANGED_UNKNOWN_SENDER;
    if (message_era != ballot_era or message_view != ballot_view) return UNCHANGED_STALE_TARGET;
    if (message_slot != slot) return UNCHANGED_SLOT;
    const at: usize = @intCast(sender);
    if (acceptors[at]) return UNCHANGED_DUPLICATE;
    if (!members[at]) return UNCHANGED_NONMEMBER;
    if (!valid_acceptance) return UNCHANGED_REPORT;
    acceptors[at] = true;
    return ADMITTED;
}

/// Checked-prefix scan for q' without the leader being covered by promises.
pub fn promisesCoverProspective(seen_promise: []const bool, prospective_q_prime: []const bool, leader: usize) bool {
    for (prospective_q_prime, 0..) |in_set, i| {
        if (in_set and i != leader and !seen_promise[i]) return false;
    }
    return true;
}

/// No active nonleader can be a new-ballot promiser.
pub fn noninterference(active_q: []const bool, prospective_q_prime: []const bool, seen_promise: []const bool, leader: usize) bool {
    _ = prospective_q_prime;
    for (active_q, 0..) |active, i| {
        if (active and i != leader and seen_promise[i]) return false;
    }
    return true;
}

/// A responder's accepted slots form a prefix, never a tail with a gap.
pub fn contiguousPrefix(accepted: []const bool) bool {
    var gap = false;
    for (accepted) |in_prefix| {
        if (!in_prefix) {
            gap = true;
        } else if (gap) return false;
    }
    return true;
}

/// Strict lexicographic ballot ordering.
pub fn ballotLess(left_era: i64, left_view: i64, right_era: i64, right_view: i64) bool {
    return left_era < right_era or (left_era == right_era and left_view < right_view);
}

/// The serialised runtime state: the leader's deferred own promise plus the
/// nonleader receipt mask, carried through COLLECTING -> CAST -> ABORTED.
pub const Runtime = struct {
    seen_promise: []bool,
    prospective_q_prime: []const bool,
    leader: usize,
    state: i32,
    self_promised: bool,
    current_era: i64,
    current_view: i64,
    target_era: i64,
    target_view: i64,
    suffix_boundary: i64,
    old_proposal_open: bool,

    pub fn init(
        seen_promise: []bool,
        prospective_q_prime: []const bool,
        leader: usize,
        current_era: i64,
        current_view: i64,
        target_era: i64,
        target_view: i64,
        suffix_boundary: i64,
    ) Runtime {
        return .{
            .seen_promise = seen_promise,
            .prospective_q_prime = prospective_q_prime,
            .leader = leader,
            .state = COLLECTING,
            .self_promised = false,
            .current_era = current_era,
            .current_view = current_view,
            .target_era = target_era,
            .target_view = target_view,
            .suffix_boundary = suffix_boundary,
            .old_proposal_open = true,
        };
    }

    /// The one serialised cast transition. False is an unchanged refusal.
    /// `new_era` in Java's readyCast is runtime.targetEra.
    pub fn cast(
        self: *Runtime,
        nodes: []const i64,
        old_weights: []const i64,
        new_weights: []const i64,
        active_q: []const bool,
        old_era: i64,
        old_view: i64,
        successor_committed: bool,
        valid_suffix_report: bool,
        pipeline_frontier: i64,
        superseding_fence: bool,
    ) bool {
        if (self.state != COLLECTING or self.self_promised) return false;
        if (!successor_committed or !valid_suffix_report) return false;
        if (pipeline_frontier != self.suffix_boundary) return false;
        if (superseding_fence) return false;
        if (!validPaperPivot(nodes, old_weights, new_weights, active_q, self.prospective_q_prime, self.leader, old_era, old_view, self.target_era, self.target_view, self.suffix_boundary)) return false;
        if (!promisesCoverProspective(self.seen_promise, self.prospective_q_prime, self.leader)) return false;
        self.self_promised = true;
        self.current_era = self.target_era;
        self.current_view = self.target_view;
        self.old_proposal_open = false;
        self.state = CAST;
        return true;
    }

    /// Abort clears volatile receipts without advancing the local promise.
    pub fn abort(self: *Runtime) void {
        for (self.seen_promise) |*slot| slot.* = false;
        self.self_promised = false;
        self.old_proposal_open = false;
        self.state = ABORTED;
    }

    /// Phase-one completion: coverage plus the deferred self-promise.
    pub fn phaseOneComplete(self: *const Runtime) bool {
        return self.self_promised
            and promisesCoverProspective(self.seen_promise, self.prospective_q_prime, self.leader);
    }

    /// The old proposal channel is open only while collecting.
    pub fn mayEmitOldProposal(self: *const Runtime) bool {
        return self.state == COLLECTING and self.old_proposal_open;
    }

    /// After the cast, the leader refuses every acceptance below its promise.
    pub fn mayAcceptAtLeader(self: *const Runtime, ballot_era: i64, ballot_view: i64) bool {
        if (self.state != CAST) return true;
        return ballot_era > self.target_era or (ballot_era == self.target_era and ballot_view >= self.target_view);
    }
};

/// Every report belongs to the retained suffix and is below the target.
pub fn validSuffixReports(
    slots: []const i64,
    ballot_eras: []const i64,
    ballot_views: []const i64,
    values: []const i64,
    suffix_boundary: i64,
    target_era: i64,
    target_view: i64,
) bool {
    _ = values;
    for (slots, ballot_eras, ballot_views) |slot, era, view| {
        if (slot < suffix_boundary or era < 0 or view < 0
            or !ballotLess(era, view, target_era, target_view)) return false;
    }
    return true;
}

/// Greatest lower acceptance report for one slot, or null for a free report.
pub fn greatestReportForSlot(
    slots: []const i64,
    ballot_eras: []const i64,
    ballot_views: []const i64,
    _values: []const i64,
    slot: i64,
) ?usize {
    _ = _values;
    var best: ?usize = null;
    for (slots, ballot_eras, ballot_views, 0..) |at_slot, era, view, i| {
        if (at_slot != slot) continue;
        if (best == null or ballotLess(ballot_eras[best.?], ballot_views[best.?], era, view)) best = i;
    }
    return best;
}

/// Whether P5 permits this value: any value for a free report, otherwise
/// exactly the value carried by a greatest report for the same slot.
pub fn reportPermitsValue(
    slots: []const i64,
    ballot_eras: []const i64,
    ballot_views: []const i64,
    values: []const i64,
    slot: i64,
    value: i64,
) bool {
    const greatest = greatestReportForSlot(slots, ballot_eras, ballot_views, values, slot);
    return greatest == null or values[greatest.?] == value;
}

/// New-ballot proposal authority is exposed only after the cast and P5 selection.
pub fn mayProposeAtNewBallot(
    runtime: *const Runtime,
    slots: []const i64,
    ballot_eras: []const i64,
    ballot_views: []const i64,
    values: []const i64,
    slot: i64,
    slot_era: i64,
    value: i64,
) bool {
    return runtime.state == CAST
        and runtime.self_promised
        and promisesCoverProspective(runtime.seen_promise, runtime.prospective_q_prime, runtime.leader)
        and validSuffixReports(slots, ballot_eras, ballot_views, values, runtime.suffix_boundary, runtime.target_era, runtime.target_view)
        and runtime.target_era <= slot_era and slot_era <= runtime.target_era + 1
        and reportPermitsValue(slots, ballot_eras, ballot_views, values, slot, value);
}

/// P7-style choice from phase-two acceptors at the slot's own era row.
pub fn mayChooseAtSlot(
    configuration_rows: []const []const i64,
    era_row: usize,
    acceptors: []const bool,
    _seen_promise: []const bool,
    ballot_era: i64,
    slot_era: i64,
) bool {
    _ = _seen_promise;
    return ballot_era <= slot_era and slot_era <= ballot_era + 1
        and strictMajority(maskedTotal(configuration_rows[era_row], acceptors), total(configuration_rows[era_row]));
}

/// Every responder prefix is atomic for a fused tail.
pub fn atomicResponderPrefixes(responder_prefixes: []const []const bool) bool {
    for (responder_prefixes) |prefix| {
        if (!contiguousPrefix(prefix)) return false;
    }
    return true;
}

/// A fused tail requires atomic prefixes and P7 evidence at every slot row.
pub fn mayChooseTail(
    weight_rows: []const []const i64,
    acceptor_rows: []const []const bool,
    responder_prefixes: []const []const bool,
    slot_eras: []const i64,
    ballot_era: i64,
) bool {
    if (!atomicResponderPrefixes(responder_prefixes)) return false;
    for (weight_rows, acceptor_rows, slot_eras) |weights, acceptors, slot_era| {
        if (slot_era < ballot_era or slot_era > ballot_era + 1
            or !strictMajority(maskedTotal(weights, acceptors), total(weights))) return false;
    }
    return true;
}

/// A fixed response set remains a strict majority at every finite row.
pub fn responseSetPreserved(configuration_rows: []const []const i64, response_set: []const bool) bool {
    for (configuration_rows) |row| {
        if (!strictMajority(maskedTotal(row, response_set), total(row))) return false;
    }
    return true;
}

/// Total validity predicate for the frozen surface. Malformed shapes are
/// ordinary false outcomes rather than partial arithmetic.
pub fn validSurface(
    nodes: []const i64,
    old_weights: []const i64,
    new_weights: []const i64,
    active_q: []const bool,
    prospective_q_prime: []const bool,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
) bool {
    return nodes.len == old_weights.len
        and nodes.len == new_weights.len
        and nodes.len == active_q.len
        and nodes.len == prospective_q_prime.len
        and uniqueNodes(nodes)
        and weightsInRange(old_weights, new_weights)
        and leader < nodes.len
        and 2 * maskedSumTo(old_weights, active_q, nodes.len) > sumTo(old_weights, nodes.len)
        and 2 * maskedSumTo(new_weights, prospective_q_prime, nodes.len) > sumTo(new_weights, nodes.len)
        and singletonAtLeader(active_q, prospective_q_prime, leader)
        and old_era >= 0
        and old_view >= 0 and new_view >= 0
        and new_era == old_era + 1
        and primaryIndex(new_weights, @intCast(new_view)) == leader
        and suffix_boundary >= 0;
}

// ---------------------------------------------------------------------------
// Parity tests: executable ports of the Verus suite, clause for clause.
// ---------------------------------------------------------------------------


const Boundary = struct {
    nodes: []const i64,
    old_weights: []const i64,
    new_weights: []const i64,
    active_q: []const bool,
    prospective_q_prime: []const bool,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
};

fn boundary() Boundary {
    return .{
        .nodes = &.{ 10, 20, 30 },
        .old_weights = &.{ 1, 1, 1 },
        .new_weights = &.{ 0, 1, 2 },
        .active_q = &.{ true, false, true },
        .prospective_q_prime = &.{ false, true, true },
        .leader = 2,
        .old_era = 4,
        .old_view = 0,
        .new_era = 5,
        .new_view = 1,
        .suffix_boundary = 7,
    };
}

fn readyForBoundary(b: Boundary, promises: []const bool) bool {
    var runtime = Runtime.init(
        @constCast(promises),
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    );
    return castFn(b, &runtime);
}

// `cast` helper mirroring the Verus suite's boundary-driven cast call.
fn castFn(b: Boundary, runtime: *Runtime) bool {
    return runtime.cast(
        b.nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        b.old_era,
        b.old_view,
        true,
        true,
        b.suffix_boundary,
        false,
    );
}

fn runtimeFor(b: Boundary, promises: []bool) Runtime {
    return Runtime.init(
        promises,
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    );
}

test "java_surface_and_arithmetic_examples" {
    const b = boundary();
    try std.testing.expect(validSurface(
        b.nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
    try std.testing.expectEqual(@as(?usize, 2), primaryIndex(b.new_weights, @intCast(b.new_view)));
    try std.testing.expectEqual(@as(i64, 3), sumTo(b.old_weights, 3));
    try std.testing.expectEqual(@as(i64, 2), maskedSumTo(b.old_weights, b.active_q, 3));
    try std.testing.expectEqual(@as(i64, 3), total(b.old_weights));
    try std.testing.expectEqual(@as(i64, 2), maskedTotal(b.old_weights, b.prospective_q_prime));
    try std.testing.expect(strictMajority(2, 3));
    try std.testing.expect(!strictMajority(2, 4));
    try std.testing.expect(singletonAtLeader(b.active_q, b.prospective_q_prime, b.leader));
    try std.testing.expect(validPaperPivot(
        b.nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));

    // The singleton prospective set is a new-era majority only.
    const singleton = [_]bool{ false, false, true };
    try std.testing.expect(strictMajority(
        maskedTotal(b.new_weights, &singleton),
        total(b.new_weights),
    ));
    try std.testing.expect(validPaperPivot(
        b.nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        &singleton,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
}

test "java_evidence_examples_and_every_named_refusal" {
    const b = boundary();
    var promises = [_]bool{ false, false, false };
    try std.testing.expectEqual(ADMITTED, admitPromise(
        &promises,
        b.prospective_q_prime,
        b.leader,
        COLLECTING,
        b.new_era,
        b.new_view,
        KIND_PROMISE,
        1,
        b.new_era,
        b.new_view,
        true,
    ));
    try std.testing.expectEqualSlices(bool, &.{ false, true, false }, &promises);

    const cases = [_]struct { kind: i32, sender: i64, era: i64, valid: bool, expected: i32 }{
        .{ .kind = KIND_PROMISE, .sender = 1, .era = b.new_era, .valid = true, .expected = UNCHANGED_DUPLICATE },
        .{ .kind = KIND_PROMISE, .sender = 9, .era = b.new_era, .valid = true, .expected = UNCHANGED_UNKNOWN_SENDER },
        .{ .kind = KIND_PROMISE, .sender = 0, .era = b.new_era, .valid = true, .expected = UNCHANGED_NONMEMBER },
        .{ .kind = KIND_PROMISE, .sender = 2, .era = b.new_era, .valid = true, .expected = UNCHANGED_LEADER },
        .{ .kind = KIND_PROMISE, .sender = 1, .era = b.old_era, .valid = true, .expected = UNCHANGED_STALE_TARGET },
        .{ .kind = KIND_ACCEPTANCE, .sender = 0, .era = b.new_era, .valid = true, .expected = UNCHANGED_KIND },
    };
    for (cases) |case| {
        const before = promises;
        const actual = admitPromise(
            &promises,
            b.prospective_q_prime,
            b.leader,
            COLLECTING,
            b.new_era,
            b.new_view,
            case.kind,
            case.sender,
            case.era,
            b.new_view,
            case.valid,
        );
        try std.testing.expectEqual(case.expected, actual);
        try std.testing.expectEqualSlices(bool, &before, &promises);
    }

    var invalid_report = [_]bool{ false, false, false };
    try std.testing.expectEqual(UNCHANGED_REPORT, admitPromise(
        &invalid_report,
        b.prospective_q_prime,
        b.leader,
        COLLECTING,
        b.new_era,
        b.new_view,
        KIND_PROMISE,
        1,
        b.new_era,
        b.new_view,
        false,
    ));
    try std.testing.expectEqualSlices(bool, &.{ false, false, false }, &invalid_report);

    {
        const before = promises;
        try std.testing.expectEqual(UNCHANGED_STATE, admitPromise(
            &promises,
            b.prospective_q_prime,
            b.leader,
            CAST,
            b.new_era,
            b.new_view,
            KIND_PROMISE,
            0,
            b.new_era,
            b.new_view,
            true,
        ));
        try std.testing.expectEqualSlices(bool, &before, &promises);
    }

    const members = [_]bool{ true, true, true };
    var acceptors = [_]bool{ false, false, false };
    try std.testing.expectEqual(ADMITTED, admitAcceptance(
        &acceptors,
        &members,
        7,
        b.old_era,
        b.old_view,
        KIND_ACCEPTANCE,
        2,
        7,
        b.old_era,
        b.old_view,
        true,
    ));
    try std.testing.expectEqualSlices(bool, &.{ false, false, true }, &acceptors);
    try std.testing.expectEqualSlices(bool, &.{ false, true, false }, &promises);

    const acceptance_cases = [_]struct { kind: i32, sender: i64, slot: i64, era: i64, valid: bool, expected: i32 }{
        .{ .kind = KIND_ACCEPTANCE, .sender = 2, .slot = 7, .era = b.old_era, .valid = true, .expected = UNCHANGED_DUPLICATE },
        .{ .kind = KIND_ACCEPTANCE, .sender = 9, .slot = 7, .era = b.old_era, .valid = true, .expected = UNCHANGED_UNKNOWN_SENDER },
        .{ .kind = KIND_ACCEPTANCE, .sender = 0, .slot = 7, .era = b.new_era, .valid = true, .expected = UNCHANGED_STALE_TARGET },
        .{ .kind = KIND_ACCEPTANCE, .sender = 0, .slot = 8, .era = b.old_era, .valid = true, .expected = UNCHANGED_SLOT },
        .{ .kind = KIND_PROMISE, .sender = 0, .slot = 7, .era = b.old_era, .valid = true, .expected = UNCHANGED_KIND },
        .{ .kind = KIND_ACCEPTANCE, .sender = 0, .slot = 7, .era = b.old_era, .valid = false, .expected = UNCHANGED_REPORT },
    };
    for (acceptance_cases) |case| {
        const before = acceptors;
        try std.testing.expectEqual(case.expected, admitAcceptance(
            &acceptors,
            &members,
            7,
            b.old_era,
            b.old_view,
            case.kind,
            case.sender,
            case.slot,
            case.era,
            b.old_view,
            case.valid,
        ));
        try std.testing.expectEqualSlices(bool, &before, &acceptors);
    }

    const nonmembers = [_]bool{ false, true, true };
    const before_acceptors = acceptors;
    try std.testing.expectEqual(UNCHANGED_NONMEMBER, admitAcceptance(
        &acceptors,
        &nonmembers,
        7,
        b.old_era,
        b.old_view,
        KIND_ACCEPTANCE,
        0,
        7,
        b.old_era,
        b.old_view,
        true,
    ));
    try std.testing.expectEqualSlices(bool, &before_acceptors, &acceptors);
}

fn phaseOneCompleteFn(runtime: Runtime) bool {
    return runtime.phaseOneComplete();
}

fn shortWeightsRefused(b: Boundary, old_weights: []const i64) bool {
    return validSurface(
        b.nodes,
        old_weights,
        b.new_weights,
        b.active_q,
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    );
}

fn outOfRangeRefused(b: Boundary, old_weights: []const i64) bool {
    return validSurface(
        b.nodes,
        old_weights,
        b.new_weights,
        b.active_q,
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    );
}

fn readyCastRefused(
    b: Boundary,
    promises: []const bool,
    acceptors: []const bool,
    state: i32,
    self_promised: bool,
    successor_committed: bool,
    valid_suffix_report: bool,
    pipeline_frontier: i64,
    superseding_fence: bool,
) bool {
    _ = acceptors;
    var runtime = Runtime.init(
        @constCast(promises),
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    );
    runtime.state = state;
    runtime.self_promised = self_promised;
    runtime.old_proposal_open = state == COLLECTING and !self_promised;
    return runtime.cast(
        b.nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        b.old_era,
        b.old_view,
        successor_committed,
        valid_suffix_report,
        pipeline_frontier,
        superseding_fence,
    );
}

test "java_readiness_cast_abort_and_own_log_selection" {
    const b = boundary();
    var promises_storage = [_]bool{ false, true, false };
    var none_storage = [_]bool{ false, false, false };
    try std.testing.expect(promisesCoverProspective(&promises_storage, b.prospective_q_prime, b.leader));
    // Coverage: the only nonleader prospective member is index 1, promised.
    try std.testing.expect(noninterference(b.active_q, b.prospective_q_prime, &promises_storage, b.leader));
    try std.testing.expect(noninterference(b.active_q, b.prospective_q_prime, &promises_storage, b.leader));
    try std.testing.expect(readyForBoundary(b, &promises_storage));
    try std.testing.expect(!readyForBoundary(b, &none_storage));

    var early = runtimeFor(b, &none_storage);
    try std.testing.expect(!castFn(b, &early));
    try std.testing.expectEqual(COLLECTING, early.state);
    try std.testing.expect(!early.self_promised);

    var runtime = runtimeFor(b, &promises_storage);
    try std.testing.expect(runtime.mayEmitOldProposal());
    try std.testing.expect(castFn(b, &runtime));
    try std.testing.expectEqual(CAST, runtime.state);
    try std.testing.expect(runtime.self_promised);
    try std.testing.expectEqual(@as(i64, 5), runtime.current_era);
    try std.testing.expectEqual(@as(i64, 1), runtime.current_view);
    try std.testing.expect(phaseOneCompleteFn(runtime));
    try std.testing.expect(!runtime.mayEmitOldProposal());
    try std.testing.expect(!runtime.mayAcceptAtLeader(b.old_era, b.old_view));
    try std.testing.expect(runtime.mayAcceptAtLeader(b.new_era, b.new_view));
    const cast_era = runtime.current_era;
    const cast_view = runtime.current_view;
    const cast_state = runtime.state;
    const cast_promised = runtime.self_promised;
    try std.testing.expect(!castFn(b, &runtime));
    try std.testing.expectEqual(cast_era, runtime.current_era);
    try std.testing.expectEqual(cast_view, runtime.current_view);
    try std.testing.expectEqual(cast_state, runtime.state);
    try std.testing.expectEqual(cast_promised, runtime.self_promised);
    var cast_promises = [_]bool{ false, true, false };
    try std.testing.expectEqual(UNCHANGED_STATE, admitPromise(
        runtime.seen_promise,
        runtime.prospective_q_prime,
        runtime.leader,
        runtime.state,
        runtime.target_era,
        runtime.target_view,
        KIND_PROMISE,
        0,
        runtime.target_era,
        runtime.target_view,
        true,
    ));
    try std.testing.expectEqualSlices(bool, &cast_promises, runtime.seen_promise);

    const slots = [_]i64{ 7, 7, 8 };
    const eras = [_]i64{ 3, 4, 4 };
    const views = [_]i64{ 0, 0, 1 };
    const values = [_]i64{ 100, 200, 300 };
    try std.testing.expect(validSuffixReports(
        &slots,
        &eras,
        &views,
        &values,
        b.suffix_boundary,
        b.new_era,
        b.new_view,
    ));
    try std.testing.expectEqual(@as(?usize, 1), greatestReportForSlot(&slots, &eras, &views, &values, 7));
    try std.testing.expectEqual(@as(?usize, 2), greatestReportForSlot(&slots, &eras, &views, &values, 8));
    try std.testing.expectEqual(@as(?usize, null), greatestReportForSlot(&slots, &eras, &views, &values, 9));
    try std.testing.expect(mayProposeAtNewBallot(&runtime, &slots, &eras, &views, &values, 7, b.new_era, 200));
    try std.testing.expect(!mayProposeAtNewBallot(&runtime, &slots, &eras, &views, &values, 7, b.new_era, 100));
    try std.testing.expect(mayProposeAtNewBallot(&runtime, &slots, &eras, &views, &values, 9, b.new_era, 999));
    try std.testing.expect(!mayProposeAtNewBallot(&runtime, &slots, &eras, &views, &values, 7, b.old_era, 200));
    try std.testing.expect(!mayProposeAtNewBallot(&early, &slots, &eras, &views, &values, 7, b.new_era, 200));

    const bad_eras = [_]i64{ 3, 5, 4 };
    const bad_views = [_]i64{ 0, 1, 1 };
    try std.testing.expect(!validSuffixReports(
        &slots,
        &bad_eras,
        &bad_views,
        &values,
        b.suffix_boundary,
        b.new_era,
        b.new_view,
    ));

    var aborted = runtimeFor(b, &promises_storage);
    aborted.abort();
    try std.testing.expectEqual(ABORTED, aborted.state);
    try std.testing.expect(!aborted.self_promised);
    try std.testing.expect(!aborted.mayEmitOldProposal());
    try std.testing.expectEqualSlices(bool, &.{ false, false, false }, aborted.seen_promise);
    try std.testing.expect(!phaseOneCompleteFn(aborted));
}

test "java_choice_and_response_set_controls" {
    const row0 = [_]i64{ 2, 0, 0 };
    const row1 = [_]i64{ 0, 2, 0 };
    const rows = [_][]const i64{ &row0, &row1 };
    const first_only = [_]bool{ true, false, false };
    const no_promises = [_]bool{ false, false, false };
    try std.testing.expect(mayChooseAtSlot(&rows, 0, &first_only, &no_promises, 4, 5));
    try std.testing.expect(!mayChooseAtSlot(&rows, 1, &first_only, &no_promises, 4, 5));
    const all_one = [_]i64{ 1, 1, 1 };
    const all_one_rows = [_][]const i64{&all_one};
    const all_false = [_]bool{ false, false, false };
    const all_true = [_]bool{ true, true, true };
    try std.testing.expect(!mayChooseAtSlot(&all_one_rows, 0, &all_false, &all_true, 4, 4));

    const tw0 = [_]i64{ 1, 1, 1 };
    const tw1 = [_]i64{ 0, 1, 2 };
    const tail_weights = [_][]const i64{ &tw0, &tw1 };
    const ta0 = [_]bool{ true, false, true };
    const ta1 = [_]bool{ false, true, true };
    const tail_acceptors = [_][]const bool{ &ta0, &ta1 };
    const pf0 = [_]bool{ true, true, false };
    const pf1 = [_]bool{ true, true, true };
    const prefixes = [_][]const bool{ &pf0, &pf1 };
    const slot_eras = [_]i64{ 4, 5 };
    try std.testing.expect(atomicResponderPrefixes(&prefixes));
    try std.testing.expect(mayChooseTail(&tail_weights, &tail_acceptors, &prefixes, &slot_eras, 4));
    const gp0 = [_]bool{ true, false, true };
    const gapped = [_][]const bool{ &gp0, &pf1 };
    try std.testing.expect(!contiguousPrefix(&gp0));
    try std.testing.expect(!mayChooseTail(&tail_weights, &tail_acceptors, &gapped, &slot_eras, 4));

    const rr0 = [_]i64{ 2, 0 };
    const rr1 = [_]i64{ 1, 0 };
    const preserve_rows = [_][]const i64{ &rr0, &rr1 };
    const response = [_]bool{ true, false };
    try std.testing.expect(responseSetPreserved(&preserve_rows, &response));
    const sw0 = [_]i64{ 2, 0 };
    const sw1 = [_]i64{ 0, 2 };
    const swap = [_][]const i64{ &sw0, &sw1 };
    try std.testing.expect(strictMajority(
        maskedTotal(&sw0, &response),
        total(&sw0),
    ));
    try std.testing.expectEqual(total(&sw0), total(&sw1));
    try std.testing.expect(!responseSetPreserved(&swap, &response));
}

fn weightsFromCode(comptime n: usize, code: usize) [n]i64 {
    var result: [n]i64 = undefined;
    var c = code;
    for (&result) |*w| {
        w.* = @intCast(c % 3);
        c /= 3;
    }
    return result;
}

fn maskFromCode(comptime n: usize, code: usize) [n]bool {
    var result: [n]bool = undefined;
    for (&result, 0..) |*m, i| m.* = (code & (@as(usize, 1) << @intCast(i))) != 0;
    return result;
}

test "exhaustive_primary_surface_and_selection_domains" {
    var primary_cases: usize = 0;
    var surface_cases: usize = 0;
    var contiguous_cases: usize = 0;
    var report_cases: usize = 0;
    for (0..4) |n| {
        // Primary selection: every weight code, every view.
        for (0..std.math.pow(usize, 3, n)) |code| {
            const weights = weightsFromCode(3, code);
            for (0..4) |view| {
                var positive: [3]usize = undefined;
                var count: usize = 0;
                for (weights[0..n], 0..) |w, i| {
                    if (w > 0) {
                        positive[count] = i;
                        count += 1;
                    }
                }
                const expected: ?usize = if (count == 0) null else positive[view % count];
                const actual = primaryIndex(weights[0..n], view);
                std.testing.expectEqual(expected, actual) catch |err| {
                    std.debug.print("weights={any} view={any}\n", .{ weights[0..n], view });
                    return err;
                };
                primary_cases += 1;
            }
        }
        if (n > 2) continue;
        // Boundary surface: the two-node closed weight/mask/ballot domain.
        for (0..std.math.pow(usize, 3, n)) |a| {
            for (0..std.math.pow(usize, 3, n)) |c| {
                for (0..@as(usize, 1) << @intCast(n)) |x| {
                    for (0..@as(usize, 1) << @intCast(n)) |y| {
                        for (0..n + 1) |leader| {
                            for (0..3) |view| {
                                for ([_]i64{ 4, 5 }) |era| {
                                    const old = weightsFromCode(3, a);
                                    const new = weightsFromCode(3, c);
                                    const active = maskFromCode(3, x);
                                    const prospective = maskFromCode(3, y);
                                    var intersection = leader < n;
                                    for (active[0..n], prospective[0..n], 0..) |act, pro, i| {
                                        if ((act and pro) != (i == leader)) intersection = false;
                                    }
                                    var old_sum: i64 = 0;
                                    var old_sel: i64 = 0;
                                    var new_sum: i64 = 0;
                                    var new_sel: i64 = 0;
                                    for (old[0..n], new[0..n], active[0..n], prospective[0..n]) |ow, nw, ai, pi| {
                                        old_sum += ow;
                                        if (ai) old_sel += ow;
                                        new_sum += nw;
                                        if (pi) new_sel += nw;
                                    }
                                    var positive: [2]usize = undefined;
                                    var positive_count: usize = 0;
                                    for (new[0..n], 0..) |nw, i| {
                                        if (nw > 0) {
                                            positive[positive_count] = i;
                                            positive_count += 1;
                                        }
                                    }
                                    const primary_ok = leader < n and positive_count > 0
                                        and positive[view % positive_count] == leader;
                                    const expected = leader < n
                                        and 2 * old_sel > old_sum
                                        and 2 * new_sel > new_sum
                                        and intersection
                                        and era == 5
                                        and primary_ok;
                                    var nodes: [2]i64 = undefined;
                                    for (&nodes, 0..) |*node, i| node.* = @intCast(i);
                                    const actual = validSurface(
                                        nodes[0..n],
                                        old[0..n],
                                        new[0..n],
                                        active[0..n],
                                        prospective[0..n],
                                        leader,
                                        4,
                                        0,
                                        era,
                                        @intCast(view),
                                        7,
                                    );
                                    std.testing.expectEqual(expected, actual) catch |err| {
                                        std.debug.print("n={any} old={any} new={any} active={any} prosp={any} leader={any} view={any} era={any}\n", .{ n, old[0..n], new[0..n], active[0..n], prospective[0..n], leader, view, era });
                                        return err;
                                    };
                                    surface_cases += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    // Report/selection grids.
    for (0..4) |slot_bits| {
        for (0..4) |era_bits| {
            for (0..4) |view_bits| {
                const slots = [_]i64{ 6 + @as(i64, @intCast(slot_bits & 1)), 6 + @as(i64, @intCast((slot_bits >> 1) & 1)) };
                const eras = [_]i64{ 3 + @as(i64, @intCast(era_bits & 1)), 3 + @as(i64, @intCast((era_bits >> 1) & 1)) };
                const views = [_]i64{ @intCast(view_bits & 1), @intCast((view_bits >> 1) & 1) };
                const values = [_]i64{ 100, 200 };
                const actual = greatestReportForSlot(&slots, &eras, &views, &values, 7);
                var expected: ?usize = null;
                for (slots, eras, views, 0..) |slot, era, view, i| {
                    if (slot != 7) continue;
                    if (expected == null or ballotLess(eras[expected.?], views[expected.?], era, view)) expected = i;
                }
                try std.testing.expectEqual(expected, actual);
                report_cases += 1;
                for (values) |value| {
                    const permits = expected == null or values[expected.?] == value;
                    try std.testing.expectEqual(permits, reportPermitsValue(&slots, &eras, &views, &values, 7, value));
                }
            }
        }
    }
    // Contiguous prefixes.
    for (0..6) |n| {
        const domain: usize = @as(usize, 1) << @intCast(n);
        for (0..domain) |bits| {
            const accepted = maskFromCode(6, bits);
            var expected = true;
            for (accepted[0..n], 0..) |in_prefix, i| {
                if (in_prefix) {
                    for (accepted[0..i]) |earlier| {
                        if (!earlier) expected = false;
                    }
                }
            }
            try std.testing.expectEqual(expected, contiguousPrefix(accepted[0..n]));
            contiguous_cases += 1;
        }
    }
    try std.testing.expectEqual(@as(usize, 160), primary_cases);
    try std.testing.expectEqual(@as(usize, 23766), surface_cases);
    try std.testing.expectEqual(@as(usize, 64), report_cases);
    try std.testing.expectEqual(@as(usize, 63), contiguous_cases);
}

test "exhaustive_promise_and_acceptance_transitions" {
    const prospective = [_]bool{ false, true, true };
    var promise_cases: usize = 0;
    for ([_]i32{ COLLECTING, CAST, ABORTED }) |state| {
        for ([_]i32{ 0, KIND_PROMISE, KIND_ACCEPTANCE }) |kind| {
            for ([_]i64{ -1, 0, 1, 2, 3 }) |sender| {
                for ([_]i64{ 4, 5 }) |era| {
                    for ([_]bool{ false, true }) |duplicate| {
                        for ([_]bool{ false, true }) |valid| {
                            var seen = [_]bool{ false, duplicate, false };
                            const before = seen;
                            const actual = admitPromise(
                                &seen,
                                &prospective,
                                2,
                                state,
                                5,
                                1,
                                kind,
                                sender,
                                era,
                                1,
                                valid,
                            );
                            var expected: i32 = UNCHANGED_STATE;
                            if (state != COLLECTING) {
                                expected = UNCHANGED_STATE;
                            } else if (kind != KIND_PROMISE) {
                                expected = UNCHANGED_KIND;
                            } else if (sender < 0 or sender > 2) {
                                expected = UNCHANGED_UNKNOWN_SENDER;
                            } else if (era != 5) {
                                expected = UNCHANGED_STALE_TARGET;
                            } else if (before[@intCast(sender)]) {
                                expected = UNCHANGED_DUPLICATE;
                            } else if (sender == 2) {
                                expected = UNCHANGED_LEADER;
                            } else if (!prospective[@intCast(sender)]) {
                                expected = UNCHANGED_NONMEMBER;
                            } else if (!valid) {
                                expected = UNCHANGED_REPORT;
                            } else {
                                expected = ADMITTED;
                            }
                            var changed = before;
                            if (expected == ADMITTED) changed[@intCast(sender)] = true;
                            std.testing.expectEqual(expected, actual) catch |err| {
                                std.debug.print("promise state={any} kind={any} sender={any} era={any} dup={any} valid={any}\n", .{ state, kind, sender, era, duplicate, valid });
                                return err;
                            };
                            try std.testing.expectEqualSlices(bool, &changed, &seen);
                            promise_cases += 1;
                        }
                    }
                }
            }
        }
    }
    var acceptance_cases: usize = 0;
    const members = [_]bool{ false, true, true };
    for ([_]i32{ 0, KIND_PROMISE, KIND_ACCEPTANCE }) |kind| {
        for ([_]i64{ -1, 0, 1, 2, 3 }) |sender| {
            for ([_]i64{ 4, 5 }) |era| {
                for ([_]i64{ 7, 8 }) |slot| {
                    for ([_]bool{ false, true }) |duplicate| {
                        for ([_]bool{ false, true }) |valid| {
                            var acceptors = [_]bool{ false, duplicate, false };
                            const before = acceptors;
                            const actual = admitAcceptance(
                                &acceptors,
                                &members,
                                7,
                                4,
                                0,
                                kind,
                                sender,
                                slot,
                                era,
                                0,
                                valid,
                            );
                            var expected: i32 = ADMITTED;
                            if (kind != KIND_ACCEPTANCE) {
                                expected = UNCHANGED_KIND;
                            } else if (sender < 0 or sender > 2) {
                                expected = UNCHANGED_UNKNOWN_SENDER;
                            } else if (era != 4) {
                                expected = UNCHANGED_STALE_TARGET;
                            } else if (slot != 7) {
                                expected = UNCHANGED_SLOT;
                            } else if (before[@intCast(sender)]) {
                                expected = UNCHANGED_DUPLICATE;
                            } else if (!members[@intCast(sender)]) {
                                expected = UNCHANGED_NONMEMBER;
                            } else if (!valid) {
                                expected = UNCHANGED_REPORT;
                            } else {
                                expected = ADMITTED;
                            }
                            var changed = before;
                            if (expected == ADMITTED) changed[@intCast(sender)] = true;
                            std.testing.expectEqual(expected, actual) catch |err| {
                                std.debug.print("acceptance kind={any} sender={any} era={any} slot={any} dup={any} valid={any}\n", .{ kind, sender, era, slot, duplicate, valid });
                                return err;
                            };
                            try std.testing.expectEqualSlices(bool, &changed, &acceptors);
                            acceptance_cases += 1;
                        }
                    }
                }
            }
        }
    }
    try std.testing.expectEqual(@as(usize, 360), promise_cases);
    try std.testing.expectEqual(@as(usize, 240), acceptance_cases);
}

test "malformed_surface_and_live_readiness_guards_are_refused" {
    const b = boundary();
    const bad_nodes = [_]i64{ 10, 10, 30 };
    try std.testing.expect(!validSurface(
        &bad_nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
    const short_weights = [_]i64{ 1, 1 };
    try std.testing.expect(!shortWeightsRefused(b, &short_weights));
    const out_of_range = [_]i64{ 1, 1, 3 };
    try std.testing.expect(!outOfRangeRefused(b, &out_of_range));
    const all_true = [_]bool{ true, true, true };
    try std.testing.expect(!validSurface(
        b.nodes,
        b.old_weights,
        b.new_weights,
        b.active_q,
        &all_true,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));

    const promises = [_]bool{ false, true, false };
    const acceptors = [_]bool{ false, false, false };
    for ([_]i32{ CAST, ABORTED }) |state| {
        try std.testing.expect(!readyCastRefused(b, &promises, &acceptors, state, false, true, true, b.suffix_boundary, false));
    }
    const guards = [_]struct { self_promised: bool, committed: bool, report: bool, frontier: i64, fence: bool }{
        .{ .self_promised = true, .committed = true, .report = true, .frontier = 7, .fence = false },
        .{ .self_promised = false, .committed = false, .report = true, .frontier = 7, .fence = false },
        .{ .self_promised = false, .committed = true, .report = false, .frontier = 7, .fence = false },
        .{ .self_promised = false, .committed = true, .report = true, .frontier = 6, .fence = false },
        .{ .self_promised = false, .committed = true, .report = true, .frontier = 7, .fence = true },
    };
    for (guards) |g| {
        try std.testing.expect(!readyCastRefused(b, &promises, &acceptors, COLLECTING, g.self_promised, g.committed, g.report, g.frontier, g.fence));
    }
}
