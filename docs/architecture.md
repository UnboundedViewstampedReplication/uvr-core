# Architecture

`uvr-core` is a SANS-I/O library with a C ABI, not a framework. It never tells the host
what to do.

## Mathematical capabilities and concrete components

The abstract capabilities are solver, fold and pivot. This instantiation
expresses them as the Planner, Reducer and runtime-overlap kernel. The
Planner checks candidate plans through the Reducer before returning one.
The leader runs the overlap kernel during the runtime pivot; at the
eventual committed reconfiguration upcall, each replica's host runs the
Reducer to compute the resulting configuration and counters. The C APIs
make these components embeddable; their [component and execution
diagram](solver-c-abi.md#the-pivots-c-api-and-its-place-in-execution)
distinguishes the solver subsystem from the pivot kernel.

The two algorithm language families are Rust and Zig. The Rust family contains
the native production implementation and its Verus-proved sibling; those are
siblings inside one family, not separate families. The demonstration matrix
names the implementations within those families:

| Family | Expression | Location | Expresses |
| --- | --- | --- | --- |
| Rust | native production implementation | `src/` | the integrated replica core, Planner and Reducer, with the runtime-overlap kernel reached through the proved sibling |
| Rust | Verus-proved sibling | `solver-verus/` | the proved Planner, Reducer and runtime-overlap kernel |
| Zig | native implementation | `zig/uvr/` | the native Planner, Reducer and runtime-overlap kernel; the exported C ABI covers the Reducer and overlap surfaces, not the Planner protocol |

The matrix records the implemented expressions; it makes no claim about a Zig
Planner-protocol C ABI. Lean-to-C is an unadvertised side feasibility spike,
not a third algorithm language family.

Host obligations surround these capabilities. The Python host is the
modular embedding arrangement: it selects an algorithm library and drives that
library's replica seam and Planner over FFI, while the direct Python drivers
reach the Reducer and the runtime-overlap kernel over the same ABI. The
browser takes a
different route: it builds the integrated Rust replica core to WebAssembly
and supplies browser transport, clocks and demo storage around its
message-driven replica interface. That page demonstrates browser integration;
it does not demonstrate interchangeable algorithm modules or a production
host architecture. The separate TigerBeetle-derived boot-fence example
demonstrates heavier host machinery.

Section references are to `docs/uvr-durability-model.md`. Rulings are the decision
record at the end of this document.

## Closed for modification

The VSR-2012 invariants and the quorum-intersection obligations. Specifically:

```text
R1: QI_e ⌢ QII_e            (§8.7.4)
R2: QI_e ⌢ QII_(e+1)        (§8.7.4)
F_g ⌢ R_g                   (§8.3, diskless)
V_g ⌢ V_g                   (§8.3, diskless self-intersection)
```

These are mechanically checked, the family-intersection obligations by the free
functions `quorum::validate_era`/`quorum::validate_transition`, the
transition-legality rules by `invariant::legal`. No host, feature flag, or extension may
weaken them. `V_g ⌢ V_g` is called out separately because it does not follow from
`QI ⌢ QII` alone, and its absence is the usual way a flexible-quorum
policy satisfying `QI ⌢ QII` is nevertheless an invalid VRR-2012 policy. The
open/closed ruling itself, with the counterexample that makes the gate necessary, is Q1
in the decision record below.

## Open for extension

Quorum families, journal durability, packetisation, state transfer, clocks, security, node
naming and node-id assignment, transaction and locking discipline.

These are host policy. We ship a default and a trait; we do not ship a choice.

## We do not ship configurations

We write protocols in the Rust and Zig families. A design decision that *precludes* a legal host policy is a
defect, and is to be reported as one.

## The clock is externalised

The core performs no clock reads. The transition is

```text
tick + message + state -> state + list(messages)
```

Every input carries the host tick, and for a restart input that tick is a restart
nonce; the attempt retains a bounded set of them, one per re-drive (§6.1, S4).

Timeout policy is host policy in the same sense, and the core publishes a
recommendation rather than a timer. For the view-change timeout: size the unit at
`2×rtt`, the first window is one unit split evenly into a fixed and a uniform
random half, so the earliest suspicion is a full round trip after the last observed
activity; a 20 ms unit presumes ~10 ms RTT, ~5 ms one-way between two DCs. Each
failed or interrupted election attempt doubles the window (unit, `2·unit`,
`4·unit`, …, capped at 5000 ms), split into a fixed part and a uniform random part
that both grow with the window, the fixed part so a duel survivor gets real work
done inside its window, the random part so duelling hosts' timers spread and one
election completes while the other waits, and the counter resets to the unit on
commit or adopt. The host draws the random part and delivers its ticks; the core
only counts. The schedule's arithmetic is published as pure functions in `backoff`;
the recommendation is documented on `ViewChangeKnobs`.

## Modules

| Module | Responsibility | Spec |
|---|---|---|
| `ids` | node, view, slot, message identity; `Ballot { era, view }` | §1.2, §1.3, A1 |
| `wire` | normative binary codec; optional serde and JSON bridges | §13.1, W3 |
| `journal` | the four logical journal capabilities, and no fifth | §4, S1 |
| `progress` | the `Progress` record and its cross-strategy invariants | §5 |
| `observe` | lockless seqlock observation of published progress | §12, B1 |
| `invariant` | the closed transition-legality checker | §5, §8.7.3, §15 |
| `configuration` | era, membership, weights, reconfiguration operations | §8.7.1–§8.7.8 |
| `quorum` | quorum families by role and the closed `validate_era`/`validate_transition` gate | §8.1–§8.7.5 |
| `replica` | types, lifecycle, and the plan/publish/confirm pipeline | §6, §7, §12 |
| `replica::normal` | `Prepare`/`PrepareOk`/`Commit`; proposal admission | §4, §11.1, §13.3 |
| `replica::view_change` | `StartViewChange`/`DoViewChange`/`StartView`; the win; admin force | §9, §13.1, §14.2 |
| `replica::transfer` | state transfer sequencing; sizing is the host's | §4, §13.1, W5 |
| `replica::reconfiguration` | commits the plan's operations and nominations at their slots; computes no view (Q3) | §8.7.1–§8.7.8, Q3 |
| `effects` | the output half of the transition, as inert data | §6, §7 |
| `backoff` | the recommended randomised-timeout schedule, as pure arithmetic for the host | S4 |
| `solve` | the Planner: an intent to the legal path of operations, the fold placing the path at slots and reporting the era and view each slot establishes; pure, stateless, selects no view | §8.7.2, Q3, Q4, `docs/solver-c-abi.md` |
| `plan` | the plan artefact: one operation batch per era, in commit order, validated once on the way in | §8.7.2, `docs/uvr-protocols.md` (the solver chapter) |
| `solve_adapter` | the production fold mapped onto the Verus-proved reducer and back; the append-only identity table; compiled under `c-abi` | P3 |
| `c_abi` | the replica's C ownership seam: the plan/publish/confirm handshake over flat C buffers, borrowed pointers, no Rust callback | §7, §12, S2 |
| `c_abi_solve` | the solver's C API: `uvr_solve` (path search), `uvr_plan` (Planner protocol), `uvr_fold` (Reducer) and `uvr_leader` (leader query); every value crosses as `wire` bytes, nothing retained between calls | Q3, `docs/solver-c-abi.md` |
| `c_abi_overlap` | the overlap kernel's C API shim: decode, refuse what the kernel's contracts presuppose, call, encode; `uvr_overlap_open` checks the era boundary's target view | Q3, `docs/runtime-overlap-c-abi.md` |

## Module dependency graph

```mermaid
graph TD
    ids --> wire
    ids --> journal
    ids --> progress
    ids --> configuration

    configuration --> quorum
    ids --> quorum

    progress --> invariant
    wire --> invariant

    journal --> replica
    progress --> replica
    wire --> replica
    invariant --> replica
    configuration --> replica
    quorum --> replica

    replica --> effects
    progress --> observe

    solve --> solve_adapter
    solve --> configuration
    solve --> ids

    plan --> configuration
    plan --> ids

    solve_adapter --> configuration
    solve_adapter --> ids

    c_abi_solve --> solve
    c_abi_solve --> configuration
    c_abi_solve --> ids
    c_abi_solve --> wire

    c_abi --> replica
    c_abi --> effects
    c_abi --> journal
    c_abi --> configuration
    c_abi --> ids
    c_abi --> wire

    c_abi_overlap --> c_abi_solve
    c_abi_overlap --> wire

    classDef closed fill:#eee,stroke:#333,stroke-width:2px;
    class invariant closed;
```

`ids` depends on nothing. `Fault` lives in `ids`, not in `invariant`,
precisely so that `invariant::legal` can consume `Progress` without `progress` importing
anything back from `invariant`: that edge would close a cycle, and cycles are
prohibited. `invariant` re-exports `Fault` so existing citations keep compiling.
`quorum` depends on `configuration` and `ids` and holds the closed family-intersection
gate as free functions (Q1); `invariant` holds the closed transition-legality checker.
Both are depended on by `replica`, so no path reaches a proposal without passing the
gates. `effects` is a leaf: nothing in the core consumes an effect, because effects are
returned to the host, never performed. `observe` reads `progress` and is read by nothing
inside the core; it exists for the host and the C ABI. `backoff` has no edges at all:
it depends on nothing inside the core and nothing inside the core depends on it, pure
arithmetic published for the host (the randomised-timeout recommendation, S4).

The solver subsystem is a leaf cluster: nothing inside the core depends on `solve`
or `plan`. `plan` is a pure artefact type over `configuration` and `ids`. `solve` is
the Planner, pure and stateless: it searches the legal path of operations and folds
that path into slots, reporting the era and view each slot establishes (Q3). Where
the shared subset reaches, the fold runs twice, once through `solve_adapter`, the
bridge onto the Verus-proved reducer (`solver_verus`, the `c-abi` feature's optional
path dependency, P3), and the two folds are checked against each other; a
disagreement is a fault, never an outcome. The adapter is compiled under `c-abi`
alone.

The three C ABI shards are consumers, compiled only under `c-abi`, and the graph
keeps its direction: edges point from the shards into the core they serve, never
the reverse. `c_abi` is the replica's ownership seam, the plan/publish/confirm
handshake over flat C buffers with no Rust callback and nothing retained (S2).
`c_abi_solve` exposes the path search, Planner protocol, Reducer and leader
query as `uvr_solve`, `uvr_plan`, `uvr_fold` and `uvr_leader`, every value
crossing as `wire` bytes. `c_abi_overlap` is the overlap kernel's shim;
it holds no decision of its own, and `uvr_overlap_open` refuses a boundary whose
target view does not select its leader under the voters rule.

The `lin-kv` host is not a module of this crate: it is Python
(`scripts/lin_kv_host.py`), outside the graph, and it reaches the core
through the shards above, driving the replica seam and the Planner and
leaving the Reducer and the kernel to the direct Python drivers. The graph
draws edges only to modules it tracks: `c_abi` also imports `message`, and
that absence from the edges is an exclusion of the drawing, not of the
dependency.

The graph above is acyclic, and stays so by ruling. A proposed edge that would create a
cycle is a signal that a responsibility is in the wrong module.

Perimeter shapes are enforced at module perimeters: IO, network, storage, and
boundaries between logic layers. Data crossing a perimeter is validated there,
once. Maturities are never mixed in one unit of work: scaffolding for a spike
and the core of a platform carry different obligations and do not belong in the
same change.

## The contiguous-prefix rule

A replica's accepted history is a contiguous prefix `1..accepted`. Every handler that
accepts an entry is bound by it: a `Prepare` whose slot is not `accepted + 1` is
refused whole, nothing is appended, `Diagnostic::GapDetected` is published on the
observation, and a `GetState` for the missing range rides the same transition. The
same refusal governs a `NewState` chunk and a `StartView` suffix that begins past the
replica's frontier.

**Why the rule exists.** A `PrepareOk` for slot `k` is cumulative (VRR-2012 §4): the
primary counts it as an acknowledgement of every outstanding slot at or below `k`.
That count is honest only if the sender holds `1..k` contiguously. Suppose a replica
lost the `Prepare` for slot `n` and accepted `n + 1` anyway: its `PrepareOk(n + 1)`
would vouch for an entry it does not hold. If a quorum of replicas had all lost
`Prepare(n)`, the primary would commit `n` while no replica but itself held it, and
the committed operation would be lost if the primary crashed. The rule removes that
execution: a replica with a hole sends no acknowledgement until the fetch has filled
it. In the Lean model the rule is invisible, because the model's history is global
and acceptance is per slot; the prefix is an invariant of a replica's local state,
not of the protocol's facts.

**What the rule is not.** It does not block catch-up or reconfiguration: the replica
fetches the missing range and then accepts normally, and a reconfiguration operation
is an ordinary entry it fetches like any other. A replica that has not accepted a
configuration's establishing operation is simply absent from that configuration's
quorums, which is the quorum rule, not this one.

A `Commit` carries a frontier, not a slot: it is clamped to the local accepted frontier
and never claims what the journal does not record (§5 invariant 2), so a hole can
never enter through the commit path.

Host obligation at the sans-I/O boundary: a host detects `slot > local frontier` at
its boundary and treats the epoch as stalled until state transfer repairs the log;
an era change is the lawful repair. The core publishes the named diagnostic and runs
the fetch; the repair decision is the host's.

## Host obligations for correct running

The core performs no clock reads and opens no sockets; a host carries the
obligations below. Each is stated as the end state, a host that meets them runs
the protocol correctly.

### Vocabulary: rejoining is not crash recovery

The `Rejoining` status is our own language for the start a boot gate classifies as
clean, the classic VRR-2012 notion of recovery, but only over a clean shutdown and a
full reload of all durable state. A start that cannot prove those is not a recovery
at all: there is no crash-recovery protocol, because there is no crash to recover
from. A node that lost volatile state is by construction a different node
(`docs/uvr-protocols.md`, the reincarnation chapter §1) and re-enters
through reincarnation, not
recovery. Nothing in the clean stop/start/sync path or the reincarnation path may
deviate from that: clean stop/start/sync runs the ordinary restart (all four
superblocks read `stopped` and both boot guards match), reincarnation runs the
crash-stop-self-evict sequence.

### Reincarnation: the leader's obligations on hearing the announcement

A reincarnated node announces its host identifier, the old identity where it
knows it, and the fresh identity, to **all** nodes; **only the leader
responds**, and it does so immediately, before it starts the cluster's forced
reconfiguration, because the announcement is safe to answer at once: the
announcer is not a member of the cluster, its messages are discarded by the
membership-discard check, and its votes are never counted.

- **Immediate ack.** The leader acknowledges the announcement at once and arms
  the forced sequence without waiting for the first era to commit.
- **Memo streaming.** From that moment the leader sends all phase-one and phase-two
  messages to the reincarnated node even though it is not in the cluster, so it
  stays up to date from the first era of the sequence onward.
- **Sync from the announcement.** The announcement carries the slot the
  reincarnated node had committed in its past life and what it had prepared; the
  leader's ack carries the new era and pushes what the node missed, so it
  synchronises to the frontier immediately and then stays current by the memo
  stream.

### The reincarnated node's obligations

In this mode the node does not vote. It has to hear that a cluster
reconfiguration has committed that puts it in the cluster with a non-zero voting
weight before it will vote. Until then every rule of the membership-discard check
applies to it in both directions: messages FROM it are discarded, messages TO it
are fine, and its weight of `0` keeps it out of every quorum. This is what makes
answering the announcement before the reconfiguration safe.

### The leader's admin ingress

A leader exposes its reconfiguration plan ingress on a dedicated admin
endpoint, separate from regular client traffic. On every message selection
the host polls the admin ingress BEFORE the regular queue, so a plan never
waits behind client traffic; the leader-side acceptance and execution rule
the obligation serves is pinned in `docs/uvr-protocols.md` (the solver chapter).

### The host process and its surfaces

A `lin-kv` node is one process with five surfaces. Two are spoken
for and belong to the protocol alone: standard output carries the Maelstrom
wire, and the node log carries one line per event in the file
`MAELSTROM_UVR_LOG` names, an ordinary diagnostic or a refused address book
among them. Standard error is not the node log: it carries only crash-class
lines, a refusal to start, a failed write-through, a crash, a violation or
an invariant breach, never a log. Nothing a cluster administrator asks for
is ever written to standard output or standard error. The other three are
the cluster administrator's: files, the address book and the signals.

```mermaid
flowchart LR
    subgraph outside[The cluster administrator]
        BOOK[The address book file]
        SIGNALS[Signals]
        DUMP[The state dump files]
    end
    subgraph maelstrom[Maelstrom]
        WIRE[The wire]
        LOG[The node log]
    end
    NODE[The lin-kv host process]
    WIRE <-->|stdin and stdout| NODE
    NODE -->|the file MAELSTROM_UVR_LOG, one line per event| LOG
    BOOK -->|read on reload| NODE
    SIGNALS -->|SIGHUP: reload, SIGUSR1: dump| NODE
    NODE -->|one file per node, written whole| DUMP
```

### The admin signal surface

POSIX signals are the node's admin surface. A cluster administrator, or a test
harness standing as one, controls and observes a node by signal and file, and
never by a protocol message: the protocol has no admin message, and the wire
and the node log carry nothing a cluster administrator asks for. The surface is two
signals:

| Signal | Action | Named by |
| --- | --- | --- |
| `SIGHUP` | Reload the address book from the cluster administrator's file. | `MAELSTROM_UVR_ADDRESS_BOOK` |
| `SIGUSR1` | Write the state dump to a file. | `MAELSTROM_UVR_DUMP_DIR` |

The meanings follow the convention of long-running daemons: `SIGHUP` is the
signal by which a daemon re-reads its configuration without stopping, as
`sshd`, `nginx`, `rsyslog` and PostgreSQL's postmaster do, and `SIGUSR1` is
the signal a daemon gives its own first application meaning, commonly a
diagnostic or housekeeping action such as reopening log files. POSIX fixes
the default action of both as termination and leaves their caught meaning to
the application; a node that has not yet installed the surface dies on
either, as any unhandled process does. `SIGUSR2` is not part of the surface:
daemons that use it at all commonly reserve it for a binary or role change,
and no such action exists here.

The handler is the least that is safe in asynchronous context. It writes no
file, formats nothing, allocates nothing and writes to neither channel; it
records that the signal arrived, and the node's own event loop performs the
action between the inputs it drives, on the thread that owns the node. A
signal that arrives during an action is not lost: the action is performed
again once the first has finished. Both signals are installed once at start,
before the node reads its first input, and a signal arriving before the
node's `init` is acted on with the node's pre-init state.

### The address book

The host maintains an address book: the set of host addresses supplied by the
cluster administrator, keyed and sorted on the host, by which a newly booted or
reincarnating server finds the cluster and the leader, broadcasting to it while
outside the cluster protocol. The cluster administrator keeps it current when
hosts change; it is not membership,
which the replicated log decides, and a listed host that is not yet online
drops a few packets, which is harmless and expected.

The book is the union of three sets, and the cluster administrator's file supplies only the
last: the roster the node started with, the hosts the node has learned since,
and the hosts the cluster administrator names. A name the cluster administrator lists that the node has
learned already appears once.

The cluster administrator's file is named by `MAELSTROM_UVR_ADDRESS_BOOK` and is a JSON
object with one member, `hosts`, whose value is an array of strings, each one
host address as the node's transport names it, the same names the node's
roster uses:

```json
{ "hosts": ["n0", "n1", "n2", "n3", "n4"] }
```

A reload replaces the cluster administrator's set whole. The node reads the file, refuses
any file that is not exactly this shape, a member other than `hosts`, a value
other than an array of strings, or text that is not JSON, and keeps the set it
held: a refused reload writes one line to the node log naming the reason and
the file, and loads nothing, never part of the file. An absent file is the
empty set. The hosts the node learned and the roster it started with are not
the cluster administrator's to remove.

Two events reload the book. `SIGHUP` reloads it at once, whatever the node is
doing. A leader about to resend a proposal it holds re-reads the file first,
so a host the cluster administrator has added is reached by the resend without a signal.

**Growing the cluster ahead of time.** To take a cluster of three to five, the
cluster administrator writes the five-host file, signals `SIGHUP` to each of the three
running nodes, and only then starts the fourth and fifth. From that moment
every running node broadcasts to all five hosts: a start, a rejoining node or
a reincarnating one reaches the leader whether the leader sits among the
three or among the five. The two hosts not yet started drop the packets sent
to them, which is expected. The file names hosts; it never makes a host a
member, which the replicated log alone does.

### The state dump

`SIGUSR1` makes the node write what it knows to one JSON file and report the
file's path in one line of the node log. The dump is a read: it changes no
state, sends no message and is written between inputs, so every value in one
file is the node's state at one point of its own history. A dump is written
to a temporary name in the dump directory and renamed over the final name, so
a reader finds either the previous dump or the new one whole, never part of
either.

The dump directory is named by `MAELSTROM_UVR_DUMP_DIR`; when the variable is
absent the directory is the node's working directory. The file's name is
`uvr-dump-<name>.json`, where `<name>` is the name Maelstrom gave the node at
`init`, percent-encoded: the letters `A` to `Z`, `a` to `z`, the digits, and
`-`, `.`, `_` and `~` are kept, every other byte of the UTF-8 name becomes `%`
followed by the byte's two upper-case hexadecimal digits. A slash, a space or
a colon in a name therefore cannot leave the directory or meet another name,
and nodes sharing a directory each own one file.

The file is one JSON object. Every field is present in every dump; a value
the node does not hold yet is `null`, and an array it does not hold yet is
empty.

| Field | Value | Source |
| --- | --- | --- |
| `node` | The name Maelstrom gave the node, not encoded. | the host |
| `format` | The integer `1`, the shape of everything below. | the host |
| `tick` | The host's clock, the number of driven inputs so far. | the host |
| `identity` | The node's current core identity as a 32-digit lower-case hexadecimal string, or `null` before the node holds one. | the host's identity map |
| `status` | The state word by name: `normal`, `view_change`, `rejoining`, `joining` or `replaying`; `null` before `init`. | the published progress record |
| `current` | The greatest ballot the node has entered, as `{"era": e, "view": v}`. | the progress record's `current` |
| `retained` | The ballot at which the node's current history was selected, same shape. | the progress record's `retained` |
| `leader_of_retained` | The leader the retained ballot derives, as a 32-digit hexadecimal identity, by the rule `uvr_leader` answers (`docs/solver-c-abi.md`); `null` when no configuration authorises the ballot. | the configuration at `retained`, `uvr_leader` |
| `leader_of_current` | The same derivation for the current ballot. | the configuration at `current`, `uvr_leader` |
| `is_leader` | `true` when `leader_of_current` is the node's own identity. | derived |
| `accepted` | The greatest slot the journal records; `-1` when no slot is. | the progress record's `accepted` |
| `committed` | The greatest slot a normal-operation quorum has fixed. | the progress record's `committed` |
| `applied` | The greatest committed slot applied to the key-value state. | the progress record's `applied` |
| `checkpoint` | The greatest slot through which application state can be restored. | the progress record's `checkpoint` |
| `revision` | The publication revision, one more per transition. | the published snapshot |
| `faulted` | `true` when the node holds a sticky fault. | the published snapshot |
| `configuration` | The current configuration: `{"era": e, "members": [{"node": hex, "weight": w}, …]}` in configuration order. | the overlap table |
| `era_transition` | `null` when the node holds no boundary of a non-stop era transition; otherwise `{"target": [e, v], "cast": b, "acceptors": [hex, …]}`, the ballot the transition is collecting for, whether the cast has run or the attempt has ended, and the members whose acceptance the boundary holds. | the era-boundary collector |
| `unacknowledged_proposals` | The slots of proposals the node released as leader and that have not committed. | the host |
| `plan_queue` | The reconfiguration operations still to propose, each by the wire name of its operation and the nomination it carries, `{"operation": o, "nomination": [e, v] or null}`. | the host |
| `durable` | The superblock-equivalent state: `{"mode": m, "markers": [four marker words], "roster": [names], "incarnation": i}` with `mode` `volatile` or `persisted`, and `null` for the rest in volatile mode. | the host's store |
| `address_book` | The in-memory book by its three sets: `{"roster": […], "learned": […], "operator": […], "all": […]}`, each sorted, `all` being their union. | the host |
| `kv_pairs` | The number of keys in the key-value state. | the application |

The `operator` key in the `address_book` JSON shape is a retained schema
identifier for the set supplied by the cluster administrator.

The slot and ballot numbers are integers. A slot that is none is written
`0`, the sentinel the wire header uses for a message that speaks about no slot.
The target ballot of an era transition is its `[era, view]` pair.
Hexadecimal identities and names of states and messages are the same names
the wire codec and the progress record use, so a dump is read beside a trace
of the same node without a table.

Three things a reader of the protocol may look for are not in the file,
because the node holds no one record of them. The promise is not a value the
node keeps: it is the acceptance state of each slot under its ballot
(`docs/uvr-durability-model.md`, the promise fence), and the ballot the node
has entered and not left, `current`, is the fence the dump gives. The last
phase-one message the node accepted and the last phase-two message it
released are traffic, which belongs to the node's diagnostics stream rather
than to its state; the node keeps no last of either.

### The VRR default

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.

A view change is mandatory VRR: the new primary selects the log from the reporting quorum and re-proposes its uncommitted entries exactly as Viewstamped Replication Revisited states. Client request deduplication is optional VRR: the application chooses VRR's numbered requests and cached replies, or defines operations that can safely be repeated. The VRR client protocol is compatible but not included in this repository — its numbered requests and cached replies suit an embedded operating-system or file-system client, not the typical modern web service, whose operations are defined to be safely repeated.

### Liveness: the resend, the heartbeat, and the retransmit

The core performs no clock reads and opens no sockets: every message it approves
is released as an effect, once, and every timeout the cluster's liveness rests
on is the host's. Whatever the timeout durations and whatever mechanism arms
them, they are the host's. A repeated send is a relay of what the core has
already released, never a message the host composes (the authorisation rule for
replayed messages of `uvr-durability-model.md` §13.2; retransmission is host
transport policy there). The papers make the repeated send the implementation's
matter: the protocol descriptions of Viewstamped Replication Revisited (2012)
ignore "re-sending of messages that appear to have been lost" as a minor detail
(§4.2; the same convention at §4.1's opening, "re-sending protocol messages that
haven't received responses").

**The leader's resend policy.** A leader that times out without the quorum
response a message of its own emission awaits resends what it has not received a
response on. The leader's record of each outstanding proposal holds the
respondents so far (`proposals`, `src/replica/mod.rs:1176-1179`, the record
shape at `src/replica/mod.rs:706-719`) and is resolved only by the applied
acknowledgement (`src/replica/mod.rs:1996-1998`); the matters it has not
received responses on are the records still standing. Phase-one and phase-two
traffic both get the policy: the repeated send covers the proposal whose
`PrepareOk` quorum has not closed and the commit announcements that carry the
frontier, and a resend is safe because each receiver is idempotent on repeats
(a repeated `Prepare` re-acknowledges without re-applying,
`tests/normal_operation.rs:384-385` and the duplicate-`PrepareOk` drop at
`src/replica/normal.rs:465-467`; the commit handler takes the frontier each
time, `src/replica/normal.rs:672-676`). The source convention is Viewstamped
Replication Revisited (2012) §4.1, in which the primary re-sends a proposal that
is lagging rather than proposing past it.

**The heartbeat, one option among many.** A leader with no outstanding matters
(no proposal record standing) and matching frontiers (its accepted and
committed frontiers have met) may, on its timeout, send its last commit as a
heartbeat, which serves both as the frontier announcement and as the proof of
life the backups' suspicion reads. The option is suggestion-grade in the
sources: the idle emission of the latest commit is one idle shape Viewstamped
Replication Revisited (2012) §4.1 describes ("if the primary does not receive a
new client request in a timely way, it instead informs the backups of the
latest commit by sending them a ⟨COMMIT v, k⟩ message", with the paper's own
note that there commit-number equals op-number, the frontiers matching), and
the timeout measures of Paxos Made Simple (2001) are implementation
suggestions, liveness instruments whose failure never touches safety. Any
other leader timeout mechanism is allowable in its place; no mechanism is
required, and the duration is the host's.

**The view-change retransmit.** A node that times out on its view-change
request set, the `StartViewChange` fence votes it has emitted and the
`DoViewChange` evidence it owes the designated primary
(`src/replica/view_change.rs:44-60` and `src/replica/view_change.rs:231-265`),
retransmits the datagrams of that set: the attempt is volatile
(`src/replica/mod.rs:1188-1191`) and nothing else will re-ask, so a lost
request otherwise strands the attempt. The receiving side absorbs repeats: a
fence vote is a set member, counted once (`src/replica/mod.rs:752-753`), and a
repeated evidence delivery is absorbed on the sender's key, the first delivery
standing, the vote counted once (`src/replica/view_change.rs:413-418`). The
retransmit is the same host transport replay the papers leave to the
implementation (Viewstamped Replication Revisited (2012) §4.2's ignored minor
detail, quoted above).

## Decision record

Each decision states context, decision, consequence. These are rulings, not proposals.
A later item may not contradict one; it may only supersede one by amending this section
and saying so.

Identifiers are per-domain: `W` identity & wire, `S` durability & stability, `Q` quorum
policy, `B` application boundary, `G` runtime guards & enforcement, `P` process & hygiene.
Numbering is within the domain.
Section references are to `docs/uvr-durability-model.md`.

### Identity & wire

#### W1, Explicit `Ballot { era: u32, view: u32 }`, 20-byte big-endian header

**AMENDED by W7** (below): the header's shape is now
`(tag: u32, ballot: u64, slot: u64)`, the ballot one packed word; W1's
twenty bytes and its overlap-mode routing fact stand unchanged. This
section is retained as the decision of record for the era-visible
authorisation W7 keeps in substance.

**Context.** Overlap mode (§8.7.7) has the primary address era `e` and era `e+1` in the
same instant, so the era authorising a message is a transport-visible routing fact about
that message, not an attribute of the sender's state.

**Decision.** A view is `Ballot { era: u32, view: u32 }`. The wire header is 20 bytes
big-endian: `(tag: u32, era: u32, view: u32, slot: u64)`. No bit packing appears anywhere
in the wire format. *(The header shape and the no-packing sentence are
superseded by W7; the type statement is superseded by the hard ballot
ruling, one packed word, same section order.)*

**Rationale.**

1. Overlap-mode routing must be explicit: era is a first-class header field, and a host
   dispatches on it without inspecting protocol state.
2. Two independent `u32` fields cannot alias, so each counter's exhaustion is detected
   independently.

**Consequence.** Primary selection is `config(era).order[view mod len(order)]`,
view-number gaps are legal, and a replica may propose a view only if its accepted
history contains that era's establishing reconfiguration.

#### W2, No `uuid`; identifiers are host-supplied

**Context.** The alpha depended on `uuid` with the `v4` and `serde` features to mint
identifiers, which requires a randomness source inside a library that is supposed
to have no ambient inputs.

**Decision.** Identifiers are host-supplied: `OperationId` is the example. The host
supplies it. The core never mints one.
`uuid` is removed and must appear nowhere in the manifest.

**Consequence.** A host that wants UUIDv4 identifiers can produce them; a host with an
existing correlation-id discipline uses that instead; a deterministic simulation harness
uses counters. For **node identities** hosts mint a boot uuid
identity (`docs/uvr-io-obligations.md` §5); the core stays sans-I/O and
never mints one. Combined with W3 this makes the non-optional dependency
set empty, which is what `tests/manifest_contract.rs` gates.

#### W3, Own binary codec in `wire`, optional serde derives, JSON debug bridge

**Context.** The alpha put JSON in the datagram path. §13.1's bounded view-change suffix
requires the encoded size of a candidate history suffix to be computable exactly before it
is sent.

**Decision.** A binary big-endian codec in `wire` is normative. `serde` derives sit behind
the `serde` feature.

**Rationale.** Binary on the wire makes the §13.1 suffix budget deterministic, a
serializer whose output length depends on number formatting cannot answer "does this
suffix fit". Serde derives behind a feature let a host impose its own encoding without
forking.

**Consequence.** Two encoders to keep in step, and a round-trip property test is
mandatory rather than optional.

**Amendment.** The dev-dependency allowlist that bounds the round-trip test's format is
decision P3.

#### W4, Fixed-width big-endian, no varints

**Context.** A variable-length integer encoding is smaller on the wire.

**Decision.** Every integer is fixed-width big-endian. No varints, no zigzag, no bit
packing.

**Rationale.** W3's entire justification for a binary codec is that `packed_len()`
answers "does this suffix fit" *exactly*, before any bytes are produced. A varint's
length depends on its value, so a suffix budget becomes a search rather than a sum.
Big-endian because it is the network order the wire already implies and because it makes
a hex dump readable in the same order as the struct definition.

**Consequence.** Larger datagrams than a varint encoding. Accepted, the host owns
packetisation (W5) and can compress a whole datagram if it cares, which is a better place
for that trade than inside a protocol invariant.

#### W5, No `MAX_DATAGRAM` in the core

**Context.** The alpha embedded datagram sizing, so the core made packetisation decisions
using a constant chosen at compile time by someone who did not know the transport.

**Decision.** No maximum datagram size, chunk size, or fragment count constant exists in
the core. Encoders report the size they require; decoders report incomplete input. The
host owns all packetisation and all state-transfer sizing.

**Consequence.** Every encode site returns a required-size signal that callers must
handle, and every decode site distinguishes "malformed" from "incomplete". More surface
area in the codec API, in exchange for a core that cannot be wrong about an MTU it was
never told.

#### W6, Fuse is a wire shape, not a protocol semantic

**Context.** A multi-era reconfiguration schedule was proposed slot by slot, so a
three-node reincarnation paid one round trip per era transition. The temptation was a
new message family with its own state machine.

**Decision.** Fuse is message packing. One datagram carries the schedule's per-slot
`Prepare` messages: the head ballot in the header, `first_slot`, `count ×
SystemOperation`. Every packed slot carries its own ballot, computed by the
solver as it folds the schedule slot by slot; the header carries only the first of
them. Accepting a phase-two at a slot promises that slot's ballot even when the
phase-one was lost, so the acceptor ends promised at the tail ballot, the slab's last.
Per-op safety is the ordinary accept path. Replies are
`FuseOk` and `CommitBatch` batches of slots, never ranges. The envelope is atomic in
transport (single checksummed datagram, cache-line scale), so the first op in the batch
decides the whole batch and no proof over interruptions mid-reconfiguration is owed.
The builder caps the schedule (`FUSE_MAX_OPS`, a build-site policy) and falls back to
ordinary per-op `Prepare`s; the codec itself keeps no size constant, per W5. Full
statement: `docs/uvr-fuse.md`.

**Consequence.** Three new tags and a build-site guard instead of a parallel protocol.
The reconfiguration machine is untouched; the wire contract gains three golden
vectors.

#### W7, The ballot crosses the wire whole

**Context.** The hard ballot ruling made `Ballot` one opaque packed word in the core:
compared whole by the ingress guard, ratcheted to whole, never taken apart by a
handler. The wire header still carried its era and its view as two separate fields,
a mix-and-match hole: two wire fields someone could recombine, one
correctness-critical value delivered in pieces.

**Decision.** The ballot is ONE indivisible value end to end. The wire header is 20
bytes big-endian: `(tag: u32, ballot: u64, slot: u64)`, the ballot field the packed
word, era in its high 32 bits, view in its low 32. Era and view are not header fields;
they exist behind the conversion in one place. The word accessor is crate-scoped to the
wire codec and the C ABI, the two boundaries that carry the word as a word. This
amends W1's header shape and its no-bit-packing sentence; the twenty bytes, the
field order and the byte order stand, because a big-endian packed word IS the
era-then-view pair W1 always wrote: the golden vectors pin the same bytes.

**Rationale.**

1. A wire format that carries a value in pieces invites piecewise reassembly, and the
   ballot is exactly the value whose piecewise treatment is a protocol error.
2. The change is semantic, not byte-breaking: alpha, no compatibility owed, and the
   vectors prove the bytes unmoved.

**The doctrine this fixes: ballot-first everywhere.** Never pass an era and a view
around when the ballot would do; pass the ballot. The parts pop out only at the
point of use, through the conversion, and those call sites ARE the conversions: the
era is needed to look up the configuration that ballot authorises (asking the ballot
"which configuration era is this?"), and the view is needed to locate and rotate the
leader (asking the ballot "who leads this?"). Everywhere else, including the whole
external surface (the transport, the host, the application world), the value is one
ballot, welded: internally the parts are generated and popped back out at exactly
those two questions, externally it is one ballot, always. The header is
`(tag, ballot, slot)` because the ballot is the value the protocol passes; era and
view are answers to questions asked OF a ballot, not values that travel.

**Consequence.** `Era` and `View` keep wire codecs only where a body genuinely carries
one part alone (a log entry's era stamp, a `Nominate`'s from-view); the header and every
body ballot field carry the word. A host writing a decoder reads one `u64` and hands it
to the conversion, never recombining it at the reading site. Signatures that
genuinely consume a part (the leader rotation's `primary(view)`, the era lookup)
are the conversion call sites and stay; no other signature gains a part where the
ballot would do.

### Durability & stability

#### S1, Journal reclamation is host policy and is absent from the trait

**Context.** §4 lists exactly four required journal capabilities: identify the accepted
frontier, read history, record acceptance, record a view selection. It lists no physical
retention operation, and states explicitly that none of truncation, rotation, segment
management, size threshold, age threshold or minimum retention is a VRR-2012 state
transition.

**Decision.** The portable `Journal` trait contains no reclamation operation. A host
implements whatever retention policy it likes without exposing it to the core, provided it
either satisfies a protocol read or reports the requested history unavailable, at which
point restart or state transfer obtains an adequate state elsewhere.

The in-memory reference fulfilment of the trait is the `SegmentedBlackboard`: a shared
blackboard of accepted history that a crash wipes. A host that wants durability journals
the blackboard to disk behind the same `Journal` trait, in its own store. Wiping the
board is reclamation: it reclaims lazily and opportunistically on append, gated on a
published checkpoint, dropping whole sealed panels whose final slot the checkpoint covers.
Few knobs: initial panel capacity, growth factor, shrink hint. A unit
or stress run that never reclaims at all is a legitimate configuration, not a leak.

**Consequence.** No host can be locked out by a retention obligation it cannot meet, and
no test can be flaky because reclamation ran at an inconvenient moment. The cost is that
disk growth is not the core's problem and the core will not warn about it.

#### S2, Stability is `plan` / `publish` / confirm; no host callbacks across the ABI

**Context.** §7 and §12 require the host to serialise the publication interval. A
callback-based durability hook is the conventional design.

**Decision.** A three-phase handshake: the core produces a `plan`, the host performs the
durability action, the host `publish`es and confirms the outcome. No host callback is
invoked from inside the core, and none crosses the C ABI.

**Rationale.** A callback invoked inside `publish` would re-enter the §12 serialised
transition interval. The reentrancy is not analysable, and across a C ABI it is not even
type-checkable.

**Consequence.** `begin`/`end` and `lock`/`unlock` are documented host-side **wrapping**
patterns, not core traits, the host wraps its call to the core, the core does not call
into the host's transaction. §11.1 (application inside the host transaction) and §11.2
(application outside it) are both expressible, which is the point.

#### S3, Three-way `StabilityResult`

**Context.** A persistence attempt has three outcomes, not two: it succeeded, it
definitely did not succeed, or the host cannot tell.

**Decision.**

```text
StabilityResult = Stable { receipt }
                | Failed { reason }
                | Indeterminate { reason }
```

Only `Indeterminate` sticky-faults the node (§5, invariant 5). `Failed` leaves the
previously published state visible and observable.

**Rationale.** Collapsing "it definitely did not happen" into "it might have happened"
discards exactly the information that distinguishes a retry from a restart. A determinate
failure is a normal, survivable event; treating it as a fault converts a full disk into an
outage.

**Consequence.** Hosts must be able to report indeterminacy honestly. A host that reports
`Failed` for a timeout it cannot actually disprove has violated the contract, and the
resulting divergence is the host's, so this is stated in the trait's documentation and not
merely assumed.

#### S4, Externalised clock; the restart nonce is the host tick

**Context.** §6.1 makes `TimedInput.at` an opaque host-supplied `u64` and derives the
restart nonce from it. The alpha took a caller-supplied nonce separately from time,
allowing the two to disagree.

**Decision.** Every input carries the host tick. The core performs no clock reads. For a
restart input the tick **is** a restart nonce, and the attempt retains a bounded set of
them, one per re-drive. `Input::Tick` exists as an ordinary
event.

**Rationale.** One value cannot disagree with itself. The §6.1 invariant, no recovery
attempt may reuse a nonce while a message from an earlier attempt can still be delivered,
becomes a property of the host's declared clock strategy, which §6.1 already tabulates for
continuous-nanosecond, continuous-millisecond, and resettable clocks. `Input::Tick` as an
event rather than a timer callback lets a harness replay sloppy, late, early and reordered
timeouts deterministically; a timeout the core cannot be *told* about is a timeout no test
can reproduce.

**Consequence.** The core needs no monotonic-clock abstraction and no time crate. A host
with a resettable clock must construct a fresh `u64` by another method (§6.1); the core
cannot detect that failure and does not pretend to.

### Quorum policy

#### Q1, The quorum rule and the closed intersection gate

**Context.** §8.2 argues that quorum policy is a family of legal sets, not a count.
§8.4 admits weighted families, §8.5 admits the even-node split `V_g = k+1, C_g = k`, and
§8.7 admits reconfiguration by voting weight. Every one of them must still satisfy the
intersection obligations, and the obligations are not obvious enough to leave to
reviewers.

**Decision.** `WeightedMajority` is the quorum rule. The obligations
`R1: QI_e ⌢ QII_e` and `R2: QI_e ⌢ QII_(e+1)` (§8.7.4), together with the diskless
obligations `F_g ⌢ R_g` and `V_g ⌢ V_g` (§8.3), are closed for modification and are
mechanically checked in `crate::invariant`. No host, feature flag, or extension may weaken
them. Validation is over families, not counts: the threshold inequality `T_a + T_b > W`
(§8.4) is sufficient but not necessary for an arbitrary indivisible weight assignment.

`WeightedMajority` is the rule, because §8.7.5 proves its closure across consecutive
eras.

The mechanical check lives in `crate::quorum` as the free
functions `validate_era`/`validate_transition`, not as `invariant` code and not as trait
methods: free functions are what makes the gate un-overridable.
`invariant` retains the transition-legality checker `legal`. The discharge mechanism is
exhaustive subset enumeration over the membership, bounded by
`configuration::MAX_MEMBERS = 16`, a validation-cost bound, not a protocol limit.

§8.7.5 proves the family's closure across consecutive eras under the §8.7.2 operation
alphabet, and the era batches of Q2 move at most one unit of mass, which is the bound
that proof needs. The distance-two example of `formal/uvr-lean/UVR/ViewJump.lean` shows
the bound is sharp: eras two weight changes apart can hold disjoint majorities, so the
gate restates the overlap mechanically on every pair it is presented, and a refusal
carries the inclusion-minimal witness.

**Consequence.** `invariant` refuses configurations and reconfiguration operations, not
just messages.

#### Q2, The voting-weight domain {0,1,2}; join at 0, leave at 0; era batches move ≤ 1 unit of mass

**Context.** Voting weights are common factors: `18/27` is `2/3`, so no node ever needs a
weight above `2`, and a uniform double or halve is a zero op on quorum families. Standbys
are [TigerBeetle's term](https://github.com/tigerbeetle/tigerbeetle/blob/main/src/constants.zig)
for its non-voting cluster members (weight 0; older drafts called
them learners), never vote and are not counted against any quorum: standby nodes have a
zero voting weight so cannot form part of any quorum nor actively participate in the VSR
algorithm. A nine-node deployment
of three voting nodes across three data centres is a three-node cluster with six warm
standbys. Reconfiguration must be checkable *before* it is proposed, with no way to
compress a two-step identity swap into one era.

**Decision.** The voting-weight domain is `{0, 1, 2}` (`configuration::MAX_WEIGHT = 2`).
A node joins at weight 0 and leaves only at weight 0; there is no operation that joins
elsewhere and no legal fold that removes a voter. Zero-weight standbys receive prepare
and commit traffic so they stay swappable in, and every replica discards
vote/view-change messages from a non-voting identity (the `Reincarnation` announcement is
the one exempted message). One reconfiguration commits a **batch**: either one solitary
scaling operation (`DOUBLE`/`HALVE`, refused with company), or a unit batch whose
per-node mass moved `Σ|W_before(a) − W_after(a)|` over the union node set is at most `1`.
The rule is stated over per-node mass moved, not over the net total change: the
zero-net, mass-2 identity swap is refused, and a leader crash cannot compress it.
The leader evaluates any batch as a what-if on an immutable clone before proposing it,
and the reducer partitions an operation stream into maximal legal era batches
(`src/reconfiguration-fold.rs`). The itemised rules are
`docs/uvr-protocols.md` (the reconfiguration-rules chapter).

**Rationale.**

1. The named mathematics is enough: two strict majorities intersect by the pigeonhole
   principle; majorities intersect when per-node mass moved is ≤ 1 (Turner's
   Lemma 2, formalised as ladder rung 9 `WeightedGeneral.scaled_overlap`); uniform
   scaling preserves every quorum family by common-factor normalisation.
2. A net-total rule alone would admit the mass-2 swap `(1,1,1) → (1,1,c:0,d:1)`, whose
   era-`e` majority `{b,c}` and era-`e+1` majority `{a,d}` are disjoint, exactly the
   Q1 counterexample shape, caught here before consensus rather than after.
3. More eras are free (§8.7.2's non-stop transition makes each one cheap); proving that
   two commands acted as one without a violation is work no one needs to do twice.

**Consequence.** The fold refuses any operation or batch that would leave the domain
{0,1,2}, join or remove a voter, combine scaling ops with anything, or move more than one
unit of per-node mass. Cluster state is an immutable snapshot plus a WAL of legal
operations; there is no Crash-Recover by design, a dirty node reincarnates under a new
identity and the leader drives the forced sequence
(`docs/uvr-protocols.md`, the reincarnation chapter §6).

#### Q3, The Planner carries the leader assignment; the core selects no view

**Context.** §8.7.2 admits non-stop reconfiguration, and the paper keeps the serving
leader across it. The leader of a view is `voters[view mod |voters|]` under the view's era
configuration, where the voters are the positive-weight members in configuration order
(`Configuration::primary`; `paper/paper.tex`, `ℓ(v) = voters[v mod |voters|]`). A
reconfiguration moves that arithmetic mid-plan, so one component has to own the leader's
assignment across it. The solver C API (`docs/solver-c-abi.md`) makes a reconfiguration a
request to the Planner and takes the fold's slot, era and view as the answer.

**Decision.** At the cluster-administrator boundary, the cluster administrator supplies
an ordered membership list and, for a leadership move, the source and target
host IDs. For a direct nomination request, host/CLI mediation validates the
membership, reads the current view, calls `uvr_leader`, maps the returned
identity to a host ID, rejects invalid membership or a non-leader source,
computes the least positive `(from, offset)` pair, and asks the solver/Planner
for the corresponding `Nominate`. The pair is internal solver input, not the
cluster administrator's interface. For the four-intent Planner protocol,
mediation states one intent and the current configuration; the target
configuration remains the Planner's construction from that intent
(`docs/planner-protocol.md`). The Planner owns the path and
the nominations a four-intent request carries. The path's nomination keeps
the serving leader: a membership change never moves the leader. A change of
leader is an intent in its own right, planned by the Planner on the
administrator's request, never a side effect of a membership change.
The replica core reads the nomination the plan carries, commits it at its slot, and computes
no view of its own: no function of the core selects a view, a primary or a transition
ballot. The arithmetic is written once, in `src/solve.rs` and the fold it shares with
`crate::solve_adapter`, and the Rust core reaches it through that code, the same code the C
API exposes.

**Consequence.** Every view the cluster holds after a reconfiguration is the view the fold
reports for the step that establishes it. A zero-weight member never enters the modulus and
is never the primary. The runtime-overlap kernel (`solver-verus/src/overlap.rs`) checks the
Planner's answer at the era boundary: its pivot law requires the target view to select the
leader under the voters rule, and `uvr_overlap_open` refuses a boundary whose target view
does not. The refusal names a disagreement between the plan and the boundary, never a
licence for the host or the core to compute a view itself. A host that needs the leader
elsewhere asks for that change and waits for the plan that makes it.

#### Q4, The Planner's contract is four intents; every other plan keeps the leader

**Context.** Q3 makes the Planner the owner of the leader's assignment. A host that asks
for a plan therefore needs a way to say what it wants, and the answer has to be the same
for every membership change: the paper's non-stop reconfiguration keeps the serving
leader. A host that could ask for an arbitrary configuration would be choosing a path of
its own by another name.

**Decision.** The Planner's request is the serving ballot, the current
configuration and exactly one intent (`docs/planner-protocol.md`): add a node,
remove a node, replace a node, or move the leadership from one identity to
another. There is no fifth intent. The three membership
intents always keep the serving leader across every boundary of their path. Only a
move-leadership intent moves the leader, and it changes no membership. The host decides
which intent it states: a replace intent comes from the leader's lookup of an announcing
node's host identifier in its identity table, an add intent from the same lookup finding
nothing, and a remove or move-leadership intent from the cluster administrator. The replica core
commits the plan and selects nothing (Q3).

**Consequence.** A member is never stopped while it is the leader: to take a leader out
of service the cluster administrator first moves the leadership to another voter, waits for the
plan's nomination to commit, and only then stops the member. A membership change and a
change of leader never occur in one plan. The internal `(from, offset)` pair names the
planned target in the pivot-armed path and does not hide or fuse the standalone `Nominate`
log entry. No external TUI or API exposes the pair.

### Application boundary

#### B1, Seqlock over a POD snapshot for lockless observation

**Context.** §12 requires the host to serialise the transition interval. Diagnostics,
metrics and the C ABI must read `Progress` from outside that interval. The obvious
alternative is an `Arc` swap with reader counting.

**Decision.** A seqlock over a plain-old-data snapshot. Even sequence means stable, odd
means write in progress, a reader that observes a torn read retries. Not `Arc` swap.

**Rationale.** There is **no reclamation race to prove**. Nothing is freed, so there is no
epoch scheme, no hazard pointer, and no deferred drop whose soundness argument would have
to be re-established by every later item that touches the snapshot layout. The failure
mode we are buying out of is the one that does not reproduce under test.

**Consequence.** A reader may spin under a write storm. Acceptable: writes are bounded by
the transition rate and the snapshot is a handful of words. `unsafe` is confined to
`observe` and `ffi`; the crate carries `#![deny(unsafe_code)]` rather than `forbid`
precisely so those two modules can each hold one scoped, documented exception.
Observation is read-only without exception (§15): no mutation through diagnostic,
transport, timer or transfer side channels.

#### B2, The core orders opaque operations; clients are a host concern

**Context.** The VRR-2012 paper ships a per-client table (latest request number plus
cached result per client, at most one outstanding request per client) as duplicate
suppression and result replay for a request/response service shape. A generic
embeddable core cannot assume that shape: hosts include fire-and-forget producers,
streamed pipelines, and proxies with their own retry semantics. Modelling clients
inside consensus couples the protocol to one transport shape and forces table
propagation through every view-change and restart message as protocol evidence.

**Decision.** An operation is `{ id: OperationId, payload: bytes }` where
`OperationId` is an opaque 128-bit correlation token `{ msb: u64, lsb: u64 }`. The
core never compares identifiers for duplicate detection, never assigns retry
semantics, and never suppresses a repeated identifier, the host protocol decides
whether a repetition is a retry, a duplication, or another valid invocation. Every
replica emits the same ordered `(slot, OperationId, payload)` application upcall;
the host answers with `Applied { slot }`, which carries no result. Application
results never enter consensus state. A host may keep an ephemeral
`OperationId → pending request` association and returns a result only while that
association exists, discarding it otherwise; a crash clears associations, so an I/O
failure leaves the write outcome unknowable to the caller, who must reconnect and
query according to the host protocol. Transport, leader forwarding, connection
tracking, and response formatting remain host extensions. The role a node
holds when it terminates alien application traffic is the **gateway**; the
gateway, the session it holds, and the opt-in contract an application
protocol writes with its host (an invariants floor, with every capability
beyond it binding only the host whose use case calls for it) are specified
in `docs/uvr-application-protocol.md`. The reference
client-facing deployment (a two-site cluster behind a layer-4 load balancer,
the command circuit from accept to reply, and where the paper's
one-outstanding-request rule lands in the host) is stated in
`docs/clients.md`.

**Recorded API consequences** (normative for the implementation items that follow):

- `OperationId` replaces `ClientId`, `RequestNumber`, and client-semantics uses of the
  16-byte message-correlation identifier, which is thereby fully superseded and
  removed from the public surface.
- `Input::Client` becomes `Input::Propose { operation }`; every application-origin
  log entry stores the complete identifier and the opaque payload.
- `Effect::Apply` carries `{ slot, operation_id, payload }`; `Input::Applied` is
  `{ slot }` only.
- Protocol `Request`/`Reply` messages as client transport, `Effect::Reply`, all
  client tables, cached results, merge rules, result re-drive state, and
  client-table fields in view-change and restart messages are removed. Correlation
  identifiers survive view change and restart because they are part of the log
  entries themselves; no table is protocol evidence.

**Consequence.** Multiple operations from one host may be in flight concurrently.
Submitting one identifier twice is not silently deduplicated. Only a host retaining
a pending association returns an application result; every other replica discards
it. The client-table design explored during the rewrite is superseded and must not
be integrated. A demonstration application (a clustered diskless byte stack) is
deferred until after the full verification gate; its transport choices remain host
decisions and set no core precedent.

### Runtime guards

#### G1, Two runtime tiers: asserted invariants and maybes

**Context.** The core already holds compile-time unrepresentability (`const _:
() = assert!(...)` sanity and constructors that refuse illegal states), the
closed `invariant::legal` checker that faults impossible LOCAL transitions, and
the §4 totality that drops hostile peer input by name on the Diagnostic record.
No documented rule says which runtime condition deserves which treatment, so
every new module re-decides it.

**Decision.** The runtime rule is two-tier:

- **Invariants**, conditions whose impossibility the surrounding code
  establishes. Asserted with `assert!`, always, release included. A violation
  is a bug in the core itself, never a hostile input.
- **Maybes**, conditions that are not provably impossible and are typically
  adversary- or environment-adjacent. They panic in test and debug builds, so a
  suite or smoke run surfaces them; in release they continue and surface
  through the named Diagnostic surface.

**Consequence.** A condition is assigned to one tier by this rule, not
re-decided per module. The §4 guards' named drops are the established shape for
peer-input maybes: total, named, never faulting the node. An `assert!` is never
a stand-in for a hostile-input check, and a hostile-input check is never a
stand-in for an `assert!`.

#### G2, Identity nonreuse is a law, not an assertion

**Context.** An identity is 128 bits minted by the host with no arithmetic
the core performs on it, so there is no arithmetic to wrap and no counter to
exhaust. A recycled identity would make a superseded one indistinguishable
from a current one, the amnesiac voter of §14.2 by another name.

**Decision.** Nonreuse is discharged by the mint, not by an assertion: a dirty
boot draws fresh bits and persists no counter, so there is no bump site and no
ordering to assert. The law is stated at `docs/uvr-io-obligations.md`, the
boot-gate chapter §5, and mechanised as `IdentityLaw.random_draw_unique`
(`formal/uvr-lean/`) over the explicit premise that distinct draws differ. The
host identifier is separate metadata and no longer participates.

**Consequence.** A future change that derived an identity from a counter or
from the box name would have to delete the law rather than trip an `assert!`;
the type carries no field for either, and the two boot guards reject the
records of another environment or another machine.

#### G3, Maybes surface through the Diagnostic they already flow through

**Context.** The core reads no clock, opens no socket, and holds no log (S4,
S1): it cannot log, warn, or report except by returning data to the host. The
Diagnostic record is a seqlock-protected last-value snapshot (B1).

**Decision.** No host-report surface this release. A maybe in the core
continues in release and surfaces through the Diagnostic it already flows
through. A host-report hook, a host-set report function or a trait value
passed at construction, is an amendment to this record, not a quiet addition.

**Consequence.** The Diagnostic record holds only the latest transition's
outcome: two rapid drops overwrite each other, and a host that never polls it
sees nothing. The host's stall-detection obligation is stated with the
contiguous-prefix rule above.

### Process & hygiene

#### P1, `.tmp/` is never committed

**Context.** `.tmp/` is the working-tree scratch directory: untracked artifacts
such as captured outputs and the overlap crash matrix's `failure.log` live there.

**Decision.** `.tmp/` is scratch and is never committed. The `.gitignore` entry
is written `.tmp/` with the trailing slash so it unambiguously names a directory.
Normative documents live in `docs/` and are tracked.

**Consequence.** Scratch artifacts such as `failure.log` stay on disk untracked;
the overlap crash matrix mines it for regression signatures from the working
tree, not from history.

#### P2, MIT

**Context.** `Cargo.toml` declared `Apache-2.0`. `LICENSE` is MIT and `README.md` says
MIT. Two of three sources agreed.

**Decision.** MIT. `Cargo.toml` is corrected.

**Consequence.** `tests/manifest_contract.rs` asserts `license = "MIT"` and asserts that
no residual `Apache` string remains, so the disagreement cannot silently return.

#### P3, Dependency stance: empty non-optional set, allowlisted dev-dependencies

**Context.** The W3 `--features serde` round trip needs some format to serialise
*through*. An earlier attempt hand-rolled a `Serializer`/`Deserializer` pair inside
`tests/wire_contract.rs` to avoid a `serde_json` dev-dependency. That was the wrong
trade, and is reverted: 370 lines of hand-rolled serde plumbing exercises *serde*, not
our codec, and carries a maintenance cost forever for no return.

**Decision.** `proptest` is already a dev-dependency, so the project's position is
already settled: a dev-dependency is build-time tooling for `cargo test`, not a
consumer's supply chain, and `tests/manifest_contract.rs` correctly gates only
`[dependencies]`, a library consumer's non-optional dependency set stays empty either
way. The concession is bounded by an explicit allowlist rather than left open:
`[dev-dependencies]` names exactly `{proptest, serde_json}`, asserted by
`tests/manifest_contract.rs`, so a third entry requires an amendment here rather than a
quiet commit.

**Amendment (runtime-overlap kernel).** The runtime-overlap kernel is verified in
`solver-verus/`, a sibling crate in this repository with an empty default dependency
set: its only dependency, `vstd`, is optional proof tooling. The C API that drives the
kernel (`docs/runtime-overlap-c-abi.md`) lives in this crate's `c-abi` feature, so the
crate reaches the kernel as an optional path dependency, `solver-verus`, behind that
feature and behind no other. The alternative, a second copy of the kernel's source in
this crate, would be a second expression maintained by hand and verified by neither
lane. The path is a first-party crate pinned by the repository's own commit, not a
moving registry version, and a `default-features = false` consumer never builds it.

**Consequence.** `serde`, `serde_json` and `solver-verus` remain `optional = true`
under `[dependencies]`, `[dependencies]` names exactly that allowlist, asserted by
`tests/manifest_contract.rs`, and `cargo tree -e normal --no-default-features` still
prints the crate alone. `c-abi` remains the only feature that
declares the dependency, and
the `default` feature set is unchanged.

**Publication consequence.** The path dependency names a first-party crate with
`publish = false`. Cargo therefore refuses to package or publish `uvr-core` while that
declaration is present, even though the dependency is optional. This is the accepted
trade for one verified kernel behind the C ABI.
A registry release requires a separate packaging decision; the dependency must not
be removed or replaced silently to obtain a publishable package.

**Context.** The casting-vote construction's choice of the prospective phase-one
quorum was audited as an old-era/new-era ambiguity: the three-node
crash-stop-reincarnation chapter draws the quorum under the old era, while the
glossary's record wording speaks of a new-era phase-one quorum at promotion. The
ruling rejects the dichotomy outright: there is no old/new ambiguity, because the
only era that exists is the committed one, and the committed era is the definition
of the cluster's membership.

**Decision.** VR's phases are named as the protocol runs them: the start view change
is phase one and runs only on leader crash; normal operation's accept work is phase
two; the commit is phase three. Steady state is phase two alone — nomination moves
leadership without any failover, and reconfiguration advances the era without a view
change. A cold-start cluster is commissioned at the zero ballot, era zero and view
zero, with the membership given by the cluster administrator and the leader already named by
the configuration order: the genesis phase one is preordained rather than executed,
so no initial start view change ever runs. Every phase-two decision's quorum family
must overlap with that genesis phase one and with any future phase one that a leader
crash would one day require. The paper's statement of the casting-vote construction
is corrected to say the prospective phase-one quorum is drawn under the committed
era, and the glossary record's "new-era phase-one quorum" wording is corrected as
the conflation of a promotion witness with the era the preparation draws from.

**Consequence.** A deployment can run its phase-two steady state indefinitely through
scheduled patching, rolling restarts and clean leadership transfers; only an actual
leader crash ever invokes the start view change. The demonstration's commissioning
and the paper's quorum statements carry this reading, and no expression may describe
the prospective quorum as drawn from an uncommitted era.

**Context.** The publication ships three editions: the main paper, an extended
edition (`paper_extended.tex`, composed by `compose_extended.py` into
`uvr-extended.pdf` and `uvr-extended.html`), and the exceeding edition, plus the
UPaxos appendix. The main paper defers to the extended edition five times in
prose ("the extended version gives/published/states…"), so a reader of the
published artefacts meets claims whose backing is not in the artefacts they are
reading.

**Decision.** The extended edition ceases to exist. The main paper is the whole
paper: every prose sentence that defers to the extended version is rewritten to
stand on its own, and where the deferred content is load-bearing (a stated proof
or construction the argument relies on), the sentence's substance is carried into
the main paper at the point it was cited. The build stops producing
`uvr-extended.pdf` and `uvr-extended.html`; the composition lane
(`compose_extended.py`, `paper_extended.tex` and anything existing solely to feed
that composition) is deleted; the site regeneration and its published set reflect
the removal, and nothing in the product tree references an extended edition. The
exceeding edition and the UPaxos appendix are outside this decision.

**Consequence.** One edition carries one argument: every claim a reader finds is
backed in the artefact they are reading. The paper build and the site publish
shrink by two artefacts and their generation lane, and the deferred-content
references disappear from all expressions.
