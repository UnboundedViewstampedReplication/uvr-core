//! Export the runtime-overlap kernel as the same stateless C buffer ABI as
//! `include/uvr.h`. The host owns input and output buffers; each call owns a
//! short-lived arena and retains no pointer or state.

const std = @import("std");
const overlap = @import("capi_overlap.zig");
const solver_cabi = @import("solver_cabi.zig");

const Call = *const fn (
    std.mem.Allocator,
    []const u8,
    [*]u8,
    usize,
    *usize,
) i32;

// Each family numbers its own statuses: the runtime-overlap shim answers
// -2 for a null request pointer, the solver family answers its own
// MALFORMED. The null check is shared; the number is the call's.
fn dispatch(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
    comptime malformed: i32,
    comptime call: Call,
) i32 {
    var local_len: usize = 0;
    const written = out_len orelse &local_len;
    written.* = 0;

    const input = if (req_len == 0)
        &.{}
    else blk: {
        const ptr = req orelse return malformed;
        break :blk ptr[0..req_len];
    };

    var empty_output: [1]u8 = undefined;
    const output = out orelse empty_output[0..].ptr;
    const effective_cap = if (out == null) 0 else out_cap;

    var arena = std.heap.ArenaAllocator.init(std.heap.page_allocator);
    defer arena.deinit();
    return call(arena.allocator(), input, output, effective_cap, written);
}

export fn uvr_overlap_open(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapOpen);
}

export fn uvr_overlap_promise(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapPromise);
}

export fn uvr_overlap_acceptance(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapAcceptance);
}

export fn uvr_overlap_ready(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapReady);
}

export fn uvr_overlap_cast(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapCast);
}

export fn uvr_overlap_abort(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapAbort);
}

export fn uvr_overlap_guards(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapGuards);
}

export fn uvr_overlap_install(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, overlap.MALFORMED, overlap.overlapInstall);
}

export fn uvr_fold(
    req: ?[*]const u8,
    req_len: usize,
    out: ?[*]u8,
    out_cap: usize,
    out_len: ?*usize,
) i32 {
    return dispatch(req, req_len, out, out_cap, out_len, solver_cabi.MALFORMED, solver_cabi.foldCall);
}
