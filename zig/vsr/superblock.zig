//! PATCHED  from TB 0.17.9 src/vsr/superblock.zig — see zig/PATCH_MANIFEST.md.
//!
//! Retained verbatim (TB line refs in comments):
//!   * the SuperBlockHeader checksum scheme (calculate/set/valid_checksum)
//!   * the copy layout (`superblock_copy_size * copy_index`)
//!   * the 3-of-4 write / 2-of-4 read quorums (via vendored superblock_quorums.zig)
//!   * the sequence-progression table (latest sequence wins; the
//!     hash-chained `parent` across sequence numbers is DELETED — see the
//!     record shape below).
//!
//! THE RECORD SHAPE (the tbio-core marker record's shape, `zig/src/marker.zig`
//! at tbio-core b0f779a): a two-section record of exactly one sector, ordered
//! large->small so natural alignment yields zero internal padding, with every
//! alignment pad a declared, checksummed-or-zeroed field.
//!   * Section 1, the node's own fixed 256-byte record: the u128 seats
//!     (checksum, the host coordinate pair `cluster` + `system` — `system`
//!     widened u16 -> u128, its C ABI and Rust twin with it — the
//!     reincarnation identity `uvr_incarnation`, and `replica_id`), the u64
//!     seats (`sequence`, `commit_max`), then the u32s (`members_count`,
//!     `uvr_marker` widened u8 -> u32, `view`, `log_view`, `era`, `flags`,
//!     `copy` widened u16 -> u32), and ONE zero tail to the 256 boundary.
//!     NO `parent`: the TB lying-disk hash chain is deleted — redundant
//!     under checksum=validity, sequence=latest-wins, the host coordinate
//!     guard, the identity cohort, and the marker machine. All the
//!     scattered padding seats (`checksum_padding`, `parent_padding`,
//!     `coordinates_reserved`, `uvr_marker_padding`) are deleted with it;
//!     the comptime block pins zero padding fields.
//!   * Section 2, the members table: `[members_capacity]u128`, sorted,
//!     zero-padded past `members_count`, filling the remainder of the
//!     sector. `members_capacity` is a comptime constant derived from the
//!     layout.
//!   * One reserved tail to exactly 4096; this landing ends exactly on the
//!     boundary, so the tail is zero bytes — the comptime block pins that.
//!
//! DISPOSITION of the view-headers suffix: TB's `view_headers_all` /
//! `view_headers_count` / `view_headers_reserved` fields are GONE — moved OUT
//! of this record. The host owns view-change recovery via the checkpoint WAL
//! (the membership checkpoint + ops WAL zone of `vsr.Zone` is the recovery
//! substrate; the vendored record carries no view-change traffic to
//! reconstruct). No format-version field and no version refusal path exist
//! either: the header's identity is its host coordinate pair and the
//! checksum.
//!
//! Patches (all listed in PATCH_MANIFEST.md):
//!   * sizes/shapes for the tiny UVR data file: no TB WAL ring buffers, no
//!     512KiB LSM grid, no client-replies zone, no view-headers suffix.
//!   * `uvr_incarnation` (u128) and `uvr_marker` (u32, the four-state
//!     reincarnation marker `stopping`/`stopped`/`restarting`/`joining` of
//!     `docs/uvr-durability-model.md` §5.1) as declared fields; the marker
//!     is masked out of the checksum like `copy` (torn marker writes must
//!     not fork the checksum; see calculate_checksum).
//!   * the identity mint and the marker transitions live in the synchronous
//!     store (zig/uvr/store.zig), the twin of
//!     `src/lifecycle.rs`.
//!   * the async SuperBlockType(Storage) state machine is replaced by the
//!     synchronous store in zig/uvr/store.zig (callbacks remain in quorums).

const std = @import("std");
const assert = std.debug.assert;
const mem = std.mem;

const constants = @import("../constants.zig");
const stdx = @import("stdx");
const vsr = @import("../vsr.zig");

comptime {
    switch (constants.superblock_copies) {
        4, 6, 8 => {},
        else => @compileError("superblock_copies must be either { 4, 6, 8 } for flexible quorums."),
    }
}

pub const Quorums = @import("superblock_quorums.zig").QuorumsType(.{
    .superblock_copies = constants.superblock_copies,
});

/// The VSR state's monotonicity, its own pure IO-free module (direct tests
/// there; the quorum machinery reaches it through vsr_state() below).
pub const VSRState = @import("state.zig").VSRState;

/// Section 1: the node's own fixed record, ordered large->small. 5 × u128 +
/// 2 × u64 + 7 × u32 = 124 bytes, then one zero tail to the 256-byte
/// boundary.
pub const node_section_size = 256;

/// Section 2: the members table's capacity, derived from the layout — the
/// u128 identities filling the remainder of the sector after the node
/// section. 240 seats; the store's membership WAL subsystem caps the live
/// list lower (its own checkpoint zone), the record's table carries what the
/// node knows, sorted, zero-padded past `members_count`.
pub const members_capacity = (constants.sector_size - node_section_size) / @sizeOf(u128);

/// The one reserved tail of the node section: zero-filled slack from the
/// ordered fields to the 256-byte boundary (the section's own alignment).
pub const node_reserved_len = node_section_size -
    (5 * @sizeOf(u128) + 2 * @sizeOf(u64) + 7 * @sizeOf(u32));

/// The one reserved tail of the record: slack from the members table to the
/// sector boundary. This landing ends exactly on the boundary, so the tail
/// is zero bytes — the comptime block below pins that.
pub const reserved_len = constants.sector_size -
    node_section_size - members_capacity * @sizeOf(u128);

/// Fields are aligned to work as an extern or packed struct.
pub const SuperBlockHeader = extern struct {
    checksum: u128 = undefined,

    /// The host coordinate pair, the record's guard against misdirected
    /// reads at startup: `cluster` names the cluster, `system` (widened
    /// u16 -> u128, matching the tbio-core record) names the deployment.
    /// Both are checksummed on every copy and checked on every read and
    /// write; zero is the unassigned sentinel for `system` and is never
    /// legal in a stored header.
    cluster: u128 = 0,
    system: u128 = 0,

    /// PATCH: the reincarnation identity, uuid-shaped (128 bits, never a
    /// counter). A boot that reads no stopped quorum MINTS a fresh random
    /// UUIDv7 — never a "+1" bump, never derived from the dead identity.
    uvr_incarnation: u128 = 0,

    /// The node's own replica id (TB vsr_state.replica_id seat): the quorum
    /// machinery's cohort invariant across the sequence chain.
    replica_id: u128 = 0,

    /// A monotonically increasing counter to locate the latest superblock.
    sequence: u64 = 0,

    /// The highest operation up to which we may commit.
    commit_max: u64 = 0,

    /// The number of member identities the members table carries.
    members_count: u32 = 0,

    /// PATCH: the reincarnation marker (§5.1 of
    /// `docs/uvr-durability-model.md`; the Rust twin
    /// `src/lifecycle.rs`), widened u8 -> u32: one of the four
    /// ordered states `stopping`, `stopped`, `restarting`, `joining`. The
    /// marker is per-copy durability state like `copy` — masked out of the
    /// checksum so the four copies of one copyset share one checksum even
    /// when a torn marker write leaves them holding different states.
    uvr_marker: u32 = 0,

    /// The current view number of the replica.
    view: u32 = 0,

    /// The last view in which the replica's status was normal.
    log_view: u32 = 0,

    /// The configuration era the record's view belongs to.
    era: u32 = 0,

    /// Always zero: the record is versionless, so this seat buys no
    /// future meaning — `set_checksum` asserts it zero on every write, and
    /// a decoder tolerating a non-zero value would spend reserved space a
    /// later revision cannot use.
    flags: u32 = 0,

    /// Excluded from the checksum, like the marker: the copy's own seat
    /// index, stamped per write (widened u16 -> u32).
    copy: u32 = 0,

    /// The one reserved tail of the node section (declared, zeroed; the
    /// comptime block pins the layout).
    reserved: [node_reserved_len]u8 = @splat(0),

    /// Section 2: the members table — the node's member identities, sorted,
    /// zero-padded past `members_count` (the store stamps it at every
    /// copyset write; capacity above).
    members: [members_capacity]u128 = @splat(0),

    /// The one reserved tail to exactly one sector (zero bytes here; the
    /// comptime block pins that).
    reserved_tail: [reserved_len]u8 = @splat(0),

    comptime {
        assert(node_reserved_len == 132);
        assert(members_capacity == 240);
        assert(reserved_len == 0);
        assert(@sizeOf(SuperBlockHeader) == constants.sector_size);
        assert(@alignOf(SuperBlockHeader) == @sizeOf(u128));
        assert(@offsetOf(SuperBlockHeader, "cluster") == 16);
        assert(@offsetOf(SuperBlockHeader, "system") == 32);
        assert(@offsetOf(SuperBlockHeader, "uvr_incarnation") == 48);
        assert(@offsetOf(SuperBlockHeader, "replica_id") == 64);
        assert(@offsetOf(SuperBlockHeader, "sequence") == 80);
        assert(@offsetOf(SuperBlockHeader, "commit_max") == 88);
        assert(@offsetOf(SuperBlockHeader, "members_count") == 96);
        assert(@offsetOf(SuperBlockHeader, "uvr_marker") == 100);
        assert(@offsetOf(SuperBlockHeader, "view") == 104);
        assert(@offsetOf(SuperBlockHeader, "log_view") == 108);
        assert(@offsetOf(SuperBlockHeader, "era") == 112);
        assert(@offsetOf(SuperBlockHeader, "flags") == 116);
        assert(@offsetOf(SuperBlockHeader, "copy") == 120);
        assert(@offsetOf(SuperBlockHeader, "reserved") == 124);
        assert(@offsetOf(SuperBlockHeader, "members") == node_section_size);
        assert(@offsetOf(SuperBlockHeader, "reserved_tail") == constants.sector_size);
        // Zero padding fields: every deleted pad (checksum_padding,
        // parent_padding, coordinates_reserved, uvr_marker_padding) stays
        // deleted, and the natural large->small order leaves no implicit
        // padding anywhere in the record.
        assert(stdx.no_padding(SuperBlockHeader));
    }

    pub fn calculate_checksum(superblock: *const SuperBlockHeader) u128 {
        comptime assert(@offsetOf(SuperBlockHeader, "checksum") == 0);
        comptime assert(@offsetOf(SuperBlockHeader, "copy") == 120);

        // The ignored lead is the checksum field itself; the seat's `copy`
        // index rides mid-record after the large->small reorder and is
        // skipped where it sits.
        //
        // PATCH: `uvr_marker` is excluded from the checksum by masking (all
        // copies of one sequence share one checksum; the marker is a
        // per-copy durability state, like `copy`). Without the mask, a torn
        // marker write — the machine's legal crash points, one copyset
        // holding two marker states — would form a second checksum at the
        // same sequence, and TB's quorum logic reports that as a fork.
        var masked: SuperBlockHeader = superblock.*;
        masked.uvr_marker = 0;
        const bytes = mem.asBytes(&masked);
        var stream = vsr.ChecksumStream.init();
        stream.add(bytes[@sizeOf(u128)..@offsetOf(SuperBlockHeader, "copy")]);
        stream.add(bytes[@offsetOf(SuperBlockHeader, "copy") + @sizeOf(u32) ..]);
        return stream.checksum();
    }

    pub fn set_checksum(superblock: *SuperBlockHeader) void {
        // `copy` is not covered by the checksum.
        // PATCH: TB asserts copy == 0 here because its staging header is
        // always zero and copies are stamped when written; our sync store
        // computes the checksum once per copyset with a per-copy `copy` value
        // set afterwards, so only the range is asserted.
        assert(superblock.copy < constants.superblock_copies);

        assert(superblock.system != 0);
        assert(superblock.flags == 0);

        assert(stdx.zeroed(&superblock.reserved));
        assert(superblock.members_count <= members_capacity);
        for (superblock.members[superblock.members_count..]) |seat| {
            assert(seat == 0);
        }

        superblock.checksum = superblock.calculate_checksum();
    }

    pub fn valid_checksum(superblock: *const SuperBlockHeader) bool {
        return superblock.checksum == superblock.calculate_checksum();
    }

    /// PATCH: byte-equality modulo the checksum-ignored `copy` field and the
    /// checksum-masked `uvr_marker` (per-copy durability states).
    pub fn equal(a: *const SuperBlockHeader, b: *const SuperBlockHeader) bool {
        var x = a.*;
        var y = b.*;
        x.copy = 0;
        y.copy = 0;
        x.uvr_marker = 0;
        y.uvr_marker = 0;
        return std.mem.eql(u8, std.mem.asBytes(&x), std.mem.asBytes(&y));
    }

    /// The quorum-comparable slice of the node record (zig/vsr/state.zig):
    /// the monotone seats the quorum read may demand agree, or move
    /// forward, across the sequence chain.
    pub fn vsr_state(superblock: *const SuperBlockHeader) VSRState {
        return .{
            .replica_id = superblock.replica_id,
            .commit_max = superblock.commit_max,
            .log_view = superblock.log_view,
            .view = superblock.view,
        };
    }
};

/// The size of the entire superblock storage zone.
/// PATCH: no copy padding (TB pads for potential extra view headers; the
/// view-headers suffix is gone from this record — the host owns recovery
/// via the checkpoint WAL).
pub const superblock_zone_size = superblock_copy_size * constants.superblock_copies;

pub const superblock_copy_size = @sizeOf(SuperBlockHeader);
comptime {
    assert(superblock_copy_size == constants.sector_size);
    assert(superblock_copy_size % constants.sector_size == 0);
}

/// PATCH: the tiny UVR data file: superblock zone + membership WAL zone +
/// one 4KiB checkpoint block (see vsr.Zone for offsets).
pub const data_file_size_min =
    vsr.Zone.superblock_zone_size +
    vsr.Zone.membership_wal_size +
    vsr.Zone.checkpoint_size;

comptime {
    assert(superblock_zone_size % constants.sector_size == 0);
    assert(data_file_size_min % constants.sector_size == 0);
}

/// The sequence number progression of the SuperBlock's headers (TB table,
/// unchanged): format writes a copyset for the first sequence, open verifies
/// the read quorum (2/4) and its boot write repairs to 4/4 (the verify
/// quorum is 3/4).
///
/// PATCH (the marker transition machine, §5.1 of
/// `docs/uvr-durability-model.md`; the Rust twin
/// `src/lifecycle.rs`): every marker transition is a new
/// copyset — sequence advanced, the deleted `parent` chain with it —
/// written to all four copies. `begin_stop` writes `stopping`, the host
/// drains strictly between, `finish_stop` writes `stopped`; the boot reads
/// the working quorum and writes `restarting` (a 2-of-4 `stopped` quorum
/// continues under the same identity) or `joining` (anything else MINTS a
/// fresh UUIDv7 identity — never a bump, never derived).
pub fn copy_offset(copy_index: u32) u64 {
    assert(copy_index < constants.superblock_copies);
    return superblock_copy_size * copy_index;
}
