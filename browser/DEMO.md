# The demonstration — aim and target state

## Aim

An educational demonstration of Unbounded Viewstamped Replication: a small
cluster running the real core as WebAssembly inside the browser, there to show
a curious cluster administrator that the protocol does what it advertises — strong
consistency, crash-stop reincarnation, leader failover — and to let them poke
it and watch the advertised behaviour appear. The demonstration is teaching
content: the questions it answers are the questions a student of the protocol
asks.

This page is a browser integration experiment, not the repository's reference
architecture for an application host. It builds the integrated Rust replica
core as WASM and puts browser-owned clocks, transport and demo storage around
its message-driven replica interface. The Python `lin-kv` host experiment is the
modular embedding example: it exposes the shared C ABI surfaces exported to
date so an algorithm implementation can be selected behind FFI. The repository's
two algorithm language families are Rust and Zig; this page exercises the Rust
family. See
[`docs/architecture.md`](../docs/architecture.md) and
[`docs/solver-c-abi.md`](../docs/solver-c-abi.md) for those boundaries.

## The questions the demonstration answers

- "What happens if I kill a replica?" — crash-stop reincarnation.
- "What happens if I kill the leader?" — leader failover.
- "What did the restarted node have to fetch?" — the state synchronisation
  accounting, visible on demand.
- "It is too fast to see — what just happened?" — the flight recorder shows
  every event.

## Target state (aspirational — built toward in increments)

The cluster administrator's console:

- A three-node cluster, blindly fast: messages are tiny and in memory, there
  is no real latency and no loss. The demonstration runs at memory speed and
  will need pauses and animation added purely to slow it down enough for human
  eyes.
- The cluster emits its events visibly; when it is too fast to watch, a
  flight recorder — the per-node logs — shows exactly what happened.
- Node affordances by context menu: kill the replica, isolate it, clean
  shutdown. A power-cycle control for the whole cluster.
- Views within the one page: run the simulation, watch the cluster, read the
  logs, inspect the analysis.
- A paused run can be interrogated: how much state synchronisation did a
  restarting node perform?

Behavioural guarantees on display:

- Strong consistency and crash-stop reincarnation, as advertised. The
  baseline demonstration is non-adversarial and simply works: client messages
  arise spontaneously and the cluster keeps making forward progress while
  enough nodes are up and reachable. A drained event queue with work
  outstanding is a lock-up and is reported as a bug.
- Fault affordances — kill, isolate, partition — exist to demonstrate the
  protocol's answers, deliberately invoked by the cluster administrator, never as noise in
  the baseline.

Proof alongside the show:

- The printable JUnit table in `unittests.html` carries the fixed in-browser
  scenarios; every module is type-checked and every behaviour landed
  red/green.
- The host obligations the core relies upon are checked where they matter:
  the shape of the static compliance tests — signals such as
  reload-configuration and dump-state — mirrored into the batteries without
  emulating everything.
- The adversarial rig — kills, partitions, long-haul stress — stays where it
  belongs, in the Maelstrom and exhaustive lanes. The demonstration shows the
  same laws benignly and never duplicates that rig.

## Building toward it

Walk before run: the minimum demonstration first — a running cluster that
simply works — then the affordances, then the visuals and animation. Each
increment lands red/green with its batteries.
