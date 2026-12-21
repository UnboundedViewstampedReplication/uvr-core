# zig/ — vendored TigerBeetle 0.17.9 storage stack

Vendored TigerBeetle storage logic plus a wrapper exposing it as a C-ABI
static library. `examples/uvr-reincarnation/` is the consumer. Diff against
upstream `src/` for the authoritative change list.

## Vendored logic

- `io.zig`, `io/{darwin,windows,common}.zig` — direct block IO
- `queue.zig`, `time.zig`, `trace.zig`, `trace/*.zig`, `stdx/`
- `testing/{time,exhaustigen}.zig`
- `vsr/checksum.zig` — AEGIS-128L
- `vsr/superblock_quorums.zig` — the superblock read and write thresholds
- `toolchain/download.sh` — the pinned Zig 0.14.1 fetcher

## Modified for UVR (non-exhaustive)

- `io/linux.zig` — a missing data file returns `error.FileNotFound` instead
  of panicking (the C ABI refuses)
- `constants.zig` — sizes for the UVR data file
- `vsr/superblock.zig` — the lifecycle superblock record
- `vsr/superblock_quorums.zig`
- `trace/event.zig`, `trace.zig`, `queue.zig`, `time.zig`

## Added

- `vsr.zig`, `stdx.zig` — import shims
- `vsr/state.zig` — the VSR state's monotonicity
- `uvr/membership.zig` — membership ops WAL and checkpoint block
- `uvr/store.zig` — synchronous driver
- `uvr/capi.zig` — the C-ABI exports
- `root.zig` — compilation root

## Build and tests

Nothing on the build path depends on `.tmp`. The pinned TigerBeetle tree and
its Zig 0.14.1 live under `.zig/` (gitignored, fetched on demand):

    make zig             # bootstrap + build + test the vendored lib
    make zig-test        # the vendored Zig suite only
    make demo            # build and run the demo driver

Equivalently: `sh zig/build.sh` builds `libuvr_sb.a` and runs the tests;
`sh examples/uvr-reincarnation/build.sh` builds the demo driver.
