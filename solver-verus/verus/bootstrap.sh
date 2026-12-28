#!/bin/sh
# Bootstrap the pinned Verus toolchain into disposable scratch.
set -eu

version='0.2026.12.20.7c69201'
here="$(cd "$(dirname "$0")/.." && pwd)"
root="$here/.tmp/verus-toolchain"
bin="$root/verus-arm64-macos/verus"

if [ ! -x "$bin" ]; then
    mkdir -p "$root"
    archive="$root/verus-$version.zip"
    curl -fL --retry 2 -o "$archive" \
        "https://github.com/verus-lang/verus/releases/download/release/$version/verus-$version-arm64-macos.zip"
    unzip -q -o "$archive" -d "$root"
    (cd "$root/verus-arm64-macos" && sh macos_allow_gatekeeper.sh)
fi

rustup toolchain install 1.100.1-aarch64-apple-darwin --profile minimal
exec "$bin" --version
