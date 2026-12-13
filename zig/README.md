# zig/ — vendored TigerBeetle 0.17.9 storage stack

This tree vendors TigerBeetle 0.17.9's actual storage stack and drives it
through a C-ABI static library; `examples/uvr-reincarnation/` is the consumer.

## Vendored (verbatim, from upstream `src/`)

- `io.zig`, `io/{linux,darwin,windows,common}.zig` — the direct-IO subsystem
- `queue.zig`, `time.zig`, `trace.zig`, `trace/*.zig`, `stdx/` (support closure)
- `testing/{time,exhaustigen}.zig` (imported by the above)
- `vsr/checksum.zig` (AEGIS-128L checksum), `vsr/superblock_quorums.zig`
  (3-of-4 write / 2-of-4 read quorum logic, verbatim)
- `toolchain/download.sh` — TB's pinned Zig 0.14.1 fetcher

## Patched (every changed line in PATCH_MANIFEST.md)

- `constants.zig` — reduced to the tiny data file (sector 4096 kept; block
  size 4 KiB for the checkpoint zone; no TB WAL ring buffers, no 512 KiB LSM
  grid, no client replies)
- `vsr/superblock.zig` — the two-section lifecycle record of exactly one
  4 KiB sector: a fixed 256-byte node section (the host coordinate pair at
  full u128 width, `uvr_incarnation`, `replica_id`, the u64s and u32s, one
  zero tail; NO `parent` chain, no padding fields) plus a sorted
  `[240]u128` members table filling the remainder, one zero reserved tail;
  `uvr_marker` widened to u32 and masked out of the checksum; the
  view-headers suffix moved OUT (the host owns recovery via the checkpoint
  WAL); no async SuperBlockType (sync driver in `uvr/store.zig`)
- `vsr/superblock_quorums.zig` — the parent-link chain excised (the record
  carries no `parent` field): checksum validity, the latest-sequence rule
  and the monotonic VSR state are the whole chain
- `trace/event.zig`, `trace.zig`, `queue.zig`, `time.zig` — dropped imports
  of the state machine / replica / fuzz closure that this tree doesn't vendor

## New (ours, TB idiom)

- `vsr.zig` — minimal `vsr` shim (checksum re-export, `Command`,
  `Members`/`root_members`, `Zone` sized for the three-zone data file). NOT
  TB's vsr.zig; the message `Header` plumbing is deleted with the
  view-headers suffix.
- `stdx.zig` — named-module shim (`@import("stdx")` → vendored stdx dir)
- `uvr/membership.zig` — ops WAL (add_one/remove_one/double/halve), one
  4 KiB checkpoint block, replay; modeled on TB's `src/aof.zig`
- `vsr/state.zig` — the VSR state's monotonicity, its own pure IO-free
  module (direct tests there; the quorum machinery reaches it through the
  header's `vsr_state()` accessor)
- `uvr/store.zig` — synchronous driver over the vendored IO + quorums; the
  marker transition machine (§5.1 of `docs/uvr-durability-model.md`, the
  twin of `src/replica/reincarnation.rs`): `format` (pristine `stopped`
  copyset), `open` (the boot: 2-of-4 open quorum, higher-identity-wins
  inside the working quorum, the T2-continue / T3-mint decision — the
  crash path MINTS a fresh random UUIDv7 (`mint()`), never a "+1" bump —
  and its uniform 4x write, which is also the repair),
  `begin_stop`/`finish_stop` (T1, the host drain strictly between)
- `uvr/capi.zig` — `pub export` C-ABI (`callconv(.C)`); the extern-struct
  pointer types `HostCoordinates { cluster: u128, system: u128 }` and
  `Identity { value: u128 }` are the single boundary glue — no lo/hi
  parameter pairs anywhere
- `root.zig` — compilation root

## Build

`examples/uvr-reincarnation/build.sh` compiles `zig/root.zig` with TB's
pinned Zig 0.14.1 into `libuvr_sb.a` (or run `zig/build.sh` for the lib only).

## Tests

Tests live with their module (the Zig convention); `root.zig` collects
them. With TB's pinned Zig 0.14.1 on PATH:

```sh
zig test -lc --dep stdx -Mroot=zig/root.zig -Mstdx=zig/stdx/stdx.zig
```

`uvr/store.zig` carries the marker-machine corpus (the exhaustive 4⁴
marker-assignment test over the pure machine, modelled on the Rust twin's
`tests/reincarnation.rs`, plus the T1/T2/T3 disk paths, the members-capacity
boundary, the alternating-bit pair and the sign-extension pair through the
real IO layer); `vsr/state.zig` carries the monotonicity tests over the
closed counter domain; the vendored `time.zig`, `queue.zig` and
`vsr/checksum.zig` tests run unchanged. `zig build-lib` ignores test blocks.
