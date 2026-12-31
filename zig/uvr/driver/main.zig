//! Differential driver: runs the Java-example choreography against the Zig
//! ABI and writes one line per step, `status_hex answer_hex`, to stdout.
//! The parity test drives this binary and the Rust library over the same
//! choreography and compares the lines.
const std = @import("std");
const abi = @import("capi");

pub fn main() !void {
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    const alloc = gpa.allocator();
    var arena = std.heap.ArenaAllocator.init(alloc);
    defer arena.deinit();
    const a = arena.allocator();
    const stdout = std.io.getStdOut().writer();

    var out: [1 << 16]u8 = undefined;
    var out_len: usize = 0;

    // Step 1: open the Java-example boundary.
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
    const s1 = abi.overlapOpen(a, open_req.items, &out, out.len, &out_len);
    try printStep(stdout, s1, out[0..out_len]);

    // Step 2..: promise from sender 1, duplicate promise, readiness, cast,
    // guards, the refused duplicate promise, abort, install.
    const runtime_state = try a.dupe(u8, out[0..out_len]);

    var promise_req = std.ArrayList(u8).init(a);
    try promise_req.appendSlice(runtime_state);
    try promise_req.append(1);
    try promise_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try appendNumber(a, &promise_req, 5);
    try appendNumber(a, &promise_req, 1);
    try promise_req.append(1);
    const s2 = abi.overlapPromise(a, promise_req.items, &out, out.len, &out_len);
    try printStep(stdout, s2, out[0..out_len]);
    const promised = try a.dupe(u8, out[0..out_len]);

    // Duplicate promise refusal: same promise bytes against the updated state.
    var dup_req = std.ArrayList(u8).init(a);
    try dup_req.appendSlice(promised);
    try dup_req.append(1);
    try dup_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 1)));
    try appendNumber(a, &dup_req, 5);
    try appendNumber(a, &dup_req, 1);
    try dup_req.append(1);
    const s_dup = abi.overlapPromise(a, dup_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_dup, out[0..out_len]);

    // Cast request: boundary + promised runtime + guards.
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
    try cast_req.appendSlice(promised);
    try appendList1(a, &cast_req, &.{ false, false, false });
    try cast_req.append(1);
    try cast_req.append(1);
    try appendNumber(a, &cast_req, 7);
    try cast_req.append(0);
    const s_ready = abi.overlapReady(a, cast_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_ready, out[0..out_len]);
    const s_cast = abi.overlapCast(a, cast_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_cast, out[0..out_len]);
    const casted = try a.dupe(u8, out[0..out_len]);

    // Guards against the cast runtime with ballot era 5 view 1.
    var guards_req = std.ArrayList(u8).init(a);
    try guards_req.appendSlice(casted);
    try appendNumber(a, &guards_req, 5);
    try appendNumber(a, &guards_req, 1);
    const s_guards = abi.overlapGuards(a, guards_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_guards, out[0..out_len]);

    // An abort against the cast runtime is refused (state CAST).
    var abort_req = std.ArrayList(u8).init(a);
    try abort_req.appendSlice(casted);
    const s_abort = abi.overlapAbort(a, abort_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_abort, out[0..out_len]);

    // Install (may propose) with the cast runtime and the reports from the
    // Verus example: slots [7,7,8], eras [3,4,4], views [0,0,1],
    // values [100,200,300], slot 7, slot era 5, value 200.
    var install_req = std.ArrayList(u8).init(a);
    try install_req.appendSlice(casted);
    try appendNumbers(a, &install_req, &.{ 7, 7, 8 });
    try appendNumbers(a, &install_req, &.{ 3, 4, 4 });
    try appendNumbers(a, &install_req, &.{ 0, 0, 1 });
    try appendNumbers(a, &install_req, &.{ 100, 200, 300 });
    try appendNumber(a, &install_req, 7);
    try appendNumber(a, &install_req, 5);
    try appendNumber(a, &install_req, 200);
    const s_install = abi.overlapInstall(a, install_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_install, out[0..out_len]);

    // An acceptance admission over the members [T,T,T] from sender 2 at slot 7.
    var accept_req = std.ArrayList(u8).init(a);
    try appendList1(a, &accept_req, &.{ false, false, false });
    try appendList1(a, &accept_req, &.{ true, true, true });
    try appendNumber(a, &accept_req, 7);
    try appendNumber(a, &accept_req, 4);
    try appendNumber(a, &accept_req, 0);
    try accept_req.append(2); // KIND_ACCEPTANCE
    try accept_req.appendSlice(&std.mem.toBytes(std.mem.nativeToBig(u32, 2)));
    try appendNumber(a, &accept_req, 7);
    try appendNumber(a, &accept_req, 4);
    try appendNumber(a, &accept_req, 0);
    try accept_req.append(1);
    const s_accept = abi.overlapAcceptance(a, accept_req.items, &out, out.len, &out_len);
    try printStep(stdout, s_accept, out[0..out_len]);
}

fn printStep(stdout: std.fs.File.Writer, status: i32, answer: []const u8) !void {
    try stdout.print("{x} ", .{@as(u32, @bitCast(status))});
    if (status != 0) {
        // The Rust deliver maps every error to an empty answer.
        try stdout.print("\n", .{});
        return;
    }
    for (answer) |b| try stdout.print("{x:0>2}", .{b});
    try stdout.print("\n", .{});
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
