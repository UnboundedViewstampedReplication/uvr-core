# The Rattle Maelstrom differential host

`maelstrom-rattle-kv` is the third Maelstrom entry point. It shares the Rust
host's JSON transport, message planner and harness, and drives the Rattle
core (its handlers carry checked AnTT contracts) as a differential shadow
after every published transition. A
Rattle refusal is an `IllegalTransition` failure. The host never catches a
divergence and continues with a weaker state.

The shadow compares the observable protocol state: the promised ballot, every
journal entry's slot and operation, the commit frontier and the application
frontier. Normal suffixes go through Rattle `accept`; a changed or shorter
suffix goes through the guarded `transfer`. Commit and application advance one
slot at a time. The operation value is the FNV-1a hash of its normative packed
journal entry. The hash is a comparison key, not the application value.

## Build and run

Build the joined Rattle library with `make linux-build`. The host build names
that library explicitly:

```sh
RATTLE_CORE_LIB=/path/to/uvr_core_lib \
  cargo build --features rattle-core --bin maelstrom-rattle-kv
```

Without `RATTLE_CORE_LIB`, the binary builds as a stub that exits with an
explanation. It never silently substitutes the Rust core.

`rattle/differential.sh` is the complete lane. It builds the Rattle library,
the Maelstrom jar and both hosts, then runs:

- the ten scripted `maelstrom_adapter` streams against the Rattle host through
  `UVR_MAELSTROM_BINARY`; the same suite runs against the Rust host in the
  ordinary `maelstrom` lane;
- three-node lin-kv for 20 seconds with `partition,kill,pause` at a one-second
  mean nemesis interval, against each host independently.

The lane requires the Lima VM named `rattle`, Java and gnuplot on that VM, and
`mise` on the host. Its expected result is ten scripted passes and a valid
linearizability analysis for both hosts.

The comparison supplements the Rattle/MIR proofs with behaviour at the foreign
boundary. It does not prove the C export boundary or the AArch64 bytes.
