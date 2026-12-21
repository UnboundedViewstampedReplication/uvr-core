#!/bin/zsh
# Build and test the vendored UVR static library (libuvr_sb.a) with TB's
# pinned Zig 0.14.1. The demo driver is examples/uvr-reincarnation/build.sh.
# The vendored toolchain tree and the build output live under .zig/ (never
# .tmp: nothing on the build path may depend on scratch space).
set -euo pipefail
cd "$(dirname "$0")/.."   # repo root

SRC="${TB_SRC:-.zig/tb-0.17.9}"
OUT="${TB_OUT:-.zig/build}"

if [[ ! -d "$SRC/src" ]]; then
  mkdir -p "$(dirname "$SRC")"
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

# The module tests (the Zig convention: with the module) — the lifecycle
# round-trips over the real IO layer, including the host-coordinate
# misdirected-open refusal and the full-width 128-bit identity. Zig 0.14.1
# predates newer macOS: its native detection targets the host's OS version,
# which its bundled libc does not know, and the test link fails with
# undefined libc symbols. Pin the target's OS version on darwin.
TEST_ARGS=()
if [[ "$(uname -s)" == "Darwin" ]]; then
  ARCH="$(uname -m)"; [[ "$ARCH" == "arm64" ]] && ARCH="aarch64"
  TEST_ARGS=(-target "$ARCH-macos.14.0")
fi
"$SRC/zig/zig/zig" test -lc "${TEST_ARGS[@]}" \
  --dep stdx -Mroot=zig/root.zig \
  -Mstdx=zig/stdx/stdx.zig
