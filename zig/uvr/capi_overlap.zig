//! The runtime-overlap kernel's C ABI in Zig: the same eight entry points,
//! the same wire format (big-endian fixed-width scalars, u32-prefixed
//! little-width lists) and the same refusal mapping as `src/c-abi-overlap.rs`.
//! The shim holds no decision of its own: every outcome is the kernel's.

const std = @import("std");
const kernel = @import("overlap.zig");

pub const OK: i32 = kernel.ADMITTED;
pub const REFUSED: i32 = -1;
pub const MALFORMED: i32 = -2;
pub const TOO_SMALL: i32 = -3;

const Boundary = struct {
    nodes: []i64,
    old_weights: []i64,
    new_weights: []i64,
    active_q: []bool,
    prospective_q_prime: []bool,
    leader: usize,
    old_era: i64,
    old_view: i64,
    new_era: i64,
    new_view: i64,
    suffix_boundary: i64,
};

const RuntimeState = struct {
    seen_promise: []bool,
    prospective_q_prime: []const bool,
    leader: usize,
    state: i32,
    self_promised: bool,
    old_proposal_open: bool,
    current_era: i64,
    current_view: i64,
    target_era: i64,
    target_view: i64,
    suffix_boundary: i64,

    fn toKernel(self: *const RuntimeState) kernel.Runtime {
        return kernel.Runtime{
            .seen_promise = self.seen_promise,
            .prospective_q_prime = self.prospective_q_prime,
            .leader = self.leader,
            .state = self.state,
            .self_promised = self.self_promised,
            .current_era = self.current_era,
            .current_view = self.current_view,
            .target_era = self.target_era,
            .target_view = self.target_view,
            .suffix_boundary = self.suffix_boundary,
            .old_proposal_open = self.old_proposal_open,
        };
    }

    fn fromKernel(runtime: kernel.Runtime) RuntimeState {
        return .{
            .seen_promise = runtime.seen_promise,
            .prospective_q_prime = runtime.prospective_q_prime,
            .leader = runtime.leader,
            .state = runtime.state,
            .self_promised = runtime.self_promised,
            .old_proposal_open = runtime.old_proposal_open,
            .current_era = runtime.current_era,
            .current_view = runtime.current_view,
            .target_era = runtime.target_era,
            .target_view = runtime.target_view,
            .suffix_boundary = runtime.suffix_boundary,
        };
    }
};

const Cast = struct {
    boundary: Boundary,
    state: RuntimeState,
    acceptors: []bool,
    successor_committed: bool,
    valid_suffix_report: bool,
    pipeline_frontier: i64,
    superseding_fence: bool,
};

const Cursor = struct {
    bytes: []const u8,
    at: usize = 0,

    fn remaining(self: *const Cursor) usize {
        return self.bytes.len - self.at;
    }

    fn take(self: *Cursor, n: usize) ?[]const u8 {
        if (self.remaining() < n) return null;
        const out = self.bytes[self.at .. self.at + n];
        self.at += n;
        return out;
    }

    fn getU8(self: *Cursor) ?u8 {
        const b = self.take(1) orelse return null;
        return b[0];
    }

    fn getU32(self: *Cursor) ?u32 {
        const b = self.take(4) orelse return null;
        return std.mem.readInt(u32, b[0..4], .big);
    }

    fn getU64(self: *Cursor) ?u64 {
        const b = self.take(8) orelse return null;
        return std.mem.readInt(u64, b[0..8], .big);
    }

    fn boolean(self: *Cursor) ?bool {
        const b = self.getU8() orelse return null;
        return switch (b) {
            0x00 => false,
            0x01 => true,
            else => null,
        };
    }

    fn number(self: *Cursor) ?i64 {
        const v = self.getU64() orelse return null;
        if (v > 0x7FFF_FFFF_FFFF_FFFF) return null;
        return @intCast(v);
    }

    fn list(self: *Cursor, width: usize) ?usize {
        const len = self.getU32() orelse return null;
        if (len > self.remaining() / width) return null;
        return len;
    }

    fn flags(self: *Cursor, arena: std.mem.Allocator) ?[]bool {
        const len = self.list(1) orelse return null;
        const out = arena.alloc(bool, len) catch return null;
        for (out) |*flag| {
            flag.* = self.boolean() orelse return null;
        }
        return out;
    }

    fn numbers(self: *Cursor, arena: std.mem.Allocator) ?[]i64 {
        const len = self.list(8) orelse return null;
        const out = arena.alloc(i64, len) catch return null;
        for (out) |*value| {
            value.* = self.number() orelse return null;
        }
        return out;
    }

    fn finish(self: *const Cursor) bool {
        return self.remaining() == 0;
    }
};

const Writer = struct {
    bytes: std.ArrayList(u8),
    arena: std.mem.Allocator,

    fn put(self: *Writer, data: []const u8) void {
        self.bytes.appendSlice(data) catch @panic("allocation failure inside ABI answer encoding");
    }

    fn u8Byte(self: *Writer, value: u8) void {
        self.put(&[1]u8{value});
    }

    fn putU32(self: *Writer, value: u32) void {
        var b: [4]u8 = undefined;
        std.mem.writeInt(u32, &b, value, .big);
        self.put(&b);
    }

    fn putU64(self: *Writer, value: u64) void {
        var b: [8]u8 = undefined;
        std.mem.writeInt(u64, &b, value, .big);
        self.put(&b);
    }

    fn boolean(self: *Writer, value: bool) void {
        self.u8Byte(@intFromBool(value));
    }

    fn number(self: *Writer, value: i64) void {
        self.putU64(@intCast(value));
    }

    fn packFlags(self: *Writer, flags_: []const bool) void {
        self.putU32(@intCast(flags_.len));
        for (flags_) |flag| self.boolean(flag);
    }

    fn packNumbers(self: *Writer, values: []const i64) void {
        self.putU32(@intCast(values.len));
        for (values) |value| self.number(value);
    }

    fn packRuntime(self: *Writer, state: *const RuntimeState) void {
        self.packFlags(state.seen_promise);
        self.packFlags(state.prospective_q_prime);
        self.putU32(@intCast(state.leader));
        self.u8Byte(@intCast(@as(u8, @intCast(state.state))));
        self.boolean(state.self_promised);
        self.boolean(state.old_proposal_open);
        self.number(state.current_era);
        self.number(state.current_view);
        self.number(state.target_era);
        self.number(state.target_view);
        self.number(state.suffix_boundary);
    }
};

fn parseBoundary(cursor: *Cursor, arena: std.mem.Allocator) ?Boundary {
    const nodes = cursor.numbers(arena) orelse return null;
    const old_weights = cursor.numbers(arena) orelse return null;
    const new_weights = cursor.numbers(arena) orelse return null;
    const active_q = cursor.flags(arena) orelse return null;
    const prospective_q_prime = cursor.flags(arena) orelse return null;
    const leader = cursor.getU32() orelse return null;
    const old_era = cursor.number() orelse return null;
    const old_view = cursor.number() orelse return null;
    const new_era = cursor.number() orelse return null;
    const new_view = cursor.number() orelse return null;
    const suffix_boundary = cursor.number() orelse return null;
    const n = nodes.len;
    if (n == 0
        or old_weights.len != n
        or new_weights.len != n
        or active_q.len != n
        or prospective_q_prime.len != n
        or leader >= n
        or n >= std.math.maxInt(i32))
    {
        return null;
    }
    return Boundary{
        .nodes = nodes,
        .old_weights = old_weights,
        .new_weights = new_weights,
        .active_q = active_q,
        .prospective_q_prime = prospective_q_prime,
        .leader = leader,
        .old_era = old_era,
        .old_view = old_view,
        .new_era = new_era,
        .new_view = new_view,
        .suffix_boundary = suffix_boundary,
    };
}

fn parseRuntime(cursor: *Cursor, arena: std.mem.Allocator) ?RuntimeState {
    const seen_promise = cursor.flags(arena) orelse return null;
    const prospective_q_prime = cursor.flags(arena) orelse return null;
    const leader = cursor.getU32() orelse return null;
    const state = cursor.getU8() orelse return null;
    const self_promised = cursor.boolean() orelse return null;
    const old_proposal_open = cursor.boolean() orelse return null;
    const current_era = cursor.number() orelse return null;
    const current_view = cursor.number() orelse return null;
    const target_era = cursor.number() orelse return null;
    const target_view = cursor.number() orelse return null;
    const suffix_boundary = cursor.number() orelse return null;
    const n = seen_promise.len;
    if (n == 0
        or prospective_q_prime.len != n
        or leader >= n
        or state > 2
        or n >= std.math.maxInt(i32))
    {
        return null;
    }
    for (seen_promise, prospective_q_prime, 0..) |seen, member, i| {
        if (seen and (!member or i == leader)) return null;
    }
    return RuntimeState{
        .seen_promise = seen_promise,
        .prospective_q_prime = prospective_q_prime,
        .leader = leader,
        .state = state,
        .self_promised = self_promised,
        .old_proposal_open = old_proposal_open,
        .current_era = current_era,
        .current_view = current_view,
        .target_era = target_era,
        .target_view = target_view,
        .suffix_boundary = suffix_boundary,
    };
}

fn parseCast(cursor: *Cursor, arena: std.mem.Allocator) ?Cast {
    const boundary = parseBoundary(cursor, arena) orelse return null;
    const state = parseRuntime(cursor, arena) orelse return null;
    const acceptors = cursor.flags(arena) orelse return null;
    const successor_committed = cursor.boolean() orelse return null;
    const valid_suffix_report = cursor.boolean() orelse return null;
    const pipeline_frontier = cursor.number() orelse return null;
    const superseding_fence = cursor.boolean() orelse return null;
    if (state.prospective_q_prime.len != boundary.nodes.len) return null;
    if (state.seen_promise.len != acceptors.len) return null;
    if (!kernel.weightsInRange(boundary.old_weights, boundary.new_weights)) return null;
    return Cast{
        .boundary = boundary,
        .state = state,
        .acceptors = acceptors,
        .successor_committed = successor_committed,
        .valid_suffix_report = valid_suffix_report,
        .pipeline_frontier = pipeline_frontier,
        .superseding_fence = superseding_fence,
    };
}

// The per-call driver: decode, decide, encode. The caller owns both buffers.
const Outcome = union(enum) {
    answer: []const u8,
    refused: i32,
    malformed,
};

fn serve(
    arena: std.mem.Allocator,
    req: []const u8,
    out: [*]u8,
    out_cap: usize,
    out_len: *usize,
    comptime body: fn (arena: std.mem.Allocator, cursor: *Cursor) anyerror!Outcome,
) i32 {
    var cursor = Cursor{ .bytes = req };
    const answer = body(arena, &cursor) catch return MALFORMED;
    const bytes = switch (answer) {
        .answer => |b| b,
        .refused => |code| return code,
        .malformed => return MALFORMED,
    };
    if (!cursor.finish()) return MALFORMED;
    if (bytes.len > out_cap) return TOO_SMALL;
    @memcpy(out[0..bytes.len], bytes);
    out_len.* = bytes.len;
    return OK;
}

fn openBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    const boundary = parseBoundary(cursor, arena) orelse return .malformed;
    if (!kernel.validSurface(
        boundary.nodes,
        boundary.old_weights,
        boundary.new_weights,
        boundary.active_q,
        boundary.prospective_q_prime,
        boundary.leader,
        boundary.old_era,
        boundary.old_view,
        boundary.new_era,
        boundary.new_view,
        boundary.suffix_boundary,
    )) {
        return .{ .refused = REFUSED };
    }
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    const fresh = kernel.Runtime.init(
        try arena.alloc(bool, boundary.nodes.len),
        boundary.prospective_q_prime,
        boundary.leader,
        boundary.old_era,
        boundary.old_view,
        boundary.new_era,
        boundary.new_view,
        boundary.suffix_boundary,
    );
    for (fresh.seen_promise) |*flag| flag.* = false;
    writer.packRuntime(&RuntimeState.fromKernel(fresh));
    return .{ .answer = writer.bytes.items };
}

fn promiseBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    var state = parseRuntime(cursor, arena) orelse return .malformed;
    const kind = cursor.getU8() orelse return .malformed;
    const sender = cursor.getU32() orelse return .malformed;
    const era = cursor.number() orelse return .malformed;
    const view = cursor.number() orelse return .malformed;
    const valid = cursor.boolean() orelse return .malformed;
    const outcome = kernel.admitPromise(
        state.seen_promise,
        state.prospective_q_prime,
        state.leader,
        state.state,
        state.target_era,
        state.target_view,
        kind,
        sender,
        era,
        view,
        valid,
    );
    if (outcome != OK) return .{ .refused = outcome };
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.packRuntime(&state);
    return .{ .answer = writer.bytes.items };
}

fn acceptanceBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    const acceptors = cursor.flags(arena) orelse return .malformed;
    const members = cursor.flags(arena) orelse return .malformed;
    if (acceptors.len != members.len) return error.Malformed;
    for (acceptors, members) |a, m| {
        if (a and !m) return error.Malformed;
    }
    const slot = cursor.number() orelse return .malformed;
    const ballot_era = cursor.number() orelse return .malformed;
    const ballot_view = cursor.number() orelse return .malformed;
    const kind = cursor.getU8() orelse return .malformed;
    const sender = cursor.getU32() orelse return .malformed;
    const message_slot = cursor.number() orelse return .malformed;
    const message_era = cursor.number() orelse return .malformed;
    const message_view = cursor.number() orelse return .malformed;
    const valid = cursor.boolean() orelse return .malformed;
    const outcome = kernel.admitAcceptance(
        acceptors,
        members,
        slot,
        ballot_era,
        ballot_view,
        kind,
        sender,
        message_slot,
        message_era,
        message_view,
        valid,
    );
    if (outcome != OK) return .{ .refused = outcome };
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.packFlags(acceptors);
    return .{ .answer = writer.bytes.items };
}

fn readyBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    const cast = parseCast(cursor, arena) orelse return .malformed;
    const k = cast.state.toKernel();
    const ready = k.state == kernel.COLLECTING
        and !k.self_promised
        and cast.successor_committed
        and cast.valid_suffix_report
        and cast.pipeline_frontier == k.suffix_boundary
        and !cast.superseding_fence
        and kernel.validPaperPivot(cast.boundary.nodes, cast.boundary.old_weights, cast.boundary.new_weights, cast.boundary.active_q, k.prospective_q_prime, k.leader, cast.boundary.old_era, cast.boundary.old_view, k.target_era, k.target_view, k.suffix_boundary)
        and kernel.promisesCoverProspective(k.seen_promise, k.prospective_q_prime, k.leader);
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.boolean(ready);
    return .{ .answer = writer.bytes.items };
}

fn castBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    var cast = parseCast(cursor, arena) orelse return .malformed;
    var k = cast.state.toKernel();
    if (!k.cast(
        cast.boundary.nodes,
        cast.boundary.old_weights,
        cast.boundary.new_weights,
        cast.boundary.active_q,
        cast.boundary.old_era,
        cast.boundary.old_view,
        cast.successor_committed,
        cast.valid_suffix_report,
        cast.pipeline_frontier,
        cast.superseding_fence,
    )) {
        return .{ .refused = REFUSED };
    }
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.packRuntime(&RuntimeState.fromKernel(k));
    return .{ .answer = writer.bytes.items };
}

fn abortBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    var state = parseRuntime(cursor, arena) orelse return .malformed;
    if (state.state != kernel.COLLECTING or state.self_promised or !state.old_proposal_open) {
        return .{ .refused = REFUSED };
    }
    var k = state.toKernel();
    k.abort();
    state = RuntimeState.fromKernel(k);
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.packRuntime(&state);
    return .{ .answer = writer.bytes.items };
}

fn guardsBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    const state = parseRuntime(cursor, arena) orelse return .malformed;
    const ballot_era = cursor.number() orelse return .malformed;
    const ballot_view = cursor.number() orelse return .malformed;
    const k = state.toKernel();
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.boolean(k.mayEmitOldProposal());
    writer.boolean(k.mayAcceptAtLeader(ballot_era, ballot_view));
    writer.boolean(k.self_promised and kernel.promisesCoverProspective(k.seen_promise, k.prospective_q_prime, k.leader));
    return .{ .answer = writer.bytes.items };
}

fn installBody(arena: std.mem.Allocator, cursor: *Cursor) !Outcome {
    const state = parseRuntime(cursor, arena) orelse return .malformed;
    const slots = cursor.numbers(arena) orelse return .malformed;
    const eras = cursor.numbers(arena) orelse return .malformed;
    const views = cursor.numbers(arena) orelse return .malformed;
    const values = cursor.numbers(arena) orelse return .malformed;
    if (slots.len != eras.len or slots.len != views.len or slots.len != values.len) {
        return error.Malformed;
    }
    const slot = cursor.number() orelse return .malformed;
    const slot_era = cursor.number() orelse return .malformed;
    const value = cursor.number() orelse return .malformed;
    const k = state.toKernel();
    const may = k.state == kernel.CAST
        and k.self_promised
        and kernel.promisesCoverProspective(k.seen_promise, k.prospective_q_prime, k.leader)
        and kernel.validSuffixReports(slots, eras, views, values, k.suffix_boundary, k.target_era, k.target_view)
        and k.target_era <= slot_era and slot_era <= k.target_era + 1
        and kernel.reportPermitsValue(slots, eras, views, values, slot, value);
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.boolean(may);
    return .{ .answer = writer.bytes.items };
}

pub fn overlapOpen(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, openBody);
}

pub fn overlapPromise(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, promiseBody);
}

pub fn overlapAcceptance(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, acceptanceBody);
}

pub fn overlapReady(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, readyBody);
}

pub fn overlapCast(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, castBody);
}

pub fn overlapAbort(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, abortBody);
}

pub fn overlapGuards(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, guardsBody);
}

pub fn overlapInstall(arena: std.mem.Allocator, req: []const u8, out: [*]u8, out_cap: usize, out_len: *usize) i32 {
    return serve(arena, req, out, out_cap, out_len, installBody);
}

// ---------------------------------------------------------------------------
// Cross-implementation parity: the Zig ABI answers the same wire requests the
// Rust C ABI tests (tests/overlap_c_abi.rs) construct, byte for byte. The
// requests here are built by the same encoding the Rust shim's tests use.
// ---------------------------------------------------------------------------

fn flagsPack(arena: std.mem.Allocator, flags_: []const bool) ![]u8 {
    var writer = Writer{ .bytes = std.ArrayList(u8).init(arena), .arena = arena };
    writer.packFlags(flags_);
    return .{ .answer = writer.bytes.items };
}

test "open accepts the Java example boundary and answers a fresh runtime" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();

    var out: [256]u8 = undefined;
    var out_len: usize = 0;

    // The Java example: nodes [10,20,30], unit weights, active {0,1},
    // prospective {1,2}, leader 2, old era 4 view 0, new era 5 view 1, boundary 7.
    var open_req = std.ArrayList(u8).init(a);
    try appendNumbers(a, &open_req, &.{ 10, 20, 30 });
    try appendNumbers(a, &open_req, &.{ 1, 1, 1 });
    try appendNumbers(a, &open_req, &.{ 0, 1, 2 });
    try appendList1(a, &open_req, &.{ true, false, true });
    try appendList1(a, &open_req, &.{ false, true, true });
    try open_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    try appendNumber(a, &open_req, 4);
    try appendNumber(a, &open_req, 0);
    try appendNumber(a, &open_req, 5);
    try appendNumber(a, &open_req, 1);
    try appendNumber(a, &open_req, 7);

    const status = overlapOpen(a, open_req.items, &out, out.len, &out_len);
    try std.testing.expectEqual(OK, status);
    // The fresh runtime: empty seen, prospective, leader 2, state 0,
    // false false, counters 4 0 5 1 7.
    var expected = std.ArrayList(u8).init(a);
    try appendList1(a, &expected, &.{ false, false, false });
    try appendList1(a, &expected, &.{ false, true, true });
    try expected.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    try expected.append(0); // state = COLLECTING
    try expected.append(0); // self_promised = false
    try expected.append(1); // old_proposal_open = true
    try appendNumber(a, &expected, 4);
    try appendNumber(a, &expected, 0);
    try appendNumber(a, &expected, 5);
    try appendNumber(a, &expected, 1);
    try appendNumber(a, &expected, 7);
    try std.testing.expectEqualSlices(u8, expected.items, out[0..out_len]);
}

fn buildRuntimeReq(arena: std.mem.Allocator) !std.ArrayList(u8) {
    var req = std.ArrayList(u8).init(arena);
    try appendList1(arena, &req, &.{ false, false, false });
    try appendList1(arena, &req, &.{ false, true, true });
    try req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    try req.append(0); // state = COLLECTING
    try req.append(0); // self_promised = false
    try req.append(1); // old_proposal_open = true
    try appendNumber(arena, &req, 4);
    try appendNumber(arena, &req, 0);
    try appendNumber(arena, &req, 5);
    try appendNumber(arena, &req, 1);
    try appendNumber(arena, &req, 7);
    return req;
}

fn appendList1(arena: std.mem.Allocator, list: *std.ArrayList(u8), flags_: []const bool) !void {
    var b: [4]u8 = undefined;
    std.mem.writeInt(u32, &b, @intCast(flags_.len), .big);
    try list.appendSlice(&b);
    for (flags_) |flag| {
        try list.append(@intFromBool(flag));
    }
    _ = arena;
}

fn appendNumbers(arena: std.mem.Allocator, list: *std.ArrayList(u8), values: []const i64) !void {
    var b: [4]u8 = undefined;
    std.mem.writeInt(u32, &b, @intCast(values.len), .big);
    try list.appendSlice(&b);
    for (values) |value| {
        try appendNumber(arena, list, value);
    }
}

fn appendNumber(arena: std.mem.Allocator, list: *std.ArrayList(u8), value: i64) !void {
    var b: [8]u8 = undefined;
    std.mem.writeInt(u64, &b, @intCast(value), .big);
    try list.appendSlice(&b);
    _ = arena;
}

test "promise admits, duplicates refuse, cast transition runs" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();
    var out: [512]u8 = undefined;
    var out_len: usize = 0;

    var req = try buildRuntimeReq(a);
    // kind=1 promise, sender=1, era=5 view=1 valid=true
    try req.append(1);
    try req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try appendNumber(a, &req, 5);
    try appendNumber(a, &req, 1);
    try req.append(1);
    try std.testing.expectEqual(OK, overlapPromise(a, req.items, &out, out.len, &out_len));

    // Duplicate: a request whose seen[1] is already set refines to the
    // duplicate refusal (3).
    var dup_req = std.ArrayList(u8).init(a);
    try appendList1(a, &dup_req, &.{ false, true, false });
    try appendList1(a, &dup_req, &.{ false, true, true });
    try dup_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    try dup_req.append(0);
    try dup_req.append(0);
    try dup_req.append(1);
    try appendNumber(a, &dup_req, 4);
    try appendNumber(a, &dup_req, 0);
    try appendNumber(a, &dup_req, 5);
    try appendNumber(a, &dup_req, 1);
    try appendNumber(a, &dup_req, 7);
    try dup_req.append(1);
    try dup_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try appendNumber(a, &dup_req, 5);
    try appendNumber(a, &dup_req, 1);
    try dup_req.append(1);
    var out_len2: usize = 0;
    try std.testing.expectEqual(@as(i32, 3), overlapPromise(a, dup_req.items, &out, out.len, &out_len2));

    // Cast: boundary + runtime(after promise) + acceptors + guards.
    var cast_req = std.ArrayList(u8).init(a);
    try appendNumbers(a, &cast_req, &.{ 10, 20, 30 });
    try appendNumbers(a, &cast_req, &.{ 1, 1, 1 });
    try appendNumbers(a, &cast_req, &.{ 0, 1, 2 });
    try appendList1(a, &cast_req, &.{ true, false, true });
    try appendList1(a, &cast_req, &.{ false, true, true });
    try cast_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    try appendNumber(a, &cast_req, 4);
    try appendNumber(a, &cast_req, 0);
    try appendNumber(a, &cast_req, 5);
    try appendNumber(a, &cast_req, 1);
    try appendNumber(a, &cast_req, 7);
    // The cast request carries the promise call's answered runtime, exactly
    // as the Rust host would: the answer of uvr_overlap_promise is the
    // updated runtime state.
    try cast_req.appendSlice(out[0..out_len]);
    try appendList1(a, &cast_req, &.{ false, false, false });
    try cast_req.append(1); // successor committed
    try cast_req.append(1); // valid suffix report
    try appendNumber(a, &cast_req, 7);
    try cast_req.append(0); // no superseding fence
    var cast_len: usize = 0;
    try std.testing.expectEqual(OK, overlapCast(a, cast_req.items, &out, out.len, &cast_len));
    // State byte in the answer is 1 (CAST).
    // Byte layout of the answer runtime: seen list prefix+flags (7),
    // prospective list (7), leader (4) — then the state byte at offset 18.
    try std.testing.expectEqual(@as(u8, 1), out[18]);
}
