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
and Maelstrom fault-injection harness. An accompanying demonstration application written in Rust
implements a minimal advisory locking service to provide a complete example.

## This Repo

`uvr-core` is a **sans-io** core library  written in Rust that implements parts of [Viewstamped Replication Revisited (VRR)](https://dspace.mit.edu/server/api/core/bitstreams/9f8c52b3-ea46-4fde-9dc9-354ed6d9c7d9/content), 
while adding in the techniques of [Unbounded pipelining in dynamically reconfigurable Paxos clusters (UPaxos)](http://tessanddave.com/paxos-reconf-latest.pdf).
UVR replaces VRR's Crash-Recover with Crash-Stop-Reincarnation. On Turner's
chained eras it adds the fused commit: a whole reconfiguration schedule,
accepted atomically at every replica in one round trip, with the view
advanced at each era boundary so the leader stays stable. It has a C ABI
for LuaJIT FFI (or Java, or Python, pick your poison) and a demo Maelstrom toy node to kick the tyres.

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
use uvr::quorum::WeightedMajority;
use uvr::replica::{Input, Replica, TimedInput, ViewChangeKnobs};

let mut replica = Replica::provision(
    NodeId(1),
    HostId::new(1).expect("a non-zero host identifier"),
    vec![
        Member { system: HostId::new(1).expect("non-zero"), node: NodeId(1), weight: Weight(1) },
        Member { system: HostId::new(2).expect("non-zero"), node: NodeId(2), weight: Weight(1) },
        Member { system: HostId::new(3).expect("non-zero"), node: NodeId(3), weight: Weight(1) },
    ],
    WeightedMajority,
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
exhaustive guard-proofs license are stated
in [docs/testing.md](docs/testing.md).

The Maelstrom demo binary in this repo implements a trivial key-value store protocol. 
This allows the Maelstrom test harness to simulate network partitions and crashes. 

## Artefacts

Each claim in the paper has its code in this repository, or in a sibling
repository of the [organisation](https://github.com/orgs/UnboundedViewstampedReplication/repositories):

- **Rust core and solver.** `src/` and `src/solve.rs`; tests under `tests/`.
- **Lean formalisation.** `formal/uvr-lean/`.
- **TLA+ models.** `formal/uvr-tla/`.
- **Maelstrom harness.** `maelstrom/`; the `lin-kv` node checked for
  linearisability under partitions, crashes and pauses.
- **Rattle specification.** `rattle/` vendors
  [rattle-aarch64](https://github.com/UnboundedViewstampedReplication/rattle-aarch64)
  (Apache 2.0, a fork of [anthropics/rattle](https://github.com/anthropics/rattle)).
  Upstream is the first research preview of Rattle, released on 17 December
  2026; the fork is pinned to that release (commit `3237c149`). It is a
  research preview and is not for production use. The `uvr-core` crate is
  under `rattle/examples/`. `docs/rattle-core-rfc.md` specifies the core
  as a Rattle component with proofs in AnTT. Its guards and handler
  contracts carry checked proofs; cross-ballot agreement, era discipline and
  view-change evidence remain open obligations (#264, #254, #255).
  `docs/rattle-proof-loop.md` describes the proof loop. The approach
  follows [Lucas et al., Oct. 2026](https://www.anthropic.com/research/formal-verification).
- **UPaxos.** [upaxos-membership](https://github.com/UnboundedViewstampedReplication/upaxos-membership),
  Turner's reconfiguration work that UVR builds on.
- **Boot fence.** [tbio-core](https://github.com/UnboundedViewstampedReplication/tbio-core),
  the Zig I/O subsystem behind the `tbio-lifecycle` feature.
- **Paper.** `paper/` and `paper/build.sh`, which writes the PDFs and
  reading copies to `docs/site/`.

## Why this exists

Why write yet another strong consistency algorithm? 
UVR is not really a really new algorithm; it is dynamic cluster recondiguration for Viewstamped Replication. 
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
See the lunet-locks demo of the embeddable advisory locks service.

## Status

Everything is subject to change until the final paper is published. Naming is hard, so expect lots and lots of renaming. 
I probably will publish a stable release simply at some point to show that the solution is seen as complete to some definition of complete where I can find some external definitions of "complete" to align to.

## Attribution

The authors of this project would like to thank  [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) for their open-source contributions, excellent documentation, and code. You folks rock!

This project also uses the following open-source tools for testing and validation:

- **[Rattle](https://github.com/anthropics/rattle)**, a dependently typed
  language for verified programs, and its proof assistant AnTT, created by
  [Keane Lucas, Aengus Lynch, and colleagues](https://www.anthropic.com/research/formal-verification)
  (Lucas et al., Oct. 2026), first released as a research preview on
  17 December 2026 and used here through the ARM64 fork. Apache License 2.0.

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
