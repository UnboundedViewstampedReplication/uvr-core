# The solver's C API

The mathematical capabilities are solver, fold and pivot. This document
describes one concrete expression through C APIs: the Planner constructs a
plan, the Reducer folds it, and the runtime-overlap kernel performs the
leader's pivot across an era boundary. The replica's step surface is an
additional surface in `include/uvr.h`.

The surface is a shim, not an architecture. The solver is a pure function; the
Rust family supplies the complete solver C API documented here. Its native
production implementation and its Verus-proved sibling are siblings within
that family. The Zig family is the
other algorithm language family: it has a native Planner, Reducer and
runtime-overlap kernel, but this document does not claim a Zig Planner-protocol
C ABI. The Java/OpenJML solver
is a proof-of-concept expression of the same mathematics, not a third family.
Lean-to-C is an unadvertised side feasibility spike. The C ABI is the shared
embedding surface for the algorithmic capabilities; it does not turn host glue
or a replica application into part of the translated algorithm.

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.

The direct API drivers are Python scripts using `ctypes`; the `lin-kv` node
is a Python host over the replica seam. Python is experimental host and
harness code, not another expression of the mathematics. The library takes no
runtime dependency on Python.

## Abstract and concrete

The abstract Solver makes a solution, the fold consumes it, and the pivot
crosses the era boundary while the leader accounts for the evidence and its
casting vote. Planning and checking a fold can happen offline. The pivot
uses evidence collected during execution; the commit-side fold computes
the configuration and counters for the committed operations.

This implementation is concrete, and it uses three names for
those roles. The split below, and the Planner's internal use of the fold, are
implementation details of this example. They are not a specification of UVR.

| Abstract (the paper) | Concrete (this example) | The C call |
| --- | --- | --- |
| Solver | the Planner, acting in the solver role | `uvr_solve` |
| solution | the path of operations the Planner returns | the response of `uvr_solve` |
| fold | the Reducer, acting in the fold role | `uvr_fold` |
| pivot | the runtime-overlap kernel, acting in the pivot role | `uvr_overlap_*` |

`uvr_plan` is the Planner protocol's intent-bearing entry. `uvr_leader` is the
read-only query over the same configuration arithmetic; it selects nothing.

Together the Planner and the Reducer form the solver subsystem. The Planner
does not decide legality on its own: every candidate it considers is checked
by the fold engine, the same engine the Reducer runs, and a path is returned
only when each of its operations applies in turn. The durability model states
the rule as G30 and names the paper's solver section.

## What the host does, and what the solver never does

| Obligation | Owner |
| --- | --- |
| Mediate the cluster administrator's intent: add a node, remove a node, replace a node, or move the leadership (`docs/planner-protocol.md`) | host |
| Resolve identities into that intent | host |
| Persist anything, ever | host |
| Track an identity table, frontiers or durable state | host |
| Compute a path, or fold one into slots | solver subsystem |
| Place the nomination that keeps the serving leader at each boundary of the path | solver subsystem |
| Report the slots, eras and views a fold produces | solver subsystem |
| Ask for a view, ballot or nomination from the cluster administrator | nobody: the administrator supplies intent; host/CLI mediation computes the internal pair and asks the solver/Planner for `Nominate` |
| Select a view or a primary | nobody: `primary(view)` is a ballot outcome (`docs/uvr-protocols.md`, the NOMINATE chapter) |
| Answer the leader of a view (read-only) | solver subsystem: the query answers, it never selects |

The solver is stateless: two identical requests give identical answers. It
retains no pointer, holds no handle and advances nothing. The caller owns both
buffers and every byte in them; nothing is allocated for the caller to free.

## Components

```mermaid
flowchart TB
    subgraph HOSTCOMP["Host"]
        IT["Cluster administrator intent: ordered membership and source/target host IDs"]
        DS["Durable state and frontiers of the application"]
    end
    subgraph SOLVER["Solver subsystem: pure and stateless"]
        subgraph EXPR["Rust family: native production + Verus-proved sibling"]
            PL["Planner: solver role"]
            RD["Reducer: fold role"]
            LQ["Leader query: uvr_leader"]
        end
    end
    subgraph PIVOT["Runtime pivot"]
        OV["Overlap kernel: pivot role"]
    end
    DRV["Host/CLI mediation, Python lin-kv host and direct ctypes harnesses"]
    IT --> DRV
    DS -- "committed operations" --> RD
    PL -- "check each candidate by the fold engine" --> RD
    PL -- "path: simulation, no side effects" --> IT
    RD -- "slots, eras, views and counters" --> DS
    DRV -- "uvr_plan: ballot, configuration, intent" --> PL
    DRV -- "uvr_solve: current and target configurations" --> PL
    DRV -- "uvr_fold" --> RD
    DRV -- "uvr_leader" --> LQ
    DRV -- "leader: uvr_overlap_*" --> OV
```

The host uses the subsystem in two different moods, and queries the leader
read-only.

- **Planning.** The host hands the Planner the current configuration and one
  intent. The Planner checks each candidate by the fold engine and returns a
  path. This is a simulation of a
  future that may never happen: the side effects are zero, nothing is
  persisted and no frontier moves. The host is free to discard the path.
- **Folding at the upcall.** When a reconfiguration entry commits, the host
  hands the Reducer the committed operations. The fold that comes back is the
  actual one: only when it succeeds does the host apply it and bump its
  durable state.

Both the Planner and the Reducer, together with the read-only leader query,
are exposed to the host through the solver C API.

## The pivot's C API and its place in execution

The leader uses a separate [runtime-overlap C API](runtime-overlap-c-abi.md)
for the pivot. It supplies the boundary and collected evidence, and the
kernel admits or refuses receipts, checks readiness, performs the atomic
casting vote with the deferred self-promise, and certifies resumption.
This runtime work precedes the eventual commit-side upcall and fold.
Each replica's host runs the Reducer at that upcall; only the leader runs
this pivot collector.

```mermaid
flowchart TB
    H["Demonstration host: intent, transport, clock and storage"]
    subgraph S["Rust family solver subsystem"]
        P["Planner: solver / uvr_plan, uvr_solve"]
        R["Reducer: fold / uvr_fold"]
        LQ["Leader query / uvr_leader"]
        P -- "check candidates" --> R
    end
    subgraph K["Concrete pivot implementation"]
        O["Runtime overlap / uvr_overlap_*"]
    end
    C["Replica protocol: replicate and commit"]
    H -- "current configuration and intent" --> P
    H -- "current configuration and view" --> LQ
    LQ -- "selected identity, or no leader" --> H
    P -- "checked plan" --> H
    H -- "leader: boundary and runtime evidence" --> O
    O -- "admission, cast and resumption verdicts" --> H
    H -- "drive the protocol" --> C
    C -- "committed reconfiguration upcall" --> H
    H -- "committed operations" --> R
    R -- "configuration, slots, eras and views" --> H
```

The host applies the reported result to its own state; a returned fold does
not itself advance a protocol frontier. The replica protocol advances its
frontiers through its own transitions.

Python `ctypes` drives the selected core implementation directly: the Rust
family's `uvr_solve`, `uvr_plan`, `uvr_fold` and `uvr_leader` share one
caller-buffered, stateless calling convention, while the Reducer and overlap
kernel also have Zig-family C ABI exports. This document does not claim a Zig
Planner-protocol C ABI. For the lin-kv workload the Python host owns
everything a host owns: the JSON protocol, the lin-kv state, the identity
map, the address book, the clock, the timers and the persistence, and it
drives the replica seam and the Planner over the library its command line
names. The runtime-overlap kernel is reached by the direct Python driver
(`scripts/overlap_driver.py`) and the Python parity harness, which play the
leader's host across one boundary. The browser is a separate arrangement: it
builds the integrated Rust replica core to WebAssembly and JavaScript drives
its replica transition interface. Its WASM exports reuse the Rust C ABI
marshalling, but the browser does not demonstrate the modular solver C ABI,
backend interchangeability or C ABI parity. These lightweight experiments
support the mathematical argument in different ways. The separate
TigerBeetle-derived `tbio-core` boot-fence example demonstrates a heavier
implementation of host obligations; it is not integrated into these
lightweight harnesses.

## Sequence: the leader turns a rejoin into a plan

A reincarnation reaches the leader as a request carrying the superseded and
the current identity. The leader resolves the two identities in its own
durable identity map, states a replace intent for the old and new identities,
and asks the Planner for a path to the replacement configuration. The path
then becomes the next nominated reconfiguration, exactly as any other would
have.

```mermaid
sequenceDiagram
    autonumber
    participant A as Host
    participant L as Leader
    participant P as Planner
    participant R as Reducer
    participant N as Peers
    A->>L: reincarnation request (old identity, new identity)
    L->>L: resolve both identities in the host identity table
    L->>L: state a replace intent for the old and new identities
    L->>P: uvr_plan (serving ballot, current configuration, replace intent)
    P->>R: check each candidate by the fold engine
    R-->>P: applies in turn, or refused
    P-->>L: the path of operations
    L->>L: select the path as the next nominated reconfiguration
    L->>N: nominate the reconfiguration
    N-->>L: the protocol's promises and accepts
```

Computing a path creates no host obligation of the kind a durable effect
creates. The host may plan freely, refuse to plan, or plan and not nominate;
the path commits it to nothing.

## Sequence: the commit-side fold

When a reconfiguration entry commits, every replica hands its host a
membership-change upcall. This is not the application's upcall. The host calls
the Reducer, and the result decides the branch.

```mermaid
sequenceDiagram
    autonumber
    participant C as Replica core
    participant H as Host
    participant R as Reducer
    C->>H: membership-change upcall at commit
    H->>R: uvr_fold (ballot, slot, configuration, committed operations)
    alt the fold succeeded
        R-->>H: the slots, with the era and view each establishes
        H->>H: apply the reconfiguration and bump the durable host state
    else the fold was refused
        R-->>H: refused, no slots
        H->>H: drop the invalid reconfiguration and keep state
    end
```

## The frontier rule, stated precisely

Three parties are involved and only two of them move anything.

- The **replica core** advances the protocol frontiers, as effects of its own
  transition. That is the algorithm's work and is reached through the replica
  seam.
- The **host** bumps its own durable application state after a successful
  fold.
- The **solver** advances nothing. Its result reports the slot, era and view
  each step of the fold establishes, as information; no function in the
  solver retains or mutates a frontier.

This division is standing. The replica core advances the protocol frontiers
as effects of its own transition, the host bumps its durable application
state only on a successful fold, and the solver advances nothing: its slot,
era and view report is information. The direct Python drivers
(`scripts/solver_driver.py`, `scripts/overlap_driver.py`) and the `lin-kv`
host's Planner request (`scripts/lin_kv_host.py`) drive exactly these calls,
and the drivers are the checked instance of this rule; the host's side of the
boundary is described in `docs/runtime-overlap-c-abi.md` § "The `lin-kv`
host".

## Who names the view

Nobody selects a view. The leader of a view is
`voters[view mod |voters|]` over the era's positive-weight members
(`docs/uvr-durability-model.md` §8.7.3; `docs/architecture.md` Q3), so the
leader after a reconfiguration is fixed by the view the cluster holds when the
new arithmetic applies. That view is named once, by the Planner: the path it
returns ends in the nomination that carries the serving leader across the
boundary, and the fold reports the view each step establishes. A membership
change therefore never moves the leader, and a change of leader is a separate
intent the cluster administrator asks for in its own right.

The cluster administrator never asks for a view, a ballot or a nomination.
For a direct nomination request, host/CLI mediation validates the ordered
membership, reads the current view, calls `uvr_leader`, maps identity to host
ID, rejects invalid membership or a non-leader source, computes the least
positive `(from, offset)` pair, and asks the solver/Planner for `Nominate`.
The pair is internal solver input, not the administrator's interface. In the pivot-armed path it names the planned target
and does not hide or fuse the standalone `Nominate` log entry. The replica
core commits the plan's operations at their slots and computes no view; the
Reducer advances nothing. A component that finds itself choosing a view so
that a leader is kept or moved has taken work that belongs to the Planner.
No external TUI or API exposes the pair.

The protocol the host and the solver speak is `docs/planner-protocol.md`: the roles, the
Planner's contract of four intents (add a node, remove a node, replace a node, move the
leadership) and their consequences. The concrete expression of it is this API. The request
of `uvr_plan` carries the serving ballot, the current configuration and one intent; its byte layout follows the
codec's rules and is specified here when the call carries an intent.

## Sequence: move the leadership from NodeId 2 to NodeId 4

The membership does not change. The Planner computes the least positive offset whose view
selects NodeId 4 and returns the single nomination that carries it; the Reducer reports
the view it establishes; the replica core commits it at its slot.

```mermaid
sequenceDiagram
    autonumber
    participant H as Host/CLI mediation
    participant P as Planner (uvr_plan)
    participant R as Reducer (uvr_fold)
    participant C as Replica core
    participant M as Members
    H->>P: serving ballot, current configuration, intent: move the leadership, NodeId 2 to NodeId 4
    P->>R: check the nomination's offset against the fold engine
    R-->>P: the view it establishes
    P-->>H: the plan: Nominate { from: v, offset: u }
    H->>R: uvr_fold (ballot, slot, configuration, the plan's operations)
    R-->>H: the slot, the era and the view v + u
    H->>C: the plan's nomination, for committing at its slot
    C->>M: Prepare the slot under view v
    M-->>C: a commit quorum's acknowledgements
    C-->>H: the committed slot's membership-change upcall
    H->>H: apply the fold: the view is v + u, whose primary is NodeId 4
```

## The calls

```c
int32_t uvr_solve(const uint8_t *req, size_t req_len,
                  uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_plan(const uint8_t *req, size_t req_len,
                 uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_fold(const uint8_t *req, size_t req_len,
                 uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_leader(const uint8_t *req, size_t req_len,
                   uint8_t *out, size_t out_cap, size_t *out_len);
```

All four calls have the same shape. The request is the `req_len` bytes at `req`.
The response is written to the `out_cap` bytes at `out` and its length to
`out_len`. `req` may be null only when `req_len` is 0; `out` may be null only
when `out_cap` is 0; the two buffers must not overlap. A request of zero
length is malformed. Every status other than `UVR_SOLVE_OK` leaves `out_len`
0, except `UVR_SOLVE_TOO_SMALL`, which leaves the size needed when `out_len`
is non-null.

| Status | Meaning |
| --- | --- |
| `UVR_SOLVE_OK` | The response is in `out`; `out_len` is its length. |
| `UVR_SOLVE_NO_PLAN` | `uvr_solve` and `uvr_plan` only: no legal path exists. The search is exhaustive, so this is a proof of unreachability. |
| `UVR_SOLVE_NONE` | `uvr_leader` only: the request is well-formed and the honest answer is that no leader exists, because the configuration carries no voter. Not an error. |
| `UVR_SOLVE_MALFORMED` | The request is not a well-formed encoding, a configuration breaks an invariant the fold keeps, or a pointer is not as the call requires. |
| `UVR_SOLVE_REFUSED` | `uvr_fold` only: an operation is refused where the fold meets it, or a slot or era would overflow. |
| `UVR_SOLVE_TOO_SMALL` | The response needs more than `out_cap` bytes; `out_len` holds the size needed. |
| `UVR_SOLVE_PANICKED` | The call panicked. No state exists to corrupt; the caller may retry. |

The statuses carry the header's own numbering: `UVR_SOLVE_OK` is `0`,
`UVR_SOLVE_NO_PLAN` `1`, `UVR_SOLVE_MALFORMED` `2`, `UVR_SOLVE_REFUSED` `3`,
`UVR_SOLVE_TOO_SMALL` `4`, `UVR_SOLVE_PANICKED` `5` and `UVR_SOLVE_NONE = 6`.
A new status takes the next number; no existing status is ever renumbered.

The refusal does not yet say which operation failed or how many were
consumed. The fold the call wraps answers with slots or nothing, so the call
reports exactly that.

## Byte layout

Every field is encoded by the wire codec (`src/wire-codec.rs`): fixed-width
integers, big-endian, operations with their wire discriminants. No type of
the library is laid out for the caller and no second numbering exists.

A **configuration** is:

| Field | Bytes |
| --- | --- |
| era | 4 |
| member count | 4 |
| members, in succession order | 36 each: host identifier (16), identity (16), weight (4) |

At most sixteen members are read. A configuration is admitted only if the
fold's own invariant check accepts it: distinct identities, weights in
{0, 1, 2}, an empty membership only in era 0, and a positive total in every
later era.

An **operation list** is a count (4 bytes) followed by that many
operations.

The **`uvr_solve` request** is two configurations, the current and the
target. Its response is an operation list: the path from the current to the
target.

The **`uvr_fold` request** is:

| Field | Bytes |
| --- | --- |
| starting era | 4 |
| starting view | 4 |
| starting slot | 8 |
| the configuration the path starts from | as above |
| the operation list | as above |

Its response is a count of steps (4 bytes) followed by that many steps. A
step is its slot (8), the era it establishes (4), the view the cluster holds
at its commit (4), and the operations the slot carries, as an operation list.

## The Planner protocol: `uvr_plan`

`uvr_plan` is the Planner protocol's entry (`docs/planner-protocol.md`,
`docs/architecture.md` Q4): the host states the serving ballot and one intent,
and the response is the plan. `uvr_solve` remains the path search between two
configurations; a host states an intent, never a target configuration.

An **intent** is an intent kind (1 byte) followed by what the kind names:

| Kind | Constant | What follows the kind |
| --- | --- | --- |
| 1 | `UVR_PLAN_ADD` | the member's host identifier (16) and identity (16), then the weight the member ends at (1 byte, `0`, `1` or `2`) |
| 2 | `UVR_PLAN_REMOVE` | the identity to remove (16) |
| 3 | `UVR_PLAN_REPLACE` | the replacement's host identifier (16) and identity (16), then the identity it replaces (16) |
| 4 | `UVR_PLAN_MOVE` | the identity the leadership leaves (16), then the identity it moves to (16) |

An add intent with weight `0` joins the identity at weight zero; an add intent
for an identity the configuration already holds raises its weight to the
intent's. Any other kind byte is `UVR_SOLVE_MALFORMED`.

The **`uvr_plan` request** is:

| Field | Bytes |
| --- | --- |
| the serving era | 4 |
| the serving view | 4 |
| the configuration serving at that ballot | as above |
| the intent | as above |

Its response is an operation list: the plan. A membership intent's plan is the
path to the intent's target with a `Nominate` after every establishing
operation that is not a scaling operation, each nomination's offset the least
positive offset whose view re-elects the serving leader under the
configuration the operation reached. A move-leadership intent's plan is the one
`Nominate` whose offset is the least positive offset whose view selects the
identity the intent names, and it changes no membership. The serving leader is
the primary of the serving view under the request's configuration, over the
positive-weight voters.

## The leader query: `uvr_leader`

The leader of a view is derivable, never selectable. It is a value the
configuration and the view determine by arithmetic alone:

```text
ℓ(v) = voters[v mod |voters|]
```

over the era's positive-weight members in configuration order
(`docs/uvr-durability-model.md` §8.7.3; `docs/uvr-protocols.md`, the NOMINATE
chapter); the code names this rule `Configuration::primary`. The literature
carries the same fact in several wordings and names no function: the VRR paper
does not record the primary but computes it, "from the view-number and the
configuration", "round-robin" through the numbered replicas; the
Paxos-versus-Raft comparison reduces the same rotation to `t mod n = s`; the
recent deterministic families speak of deterministic leader rotation. What
every wording shares is the property this section exposes: nobody selects,
everyone derives.

The cluster administrator supplies an ordered membership list and source/target
host IDs, not a `(from, offset)` pair. For a direct nomination request,
host/CLI mediation validates membership, reads the current view, calls
`uvr_leader`, maps the returned identity to a host ID, rejects invalid
membership or a non-leader source, computes the least positive internal pair,
and asks the solver/Planner for `Nominate`. The query is the read-only leader
check in that mediation; it neither computes the nomination nor selects a
leader.

The call answers the derivation for a host of any language:

```c
int32_t uvr_leader(const uint8_t *req, size_t req_len,
                   uint8_t *out, size_t out_cap, size_t *out_len);
```

It has the same shape and the same buffer law as the other calls: the caller
owns both buffers and every byte in them, nothing is allocated for the caller
to free, `req` may be null only when `req_len` is 0, `out` may be null only
when `out_cap` is 0, the two buffers must not overlap, a request of zero
length is malformed, and `UVR_SOLVE_TOO_SMALL` reports the size needed. The
configuration is admitted by the fold's own invariant check, exactly as for
the other calls; a configuration outside its invariants is
`UVR_SOLVE_MALFORMED`.

The request is a configuration, as above, followed by the view the ballot
names: 4 bytes, big-endian. The configuration carries its era, and the
ballot's era is the configuration's own era, never stated twice.

| Field | Bytes |
| --- | --- |
| the configuration | as above |
| the view of the ballot | 4 |

The response is the 16-byte identity the view selects: the era's voter at
index `view mod |voters|`. A configuration the invariants admit carries a
positive weight total in every era after the first, so it names a voter and
the answer exists. The admitted exception is the empty membership of era
zero: the request is well-formed and the honest answer is that no leader
exists, reported as `UVR_SOLVE_NONE`; not an error, and `out_len` is again 0.

The query is stateless and computes nothing new: two identical requests give
identical answers, because the arithmetic is the request's own property and
nothing else exists for the answer to depend on. It is named for what it
answers, the leader of the view, and for what it does not do: it resolves
nothing, for resolving identities is a host obligation, and it selects
nothing, for this document's "Who names the view" states the law the call
serves: the leader is a ballot outcome derived by the arithmetic, and the
power to choose a different one is the Planner's move-the-leadership intent
alone. The query hands back the derivation read only; a host that wants a
different leader asks the Planner, and the plan's nomination settles the
assignment at its committed slot.

## Tests

The calls are tested in Rust, in `tests/solver_c_abi.rs`, through the
exported functions themselves with raw buffers:

- a path the Planner returns is folded by the Reducer, slot by slot and era
  by era;
- `uvr_plan` adds a node and folds; a move-leadership intent is one
  nomination; a fifth intent kind and a truncated intent are
  `UVR_SOLVE_MALFORMED`;
- a target with no legal path is `UVR_SOLVE_NO_PLAN`, not an error;
- the leader query answers each view of a configuration by the arithmetic,
  skips a learner, gives the same answer to two identical requests, is
  `UVR_SOLVE_TOO_SMALL` with the size needed for a short buffer, refuses a
  malformed request by status, and answers `UVR_SOLVE_NONE` for the empty
  membership of era 0;
- a short buffer is `UVR_SOLVE_TOO_SMALL` with the size needed, and a buffer
  of exactly that size succeeds;
- a truncated request, a request with trailing bytes, a configuration
  outside its invariants and a null pointer are each `UVR_SOLVE_MALFORMED`;
- a null `out_len` is accepted;
- an operation on an absent member is `UVR_SOLVE_REFUSED`.

```sh
cargo test --locked --features c-abi --test solver_c_abi
python3 -m unittest tests.test_planner_ffi
```

## The driver

`scripts/solver_driver.py` loads the built library and drives the path-search
and fold calls: it plans a replacement of one member, folds the path it
planned, sends a malformed request, and asks for a path that cannot exist. It
checks each status and prints what came back.

```sh
make solver-driver
```

## Implementation surface

- Header: the declarations and statuses sit in `include/uvr.h` beside
  `uvr_replica_*`.
- Shim: `src/c-abi-solve.rs`, behind the same `c-abi` feature as the replica
  seam and exported from the same `staticlib` and `cdylib` targets.
- The Rust-internal consumption of the proved expression shares this
  mapping discipline, so no legality logic is written twice.

## The `lin-kv` host

The `lin-kv` node is a Python host: `scripts/lin-kv` is the entry point,
`scripts/lin_kv_host.py` holds the application and the host obligations,
`scripts/lin_kv_store.py` the store, and `scripts/operator_surface.py` (a
retained filename) the cluster administrator's file and the two signals. Python owns everything a host owns: the
lin-kv application and its key-value semantics, the Maelstrom JSON protocol
on stdin and stdout, the identity mapping between Maelstrom node names and
the replica's 128-bit identities, the address book, the routing of released
effects, the clock and its timeouts, persistence, and the node's
observability. The library owns none of it: it provides the sans-I/O replica
(`uvr_replica_provision`, `uvr_replica_step` and the effect queue), the
Planner (`uvr_plan`) and the observations (`uvr_replica_progress`,
`uvr_replica_config_json`, `uvr_replica_journal`).

The library is named on the command line; nothing is discovered implicitly.

```sh
cargo build --features c-abi
scripts/lin-kv --library rust
```

`--library rust` is the default and resolves the built `libuvr`; any other
value is a path to a built library, which is the seam a second backend plugs
into. No backend other than the Rust family supplies the replica seam required
by `lin-kv`.

The bindings the host drives sit in `scripts/uvr_replica_ffi.py`, beside the
replica seam it declares. That module currently declares `uvr_solve`,
`uvr_plan`, `uvr_fold` and the eight overlap calls used by the direct drivers;
it omits `uvr_leader`. The leader query is part of the Rust C ABI, but the
checked Python binding inventory does not include it.

Two duties of a host this node does not perform, each because the seam
cannot express them rather than because they were skipped: retransmission of
unacknowledged proposals, because the wire codec is the library's and the
host holds only opaque message bytes; and the runtime-overlap kernel's gate
and collector at an era boundary, because `uvr_replica_step` carries
`pivot: None` for every reconfigure input, so no boundary is ever derived
and the collector never opens.
