# Unbounded Viewstamped Replication Revisited (UVR)

Unbounded Viewstamped Replication (UVR) is a
replicated-log algorithm where normal client operations run
uninterrupted during cluster membership changes. It allows all
hosts in a cluster to be security patched while the normal
workload runs non-stop. UVR replaces Crash-Recovery (CR)
with Crash-Stop-Reincarnation (CSR) in all crash scenarios.
UVR rotates the leadership in a predictable ordering when a
leader crashes. It also allows the operation to promote any replica
to become the leader. These characteristics make it simpler to
operate in production than Raft or (multi-)Paxos. Alternative
Crash-Recovery algorithms rely up writes to stable storage on the
critical path that hardware failures destroy; UVR only requires a
boot fence write to stable storage when a crashed replica resumes.
The contribution of Unbounded Viewstamped Replication
(UVR) is the combination of existing Unbounded Paxos (UPaxos)
reconfiguration techniques that maintain crash-consistent quo-
rums while advancing the VR view to retain stable leadership.
An accompanying UVR runtime solver written in Rust generates
reconfiguration solutions that maintain crash-consistent quorums
while maintaining a stable leader. These accompanying artefacts
include a UVR Rust implementation, its embeddable reconfig-
uration solver, exhaustive transition and property tests, Lean
formal specification, TLA+ models and Maelstrom fault-injection
harness. An accompanying demonstration application written in
Rust implements a minimal advisory locking service is provided
as a worked example.

A **sans-io** [Viewstamped Replication Revisited](https://dspace.mit.edu/server/api/core/bitstreams/9f8c52b3-ea46-4fde-9dc9-354ed6d9c7d9/content)
core library in Rust, with unbounded cluster reconfigurations, that replaces
Crash-Recover behaviour with a low-latency Crash-Stop-Reincarnation. It has a C ABI
for LuaJIT FFI and a demo Maelstrom node for checking it.

This crate offers strong consistency during non-stop cluster reconfigurations
without disk flushes. This is achieved by porting to Viewstamped Replication
Revisited the leader casting vote technique from David Turner's technical
report on unbounded pipelining in dynamically reconfigurable clusters
(Tracsis, 2016–17, tessanddave.com).

This Rust crate exposes a C ABI for FFI. It scales down to offer a lightweight
and embeddable strong consistency model. With a small amount of data, such as
leader leases or advisory locks, it removes the need to run something like
ZooKeeper or etcd.

Sans-io means the whole protocol is a state machine: you hand a replica an input
and drain the outputs it produced. No sockets, no threads, no async runtime, no
callbacks. The host owns transport, timers, and durability.

```rust
use uvr::configuration::{Member, Weight};
use uvr::effects::Stability;
use uvr::ids::{NodeId, Operation, OperationId, HostId, Tick};
use uvr::journal::{Journal, SegmentedLog};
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
    SegmentedLog::new(),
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

The demo binary in this repo implements a trivial key-value store protocol so that the Maelstrom test harness may simulate network partitions and crashes. The Makefile runs the harness as a git submodule locally or in Docker.

## Why this exists

Why not? 

The concept of an external strong-consistency service has very sharp edges. It splits responsibility for quality, legitimacy, and performance across two product teams. Every client connected to the core is part of the full distributed system and must experience consistency. When silos of responsibility sit on the critical path, no one often holds themselves accountable for removing every single source of outages. Crash safety is Crash-Stop-Self-Evict ("reincarnation"): see [docs/uvr-protocols.md](docs/uvr-protocols.md) (the reincarnation chapter).

In the second quarter of the twenty-first century, clusters that run across three data centres, that have a uniform configuration, where there is a single stable leader, that automatically fails over in a round-robin manner, with a client api that is HTTP without transactions, where clients connect via a cloud-based sticky load balancer, are a very compelling architecture:

- Stable storage capacity is near infinite at extremely low costs. Business applications can simply post to a storage solution to get a URL and use it as a transparent handle to the data. Your client API simply needs to hide the fact that the get/put of the bytes goes to a storage solution, while all the real logic lives in your strongly consistent cluster that works with the URLs.
- Stable storage is a solved problem on-prem or on a VPS or on your laptop with open-source MinIO and others. There are many S3-like endpoints on-prem, in a private data centre, on EU sovereign cloud providers, or via a global public cloud provider. Your author worked at a global enterprise that used a major disk array vendor for on-prem NAS and SAN. That enterprise disk manufacturer's enterprise storage solution has an S3 API endpoint that was the vendor's own webapp writing to the vendor's disk arrays on-prem. In the EU, cloud providers like Scaleway in France run the commercial version of the open-source min.io system that is written in Go. The S3 protocol, which does not support transactions, has been the de facto standard for file storage for many years now.
- All good sovereign or regional cloud providers have three independent client resilience zones per region. Using a three-node configuration is normal.
- While global business-to-consumer (B2C) dominates what is fashionable for resume-driven engineering, in reality, government-to-consumer for regional governments and most countries worldwide can easily fit legitimate books-and-records data in a cost-effective three-node cluster. [How Netflix Uses Java – 2025](https://www.youtube.com/watch?v=XpunFFS-n8I) Edition by Paul Bakker of the Netflix Java Platform team, recorded at JavaOne 2025, and his 2023 paper [How Netflix Really Uses Java](https://www.infoq.com/presentations/netflix-java/) indicate that even a hyperscale company may have hundreds or thousands of internal applications.
- Servers with hundreds of gigs of RAM and async write-behind to have hundreds of gigs of storage are possible for mid-sized businesses. Yet in the first quarter of the twenty-first century, on an internal enterprise cloud training course, students were tasked with spinning up a normal VM using cloud tools. Your author noticed there was no enforced policy on the type of VM that could be launched on the public cloud subscription paid for by his employer, so he launched a server with 128 cores, 1G of disk and 265G of RAM, printed off the details of CPU/RAM/Disk, then deleted it. When you can first offload data to S3 to have fixed-size data records that are URLs so that you can then have a three-node cluster that can scale to far beyond the wildest ambitions of most systems. You can start with three very small VMs and scale up beyond your wildest dreams in terms of the number of records as long as you can easily reconfigure the live server to upgrade the VMs dynamically when the service is online.

Those previous statements are in effect a manifesto for dynamically reconfigurable Viewstamped Replication Revisited.

If you want to see whether embedding strong consistency directly into your application reduces complexity, costs, and latency, try this crate.

## Status

The naming of everything is subject to change until the final paper is published. Naming is hard, so expect lots and lots of renaming. I probably will publish a stable release simply at some point to show that the solution is seen as complete to some definition of complete where I can find some external definitions of "complete" to align to.

## Attribution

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
