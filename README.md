# Unbounded Viewstamped Replication Revisited (UVR)

## Abstract

Unbounded Viewstamped Replication (UVR) is a replicated-log algorithm where normal client
operations run uninterrupted during cluster membership changes.
It allows all hosts in a cluster to be security patched while the normal workload runs non-stop.
UVR replaces Crash-Recovery (CR) with Crash-Stop-Reincarnation (CSR) in all crash scenarios.
UVR rotates the leadership in a predictable ordering when a leader crashes. It also allows the
operator to promote any replica to be the leader.
These characteristics make it simpler to operate in production than Raft or (multi-)Paxos.
Alternative Crash-Recovery algorithms rely upon writes to stable storage on the critical path.
UVR only requires a boot fence write to stable storage when a crashed replica resumes.

The contribution of Unbounded Viewstamped Replication (UVR) is the combination of existing
Unbounded Paxos (UPaxos) reconfiguration techniques to solve for crash-consistent quorums, while
advancing the VR view, to maintain a stable leadership.
An accompanying runtime solver written in Rust generates reconfiguration solutions to
step through chains of crash-consistent quorums under a stable VR leader.
The accompanying artefacts include a UVR implementation written in Rust, with an embeddable
reconfiguration solver, exhaustive property test, Lean formal specification, TLA+ models
and Maelstrom fault-injection harness.

## This Repo

`uvr-core` is a **sans-io** core library  written in Rust that implements parts of [Viewstamped Replication Revisited (VRR)](https://dspace.mit.edu/server/api/core/bitstreams/9f8c52b3-ea46-4fde-9dc9-354ed6d9c7d9/content), 
while adding in the techniques of [Unbounded pipelining in dynamically reconfigurable Paxos clusters (UPaxos)](http://tessanddave.com/paxos-reconf-latest.pdf).
UVR replaces VRR's Crash-Recovery with Crash-Stop-Reincarnation. On Turner's
chained eras it adds the fused commit: a whole reconfiguration schedule,
accepted atomically at every replica in one round trip, with the view
advanced at each era boundary so the leader stays stable. The core exposes
one C ABI over the wire codec, so an embedding host takes whole states as
wire bytes through one header, `include/uvr.h`. Four families carry it: the
solver calls `uvr_solve`, `uvr_fold` and `uvr_plan`; the replica step
surface `uvr_replica_*`; the runtime-overlap kernel `uvr_overlap_*`; and the
Maelstrom host launcher `uvr_host_line`, `uvr_host_tick` and `uvr_host_eof`.
Python drives the surface through `ctypes` in `scripts/solver_driver.py` and
`scripts/maelstrom_driver.py`; the host launcher builds under the
`maelstrom` feature, which implies `c-abi`. LuaJIT and Java bindings are
possible but no decision carries them.

Sans-io means the whole protocol is a state machine: you hand a replica an input and drain the outputs it produced. 
No sockets, no threads, no async runtime, no callbacks. 
The host owns transport, timers, and durability.

This library also supplies the boot-fence example behind the `tbio-lifecycle` feature (`src/lifecycle/`).
The sibling `tbio-core` library Is a derivation of 
Tigerbeetle's IO subsystem, written in Zig, with a UVR customised wrapper.  

```rust
use uvr::configuration::{Member, Weight};
use uvr::effects::Stability;
use uvr::ids::{NodeId, Operation, OperationId, HostId, Tick};
use uvr::journal::{Journal, SegmentedBlackboard};
use uvr::replica::{Input, Replica, TimedInput, ViewChangeKnobs};

let mut replica = Replica::provision(
    NodeId(1),
    HostId::new(1).expect("a non-zero host identifier"),
    vec![
        Member { system: HostId::new(1).expect("non-zero"), node: NodeId(1), weight: Weight(1) },
        Member { system: HostId::new(2).expect("non-zero"), node: NodeId(2), weight: Weight(1) },
        Member { system: HostId::new(3).expect("non-zero"), node: NodeId(3), weight: Weight(1) },
    ],
    SegmentedBlackboard::new(),
    Stability::Volatile,
    ViewChangeKnobs { primary_timeout: 0, view_change_budget: usize::MAX },
)
.expect("provision");

// The genesis primary promotes itself on the first tick.
let view = replica.journal().view();
let planned = replica
    .plan(&TimedInput { at: Tick(1), event: Input::Tick }, &view)
    .expect("plan tick");
replica.publish(planned).expect("publish tick");

// Propose a host operation for ordering; the core carries it opaque.
let proposal = TimedInput {
    at: Tick(2),
    event: Input::Propose {
        operation: Operation {
            id: OperationId { msb: 0, lsb: 1 },
            payload: b"hello".to_vec().into_boxed_slice(),
        },
    },
};
let view = replica.journal().view();
let planned = replica.plan(&proposal, &view).expect("plan propose");
let _outcome = replica.publish(planned).expect("publish propose"); // PublishOutcome::Published { revision, effects }
```

To build and test without running the crash testing and network partitioning simply:

```text
cargo test
```

The testing regime of three test styles, the role matrix, and the
exhaustive guard-proofs licence are stated
in [docs/testing.md](docs/testing.md).

The Lean proofs are driven by the Leanstral harness (`src/leanstral_harness/`,
[RUNPOD.md](RUNPOD.md)), which runs the committed Lean proof tasks against an
OpenAI-compatible pod endpoint. It is the dedicated lane for the proof
obligations the general agents are forbidden from. The runbook is
[RUNPOD-SMOKE.md](RUNPOD-SMOKE.md); the entry point is `just runpod-smoke`.

The `maelstrom-lin-kv` demo host is the worked example of the planner protocol
(`docs/planner-protocol.md`) and the runtime-overlap C ABI
(`docs/runtime-overlap-c-abi.md`), exercised under Maelstrom partitions, crashes and pauses.

## Artefacts

Each claim in the paper has its code in this repository, or in a sibling
repository of the [organisation](https://github.com/orgs/UnboundedViewstampedReplication/repositories).
One mathematics, several expressions: the paper, the Rust core, the Java/OpenJML
and Rust/Verus sources, the Lean proofs, the TLA+ models and the demo are
deliberately slightly diverged expressions. Vocabulary-level differences between
them are legitimate; the invariants are the same, and
[docs/glossary_terms.md](docs/glossary_terms.md) is the cross-walk.

- **Rust core and solver.** `src/` and `src/solve.rs`; tests under `tests/`.
- **Lean formalisation.** `formal/uvr-lean/`.
- **TLA+ models.** `formal/uvr-tla/`.
- **Documentation.** `docs/`; [docs/architecture.md](docs/architecture.md) is the map.
- **Glossary.** [docs/glossary_terms.md](docs/glossary_terms.md) with the fragments and the readme (`docs/glossary_fragments.md`, `docs/glossary_readme.md`); the paper's sentences frozen into searchable records, append-only with sources.
- **Planner protocol.** [docs/planner-protocol.md](docs/planner-protocol.md); the protocol between a host and the solver, behind `uvr_solve` and `uvr_fold`.
- **C API specifications.** [docs/solver-c-abi.md](docs/solver-c-abi.md) for the solver and [docs/runtime-overlap-c-abi.md](docs/runtime-overlap-c-abi.md) for the runtime-overlap kernel.
- **Maelstrom harness.** `maelstrom/`; the `lin-kv` node checked for
  linearisability under partitions, crashes and pauses.
- **UPaxos.** [upaxos-membership](https://github.com/UnboundedViewstampedReplication/upaxos-membership),
  Turner's reconfiguration work that UVR builds on.
- **Boot fence.** [tbio-core](https://github.com/UnboundedViewstampedReplication/tbio-core),
  the Zig I/O subsystem behind the `tbio-lifecycle` feature.
- **Paper.** `paper/` and `paper/build.sh`, which writes the PDFs and
  reading copies to `docs/site/`.

## Draft preprints

The lead preprint, with its reading copy: [Exceeding Virtual Stable Storage](exceeding.html), [Exceeding Virtual Stable Storage (PDF)](exceeding.pdf). The companion paper, not yet ready, is linked for completeness: [paper.html](paper.html), [paper.pdf](paper.pdf).

## Why this exists

Why write yet another strong consistency algorithm? 
UVR is not really a really new algorithm; it is dynamic cluster reconfiguration for Viewstamped Replication.
Yet we change the ballot from being the VR `{epoch, view}’ to be `{era, view}` where `era` is 
the UPaxos era. 
We also change how we define identity. 

Anyhow, so we need a reason to strive for excellence? 

The concept of an external strong-consistency service (Zookeeper and others) has very sharp edges. 
It splits responsibility for quality, legitimacy, and performance across teams. 
Every client connected to the consistency core is part of the full distributed system and must experience consistency. 
Where silos of responsibility sit across the critical path, outages must surely follow. 
A hyperscale system can afford to run five dedicated servers for strong consistency to service dozens of servers running the main workloads. 
Yet three is a magic number: three cloud resilience zones and so three servers. 
This `uvr-core` library is designed so you can embed a strongly consistent metadata core into your main application servers.
The motivation reads at greater length, in plainer words, in [Phase Two Forever](phase-two-forever/).

## Status

Everything is subject to change until the final paper is published. Naming is hard, so expect lots and lots of renaming. 
I probably will publish a stable release simply at some point to show that the solution is seen as complete to some definition of complete where I can find some external definitions of "complete" to align to.

## Attribution

The authors of this project would like to thank  [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) for
their open-source contributions, excellent documentation, and code. You folks rock!
The constructions we credit: the [IO subsystem](https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/ARCHITECTURE.md)
behind the resilient-write pattern, the [superblock](https://github.com/tigerbeetle/tigerbeetle/blob/main/src/vsr/superblock.zig)
four-copy construction, and the [internals docs](https://github.com/tigerbeetle/tigerbeetle/tree/main/docs/internals).

This project uses the following open-source tools for testing and validation:

- **[Maelstrom](https://github.com/jepsen-io/maelstrom)**, a workbench for learning
  distributed systems by writing your own, created by [Kyle Kingsbury](https://jepsen.io)
  and the [Jepsen](https://jepsen.io) team. Licensed under the [Eclipse Public
  License 1.0](https://www.eclipse.org/legal/epl-v10.html).

- **[Jepsen](https://github.com/jepsen-io/jepsen)**, a framework for testing
  distributed systems, also by Kyle Kingsbury. Licensed under the [Eclipse Public
  License 1.0](https://www.eclipse.org/legal/epl-v10.html).

- **[Knossos](https://github.com/jepsen-io/knossos)**, Jepsen's linearizability
  checker. Licensed under the [Eclipse Public
  License 1.0](https://www.eclipse.org/legal/epl-v10.html).

The `maelstrom-lin-kv` binary implements a [Fly.io Distributed Systems
Challenge](https://fly.io/dist-sys/) style linearizable key-value store using this
core, allowing it to be tested against Maelstrom's `lin-kv` workload and
Knossos checker under network partitions, process kills, and pauses.

## Licence

MIT.
