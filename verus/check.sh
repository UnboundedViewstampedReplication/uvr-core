#!/bin/sh
# Verify the Rust protocol models with the pinned Verus toolchain.
set -eu

verus='.tmp/verus-toolchain/verus-arm64-macos/verus'
if [ ! -x "$verus" ]; then
    sh verus/bootstrap.sh >/dev/null
fi

for source in verus/*.rs; do
    "$verus" "$source"
done
