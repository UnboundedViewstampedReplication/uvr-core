#!/bin/bash
# Docker entrypoint for uvr-core Maelstrom tests
# Supports: test-all, test-clean, test-partition, test-kill, test-resurrect,
#           maelstrom-python, serve, help
#
# The runtime image carries the Python node, the C ABI library and the
# Maelstrom checkout but no Rust toolchain, so this script runs the
# checked-in host and offers no build or test lanes of its own.

set -euo pipefail

BIN="/usr/src/uvr-core/scripts/lin-kv"
WORKLOAD="lin-kv"

# Default values (can be overridden by env vars)
NODES=${NODES:-5}
TIME_LIMIT=${TIME_LIMIT:-180}
RATE=${RATE:-20}
INTERVAL=${INTERVAL:-10}

# The image is built with the node in place; a missing node is a build
# defect this script cannot repair, so it is refused by name.
require_node() {
    if [ ! -f "$BIN" ]; then
        echo "missing $BIN: the image was built without the Maelstrom node" >&2
        exit 1
    fi
}

# Run Maelstrom. The Python host runs its volatile default: no state dir,
# no file I/O. Persistence is opt-in (MAELSTROM_UVR_STATE_DIR, set per
# invocation).
run_maelstrom() {
    local nemesis_args="$1"
    cd /usr/src/uvr-core/maelstrom
    lein run test \
        -w "$WORKLOAD" --bin "$BIN" \
        --node-count "$NODES" --time-limit "$TIME_LIMIT" \
        --rate "$RATE" --concurrency 2n \
        $nemesis_args
}

usage() {
    echo "Usage: docker-entrypoint.sh [command]"
    echo ""
    echo "Commands:"
    echo "  test-all       - lin-kv under partition + kill + pause (default)"
    echo "  test-clean     - lin-kv, no faults (baseline linearizability)"
    echo "  test-partition - lin-kv under network partitions"
    echo "  test-kill      - lin-kv under process kill/restart"
    echo "  test-resurrect - lin-kv, persisted nodes under kill (checkpoint restore)"
    echo "  maelstrom-python - lin-kv through the Python host over the C ABI"
    echo "  serve          - browse past results at http://localhost:8080"
    echo "  help           - this usage"
    echo ""
    echo "Environment variables:"
    echo "  NODES          - number of nodes (default: 5)"
    echo "  TIME_LIMIT     - time limit in seconds (default: 180)"
    echo "  RATE           - request rate (default: 20)"
    echo "  INTERVAL       - nemesis interval (default: 10)"
}

case "$1" in
    test-clean)
        require_node
        run_maelstrom ""
        ;;
    test-partition)
        require_node
        run_maelstrom "--nemesis partition --nemesis-interval $INTERVAL"
        ;;
    test-kill)
        require_node
        run_maelstrom "--nemesis kill --nemesis-interval $INTERVAL"
        ;;
    test-all)
        require_node
        run_maelstrom "--nemesis partition,kill,pause --nemesis-interval $INTERVAL"
        ;;
    test-resurrect)
        require_node
        RESURRECT_STATE=${RESURRECT_STATE:-/home/testuser/state-resurrect}
        rm -rf "$RESURRECT_STATE"
        mkdir -p "$RESURRECT_STATE"
        cd /usr/src/uvr-core/maelstrom
        MAELSTROM_UVR_STATE_DIR="$RESURRECT_STATE" lein run test \
            -w "$WORKLOAD" --bin "$BIN" \
            --node-count "$NODES" --time-limit "$TIME_LIMIT" \
            --rate "$RATE" --concurrency 2n \
            --nemesis kill --nemesis-interval "$INTERVAL"
        ;;
    maelstrom-python)
        # The Python host over the C ABI in persisted mode, with its own
        # state dir cleaned first so every run starts from first life.
        PYTHON_STATE=${PYTHON_STATE:-/home/testuser/state-python}
        rm -rf "$PYTHON_STATE"
        mkdir -p "$PYTHON_STATE"
        cd /usr/src/uvr-core/maelstrom
        MAELSTROM_UVR_STATE_DIR="$PYTHON_STATE" lein run test \
            -w "$WORKLOAD" --bin "$BIN" \
            --node-count "$NODES" --time-limit "$TIME_LIMIT" \
            --rate "$RATE" --concurrency 2n
        ;;
    serve)
        cd /usr/src/uvr-core/maelstrom
        lein run serve
        ;;
    help|--help|-h)
        usage
        ;;
    *)
        echo "unknown command: $1" >&2
        usage >&2
        exit 1
        ;;
esac
