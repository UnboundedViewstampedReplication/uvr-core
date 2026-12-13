//! NEW : minimal `vsr` shim for the vendored superblock/quorums closure.
//! This is NOT TB's src/vsr.zig (1786 lines, consensus engine). It carries only
//! the symbols the vendored closure needs: checksum (vendored verbatim),
//! Command (the trace event enum), Members/root_members (the replica_id
//! derivation the store stamps at format), and a Zone enum sized for our
//! three-zone data file. The message Header/Release plumbing and the
//! view-headers suffix are gone from this closure — the record carries no
//! view-change traffic. See PATCH_MANIFEST.md.

const std = @import("std");
const assert = std.debug.assert;
const constants = @import("constants.zig");
const stdx = @import("stdx");

pub const checksum = @import("vsr/checksum.zig").checksum;
pub const ChecksumStream = @import("vsr/checksum.zig").ChecksumStream;

/// TB message_header.zig Command, reduced to the frame the trace event
/// counters enumerate (the body/message-type plumbing is out of scope for
/// the vendored closure).
pub const Command = enum(u8) { reserved, prepare, prepare_ok, reply, commit };

/// TB vsr.zig Members: replica_ids in ring order (members_max slots).
pub const Members = [constants.members_max]u128;

/// TB vsr.zig root_members(): deterministic replica_id derivation from the
/// cluster id (fnv1a-style fold, same shape; the PRNG-dependent full version
/// is not needed for the membership demo).
pub fn root_members(cluster: u128) Members {
    var members = std.mem.zeroes(Members);
    for (&members, 0..) |*member, i| {
        var hash = cluster ^ @as(u128, i);
        hash ^= hash >> 33;
        hash *%= 0xff51afd7ed558ccd;
        hash ^= hash >> 33;
        hash *%= 0xc4ceb9fe1a85ec53;
        hash ^= hash >> 33;
        member.* = hash | 1;
    }
    return members;
}

/// PATCH: Zone for our three-zone data file (TB's Zone has six zones sized for
/// the LSM grid + WAL ring buffers + client replies; those zones do not exist
/// in the tiny data file).
pub const Zone = enum {
    superblock,
    membership_wal,
    checkpoint,

    pub const superblock_zone_size = @import("vsr/superblock.zig").superblock_zone_size;
    pub const membership_wal_size = 8 * constants.sector_size;
    pub const checkpoint_size = constants.block_size;

    pub fn start(zone: Zone) u64 {
        return switch (zone) {
            .superblock => 0,
            .membership_wal => superblock_zone_size,
            .checkpoint => superblock_zone_size + membership_wal_size,
        };
    }

    pub fn size(zone: Zone) u64 {
        return switch (zone) {
            .superblock => superblock_zone_size,
            .membership_wal => membership_wal_size,
            .checkpoint => checkpoint_size,
        };
    }
};
