# uvr-reincarnation — the lifecycle superblock demo (vendored TigerBeetle storage stack)

Drives the vendored TigerBeetle 0.17.9 IO + superblock stack (`zig/` — see
`zig/PATCH_MANIFEST.md` for every patched line) through a C-ABI static library
(`libuvr_sb.a`), built with TB's pinned **Zig 0.14.1**.

The component demonstrated is **the lifecycle superblock**.

## Build

`./build.sh` — compiles `zig/root.zig` with TB's pinned Zig 0.14.1 into
`libuvr_sb.a`, then runs the demo and its tests with
`RUSTFLAGS="-L native=…"`. No new Rust dependencies; the feature gate `uvr`
is unchanged (`cargo run --example uvr-reincarnation --features uvr`).
