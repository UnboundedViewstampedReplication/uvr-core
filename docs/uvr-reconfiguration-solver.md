# UVR reconfiguration solver

UVR is constructed over era-and-view where other treatments of Viewstamped
Replication use epoch-and-view. The reconfiguration solver is the component
that turns a reconfiguration intent into the plan of reconfiguration
operations that keeps the crash-safe quorum invariants at every step. Its two
algorithm language families are Rust and Zig. The Rust family contains the
native production Planner and its Verus-proved sibling. The Java/OpenJML
solver is a proof-of-concept expression of the same mathematics, not a third
family.

## Scope

The solver certifies one thing: code constructed as the algorithm cannot emit
a plan outside the algorithm. It does not certify a demo, a deployment, or the
implementation of the rest of the system. The algorithm is stated in the paper
and proved in Lean and TLA+; the Rust family's novel solver parts are checked
with Verus, and the Java/OpenJML proof-of-concept carries JML contracts that
OpenJML discharges against the same invariants.

Trusted, outside the proof:

- The JDK and the JVM, bounded by their published specifications. OpenJML's
  library contracts axiomatise them; hand-written model fields shrink this
  further but never to nothing.
- The OpenJML, ESC and SMT stack: a discharged proof is relative to its
  checker, as every such proof is.
- Spec adequacy, that the contracts state the algorithm's invariants. That is
  discharged where the Lean theorem lives, not by OpenJML.
- The host, which must provide the affordances the protocol requires, durable
  boot markers and identity custody, and must not violate them. Stating the
  host contract is the solver's business; honouring it is the implementer's.

## The operation alphabet

A membership is an ordered set of members, each a node with its voting weight.
A plan is an ordered sequence of steps, each applied atomically at one slot
of the plan by the fuse construct: an establishing step establishes one era,
a nomination step none. The steps are built from these operations:

- `Void`: the genesis step.
- `Init`: install the founding membership.
- `Join` / `Leave`: add or remove a member.
- `Increment` / `Decrement`: adjust one member's voting weight.
- `Double` / `Halve`: scale every weight, to keep the quorum arithmetic safe
  while membership changes.
- `Nominate`: the leader-assignment operation. It advances the running view
  by its offset and establishes no era. It is no rider of an establishing
  step and never rides inside a batch: the Planner places each nomination
  at its own slot, beside the establishing steps, and the offset it carries
  is the least positive offset whose view selects the leader the plan is
  for.
- `Batch`: an ordered group of operations applied as one atomic step.

Every application advances the counters that record where the cluster is: the
slots the plan consumes, the eras it advances, the views it moves.

## Interfaces

**Apply.** A fold over the operation list: read the head operation, try to
apply it, and on no violation pass the tail along. At the first operation that
would violate a constraint the fold stops making changes and passes the
remaining tail through untouched. The result is the updated membership, the
slots, eras and views consumed, the count of operations consumed, and the
remaining operation list: empty means the whole plan applied, and non-empty
means its head is the first bad operation, with the tail it stopped in front
of. A bad plan therefore comes back showing exactly where it stopped and the
constraint that stopped it, and the membership is the last good state, never a
partial guess. The fold is per-slot: each slot of the slab carries the ballot
that the operations before it have licensed, and a replay through the same fold
reaches the same tail ballot. The refusal rules live in the fold alone: one
rule, one home.

**Construct.** The cluster administrator supplies an ordered membership list
and the source and target host IDs for a leadership move. For a direct
nomination request, host/CLI mediation validates membership, reads the current
view, calls `uvr_leader`, maps the returned identity to a host ID, rejects
invalid membership or a non-leader source, computes the least positive
`(from, offset)` pair, and asks the solver/Planner for `Nominate`. The pair is internal solver input, not the
administrator's interface. In the pivot-armed path it names the planned target
and does not hide or fuse the standalone `Nominate` log entry. No external
TUI or API exposes the pair.

For the four-intent Planner protocol, the host states an intent rather than a
target configuration or a precomputed `(from, offset)` pair, and the Planner
turns the intent into the target itself. Four intents cover the intent
contract, and there is no fifth (`docs/planner-protocol.md`): add a node,
remove a node, replace a node, and move the leadership. A membership intent's plan is the
sequence of establishing operations whose application reaches the intent's
target while every intermediate step stays legal, the Planner places the
nomination that re-elects the serving leader after every establishing
operation that is not a scaling operation, and the serving leader therefore
holds through every boundary of the path: a membership change never moves the
leader. A move-the-leadership intent's plan is the single nomination whose
offset selects the identity the intent names, on unchanged membership.
Whether an add is a fresh seat or a replacement of a known identity is decided
before the intent is stated, by the host's identity-table lookup, not by the
solver. Replacing the entire membership is one-in-one-out, repeated, so the
quorum arithmetic never has to span both populations at full size.

Within the Rust family, the native production implementation and the
Verus-proved sibling carry the four-intent Planner contract: the `Intent`
type, the `uvr_plan` entry and the Verus `Goal` of the same four kinds. The
Zig family has a native Planner with its own goal interface; this document
does not claim a Zig Planner-protocol C ABI. The Java/OpenJML proof-of-concept
still speaks the two-configuration path: it is handed the current membership
and the goal membership and asked for the establishing path alone. The
divergence is stated rather than hidden, and this document makes no claim of
alignment.

A plan is not required to be minimal, only not pathological. The fuse
construct applies a step atomically, so extra steps cost only extra era and
view bumps on counters wide enough never to exhaust. The planner runs the
reducer to see whether the plan would work, then returns the operations; a host
applies the plan by running the same reducer, and what cannot be reconstructed
is not offered. The search is exhaustive over the mover set,
so an empty result is a proof that no legal plan exists in that space, and
wraparound is refused outright rather than clamped or continued.

## Construction order

Contracts before bodies. The solver's methods are declared with their JML
invariants while the bodies are stubs that throw `NotImplementedError`, and the
proof obligations are discharged against that surface before any implementation
exists. Only then are the bodies written, in whatever loop technology the
contracts require: the code serves the proof, never the other way round.

## The invariants maintained

A plan step is a state of configuration, era, serving view and next slot,
advanced by one establishing batch committed at one slot. The loop invariant
has seven parts:

- **Fold legality.** The batch folds through the same total transition function
  the acceptor runs, rule by rule at each sub-operation's point in the
  sequence, and a refusal refuses the batch whole.
- **Cross-era quorums.** Each step crosses one era boundary. The outgoing and
  incoming majorities intersect in both directions: the adjacent-era condition
  that stops a successor leader clobbering a chosen value if the incumbent
  dies mid-plan, and the view-change overlap that keeps every committed entry
  visible after the boundary. Constructively each batch moves at most one unit
  of total per-node absolute weight, or performs an exact positive scaling.
- **Era movement.** Exactly one era per establishing operation and no era
  skips: a skipped configuration's intersection obligations were never
  checked. Era follows the log: each slot is authorised by the era its own
  prefix established.
- **Slot movement.** Slots are consecutive and assigned once; ballots do not
  retreat along the slab; acceptance is downward closed, which is what makes
  the commit of the tail advance the whole range.
- **View movement, the leader hold.** The ballot of era and view strictly
  increases lexicographically at every succession. The fold emits no
  nominations of its own. It folds the operations a plan carries, one step
  per operation: an establishing step for each establishing operation, and
  for a `Nominate` the plan already carries a step at its own slot, era
  unchanged, the running view advanced by the checked strictly positive
  offset. A batch-borne `Nominate` and a zero offset are refused by name.
  Every nomination a plan carries is one the Planner placed at its own
  slot, beside the establishing steps, never inside one. On a membership
  path each nomination carries the least positive offset whose view
  re-elects the serving leader under the configuration the path has
  reached. A scaling boundary preserves the positive-weight sequence
  elementwise, so it admits no re-election and carries no nomination: the
  host drives its era boundary through the leader-preserving view change
  the protocol already names. A step that evicts the serving leader from
  the voter sequence admits no offset that re-elects the evicted: it
  carries no nomination, and the leadership passes to the arithmetic's
  choice; the cluster administrator moves the leadership before removing the member
  that serves it.
- **Identity discipline.** Identity minting, nonreuse and the host association
  are host obligations, not solver concerns. The solver never looks at a host
  ID: it is asked one intent, add this identity or remove that identity or
  replace one identity with another or move the leadership, and which
  intent is stated is decided by the leader's identity-table lookup on what
  it heard, not by the solver.
- **Available majority.** Each intermediate era keeps a strict majority of
  its positive weights inside the arithmetic the fold keeps, not only the
  endpoints: the total never falls below one, so a majority set exists at
  every era and a single-voter era is legal, its sole voter its own
  majority. Arithmetic is the fold's whole holding on availability: whether
  the members a plan needs are reachable on the day is the cluster administrator's
  judgement, stated with the intent, and no plan makes a dead member vote.

## The proof composition

The solver's claim is partial correctness of construction: the reducer is the
checked transition function, and the planner returns only a plan whose complete
reduction yields the requested successor configuration. Two proofs meet at the
paper's repetitive construct, which is Hoare's iteration rule in the small.

- The Lean theorem: any history satisfying the invariants agrees. Its
  preservation step is the executable form of the atomic acceptance lemmas; JML
  `maintaining` is the same induction in machine form, and the loop
  `decreasing` is the envelope's finite operation count.
- The OpenJML discharge: every plan the solver returns yields only histories
  satisfying those invariants, for all inputs meeting the precondition.

The lemma inventory maps contract for contract: majority intersection to the
batch postcondition, era-follows-the-log to the per-slot fold, the view-jump
lemma to the minimality quantifier in the `Nominate` contract, the
reincarnation tables to the replacement schedule's postconditions, and the
fuse telescoping to the downward-closed acceptance invariant. The model
checker's finite safety check then admits exactly the actions the contracts
allow.

## Deployment

- **Runtime solver.** Embedded in the leader process: given the configuration
  and the run, it validates and constructs in place, so the leader can decide
  a reconfiguration, for example on a reincarnation request, without a
  cluster administrator.
- **Offline.** The same solver code behind the `uvr-solve` binary and the C ABI
  surface a driver script exercises. Nothing in this repository packages a page
  or a front end on top of them, and none is promised here.

## What the code is for

Communication. The code is the algorithm made concrete: a reader who
understands the Java can write the same thing in Rattle, Rust, C++ or C#. It
is not a reference implementation and nothing says to use it. It says: UVR
solves these problems, here is code that is UVR, here are the invariants it
cannot leave, and the proof obligations are discharged. The types and the
folds express the outline of the proof; anyone who can read the code can
reproduce the construction and keep the invariants in whatever they build.
