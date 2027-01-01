#!/usr/bin/env python3
"""The Maelstrom node as a Python line pump over the host launcher.

Abstractly the algorithm provides a solver, a fold and a pivot. This
instantiation expresses them as the Planner, Reducer and runtime-overlap
kernel behind C APIs (docs/solver-c-abi.md). The Planner checks candidate
plans with the Reducer; the leader uses overlap for the runtime pivot;
at the committed reconfiguration upcall the host uses the Reducer again.
This Python pump reaches those components through the Rust host launcher,
rather than implementing their mathematics here. The launcher is one
experimental host arrangement; browser JavaScript with WebAssembly is
another. Transport, clocks, storage and the lin-kv workload are host work.
The heavier TigerBeetle-derived boot-fence example is separate from these
lightweight harnesses.

This process succeeds the retired C99 launcher as the foreign-host
demonstration of the C ABI: it owns stdin's bytes, newline framing, the
hundred-millisecond polling clock that is the host's TICK, and the
operator's two signals over this wrapper's own state. Every complete
Maelstrom line goes through `uvr_host_line`, every idle hundred
milliseconds through `uvr_host_tick`, and EOF through `uvr_host_eof`
(`src/maelstrom-host/mod.rs`). The launcher behind those calls owns the
JSON, the identity mapping, the persistence, the timers and the lin-kv
application, exactly as it did for the C99 launcher; any protocol logic
written here would be a second expression, and there is none.

The two signals are this process's, not the launcher's: `SIGHUP` reloads
this wrapper's address book from disk and `SIGUSR1` writes this wrapper's
own state to a dump file, each performed by the polling loop between the
inputs above and never in the handler that records it
(`scripts/operator_surface.py`). That state is this wrapper's alone and
unconnected to the application behind the launcher.

The library is named on the command line, never discovered implicitly:

    python3 scripts/maelstrom_driver.py target/debug/libuvr.dylib

Standard library only.
"""

import argparse
import os
import select
import sys

import operator_surface
import uvr_replica_ffi

# One Maelstrom clock tick is 100 ms of idleness; the launcher counts its
# timeouts in ticks (`src/maelstrom-host/mod.rs`).
TICK_SECONDS = 0.1
# The C99 launcher read the same chunk at a time.
CHUNK = 4096


def pump(host, source, surface):
    """The C99 launcher's loop, over one readable stream of stdin bytes.

    A hundred milliseconds without bytes is one tick. A line is whatever
    ended in a newline; the launcher is fed every non-empty line as it
    arrived, and its refusal is this process's failure. EOF is fed through
    `uvr_host_eof` and ends the pump; a trailing fragment without its
    newline is dropped, as the C99 launcher dropped it. The operator's
    signals are recorded by their handlers and performed here, between the
    inputs this loop drives (`scripts/operator_surface.py`)."""
    pending = bytearray()
    while True:
        surface.drain()
        readable, _, _ = select.select([source], [], [], TICK_SECONDS)
        if not readable:
            host.tick()
            continue
        chunk = os.read(source.fileno(), CHUNK)
        if not chunk:
            break
        pending.extend(chunk)
        start = 0
        while True:
            newline = pending.find(b"\n", start)
            if newline < 0:
                break
            line = pending[start:newline]
            start = newline + 1
            if line:
                host.line(line)
        del pending[:start]
    host.eof()
    return 0


def main():
    parser = argparse.ArgumentParser(
        description=(
            "a Maelstrom node: a line pump over the C ABI host launcher;"
            " the library is named here, never discovered implicitly"
        )
    )
    parser.add_argument(
        "library",
        help="the built c-abi library, e.g. target/debug/libuvr.dylib",
    )
    parser.add_argument(
        "--name",
        default="node",
        help="the node id the state dump file is named by (default: node)",
    )
    arguments = parser.parse_args()
    try:
        host = uvr_replica_ffi.Host(uvr_replica_ffi.load(arguments.library))
    except uvr_replica_ffi.UvrError as reason:
        parser.error(str(reason))
    surface = operator_surface.OperatorSurface(arguments.name)
    surface.install()
    try:
        return pump(host, sys.stdin, surface)
    except uvr_replica_ffi.UvrHostLineError:
        # The launcher named the reason on stderr, as it did for the C99
        # launcher.
        return 1


if __name__ == "__main__":
    sys.exit(main())
