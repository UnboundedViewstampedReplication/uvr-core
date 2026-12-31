//! The UVR solver's reducer atom, scalar-array model: the Zig expression of
//! `UvrSolver.java` / the Verus mirror's reducer. Membership is parallel
//! arrays; the fold validates and applies each operation and returns the last
//! good configuration, the unconsumed suffix and the independent era, slot
//! and view counters.
//!
//! Arrays are heap-free in the proved sense: the fold allocates through a
//! caller-provided arena, exactly one slice per `join`/`leave`, mirroring the
//! Java `new long[]` at those sites.

const std = @import("std");

pub const Op = union(enum) {
    void_op,
    join: i64,
    increment: i64,
    decrement: i64,
    leave: i64,
    double_op,
    halve,
    nominate: struct { from: i64, offset: i64 },
};

pub const Config = struct {
    nodes: []const i64,
    weights: []const i64,
};

pub const Result = struct {
    config: Config,
    remaining: []const Op,
    consumed: usize,
    eras: i64,
    slots: i64,
    views: i64,
};

/// The first index of a node, or null when absent.
pub fn indexOf(nodes: []const i64, node: i64) ?usize {
    for (nodes, 0..) |at, i| {
        if (at == node) return i;
    }
    return null;
}

/// The weight a node votes with, or -1 when it is not a member.
pub fn weightOf(nodes: []const i64, weights: []const i64, node: i64) i64 {
    const at = indexOf(nodes, node) orelse return -1;
    return weights[at];
}

pub fn allAtMostOne(weights: []const i64) bool {
    for (weights) |w| {
        if (w > 1) return false;
    }
    return true;
}

pub fn allEven(weights: []const i64) bool {
    for (weights) |w| {
        if (@rem(w, 2) != 0) return false;
    }
    return true;
}

/// Whether one operation is legal against this configuration.
pub fn isLegal(nodes: []const i64, weights: []const i64, op: Op) bool {
    return switch (op) {
        .void_op => true,
        .join => |n| weightOf(nodes, weights, n) < 0,
        .increment => |n| blk: {
            const w = weightOf(nodes, weights, n);
            break :blk w >= 0 and w < 2;
        },
        .decrement => |n| weightOf(nodes, weights, n) > 0,
        .leave => |n| weightOf(nodes, weights, n) == 0,
        .double_op => allAtMostOne(weights),
        .halve => allEven(weights),
        .nominate => |nom| nom.from >= 0 and nom.offset > 0
            and nom.from <= 0xFFFFFFFF and nom.offset <= 0xFFFFFFFF - nom.from,
    };
}

/// The view movement of one operation: a Nominate's offset, zero otherwise.
pub fn viewAdvance(op: Op) i64 {
    return switch (op) {
        .nominate => |nom| nom.offset,
        else => 0,
    };
}

/// Whether an operation establishes an era.
pub fn advancesEra(op: Op) bool {
    return op != .nominate;
}

/// Whether an operation occupies a new slot. `carrier` records that the
/// immediately preceding consumed operation established a slot, so a
/// Nominate at this point is its co-located rider.
pub fn advancesSlot(op: Op, carrier: bool) bool {
    return op != .nominate or !carrier;
}

pub fn primaryNode(nodes: []const i64, weights: []const i64, view: i64) i64 {
    var count: i64 = 0;
    for (weights) |w| {
        if (w > 0) count += 1;
    }
    if (count == 0) return -1;
    const wanted: i64 = @rem(view, count);
    if (wanted < 0) return -1;
    var seen: i64 = 0;
    for (nodes, weights) |node, w| {
        if (w > 0) {
            if (seen == wanted) return node;
            seen += 1;
        }
    }
    return -1;
}

fn withWeightAt(arena: std.mem.Allocator, weights: []const i64, at: usize, w: i64) ![]i64 {
    const out = try arena.dupe(i64, weights);
    out[at] = w;
    return out;
}

fn appendNode(arena: std.mem.Allocator, xs: []const i64, x: i64) ![]i64 {
    var out = try arena.alloc(i64, xs.len + 1);
    @memcpy(out[0..xs.len], xs);
    out[xs.len] = x;
    return out;
}

fn removeAt(arena: std.mem.Allocator, xs: []const i64, at: usize) ![]i64 {
    const out = try arena.alloc(i64, xs.len - 1);
    @memcpy(out[0..at], xs[0..at]);
    @memcpy(out[at..], xs[at + 1 ..]);
    return out;
}

/// Apply one operation, legal by the caller's guard, returning the new
/// configuration.
pub fn applyOne(arena: std.mem.Allocator, c: Config, op: Op) !Config {
    return switch (op) {
        .void_op => c,
        .join => |n| Config{
            .nodes = try appendNode(arena, c.nodes, n),
            .weights = try appendNode(arena, c.weights, 0),
        },
        .increment => |n| blk: {
            const at = indexOf(c.nodes, n).?;
            break :blk Config{
                .nodes = c.nodes,
                .weights = try withWeightAt(arena, c.weights, at, c.weights[at] + 1),
            };
        },
        .decrement => |n| blk: {
            const at = indexOf(c.nodes, n).?;
            break :blk Config{
                .nodes = c.nodes,
                .weights = try withWeightAt(arena, c.weights, at, c.weights[at] - 1),
            };
        },
        .leave => |n| blk: {
            const at = indexOf(c.nodes, n) orelse break :blk c;
            break :blk Config{
                .nodes = try removeAt(arena, c.nodes, at),
                .weights = try removeAt(arena, c.weights, at),
            };
        },
        .double_op => blk: {
            const out = try arena.dupe(i64, c.weights);
            for (out) |*w| w.* *= 2;
            break :blk Config{ .nodes = c.nodes, .weights = out };
        },
        .halve => blk: {
            const out = try arena.dupe(i64, c.weights);
            for (out) |*w| w.* = @divTrunc(w.*, 2);
            break :blk Config{ .nodes = c.nodes, .weights = out };
        },
        .nominate => c,
    };
}

fn suffix(ops: []const Op, from: usize) []const Op {
    return ops[from..];
}

/// Gallery one: the indexed while.
pub fn reduceIndexed(arena: std.mem.Allocator, c0: Config, ops: []const Op) !Result {
    var nodes = c0.nodes;
    var weights = c0.weights;
    var i: usize = 0;
    var eras: i64 = 0;
    var slots: i64 = 0;
    var views: i64 = 0;
    var carrier = false;
    while (i < ops.len and isLegal(nodes, weights, ops[i])) {
        const next = try applyOne(arena, .{ .nodes = nodes, .weights = weights }, ops[i]);
        nodes = next.nodes;
        weights = next.weights;
        eras += if (advancesEra(ops[i])) 1 else 0;
        slots += if (advancesSlot(ops[i], carrier)) 1 else 0;
        views += viewAdvance(ops[i]);
        carrier = advancesEra(ops[i]);
        i += 1;
    }
    return Result{
        .config = .{ .nodes = nodes, .weights = weights },
        .remaining = suffix(ops, i),
        .consumed = i,
        .eras = eras,
        .slots = slots,
        .views = views,
    };
}

/// Gallery two: for-each with a stop flag.
pub fn reduceForEach(arena: std.mem.Allocator, c0: Config, ops: []const Op) !Result {
    var nodes = c0.nodes;
    var weights = c0.weights;
    var consumed: usize = 0;
    var eras: i64 = 0;
    var slots: i64 = 0;
    var views: i64 = 0;
    var stopped = false;
    var carrier = false;
    for (ops) |op| {
        if (stopped or !isLegal(nodes, weights, op)) {
            stopped = true;
            continue;
        }
        const next = try applyOne(arena, .{ .nodes = nodes, .weights = weights }, op);
        nodes = next.nodes;
        weights = next.weights;
        eras += if (advancesEra(op)) 1 else 0;
        slots += if (advancesSlot(op, carrier)) 1 else 0;
        views += viewAdvance(op);
        carrier = advancesEra(op);
        consumed += 1;
    }
    return Result{
        .config = .{ .nodes = nodes, .weights = weights },
        .remaining = suffix(ops, consumed),
        .consumed = consumed,
        .eras = eras,
        .slots = slots,
        .views = views,
    };
}

/// Gallery three: head/tail recursion, the literal foldLeft shape.
pub fn foldLeft(
    arena: std.mem.Allocator,
    c: Config,
    tail: []const Op,
    consumed: usize,
    eras: i64,
    slots: i64,
    views: i64,
    carrier: bool,
) !Result {
    if (tail.len == 0 or !isLegal(c.nodes, c.weights, tail[0])) {
        return Result{
            .config = c,
            .remaining = tail,
            .consumed = consumed,
            .eras = eras,
            .slots = slots,
            .views = views,
        };
    }
    const era_step: i64 = if (advancesEra(tail[0])) 1 else 0;
    const slot_step: i64 = if (advancesSlot(tail[0], carrier)) 1 else 0;
    return foldLeft(
        arena,
        try applyOne(arena, c, tail[0]),
        suffix(tail, 1),
        consumed + 1,
        eras + era_step,
        slots + slot_step,
        views + viewAdvance(tail[0]),
        advancesEra(tail[0]),
    );
}

pub fn reduceRecursive(arena: std.mem.Allocator, c0: Config, ops: []const Op) !Result {
    return foldLeft(arena, c0, ops, 0, 0, 0, 0, false);
}

// ---------------------------------------------------------------------------
// Parity tests: executable ports of the Verus reducer suite.
// ---------------------------------------------------------------------------

fn expectAllThree(arena: std.mem.Allocator, c0: Config, plan: []const Op) !Result {
    const indexed = try reduceIndexed(arena, c0, plan);
    const for_each = try reduceForEach(arena, c0, plan);
    const recursive = try reduceRecursive(arena, c0, plan);
    for ([_]Result{ for_each, recursive }) |other| {
        try std.testing.expectEqual(indexed.consumed, other.consumed);
        try std.testing.expectEqual(indexed.remaining.len, other.remaining.len);
        try std.testing.expectEqualSlices(i64, indexed.config.nodes, other.config.nodes);
        try std.testing.expectEqualSlices(i64, indexed.config.weights, other.config.weights);
        try std.testing.expectEqual(indexed.eras, other.eras);
        try std.testing.expectEqual(indexed.slots, other.slots);
        try std.testing.expectEqual(indexed.views, other.views);
    }
    return indexed;
}

test "replacement" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const plan = [_]Op{
        .{ .join = 4 },
        .{ .increment = 4 },
        .{ .decrement = 3 },
        .{ .leave = 3 },
    };
    const r = try expectAllThree(arena.allocator(), c0, &plan);
    try std.testing.expectEqual(@as(usize, 0), r.remaining.len);
    try std.testing.expectEqual(@as(usize, 4), r.consumed);
    try std.testing.expectEqualSlices(i64, &.{ 1, 2, 4 }, r.config.nodes);
    try std.testing.expectEqualSlices(i64, &.{ 1, 1, 1 }, r.config.weights);
    try std.testing.expectEqual(@as(i64, 4), r.eras);
    try std.testing.expectEqual(@as(i64, 4), r.slots);
    try std.testing.expectEqual(@as(i64, 0), r.views);
}

test "scaling" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const plan = [_]Op{ .double_op, .halve };
    const r = try expectAllThree(arena.allocator(), c0, &plan);
    try std.testing.expectEqual(@as(usize, 0), r.remaining.len);
    try std.testing.expectEqualSlices(i64, &.{ 1, 1, 1 }, r.config.weights);
}

test "bad_halve" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const plan = [_]Op{ .{ .increment = 1 }, .halve };
    const r = try expectAllThree(arena.allocator(), c0, &plan);
    try std.testing.expectEqual(@as(usize, 1), r.consumed);
    try std.testing.expectEqual(@as(usize, 1), r.remaining.len);
    try std.testing.expect(r.remaining[0] == .halve);
    try std.testing.expectEqualSlices(i64, &.{ 2, 1, 1 }, r.config.weights);
    try std.testing.expectEqual(@as(i64, 1), r.eras);
    try std.testing.expectEqual(@as(i64, 1), r.slots);
}

test "bad_double" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const plan = [_]Op{ .{ .increment = 1 }, .double_op };
    const r = try expectAllThree(arena.allocator(), c0, &plan);
    try std.testing.expectEqual(@as(usize, 1), r.consumed);
    try std.testing.expectEqual(@as(usize, 1), r.remaining.len);
    try std.testing.expect(r.remaining[0] == .double_op);
}

test "bad_first_operation" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const plan = [_]Op{.{ .leave = 1 }};
    const r = try expectAllThree(arena.allocator(), c0, &plan);
    try std.testing.expectEqual(@as(usize, 0), r.consumed);
    try std.testing.expectEqual(@as(usize, 1), r.remaining.len);
    try std.testing.expectEqualSlices(i64, &.{ 1, 1, 1 }, r.config.weights);
}

test "bad_join" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    const plan = [_]Op{.{ .join = 1 }};
    const r = try expectAllThree(arena.allocator(), c0, &plan);
    try std.testing.expectEqual(@as(usize, 0), r.consumed);
    try std.testing.expectEqual(@as(usize, 1), r.remaining.len);
}

test "standalone_nomination" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };
    for (0..3) |target_usize| {
        const target: i64 = @intCast(target_usize);
        var offset: i64 = @rem(target - 2 + 3, 3);
        if (offset == 0) offset = 3;
        const r = try expectAllThree(arena.allocator(), c0, &.{.{ .nominate = .{ .from = 20, .offset = offset } }});
        try std.testing.expectEqual(@as(usize, 1), r.consumed);
        try std.testing.expectEqual(@as(usize, 0), r.remaining.len);
        try std.testing.expectEqual(@as(i64, 0), r.eras);
        try std.testing.expectEqual(@as(i64, 1), r.slots);
        try std.testing.expectEqual(offset, r.views);
        try std.testing.expectEqual(target + 1, primaryNode(r.config.nodes, r.config.weights, 20 + r.views));
    }

    const twice = try expectAllThree(
        arena.allocator(),
        c0,
        &.{ .{ .nominate = .{ .from = 20, .offset = 1 } }, .{ .nominate = .{ .from = 21, .offset = 2 } } },
    );
    try std.testing.expectEqual(@as(usize, 2), twice.consumed);
    try std.testing.expectEqual(@as(usize, 0), twice.remaining.len);
    try std.testing.expectEqual(@as(i64, 0), twice.eras);
    try std.testing.expectEqual(@as(i64, 2), twice.slots);
    try std.testing.expectEqual(@as(i64, 3), twice.views);
}
