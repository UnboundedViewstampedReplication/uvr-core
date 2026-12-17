//! NEW  — zig/uvr/store.zig
//!
//! Synchronous driver over the VENDORED TB IO subsystem (zig/io/*.zig — the
//! real per-OS direct block-IO layer: io_uring on linux, kqueue+F_NOCACHE on
//! darwin, IOCP on windows) and the vendored superblock quorum logic. The
//! consumer (examples/uvr-reincarnation) is a sync C-ABI caller, so
//! completions are drained synchronously; every read and write goes through
//! TB's IO (open_data_file: O_DSYNC + F_NOCACHE + flock, F_FULLFSYNC flush on
//! darwin; O_DIRECT on linux).
//!
//! Data-file layout (see vsr.Zone): four superblock copies (one 4 KiB
//! two-section record each — see zig/vsr/superblock.zig), a 32 KiB
//! membership ops WAL (8 sector-sized slots), one 4 KiB checkpoint block.
//!
//! THE MARKER TRANSITION MACHINE (§5.1 of `docs/uvr-durability-model.md`;
//! the pure Rust twin `src/lifecycle-seam.rs`, whose `Marker`,
//! `classify` and `restart` this store mirrors over real IO). UVR performs
//! no disk flushes on the normal path: the superblock markers are an ordered
//! transition system, each state naming the transition that must have
//! completed for it to exist —
//!
//! ```text
//! Running ──stop──> Stopping ──drain──> Stopped ──boot, 2-of-4──> Restarting
//!                   (4x write)  flush     (4x write)              (4x write)
//!                               WALs + grids
//! Running ──crash──> (markers unchanged) ──boot, no 2-of-4 Stopped──> Joining
//!                                                        (MINT, 4x write)
//! ```
//!
//! T1 — the stop command (`begin_stop`) writes `stopping` 4x; the drain —
//! the HOST flushes WALs and grids — sits STRICTLY between the two marker
//! writes; `finish_stop` writes `stopped` 4x. The marker order IS the
//! drain's proof: a `stopped` copy vouches for the WAL under it. No
//! `started` state is written: no safety logic looks for `started`, it
//! looks for `stopped` — the extra superblock write buys no safety and is
//! elided. T2 — the boot (`open`) reads the working quorum at the open
//! threshold (2-of-4) and its winning cohort's verdict: ≥2 `stopped` is
//! the clean stop, so the node continues under the same identity and
//! writes `restarting` 4x. T3 — anything else — a crash, a torn marker
//! set, or death mid-join — means the identity is dead: the boot MINTS a
//! fresh random UUIDv7 identity (`mint`, never derived from the dead one,
//! never a "+1" bump) and writes `joining` 4x. The word is reincarnation.
//! Marker writes are startup/shutdown-only, durable-on-write through the
//! IO layer's sync path, and are the only disk traffic outside the stop
//! path; the boot's uniform 4x write is also the repair (every
//! disagreeing copy rewritten).

const std = @import("std");
const assert = std.debug.assert;
const mem = std.mem;
const posix = std.posix;

const IO = @import("../io.zig").IO;
const constants = @import("../constants.zig");
const vsr = @import("../vsr.zig");
const superblock_mod = @import("../vsr/superblock.zig");
const membership = @import("membership.zig");
const stdx = @import("stdx");

pub const SuperBlockHeader = superblock_mod.SuperBlockHeader;
pub const superblock_copies = constants.superblock_copies;
pub const copy_size = superblock_mod.superblock_copy_size;
pub const data_file_size_min = superblock_mod.data_file_size_min;
pub const members_capacity = superblock_mod.members_capacity;

/// The open threshold: 2 of 4 (the vendored TB quorum table).
pub const open_threshold: u8 = superblock_mod.Quorums.Threshold.open.count();

const io_entries_max: u12 = 64;

/// MINT a fresh random UUIDv7 identity — the identity law
/// (`docs/uvr-io-obligations.md` §5): 128 bits the core carries, minted
/// fresh on every dirty boot, never derived from a counter, never derived
/// from the host identifier, never derived from the dead identity. A
/// UUIDv7 carries the unix millisecond timestamp in its high 48 bits plus
/// 74 random bits, with the version and variant bits pinned — so a mint is
/// never zero and is fresh with overwhelming probability. This replaces
/// the deleted "+1" bump outright: the bump was derivation (a crashed
/// identity's successor was readable off the record), the mint is not.
pub fn mint() u128 {
    var bytes: [16]u8 = undefined;
    std.crypto.random.bytes(&bytes);
    const ms: u64 = @as(u64, @intCast(std.time.milliTimestamp())) & 0xFFFF_FFFF_FFFF;
    // The UUIDv7 field layout over the big-endian 16-byte image:
    //   unix_ts_ms (48) | ver (4) | rand_a (12) | var (2) | rand_b (62)
    bytes[0] = @truncate(ms >> 40);
    bytes[1] = @truncate(ms >> 32);
    bytes[2] = @truncate(ms >> 24);
    bytes[3] = @truncate(ms >> 16);
    bytes[4] = @truncate(ms >> 8);
    bytes[5] = @truncate(ms);
    bytes[6] = (bytes[6] & 0x0F) | 0x70;
    bytes[8] = (bytes[8] & 0x3F) | 0x80;
    return std.mem.readInt(u128, &bytes, .big);
}

/// One superblock copy's marker (§5.1; the Rust twin's `Marker`): one state
/// of the ordered marker transition system, as written by T1/T2/T3. Each
/// state names the transition that must have completed for it to exist:
///
/// ```text
/// Running ──stop──> Stopping ──drain──> Stopped ──boot, 2-of-4──> Restarting
/// Running ──crash──> (markers unchanged) ──boot, no 2-of-4 Stopped──> Joining
/// ```
///
/// No `started` state is written: no safety logic looks for `started`, it
/// looks for `stopped` — the extra superblock write buys no safety and is
/// elided.
///
/// The unnamed values (`_`) are READ-PATH ONLY, never written: the marker
/// seat sits under the checksum mask (a torn marker write must not fork the
/// checksum), so a value that is not one of the four written states — bit
/// rot — still arrives with a valid checksum. Such a copy votes in its
/// identity cohort (its `uvr_incarnation` is checksummed) but never as
/// `stopped`: it can vouch for no transition.
pub const Marker = enum(u32) {
    /// T1's first half: the stop command was received (`Running ──stop──>
    /// stopping`, 4x). The node has stopped sending; the drain — the host
    /// flushes WALs and grids — has not yet been proven, so this state
    /// vouches for nothing.
    stopping = 0,
    /// T1's second half: the `stopping ──drain──> stopped` transition
    /// completed (4x). The drain happened strictly between the `stopping`
    /// write and this one, so this state vouches for the WAL under it:
    /// there is no amnesiac risk under a `stopped` marker.
    stopped = 1,
    /// T2: the `stopped ──boot, 2-of-4──> restarting` transition completed
    /// (4x). The node restarted a CONTROLLED shutdown under the same
    /// identity: a member with complete state, no amnesia, ticking the
    /// full protocol — suspecting a silent primary like any backup.
    restarting = 2,
    /// T3: the `crash ──boot, no 2-of-4 stopped──> joining` transition
    /// completed (fresh mint, 4x). The identity was reincarnated under a
    /// freshly minted UUIDv7 incarnation: NOT a member — it neither votes
    /// nor drives view change — until the forced sequence seats it.
    joining = 3,
    _,
};

/// One superblock copy's boot view: the identity the copy vouches for and
/// its marker (the Rust twin's `CopyState`).
pub const CopyState = struct {
    /// The identity this copy vouches for (uuid-shaped: 128 bits, never a
    /// counter).
    identity: u128,
    /// The copy's marker.
    marker: Marker,
};

/// The boot's cohort view of the four copies: `null` where the copy is not
/// a member of the working copyset (a torn sector's checksum failed, or a
/// stale sequence), so it cannot vote.
pub const CohortView = [superblock_copies]?CopyState;

/// The quorum read's verdict (§5.1; the Rust twin's `RestartClass`): did the
/// `stopping ──drain──> stopped` transition complete?
pub const RestartClass = enum {
    /// The winning cohort holds ≥2 `stopped` copies: the transition
    /// completed, the drain is proven, there is no amnesiac risk — the
    /// clean stop.
    stopped,
    /// No stopped quorum — a crash, a torn marker set, or death mid-join:
    /// no controlled shutdown. This identity is dead.
    not_stopped,
};

/// What a restart decided (§5.1's decision table; the Rust twin's
/// `RestartDecision`). The mint replaces the deleted bump: the fresh
/// identity is a newly minted UUIDv7, never derived from the dead one.
pub const RestartDecision = union(enum) {
    /// A stopped quorum: continue under the same identity — a member with
    /// complete state, no amnesia — and write `restarting` to all four
    /// copies (the boot of a controlled shutdown).
    continued: u128,
    /// No stopped quorum: the identity is dead. Mint a fresh UUIDv7 —
    /// never the dead identity, never derived from it — and write
    /// `joining` to all four copies. The pair IS the commitment: the wire
    /// phase always follows.
    minted: struct { old: u128, fresh: u128 },
};

/// Why a restart refused (§5.1; the Rust twin's `RestartRefusal`). The
/// deleted `IdentityExhausted` is gone with the bump: a mint cannot
/// exhaust the identity space.
pub const RestartRefusal = error{
    /// No identity cohort reaches the open threshold — 2 of 4: the marker
    /// set is torn beyond the quorum read.
    QuorumLost,
};

/// The quorum read's answer: the verdict and the quorum-resolved identity.
pub const Verdict = struct {
    class: RestartClass,
    /// The identity the winning cohort carries — the identity the boot
    /// continues (T2) or supersedes (T3).
    identity: u128,
};

/// What a restart decided and the 4x marker write the decision leaves on
/// disk (§5.1's decision table).
pub const Restart = struct {
    decision: RestartDecision,
    /// The uniform 4x write: `(identity, restarting)` for a stopped quorum,
    /// `(fresh, joining)` for a mint. This IS the repair — every copy that
    /// disagreed with the working quorum is rewritten from the decision,
    /// 4-of-4, satisfying the repair-to-≥3-of-4 behaviour.
    written: [superblock_copies]CopyState,
};

/// The quorum read (§5.1; the Rust twin's `classify`). The boot question is
/// *did the transition complete?*, answered at the open threshold — 2 of 4.
/// The copies agreeing on one identity form a cohort; a cohort reaching the
/// open threshold is a working cohort; the winner is the HIGHEST-identity
/// working cohort — higher-identity-wins INSIDE the working quorum, never
/// the highest identity observed across all copies, which a lone stale or
/// superseded copy cannot impose. The verdict reads the winner's cohort:
/// `stopped` ⟺ it holds ≥2 `stopped` copies; anything else is not stopped.
///
/// Over the machine's written states (uniform 4x writes per transition) the
/// winner cohort is all four copies, so the read is exactly "2-of-4 copies
/// hold `stopped`"; the cohort rule is what the torn cases need. Returns
/// `null` when no cohort reaches the threshold — the torn marker set with
/// no quorum (the store's `error.QuorumLost`).
pub fn classify(view: CohortView) ?Verdict {
    // Per identity: how many copies carry it, and how many of those hold
    // `stopped` (the state right of the stopping──drain──>stopped
    // transition).
    var cohorts: [superblock_copies]struct { identity: u128, count: u8, stopped: u8 } = undefined;
    var cohort_count: usize = 0;
    for (view) |slot| {
        const copy = slot orelse continue;
        for (cohorts[0..cohort_count]) |*cohort| {
            if (cohort.identity != copy.identity) continue;
            cohort.count += 1;
            cohort.stopped += @intFromBool(copy.marker == .stopped);
            break;
        } else {
            cohorts[cohort_count] = .{
                .identity = copy.identity,
                .count = 1,
                .stopped = @intFromBool(copy.marker == .stopped),
            };
            cohort_count += 1;
        }
    }
    // The winner: the highest-identity cohort that reaches the open
    // threshold. A lone stale or superseded copy cannot impose its
    // identity.
    var winner: ?usize = null;
    for (cohorts[0..cohort_count], 0..) |cohort, index| {
        if (cohort.count < open_threshold) continue;
        if (winner == null or cohort.identity > cohorts[winner.?].identity) winner = index;
    }
    const w = winner orelse return null;
    return .{
        .class = if (cohorts[w].stopped >= open_threshold) .stopped else .not_stopped,
        .identity = cohorts[w].identity,
    };
}

/// A restart: the quorum read, the decision, and the 4x marker write the
/// decision leaves on disk (§5.1's decision table; the Rust twin's
/// `restart`).
///
/// * Stopped quorum → `.continued`: continue under the same identity — a
///   member with complete state — and write `(identity, restarting)` 4x.
/// * No stopped quorum → `.minted`: the identity is dead; seat the freshly
///   minted UUIDv7 `fresh` (the caller's `mint()` — the mint is never
///   derived from the dead identity, and the identity law pins
///   `fresh != old` here) and write `(fresh, joining)` 4x. A node dying
///   mid-join reads no stopped quorum and reincarnates again — the table
///   makes that fall out.
pub fn restart(view: CohortView, fresh: u128) RestartRefusal!Restart {
    const verdict = classify(view) orelse return error.QuorumLost;
    switch (verdict.class) {
        .stopped => return .{
            .decision = .{ .continued = verdict.identity },
            .written = @splat(.{ .identity = verdict.identity, .marker = .restarting }),
        },
        .not_stopped => {
            // The identity law: the mint is never the dead identity.
            assert(fresh != verdict.identity);
            return .{
                .decision = .{ .minted = .{ .old = verdict.identity, .fresh = fresh } },
                .written = @splat(.{ .identity = fresh, .marker = .joining }),
            };
        },
    }
}

/// What the boot (`Store.open`) decided and now runs under.
pub const Info = struct {
    /// The quorum-resolved identity: the one the boot continued (T2) or
    /// superseded (T3).
    identity: u128,
    /// The identity the node now runs under: `identity` (T2) or the fresh
    /// mint (T3).
    incarnation: u128,
    /// The boot's marker write: `.restarting` (T2) or `.joining` (T3).
    marker: Marker,
    /// The replayed membership state.
    member_count: u32,
};

pub const Store = struct {
    io: IO,
    dir_fd: IO.fd_t,
    fd: IO.fd_t = IO.INVALID_FILE,
    file_name: [:0]const u8,
    /// Working superblock header (TB's "working" header). UNDEFINED until
    /// a format or open completes — the `booted` flag below is the only
    /// legal guard against reading it, and every caller that can see an
    /// incomplete store (the C-ABI accessors) refuses while it is down.
    working: SuperBlockHeader = undefined,
    /// Set ONLY when a format or open completed: the working record and
    /// the replayed membership state are defined. Never zero-initialised
    /// to mask an unbooted read — the boundary refuses instead.
    booted: bool = false,
    /// Checkpoint-interval knob (host concern; 0 = only before WAL wrap).
    checkpoint_interval: u64 = constants.membership_checkpoint_interval_default,
    /// Replayed membership state.
    state: membership.State = .{},
    wal_last_checksum: u128 = 0,
    wal_last_sequence: u64 = 0,
    wal_count: u64 = 0,

    pub fn init(dir_path: []const u8, file_name: [:0]const u8) !Store {
        comptime {
            assert(@sizeOf(SuperBlockHeader) == copy_size);
        }
        var self: Store = .{
            .io = try IO.init(io_entries_max, 0),
            .dir_fd = undefined,
            .file_name = file_name,
        };
        errdefer self.io.deinit();

        self.dir_fd = try IO.open_dir(dir_path);
        errdefer posix.close(self.dir_fd);
        return self;
    }

    pub fn deinit(self: *Store) void {
        // A boot that failed before the data file opened leaves `fd` at
        // its INVALID_FILE default — closing that is a race-class BADF.
        // Same unbooted-state discipline as the capi gate: the incomplete
        // store is refused, never operated on.
        if (self.fd != IO.INVALID_FILE) posix.close(self.fd);
        posix.close(self.dir_fd);
        self.io.deinit();
    }

    /// Format a fresh data file: four copies of the first superblock
    /// header — the pristine DRAINED copyset, marker `stopped` (everything
    /// format wrote is already on disk through the sync path, so the empty
    /// WAL is vouchsafed and the first boot's 2-of-4 `stopped` read is the
    /// clean stop) — a zeroed WAL, and the empty checkpoint block. The
    /// host coordinate pair (`cluster: u128`, `system: u128` — the record's
    /// guard, both at full identity width) is stamped into every copy; no
    /// format version is written — the record carries none.
    pub fn format(self: *Store, cluster: u128, system: u128, incarnation: u128) !void {
        var header = SuperBlockHeader{
            .system = system,
            .sequence = 0,
            .cluster = cluster,
            .uvr_incarnation = incarnation,
            .uvr_marker = @intFromEnum(Marker.stopped),
            .replica_id = vsr.root_members(cluster)[0],
        };
        stamp_members(&header, &self.state);
        header.set_checksum();

        self.fd = try IO.open_data_file(
            &self.io,
            self.dir_fd,
            self.file_name,
            data_file_size_min,
            .format,
            .direct_io_required,
        );

        try self.write_all_copies(&header);
        try self.checkpoint();
        self.working = header;
        self.wal_last_checksum = 0;
        self.wal_last_sequence = 0;
        self.wal_count = 0;
        self.booted = true;
    }

    /// THE BOOT (§5.1's decision table): read all four copies, resolve the
    /// working quorum at the open threshold (2-of-4, latest sequence wins —
    /// the deleted parent chain's work is done by checksum validity, the
    /// coordinate guard, the identity cohort, and the marker machine), read
    /// the verdict off the winning cohort's markers (2-of-4 `stopped` ⟺ the
    /// clean stop), then write the decision 4x: `.restarting` under the
    /// same identity (T2) or `.joining` under a freshly minted UUIDv7 (T3).
    /// The uniform 4x write is the repair — every copy that disagreed with
    /// the working quorum is rewritten, 4-of-4, satisfying the
    /// repair-to-≥3-of-4 behaviour. Finally replay checkpoint + WAL suffix
    /// into the membership state: a `stopped` marker vouches for the WAL
    /// under it (T1's drain proof), and a minted identity still replays its
    /// past-life state — the announcement carries it.
    ///
    /// The host coordinate pair is checked against the working quorum
    /// before anything is decided — a misdirected read (wrong `cluster` or
    /// wrong `system`) refuses with `error.HostMismatch` and nothing is
    /// rewritten. No format version is consulted: the record carries none.
    pub fn open(self: *Store, cluster: u128, system: u128) !Info {
        // The store owns one data-file fd; opening replaces it.
        if (self.fd != IO.INVALID_FILE) {
            posix.close(self.fd);
            self.fd = IO.INVALID_FILE;
        }
        self.fd = try IO.open_data_file(
            &self.io,
            self.dir_fd,
            self.file_name,
            data_file_size_min,
            .open,
            .direct_io_required,
        );

        var copies: [superblock_copies]SuperBlockHeader = undefined;
        for (&copies, 0..) |*copy, i| {
            copy.* = try self.read_copy(@intCast(i));
            copy.copy = @intCast(i); // checksum excludes `copy` (TB design)
        }

        // The working quorum at the open threshold: 2 of 4.
        var quorums = superblock_mod.Quorums{};
        const working = try quorums.working(&copies, .open);

        // The host coordinate pair — the record's guard — checked before
        // the boot decides anything. A misdirected read refuses; no format
        // version is consulted (the record carries none).
        if (working.header.cluster != cluster or working.header.system != system) {
            return error.HostMismatch;
        }

        // The cohort view: the working copyset's (identity, marker) pairs
        // — the Rust twin's `SuperblockCopies`. Copies outside the working
        // copyset (torn sectors, stale sequences) do not vote.
        var view: CohortView = @splat(null);
        for (&copies, 0..) |*copy, i| {
            if (copy.valid_checksum() and copy.sequence == working.header.sequence) {
                view[i] = .{
                    .identity = copy.uvr_incarnation,
                    // The marker seat sits under the checksum mask, so a
                    // value that is not a written state still decodes; it
                    // votes in its cohort but never as `stopped`.
                    .marker = @enumFromInt(copy.uvr_marker),
                };
            }
        }

        const outcome = try restart(view, mint());
        const quorum_identity = switch (outcome.decision) {
            .continued => |identity| identity,
            .minted => |pair| pair.old,
        };
        const boot_marker: Marker = switch (outcome.decision) {
            .continued => .restarting,
            .minted => .joining,
        };

        // Replay the membership state FIRST — the boot write's members
        // table carries the node's current member list, so the table is
        // stamped from the replayed state, not the pre-replay one.
        try self.load_membership();

        // The boot write: a new copyset — sequence advanced — carrying the
        // decision. Durable-on-write through the IO layer's sync path, and
        // the only disk traffic the boot produces.
        var header = working.header.*;
        header.sequence = working.header.sequence + 1;
        header.uvr_incarnation = switch (outcome.decision) {
            .continued => quorum_identity,
            .minted => |pair| pair.fresh,
        };
        header.uvr_marker = @intFromEnum(boot_marker);
        stamp_members(&header, &self.state);
        header.set_checksum();
        try self.write_all_copies(&header);
        self.working = header;
        self.booted = true;

        return .{
            .identity = quorum_identity,
            .incarnation = header.uvr_incarnation,
            .marker = boot_marker,
            .member_count = self.state.count,
        };
    }

    /// T1's first half (§5.1; the Rust twin's `begin_stop`): the stop
    /// command — `Running ──stop──> stopping`, written to all four copies.
    /// The node has stopped sending; no disk flush sits on the protocol's
    /// hot path. The drain — flushes of the WALs and grids — is the HOST's
    /// and sits strictly between this write and `finish_stop`.
    pub fn begin_stop(self: *Store) !void {
        try self.advance_marker(.stopping);
    }

    /// T1's second half (§5.1; the Rust twin's `finish_stop`): the drain's
    /// proof — `stopping ──drain──> stopped`, written to all four copies,
    /// callable only AFTER the host drain completed. The marker order IS
    /// the drain's proof: the drain happened strictly between the
    /// `stopping` write and this one, so a `stopped` copy vouches for the
    /// WAL under it, and 2-of-4 `stopped` at the next boot proves the
    /// clean stop with no amnesiac risk. A stop that dies partway still
    /// reads clean on the surviving quorum, correctly: the flush had
    /// already completed before the first `stopped` write.
    pub fn finish_stop(self: *Store) !void {
        try self.advance_marker(.stopped);
    }

    /// One marker transition: a new copyset — sequence advanced — carrying
    /// `marker` under the live identity and the node's current member
    /// list, written to all four copies through the IO layer's sync path
    /// (durable-on-write).
    fn advance_marker(self: *Store, marker: Marker) !void {
        var header = self.working;
        header.sequence = self.working.sequence + 1;
        header.uvr_marker = @intFromEnum(marker);
        stamp_members(&header, &self.state);
        header.set_checksum();
        try self.write_all_copies(&header);
        self.working = header;
    }

    /// Apply one membership op: append to the ops WAL (hash-chained), then
    /// apply to the in-memory state. Checkpoint policy runs BEFORE the WAL
    /// wraps (live entries are never overwritten; the WAL restarts at slot 0
    /// after each checkpoint) or every `checkpoint_interval` ops.
    pub fn op(self: *Store, wal_op: membership.Op, identity: u128, weight: u16, learner: bool) !void {
        if (self.wal_count == membership.wal_slot_count) {
            try self.checkpoint();
        } else if (self.checkpoint_interval > 0 and
            self.wal_count > 0 and
            self.wal_count % self.checkpoint_interval == 0)
        {
            try self.checkpoint();
        }

        var slot = membership.WALSlot{
            .parent = self.wal_last_checksum,
            .sequence = self.wal_last_sequence + 1,
            .member_identity = identity,
            .weight = weight,
            .learner = @intFromBool(learner),
            .op = wal_op,
        };
        try self.state.apply(wal_op, identity, weight, learner);
        slot.set_checksum();

        const offset = vsr.Zone.start(.membership_wal) +
            (self.wal_count % membership.wal_slot_count) * membership.wal_slot_size;
        try self.write_sectors(&slot, offset);

        self.wal_last_checksum = slot.checksum;
        self.wal_last_sequence = slot.sequence;
        self.wal_count += 1;
    }

    /// Flush the FULL membership state into the ONE 4KiB checkpoint block and
    /// restart the WAL at slot 0, chained from the checkpoint.
    pub fn checkpoint(self: *Store) !void {
        const block = membership.Checkpoint.encode(
            &self.state,
            self.wal_last_checksum,
            self.wal_last_sequence,
        );
        try self.write_sectors(&block, vsr.Zone.start(.checkpoint));
        self.wal_count = 0;
    }

    fn load_membership(self: *Store) !void {
        var block: membership.Checkpoint align(16) = std.mem.zeroes(membership.Checkpoint);
        try self.read_sectors(std.mem.asBytes(&block), vsr.Zone.start(.checkpoint));
        const decoded = membership.Checkpoint.decode(&block) catch return error.QuorumLost;

        var slots: [membership.wal_slot_count]membership.WALSlot align(16) =
            std.mem.zeroes([membership.wal_slot_count]membership.WALSlot);
        try self.read_sectors(std.mem.asBytes(&slots), vsr.Zone.start(.membership_wal));

        const replayed = membership.replay(
            decoded.state,
            decoded.wal_last_checksum,
            decoded.wal_last_sequence,
            slots[0..],
        ) catch return error.QuorumLost;

        self.state = replayed.state;
        self.wal_last_checksum = replayed.wal_last_checksum;
        self.wal_last_sequence = replayed.wal_last_sequence;
        self.wal_count = replayed.wal_count;
    }

    fn write_all_copies(self: *Store, header: *SuperBlockHeader) !void {
        var copies: [superblock_copies]u8 = undefined;
        for (&copies, 0..) |*c, i| c.* = @intCast(i);
        try self.write_copies(header, copies[0..]);
    }

    fn write_copies(self: *Store, header: *SuperBlockHeader, copies: []const u8) !void {
        for (copies) |copy| {
            var staged = header.*;
            staged.copy = copy;
            // The checksum excludes `copy` (TB design): one checksum covers
            // all four copies.
            try self.write_sectors(&staged, superblock_mod.copy_offset(copy));
        }
        // The marker machine's writes are uniform 4x (the boot write and
        // T1's pair), which repairs every disagreeing copy; a partial
        // write is the torn-write case the boot's cohort read resolves.
        assert(copies.len <= superblock_copies);
    }

    fn read_copy(self: *Store, copy: u32) !SuperBlockHeader {
        var header: SuperBlockHeader align(16) = undefined;
        try self.read_sectors(std.mem.asBytes(&header), superblock_mod.copy_offset(copy));
        return header;
    }

    fn write_sectors(self: *Store, buffer: anytype, offset: u64) !void {
        const bytes = std.mem.asBytes(buffer);
        assert(bytes.len % constants.sector_size == 0);
        var ctx = IoContext{};
        var completion: IO.Completion = undefined;
        self.io.write(
            *IoContext,
            &ctx,
            write_callback,
            &completion,
            self.fd,
            bytes,
            offset,
        );
        try self.drive(&ctx);
        if (ctx.err) return error.IoWriteFailed;
    }

    fn read_sectors(self: *Store, buffer: []u8, offset: u64) !void {
        assert(buffer.len % constants.sector_size == 0);
        var ctx = IoContext{};
        var completion: IO.Completion = undefined;
        self.io.read(
            *IoContext,
            &ctx,
            read_callback,
            &completion,
            self.fd,
            buffer,
            offset,
        );
        try self.drive(&ctx);
        if (ctx.err) return error.IoReadFailed;
    }

    const IoContext = struct {
        done: bool = false,
        err: bool = false,
    };

    fn write_callback(
        ctx: *IoContext,
        completion: *IO.Completion,
        result: IO.WriteError!usize,
    ) void {
        _ = completion;
        if (result) |_| {
            ctx.done = true;
        } else |_| {
            ctx.err = true;
            ctx.done = true;
        }
    }

    fn read_callback(
        ctx: *IoContext,
        completion: *IO.Completion,
        result: IO.ReadError!usize,
    ) void {
        _ = completion;
        if (result) |_| {
            ctx.done = true;
        } else |_| {
            ctx.err = true;
            ctx.done = true;
        }
    }

    fn drive(self: *Store, ctx: *IoContext) !void {
        var attempts: usize = 0;
        while (!ctx.done) {
            attempts += 1;
            if (attempts > 1_000_000) return error.IoTimeout;
            try self.io.run_for_ns(1_000);
        }
    }
};

/// Stamp the node's current member list into the record's members table
/// (section 2): the identities, sorted, zero-padded past `members_count`.
/// Membership is WAL state, so the table is restamped at every copyset
/// write — a copyset's table may legitimately differ from its
/// predecessor's, which is why the monotone seats of
/// zig/vsr/state.zig do not include it.
fn stamp_members(header: *SuperBlockHeader, state: *const membership.State) void {
    header.members_count = state.count;
    assert(state.count <= members_capacity);
    var table: [members_capacity]u128 = @splat(0);
    for (state.members[0..state.count], 0..) |member, i| table[i] = member.identity;
    std.mem.sort(u128, table[0..state.count], {}, std.sort.asc(u128));
    header.members = table;
}

// ---------------------------------------------------------------------------
// Tests (the Zig convention: with the module). The pure machine is driven
// over the closed 4-copy domain exactly as the Rust twin's exhaustive
// assignment corpus (tests/reincarnation.rs, class D); the disk paths pin
// T1/T2/T3 through the real IO layer.
// ---------------------------------------------------------------------------

const testing = std.testing;

const test_file_name: [:0]const u8 = "uvr-store-test.bin";
/// Obviously-demo host coordinate pair (never version numbers): the
/// record's guard, both seats at full u128 width.
const test_cluster: u128 = 0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF;
const test_system: u128 = 0x0DD1_C0DE_0DD1_C0DE_0DD1_C0DE_0DD1_C0DE;

/// A uniform copyset at one identity, `marks` in slot order.
fn copiesOf(marks: [superblock_copies]Marker, identity: u128) CohortView {
    var view: CohortView = @splat(null);
    for (&view, marks) |*slot, mark| slot.* = .{ .identity = identity, .marker = mark };
    return view;
}

/// The four written marker states, in tag order (the closed domain).
const marker_states = [_]Marker{ .stopping, .stopped, .restarting, .joining };

/// A UUIDv7 shape check over the big-endian 16-byte image: the version
/// nibble (byte 6's high nibble) is 7 and the variant bits (byte 8's top
/// two) are 0b10.
fn is_uuidv7(identity: u128) bool {
    return ((identity >> 76) & 0xF) == 0x7 and ((identity >> 62) & 0x3) == 0b10;
}

test "the closed 4-copy domain is exhaustive: 2-of-4 stopped is the clean stop, every other assignment mints" {
    // Every assignment of the four marker states to four copies — 4⁴ =
    // 256, all cheap, no IO. For each assignment: the verdict is `stopped`
    // ⟺ ≥2 copies hold `stopped`; the quorum-resolved identity is the
    // single written identity; a stopped quorum continues under it and
    // writes `restarting` 4x; every non-clean assignment mints — a crash,
    // a torn marker set, and death mid-join all reincarnate — and writes
    // `joining` 4x under the FRESH identity, never the dead one.
    for (0..256) |bits| {
        const marks = [superblock_copies]Marker{
            marker_states[bits & 3],
            marker_states[(bits >> 2) & 3],
            marker_states[(bits >> 4) & 3],
            marker_states[(bits >> 6) & 3],
        };
        const stored = copiesOf(marks, 7);
        var stopped_count: u8 = 0;
        for (marks) |mark| stopped_count += @intFromBool(mark == .stopped);
        const clean = stopped_count >= 2;
        const found = classify(stored) orelse return error.TestUnexpectedResult;
        try testing.expectEqual(@as(u128, 7), found.identity);
        try testing.expectEqual(clean, found.class == .stopped);
        // A distinct fresh mint per assignment (the caller's mint()).
        const fresh: u128 = 0x0123_4500_0000_0000_0000_0000_0000_0000 + @as(u128, @intCast(bits));
        const outcome = try restart(stored, fresh);
        switch (outcome.decision) {
            .continued => |identity| {
                try testing.expectEqual(@as(u128, 7), identity);
                try testing.expect(clean);
                for (outcome.written) |copy| {
                    try testing.expectEqual(@as(u128, 7), copy.identity);
                    try testing.expectEqual(Marker.restarting, copy.marker);
                }
            },
            .minted => |pair| {
                try testing.expect(!clean);
                try testing.expectEqual(@as(u128, 7), pair.old);
                try testing.expectEqual(fresh, pair.fresh);
                for (outcome.written) |copy| {
                    try testing.expectEqual(fresh, copy.identity);
                    try testing.expectEqual(Marker.joining, copy.marker);
                }
            },
        }
    }

    // Death mid-join: all-`joining` reads no stopped quorum, mints, writes
    // `joining` again — and the rewritten set reincarnates AGAIN under yet
    // another fresh mint; the commitment never wedges and the dead
    // identities never return.
    const mid_join = copiesOf(.{ .joining, .joining, .joining, .joining }, 7);
    const first = try restart(mid_join, 0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_A001);
    try testing.expectEqual(@as(u128, 7), first.decision.minted.old);
    const fresh_one = first.decision.minted.fresh;
    const second = try restart(
        copiesOf(.{ .joining, .joining, .joining, .joining }, fresh_one),
        0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_A002,
    );
    try testing.expectEqual(fresh_one, second.decision.minted.old);
    try testing.expect(second.decision.minted.fresh != fresh_one);
    for (second.written) |copy| {
        try testing.expectEqual(second.decision.minted.fresh, copy.identity);
        try testing.expectEqual(Marker.joining, copy.marker);
    }
}

test "the identity is resolved inside the working quorum: a lone higher copy cannot impose" {
    // The highest identity whose cohort reaches the open threshold wins;
    // a copy whose cohort falls short cannot impose it — never
    // highest-observed-across-all. The mint seats what the caller passes.
    var higher_cohort = copiesOf(.{ .joining, .joining, .joining, .joining }, 7);
    higher_cohort[0] = .{ .identity = 9, .marker = .joining };
    higher_cohort[1] = .{ .identity = 9, .marker = .joining };
    const found = classify(higher_cohort) orelse return error.TestUnexpectedResult;
    try testing.expectEqual(RestartClass.not_stopped, found.class);
    try testing.expectEqual(@as(u128, 9), found.identity);
    const outcome = try restart(higher_cohort, 0x7000_0000_0000_0000_0000_0000_0000_0099);
    try testing.expectEqual(@as(u128, 9), outcome.decision.minted.old);
    try testing.expectEqual(
        @as(u128, 0x7000_0000_0000_0000_0000_0000_0000_0099),
        outcome.decision.minted.fresh,
    );

    var lone_higher = copiesOf(.{ .joining, .joining, .joining, .joining }, 7);
    lone_higher[2] = .{ .identity = 12, .marker = .joining };
    const found_lone = classify(lone_higher) orelse return error.TestUnexpectedResult;
    try testing.expectEqual(@as(u128, 7), found_lone.identity);
    const lone = try restart(lone_higher, 0x7000_0000_0000_0000_0000_0000_0000_0088);
    try testing.expectEqual(@as(u128, 7), lone.decision.minted.old);
    try testing.expectEqual(
        @as(u128, 0x7000_0000_0000_0000_0000_0000_0000_0088),
        lone.decision.minted.fresh,
    );

    // A marker value that is not a written state votes in its identity
    // cohort but never as `stopped`: the rotted copy still carries its
    // checksummed identity, so the higher band cannot silently lose its
    // quorum and re-enter circulation.
    var rotted = copiesOf(.{ .stopped, .stopped, .stopped, .stopped }, 7);
    rotted[0] = .{ .identity = 9, .marker = @enumFromInt(77) };
    rotted[1] = .{ .identity = 9, .marker = .stopped };
    const found_rotted = classify(rotted) orelse return error.TestUnexpectedResult;
    try testing.expectEqual(@as(u128, 9), found_rotted.identity);
    try testing.expectEqual(RestartClass.not_stopped, found_rotted.class);
    const minted = try restart(rotted, 0x7000_0000_0000_0000_0000_0000_0000_0077);
    try testing.expectEqual(@as(u128, 9), minted.decision.minted.old);
    try testing.expectEqual(
        @as(u128, 0x7000_0000_0000_0000_0000_0000_0000_0077),
        minted.decision.minted.fresh,
    );
}

test "no cohort reaching the open threshold is quorum lost" {
    // Four copies, four identities: no cohort reaches 2-of-4.
    const torn: CohortView = .{
        .{ .identity = 1, .marker = .stopped },
        .{ .identity = 2, .marker = .stopped },
        .{ .identity = 3, .marker = .stopped },
        .{ .identity = 4, .marker = .stopped },
    };
    try testing.expect(classify(torn) == null);
    try testing.expectError(error.QuorumLost, restart(torn, 0x7000_0000_0000_0000_0000_0000_0000_0001));

    // No copies at all: nothing reaches the threshold.
    const empty: CohortView = @splat(null);
    try testing.expect(classify(empty) == null);
    try testing.expectError(error.QuorumLost, restart(empty, 0x7000_0000_0000_0000_0000_0000_0000_0002));
}

test "the mint is a fresh UUIDv7, never the dead identity" {
    // The identity law: the mint is random UUIDv7 — version and variant
    // bits pinned, never zero, never a "+1" of anything — so two mints
    // differ and neither is derived from a counter or the host
    // identifier. The deleted bump's exhaustion refusal is gone with it:
    // a crash at the very top of the identity space still mints.
    const one = mint();
    const two = mint();
    try testing.expect(is_uuidv7(one));
    try testing.expect(is_uuidv7(two));
    try testing.expect(one != two);
    try testing.expect(one != 0);
    try testing.expect(two != 0);

    const dead: u128 = std.math.maxInt(u128);
    const top = copiesOf(.{ .joining, .joining, .joining, .joining }, dead);
    const outcome = try restart(top, one);
    try testing.expectEqual(dead, outcome.decision.minted.old);
    try testing.expectEqual(one, outcome.decision.minted.fresh);
    // A clean stop at the top of the space still continues — no mint.
    const clean = copiesOf(.{ .stopped, .stopped, .restarting, .joining }, dead);
    const outcome_clean = try restart(clean, one);
    try testing.expectEqual(dead, outcome_clean.decision.continued);
}

test "continuation commitment: the identity only moves forward" {
    // No stopped quorum: mint; mint again — the identity never regresses
    // and the dead bands never return.
    const marks = [superblock_copies]Marker{ .restarting, .restarting, .restarting, .stopping };
    const fresh_one: u128 = 0x7000_0000_0000_0000_0000_0000_0000_1001;
    const fresh_two: u128 = 0x7000_0000_0000_0000_0000_0000_0000_1002;
    const first = try restart(copiesOf(marks, 7), fresh_one);
    try testing.expectEqual(fresh_one, first.decision.minted.fresh);
    const second = try restart(copiesOf(marks, fresh_one), fresh_two);
    try testing.expectEqual(fresh_one, second.decision.minted.old);
    try testing.expectEqual(fresh_two, second.decision.minted.fresh);
    // A clean stop then a restart continues the committed identity — never
    // a reversion to anything lower.
    const stopped = copiesOf(.{ .stopped, .stopped, .stopped, .stopped }, fresh_two);
    const third = try restart(stopped, 0);
    try testing.expectEqual(fresh_two, third.decision.continued);
    for (third.written) |copy| try testing.expectEqual(Marker.restarting, copy.marker);
}

/// A store over a fresh testing directory, with the data file formatted at
/// `incarnation` (the pristine drained copyset). The directory path is
/// carried by value, not borrowed: each reopen opens the same path by
/// name through a fresh `Store.init`.
const TestStore = struct {
    tmp: testing.TmpDir,
    dir_path_buf: [std.fs.max_path_bytes]u8,
    dir_path_len: usize,
    store: Store,

    fn deinit(self: *TestStore) void {
        self.store.deinit();
        self.tmp.cleanup();
    }

    fn dirPath(self: *const TestStore) []const u8 {
        return self.dir_path_buf[0..self.dir_path_len];
    }

    /// Close the current store and open the same data file again (the
    /// directory's flock is per-fd, so the old store must close first).
    fn reopen(self: *TestStore) !Store {
        self.store.deinit();
        return Store.init(self.dirPath(), test_file_name);
    }
};

fn formattedStore(incarnation: u128) !TestStore {
    var tmp = testing.tmpDir(.{});
    errdefer tmp.cleanup();
    var buf: [std.fs.max_path_bytes]u8 = undefined;
    const dir_path = try tmp.dir.realpath(".", &buf);
    var store = try Store.init(dir_path, test_file_name);
    errdefer store.deinit();
    try store.format(test_cluster, test_system, incarnation);
    return .{
        .tmp = tmp,
        .dir_path_buf = buf,
        .dir_path_len = dir_path.len,
        .store = store,
    };
}

/// A store over a fresh testing directory at a chosen host coordinate pair
/// (cluster, system) and incarnation — the alternating-bit pair and other
/// coordinate-specific cases format at their own coordinates.
fn formattedStoreAt(cluster: u128, system: u128, incarnation: u128) !TestStore {
    var tmp = testing.tmpDir(.{});
    errdefer tmp.cleanup();
    var buf: [std.fs.max_path_bytes]u8 = undefined;
    const dir_path = try tmp.dir.realpath(".", &buf);
    var store = try Store.init(dir_path, test_file_name);
    errdefer store.deinit();
    try store.format(cluster, system, incarnation);
    return .{
        .tmp = tmp,
        .dir_path_buf = buf,
        .dir_path_len = dir_path.len,
        .store = store,
    };
}

test "the boot continues a stopped store under the same identity and writes restarting" {
    // T2 on disk: the pristine `stopped` copyset (and the stopped copyset
    // T1 leaves) reads clean at 2-of-4, so the node continues under the
    // same identity and writes `restarting` 4x.
    var ts = try formattedStore(1);
    defer ts.deinit();

    const info = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u128, 1), info.identity);
    try testing.expectEqual(@as(u128, 1), info.incarnation);
    try testing.expectEqual(Marker.restarting, info.marker);
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expect(copy.valid_checksum());
        try testing.expectEqual(@intFromEnum(Marker.restarting), copy.uvr_marker);
        try testing.expectEqual(@as(u128, 1), copy.uvr_incarnation);
    }

    // The stop path T1: `stopping` 4x, then — the drain is the host's —
    // `stopped` 4x, each a new copyset (sequence advanced; the deleted
    // parent chain's linkage work is done by the checksum and the
    // sequence).
    try ts.store.begin_stop();
    const stopping = ts.store.working;
    try testing.expectEqual(@intFromEnum(Marker.stopping), stopping.uvr_marker);
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(@intFromEnum(Marker.stopping), copy.uvr_marker);
    }
    try ts.store.finish_stop();
    try testing.expectEqual(@intFromEnum(Marker.stopped), ts.store.working.uvr_marker);
    try testing.expect(ts.store.working.sequence == stopping.sequence + 1);
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(@intFromEnum(Marker.stopped), copy.uvr_marker);
    }

    // The controlled restart boots clean and continues the identity.
    ts.store = try ts.reopen();
    const again = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u128, 1), again.identity);
    try testing.expectEqual(@as(u128, 1), again.incarnation);
    try testing.expectEqual(Marker.restarting, again.marker);
}

test "a crash while running mints a fresh identity and writes joining" {
    // T3 on disk: a node whose markers hold `restarting` (the running
    // state's boot write) proves no controlled shutdown, so the identity
    // is dead — MINT a fresh UUIDv7, `joining` 4x — and death mid-join
    // reincarnates again, always under a fresh mint.
    var ts = try formattedStore(1);
    defer ts.deinit();

    _ = try ts.store.open(test_cluster, test_system); // the running state's boot write: restarting 4x
    ts.store = try ts.reopen(); // the crash: no stop, markers unchanged
    const first = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u128, 1), first.identity);
    try testing.expect(first.incarnation != 1);
    try testing.expect(is_uuidv7(first.incarnation));
    try testing.expectEqual(Marker.joining, first.marker);
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(@intFromEnum(Marker.joining), copy.uvr_marker);
        try testing.expectEqual(first.incarnation, copy.uvr_incarnation);
    }

    // Death mid-join: the joining copyset still proves no controlled
    // shutdown, so the node reincarnates again — another fresh mint.
    ts.store = try ts.reopen();
    const second = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(first.incarnation, second.identity);
    try testing.expect(second.incarnation != first.incarnation);
    try testing.expect(is_uuidv7(second.incarnation));
    try testing.expectEqual(Marker.joining, second.marker);

    // The reincarnated node stops cleanly and its next boot continues the
    // minted identity.
    try ts.store.begin_stop();
    try ts.store.finish_stop();
    ts.store = try ts.reopen();
    const clean = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(second.incarnation, clean.identity);
    try testing.expectEqual(second.incarnation, clean.incarnation);
    try testing.expectEqual(Marker.restarting, clean.marker);
}

test "a torn stop reads clean on the surviving quorum" {
    // 2-of-4 on disk: `finish_stop` torn after two copies leaves a
    // stopped quorum, and the boot continues the same identity — the
    // flush had already completed before the first `stopped` write.
    var ts = try formattedStore(1);
    defer ts.deinit();

    _ = try ts.store.open(test_cluster, test_system);
    try ts.store.begin_stop();
    // T1's second half lands on only two copies (the crash tore it):
    var torn = ts.store.working;
    torn.sequence = ts.store.working.sequence + 1;
    torn.uvr_marker = @intFromEnum(Marker.stopped);
    torn.set_checksum();
    try ts.store.write_copies(&torn, &[_]u8{ 0, 1 });

    ts.store = try ts.reopen();
    const info = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u128, 1), info.identity);
    try testing.expectEqual(@as(u128, 1), info.incarnation);
    try testing.expectEqual(Marker.restarting, info.marker);
    // The boot's uniform 4x write repaired the torn pair.
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(@intFromEnum(Marker.restarting), copy.uvr_marker);
    }
}

test "a stop that dies before the drain mints" {
    // The crash tore T1 after `begin_stop` and before the drain: the
    // `stopping` copyset vouches for nothing, so the boot mints.
    var ts = try formattedStore(1);
    defer ts.deinit();

    _ = try ts.store.open(test_cluster, test_system);
    try ts.store.begin_stop();
    ts.store = try ts.reopen(); // the crash: no drain, no `stopped` write

    const info = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u128, 1), info.identity);
    try testing.expect(info.incarnation != 1);
    try testing.expect(is_uuidv7(info.incarnation));
    try testing.expectEqual(Marker.joining, info.marker);
}

test "a marker set torn beyond the open threshold refuses with quorum lost" {
    // One valid copy cannot reach 2-of-4: the boot refuses rather than
    // deciding on an inadequate quorum.
    var ts = try formattedStore(1);
    defer ts.deinit();

    var garbage: SuperBlockHeader align(16) = std.mem.zeroes(SuperBlockHeader);
    for (1..superblock_copies) |i| {
        try ts.store.write_sectors(&garbage, superblock_mod.copy_offset(@intCast(i)));
    }

    ts.store = try ts.reopen();
    try testing.expectError(error.QuorumLost, ts.store.open(test_cluster, test_system));
}

test "membership replays across the boot" {
    // The WAL under a `stopped` marker is vouchsafed (T1's drain proof):
    // the ops replay after the controlled restart, and after a mint the
    // past-life state still replays — the announcement carries it.
    var ts = try formattedStore(1);
    defer ts.deinit();

    const info = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u32, 0), info.member_count);
    try ts.store.op(.add_one, 1, 1, false);
    try ts.store.op(.add_one, 2, 2, false);
    try testing.expectEqual(@as(u32, 2), ts.store.state.count);
    try ts.store.begin_stop();
    try ts.store.finish_stop();

    ts.store = try ts.reopen();
    const clean = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u32, 2), clean.member_count);

    ts.store = try ts.reopen(); // the crash: the state survives, the identity does not
    const minted = try ts.store.open(test_cluster, test_system);
    try testing.expect(minted.incarnation != 1);
    try testing.expect(is_uuidv7(minted.incarnation));
    try testing.expectEqual(Marker.joining, minted.marker);
    try testing.expectEqual(@as(u32, 2), minted.member_count);
}

test "a misdirected open refuses on the host coordinate pair, not a version" {
    // The record carries no format version, so no read refuses on one; the
    // boot's refusal coordinate is the host coordinate pair (cluster u128,
    // system u128): a wrong cluster or a wrong system refuses with nothing
    // rewritten.
    var ts = try formattedStore(1);
    defer ts.deinit();

    try testing.expectError(
        error.HostMismatch,
        ts.store.open(test_cluster, test_system + 1),
    );
    try testing.expectError(
        error.HostMismatch,
        ts.store.open(test_cluster + 1, test_system),
    );
    // The refused boot rewrote nothing: the pristine copyset is intact and
    // the correct coordinates still boot clean.
    const clean = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u128, 1), clean.incarnation);
    try testing.expectEqual(Marker.restarting, clean.marker);
}

test "a full-width 128-bit identity survives the stop and the crash bit-exact" {
    // The identity is uuid-shaped and opaque: every one of the 128 bits
    // crosses format -> clean-stop boot bit-exact, and the crash path
    // MINTS a fresh identity — never a derivation of the dead one.
    const seed: u128 = 0xFEED_FACE_CAFE_BABE_DEAD_C0DE_BABE_0001;
    var ts = try formattedStore(seed);
    defer ts.deinit();

    const clean = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(seed, clean.identity);
    try testing.expectEqual(seed, clean.incarnation);
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(seed, copy.uvr_incarnation);
    }

    ts.store = try ts.reopen(); // the crash: no stop
    const minted = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(seed, minted.identity);
    try testing.expect(minted.incarnation != seed);
    try testing.expect(is_uuidv7(minted.incarnation));
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(minted.incarnation, copy.uvr_incarnation);
    }
}

/// Byte-exact member-list comparison: the full checkpoint-entry encoding of
/// both states (every entry byte — identity, weight, learner, reserved — plus
/// the count) must match, so the read-back is exact at the record level, not
/// merely field-equal.
fn expectSameMembers(want: *const membership.State, got: *const membership.State) !void {
    try testing.expectEqual(want.count, got.count);
    const want_block = membership.Checkpoint.encode(want, 0, 0);
    const got_block = membership.Checkpoint.encode(got, 0, 0);
    try testing.expect(mem.eql(
        u8,
        mem.asBytes(&want_block.entries),
        mem.asBytes(&got_block.entries),
    ));
}

test "the members-capacity boundary: the full record round-trips byte-exact" {
    // The record's members table (section 2) carries `[members_capacity]u128`
    // — the layout's own capacity, 240 seats, derived from the two-section
    // record — and the live list the store can produce is capped by the
    // membership WAL subsystem's checkpoint block (`members_capacity` of
    // membership.zig = replicas_max + standbys_max = 12). The boundary write
    // fills the live list to that cap, refuses the op past it, and the
    // record's table carries every identity byte-exact, sorted, through the
    // clean stop and the crash-reopen.
    comptime {
        assert(membership.members_capacity == constants.members_max);
        assert(constants.members_max == constants.replicas_max + constants.standbys_max);
        assert(@sizeOf(SuperBlockHeader) == 4096);
        assert(superblock_mod.members_capacity == 240);
        assert(superblock_mod.members_capacity >= membership.members_capacity);
        assert(superblock_mod.node_reserved_len == 132);
        assert(superblock_mod.reserved_len == 0);
    }

    var ts = try formattedStore(1);
    defer ts.deinit();

    _ = try ts.store.open(test_cluster, test_system);
    // Fill to the cap: distinct full-width identities, mixed weights,
    // learners among the tail — every byte of every entry is load-bearing.
    const cap = membership.members_capacity;
    var expected: membership.State = .{};
    for (0..cap) |i| {
        const identity: u128 = @as(u128, 0xDADA_0000_0000_0000) + @as(u128, @intCast(i));
        const weight: u16 = @intCast((i % 5) + 1);
        const learner = i >= cap - 3;
        try ts.store.op(.add_one, identity, weight, learner);
        _ = try expected.apply(.add_one, identity, weight, learner);
    }
    try testing.expectEqual(@as(u32, cap), ts.store.state.count);
    try expectSameMembers(&expected, &ts.store.state);

    // The boundary refuses the op past the cap: the 13th member cannot
    // exist in the membership WAL subsystem's checkpoint.
    try testing.expectError(
        error.MembersFull,
        ts.store.op(.add_one, 0xEEEE_EEEE_EEEE_EEEE, 1, false),
    );
    try testing.expectEqual(@as(u32, cap), ts.store.state.count);

    // The clean stop: the full list reads back byte-exact, and every copy
    // carries it in the record's members table — sorted, counted,
    // zero-padded past the count.
    try ts.store.begin_stop();
    try ts.store.finish_stop();
    ts.store = try ts.reopen();
    const clean = try ts.store.open(test_cluster, test_system);
    try testing.expectEqual(@as(u32, cap), clean.member_count);
    try expectSameMembers(&expected, &ts.store.state);
    var want_table: [superblock_mod.members_capacity]u128 = @splat(0);
    for (expected.members[0..expected.count], 0..) |m, i| want_table[i] = m.identity;
    std.mem.sort(u128, want_table[0..expected.count], {}, std.sort.asc(u128));
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expect(copy.valid_checksum());
        try testing.expectEqual(@as(u32, cap), copy.members_count);
        try testing.expect(mem.eql(u128, &want_table, &copy.members));
    }

    // The crash-reopen: the identity is minted fresh, the past-life list
    // still replays byte-exact and still fills the record's table.
    ts.store = try ts.reopen(); // the crash: no stop
    const minted = try ts.store.open(test_cluster, test_system);
    try testing.expect(is_uuidv7(minted.incarnation));
    try testing.expectEqual(Marker.joining, minted.marker);
    try testing.expectEqual(@as(u32, cap), minted.member_count);
    try expectSameMembers(&expected, &ts.store.state);
}

test "the alternating-bit pair 0xAAAA.../0x5555... crosses the boot bit-exact" {
    // The complementary alternating-bit patterns: any truncation, byte
    // swap, or bit flip of a full-width field maps one toward the other,
    // so the pair crossing the record bit-exact is the flip detector on
    // the record's u128 seats — the host coordinate pair (cluster AND
    // system) and the identity. The crash path MINTS a fresh identity
    // (never a bump), so the flip detector there is the mint's own
    // UUIDv7 shape plus its inequality with the dead identity. Each
    // pattern takes the cluster, system, and identity seats in turn:
    // the first pair of cases saturates cluster and identity (the
    // system seat at its full-width constant), the second saturates the
    // system seat — previously never forced, every test holding it at
    // the one constant — so a narrowing of the system seat (a truncating
    // stamp, a low-half guard) fails the boot or the read-back here, and
    // the complement refusal fails on the confused pair.
    const alt_a: u128 = 0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA;
    const alt_5: u128 = 0x5555_5555_5555_5555_5555_5555_5555_5555;
    try testing.expectEqual(~@as(u128, 0), alt_a ^ alt_5);

    for ([_]struct { cluster: u128, system: u128, incarnation: u128 }{
        .{ .cluster = alt_a, .system = test_system, .incarnation = alt_5 },
        .{ .cluster = alt_5, .system = test_system, .incarnation = alt_a },
        .{ .cluster = alt_5, .system = alt_a, .incarnation = alt_5 },
        .{ .cluster = alt_a, .system = alt_5, .incarnation = alt_a },
    }) |case| {
        var ts = try formattedStoreAt(case.cluster, case.system, case.incarnation);
        defer ts.deinit();

        // The pristine stopped copyset boots clean: both coordinates and
        // the identity are read back at full width.
        const clean = try ts.store.open(case.cluster, case.system);
        try testing.expectEqual(case.incarnation, clean.identity);
        try testing.expectEqual(case.incarnation, clean.incarnation);
        try testing.expectEqual(Marker.restarting, clean.marker);
        for (0..superblock_copies) |i| {
            const copy = try ts.store.read_copy(@intCast(i));
            try testing.expect(copy.valid_checksum());
            try testing.expectEqual(case.cluster, copy.cluster);
            try testing.expectEqual(case.system, copy.system);
            try testing.expectEqual(case.incarnation, copy.uvr_incarnation);
        }

        // A misdirected open on the complement refuses: the two patterns
        // are never confused for one another, on either seat of the
        // host coordinate pair.
        try testing.expectError(
            error.HostMismatch,
            ts.store.open(case.cluster ^ alt_a ^ alt_5, case.system),
        );
        try testing.expectError(
            error.HostMismatch,
            ts.store.open(case.cluster, case.system ^ alt_a ^ alt_5),
        );

        // The clean stop keeps the identity; the crash mints a fresh one.
        try ts.store.begin_stop();
        try ts.store.finish_stop();
        ts.store = try ts.reopen();
        const again = try ts.store.open(case.cluster, case.system);
        try testing.expectEqual(case.incarnation, again.incarnation);
        try testing.expectEqual(Marker.restarting, again.marker);

        ts.store = try ts.reopen(); // the crash: no stop
        const minted = try ts.store.open(case.cluster, case.system);
        try testing.expectEqual(case.incarnation, minted.identity);
        try testing.expect(minted.incarnation != case.incarnation);
        try testing.expect(is_uuidv7(minted.incarnation));
        try testing.expectEqual(Marker.joining, minted.marker);
        for (0..superblock_copies) |i| {
            const copy = try ts.store.read_copy(@intCast(i));
            try testing.expectEqual(case.cluster, copy.cluster);
            try testing.expectEqual(case.system, copy.system);
            try testing.expectEqual(minted.incarnation, copy.uvr_incarnation);
        }
    }
}

test "the sign-extension pair 0x8000...00/0x8000...01 crosses the record bit-exact" {
    // The high-bit pair: 0x80000000000000000000000000000000 and
    // ...0001. Any sign-extending or truncating coercion of a u128 seat
    // (a lo/hi split reassembled with an arithmetic shift, a narrowing
    // cast, an i64 round trip) flips or clears the top bits of exactly
    // these values, so the pair crossing format -> clean-stop boot ->
    // crash boot bit-exact is the sign-extension detector on the record's
    // u128 seats: the identity as the incarnation, both as member
    // identities in the WAL and the record's members table, and the top
    // bit as the cluster seat.
    const high0: u128 = 0x8000_0000_0000_0000_0000_0000_0000_0000;
    const high1: u128 = 0x8000_0000_0000_0000_0000_0000_0000_0001;
    try testing.expect(high1 == high0 + 1);

    var ts = try formattedStoreAt(high0, test_system, high1);
    defer ts.deinit();

    // The identity seat: the pristine stopped copyset boots clean with the
    // high-bit identity bit-exact (an arithmetic-shift reassembly of a
    // sign-extended split reads back as 0xFFFF... — a flip detected here).
    const clean = try ts.store.open(high0, test_system);
    try testing.expectEqual(high1, clean.identity);
    try testing.expectEqual(high1, clean.incarnation);
    try testing.expectEqual(Marker.restarting, clean.marker);
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expect(copy.valid_checksum());
        try testing.expectEqual(high0, copy.cluster);
        try testing.expectEqual(high1, copy.uvr_incarnation);
    }

    // The member seats: both identities join through the WAL and land in
    // the record's members table byte-exact, sorted (high0 before high1),
    // at mixed weights.
    try ts.store.op(.add_one, high0, 1, false);
    try ts.store.op(.add_one, high1, 2, false);
    try testing.expectEqual(@as(u32, 2), ts.store.state.count);
    // The byte-exact expectation for every read-back below: identity,
    // weight, and learner per member, not count alone.
    var expected: membership.State = .{};
    _ = try expected.apply(.add_one, high0, 1, false);
    _ = try expected.apply(.add_one, high1, 2, false);
    try ts.store.begin_stop();
    try ts.store.finish_stop();
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expectEqual(@as(u32, 2), copy.members_count);
        try testing.expectEqual(high0, copy.members[0]);
        try testing.expectEqual(high1, copy.members[1]);
    }

    // The clean stop boots the high-bit identity and member list back
    // byte-exact.
    ts.store = try ts.reopen();
    const stopped = try ts.store.open(high0, test_system);
    try testing.expectEqual(high1, stopped.identity);
    try testing.expectEqual(high1, stopped.incarnation);
    try testing.expectEqual(Marker.restarting, stopped.marker);
    try testing.expectEqual(@as(u32, 2), stopped.member_count);

    // The crash-reopen: the mint replaces the dead identity (fresh
    // UUIDv7, never derived — never high1 + 1), the high-bit member list
    // still replays byte-exact — weight and learner per member, not
    // merely count and identity. A replay that corrupts a member's
    // weight or learner seat for a high-bit identity fails here.
    ts.store = try ts.reopen(); // the crash: no stop
    const minted = try ts.store.open(high0, test_system);
    try testing.expectEqual(high1, minted.identity);
    try testing.expect(minted.incarnation != high1);
    try testing.expect(is_uuidv7(minted.incarnation));
    try testing.expectEqual(Marker.joining, minted.marker);
    try testing.expectEqual(@as(u32, 2), minted.member_count);
    try expectSameMembers(&expected, &ts.store.state);
    try testing.expectEqual(high0, ts.store.state.members[0].identity);
    try testing.expectEqual(high1, ts.store.state.members[1].identity);

    // The crash-reopen copyset's own members table: the minting boot's
    // restamp reaches the disk, read back byte-exact on every copy —
    // sorted, counted, zero-padded past the count — not merely through
    // the replayed in-memory state. A T3 boot that drops or truncates
    // the table (the joining identity "is not a member yet") fails
    // here: nothing before this reads the post-crash copyset's table
    // bytes, and the replayed state alone would not notice.
    var want_table: [superblock_mod.members_capacity]u128 = @splat(0);
    for (expected.members[0..expected.count], 0..) |m, i| want_table[i] = m.identity;
    std.mem.sort(u128, want_table[0..expected.count], {}, std.sort.asc(u128));
    for (0..superblock_copies) |i| {
        const copy = try ts.store.read_copy(@intCast(i));
        try testing.expect(copy.valid_checksum());
        try testing.expectEqual(@as(u32, 2), copy.members_count);
        try testing.expect(mem.eql(u128, &want_table, &copy.members));
    }
}
