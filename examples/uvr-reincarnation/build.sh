#!/bin/zsh
# Build the VENDORED TigerBeetle IO + superblock static library (zig/) and run
# the demo. Uses TB's pinned Zig 0.14.1 (their zig/download.sh, vendored at
# zig/toolchain/download.sh). The vendored tree is patched minimally — every
# changed line is listed in zig/PATCH_MANIFEST.md.
set -euo pipefail
cd "$(dirname "$0")/../.."   # repo root

SRC="${TB_SRC:-.tmp/tb-0.17.9}"
OUT="${TB_OUT:-.tmp/uvr-reincarnation-build}"

# TB's pinned Zig 0.14.1 toolchain (source tree already present under $SRC).
if [[ ! -d "$SRC/src" ]]; then
  git clone --depth 1 --branch 0.17.9 --filter=blob:none \
    https://github.com/tigerbeetle/tigerbeetle.git "$SRC"
fi
if [[ ! -x "$SRC/zig/zig/zig" ]]; then
  (cd "$SRC/zig" && bash download.sh)
fi

mkdir -p "$OUT"
"$SRC/zig/zig/zig" build-lib -lc -O ReleaseSafe \
  --dep stdx -Mroot=zig/root.zig \
  -Mstdx=zig/stdx/stdx.zig \
  --name uvr_sb \
  -femit-bin="$OUT/libuvr_sb.a"

# Ensure cargo re-links when only the Zig static lib changed (cargo does not
# fingerprint external .a inputs):
touch examples/uvr-reincarnation/main.rs
RUSTFLAGS="-L native=$OUT" cargo run --example uvr-reincarnation --features uvr

# The minimum exercising tests: the lifecycle round-trips (start, clean stop,
# load, save, crash-reopen) against the same vendored bytes, with the
# identities asserted bit-exact at full 128-bit width.
RUSTFLAGS="-L native=$OUT" cargo test --example uvr-reincarnation --features uvr
