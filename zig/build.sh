#!/bin/zsh
# Build the vendored UVR static library only (libuvr_sb.a) with TB's pinned
# Zig 0.14.1. The demo driver is examples/uvr-reincarnation/build.sh.
set -euo pipefail
cd "$(dirname "$0")/.."   # repo root

SRC="${TB_SRC:-.tmp/tb-0.17.9}"
OUT="${TB_OUT:-.tmp/uvr-reincarnation-build}"

if [[ ! -x "$SRC/zig/zig/zig" ]]; then
  (cd "$SRC/zig" && bash download.sh)
fi

mkdir -p "$OUT"
"$SRC/zig/zig/zig" build-lib -lc -O ReleaseSafe \
  --dep stdx -Mroot=zig/root.zig \
  -Mstdx=zig/stdx/stdx.zig \
  --name uvr_sb \
  -femit-bin="$OUT/libuvr_sb.a"

# The module tests (the Zig convention: with the module) — the lifecycle
# round-trips over the real IO layer, including the host-coordinate
# misdirected-open refusal and the full-width 128-bit identity.
"$SRC/zig/zig/zig" test -lc \
  --dep stdx -Mroot=zig/root.zig \
  -Mstdx=zig/stdx/stdx.zig
