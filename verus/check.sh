#!/bin/sh
# Verify the production Rust code with the pinned Verus toolchain.
set -eu

toolchain="$(pwd)/.tmp/verus-toolchain/verus-arm64-macos"
if [ ! -x "$toolchain/verus" ]; then
    sh verus/bootstrap.sh >/dev/null
fi

export RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin
export PATH="$toolchain:$PATH"
exec cargo verus verify --features verus -- --expand-errors
