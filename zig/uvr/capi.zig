//! NEW  — zig/uvr/capi.zig
//!
//! C-ABI entry points for the vendored UVR stack (TB IO + superblock +
//! membership WAL). `pub export` + `callconv(.C)`; the Rust demo binds these
//! via `extern "C"` with C types on both sides. One store handle (single
//! open data file; not thread-safe by design).
//!
//! THE BOUNDARY GLUE: the two extern-struct pointer types below are the
//! single seam where the record's full-width u128 seats cross the ABI —
//! `HostCoordinates` (the record's guard, the coordinate pair) and
//! `Identity` (the opaque incarnation and member identities). There is no
//! lo/hi parameter pair anywhere and no u128 reassembly outside this file:
//! the record's seats are u128, the ABI carries the same sixteen bytes.
//!
//! THE BOOTED GATE: `Store.working` is UNDEFINED until a format or open
//! completes (the store may exist — a failed boot leaves the handle in
//! place). Every accessor below refuses on the unbooted state instead of
//! reading it — `-1` for the status-code convention, `0` for the value
//! convention — and nothing is zero-initialised to mask the refusal: an
//! unbooted read at this boundary is unrepresentable.

const std = @import("std");
const membership = @import("membership.zig");
const store_mod = @import("store.zig");
const constants = @import("../constants.zig");

const Store = store_mod.Store;
const Op = membership.Op;

/// The host coordinate pair — the record's guard — at full identity width:
/// `cluster` names the cluster, `system` (u128, matching the record) names
/// the deployment. Zero `system` is the unassigned sentinel and refuses.
pub const HostCoordinates = extern struct {
    cluster: u128,
    system: u128,
};

/// An opaque 128-bit identity (the incarnation, a member identity): the
/// record's seat is the u128 itself, and the ABI passes the same sixteen
/// bytes.
pub const Identity = extern struct {
    value: u128,
};

/// The global handle: the demo drives one store at a time.
var store: ?Store = null;

pub export fn uvr_data_file_size() callconv(.C) u64 {
    return store_mod.data_file_size_min;
}

pub export fn uvr_copy_size() callconv(.C) u64 {
    return store_mod.copy_size;
}

pub export fn uvr_superblock_copies() callconv(.C) u32 {
    return constants.superblock_copies;
}

/// Format a fresh data file: the pristine drained copyset (marker
/// `stopped`) at `incarnation`, which seeds the reincarnation identity.
/// The record carries no format version — the host coordinate pair is the
/// record's guard, stamped into every copy and checked on every open. The
/// incarnation is uuid-shaped (128 bits) and crosses the C ABI inside the
/// `Identity` struct. Returns 0 on success, -1 on error.
pub export fn uvr_format(
    dir_path: [*:0]const u8,
    file_name: [*:0]const u8,
    coordinates: *const HostCoordinates,
    incarnation: *const Identity,
) callconv(.C) i32 {
    if (coordinates.system == 0) return -1;
    close();
    store = Store.init(std.mem.span(dir_path), std.mem.span(file_name)) catch return -1;
    const s = &store.?;
    s.format(coordinates.cluster, coordinates.system, incarnation.value) catch return -1;
    return 0;
}

/// Open an existing data file: THE BOOT (§5.1 of
/// `docs/uvr-durability-model.md`). The working quorum at the open
/// threshold (2-of-4) resolves the identity; 2-of-4 `stopped` is the
/// clean stop and continues under the same identity, writing `restarting`
/// 4x; anything else MINTS a fresh random UUIDv7 identity and writes
/// `joining` 4x. The host coordinate pair must match the stored record —
/// a misdirected open refuses; no format version is consulted, the record
/// carries none. Returns 0 on success, -1 on error.
pub export fn uvr_open(
    dir_path: [*:0]const u8,
    file_name: [*:0]const u8,
    coordinates: *const HostCoordinates,
) callconv(.C) i32 {
    if (coordinates.system == 0) return -1;
    close();
    store = Store.init(std.mem.span(dir_path), std.mem.span(file_name)) catch return -1;
    const s = &store.?;
    _ = s.open(coordinates.cluster, coordinates.system) catch return -1;
    return 0;
}

/// T1's first half: the stop command — `stopping` 4x. The host drain
/// (flush WALs and grids) sits strictly between this and
/// `uvr_finish_stop`. Refuses (-1) when no booted store is held.
pub export fn uvr_begin_stop() callconv(.C) i32 {
    const s = &(store orelse return -1);
    if (!s.booted) return -1;
    s.begin_stop() catch return -1;
    return 0;
}

/// T1's second half: the drain's proof — `stopped` 4x, callable only
/// after the host drain completed. The marker order is the drain's proof:
/// a `stopped` copy vouches for the WAL under it. Refuses (-1) when no
/// booted store is held.
pub export fn uvr_finish_stop() callconv(.C) i32 {
    const s = &(store orelse return -1);
    if (!s.booted) return -1;
    s.finish_stop() catch return -1;
    return 0;
}

/// Membership ops (the voting-weights moves). The member identity crosses
/// the C ABI inside the `Identity` struct. Refuses (-1) when no booted
/// store is held.
pub export fn uvr_op(
    op: i32,
    identity: *const Identity,
    weight: u16,
    learner: i32,
) callconv(.C) i32 {
    const s = &(store orelse return -1);
    if (!s.booted) return -1;
    const wal_op: Op = switch (op) {
        0 => .add_one,
        1 => .remove_one,
        2 => .double,
        3 => .halve,
        else => return -1,
    };
    s.op(wal_op, identity.value, weight, learner != 0) catch return -1;
    return 0;
}

/// Force a checkpoint (the N-ops policy knob is host-side). Refuses
/// (-1) when no booted store is held.
pub export fn uvr_checkpoint() callconv(.C) i32 {
    const s = &(store orelse return -1);
    if (!s.booted) return -1;
    s.checkpoint() catch return -1;
    return 0;
}

/// Inspect the store state: the working copyset's sequence. The working
/// record is UNDEFINED before a completed format/open, so the unbooted
/// store refuses with the value convention's 0 (never a masked read).
pub export fn uvr_sequence() callconv(.C) u64 {
    const s = (store orelse return 0);
    if (!s.booted) return 0;
    return s.working.sequence;
}

/// The working identity, uuid-shaped (128 bits), crosses the C ABI inside
/// the `Identity` out-struct. Returns 0 on success, -1 when no store is
/// held or it has not booted (the working record is undefined until then).
pub export fn uvr_incarnation(incarnation: *Identity) callconv(.C) i32 {
    const s = &(store orelse return -1);
    if (!s.booted) return -1;
    incarnation.value = s.working.uvr_incarnation;
    return 0;
}

/// The working copyset's marker tag (§5.1): 0 `stopping`, 1 `stopped`,
/// 2 `restarting`, 3 `joining`. The working record — the marker seat
/// included — is UNDEFINED before a completed format/open, so the
/// unbooted store refuses with -1; the read (and its @intCast) never
/// happens on garbage.
pub export fn uvr_marker() callconv(.C) i32 {
    const s = (store orelse return -1);
    if (!s.booted) return -1;
    return @intCast(s.working.uvr_marker);
}

/// The replayed membership count. The membership state is zero-valued
/// before a boot (no replay has run), but the unbooted store still refuses
/// with the value convention's 0 through the same gate — the boundary
/// never answers from an incomplete store.
pub export fn uvr_member_count() callconv(.C) u32 {
    const s = (store orelse return 0);
    if (!s.booted) return 0;
    return s.state.count;
}

/// Read member i: identity (inside the `Identity` out-struct), weight,
/// learner. Returns 0 on success, -1 when no booted store is held or the
/// index is out of range.
pub export fn uvr_member(
    index: u32,
    identity: *Identity,
    weight: *u16,
    learner: *i32,
) callconv(.C) i32 {
    const s = &(store orelse return -1);
    if (!s.booted) return -1;
    if (index >= s.state.count) return -1;
    const m = s.state.members[index];
    identity.value = m.identity;
    weight.* = m.weight;
    learner.* = @intFromBool(m.learner);
    return 0;
}

pub export fn uvr_close() callconv(.C) void {
    close();
}

fn close() void {
    if (store) |*s| {
        s.deinit();
    }
    store = null;
}

// ---------------------------------------------------------------------------
// Tests (the Zig convention: with the module). The unbooted-boundary proof:
// the locks lane's shape — an open against a record that is not there fails
// and leaves the handle in place — must refuse at every accessor, never
// read the undefined working record.
// ---------------------------------------------------------------------------

const testing = std.testing;

test "the unbooted boundary refuses: no accessor reads the undefined working record" {
    // The failing-boot shape the locks lane exposed: `uvr_open` over a
    // directory with no formatted record creates the file, reads four
    // zero/absent copies, refuses with QuorumLost — and leaves the store
    // handle in place, UNBOOTED. `Store.working` is undefined memory
    // there; before the booted gate, `uvr_marker`'s @intCast read that
    // memory and trapped (integer cast truncated bits) whenever the
    // garbage had high bits set. Every accessor below must refuse instead
    // — this test can fail both by trap (the guard removed) and by value
    // (the guard returning the wrong convention).
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    var buf: [std.fs.max_path_bytes]u8 = undefined;
    const dir_path = try tmp.dir.realpath(".", &buf);
    const dir_c = try std.fmt.allocPrintZ(testing.allocator, "{s}", .{dir_path});
    defer testing.allocator.free(dir_c);
    const file_c: [*:0]const u8 = "uvr-capi-unbooted.bin";

    const coordinates = HostCoordinates{
        .cluster = 0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF,
        .system = 0x0DD1_C0DE_0DD1_C0DE_0DD1_C0DE_0DD1_C0DE,
    };

    // The failed boot: rc -1, the handle left in place, unbooted.
    try testing.expectEqual(
        @as(i32, -1),
        uvr_open(dir_c, file_c, &coordinates),
    );

    // Every accessor refuses on the unbooted handle — none of these may
    // touch `working` (the trap) or answer from it (the wrong value).
    try testing.expectEqual(@as(i32, -1), uvr_marker());
    try testing.expectEqual(@as(u64, 0), uvr_sequence());
    var incarnation = Identity{ .value = 0 };
    try testing.expectEqual(@as(i32, -1), uvr_incarnation(&incarnation));
    try testing.expectEqual(@as(u32, 0), uvr_member_count());
    var member_identity = Identity{ .value = 0 };
    var weight: u16 = 0;
    var learner: i32 = 0;
    try testing.expectEqual(
        @as(i32, -1),
        uvr_member(0, &member_identity, &weight, &learner),
    );
    try testing.expectEqual(
        @as(i32, -1),
        uvr_op(0, &Identity{ .value = 1 }, 1, 0),
    );
    try testing.expectEqual(@as(i32, -1), uvr_begin_stop());
    try testing.expectEqual(@as(i32, -1), uvr_finish_stop());
    try testing.expectEqual(@as(i32, -1), uvr_checkpoint());
    uvr_close();

    // The gate opens only on a completed boot: a format makes the same
    // accessors answer with real values (the pristine copyset's marker is
    // `stopped`), and the accessors still refuse after the handle closes.
    try testing.expectEqual(
        @as(i32, 0),
        uvr_format(dir_c, file_c, &coordinates, &Identity{ .value = 1 }),
    );
    try testing.expectEqual(@as(i32, 1), uvr_marker());
    try testing.expectEqual(@as(u64, 0), uvr_sequence());
    try testing.expectEqual(@as(i32, 0), uvr_incarnation(&incarnation));
    try testing.expectEqual(@as(u128, 1), incarnation.value);
    try testing.expectEqual(@as(u32, 0), uvr_member_count());
    uvr_close();

    try testing.expectEqual(@as(i32, -1), uvr_marker());
    try testing.expectEqual(@as(u64, 0), uvr_sequence());
    try testing.expectEqual(@as(u32, 0), uvr_member_count());
}

test "the ABI seam round-trips the full-width seats bit-exact" {
    // The boundary glue carries the record's u128 seats as the same
    // sixteen bytes in both directions. A format at full-width host
    // coordinates and incarnation reads back through `uvr_incarnation`
    // bit-exact; a high-bit member identity (the sign-extension seam,
    // where a narrowing cast or a wrongly recombined lo/hi pair flips
    // exactly the top bits) joins and reads back through
    // `uvr_op`/`uvr_member` bit-exact with its weight and learner seat;
    // the complement of the system seat refuses — the alternating pair
    // is never confused for itself across the seam. The values mirror
    // the demonstrator's full-width constants, never small integers:
    // a truncating seam maps one toward the other and fails here.
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    var buf: [std.fs.max_path_bytes]u8 = undefined;
    const dir_path = try tmp.dir.realpath(".", &buf);
    const dir_c = try std.fmt.allocPrintZ(testing.allocator, "{s}", .{dir_path});
    defer testing.allocator.free(dir_c);
    const file_c: [*:0]const u8 = "uvr-capi-fullwidth.bin";

    const cluster: u128 = 0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA;
    const system: u128 = 0x5555_5555_5555_5555_5555_5555_5555_5555;
    const incarnation: u128 = 0xFEED_FACE_CAFE_BABE_DEAD_C0DE_BABE_0001;
    const coordinates = HostCoordinates{ .cluster = cluster, .system = system };

    try testing.expectEqual(
        @as(i32, 0),
        uvr_format(dir_c, file_c, &coordinates, &Identity{ .value = incarnation }),
    );

    // The incarnation's sixteen bytes cross back out of the seam intact.
    var out_incarnation = Identity{ .value = 0 };
    try testing.expectEqual(@as(i32, 0), uvr_incarnation(&out_incarnation));
    try testing.expectEqual(incarnation, out_incarnation.value);

    // A high-bit member identity at a mixed weight, as a learner, joins
    // and reads back through the seam bit-exact.
    const member: u128 = 0x8000_0000_0000_0000_0000_0000_0000_0001;
    try testing.expectEqual(@as(i32, 0), uvr_op(0, &Identity{ .value = member }, 0xBEEF, 1));
    try testing.expectEqual(@as(u32, 1), uvr_member_count());
    var out_identity = Identity{ .value = 0 };
    var weight: u16 = 0;
    var learner: i32 = 0;
    try testing.expectEqual(@as(i32, 0), uvr_member(0, &out_identity, &weight, &learner));
    try testing.expectEqual(member, out_identity.value);
    try testing.expectEqual(@as(u16, 0xBEEF), weight);
    try testing.expectEqual(@as(i32, 1), learner);

    // The misdirected open on the system seat's complement refuses at
    // the boundary: the failed boot leaves the handle unbooted, so the
    // incarnation accessor refuses rather than answering from a record
    // the boot never resolved.
    try testing.expectEqual(
        @as(i32, -1),
        uvr_open(dir_c, file_c, &HostCoordinates{ .cluster = cluster, .system = ~system }),
    );
    try testing.expectEqual(@as(i32, -1), uvr_incarnation(&out_incarnation));
    uvr_close();
}
