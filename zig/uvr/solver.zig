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
const solver_cabi = @import("solver_cabi.zig");

pub const Op = union(enum) {
    void_op,
    join: u128,
    increment: u128,
    decrement: u128,
    leave: u128,
    double_op,
    halve,
    nominate: struct { from: i64, offset: i64 },
};

pub const Config = struct {
    nodes: []const u128,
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
pub fn indexOf(nodes: []const u128, node: u128) ?usize {
    for (nodes, 0..) |at, i| {
        if (at == node) return i;
    }
    return null;
}

/// The weight a node votes with, or -1 when it is not a member.
pub fn weightOf(nodes: []const u128, weights: []const i64, node: u128) i64 {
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
pub fn isLegal(nodes: []const u128, weights: []const i64, op: Op) bool {
    return switch (op) {
        .void_op => true,
        .join => |n| weightOf(nodes, weights, n) < 0,
        .increment => |n| blk: {
            const w = weightOf(nodes, weights, n);
            break :blk w >= 0 and w < 2;
        },
        .decrement => |n| blk: {
            if (weightOf(nodes, weights, n) <= 0) break :blk false;
            // A decrement that would take the total weight to zero is
            // refused, exactly as the configuration model refuses it.
            var total: i64 = 0;
            for (weights) |weight| total += weight;
            break :blk total != 1;
        },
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

pub fn primaryNode(nodes: []const u128, weights: []const i64, view: i64) ?u128 {
    var count: i64 = 0;
    for (weights) |w| {
        if (w > 0) count += 1;
    }
    if (count == 0) return null;
    const wanted: i64 = @rem(view, count);
    if (wanted < 0) return null;
    var seen: i64 = 0;
    for (nodes, weights) |node, w| {
        if (w > 0) {
            if (seen == wanted) return node;
            seen += 1;
        }
    }
    return null;
}

fn withWeightAt(arena: std.mem.Allocator, weights: []const i64, at: usize, w: i64) ![]i64 {
    const out = try arena.dupe(i64, weights);
    out[at] = w;
    return out;
}

fn appendNode(arena: std.mem.Allocator, xs: []const u128, x: u128) ![]u128 {
    var out = try arena.alloc(u128, xs.len + 1);
    @memcpy(out[0..xs.len], xs);
    out[xs.len] = x;
    return out;
}

fn appendWeight(arena: std.mem.Allocator, xs: []const i64, x: i64) ![]i64 {
    const out = try arena.alloc(i64, xs.len + 1);
    @memcpy(out[0..xs.len], xs);
    out[xs.len] = x;
    return out;
}

fn removeAt(arena: std.mem.Allocator, xs: []const u128, at: usize) ![]u128 {
    const out = try arena.alloc(u128, xs.len - 1);
    @memcpy(out[0..at], xs[0..at]);
    @memcpy(out[at..], xs[at + 1 ..]);
    return out;
}

fn removeWeight(arena: std.mem.Allocator, xs: []const i64, at: usize) ![]i64 {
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
            .weights = try appendWeight(arena, c.weights, 0),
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
                .weights = try removeWeight(arena, c.weights, at),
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
    while (i < ops.len and isLegal(nodes, weights, ops[i])) {
        const next = try applyOne(arena, .{ .nodes = nodes, .weights = weights }, ops[i]);
        nodes = next.nodes;
        weights = next.weights;
        eras += if (advancesEra(ops[i])) 1 else 0;
        slots += 1;
        views += viewAdvance(ops[i]);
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
    for (ops) |op| {
        if (stopped or !isLegal(nodes, weights, op)) {
            stopped = true;
            continue;
        }
        const next = try applyOne(arena, .{ .nodes = nodes, .weights = weights }, op);
        nodes = next.nodes;
        weights = next.weights;
        eras += if (advancesEra(op)) 1 else 0;
        slots += 1;
        views += viewAdvance(op);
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
    return foldLeft(
        arena,
        try applyOne(arena, c, tail[0]),
        suffix(tail, 1),
        consumed + 1,
        eras + era_step,
        slots + 1,
        views + viewAdvance(tail[0]),
    );
}

pub fn reduceRecursive(arena: std.mem.Allocator, c0: Config, ops: []const Op) !Result {
    return foldLeft(arena, c0, ops, 0, 0, 0, 0);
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
        try std.testing.expectEqualSlices(u128, indexed.config.nodes, other.config.nodes);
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
    try std.testing.expectEqualSlices(u128, &.{ 1, 2, 4 }, r.config.nodes);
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
        try std.testing.expectEqual(@as(?u128, @intCast(target + 1)), primaryNode(r.config.nodes, r.config.weights, 20 + r.views));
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

test "128-bit identities survive reduction and primary selection" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const high: u128 = @as(u128, 1) << 100;
    const c = Config{ .nodes = &.{ high, high + 1 }, .weights = &.{ 1, 1 } };
    const operations = [_]Op{.{ .increment = high + 1 }};
    const reduced = try reduceIndexed(arena.allocator(), c, &operations);
    try std.testing.expectEqualSlices(u128, &.{ high, high + 1 }, reduced.config.nodes);
    try std.testing.expectEqual(@as(i64, 2), weightOf(reduced.config.nodes, reduced.config.weights, high + 1));
    try std.testing.expectEqual(@as(?u128, high + 1), primaryNode(reduced.config.nodes, reduced.config.weights, 1));
}

// ---------------------------------------------------------------------------
// The native fold family against the standalone C ABI fold.
// ---------------------------------------------------------------------------

/// One step of the C ABI fold's response: the slot, era and view its
/// operation established, plus the operation bytes the response echoes.
const WireStep = struct {
    slot: u64,
    era: u32,
    view: u32,
    raw: []const u8,
};

/// The exact counters a native fold must report for one plan.
const FoldExpectation = struct {
    consumed: usize,
    eras: i64,
    slots: i64,
    views: i64,
};

fn putBig(comptime T: type, bytes: *std.ArrayList(u8), value: T) !void {
    var buf: [@sizeOf(T)]u8 = undefined;
    std.mem.writeInt(T, &buf, value, .big);
    try bytes.appendSlice(&buf);
}

fn appendMember(bytes: *std.ArrayList(u8), node: u128, weight: u32) !void {
    try putBig(u128, bytes, 9);
    try putBig(u128, bytes, node);
    try putBig(u32, bytes, weight);
}

/// The C ABI wire encoding of one operation. `join` names an insertion
/// position the native `Op` does not carry, so the parity inputs use the
/// position-free operations only.
fn appendWireOp(bytes: *std.ArrayList(u8), op: Op) !void {
    switch (op) {
        .void_op => try bytes.append(1),
        .increment => |n| {
            try bytes.append(3);
            try putBig(u128, bytes, n);
        },
        .decrement => |n| {
            try bytes.append(4);
            try putBig(u128, bytes, n);
        },
        .double_op => try bytes.append(5),
        .halve => try bytes.append(6),
        .leave => |n| {
            try bytes.append(8);
            try putBig(u128, bytes, n);
        },
        .nominate => |nom| {
            try bytes.append(10);
            try putBig(u32, bytes, @intCast(nom.from));
            try putBig(u32, bytes, @intCast(nom.offset));
        },
        .join => return error.JoinHasNoWirePosition,
    }
}

fn encodeOp(arena: std.mem.Allocator, op: Op) ![]const u8 {
    var bytes = std.ArrayList(u8).init(arena);
    try appendWireOp(&bytes, op);
    return bytes.items;
}

const CabiRun = struct {
    status: i32,
    steps: []const WireStep,
};

/// Fold one plan through the standalone C ABI fold and parse its steps.
fn runCabiFold(
    arena: std.mem.Allocator,
    c0: Config,
    start_era: u32,
    start_view: u32,
    start_slot: u64,
    ops: []const Op,
) !CabiRun {
    var request = std.ArrayList(u8).init(arena);
    try putBig(u32, &request, start_era);
    try putBig(u32, &request, start_view);
    try putBig(u64, &request, start_slot);
    try putBig(u32, &request, 1);
    try putBig(u32, &request, @intCast(c0.nodes.len));
    for (c0.nodes, c0.weights) |node, weight| {
        try appendMember(&request, node, @intCast(weight));
    }
    try putBig(u32, &request, @intCast(ops.len));
    for (ops) |op| try appendWireOp(&request, op);

    const out = try arena.alloc(u8, 1024);
    var out_len: usize = 0;
    const status = solver_cabi.foldCall(arena, request.items, out.ptr, out.len, &out_len);
    if (status != solver_cabi.OK) return .{ .status = status, .steps = &.{} };

    const steps = try arena.alloc(WireStep, ops.len);
    try std.testing.expectEqual(@as(u32, @intCast(ops.len)), std.mem.readInt(u32, out[0..4], .big));
    var at: usize = 4;
    for (ops, 0..) |op, i| {
        const raw = try encodeOp(arena, op);
        steps[i] = .{
            .slot = std.mem.readInt(u64, out[at..][0..8], .big),
            .era = std.mem.readInt(u32, out[at + 8 ..][0..4], .big),
            .view = std.mem.readInt(u32, out[at + 12 ..][0..4], .big),
            .raw = out[at + 20 ..][0..raw.len],
        };
        try std.testing.expectEqual(@as(u32, 1), std.mem.readInt(u32, out[at + 16 ..][0..4], .big));
        at += 20 + raw.len;
    }
    try std.testing.expectEqual(out_len, at);
    return .{ .status = status, .steps = steps };
}

/// Fold one plan through all three native styles and through the standalone
/// C ABI fold over the same input, asserting the exact native counters and
/// the per-step standalone law (every operation owns the next slot; only a
/// nomination moves the view; only an establishing operation moves the era).
fn expectStandaloneParity(
    arena: std.mem.Allocator,
    c0: Config,
    start_era: u32,
    start_view: u32,
    start_slot: u64,
    ops: []const Op,
    expected: FoldExpectation,
) !Result {
    const native = try expectAllThree(arena, c0, ops);
    try std.testing.expectEqual(expected.consumed, native.consumed);
    try std.testing.expectEqual(expected.eras, native.eras);
    try std.testing.expectEqual(expected.slots, native.slots);
    try std.testing.expectEqual(expected.views, native.views);

    const run = try runCabiFold(arena, c0, start_era, start_view, start_slot, ops);
    if (native.consumed != ops.len) {
        // The C ABI refuses a whole request at its first illegal operation.
        try std.testing.expectEqual(solver_cabi.REFUSED, run.status);
        return native;
    }
    try std.testing.expectEqual(solver_cabi.OK, run.status);
    try std.testing.expectEqual(ops.len, run.steps.len);

    var want_slot: u64 = start_slot;
    var want_era: u32 = start_era;
    var want_view: u32 = start_view;
    for (ops, 0..) |op, i| {
        const step = run.steps[i];
        want_slot += 1;
        if (op == .nominate) {
            want_view += @intCast(op.nominate.offset);
        } else {
            want_era += 1;
        }
        try std.testing.expectEqual(want_slot, step.slot);
        try std.testing.expectEqual(want_era, step.era);
        try std.testing.expectEqual(want_view, step.view);
        try std.testing.expectEqualSlices(u8, try encodeOp(arena, op), step.raw);
    }
    const last = run.steps[ops.len - 1];
    try std.testing.expectEqual(start_slot + @as(u64, @intCast(native.slots)), last.slot);
    try std.testing.expectEqual(start_era + @as(u32, @intCast(native.eras)), last.era);
    try std.testing.expectEqual(start_view + @as(u32, @intCast(native.views)), last.view);
    return native;
}

test "the native fold family folds standalone nominations like the C ABI fold" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();
    const c0 = Config{ .nodes = &.{ 1, 2, 3 }, .weights = &.{ 1, 1, 1 } };

    // A nomination alone takes its own first slot.
    _ = try expectStandaloneParity(a, c0, 8, 5, 10, &.{.{ .nominate = .{ .from = 5, .offset = 2 } }}, .{
        .consumed = 1,
        .eras = 0,
        .slots = 1,
        .views = 2,
    });

    // A nomination between establishing operations takes its own slot too.
    _ = try expectStandaloneParity(a, c0, 8, 5, 10, &.{
        .{ .increment = 1 },
        .{ .nominate = .{ .from = 5, .offset = 3 } },
        .{ .decrement = 2 },
    }, .{
        .consumed = 3,
        .eras = 2,
        .slots = 3,
        .views = 3,
    });

    // A nomination last takes its own slot.
    _ = try expectStandaloneParity(a, c0, 8, 5, 10, &.{
        .{ .increment = 1 },
        .{ .decrement = 2 },
        .{ .nominate = .{ .from = 5, .offset = 1 } },
    }, .{
        .consumed = 3,
        .eras = 2,
        .slots = 3,
        .views = 1,
    });

    // Two nominations take two slots.
    _ = try expectStandaloneParity(a, c0, 8, 5, 10, &.{
        .{ .nominate = .{ .from = 5, .offset = 1 } },
        .{ .nominate = .{ .from = 5, .offset = 2 } },
    }, .{
        .consumed = 2,
        .eras = 0,
        .slots = 2,
        .views = 3,
    });

    // A nomination followed by establishing operations: three slots, three
    // operations, one era move each for the establishing pair.
    _ = try expectStandaloneParity(a, c0, 8, 5, 10, &.{
        .{ .nominate = .{ .from = 5, .offset = 2 } },
        .{ .increment = 1 },
        .{ .decrement = 2 },
    }, .{
        .consumed = 3,
        .eras = 2,
        .slots = 3,
        .views = 2,
    });
}

test "the native fold refuses a decrement that would take the total weight to zero" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();
    const c0 = Config{ .nodes = &.{1}, .weights = &.{1} };
    const refused = try expectStandaloneParity(a, c0, 8, 5, 10, &.{.{ .decrement = 1 }}, .{
        .consumed = 0,
        .eras = 0,
        .slots = 0,
        .views = 0,
    });
    try std.testing.expectEqual(@as(usize, 1), refused.remaining.len);
    try std.testing.expect(refused.remaining[0] == .decrement);
}
