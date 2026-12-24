#!/bin/zsh
# Bootstrap the tbio-core toolchain (Zig 0.14.1 + stdx)
set -euo pipefail
cd "$(dirname "$0")/.."   # repo root

SRC="${TB_SRC:-.zig/tb-0.17.9}"

if [[ ! -d "$SRC/src" || ! -x "$SRC/zig/zig/zig" ]]; then
  mkdir -p "$SRC"
  
  OS="$(uname -s)"; ARCH="$(uname -m)"
  [[ "$OS" == "Darwin" ]] && OS="macos"
  [[ "$OS" == "Linux" ]] && OS="linux"
  [[ "$ARCH" == "arm64" && "$OS" == "linux" ]] && ARCH="aarch64"
  
  ARTIFACT="tbio-toolchain-${ARCH}-${OS}.tar.gz"
  URL="https://github.com/UnboundedViewstampedReplication/tbio-core/releases/latest/download/${ARTIFACT}"
  
  printf 'fetching tbio-core toolchain %s from %s\n' "$ARTIFACT" "$URL"
  curl -fL "$URL" -o toolchain.tar.gz
  tar -xzf toolchain.tar.gz -C "$SRC"
  
  rm -f toolchain.tar.gz
fi
