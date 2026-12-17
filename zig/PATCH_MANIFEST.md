# PATCH MANIFEST — zig/ vendored TB 0.17.9 stack

Upstream: TigerBeetle 0.17.9 (`src/`). Compiler: TB's pinned
Zig 0.14.1 (`zig/toolchain/download.sh`, ZIG_RELEASE="0.14.1").

## Fact-check table (upstream behavior vs. vendored code)

| Claim | Verdict | Evidence (real path, checked) |
|---|---|---|
| TB does DIRECT BLOCK-DEVICE writes, NO filesystem | **CORRECTED** | TB opens a *data file* through the filesystem: `open_data_file` uses `openat(2)`, `flock(2)`, and fsyncs the parent directory (`src/io/darwin.zig:1001`, `src/io/linux.zig:1419`). "Direct" = page-cache bypass, per-OS: linux `O_DIRECT` (`src/io/linux.zig:1472`); darwin has NO O_DIRECT — TB "assumes Direct I/O is always supported" via `F_NOCACHE` + `O_DSYNC`, and fsyncs with `F_FULLFSYNC` because darwin fsync does not flush past the disk cache (`src/io/darwin.zig:1048-1053`, `:1092-1099`). Writes CAN target a block device (O_EXCL TODO comment), but TB's IO is not raw-block-only and never touches a filesystem-free path on darwin. |
| IO subsystem in per-OS files `src/io/{linux,darwin,windows}.zig` + top-level `src/{linux,darwin,windows}.zig` | **CORRECTED** (second half) | `src/io/{linux,darwin,windows,common}.zig` exist and are the per-OS IO (VERIFIED). There are NO top-level `src/{linux,darwin,windows}.zig`; dispatch lives in `src/io.zig:5-17` (comptime switch on target). |
| TB vendor/toolchain tree carries the Zig stdlib at `zig/zig/lib/std/` | VERIFIED | `zig/zig/lib/std/` present; compiler binary `zig/zig/zig` (Mach-O arm64). |
| `superblock_copies = 4`, 4/6/8 configurable | VERIFIED | `src/vsr/superblock.zig:595` compile switch `{4,6,8}`; default 4 via config. |
| write quorum 3-of-4, read quorum 2-of-4 | VERIFIED | `src/vsr/superblock_quorums.zig` `Threshold.count()`: verify=3, open=2 for 4 copies ("write quorum plus read quorum must be exactly copies + 1"). |
| copies at different byte offsets in the SAME single data file, same node | VERIFIED | `superblock_copy_size * copy_index` offsets (`superblock.zig:602-611`); one `data_file_size_min` file per replica. |
| header: checksum u128, sequence, cluster, parent hash-chain, vsr_state, view_headers_all | VERIFIED (upstream) | `SuperBlockHeader` fields at upstream `src/vsr/superblock.zig` (the claim is TB's record; the vendored record DELETES `parent` and the view-headers suffix — see the superblock.zig section below); `parent` = "checksum of the previous superblock to hash chain across sequence numbers". |
| set_checksum asserts flags==0 | VERIFIED | `superblock.zig:426`. |
| Grid = 512KiB blocks, CoW, hash-chained, LSM + FreeSet | VERIFIED | `block_size = 512 KiB` default (`config.zig:161`); grid blocks addressed by u64 (`grid.zig:27`), cache hash (`grid.zig:139`); LSM tables immutable → blocks written once (copy-on-write) (`lsm/tree.zig:70-140`); FreeSet tracks free grid blocks (`vsr/free_set.zig`). |
| WAL = 2 ring buffers (headers + prepares) | VERIFIED | `vsr.Zone.wal_headers` / `wal_prepares` (`vsr.zig:125-141`); journal headers "circular buffer" (`vsr/journal.zig:17-24`). |
| `src/aof.zig` = optional append-only hash-chained DR log | VERIFIED | `aof.zig` (`magic_number`, hash-chained entries, "Reconstruct a cluster from one or more AOF files"). |
| TB pins Zig 0.14.1 (0.16.0 rejected); already downloaded | VERIFIED | `zig/download.sh:5` `ZIG_RELEASE="0.14.1"`; binary present. |

## Vendored verbatim (14 files + stdx/)

`io.zig`, `io/linux.zig`, `io/darwin.zig`, `io/windows.zig`, `io/common.zig`,
`queue.zig`, `time.zig`, `trace.zig`, `trace/{event,statsd,event_metric,…}.zig`,
`testing/time.zig`, `testing/exhaustigen.zig`, `stdx/` (whole directory),
`vsr/checksum.zig`, `vsr/superblock_quorums.zig`, `toolchain/download.sh` —
byte-identical to upstream `src/*` except where listed below.

## Patched files (changed lines)

### zig/constants.zig (PATCHED, reduced)
- Removed: TB's config/`Config.Cluster` plumbing and every constant not in the
  vendored closure (message sizing, journal ring buffers, client replies,
  LSM/grid sizing, lsm_compaction_ops, view_change_headers_suffix_max…).
- Kept verbatim: `sector_size = 4096`.
- Changed: `block_size` 512 KiB → **4096** (checkpoint zone block size).
- Kept: `superblock_copies` (4; compile switch for 4/6/8 preserved in
  superblock.zig).
- New: `members_max = 12` (TB's replicas_max 6 + standbys_max 6 — the
  membership WAL subsystem's cap; the record's own members table carries the
  larger layout capacity, see the superblock.zig section below),
  `verify = true` (TB config default), `membership_checkpoint_interval_default = 4`.
  `view_headers_max` is deleted with the view-headers suffix (see below).

### zig/vsr/superblock.zig (PATCHED — current state)
- THE TWO-SECTION RECORD of exactly one 4 KiB sector, ordered large->small
  (natural alignment, zero padding fields):
  - Section 1, the node's fixed 256-byte record: `checksum` u128,
    `cluster` u128 + `system` u128 (the Host Coordinate Pair — `system`
    widened u16 -> u128, its C ABI and Rust twin with it; zero is the
    unassigned sentinel), `uvr_incarnation` u128 (UUIDv7-shaped identity),
    `replica_id` u128, `sequence` u64, `commit_max` u64, then the u32s
    `members_count`, `uvr_marker` (widened u8 -> u32), `view`, `log_view`,
    `era`, `flags`, `copy` (widened u16 -> u32), and ONE zero tail
    (`node_reserved_len` = 132) to the 256-byte boundary.
  - Section 2, the members table: `[members_capacity]u128` (240 seats,
    a comptime constant derived from the layout), sorted, zero-padded past
    `members_count`, filling the remainder of the sector.
  - ONE reserved tail to exactly 4096 (`reserved_len` = 0 — the landing
    ends exactly on the boundary; the comptime block pins that).
- DELETED: the `parent`/`parent_padding` hash chain (the TB lying-disk
  chain — redundant under checksum=validity, sequence=latest-wins, the
  coordinate guard, the identity cohort, and the marker machine), the
  `checksum_padding`, `coordinates_reserved` and `uvr_marker_padding`
  pads, and the whole view-headers suffix (`view_headers_all`,
  `view_headers_count`, `view_headers_reserved`) — DISPOSITION: the host
  owns view-change recovery via the checkpoint WAL (the membership
  checkpoint + ops WAL zone of `vsr.Zone` is the recovery substrate); the
  record carries no view-change traffic.
- DELETED with the format-version purge: TB's `version: u16` /
  `release_format: Release` and the `superblock_format` constant — the
  record carries no format version and no read refuses on one; the header's
  identity is the Host Coordinate Pair and the checksum.
- DELETED: the embedded `VSRState` (its `monotonic` rule extracted to the
  pure IO-free module `vsr/state.zig`; the quorum machinery reaches it
  through the header's `vsr_state()` accessor; the members list moved to
  section 2 as WAL state) and the async `SuperBlockType(Storage)` state
  machine (replaced by the synchronous driver `uvr/store.zig`).
- `calculate_checksum`: the lead checksum seat and the mid-record `copy`
  seat are skipped where they sit; `uvr_marker` is excluded by masking (all
  copies of one sequence share one checksum; the marker is per-copy
  durability state, like `copy` — unmasked, the machine's legal torn
  marker writes would read as a fork in TB's quorum logic).
- `set_checksum`: drops `assert(copy == 0)` (our sync store computes one
  checksum per copyset); asserts `system != 0`, `flags == 0`, the node
  tail zeroed, and the members table zero-padded past `members_count`.
- `flags` doc comment: states the versionless law (always zero, no future
  meaning; a decoder tolerating non-zero would spend reserved space a
  later revision cannot use) — replacing TB's "reserved for future minor
  features" prose.
- `equal`: byte-equality modulo the checksum-ignored `copy` and the
  checksum-masked `uvr_marker`.
- Layout invariants (comptime): size == sector_size == 4096, align == 16,
  every field's byte offset pinned (cluster 16, system 32, incarnation 48,
  replica_id 64, sequence 80, commit_max 88, members_count 96, marker 100,
  view 104, log_view 108, era 112, flags 116, copy 120, tail 124, members
  256), `members_capacity == 240`, `reserved_len == 0`, and
  `stdx.no_padding` with zero padding fields.
- Kept verbatim in form: the copy layout (`superblock_copy_size * copy_index`,
  now one sector per copy), the Quorums import, the 4/6/8 compile switch,
  the sequence-progression table, the AEGIS-128L checksum via vendored
  `vsr/checksum.zig`.
- `data_file_size_min` = superblock zone (4 × 4096) + membership WAL zone
  (32 KiB) + one 4 KiB checkpoint block = 53248.

### zig/vsr/superblock_quorums.zig (PATCHED — current state)
- The parent-link chain is excised: the log lines naming `parent` and the
  `ParentNotConnected` refusal are gone (the PATCHED record carries no
  `parent` field) — checksum validity, the latest-sequence rule and the
  monotonic VSR state (`vsr_state().monotonic`, via `vsr/state.zig`) are
  the whole chain. Everything else is verbatim (thresholds, fork/skip
  refusals, repair iterator).

### zig/vsr/state.zig (NEW — ours)
- The VSR state's monotonicity, its own pure IO-free module: the ordered
  seats (`replica_id` u128, `commit_max` u64, `log_view`/`view` u32; 32
  bytes, zero padding), the `monotonic` rule (identity invariant; view,
  log view and commit frontier only move forward), and the `root`
  constructor. Direct tests: the exhaustive old/new assignment corpus over
  the closed {0,1,2}³ counter domain and the layout pins.

### zig/trace/event.zig (PATCHED)
- `Operation`/`TreeEnum`/`GrooveEnum` comptime builders emptied (they enumerated
  TB's `vsr.Operation` / state-machine tree_ids; not vendored). One placeholder
  field each so statsd name-casting still compiles.
- `vsr.Peer` → local two-value enum; `CommitStage` → u8; grid/LSM cardinality
  constants → placeholders.
- Removed the two `slot doesn't have collisions` test blocks: they enumerate
  the emptied builders through `testing/exhaustigen.zig` and cannot compile
  in the patched closure (same treatment as the test blocks removed from
  `trace.zig`/`queue.zig`/`time.zig` below).

### zig/trace.zig, zig/queue.zig, zig/time.zig (PATCHED, imports only)
- Removed `test` blocks importing `testing/fixtures.zig` / `testing/fuzz.zig`
  (not vendored; would pull storage.zig, vsr/replica.zig, tigerbeetle.zig).

## New files (ours)

- `vsr.zig` — shim (checksum re-export, `Command` for the trace counters,
  `Members`/`root_members` for the record's `replica_id` seat, `Zone` for
  the three-zone file). The message `Header`/`Header.Prepare`/`Release`
  plumbing is DELETED with the view-headers suffix — the record carries no
  view-change traffic.
- `stdx.zig` — module shim to the vendored `stdx/` directory.
- `uvr/membership.zig` — ops WAL (`add_one/remove_one/double/halve`, fixed
  4096-byte extern slots, magic 0x…01, checksum hash-chain via `parent`),
  ONE 4 KiB checkpoint block (compile-time size assert; entries
  {identity u128, weight u16, learner u8}; capacity 12 members), checkpoint
  before WAL wrap or every N ops (N = host param), replay on open.
- `uvr/store.zig` — sync driver and the marker transition machine (§5.1 of
  `docs/uvr-durability-model.md`; the twin of `src/lifecycle-seam.rs`):
  `format`/`open` take the Host Coordinate Pair (`cluster: u128`,
  `system: u128` — full identity width on both seats, the record's guard —
  no format-version field): format stamps both into every copy; the boot
  checks them against the working quorum and refuses with
  `error.HostMismatch` on a misdirected read (the coordinate refusal that
  replaces the deleted version refusal path), nothing rewritten. format
  (pristine `stopped` copyset), open = the boot (TB's 2-of-4 open quorum,
  latest sequence wins — no parent chain to verify — higher-identity-wins
  inside the working quorum, the 2-of-4 `stopped` verdict, and the
  T2/T3 decision's uniform 4x write — `.restarting` under the continued
  identity, `.joining` under a freshly MINTED one — which is also the
  repair, 4-of-4). THE IDENTITY LAW: the crash path MINTS a fresh random
  UUIDv7 (`mint()`: unix-ms + version/variant bits + random; never a "+1"
  bump, never derived from the dead identity); the deleted bump's
  `IdentityExhausted` refusal is gone with it (a mint cannot exhaust).
  Every copyset write restamps the record's members table from the
  replayed membership state (sorted, zero-padded). `begin_stop` /
  `finish_stop` (T1: `stopping` 4x, the host drain strictly between,
  `stopped` 4x; each marker write a new sequence-advanced copyset, durable
  through the IO layer's F_FULLFSYNC/O_DSYNC path), membership ops,
  checkpoint, WAL replay. Tests in-module: the exhaustive 4⁴
  marker-assignment corpus over the pure machine (modelled on the Rust
  twin's `tests/reincarnation.rs`) plus the T1/T2/T3 disk paths, the
  members-capacity boundary, the alternating-bit pair and the
  sign-extension pair (0x8000…00/…01) over the real IO layer.
- `uvr/capi.zig` — `pub export fn … callconv(.C)` surface. THE BOUNDARY
  GLUE: the extern-struct pointer types `HostCoordinates { cluster: u128,
  system: u128 }` and `Identity { value: u128 }` replace the lo/hi
  parameter noise — `uvr_format`/`uvr_open` take `*const HostCoordinates`
  (`system` zero refuses), the incarnation and member identities cross
  inside `Identity` (`*const` in, `*mut` out). No lo/hi pair and no u128
  reassembly anywhere outside the two structs.
- The demo constants in `examples/uvr-reincarnation/main.rs` and the
  module tests are obviously-demo magic hex values (cluster
  `0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF`, system
  `0x0DD1_C0DE_0DD1_C0DE_0DD1_C0DE_0DD1_C0DE` — both Host Coordinate Pair
  seats at full 128-bit ABI width), never version numbers; the 128-bit
  incarnation is asserted bit-exact across the format → clean-stop boot
  round-trips, and the crash boots assert the mint (a fresh UUIDv7, never
  the dead identity, never dead + 1).
- `root.zig` — build root. `zig/README.md`.

## Data-file layout (tiny)

| Zone | Offset | Size |
|---|---|---|
| superblock copy 0..3 | 0 | 4 × 4096 |
| membership ops WAL (8 slots) | 16384 | 32768 |
| checkpoint (one 4 KiB block) | 49152 | 4096 |

Total 53248 bytes (TB `data_file_size_min` shape, tiny zones). Each
superblock copy is ONE sector: the 256-byte node section + the 240-seat
members table, exactly 4096 bytes, no view-headers suffix.
