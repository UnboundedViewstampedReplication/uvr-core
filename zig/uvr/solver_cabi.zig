//! The Reducer's stateless wire ABI (`include/uvr.h`, `docs/solver-c-abi.md`).
//! Each request is decoded into the operation algebra, folded into slots, and
//! encoded into caller-owned bytes. No state survives a call.

const std = @import("std");

const MAX_MEMBERS: usize = 16;
pub const OK: i32 = 0;
pub const NO_PLAN: i32 = 1;
pub const MALFORMED: i32 = 2;
pub const REFUSED: i32 = 3;
pub const TOO_SMALL: i32 = 4;
pub const PANICKED: i32 = 5;

const Member = struct {
    system: u128,
    node: u128,
    weight: u32,
};

const Config = struct {
    era: u32,
    members: []const Member,
};

const Operation = union(enum) {
    void_op,
    init: []const Member,
    increment: u128,
    decrement: u128,
    double_op,
    halve,
    join: struct { system: u128, node: u128, position: u32 },
    leave: u128,
    batch: []const Operation,
    nominate: struct { from: u32, offset: u32 },
};

const ParsedOperation = struct {
    value: Operation,
    raw: []const u8,
};

fn parseMember(reader: anytype) error{Malformed}!Member {
    const system = try reader.take(u128);
    const node = try reader.take(u128);
    const weight = try reader.take(u32);
    if (system == 0) return error.Malformed;
    return .{ .system = system, .node = node, .weight = weight };
}

// `Reader` uses the allocator only while parsing variable-length fields.
// Keeping it on the reader makes every allocation belong to this call's arena.
const AllocReader = struct {
    bytes: []const u8,
    bytes_allocator: std.mem.Allocator,
    at: usize = 0,

    fn take(self: *AllocReader, comptime T: type) error{Malformed}!T {
        const width = @sizeOf(T);
        if (self.at > self.bytes.len or width > self.bytes.len - self.at) return error.Malformed;
        const part = self.bytes[self.at .. self.at + width];
        self.at += width;
        return std.mem.readInt(T, part[0..width], .big);
    }

    fn count(self: *AllocReader, minimum_item_bytes: usize, maximum: u32) error{Malformed}!usize {
        const value = try self.take(u32);
        if (value > maximum) return error.Malformed;
        const remaining = self.bytes.len - self.at;
        if (minimum_item_bytes != 0 and @as(usize, value) > remaining / minimum_item_bytes) {
            return error.Malformed;
        }
        return @intCast(value);
    }
};

fn parseConfiguration(reader: *AllocReader) !Config {
    const era = try reader.take(u32);
    const count = try reader.count(36, @intCast(MAX_MEMBERS));
    const members = try reader.bytes_allocator.alloc(Member, count);
    var weight_total: u64 = 0;
    for (members, 0..) |*member, i| {
        member.* = try parseMember(reader);
        if (member.weight > 2) return error.Malformed;
        for (members[0..i]) |prior| {
            if (prior.node == member.node) return error.Malformed;
        }
        weight_total += @as(u64, member.weight);
    }
    if (era == 0) {
        if (count != 0) return error.Malformed;
    } else if (count == 0 or weight_total == 0) {
        return error.Malformed;
    }
    return .{ .era = era, .members = members };
}

// The parser carries no nesting cap: as in the Rust wire codec, every batch
// level parses and the fold itself refuses a nested batch.
fn parseOperation(reader: *AllocReader) !ParsedOperation {
    const start = reader.at;
    const tag = try reader.take(u8);
    const operation: Operation = switch (tag) {
        1 => .void_op,
        2 => blk: {
            const count = try reader.count(36, std.math.maxInt(u32));
            const members = try reader.bytes_allocator.alloc(Member, count);
            for (members) |*member| member.* = try parseMember(reader);
            break :blk .{ .init = members };
        },
        3 => .{ .increment = try reader.take(u128) },
        4 => .{ .decrement = try reader.take(u128) },
        5 => .double_op,
        6 => .halve,
        7 => blk: {
            const system = try reader.take(u128);
            const node = try reader.take(u128);
            const position = try reader.take(u32);
            if (system == 0) return error.Malformed;
            break :blk .{ .join = .{ .system = system, .node = node, .position = position } };
        },
        8 => .{ .leave = try reader.take(u128) },
        9 => blk: {
            const count = try reader.count(1, std.math.maxInt(u32));
            const operations = try reader.bytes_allocator.alloc(Operation, count);
            for (operations) |*item| item.* = (try parseOperation(reader)).value;
            break :blk .{ .batch = operations };
        },
        10 => .{ .nominate = .{
            .from = try reader.take(u32),
            .offset = try reader.take(u32),
        } },
        else => return error.Malformed,
    };
    return .{ .value = operation, .raw = reader.bytes[start..reader.at] };
}

fn indexOf(members: []const Member, node: u128) ?usize {
    for (members, 0..) |member, i| if (member.node == node) return i;
    return null;
}

fn total(members: []const Member) u64 {
    var out: u64 = 0;
    for (members) |member| out += member.weight;
    return out;
}

fn copied(arena: std.mem.Allocator, config: Config) ![]Member {
    return try arena.dupe(Member, config.members);
}

fn applyInEra(arena: std.mem.Allocator, config: Config, op: Operation) !Config {
    switch (op) {
        .increment => |node| {
            const at = indexOf(config.members, node) orelse return error.Refused;
            if (config.members[at].weight >= 2) return error.Refused;
            const members = try copied(arena, config);
            members[at].weight += 1;
            return .{ .era = config.era, .members = members };
        },
        .decrement => |node| {
            const at = indexOf(config.members, node) orelse return error.Refused;
            if (config.members[at].weight == 0 or total(config.members) == 1) return error.Refused;
            const members = try copied(arena, config);
            members[at].weight -= 1;
            return .{ .era = config.era, .members = members };
        },
        .double_op => {
            for (config.members) |member| if (member.weight > 1) return error.Refused;
            const members = try copied(arena, config);
            for (members) |*member| member.weight *= 2;
            return .{ .era = config.era, .members = members };
        },
        .halve => {
            for (config.members) |member| if (member.weight % 2 != 0) return error.Refused;
            const members = try copied(arena, config);
            for (members) |*member| member.weight /= 2;
            return .{ .era = config.era, .members = members };
        },
        .join => |join| {
            if (indexOf(config.members, join.node) != null or config.members.len >= MAX_MEMBERS
                or @as(usize, join.position) > config.members.len or join.system == 0) return error.Refused;
            const at: usize = @intCast(join.position);
            const members = try arena.alloc(Member, config.members.len + 1);
            @memcpy(members[0..at], config.members[0..at]);
            members[at] = .{ .system = join.system, .node = join.node, .weight = 0 };
            @memcpy(members[at + 1 ..], config.members[at..]);
            return .{ .era = config.era, .members = members };
        },
        .leave => |node| {
            const at = indexOf(config.members, node) orelse return error.Refused;
            if (config.members[at].weight != 0) return error.Refused;
            const members = try arena.alloc(Member, config.members.len - 1);
            @memcpy(members[0..at], config.members[0..at]);
            @memcpy(members[at..], config.members[at + 1 ..]);
            if (members.len == 0) return error.Refused;
            return .{ .era = config.era, .members = members };
        },
        .nominate => |nom| {
            if (config.members.len == 0 or nom.offset == 0) return error.Refused;
            return config;
        },
        .void_op, .init, .batch => return error.Refused,
    }
}

fn apply(arena: std.mem.Allocator, config: Config, op: Operation, slot: u64) !Config {
    switch (op) {
        .void_op => {
            if (config.era != 0 or config.members.len != 0 or slot != 1) return error.Refused;
            return config;
        },
        .init => |members| {
            if (config.era != 0 or config.members.len != 0 or slot != 2
                or members.len == 0 or members.len > MAX_MEMBERS) {
                return error.Refused;
            }
            for (members, 0..) |member, i| {
                for (members[0..i]) |prior| if (prior.node == member.node) return error.Refused;
                if (member.weight > 2 or member.weight != 1) return error.Refused;
            }
            return .{ .era = 1, .members = try arena.dupe(Member, members) };
        },
        .nominate => return applyInEra(arena, config, op),
        .batch => |ops| {
            if (ops.len == 0) return error.Refused;
            var has_scaling = false;
            for (ops) |inner| switch (inner) {
                .void_op, .init, .batch, .nominate => return error.Refused,
                .double_op, .halve => has_scaling = true,
                else => {},
            };
            if (has_scaling and (ops.len != 1 or
                (ops[0] != .double_op and ops[0] != .halve))) return error.Refused;
            var current = config;
            for (ops) |inner| current = try applyInEra(arena, current, inner);
            if (!has_scaling and massMoved(config.members, current.members) > 1) return error.Refused;
            if (config.era == std.math.maxInt(u32)) return error.Refused;
            current.era = config.era + 1;
            return current;
        },
        else => {
            var current = try applyInEra(arena, config, op);
            if (config.era == std.math.maxInt(u32)) return error.Refused;
            current.era = config.era + 1;
            return current;
        },
    }
}

fn massMoved(before: []const Member, after: []const Member) u64 {
    var moved: u64 = 0;
    for (before) |member| {
        const next = if (indexOf(after, member.node)) |at| after[at].weight else 0;
        const distance = if (member.weight > next) member.weight - next else next - member.weight;
        moved += @as(u64, distance);
    }
    for (after) |member| {
        if (indexOf(before, member.node) == null) moved += @as(u64, member.weight);
    }
    return moved;
}

const Step = struct {
    slot: u64,
    era: u32,
    view: u32,
    raw_operation: []const u8,
};

fn writeU32(bytes: *std.ArrayList(u8), value: u32) !void {
    var buf: [4]u8 = undefined;
    std.mem.writeInt(u32, &buf, value, .big);
    try bytes.appendSlice(&buf);
}

fn writeU64(bytes: *std.ArrayList(u8), value: u64) !void {
    var buf: [8]u8 = undefined;
    std.mem.writeInt(u64, &buf, value, .big);
    try bytes.appendSlice(&buf);
}

fn fold(arena: std.mem.Allocator, request: []const u8) ![]u8 {
    var reader = AllocReader{ .bytes = request, .bytes_allocator = arena };
    var era = try reader.take(u32);
    var view = try reader.take(u32);
    var slot = try reader.take(u64);
    var config = try parseConfiguration(&reader);
    const count = try reader.count(1, std.math.maxInt(u32));
    const operations = try arena.alloc(ParsedOperation, count);
    for (operations) |*operation| operation.* = try parseOperation(&reader);
    if (reader.at != request.len) return error.Malformed;

    const steps = try arena.alloc(Step, operations.len);
    for (operations, 0..) |operation, i| {
        slot = std.math.add(u64, slot, 1) catch return error.Refused;
        config = try apply(arena, config, operation.value, slot);
        if (operation.value == .nominate) {
            const offset = operation.value.nominate.offset;
            view = std.math.add(u32, view, offset) catch return error.Refused;
        } else {
            era = std.math.add(u32, era, 1) catch return error.Refused;
        }
        steps[i] = .{ .slot = slot, .era = era, .view = view, .raw_operation = operation.raw };
    }

    var output = std.ArrayList(u8).init(arena);
    if (steps.len > std.math.maxInt(u32)) return error.Refused;
    try writeU32(&output, @intCast(steps.len));
    for (steps) |step| {
        try writeU64(&output, step.slot);
        try writeU32(&output, step.era);
        try writeU32(&output, step.view);
        try writeU32(&output, 1);
        try output.appendSlice(step.raw_operation);
    }
    return output.items;
}

pub fn foldCall(
    arena: std.mem.Allocator,
    request: []const u8,
    out: [*]u8,
    out_cap: usize,
    out_len: *usize,
) i32 {
    out_len.* = 0;
    const response = fold(arena, request) catch |err| return switch (err) {
        error.Malformed => MALFORMED,
        error.Refused => REFUSED,
        else => PANICKED,
    };
    out_len.* = response.len;
    if (out_cap < response.len) return TOO_SMALL;
    if (response.len != 0) @memcpy(out[0..response.len], response);
    return OK;
}

test "fold decodes the planner wire shape and emits one step per operation" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();
    var request = std.ArrayList(u8).init(a);
    try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u64, 2)));
    try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 3)));
    for ([_]u128{ 1, 2, 3 }) |node| {
        try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u128, 9)));
        try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u128, node)));
        try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    }
    try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    for ([_]u128{ 2, 1 }) |node| {
        try request.append(if (node == 2) 3 else 4);
        try request.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u128, node)));
    }
    var out: [256]u8 = undefined;
    var out_len: usize = 0;
    try std.testing.expectEqual(OK, foldCall(a, request.items, &out, out.len, &out_len));
    try std.testing.expect(out_len > 4);
}
