//! PATCHED  from TB 0.17.9 src/vsr/superblock.zig — see zig/PATCH_MANIFEST.md.
//!
//! Retained verbatim (TB line refs in comments):
//!   * the SuperBlockHeader checksum scheme (calculate/set/valid_checksum)
//!   * the copy layout (`superblock_copy_size * copy_index`)
//!   * the 3-of-4 write / 2-of-4 read quorums (via vendored superblock_quorums.zig)
//!   * the hash-chained `parent` across sequence numbers
//!   * the record shape of the crate's lifecycle marker record (the
//!     `tbio-core` storage): no format-version field and no version
//!     refusal path — the header carries no `version`/`release_format`
//!     at all — with the host coordinates `cluster: u128` and `system:
//!     u16` checksummed on every copy and checked on every read and
//!     write.
//!
//! Patches (all listed in PATCH_MANIFEST.md):
//!   * sizes/shapes for the tiny UVR data file: no TB WAL ring buffers, no
//!     512KiB LSM grid, no client-replies zone; VSRState slimmed to the
//!     membership fields the reincarnation protocol needs.
//!   * `uvr_incarnation` (u128) and `uvr_marker` (u8, the four-state
//!     reincarnation marker `stopping`/`stopped`/`restarting`/`joining` of
//!     `docs/uvr-durability-model.md` §5.1) as declared fields; the marker
//!     is masked out of the checksum like `copy` (torn marker writes must
//!     not fork the checksum; see calculate_checksum).
//!   * the identity bump and the marker transitions live in the synchronous
//!     store (zig/uvr/store.zig), the twin of
//!     `src/replica/reincarnation.rs`.
//!   * the async SuperBlockType(Storage) state machine is replaced by the
//!     synchronous store in zig/uvr/store.zig (callbacks remain in quorums).

const std = @import("std");
const assert = std.debug.assert;
const mem = std.mem;
const meta = std.meta;

const constants = @import("../constants.zig");
const stdx = @import("stdx");
const vsr = @import("../vsr.zig");
const log = std.log.scoped(.superblock);

pub const Quorums = @import("superblock_quorums.zig").QuorumsType(.{
    .superblock_copies = constants.superblock_copies,
});

/// PATCH (the format-version purge): the record carries NO version field
/// and NO read refuses on one. The `version`/`release_format` pair and the
/// fixed `superblock_format` constant are gone; the header's identity is
/// its host coordinates (cluster + system) and the checksum chain.
/// PATCH: TB computes the reserved suffix so that the view headers end on a
/// sector boundary. Kept verbatim in form, with our tiny view_headers_max.
const view_headers_reserved_size = constants.sector_size -
    ((constants.view_headers_max * @sizeOf(vsr.Header.Prepare)) % constants.sector_size);

const reserved_size = constants.sector_size -
    (@offsetOf(SuperBlockHeaderFixedPrefix, "view_headers_count") + @sizeOf(u32));

/// The bytes of SuperBlockHeader that precede `view_headers_count`. Declared as
/// a struct only so `reserved_size` can be computed at comptime; the actual
/// layout lives in SuperBlockHeader (the field order is identical).
const SuperBlockHeaderFixedPrefix = extern struct {
    checksum: u128 = undefined,
    checksum_padding: u128 = 0,
    copy: u16 = 0,
    system: u16,
    coordinates_reserved: u32 = 0,
    sequence: u64,
    cluster: u128,
    parent: u128,
    parent_padding: u128 = 0,
    vsr_state: VSRState,
    /// PATCH: the reincarnation identity, uuid-shaped (128 bits, never a
    /// counter). The widened slot sits 16-byte aligned and its width comes
    /// out of the reserved tail, not the record size.
    uvr_incarnation: u128 = 0,
    /// Reserved for future minor features (kept zero; see set_checksum).
    flags: u64 = 0,
    uvr_marker: u8 = 0,
    uvr_marker_padding: [3]u8 = @splat(0),
    view_headers_count: u32,
};

pub const VSRState = extern struct {
    /// Globally unique identifier of the replica, must be non-zero.
    replica_id: u128,

    /// Set of replica_ids of cluster members, where order of ids determines
    /// replica indexes (TB vsr.Members).
    members: vsr.Members,

    /// The highest operation up to which we may commit.
    commit_max: u64,

    /// The last view in which the replica's status was normal.
    log_view: u32,

    /// The current view number of the replica.
    view: u32,

    /// Number of replicas (determines sizes of the quorums).
    replica_count: u8,

    reserved: [15]u8 = @splat(0),

    comptime {
        assert(@sizeOf(VSRState) == 240);
        assert(stdx.no_padding(VSRState));
    }

    /// PATCH: monotonicity over the slimmed VSRState (TB's version checks the
    /// full CheckpointState; ours keeps the same view/commit_max/log_view rules).
    pub fn monotonic(old: VSRState, new: VSRState) bool {
        assert(old.replica_id == new.replica_id);
        assert(old.replica_count == new.replica_count);
        assert(std.mem.eql(u8, std.mem.asBytes(&old.members), std.mem.asBytes(&new.members)));

        if (old.view > new.view) return false;
        if (old.log_view > new.log_view) return false;
        if (old.commit_max > new.commit_max) return false;
        return true;
    }

    pub fn root(options: struct {
        cluster: u128,
        replica_id: u128,
        members: vsr.Members,
        replica_count: u8,
        view: u32,
    }) VSRState {
        _ = options.cluster;
        return .{
            .replica_id = options.replica_id,
            .members = options.members,
            .commit_max = 0,
            .log_view = options.view,
            .view = options.view,
            .replica_count = options.replica_count,
        };
    }
};

/// Fields are aligned to work as an extern or packed struct.
pub const SuperBlockHeader = extern struct {
    checksum: u128 = undefined,
    checksum_padding: u128 = 0,

    /// Protects against misdirected reads at startup.
    /// Excluded from the checksum calculation to ensure that all copies have
    /// the same checksum. This simplifies writing and comparing multiple copies.
    copy: u16 = 0,

    /// PATCH (the format-version purge, per the lifecycle marker record):
    /// TB's `version: u16` and `release_format: Release` are deleted — the
    /// record has no format version and no read refuses on one. In their
    /// place sits the second host coordinate, `system` (the deployment
    /// identifier pairing with `cluster`): checksummed on every copy and
    /// checked on every read and write. Zero is the unassigned sentinel
    /// and is never legal in a stored header.
    system: u16,
    /// Explicit alignment padding (declared, to keep no_padding honest);
    /// the pair keeps `sequence` at TB's offset 40, so every field after
    /// keeps its byte offset.
    coordinates_reserved: u32 = 0,

    /// A monotonically increasing counter to locate the latest superblock.
    sequence: u64,

    /// Protects against writing to or reading from the wrong data file.
    cluster: u128,

    /// The checksum of the previous superblock to hash chain across sequence
    /// numbers.
    parent: u128,
    parent_padding: u128 = 0,

    vsr_state: VSRState,

    /// PATCH: the reincarnation identity, uuid-shaped (128 bits, never a
    /// counter). Bumped at a boot that reads no stopped quorum; among
    /// copies with the same sequence, the highest identity wins on read.
    /// The widened slot sits 16-byte aligned (immediately after
    /// `vsr_state`) and its width comes out of the reserved tail, not the
    /// record size.
    uvr_incarnation: u128 = 0,

    /// Reserved for future minor features (kept zero; see set_checksum).
    flags: u64 = 0,

    /// PATCH: the reincarnation marker (§5.1 of
    /// `docs/uvr-durability-model.md`; the Rust twin
    /// `src/replica/reincarnation.rs`): one of the four ordered states
    /// `stopping`, `stopped`, `restarting`, `joining`. The marker is
    /// per-copy durability state like `copy` — masked out of the checksum
    /// so the four copies of one copyset share one checksum even when a
    /// torn marker write leaves them holding different states.
    uvr_marker: u8 = 0,
    /// Explicit alignment padding (declared, to keep no_padding honest).
    uvr_marker_padding: [3]u8 = @splat(0),

    /// The number of headers in view_headers_all.
    view_headers_count: u32 = 0,

    reserved: [reserved_size]u8 = @splat(0),

    /// View/JV header suffix (zeroed; we carry no view-change traffic).
    view_headers_all: [constants.view_headers_max]vsr.Header.Prepare,
    view_headers_reserved: [view_headers_reserved_size]u8 = @splat(0),

    comptime {
        assert(@sizeOf(SuperBlockHeader) % constants.sector_size == 0);
        assert(@divExact(@sizeOf(SuperBlockHeader), constants.sector_size) >= 2);
        assert(@offsetOf(SuperBlockHeader, "parent") % @sizeOf(u256) == 0);
        assert(@offsetOf(SuperBlockHeader, "vsr_state") % @sizeOf(u256) == 0);
        assert(@offsetOf(SuperBlockHeader, "uvr_incarnation") % @sizeOf(u128) == 0);
        assert(@offsetOf(SuperBlockHeader, "view_headers_all") == constants.sector_size);
        assert(stdx.no_padding(SuperBlockHeader));
    }

    pub fn calculate_checksum(superblock: *const SuperBlockHeader) u128 {
        comptime assert(meta.fieldIndex(SuperBlockHeader, "checksum") == 0);
        comptime assert(meta.fieldIndex(SuperBlockHeader, "checksum_padding") == 1);
        comptime assert(meta.fieldIndex(SuperBlockHeader, "copy") == 2);

        const checksum_size = @sizeOf(@TypeOf(superblock.checksum));
        comptime assert(checksum_size == @sizeOf(u128));

        const checksum_padding_size = @sizeOf(@TypeOf(superblock.checksum_padding));
        comptime assert(checksum_padding_size == @sizeOf(u128));

        const copy_size = @sizeOf(@TypeOf(superblock.copy));
        comptime assert(copy_size == 2);

        const ignore_size = checksum_size + checksum_padding_size + copy_size;

        // PATCH: `uvr_marker` is excluded from the checksum by masking (all
        // copies of one sequence share one checksum; the marker is a
        // per-copy durability state, like `copy`). Without the mask, a torn
        // marker write — the machine's legal crash points, one copyset
        // holding two marker states — would form a second checksum at the
        // same sequence, and TB's quorum logic reports that as a fork.
        var masked: SuperBlockHeader = superblock.*;
        masked.uvr_marker = 0;
        return vsr.checksum(std.mem.asBytes(&masked)[ignore_size..]);
    }

    pub fn set_checksum(superblock: *SuperBlockHeader) void {
        // `copy` is not covered by the checksum.
        // PATCH: TB asserts copy == 0 here because its staging header is
        // always zero and copies are stamped when written; our sync store
        // computes the checksum once per copyset with a per-copy `copy` value
        // set afterwards, so only the range is asserted.
        assert(superblock.copy < constants.superblock_copies);

        assert(superblock.system != 0);
        assert(superblock.coordinates_reserved == 0);
        assert(superblock.flags == 0);

        assert(stdx.zeroed(&superblock.reserved));
        assert(stdx.zeroed(&superblock.vsr_state.reserved));
        assert(stdx.zeroed(&superblock.view_headers_reserved));
        assert(superblock.view_headers_count == 0);

        assert(superblock.checksum_padding == 0);
        assert(superblock.parent_padding == 0);

        superblock.checksum = superblock.calculate_checksum();
    }

    pub fn valid_checksum(superblock: *const SuperBlockHeader) bool {
        return superblock.checksum == superblock.calculate_checksum() and
            superblock.checksum_padding == 0;
    }

    /// PATCH: byte-equality modulo the checksum-protected `copy` field.
    pub fn equal(a: *const SuperBlockHeader, b: *const SuperBlockHeader) bool {
        var x = a.*;
        var y = b.*;
        x.copy = 0;
        y.copy = 0;
        // PATCH: uvr_marker is per-copy durability state (not covered by the
        // checksum), so copies of one sequence may differ in it.
        x.uvr_marker = 0;
        y.uvr_marker = 0;
        return std.mem.eql(u8, std.mem.asBytes(&x), std.mem.asBytes(&y));
    }
};

comptime {
    switch (constants.superblock_copies) {
        4, 6, 8 => {},
        else => @compileError("superblock_copies must be either { 4, 6, 8 } for flexible quorums."),
    }
}

/// The size of the entire superblock storage zone.
/// PATCH: no copy padding (TB pads for potential extra view headers; we carry
/// no view-change traffic).
pub const superblock_zone_size = superblock_copy_size * constants.superblock_copies;

pub const superblock_copy_size = @sizeOf(SuperBlockHeader);
comptime {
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
/// `src/replica/reincarnation.rs`): every marker transition is a new
/// copyset — sequence advanced, `parent` hash-chained — written to all four
/// copies. `begin_stop` writes `stopping`, the host drains strictly between,
/// `finish_stop` writes `stopped`; the boot reads the working quorum and
/// writes `restarting` (a 2-of-4 `stopped` quorum continues under the same
/// identity) or `joining` (anything else bumps the identity). Among copies
/// with the same sequence, the highest `uvr_incarnation` wins on read.
pub fn copy_offset(copy_index: u32) u64 {
    assert(copy_index < constants.superblock_copies);
    return superblock_copy_size * copy_index;
}
