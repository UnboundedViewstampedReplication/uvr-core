# zig/ — vendored TigerBeetle 0.17.9 storage stack

Vendored TigerBeetle storage logic plus a wrapper exposing it as a C-ABI
static library. `examples/uvr-reincarnation/` is the consumer. Diff against
upstream `src/` for the authoritative change list.

## Vendored logic

- `io.zig`, `io/{linux,darwin,windows,common}.zig` — direct block IO
- `queue.zig`, `time.zig`, `trace.zig`, `trace/*.zig`, `stdx/`
- `testing/{time,exhaustigen}.zig`
- `vsr/checksum.zig` — AEGIS-128L
- `vsr/superblock_quorums.zig` — the superblock read and write thresholds
- `toolchain/download.sh` — the pinned Zig 0.14.1 fetcher

## Modified for UVR (non-exhaustive)

- `constants.zig` — sizes for the UVR data file
- `vsr/superblock.zig` — the lifecycle superblock record: node section,
  members table, checksum-masked marker
- `vsr/superblock_quorums.zig` — parent-link chain removed
- `trace/event.zig`, `trace.zig`, `queue.zig`, `time.zig` — imports of the
  unvendored state machine closure removed

## Added

- `vsr.zig`, `stdx.zig` — import shims
- `vsr/state.zig` — the VSR state's monotonicity
- `uvr/membership.zig` — membership ops WAL and checkpoint block
- `uvr/store.zig` — synchronous driver: format, open (the boot read and
  decision), begin_stop / finish_stop
- `uvr/capi.zig` — the C-ABI exports
- `root.zig` — compilation root

## Build and tests

`zig/build.sh` builds `libuvr_sb.a` with the pinned Zig 0.14.1;
`examples/uvr-reincarnation/build.sh` builds the demo driver. Tests, with the
pinned Zig on PATH:

    zig test -lc --dep stdx -Mroot=zig/root.zig -Mstdx=zig/stdx/stdx.zig
