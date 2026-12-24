#!/bin/sh
# Run the identical Maelstrom evidence against the Rust and Rattle hosts.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

BUNDLE=.tmp/rattle-differential.bundle
VM_DIR=/home/consensussolutions.guest/uvr-core
CORE=/home/consensussolutions.guest/rattle-aarch64/rattle/bazel-bin/examples/uvr-core/uvr_core_lib
JAR=/home/consensussolutions.guest/maelstrom.jar

make linux-build
limactl shell rattle -- bash -lc 'cd /home/consensussolutions.guest/rattle-aarch64/rattle && bazel build //examples/uvr-core:uvr_core_lib'
if [ ! -f maelstrom/target/maelstrom-0.2.5-SNAPSHOT-standalone.jar ]; then
    (cd maelstrom && mise exec -- lein uberjar)
fi
limactl copy maelstrom/target/maelstrom-0.2.5-SNAPSHOT-standalone.jar "rattle:$JAR"
git bundle create "$BUNDLE" HEAD
limactl copy "$BUNDLE" rattle:/home/consensussolutions.guest/rattle-differential.bundle

limactl shell rattle -- bash -lc "
    set -e
    rm -rf '$VM_DIR'
    cd /home/consensussolutions.guest
    git clone rattle-differential.bundle uvr-core
    cd '$VM_DIR'
    export RUSTFLAGS='-D warnings'
    cargo build --features maelstrom --bin maelstrom-lin-kv
    RATTLE_CORE_LIB='$CORE' cargo build --features rattle-core --bin maelstrom-rattle-kv
    RATTLE_CORE_LIB='$CORE' UVR_MAELSTROM_BINARY='$VM_DIR/target/debug/maelstrom-rattle-kv' \
        cargo test --features rattle-core --test maelstrom_adapter
    cd /home/consensussolutions.guest
    for host in maelstrom-lin-kv maelstrom-rattle-kv; do
        java -Djava.awt.headless=true -jar '$JAR' test -w lin-kv \
            --bin '$VM_DIR/target/debug/'\$host \
            --node-count 3 --time-limit 20 --rate 10 --concurrency 2n \
            --nemesis partition,kill,pause --nemesis-interval 1
    done
"
