#!/bin/sh
# Build and compare both cores on the authorised AArch64 Lima VM.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
VM=rattle
WORK=/home/consensussolutions.guest/rattle-comparison-arm64
BUNDLE=.tmp/rattle-comparison-arm64.bundle

git bundle create "$BUNDLE" HEAD
limactl copy "$BUNDLE" "$VM":/home/consensussolutions.guest/rattle-comparison-arm64.bundle
limactl shell "$VM" -- bash -lc "
    set -e
    rm -rf '$WORK'
    git clone -q /home/consensussolutions.guest/rattle-comparison-arm64.bundle '$WORK'
    cd '$WORK'
    cargo build --features c-abi
    cp -a rattle/examples/uvr-core/. /home/consensussolutions.guest/rattle-aarch64/rattle/examples/uvr-core/
    cd /home/consensussolutions.guest/rattle-aarch64/rattle
    bazel build //examples/uvr-core:uvr_core_lib
    cd '$WORK'
    ln -sfn /home/consensussolutions.guest/rattle-aarch64/rattle/bazel-bin rattle/bazel-bin
    python3 -u rattle/comparison-arm64/test_comparison.py '$WORK'
"
