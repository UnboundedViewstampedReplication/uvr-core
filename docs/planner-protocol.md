# The Planner protocol

The abstract capabilities are solver, fold and pivot, expressed here by the
Planner, Reducer and runtime-overlap kernel. This document describes the
solver/fold interaction. The leader's runtime pivot has its own
[overlap C API](runtime-overlap-c-abi.md); the [component
diagram](solver-c-abi.md#the-pivots-c-api-and-its-place-in-execution) places
that interaction before the eventual committed reconfiguration upcall and
fold.

The protocol between a host and the solver. The paper's Solver is abstract: it makes a
solution and its fold consumes that solution at runtime. This document states the protocol
in the generic sense, then the concrete Planner this repository embeds, whose
implementation is the Planner and the Reducer behind `uvr_plan` and `uvr_fold`
(`docs/solver-c-abi.md`); `uvr_solve` is the lower-level path search and
`uvr_leader` is the read-only leader query. The replica core's own protocols are `docs/uvr-protocols.md`;
this document is the solver's protocol and nothing in it is a replica-core protocol.

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.

The governing decision is `docs/architecture.md` Q3: the Planner carries the leader
assignment and the core selects no view.

## Roles and responsibilities

| Party | Does | Never does |
| --- | --- | --- |
| Host | Mediates the cluster administrator's ordered membership and source/target host IDs; validates membership; reads the current view; calls `uvr_leader`; maps identities to host IDs; rejects invalid membership or a non-leader source; computes the internal `(from, offset)` pair; asks the solver/Planner for `Nominate`; owns persistence, the identity table, the frontiers, the clock and the transport; submits the plan's operations to the replica core for committing | Exposes `(from, offset)` as the cluster administrator's interface; selects a leader independently |
| Planner (the solver role) | Computes the path for a four-intent request; validates and places at each boundary of the path the nomination that carries the leader the intent names | Persists; advances a frontier; moves the cluster |
| Reducer (the fold role) | Folds a path into slots and reports the slot, era and view each step establishes | Advances anything; retaining state between calls |
| Replica core | Commits the plan's operations and nominations at their slots; runs the protocol | Selects a view, a primary or a transition ballot |
| Runtime-overlap kernel | Admits, refuses, casts, aborts and certifies at an era boundary; refuses a boundary whose target view does not select its leader over the voters | Names a view |

The solver is pure and stateless. Two identical requests give identical answers; nothing
is retained between calls; a plan commits the host to nothing until the host submits it.

### Administrator intent and the internal nomination pair

The cluster administrator supplies an ordered membership list and the source
and target host IDs for a leadership move. Host/CLI mediation validates the
membership, reads the current view, calls `uvr_leader`, maps the returned
identity to a host ID, and rejects invalid membership or a source that is not
the current leader. For a direct nomination request, it then computes the least
positive `(from, offset)` pair whose target view selects the requested target
and asks the solver/Planner for the corresponding `Nominate`.

`(from, offset)` is internal solver input, not the cluster administrator's
interface. In the pivot-armed path the pair names the planned target; it
neither hides nor fuses a `Nominate` log entry, which remains a standalone
entry in its own slot. No external TUI or API exposes the pair.

The four-intent Planner protocol is the higher-level host interface for add,
remove, replace and move-leadership requests. Its move-leadership request
returns the same standalone `Nominate`; the internal pair is not a fifth
administrator intent.

## The Planner's contract

The host hands the Planner the serving ballot, the current configuration and
exactly one intent. The intent is one of four kinds, and the Planner does
nothing else:

| Intent | The host states | The plan reaches |
| --- | --- | --- |
| Add a node | the identity to add | the identity joined at weight zero; a later intent of the same kind naming a weight makes it a voter |
| Remove a node | the identity to remove | the identity's weight drained to zero, then the identity left; a remove of an absent identity plans empty and answers ok |
| Replace a node | the identity to replace and its replacement | the replacement seated in the replaced identity's place and weight, the replaced identity left |
| Move the leadership | the source and target identities resolved from the administrator's host IDs | the serving view advanced, by one nomination, to the view that selects the identity named |

There is no fifth intent. A host that wants a configuration no intent above describes has
taken work that belongs to the Planner; a Planner request carries one intent and the
current configuration, and nothing else.

Every plan keeps the serving leader across every boundary of the path unless the intent is
a move of the leadership. That is the default solution and the only solution for the three
membership intents: a membership change never moves the leader. The leader of a view is
`voters[view mod |voters|]` over the era's positive-weight members in configuration order
(`docs/uvr-durability-model.md` §8.7.3), so the nomination's offset is the least positive
offset whose view selects the leader the intent names under the new arithmetic.

### The intents and where they come from

- **Add.** A node announces itself with a host identifier the leader's identity table does
  not hold. The leader states an add intent for the announced identity. The node has no
  history in the cluster and replaces nobody.
- **Replace.** A node announces itself with a host identifier the leader's identity table
  holds. The table names the identity that host held before, the leader states a replace
  intent for that identity and the announced one, and the plan seats the announced identity
  in the old identity's place. This is reincarnation seen from the leader: the lookup in
  the identity table is what turns a join into a replacement, and the announcer itself asks
  only to join.
- **Remove.** A cluster administrator scales the cluster down and states a remove intent for the
  identity to take out.
- **Move the leadership.** A cluster administrator states it, naming the identity the leadership leaves
  and the identity it moves to.

### Consequences of the constant leader

- **Taking a leader out of service.** A member is never stopped while it is the leader. The
  cluster administrator first states a move-leadership intent naming another voter, waits for the plan's
  nomination to commit, and only then stops the member; the stopped member is restarted or
  replaced as any other member is. Stopping the leader first is an ordinary leader crash,
  which the protocol tolerates and the cluster administrator does not choose.
- **A membership change is never a leader change.** Two things never happen at once in one
  plan, so a cluster administrator reading a plan sees either a membership change with the leader held
  or a move of the leadership on unchanged membership.
- **A leader that must move is moved by the Planner.** On the four-intent path
  the host names the two identities; it does not work out the view that selects
  the second. The plan names it, in the nomination it carries, and the fold
  reports it. The direct nomination path exposes only the internal pair to the
  solver/Planner, never to the cluster administrator.
- **Availability is the host's judgement.** The Planner returns a plan that is legal under
  every quorum reading of the membership; whether the members a plan needs are alive is a
  fact the host supplies when it states the intent, and no plan makes a dead member vote.

## Sequence: move the leadership from NodeId 2 to NodeId 4

The generic protocol. The membership does not change; one nomination carries the view
from the view that selects NodeId 2 to the least view past it that selects NodeId 4.

```mermaid
sequenceDiagram
    autonumber
    participant H as Host
    participant P as Planner
    participant R as Reducer
    participant C as Replica core
    participant M as Members
    H->>H: note the serving view v selects NodeId 2
    H->>P: current configuration, intent: move the leadership from NodeId 2 to NodeId 4
    P->>P: least positive offset u with primary(v + u) = NodeId 4 under the voters
    P-->>H: the plan: Nominate { from: v, offset: u }, no membership change
    H->>R: fold the plan from the current ballot and slot
    R-->>H: the slot, the era and the view v + u it establishes
    H->>C: submit the plan's nomination at its slot
    C->>M: Prepare the slot under view v
    M-->>C: the acknowledgements of a commit quorum
    C->>H: membership-change upcall: the slot committed
    H->>H: apply the fold; the view is v + u, whose primary is NodeId 4
    Note over M: at the commit every member's current view is v + u<br/>and its primary is NodeId 4; NodeId 2 proposes nothing further
```

NodeId 2 stops proposing at the commit of the nomination and NodeId 4 proposes from the
view the nomination established. No `StartViewChange`, no fence and no evidence exchange
takes part: the bump is a commit, not a view change (`docs/uvr-protocols.md`, the
NOMINATE chapter).

## The concrete Planner

The Rust family's concrete Planner-protocol entry is `uvr_plan`; the fold is
the Reducer, reached as `uvr_fold`. `uvr_solve` remains the lower-level path
search between two configurations. The request of `uvr_plan` carries the
serving ballot, the current configuration and one intent; its response carries
the plan's operations, the nominations included. The request of `uvr_fold`
carries the starting ballot and slot, the configuration and the operations;
its response carries each step's slot, era and view. The byte layouts, the
statuses and the tests are `docs/solver-c-abi.md`. The Zig family has a native
Planner, but this document does not claim a Zig Planner-protocol C ABI.

```mermaid
sequenceDiagram
    autonumber
    participant H as Host
    participant P as Planner (uvr_plan)
    participant R as Reducer (uvr_fold)
    participant C as Replica core
    H->>P: serving ballot, current configuration, intent: move the leadership, NodeId 2 to NodeId 4
    P->>R: check the nomination's offset against the fold engine
    R-->>P: the view it establishes
    P-->>H: Nominate { from: v, offset: u }
    H->>R: uvr_fold (ballot, slot, configuration, the plan's operations)
    R-->>H: the slot, the era and the view v + u
    H->>C: the plan's nomination, for committing at its slot
    C-->>H: committed at the slot; the upcall
```

The three membership intents take the same shape with a longer path: the host states the
intent, the Planner returns the path and the nominations that hold the serving leader
across each of its boundaries, the Reducer folds it, and the replica core commits it one
establishing slot at a time while the stream continues.

### The boot-time lookup, concretely

A node boots and announces its host identifier and its identity to every node. Only the
leader acts. It looks the host identifier up in its identity table:

- the table holds it: the leader states a replace intent for the identity the table names
  and the announced identity;
- the table does not hold it: the leader states an add intent for the announced identity.

The announcer's own request is a join in both cases; which intent the leader states is
decided by the lookup, never by the announcer.
