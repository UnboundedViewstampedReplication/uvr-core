#!/bin/sh
# Fetch the pinned contract compiler (jtd-codegen, release/0.4.0 of
# prompt-cult/json-type-definition-RFC-8927) into the gitignored .bin/.
# The generated validators it produces are committed, so this only runs
# when the contract changes; without the binary, scripts/codegen.sh
# verifies the committed modules instead.
set -eu
cd "$(dirname "$0")/.."

mkdir -p .bin
if ! command -v gh >/dev/null 2>&1; then
  echo "init: gh is required; the pinned release page is" >&2
  echo "  https://github.com/prompt-cult/json-type-definition-RFC-8927/releases/tag/release%2F0.4.0" >&2
  exit 1
fi

# This asset pattern is macOS arm64; other platforms take their own
# jtd-codegen_<tag>_<platform> asset from the same pinned release.
gh release download release/0.4.0 \
  --repo prompt-cult/json-type-definition-RFC-8927 \
  --pattern "*aarch64-apple-darwin*" \
  --dir .bin --clobber
tar -xzf .bin/jtd-codegen_*.tar.gz -C .bin
chmod +x .bin/jtd-codegen
echo "init: .bin/jtd-codegen ready"
