#!/bin/sh
# Verify the mirror with the pinned Verus toolchain.
set -eu

here="$(cd "$(dirname "$0")/.." && pwd)"
toolchain="$here/.tmp/verus-toolchain/verus-arm64-macos"
if [ ! -x "$toolchain/verus" ]; then
    sh "$here/verus/bootstrap.sh" >/dev/null
fi

export RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin
export PATH="$toolchain:$PATH"
cd "$here"
exec cargo verus verify --features verus -- --expand-errors
