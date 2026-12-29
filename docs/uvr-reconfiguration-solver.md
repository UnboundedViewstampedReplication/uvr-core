# UVR reconfiguration solver

UVR is constructed over era-and-view where other treatments of Viewstamped
Replication use epoch-and-view. The reconfiguration solver is the component
that turns a membership change into a sequence of reconfiguration operations
that keeps the crash-safe quorum invariants at every step. It exists in Java
and in Rust. Both are written to be the algorithm: the types and the iteration
admit no plan that violates the invariants.

## Scope

The solver certifies one thing: code constructed as the algorithm cannot emit
a plan outside the algorithm. It does not certify a demo, a deployment, or the
implementation of the rest of the system. The algorithm is stated in the paper
and proved in Lean and TLA+; the solver code carries JML contracts that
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
A plan is an ordered sequence of steps, each step applied atomically by the
fuse construct as one era step and built from these operations:

- `Void`: the genesis step.
- `Init`: install the founding membership.
- `Join` / `Leave`: add or remove a member.
- `Increment` / `Decrement`: adjust one member's voting weight.
- `Double` / `Halve`: scale every weight, to keep the quorum arithmetic safe
  while membership changes.
- `Nominate`: move the primary by a forward view offset, failing the current
  leader over.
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

**Construct.** Given the current membership and a goal, search the operation
space for a sequence whose application reaches the goal while every
intermediate step stays legal. Three goals cover all reconfigurations: add a
node, remove a node, move the leader. Replacement decomposes into add and
remove: whether it is a reincarnation or an operator swapping one identity for
another is decided outside the solver, which is asked only for the two
membership edits. The current leader is moved last, because
replacing the leader means failing it over first. Replacing the entire
membership is one-in-one-out, repeated, so the quorum arithmetic never has to
span both populations at full size.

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
  increases lexicographically at every succession. A boundary that changes the
  voter sequence carries a standalone `Nominate` operation with the least positive offset that
  re-elects the serving leader, and a step that evicts the serving leader
  names the era-entering increment alone. A scaling boundary preserves the
  voter sequence, so its era crossing performs the leader-preserving view
  change of the full voter cycle and carries no nomination.
- **Identity discipline.** Identity minting, nonreuse and the host association
  are host obligations, not solver concerns. The solver never looks at a host
  ID: it is asked to add this member and remove that member, and the decision
  to replace is taken by the leader on what it heard, not by the solver.
- **Available majority.** Each intermediate era keeps a live strict majority,
  not only the endpoints. Safety does not need it; an executable plan does.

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
  a reconfiguration, for example on a reincarnation request, without an
  operator.
- **Offline.** The same code as operator tooling. The Rust build compiles to
  WebAssembly and drives a page where the operator enters the membership
  change and is given the series of era steps and operations to run.

## What the code is for

Communication. The code is the algorithm made concrete: a reader who
understands the Java can write the same thing in Rattle, Rust, C++ or C#. It
is not a reference implementation and nothing says to use it. It says: UVR
solves these problems, here is code that is UVR, here are the invariants it
cannot leave, and the proof obligations are discharged. The types and the
folds express the outline of the proof; anyone who can read the code can
reproduce the construction and keep the invariants in whatever they build.
