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
  
  # Use specific pinned tag for reproducibility
  TAG="2026.12.23-cae383d"
  ARTIFACT="tbio-toolchain-${ARCH}-${OS}.tar.gz"
  URL="https://github.com/UnboundedViewstampedReplication/tbio-core/releases/download/${TAG}/${ARTIFACT}"

  case "$ARTIFACT" in
    tbio-toolchain-aarch64-linux.tar.gz)
      EXPECTED="d1b667fe48b9d16ef9eeaf39c1d0a462d9c472ebd5948f057abfcdc95c285e0c" ;;
    tbio-toolchain-arm64-macos.tar.gz)
      EXPECTED="737037df1aebc474d1a3e49238a625df40456434887526d86d3f9edfcecb02e5" ;;
    tbio-toolchain-x86_64-linux.tar.gz)
      EXPECTED="69727dcd7a16a8a3320ce96b38a21cdb9de5467a6c725cb4901ba2399e7c670c" ;;
    tbio-toolchain-x86_64-macos.tar.gz)
      EXPECTED="9f6d13db907e792a9ccd222cec38ce9552b25f163788fdb4c76a6e498d550b34" ;;
    *)
      printf 'no pinned checksum for %s\n' "$ARTIFACT" >&2
      exit 1 ;;
  esac

  printf 'fetching tbio-core toolchain %s from %s\n' "$ARTIFACT" "$URL"
  curl -fL "$URL" -o toolchain.tar.gz
  if [[ "$OS" == "macos" ]]; then
    ACTUAL="$(shasum -a 256 toolchain.tar.gz | awk '{print $1}')"
  else
    ACTUAL="$(sha256sum toolchain.tar.gz | awk '{print $1}')"
  fi
  if [[ "$ACTUAL" != "$EXPECTED" ]]; then
    printf 'checksum mismatch for %s: expected %s, got %s\n' "$ARTIFACT" "$EXPECTED" "$ACTUAL" >&2
    rm -f toolchain.tar.gz
    exit 1
  fi
  tar -xzf toolchain.tar.gz -C "$SRC"
  
  rm -f toolchain.tar.gz
fi
