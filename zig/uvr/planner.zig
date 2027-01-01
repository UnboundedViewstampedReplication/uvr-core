//! The bounded planner: the Zig expression of UvrPlanner / the Verus mirror's
//! planner module. Each goal has its exhaustive finite candidate space; the
//! reducer is the only legality oracle and every certificate is a
//! fully-consumed plan whose final view satisfies the goal predicate.

const std = @import("std");
const solver = @import("solver.zig");

const Op = solver.Op;
const Config = solver.Config;

pub const MAX_VIEW: i64 = 0xFFFF_FFFF;

pub const Goal = union(enum) {
    add: u128,
    remove: u128,
    move_leader: u128,
    replace: struct { out: u128, inc: u128, leader: u128 },
};

pub const Result = struct {
    start: Config,
    start_view: i64,
    goal: Goal,
    operations: []const Op,
    reduction: solver.Result,
    goal_satisfied: bool,
};

pub fn weight(nodes: []const u128, weights: []const i64, node: u128) i64 {
    return solver.weightOf(nodes, weights, node);
}

pub fn primary(nodes: []const u128, weights: []const i64, view: i64) ?u128 {
    return solver.primaryNode(nodes, weights, view);
}

pub fn inReducerDomain(c: Config) bool {
    if (c.nodes.len != c.weights.len) return false;
    for (c.weights) |w| {
        if (w < 0 or w > 2) return false;
    }
    return true;
}

pub fn goalMet(
    start_nodes: []const u128,
    start_weights: []const i64,
    start_view: i64,
    goal: Goal,
    end_nodes: []const u128,
    end_weights: []const i64,
    final_view: i64,
) bool {
    return switch (goal) {
        .add => |n| weight(end_nodes, end_weights, n) == 1,
        .remove => |n| weight(end_nodes, end_weights, n) == -1,
        .move_leader => |n| final_view > start_view and primary(end_nodes, end_weights, final_view) == n,
        .replace => |g| blk: {
            const old_weight = weight(start_nodes, start_weights, g.out);
            break :blk old_weight >= 0
                and weight(end_nodes, end_weights, g.out) == -1
                and weight(end_nodes, end_weights, g.inc) == old_weight
                and final_view > start_view
                and primary(end_nodes, end_weights, final_view) == g.leader;
        },
    };
}

/// Validate one candidate. Only a fully consumed, goal-reaching candidate
/// with bounded counter movement is returned as a certificate. The reducer
/// report is retained for both acceptance and refusal.
pub fn validate(arena: std.mem.Allocator, c0: Config, start_view: i64, goal: Goal, candidate: []const Op) !Result {
    const start = Config{ .nodes = c0.nodes, .weights = c0.weights };
    const reduction = try solver.reduceIndexed(arena, c0, candidate);
    const refusable = candidate.len == 0
        or reduction.remaining.len != 0
        or reduction.consumed != candidate.len
        or reduction.eras < 0
        or reduction.eras > candidate.len
        or reduction.slots < 0
        or reduction.slots > candidate.len
        or reduction.views < 0
        or reduction.views > MAX_VIEW - start_view;
    if (refusable or !inReducerDomain(reduction.config)) {
        return Result{
            .start = start,
            .start_view = start_view,
            .goal = goal,
            .operations = &.{},
            .reduction = reduction,
            .goal_satisfied = false,
        };
    }
    if (!goalMet(
        c0.nodes,
        c0.weights,
        start_view,
        goal,
        reduction.config.nodes,
        reduction.config.weights,
        start_view + reduction.views,
    )) {
        return Result{
            .start = start,
            .start_view = start_view,
            .goal = goal,
            .operations = &.{},
            .reduction = reduction,
            .goal_satisfied = false,
        };
    }
    return Result{
        .start = start,
        .start_view = start_view,
        .goal = goal,
        .operations = try arena.dupe(Op, candidate),
        .reduction = reduction,
        .goal_satisfied = true,
    };
}

fn withNomination(
    arena: std.mem.Allocator,
    prefix: []const Op,
    from: i64,
    offset: i64,
) ![]const Op {
    const candidate = try arena.alloc(Op, prefix.len + 1);
    @memcpy(candidate[0..prefix.len], prefix);
    candidate[prefix.len] = .{ .nominate = .{ .from = from, .offset = offset } };
    return candidate;
}

/// Exhaust the positive nomination offsets through one possible final voter
/// cycle, or through the remaining u32 view domain when smaller. The same
/// search serves MoveLeader (empty prefix) and Replace (the membership
/// prefix), and every generated candidate goes through validate.
pub fn searchNomination(
    arena: std.mem.Allocator,
    c0: Config,
    start_view: i64,
    goal: Goal,
    prefix: []const Op,
) !Result {
    const voter_bound: i64 = @as(i64, @intCast(c0.nodes.len)) + 1;
    const view_bound = MAX_VIEW - start_view;
    const max_offset = if (voter_bound < view_bound) voter_bound else view_bound;
    if (max_offset == 0) {
        return validate(arena, c0, start_view, goal, try withNomination(arena, prefix, start_view, 1));
    }
    var offset: i64 = 1;
    var result = try validate(arena, c0, start_view, goal, try withNomination(arena, prefix, start_view, offset));
    while (result.operations.len == 0 and offset < max_offset) {
        offset += 1;
        result = try validate(arena, c0, start_view, goal, try withNomination(arena, prefix, start_view, offset));
    }
    return result;
}

/// Construct and validate a plan. Add has one canonical candidate. Remove
/// exhausts zero/one/two decrements before Leave. Replace exhausts the
/// corresponding add-then-remove prefixes, each with its leader rider last.
pub fn plan(arena: std.mem.Allocator, c0: Config, start_view: i64, goal: Goal) !Result {
    return switch (goal) {
        .add => |n| try validate(arena, c0, start_view, goal, &.{ .{ .join = n }, .{ .increment = n } }),
        .remove => |n| blk: {
            const zero = try validate(arena, c0, start_view, goal, &.{.{ .leave = n }});
            if (zero.operations.len != 0) break :blk zero;
            const one = try validate(arena, c0, start_view, goal, &.{ .{ .decrement = n }, .{ .leave = n } });
            if (one.operations.len != 0) break :blk one;
            break :blk try validate(arena, c0, start_view, goal, &.{
                .{ .decrement = n },
                .{ .decrement = n },
                .{ .leave = n },
            });
        },
        .move_leader => try searchNomination(arena, c0, start_view, goal, &.{}),
        .replace => |g| blk: {
            const zero = try searchNomination(arena, c0, start_view, goal, &.{ .{ .join = g.inc }, .{ .leave = g.out } });
            if (zero.operations.len != 0) break :blk zero;
            const one = try searchNomination(arena, c0, start_view, goal, &.{
                .{ .join = g.inc },
                .{ .increment = g.inc },
                .{ .decrement = g.out },
                .{ .leave = g.out },
            });
            if (one.operations.len != 0) break :blk one;
            break :blk try searchNomination(arena, c0, start_view, goal, &.{
                .{ .join = g.inc },
                .{ .increment = g.inc },
                .{ .increment = g.inc },
                .{ .decrement = g.out },
                .{ .decrement = g.out },
                .{ .leave = g.out },
            });
        },
    };
}

// ---------------------------------------------------------------------------
// Parity tests: executable ports of the Verus planner suite.
// ---------------------------------------------------------------------------

fn replayAllThree(arena: std.mem.Allocator, c0: Config, certificate: Result, expected_eras: i64, expected_slots: i64, expected_views: i64) !solver.Result {
    const ops = certificate.operations;
    try std.testing.expect(ops.len != 0);
    try std.testing.expect(certificate.goal_satisfied);
    const indexed = try solver.reduceIndexed(arena, c0, ops);
    const for_each = try solver.reduceForEach(arena, c0, ops);
    const recursive = try solver.reduceRecursive(arena, c0, ops);
    for ([_]solver.Result{ for_each, recursive }) |other| {
        try std.testing.expectEqual(indexed.consumed, other.consumed);
        try std.testing.expectEqual(indexed.remaining.len, other.remaining.len);
        try std.testing.expectEqualSlices(u128, indexed.config.nodes, other.config.nodes);
        try std.testing.expectEqualSlices(i64, indexed.config.weights, other.config.weights);
        try std.testing.expectEqual(indexed.eras, other.eras);
        try std.testing.expectEqual(indexed.slots, other.slots);
        try std.testing.expectEqual(indexed.views, other.views);
    }
    try std.testing.expectEqual(@as(usize, 0), indexed.remaining.len);
    try std.testing.expectEqual(ops.len, indexed.consumed);
    try std.testing.expectEqual(expected_eras, indexed.eras);
    try std.testing.expectEqual(expected_slots, indexed.slots);
    try std.testing.expectEqual(expected_views, indexed.views);
    const witness = certificate.reduction;
    try std.testing.expectEqual(@as(usize, 0), witness.remaining.len);
    try std.testing.expectEqual(ops.len, witness.consumed);
    try std.testing.expectEqual(expected_eras, witness.eras);
    try std.testing.expectEqual(expected_slots, witness.slots);
    try std.testing.expectEqual(expected_views, witness.views);
    try std.testing.expectEqualSlices(u128, indexed.config.nodes, witness.config.nodes);
    try std.testing.expectEqualSlices(i64, indexed.config.weights, witness.config.weights);
    return indexed;
}

test "add_node" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const certificate = try plan(arena.allocator(), c0, 0, .{ .add = 4 });
    try std.testing.expectEqual(@as(usize, 2), certificate.operations.len);
    try std.testing.expect(certificate.operations[0] == .join);
    try std.testing.expect(certificate.operations[1] == .increment);
    const reduced = try replayAllThree(arena.allocator(), c0, certificate, 2, 2, 0);
    try std.testing.expectEqualSlices(u128, &.{ 1, 2, 3, 4 }, reduced.config.nodes);
    try std.testing.expectEqualSlices(i64, &.{ 1, 1, 1, 1 }, reduced.config.weights);
}

test "remove_node" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 2, 0 } };
    const certificate = try plan(arena.allocator(), c0, 0, .{ .remove = 2 });
    try std.testing.expectEqual(@as(usize, 3), certificate.operations.len);
    const reduced = try replayAllThree(arena.allocator(), c0, certificate, 3, 3, 0);
    try std.testing.expectEqualSlices(u128, &.{ 1, 3 }, reduced.config.nodes);
    try std.testing.expectEqualSlices(i64, &.{ 1, 0 }, reduced.config.weights);
}

test "move_leader" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const certificate = try plan(arena.allocator(), c0, 20, .{ .move_leader = 2 });
    try std.testing.expectEqual(@as(usize, 1), certificate.operations.len);
    const nom = certificate.operations[0].nominate;
    try std.testing.expectEqual(@as(i64, 20), nom.from);
    try std.testing.expectEqual(@as(i64, 2), nom.offset);
    const reduced = try replayAllThree(arena.allocator(), c0, certificate, 0, 1, 2);
    try std.testing.expectEqual(@as(?u128, 2), solver.primaryNode(reduced.config.nodes, reduced.config.weights, 20 + reduced.views));
}

test "replacement" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 2, 1 } };
    const certificate = try plan(arena.allocator(), c0, 0, .{ .replace = .{ .out = 2, .inc = 4, .leader = 4 } });
    try std.testing.expectEqual(@as(usize, 7), certificate.operations.len);
    try std.testing.expect(certificate.operations[0] == .join);
    try std.testing.expect(certificate.operations[5] == .leave);
    try std.testing.expect(certificate.operations[6] == .nominate);
    const rider = certificate.operations[6].nominate;
    try std.testing.expectEqual(@as(i64, 0), rider.from);
    try std.testing.expectEqual(@as(i64, 2), rider.offset);
    const reduced = try replayAllThree(arena.allocator(), c0, certificate, 6, 7, 2);
    try std.testing.expectEqualSlices(u128, &.{ 1, 3, 4 }, reduced.config.nodes);
    try std.testing.expectEqualSlices(i64, &.{ 1, 1, 2 }, reduced.config.weights);
    try std.testing.expectEqual(@as(?u128, 4), solver.primaryNode(reduced.config.nodes, reduced.config.weights, reduced.views));
}

test "no_legal_plan" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const refusal = try plan(arena.allocator(), c0, 0, .{ .remove = 99 });
    try std.testing.expectEqual(@as(usize, 0), refusal.operations.len);
    try std.testing.expect(!refusal.goal_satisfied);
    try std.testing.expectEqual(@as(usize, 0), refusal.reduction.consumed);
    try std.testing.expectEqual(@as(usize, 3), refusal.reduction.remaining.len);
    try std.testing.expectEqual(@as(i64, 0), refusal.reduction.eras);
    try std.testing.expectEqual(@as(i64, 0), refusal.reduction.slots);
    try std.testing.expectEqual(@as(i64, 0), refusal.reduction.views);
}

test "bad_candidate" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const candidate = [_]Op{ .{ .decrement = 3 }, .{ .leave = 3 }, .{ .join = 1 } };
    const refusal = try validate(arena.allocator(), c0, 0, .{ .remove = 3 }, &candidate);
    try std.testing.expectEqual(@as(usize, 0), refusal.operations.len);
    try std.testing.expect(!refusal.goal_satisfied);
    try std.testing.expectEqual(@as(usize, 2), refusal.reduction.consumed);
    try std.testing.expectEqual(@as(usize, 1), refusal.reduction.remaining.len);
    try std.testing.expect(refusal.reduction.remaining[0] == .join);
    try std.testing.expectEqualSlices(u128, &.{ 1, 2 }, refusal.reduction.config.nodes);
    try std.testing.expectEqual(@as(i64, 2), refusal.reduction.eras);
    try std.testing.expectEqual(@as(i64, 2), refusal.reduction.slots);
    try std.testing.expectEqual(@as(i64, 0), refusal.reduction.views);
}

fn checkPlanInvariant(
    arena: std.mem.Allocator,
    c: Config,
    start_view: i64,
    goal: Goal,
) !void {
    const result = try plan(arena, c, start_view, goal);
    if (result.operations.len == 0) {
        try std.testing.expect(!result.goal_satisfied);
        return;
    }

    try std.testing.expect(result.goal_satisfied);
    try std.testing.expectEqual(@as(usize, 0), result.reduction.remaining.len);
    try std.testing.expectEqual(result.operations.len, result.reduction.consumed);
    try std.testing.expect(inReducerDomain(result.reduction.config));
    try std.testing.expect(goalMet(
        c.nodes,
        c.weights,
        start_view,
        goal,
        result.reduction.config.nodes,
        result.reduction.config.weights,
        start_view + result.reduction.views,
    ));
}

test "exhaustive bounded planner goal closure" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();

    // Every ordered configuration of one to three identities with weights
    // in {0,1,2}, excluding the quorum-impossible all-zero configurations.
    // Each of the four intent families is run over every member identity and
    // the absent identity 4. Every returned certificate must reduce fully,
    // stay in the reducer domain and satisfy its stated goal.
    for (1..4) |count_usize| {
        var nodes_storage: [3]u128 = .{ 1, 2, 3 };
        const nodes = nodes_storage[0..count_usize];
        const configurations: usize = std.math.pow(usize, 3, count_usize);
        for (0..configurations) |code| {
            var weights_storage: [3]i64 = .{ 0, 0, 0 };
            var digits = code;
            var has_voter = false;
            for (0..count_usize) |i| {
                const member_weight: i64 = @intCast(digits % 3);
                digits /= 3;
                weights_storage[i] = member_weight;
                has_voter = has_voter or member_weight > 0;
            }
            if (!has_voter) continue;
            const c = Config{ .nodes = nodes, .weights = weights_storage[0..count_usize] };

            try checkPlanInvariant(a, c, 0, .{ .add = 4 });
            for (1..count_usize + 1) |member| {
                try checkPlanInvariant(a, c, 0, .{ .remove = @intCast(member) });
                for (1..5) |leader| {
                    try checkPlanInvariant(a, c, 0, .{ .replace = .{
                        .out = @intCast(member),
                        .inc = 4,
                        .leader = @intCast(leader),
                    } });
                }
            }
            for (1..5) |leader| {
                try checkPlanInvariant(a, c, 0, .{ .move_leader = @intCast(leader) });
            }
        }
    }
}
