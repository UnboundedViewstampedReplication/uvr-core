# Unbounded Viewstamped Replication Revisited (UVR)

## Let It Crash-Stop-Reincarnate

Unbounded Viewstamped Replication (UVR) is a replicated-log algorithm where normal client
operations run uninterrupted during cluster membership changes.
It allows all hosts in a cluster to be security patched while the normal workload runs non-stop.
UVR replaces Crash-Recovery (CR) with Crash-Stop-Reincarnation (CSR) in all crash scenarios.
UVR rotates the leadership in a predictable ordering when a leader crashes. It also allows the
cluster administrator to promote any replica to be the leader.
These characteristics make it simpler to operate in production than Raft or (multi-)Paxos.
Alternative Crash-Recovery algorithms rely upon writes to stable storage on the critical path.

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.
UVR is "diskless": it writes a boot fence marker to stable storage upon start up and overwrites it upon clean shutdown.

The contribution of Unbounded Viewstamped Replication (UVR) is the combination of existing
Unbounded Paxos (UPaxos) reconfiguration techniques to solve for crash-consistent quorums, while
advancing the VR view, to maintain a stable leadership.
An accompanying runtime solver written in Rust generates reconfiguration solutions to
step through chains of crash-consistent quorums under a stable VR leader.

## Why this exists

Viewstamped Replication's quiet advantages — stable leadership and an orderly, provable progression of views — make it an excellent foundation for production systems, as TigerBeetleDB has shown. The final challenge has been dynamic cluster reconfiguration. Other strong consistency protocols trade off between synchronous disk flushes, protocol complexity, and reconfiguration availability. UVR breaks this trilemma. This project's [lede](#lede) preprint gives the history of VR and disk, and how, with the addition of Turner's UPaxos casting vote, you can now pick all three. [Read the paper](exceeding.html) or [its PDF](exceeding.pdf). The tyranny of critical security patches is covered in [Phase Two Forever](phase-two-forever/).

<a id="lede"></a>lede, media jargon for the opening paragraph that gives the main point of the story — [Cambridge Dictionary](https://dictionary.cambridge.org/dictionary/english/lede).

## This Repo

`uvr-core` is a sans-io core library written in Rust with a C-ABI that implements UVR. Sans-io means the whole protocol is a state machine: you hand a replica an input and drain the outputs it produced. No sockets, no threads, no async runtime, no callbacks. 
The host owns transport, timers, and durability.

This library also supplies the boot-fence example behind the `tbio-lifecycle` feature (`src/lifecycle/`).
The sibling `tbio-core` library Is a derivation of 
Tigerbeetle's IO subsystem, written in Zig, with a UVR customised wrapper.  

```rust
use uvr::configuration::{Member, Weight};
use uvr::effects::Stability;
use uvr::ids::{NodeId, Operation, OperationId, HostId, Tick};
use uvr::journal::{Journal, SegmentedBlackboard};
use uvr::replica::{Input, PublishOutcome, Replica, TimedInput, ViewChangeKnobs};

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

// One replica step: `transition` computes against the immutable journal view;
// `publish` gates, installs and releases. This is the replica step (delta),
// not the reconfiguration Solver (`uvr_plan` / `uvr_fold`), which is a
// separate seam on the same mathematics.
let step = |replica: &mut Replica<SegmentedBlackboard>, event: TimedInput| -> u64 {
    let view = replica.journal().view();
    let transition = replica.transition(&event, &view).expect("the step computes");
    match replica.publish(transition).expect("the step publishes") {
        PublishOutcome::Published { revision, effects } => {
            // The host owns transport and the application; a real host would
            // deliver every `Send` to its transport and every `Apply` to its
            // state machine, and satisfy `Persist` before release. Replies
            // returned by peers arrive as later `Input::Peer` inputs.
            for effect in &effects {
                let _ = effect; // drain: Send | Apply | Persist | AdminResponse
            }
            revision
        }
        PublishOutcome::Parked { revision, .. } => revision,
    }
};

// The genesis primary promotes itself on the first tick.
let _revision = step(&mut replica, TimedInput { at: Tick(1), event: Input::Tick });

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
let _revision = step(&mut replica, proposal);
```

To build and test without running the crash testing and network partitioning simply:

```text
cargo test
```

The testing regime of three test styles, the role matrix, and the
exhaustive guard-proofs licence are stated
in [docs/testing.md](docs/testing.md).

The `lin-kv` host is the worked example of the planner protocol
(`docs/planner-protocol.md`), exercised under Maelstrom partitions, crashes
and pauses; the runtime-overlap C ABI (`docs/runtime-overlap-c-abi.md`) has
its own direct driver.

## Artefacts

Each claim in the paper has its code in this repository, or in a sibling
repository of the [organisation](https://github.com/orgs/UnboundedViewstampedReplication/repositories).
One mathematics, several expressions: the paper, the Rust family (the native
production core and its Verus-proved sibling), the Lean proofs, the TLA+
models and the Python `lin-kv` application are deliberately slightly diverged
expressions. Native Rust and Rust Verus are siblings inside the Rust family.
Lean-to-C is an unadvertised side feasibility spike, not a third family.
Vocabulary-level differences between them are legitimate; the invariants are
the same, and
[docs/glossary_terms.md](docs/glossary_terms.md) is the cross-walk.

- **Rust family.** The native production core and solver in `src/`, with the
  Verus-proved sibling in `solver-verus/`; tests under `tests/`.
- **Lean formalisation.** `formal/uvr-lean/`.
- **TLA+ models.** `formal/uvr-tla/`.
- **Documentation.** `docs/`; [docs/architecture.md](docs/architecture.md) is the map.
- **Glossary.** [docs/glossary_terms.md](docs/glossary_terms.md) with the fragments and the readme (`docs/glossary_fragments.md`, `docs/glossary_readme.md`); the paper's sentences frozen into searchable records, append-only with sources.
- **Planner protocol.** [docs/planner-protocol.md](docs/planner-protocol.md); the protocol between a host and the solver, behind `uvr_plan`, `uvr_solve`, `uvr_fold` and `uvr_leader`.
- **C API specifications.** [docs/solver-c-abi.md](docs/solver-c-abi.md) for the solver and [docs/runtime-overlap-c-abi.md](docs/runtime-overlap-c-abi.md) for the runtime-overlap kernel.
- **Maelstrom harness.** `maelstrom/`; the `lin-kv` node checked for
  linearisability under partitions, crashes and pauses.
- **UPaxos.** [upaxos-membership](https://github.com/UnboundedViewstampedReplication/upaxos-membership),
  Turner's reconfiguration work that UVR builds on.
- **Boot fence.** [tbio-core](https://github.com/UnboundedViewstampedReplication/tbio-core),
  the I/O subsystem behind the `tbio-lifecycle` feature.
- **Paper.** `paper/` and `paper/build.sh`, which writes the PDFs and
  reading copies to `docs/site/`.

## Draft preprints

The lead preprint, with its reading copy: [Exceeding Virtual Stable Storage](exceeding.html), [Exceeding Virtual Stable Storage (PDF)](exceeding.pdf). The companion paper, not yet ready, is linked for completeness: [paper.html](paper.html), [paper.pdf](paper.pdf).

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

The `lin-kv` node implements a [Fly.io Distributed Systems
Challenge](https://fly.io/dist-sys/) style linearisable key-value store using this
core, allowing it to be tested against Maelstrom's `lin-kv` workload and
Knossos checker under network partitions, process kills, and pauses. When a
Maelstrom run fails, the first thing to try is the node's log switch: set
`MAELSTROM_UVR_LOG` to a file path and the node appends its diagnostics
there — one line per event, the node's name leading. The log itself never
touches the node's spoken-for channels, stdout (the Maelstrom wire) and
stderr (the harness's node log, where crashes, refusals and violations must
appear clearly and never drown in volume), because the channels belong to the
application's protocol, not to logging: the log is bound to a file by nature,
not by preference. An unset switch discards it, and a path that cannot be
opened refuses the start.

## Licence

MIT.
