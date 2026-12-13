//! NEW  — zig/vsr/state.zig
//!
//! The VSR state's monotonicity, extracted from the vendored superblock as
//! its own pure, IO-free module (the TB `VSRState.monotonic` rule, slimmed
//! to the fields the lifecycle record carries). The quorum machinery calls
//! it through the header's `vsr_state()` accessor
//! (zig/vsr/superblock_quorums.zig); the record's members table is NOT part of it —
//! membership is WAL state, stamped per copyset, and a copyset's members
//! may legitimately differ from its predecessor's, so the monotone seats
//! are the node's own replica id and its view progress only.
//!
//! Ordered large->small so natural alignment yields zero internal padding:
//! the u128 replica id, the u64 commit frontier, then the u32 views.

const std = @import("std");
const assert = std.debug.assert;

const stdx = @import("stdx");

/// The quorum-comparable slice of one copy's node record: the seats the
/// quorum machinery may demand agree, or move forward, across the
/// sequence chain. NOT a storage layout — the on-disk record is
/// `SuperBlockHeader`; this is the projection of it the quorum reads.
pub const VSRState = extern struct {
    /// Globally unique identifier of the replica, must be non-zero and
    /// identical across every copyset of one data file.
    replica_id: u128,
    /// The highest operation up to which we may commit.
    commit_max: u64,
    /// The last view in which the replica's status was normal.
    log_view: u32,
    /// The current view number of the replica.
    view: u32,

    comptime {
        assert(@sizeOf(VSRState) == 32);
        assert(@alignOf(VSRState) == 16);
        assert(stdx.no_padding(VSRState));
    }

    /// Monotonicity across the sequence chain (TB's rule over the slimmed
    /// seats): the replica identity is invariant and the view, log view and
    /// commit frontier only move forward. Anything else is a fork-class
    /// refusal (`error.VSRStateNotMonotonic`).
    pub fn monotonic(old: VSRState, new: VSRState) bool {
        assert(old.replica_id == new.replica_id);

        if (old.view > new.view) return false;
        if (old.log_view > new.log_view) return false;
        if (old.commit_max > new.commit_max) return false;
        return true;
    }

    /// The genesis state for a data file formatted at `view` under
    /// `replica_id`.
    pub fn root(options: struct {
        replica_id: u128,
        view: u32,
    }) VSRState {
        return .{
            .replica_id = options.replica_id,
            .commit_max = 0,
            .log_view = options.view,
            .view = options.view,
        };
    }
};

const testing = std.testing;

test "state: the ordered seats pack with zero padding" {
    comptime {
        assert(@sizeOf(VSRState) == 32);
        assert(@offsetOf(VSRState, "replica_id") == 0);
        assert(@offsetOf(VSRState, "commit_max") == 16);
        assert(@offsetOf(VSRState, "log_view") == 24);
        assert(@offsetOf(VSRState, "view") == 28);
        assert(stdx.no_padding(VSRState));
    }
}

test "state: monotonic over every assignment of the three counters" {
    // The closed domain of the moving seats (view, log_view, commit_max):
    // every old/new pair over {0, 1, 2}³ × {0, 1, 2}³ — forward or equal
    // is monotone, any regression is not. Exhaustive, no IO.
    for (0..27) |old_bits| {
        for (0..27) |new_bits| {
            const old = stateOf(old_bits);
            const new = stateOf(new_bits);
            const forward =
                old.view <= new.view and
                old.log_view <= new.log_view and
                old.commit_max <= new.commit_max;
            try testing.expectEqual(forward, VSRState.monotonic(old, new));
        }
    }
}

test "state: the root state is monotone under itself" {
    // The identity invariant (equal replica ids) is asserted, not returned:
    // the quorum machinery separates identity cohorts before it ever calls
    // monotonic, so every legal call compares one identity's seats.
    const a = VSRState.root(.{ .replica_id = 1, .view = 3 });
    try testing.expectEqual(@as(u32, 3), a.view);
    try testing.expectEqual(@as(u32, 3), a.log_view);
    try testing.expectEqual(@as(u64, 0), a.commit_max);
    try testing.expect(VSRState.monotonic(a, a));
    const b = VSRState.root(.{ .replica_id = 1, .view = 4 });
    try testing.expect(VSRState.monotonic(a, b));
}

fn stateOf(bits: usize) VSRState {
    return .{
        .replica_id = 1,
        .commit_max = @as(u64, @intCast(bits % 3)),
        .log_view = @as(u32, @intCast((bits / 3) % 3)),
        .view = @as(u32, @intCast((bits / 9) % 3)),
    };
}
