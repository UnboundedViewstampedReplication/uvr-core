# UVR protocols: reconfiguration, reincarnation, reincarnation gossip, the leader's instruments, and the ingress guards

The protocol documents in one place. The reconfiguration-rules chapter
states the command alphabet, its boundaries, and the era planner; the
reincarnation chapter states the Crash-Stop-Self-Evict protocol that uses
them; the reincarnation-gossip chapter states the gossip and witness layer outside the
main protocol; the solver chapter states the cluster administrator's weighted
reconfiguration plans; the NOMINATE chapter states the leader-assignment
letter that rides them; the ingress chapter states the drop ratchet every
received message passes. Each chapter keeps its own section numbering: a
reference of the form "the reincarnation chapter §6" names a section within
that chapter.

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.

The VRR client request deduplication protocol is optional and compatible, but this repository does not include it: its numbered requests and cached replies suit an embedded operating-system or file-system client, not the typical modern web service, whose applications define operations that can safely be repeated.

## UVR reconfiguration rules: the command alphabet, its boundaries, and the era planner

The rules of this document are mechanically confirmable. Each one is checked by
exactly one refusal in the fold (`src/configuration-model.rs`) or the era planner
(`src/reconfiguration-fold.rs`), and each is exercised by a named test in
`tests/reconfiguration_plan.rs` or `tests/reincarnation.rs`. The safety argument
behind them is integer arithmetic over weighted majorities; its named forms are in
§8. This chapter states what the rules ARE; the reincarnation chapter states how
reincarnation uses them; `docs/architecture.md` records the decision.

### 1. The voting-weight domain: {0, 1, 2}

Voting weights are common factors. A configuration whose weights are
`9, 9, 9` decides with two of three nodes: `18/27 = 2/3`, the same split as
`(1,1,1)`. Any uniform scaling is a zero effect on quorums, so no node ever needs a
weight above `2`:

| Rule | Statement |
|---|---|
| R1 | A member's voting weight is `0`, `1`, or `2`. No operation may produce any other value; the fold refuses. |

`Double` and `Halve` are therefore usable exactly once per doubling cycle (the
§3 scaling rules), which keeps every worked schedule inside the domain the closure
arguments were checked over.

A weight-0 member is a **standby**, TigerBeetle's term for its non-voting cluster
members (older drafts of this document called it a learner). Standby nodes have a zero
voting weight so cannot form part of any quorum nor actively participate in the VSR
algorithm. TigerBeetle ships exactly this role: its constants cap `standbys_max` alongside
[`replicas_max`](https://github.com/tigerbeetle/tigerbeetle/blob/main/src/constants.zig) and sum them into `members_max`, and its primary replicates to other
replicas *and* standbys (`send_message_to_other_replicas_and_standbys` in
[`src/vsr/replica.zig`](https://github.com/tigerbeetle/tigerbeetle/blob/main/src/vsr/replica.zig)) while every quorum is sized on the replica count alone.

A nine-node deployment of three voting nodes across three data centres with six
standbys is a **three-node cluster** with six warm standbys, the quorum arithmetic
runs entirely over the voters. There is no bound on the number of standbys other
than the membership cap, and standbys may come and go.

### 2. Membership rules

| Rule | Statement |
|---|---|
| R2 | A node joins the cluster at voting weight zero (`Join` inserts a standby; there is no operation that joins at any other weight). |
| R3 | A node leaves the cluster only after its voting weight has been changed to zero (`Leave` is legal only at weight 0). |
| R4 | A zero-weight member never votes: it is not a voter in any quorum evaluation, so it is not counted against any quorum. |
| R5 | A leader does not count any response from a zero-weight member toward any vote, and every replica drops view-change-like messages from a zero-weight member. The one message a non-voting identity may send that is never dropped is the `Reincarnation` announcement (§4 of the reincarnation chapter), the entry ticket. |
| R6 | A leader sends prepare and commit to zero-weight standbys so they stay caught up: warm standbys, swappable in by UVR. |

### 3. The operation alphabet

`DOUBLE`, `HALVE`, `INCREMENT(n)`, `DECREMENT(n)`, `JOIN(n, position)`,
`LEAVE(n)`, plus the two genesis operations `VOID` and `INIT` (genesis is not
plannable; see §6). Each operation has its own refusal, and refusals are total:
nothing saturates, nothing rounds, no partial application.

| Rule | Operation | Boundary | Refusal |
|---|---|---|---|
| R7 | `INCREMENT(n)` | `W(n) + 1 ≤ 2` | the cap variant: the node would leave the domain |
| R8 | `DECREMENT(n)` | `W(n) ≥ 1`; resulting total ≥ 1 | the standby has no weight to give; a zero total is quorum-impossible |
| R9 | `DOUBLE` | every `W(n) ≤ 1`, so every doubled weight stays in the domain | the first member that would pass 2 is named |
| R10 | `HALVE` | every `W(n)` even (`0` or `2`); no rounding | the first odd member is named |
| R11 | `JOIN { node, position }` | `node` not a member; inserts at weight 0 | duplicate, cap, or position out of range |
| R12 | `LEAVE(n)` | `W(n) == 0` | the member still votes |

### 4. The era rule: what may commit as one reconfiguration

One reconfiguration commits a **batch**: a set of operations applied together, in
order, establishing one era. The batch is legal exactly when:

| Rule | Statement |
|---|---|
| R13 | A batch containing `DOUBLE` or `HALVE` contains nothing else. A scaling op is solitary. |
| R14 | Every other batch is a **unit batch**: over the union of both memberships, `Σ_a |W_before(a) − W_after(a)| ≤ 1`, where a node absent on one side weighs 0. |
| R15 | `VOID` and `INIT` never appear in a batch, and a batch never nests a batch. Genesis is not plannable. |

The unit rule R14 is deliberately stated over **per-node mass moved**, not over the
net total change. The net total change of any legal batch is `−1`, `0`, or `+1`
(R14 implies it), but the converse is false: `[DECREMENT(c), JOIN(d), INCREMENT(d),
LEAVE(c)]` applied to `(a:1, b:1, c:1)` has net change `0` yet moves mass `2`
(`c` down one, `d` up one), and its endpoint is the identity swap
`(a:1, b:1, c:0, d:1)` whose era-`e` majority `{b, c}` and era-`e+1` majority
`{a, d}` are disjoint. Per-node mass moved is the checkable condition; net change
alone would admit the swap it exists to forbid.

Zero-weight joins and leaves move no mass (`|0 − 0| = 0`), so **any number of
standbys may join or leave in one era**, R14 admits them without bound, which is
the property R1–R4 rest on.

### 5. The planner: reduce-left batch evaluation

The leader never proposes an unsafe batch. Given a stream of operations it runs the
**reduce-left partitioner**: a fold carrying the tuple
`(taken ops, configuration so far, mass moved so far)`. For each incoming operation:

1. try the operation against the accumulated in-batch configuration;
2. if the growing batch stays legal (R13–R15 and every per-op boundary at its point
   in the sequence), **take** it: extend the taken list and the configuration;
3. if it would violate a rule, **pass only the prior list**: close the batch, the
   taken ops become one era's establishing operation, and retry the operation as
   the first op of the next batch.

The classic shapes fall out mechanically:

- *A ton of zero-weight joins, then a double*: every `JOIN` moves no mass, so the
  reduce keeps taking them; the `DOUBLE` cannot join a batch that has ops (R13), so
  it closes the joins and starts its own solitary era.
- *The reincarnation four*, `[DECREMENT(c), JOIN(d), INCREMENT(d), LEAVE(c)]`,
  **splits nicely into two**: after `DECREMENT(c), JOIN(d)` the mass moved is `1`;
  adding `INCREMENT(d)` would move `2`, so the batch closes and the next era takes
  `INCREMENT(d), LEAVE(c)` (mass `1`). The canonical two-era form
  `(a:1,b:1,c:1) → (a:1,b:1,c:0,d:0) → (a:1,b:1,d:1)` is exactly what the
  partitioner produces, and each intermediate era is quorum-safe.
- *The reorder attempt* `(a:1,b:1,c:1) → (a:1,b:1,c:1,d:1) → (a:1,b:1,c:0,d:1)` is
  not expressible as legal ops in one era: the alphabet has no join-at-weight-one,
  and the batch that would reach it moves mass `2`, which R14 refuses. The
  partitioner splits the reordered stream into its own legal eras instead.

The what-if is the same arithmetic on a clone: everything is an immutable value and
every operation is a pure function `Configuration → Result<Configuration>`, so a
leader evaluates a proposed batch on a clone before proposing it for consensus,
thread-safely, with no lock and no mutation.

The planner's output is what travels on the wire. Under Fuse
(`docs/uvr-fuse.md`) a schedule of at least two operations is packed:
one datagram per recipient, the head ballot in the envelope header, each op
at its own consecutive slot and its own ballot, the solver computing those
ballots slot by slot. The planner certifies the sequence once; the
envelope is delivered atomically; the first op in the batch decides the whole
batch, and the acceptor that folds it ends promised at the tail ballot.

### 6. The reincarnation sequence

The leader computes the sequence from the **current committed configuration** and
the announced `(old, new)` pair; it never stores steps. Each step is a batch, each
batch commits one era, and recomputation is idempotent: a leader crash mid-sequence
leaves a legal intermediate era from which the next leader recomputes the remainder.

For a three-node unit cluster the replacement is two eras. The general
unit-decrement fallback is:

| Old identity's state | Remaining eras |
|---|---|
| weight `w ≥ 2` | `w−1` solitary `DECREMENT` eras, then `[DECREMENT(old), JOIN(new)]`, then `[INCREMENT(new), LEAVE(old)]` |
| weight `1` | `[DECREMENT(old), JOIN(new)]`, then `[INCREMENT(new), LEAVE(old)]` |
| weight `0` | `[JOIN(new), LEAVE(old)]`, then `[INCREMENT(new)]` |
| already evicted | `[JOIN(new)]`, then `[INCREMENT(new)]` |

A five-node unit cluster uses the weighted replacement below. The columns keep
identities fixed; zero includes an identity that is not a member. `JOIN(new)` uses
the old identity's succession position, and `LEAVE(old)` removes its zero-weight
membership.

| Stage | Batch | Old | New | Each of four survivors |
|---|---|---|---|---|
| Initial |, | 1 | 0 | 1 |
| Double | `DOUBLE` | 2 | 0 | 2 |
| Introduce | `JOIN(new), INCREMENT(new)` | 2 | 1 | 2 |
| Reduce old | `DECREMENT(old)` | 1 | 1 | 2 |
| Remove old | `DECREMENT(old), LEAVE(old)` | 0 | 1 | 2 |
| Increase new | `INCREMENT(new)` | 0 | 2 | 2 |
| Halve | `HALVE` | 0 | 1 | 1 |

These are six transitions and seven configurations. The four unchanged survivors
identify the doubled scale during recomputation, including after the old identity
has left: promotion to two and halving remain part of the sequence. Every row
recomputes exactly its uncommitted suffix.

This extends [Turner's weighted three-node example](https://github.com/DaveCTurner/paxos-membership/blob/raft-like-reconfiguration/paxos-reconf.tex)
to five nodes; the tests check this particular schedule's quorum arithmetic.
The finite schedule does not characterise the full space of legal reconfigurations.

With available weight `A > D` (unavailable weight) and a positive live leader,
adding phantom weight `A-D-1` produces total `2A-1`. The available identities and
the unavailable identities plus the leader are abstract majority quorums whose
intersection is exactly the leader; all preparing-quorum promises come from the
available side. Choosing a smaller preparing quorum bounds the required padding
to three vote units on at most two phantom identities in the `{0,1,2}` palette.
More generally, any two configurations with an available weighted majority and
a positive retained live leader admit a finite sequence of legal unit edits
preserving availability and adjacent quorum intersection. These are properties of
the identity-weight space; phantom membership is not a received acknowledgement.
The solver appendix of `paper/paper_ladder.tex` states the exact predicates and
covers arbitrary finite cluster sizes.

### 7. The worked schedules (the blog grids)

The canonical hot-swap schedules, as published in *Paxos Voting Weights*
(2017-03-16). Columns are servers `W, X, Y, Z` across three zones; `–` means not a
member. Each row is one committed era, each consecutive pair is era-safe, and the
partitioner reproduces each grid from its flat op stream, see
`tests/reconfiguration_plan.rs`.

**Grid 1, the unit hot swap** (three zones, unit weights):

| W | X | Y | Z |
|---|---|---|---|
| 1 | 1 | 1 | – |
| 1 | 1 | 1 | 1 |
| 1 | 1 | – | 1 |

Op stream: `JOIN(Z)`, `INCREMENT(Z)`, `DECREMENT(Y)`, `LEAVE(Y)` →
eras `[JOIN(Z), INCREMENT(Z)]` then `[DECREMENT(Y), LEAVE(Y)]`.

**Grid 2, the doubled-scale safe replacement** (the even-nodes optimisation;
weights run `0, 1, 2` only):

| W | X | Y | Z |
|---|---|---|---|
| 1 | 1 | 1 | – |
| 2 | 2 | 2 | – |
| 2 | 2 | 2 | 1 |
| 2 | 2 | 1 | 1 |
| 2 | 2 | – | 1 |
| 2 | 2 | – | 2 |
| 1 | 1 | – | 1 |

Op stream: `DOUBLE`, `JOIN(Z)`, `INCREMENT(Z)`, `DECREMENT(Y)`, `DECREMENT(Y)`,
`LEAVE(Y)`, `INCREMENT(Z)`, `HALVE` → eras
`[DOUBLE]`, `[JOIN(Z), INCREMENT(Z)]`, `[DECREMENT(Y)]`, `[DECREMENT(Y), LEAVE(Y)]`,
`[INCREMENT(Z)]`, `[HALVE]`. The final `HALVE` is integral because the joiner was
driven to weight 2 first, the doubled corner that makes the return to unit weights
possible at all.

### 8. The named mathematics

The user's statement, "the proofs are trivial, it's the property of the
intersections of integer sets", has standard names:

| Rule | Named result |
|---|---|
| Two strict majorities of one configuration intersect | the **pigeonhole principle**: strict-majority threshold `floor(T/2) + 1` exceeds half the total, so two disjoint sets would exceed the total |
| Majorities intersect when the **per-node mass moved** is ≤ 1 | Turner's **Lemma 2** (general weighted-majority overlap), formalised as ladder rung 9 `WeightedGeneral.scaled_overlap` |
| `DOUBLE`/`HALVE` change no quorum family | **common-factor normalisation**: the majority threshold `floor(T/2) + 1` scales with `T`, so `18/27 = 2/3`, the "zero op" |
| Even totals need one more than half, odd totals split exactly | `floor(T/2) + 1` is the strict-majority threshold: even `T` is "eager" (`2n → n+1`), odd `2n+1 → n+1` splits evenly |

The exhaustive check the tests use is `uvr::quorum::validate_transition` (the full
disjoint-pair search across the union node set); the planner's unit rule is the
cheap sufficient precondition a leader evaluates as a what-if, and every schedule
this document admits passes the exhaustive check.

### 9. State, snapshot, and the operation WAL

Cluster state is **folded history, never ambient mutation**:

- A `Configuration` is an immutable value; `apply` and the planner are pure
  functions. No lock, no shared mutable state: the what-if on a clone is
  thread-safe by construction.
- The durable record is a **snapshot** plus a **WAL of legal operations**. The
  snapshot is a validated object: it serialises (`serde` feature) and re-inflates
  only through a constructor that re-checks every invariant (domain {0,1,2},
  duplicate-free, non-empty unless era 0, total ≥ 1). The WAL carries
  `SystemOperation` values, already serde and wire types, and replay is the fold.
- A batch commits as one establishing operation (one era, one WAL entry), so the
  WAL is exactly the sequence of legal eras the planner produced.

### 10. No Crash-Recover, by design

There is no amnesia recovery protocol. A node that loses volatile state is a
**different node**: it mints a fresh uuid, re-announces it with its
host identifier, and the
leader drives the reincarnation sequence of §6 above. Same-identity recovery after
volatile-state loss is unrepresentable; classic VRR-2012 diskless quorum recovery
is literature about a design this protocol does not implement.

### 11. Test obligations

Every rule has a test that can fail. The matrix:

| Test | Confirms |
|---|---|
| many zero-weight joins in one era | R2, R4, R14 mass 0 |
| standbys coming and going in one era (mixed `JOIN`/`LEAVE` at 0) | R3, R14 |
| one unit change plus standbys in one era | R14 mass 1 |
| two unit changes in one era refused (`BatchMassMoved`) | R14 sharpness |
| the identity swap in one era refused (the `0`-net, mass-`2` batch) | R14, not net-total |
| the reincarnation four split into exactly two eras by the planner | §5, the canonical two-step |
| the reordered stream partitions into legal eras | the partitioner, mechanically |
| `DOUBLE`/`HALVE` solitary: refused with company, split off alone in a stream | R13 |
| `DOUBLE` with a `2` present refused; `INCREMENT` at `2` refused; `HALVE` with a `1` refused; `DECREMENT` at `0` refused; `LEAVE` at `w > 0` refused; weights never negative or above `2` after any legal sequence | R7–R12 boundaries |
| Grid 1 and Grid 2 reproduced row-by-row by the planner, every era passing `validate_transition` | §7, the blog grids |
| three-node two-era and five-node six-era replacement, every row folded, exact suffix recomputation, leader-crash continuation, and availability distinct from intersection safety | §6 |
| snapshot serde round-trip; tampered snapshot refused at inflation | §9 |
| snapshot + WAL fold ≡ folding the flat planned stream | §9 |

## UVR reincarnation: the Crash-Stop-Self-Evict protocol

### 1. Model statement

UVR by definition does **not** allow Crash-Recover (CR). It enforces
**Crash-Stop-Self-Evict**, called **reincarnation**. A node whose volatile state was
lost is, by construction, a *different node*: it reopens under a new identity and its
old identity is evicted from the voting configuration. Same-identity recovery after
volatile-state loss is unrepresentable in the protocol. Classic VRR-2012 diskless
quorum recovery (its §4.3) is not implemented; there is no amnesia recovery protocol.
Classic VRR's published recovery failure (the DISC'17 Appendix B.1 amnesia class,
Michael et al.) is literature about the classic crash-recover class; UVR eliminates
the class by construction rather than repairing it.

### 2. Durable record and the two boot guards

Durable state is **four [TigerBeetle-style superblocks](https://github.com/tigerbeetle/tigerbeetle/blob/main/src/vsr/superblock.zig)**. Node restart reads all
four. What they hold is the record of the last clean stop: the cluster number,
the host identifier, the identity that stopped, and the era and view it had
reached. The stop path's single durable write is the post-flush `Stopped`
marker; a boot adds one further marker write, `Resuming` or `Joining`
according to the classification below, and nothing else is durable.

**Marker semantics**:

- `stopped` = "my on-disk state is a self-consistent checkpoint of identity X
  at era e, view v". Written at **clean shutdown** only, after the drain: the
  node stopped responding, drained its writes, and forced them to stable
  storage, and the marker vouches for the flushed state under it.
- `stopping` = the halt has begun and the write beneath it is still in
  flight.

**Two boot guards, both compulsory.** The cluster number selects the
environment: it is presented to the marker store when the store is created and
on every boot, and a mismatch refuses the boot. The host identifier names
the box: it is checked against the record on every boot, and a mismatch
refuses the boot. A process that passes both guards has proved which
environment and which machine it is. What it has not proved is which life it
is, and the record answers that next.

A resilient read returning 2-of-4 decides the boot. Copies agreeing on one
identity form a cohort; a cohort of at least two copies is a working cohort;
the highest-identity working cohort wins. The winning cohort is clean only
when it holds at least two `Stopped` copies. UUIDv7 mint order is meaningful
at this gate. The mandatory startup write of `Resuming` or `Joining` to all
four copies invalidates stale clean-stop state; the stop's one mandatory
write is the post-flush `Stopped` marker, while `Stopping` is advisory.

Startup classification:

1. The winning `stopped` cohort whose record names this cluster number and this
   system identifier is **clean**. The node resumes the recorded identity, era
   and view and continues normally: no recovery protocol runs, and the boot's
   mandatory write is the `Resuming` marker.
2. No winning `stopped` cohort is **dirty**: absent, torn, or `stopping`
   with no completed write beneath it.

**Dirty path:** mint a fresh UUIDv7 identity, write the mandatory `Joining`
marker, and announce it, then enter the wire phase (§4). The identity law of
`docs/uvr-io-obligations.md`, the boot-gate chapter §5, requires nonreuse and
nothing else: not a counter, not a derivation from the system identifier. The
startup write invalidates stale clean-stop state, so two dirty boots of one box
mint two unrelated
identities, and the announcement carries the host identifier so that the
leader can resolve which committed identity that box is replacing (§6). The
demonstration's whole lifecycle is the boot gate's advisory and mandatory markers plus
the wire phase:

| State | Meaning |
|---|---|
| `stopped` | durable record of identity X at era e, view v; written at clean shutdown, after the drain; vouches for the flushed state under it |
| `stopping` | halt begun, the record's write in flight |
| `reincarnating` | wire phase: old identity pending eviction, new identity a weight-0 standby |

The host identifier is separate metadata, not a component of identity. It
names the box, committed membership retains it between lives, and it is never
mixed into the 128 bits.

A **standby** is TigerBeetle's term for its non-voting cluster members (this document's
older drafts called it a learner). Standby nodes have a zero voting weight so cannot
form part of any quorum nor actively participate in the VSR algorithm.

**Continuation commitment:** once Crash-Stop-Eviction is initiated it MUST continue;
the forced sequence of §5 is never aborted mid-way.

### 3. Economic rationale: the network is faster than the disk

Reincarnation takes advantage of "The network is faster than the disk"
(<https://simbo1905.wordpress.com/2024/04/12/the-network-is-faster-than-the-disk/>).
For nano-state that fits in memory, disk flushes can be **deferred**: the forced
reconfiguration rounds of §5 are network round trips, which are cheaper than fsyncs.
The four-superblock mark is **one fsync amortised over the whole epoch**, not
per-operation durability. The dirty check is therefore paid once per restart, and the
correctness cost of same-identity amnesia is avoided entirely instead of being paid
per operation as a flush.

### 4. Wire message

A new **reincarnation** message carries the host identifier, the old
identity where the announcer knows it, the new identity, and the frontiers the
announcer holds. A dirty boot cannot know the old identity, so the leader
resolves it from committed membership: membership retains the association from
host identifier to current identity, which is precisely the fact that
survives a crash. The message is sent to **all** nodes. **Only the leader
responds**, and it
responds immediately, before it starts the cluster's forced reconfiguration (§5)
with an ack that carries the new era and the state the node missed: the
announcement names the slot the reincarnated node had committed in its past life
and what it had prepared, so the leader pushes exactly the missing range and the
node synchronises to the frontier at once. From the ack onward the leader memo-
streams all phase-one and phase-two messages to the reincarnated node even though it
is not yet in the cluster, so it stays up to date. Answering before the
reconfiguration is safe because the announcer is a non-member: its messages are
discarded by §6, and it does not vote until a committed reconfiguration has put

### 5. Forced weight sequence

The leader drives the forced reconfiguration sequence from the Paxos Voting Weights
rules (the reconfiguration-rules chapter: the operation alphabet `DOUBLE`, `HALVE`,
`INCREMENT`, `DECREMENT`, `JOIN`, `LEAVE`; each reconfiguration commits a legal batch,
one era). One reconfiguration commits a batch, and a batch either moves at most one
unit of per-node voting mass (standbys at weight 0 move none) or is one solitary
scaling op. Three-node unit-weight special case, evicting `N2` and reincarnating it as `N2′`,
**two eras**, each a batch:

| Era | Batch | Weights (N0, N1, N2, N2′) | Mass moved |
|---|---|---|---|
| D1 | `DECREMENT(N2), JOIN(N2′)` | (1, 1, 0, 0) | 1 |
| D2 | `INCREMENT(N2′), LEAVE(N2)` | (1, 1, –, 1) | 1 |

The old identity leaves only after its weight is zero, and the new identity joins at
zero, the two together in the crossing era move exactly one unit, and the eviction
era moves exactly one. **Era-safety invariant:** every consecutive pair of
configurations in the sequence satisfies the per-node mass rule (R14 of the
reconfiguration-rules chapter), so consecutive majority families intersect and **every intermediate era is
quorum-safe on its own**: a leader dying mid-sequence leaves only safe membership
eras, and a new leader recomputes the remaining eras from the configuration that
committed.

**Five-node replacement.** A unit-weight five-node cluster commits six batches:
`DOUBLE`; `JOIN(new), INCREMENT(new)`; `DECREMENT(old)`;
`DECREMENT(old), LEAVE(old)`; `INCREMENT(new)`; `HALVE`. The complete weight table
and availability conditions are in §6 of the reconfiguration-rules chapter.
Recomputation includes every remaining batch, including promotion and halving after
the old member leaves. Ordinary view changes separate these forced batches.
The broader identity-weight space also admits phantom completion of an abstract
leader overlap and available-majority paths between arbitrary admissible endpoints;
the proofs are the solver appendix of `paper/paper_ladder.tex`.

**Doubled-weights corner.** If the reincarnation happens while the cluster sits in the
doubled state of the blog's safe-replacement plan, the sequence runs at the doubled
scale and the return to unit weights needs the extra unit step that makes the halve
integral:

| Era | Batch | Weights (N0, N1, N2, N2′) |
|---|---|---|
| C1 | `DECREMENT(N2)` | (2, 2, 1, –) |
| C2 | `DECREMENT(N2), JOIN(N2′)` | (2, 2, 0, 0) |
| C3 | `INCREMENT(N2′), LEAVE(N2)` | (2, 2, –, 1) |
| C4 | `INCREMENT(N2′)` | (2, 2, –, 2), **corner**: joiner at 2 so the halve is integral |
| C5 | `HALVE` | (1, 1, –, 1) |

Every era above is a legal batch of the reconfiguration-rules chapter, so every intermediate era is
quorum-safe by the same invariant. (Scaled steps preserve overlap by common-factor
normalisation, the checked `WeightedGeneral.scaled_overlap` result covers each step.)

### 6. Membership-discard check

Messages **FROM** a node that is not in the current voting configuration, a weight-0
standby, or a superseded old identity, are **discarded** by the standard membership
check on ingress. Messages **TO** such a node are fine. This is good practice
independent of reincarnation: once a later incarnation is
known for a node, replies from the old identity never regain eligibility, regardless
of redelivery.

### 7. Streaming order

The leader stays live for client requests throughout. From its immediate ack (§4)
it **preemptively streams** to the reincarnated node **as a standby** (weight 0;
messages TO it fine, FROM it discarded via §6), all phase-one and phase-two messages,
so the node is current before the sequence reaches its promotion. It streams, in
order:

1. the ack with the missed range (the announcement names the committed slot and
   the prepared slot of the node's past life),
2. the **first reconfiguration** (the forced sequence of §5), with the memo
   stream running alongside,
3. then **client traffic**.

### 8. Leader-crash ordering

If the leader crashes mid-sequence, the cluster must reach a **stable leader** before
the reincarnated node forces its old-identity eviction. Because every intermediate era
is quorum-safe (§5), whichever safe era the crash lands in is a legal starting point
for the new leader, which resumes the sequence. The reincarnated node does not force
eviction of the old identity until a stable leader exists to drive it.

### 9. Relationship to the checked ladder

- Rungs 3, 4, 6, 9 (`Synod`, `Eras`, `CastingVote`, `WeightedGeneral`): the forced
  sequence is a path through the weighted-era space; each step's safety is the
  weighted-overlap argument, and the leader-overlap round is rung 6's casting vote.
- Rung 22 (`Reincarnation.lean`, `ReincarnationGeneral.lean`): the definitions and
  state machine above, with the four general theorems discharged at arbitrary scale:
  the reincarnated identity's non-membership from eviction on (`evicted_never_voting`), quorum
  safety of every intermediate era (`forced_sequence_era_safe`), unreachability of
  the classic amnesia trace (`amnesia_unreachable`), and continuation commitment
  (`forced_run_committed`, `forced_run_terminal_flushed`).
- Rung 23 (`CastingVoteReincarnation.lean`): the casting vote on the reincarnation
  eras, the two-node leader-overlap case and the three-node degenerate negative.
- Rung 24 (`ReincarnationFive.lean`): the five-voter instance, computed majority
  families, era safety by the general discharge, the E1/E2 pivot at `n3`.
- Rung 25 (`ReincarnationAgreement.lean`): agreement across the forced sequence
  under every view schedule. The era family `E0, E1, E2, E2, …` satisfies P1 at
  arbitrary scale (`sequence_p1`), so rung 4's Theorem 10 instantiates: any two
  chosen ballots of one instance agree for every history satisfying P2–P7
  (`sequence_agreement`, `five_agreement`). View changes, within an era, across the
  two boundaries, the leader-overlap schedule included, are ballots of that history
  and change nothing. What a view change can do is take the majority away: with the
  victim dead, three survivors form one quorum that is a majority in every era and two
  survivors form none (`five_majority_boundary`); the sequence stalls until a majority
  is live, and no disagreement is reachable.

- Rung 26 (`ReincarnationSafety.lean`): the final composition, per-slot agreement across the replacement schedule at unit weights, is discharged as `five_safe` over eras 0-2, sealing the ladder's lifecycle premises.

The TLC counterpart is `formal/uvr-tla/VrrCoreReincarnation.tla`: the two-era sequence with
variable leadership, view changes mid-sequence, crash-stop identities, and per-era
acknowledgement quorums, checked exhaustively at five nodes with the leader-loss and
majority-loss configurations.




### 10. Learner acquisition

**Speculative learner acquisition:** a zero-weight learner acquires state by
streaming while never voting, so that the 0→1 promotion finds the node already
caught up. The mechanism is the ordinary state transfer, gated by the learner
acquisition rule:

- **Serving:** the leader serves a `GetState` from a member of its current
  committed configuration, any weight, a weight-0 learner included, even
  when the sender is not a member of the configuration of the era it names:
  a learner behind the frontier can only name the eras its own table holds,
  and the era that admitted it is by definition not one of them. Serving is
  read-only retransmission; a node outside the current configuration (a
  foreign identity, a superseded old identity) is refused as before.
- **Acquisition:** a node still at its boot fence (`Rejoining` or
  `Joining` at `current == retained`, the fenced entry state) that opened the fetch itself
  takes the answering chunk's committed frontier and folds the system
  operations it covers, the fold input is the chunk the suffix ruling
  already verified against the local journal. The node stays fenced: it
  adopts no view, its votes are never counted, and it serves nothing.
  The admitting era folds exactly there, which makes the leader's
- **Era-by-era catch-up:** a boot-fenced member admitted several eras
  past its boot table catches up era by era, one fold per stalled-ruling
  re-run: an offer more than one era past is retained when it NAMES the
  node (the era's establishing operation, a `Join`, the `Increment`
  that promotes it, or a batch carrying either), the acquisition's fold
  is capped at one era past the view it carries (the §8.7.3 era window),
  each ordinary tick re-runs the retained ruling, the walked view carries
  the next round's fetch, and the offer installs, the ordinary install,
  folded, and the walked view never adopts: the node stays at its boot fence
  (`Rejoining`) until the retained offer installs.
- **Authority:** unchanged, a learner votes only after a committed
  `INCREMENT` grants it weight; while its weight is 0 its messages are
  discarded by the standard membership checks (§6).

A `ViewChange`-fenced node is not covered: its attempt's completing ruling
owns the commit frontier.

### Grounding sources

- <https://simbo1905.wordpress.com/2017/03/16/paxos-voting-weights/>, voting
  weights; halve/double and ±1 unit rules; standbys at weight 0.
- <https://simbo1905.wordpress.com/2016/12/16/upaxos-unbounded-paxos-reconfigurations/>
 , era-indexed reconfiguration, consecutive-configuration overlap, casting vote.
- <https://simbo1905.wordpress.com/2020/05/23/one-more-frown-please-upaxos-quorum-overlaps/>
 , the frown operator and the exact quorum-overlap chain
  `QIIe ⌢ QIe ⌢ QIIe+1 ⌢ QIe+1`.
- <https://simbo1905.wordpress.com/2026/08/12/viewstamped-replication-revisited/>
 , UVR motivation; TigerBeetle-style durability framing.
- <https://simbo1905.wordpress.com/2024/04/12/the-network-is-faster-than-the-disk/>
 , the deferred-flush economic rationale (§3).

## UVR reincarnation gossip and witnesses

### 1. Model statement

Joining is a **gossip protocol outside the main UVR protocol**. A node that
is not part of the cluster never assumes the cluster will come to it: it
gossips to find the cluster, and the cluster streams it until it is promoted.
The gossip layer exists so that the reincarnated node arrives at its first
fence at the cluster's current era, having seen a commit, which makes the
engine's one-era catch-up window (the reincarnation chapter §10) unreachable by
construction. The main protocol is unchanged: the gossip layer owns era
discovery and witness streaming; the engine still owns fencing, voting, and
the superblock lifecycle.

### 2. The join gossip (joiner side)

- A node outside the cluster, crash-restarted, reincarnated, or cold,
  gossips "I want to join" to **every node it knows about**, including its
  **frontiers**. The gossip runs under the deployment's authenticated
  transport (paxe with TLS 1.3 PSK), so every identity a cluster administrator
  configured is known; the protocol does not depend on that beyond ordinary
  authentication.
- Any node that hears a join gossip responds with what it knows: the current
  era and the cluster configuration.
- The joining node adopts the max era it hears, takes the configuration
  from a responder, and **flushes the configuration to disk as JSON whenever
  it increments the era**. After a crash it comes back blank at era 0 and
  re-adopts from the responses, it never comes back at a remembered era.
- The joining node **never assumes it has heard the latest era**. It may
  straddle a partial network partition and hear an isolated node's newer
  configuration alongside a stale era. It therefore keeps its own resend
  timer and always sends all gossip messages to all nodes it has learned are
  in the cluster.
- When the gossip delivers a piggybacked commit, the node has seen leader
  activity and starts its phi leader-timeout baseline from it.

### 3. The gossip-witness list (all nodes, leader streams)

- **Every** node that hears a join gossip adds the sender to its
  **gossip-witness list**. Only the leader acts on the list: it replies
  and, based on the sender's frontiers, pushes all the phase-two messages
  the sender needs to catch up, then a commit message.
- From then on the leader pushes **all phase-twos and all commits** to the
  gossip-witness list, as if those nodes were part of the cluster. The
  witness is a passive data sink outside the roster: it never votes, and its
  votes are refused by the standard membership checks
  (the reincarnation chapter §6).
- A joining node stays on the leader's witness list **until its membership is
  committed**: the drop on a committed JOIN (below) fires at the commit and
  never earlier, so a node is never served under two roles at once. During a
  join the leader owes the host the at-least-once obligation: every slot's
  traffic reaches each target at least once, and the last once may arrive
  more than once. The sender may deduplicate on the triple
  (slot, target, type). The view needs no ledger of its own: a leader that
  loses leadership crashes and returns under a new identity, so every resend
  ledger lives and dies inside one identity's leadership.
- Because the witness holds a live commit stream, it stays current
  **indefinitely**. Two worked scenarios show what this buys across a heal
  (§3.1).
- When a reconfiguration carrying a JOIN commits, **every** node scans its
  gossip-witness list and drops the promoted node. Sending to the node as
  both voter and witness is safe, duplicate delivery is idempotent, but
  wastes IO; dropping is a dedup optimisation, not a safety rule.
- Because every node keeps the list, **failover does not interrupt the
  stream**: the successor leader already carries the joiner in its own
  gossip-witness list and starts streaming on election. The joiner's
  resend timer covers a gossip lost in flight, it is the reliability
  mechanism of the gossip itself, not a failover re-discovery path.
- In this manner **any node outside a cluster can gossip to find the leader
  during failovers**: tracking the cluster through the witness stream
  replaces a lucky first message.

#### 3.1 Worked scenarios

**Three nodes: stream through the heal.** Take `n1, n2(l), n3` with `n1`
isolated and `n3` crashed. `n3` gossips its desire to join to `n2`, which
streams phase-two messages to it, yet nothing commits, because no majority
responds. The network heals: the phase-two messages hit `n1`, which acks and
requests retransmission of the messages it did not get. `n2` gains a majority
response for a high slot but still has a gap, so it cannot commit; then `n1`
catches up and responds to all slots, and `n2` commits in slot order and
sends the commit to both nodes. Because `n3` gossiped that it wanted to join,
`n2` computed the JOIN cluster commands as the next values to be chosen,
those were streamed too, so upon contiguous commits in slot order `n3` has
joined the cluster and leaves the leader's witness list.

**Five nodes: the isolated leader loses the quorum.** Take a five-node
cluster where the leader sits in a minority partition together with the
reincarnated node: the leader plays keep-up, streaming to the witness as
usual. The leader crashes. The network heals; the three surviving nodes form
a quorum and a new leader emerges. What happens to the reincarnated node?
Every surviving node heard its original gossip, so the new leader already
carries it in its gossip-witness list: on election it streams the messages
the surviving majority had committed. These may override the old leader's
uncommitted slots, and they add in and commit the new join attempt at
slots chosen by the new leader, the witness arrives at the new leader
already at the committed frontier and the join completes under the
configuration the quorum chose. The joiner's resend timer keeps gossiping
regardless: a node that missed the original gossip learns of the joiner
from a resend.

### 4. Witnesses as a first-class configuration role

- The startup cluster configuration carries a **witness list** in addition
  to the member list: regular members **plus witnesses**, where a witness
  cannot also be a member. Startup witnesses are the pre-provisioned form,
  e.g. out-of-region cold-backup nodes. Every node loads the list at
  startup and a statically registered witness is **never purged**: as the
  cluster fails over, each leader in turn streams to the full DR backup.
- The join method takes a **join type: `standard | witness`**.
- On a committed JOIN of a `standard` joiner, every node drops it from the
  gossip-witness list (§3): it is now a voting member and receives protocol
  traffic as one.
- On a committed **witness** join the list is **not** cleared. The purpose
  of the commit broadcast is so that **every node adds the witness to its own
  list**, so when failover to a new leader happens, the new leader forwards
  to the witnesses.
- A witness is therefore a durable role in the configuration, replicated by
  the ordinary commit path, not a leader-local memo.

### 5. Relationship to learner acquisition

The reincarnation chapter §10 specifies weight-0 learner acquisition inside the
engine: a learner streams while never voting, and the 0→1 promotion finds it
caught up. The gossip layer is the outer complement to that mechanism:

- The **"find the cluster" guard** wraps the engine on the host side. In
  blank mode it accepts any inbound era greater than its known era, sets its
  own era, takes the cluster membership, and flushes it to disk if it
  differs from what it last sent. The engine beneath the guard still runs
  the fenced acquisition path of §10.
- The **address book** is how the node outside the cluster reaches it: the
  set of host addresses supplied by the cluster administrator, keyed on the
  host, that a newly booted or reincarnating server broadcasts to while finding
  the cluster and the leader. The cluster administrator keeps it current when
  hosts change; membership stays decided by the replicated log.
- The **witness stream** is the leader-side send-set extension: one stream,
  all phase-twos and commits, serves weight-0 members mid-acquisition,
  persistent witnesses, and a future DR service alike. A DR sink in another
  region is just a witness whose apply log is an AOF tape. The catchup
  traffic is gossip-like, request and response pairs outside the voting
  protocol, and it inherits the at-least-once and dedup obligations of §3.

## Weighted reconfiguration solver

`uvr::solve::solve(current, target)` returns the legal operation path from
the current configuration to the target, and `uvr::solve::fold(path,
current, (era, view, slot))` places the path into slots, computing the era
and the view each slot establishes. The search is exhaustive over the mover
set with a visited set over membership shapes — at most 16 members, weights
in {0, 1, 2} — so termination follows from the finite space, and `None` is
a proof of unreachability under the rules, not a timeout. Legality is
judged by `Configuration::apply` alone: the search never re-implements a
rule, so the solver and the fold cannot disagree about what is legal. The
target's exact membership order and weights are honoured; its era is
ignored. The candidate movers are ordered towards the target: joins and
weight raises first, drains and departures after.

The fold advances the era at every establishing slot and reports the slot,
era and view each step establishes; the nominations that keep the leader
stable arrive in the plans the Planner produces from the host's intents
(the NOMINATE chapter). The serving view is an argument, a snapshot read by
host/CLI mediation from the current committed state. The wire shape of a
multi-operation step is the fuse envelope's (`docs/uvr-fuse.md`): the step's
operations pack one per consecutive slot, the per-slot eras the fold computed.

The cluster administrator supplies an ordered membership list and the source
and target host IDs for a leadership move. For a direct nomination request,
host/CLI mediation validates the membership, reads the current view, calls
`uvr_leader`, maps the returned identity to a host ID, rejects invalid
membership or a non-leader source, computes the least positive `(from, offset)`
pair, and asks the solver/Planner for `Nominate`. The pair is internal solver input, not the cluster
administrator's interface. In the pivot-armed path it names the planned target
and does not hide or fuse a standalone `Nominate` log entry. No external TUI
or API exposes the pair.

The offline solver handle is:

```sh
cargo run --bin uvr-solve -- current.txt target.txt 3
```

It reads the two configurations (one `node <id> <weight>` record per line,
the deployment's running `era` and `view` named in the current file) and
prints the plan one slot per line: the slot, the era and the view the slot
establishes, and the operations the slot carries, nominations included.
`unreachable` is a proof, not an error.

Acquire state before promoting a learner.
If a specific leader is required, the host states a move-the-leadership
intent and the plan's nomination moves the leadership. Only the replica
core's ordinary fence and recovery path may select a view, and only outside
the planned transition. AdminForceView keeps its cold-start and fence role
alone. A returned plan does not itself send or acknowledge
messages, commit configurations, or establish leadership. Availability is a
judgement the cluster administrator makes in naming the target: the solver's paths are
legal under every quorum interpretation of the membership, and the runtime's
gates re-judge every boundary (Q1) at proposal time, but no solver can make
a dead voter vote.

### Reconfiguration plans

A plan is a passive artefact: compute it once, submit it, and the leader
steps through it while the cluster keeps running normally. `uvr::plan::Plan`
is the core's serde-free form, the initial membership (order is succession)
and one batch of operations per era, in commit order.

The plan travels as JSONL, one JSON object per line: a header line, then one
step line per era.

```
{"kind":"plan","initial":[{"id":0,"weight":1},{"id":1,"weight":1},{"id":2,"weight":1}],"target":[{"id":0,"weight":1},{"id":1,"weight":1},{"id":3,"weight":1}]}
{"kind":"step","ops":[{"op":"decrement","node":2},{"op":"join","node":3,"position":2},{"op":"nominate","from":0,"offset":2}]}
{"kind":"step","ops":[{"op":"increment","node":3},{"op":"leave","node":2},{"op":"nominate","from":2,"offset":1}]}
```

`target` is the membership the steps reach. The operation vocabulary is exactly
the existing `SystemOperation` alphabet, `increment`, `decrement`, `double`,
`halve`, `join` (with `position`), `leave`, and the `nominate` operation (with
`from` and `offset`, the NOMINATE chapter), each naming `node` where the
operation has one. JSON is parsed once at the tool perimeter into the
serde-free `Plan`; the core never sees JSON. The codec refuses, on the way in,
an initial membership that is not a legal configuration, any step the fold
refuses, and a declared `target` that is not the configuration the steps reach.

The leader acceptance rule: the leader rejects any plan whose `initial`
configuration is not its current committed configuration, membership,
succession order and weights are all compared, and rejects any step the
configuration fold refuses (`uvr::plan::Plan::validate_against`). A plan that
was legal when computed but has drifted is rejected, not committed; replan
from the current configuration to the original target.

An accepted plan is executed by the leader's plan-execution machine: one step
per era, each proposed through the ordinary reconfiguration gates, until the
last step commits and the machine clears. A step the gates refuse, the
cluster changed underneath the plan, aborts the machine with `PlanAborted`
and the cluster administrator re-plans from the configuration that committed. The plan
arrives on the leader's dedicated admin ingress, and the host polls that
ingress BEFORE the regular client queue on every selection
(`docs/architecture.md` §Host obligations): reconfigurations are rare, so the
poll is usually empty, but a plan never waits behind client traffic. The core
side is the `Input::SubmitPlan` input and the `Effect::AdminResponse` verdict
effect.

The submission is one datagram to the leader's admin ingress: the header
line `{"kind":"plan_submit"}`, then the plan JSONL; a
serialised submission larger than 60 000 bytes is refused at the
perimeter. The verdict is one JSON line,
`{"kind":"plan_response","verdict":"accepted"}` or
`{"kind":"plan_response","verdict":"rejected","reason":"..."}`. The solver
renders the steps; the host renders the artefact and carries it.

For `(1,2,1,2) -> (2,1,2,1)`, total mass is unchanged but old quorum `{B,D}` and
new quorum `{A,C}` are disjoint. The solver's candidate order puts the
weight raises first, so the path increments A and C before decreasing
B and D, producing four safe boundaries. Failure tolerance is separate: weights
`(1,1,2,2)` split across two datacentres tolerate loss of the lighter datacentre,
but not the heavier one. The solver's guarantee is for `WeightedMajority`.

The solver appendix of `paper/paper_ladder.tex` gives the general
weighted-reachability proofs, the runtime solver contract and the
phantom-identity casting-vote construction: an abstract quorum witness that
never treats an absent identity's weight as a received promise. The Rust
solver computes configuration paths; it does not currently
schedule these optional phantom witnesses or optimise datacentre resilience.

## NOMINATE leader assignment across reconfiguration

The leader of a view is `voters[view % voters]` under the view's era
configuration (`Configuration::primary`, §1.2, §8.4): the primary is a
ballot outcome, not a function of membership. A reconfiguration that
changes the positive-weight sequence moves the arithmetic mid-plan, so no
node can independently compute a stable leader through the transition.
This document states the NOMINATE letter that settles the assignment: a
view increment carried as a compare-and-swap at a committed slot, so the
leader the old arithmetic elected is the leader the new arithmetic
re-elects, at the very slot the arithmetic moves.

The solver chapter states the plans; this chapter
states the nomination that rides them. The safety licence for the jump is
the view-jump lemma, `formal/uvr-lean/UVR/ViewJump.lean`: a view may
jump by more than one during a reconfiguration and agreement is
unaffected, because no hypothesis of the agreement argument quantifies
over intermediate ballots; eras may not jump, the rule's adjacency
discipline; the only risk of a jump is exhaustion of the view space,
bounded code-side by the CAS delta.

### The case semantics at a moving slot

`SystemOperation::Nominate { from: View, offset: u32 }` is a letter of
the §8.7.2 alphabet. `from` names the view number the proposing leader
believes the cluster holds; `offset` names the increment `u`, strictly
positive. The command rides the committed log like every system
operation: a slot is committed, it happens everywhere, and every node
applies the same command at the same slot.

The CAS pair is the serving state and the view number. A node applying a
nomination at commit publishes the bumped view
`Ballot { era: the era the covering fold established, view: from + offset }`
as its current and retained view, on the same published transition that
carries the folded table, if and only if it is `Normal`
and its published view number equals `from`. The bump advances the serving
view by a committed command and re-selects no history: §1.3's equality is
honoured at every instant, so `retained` advances with `current` on the same
transition and a `Normal` node sits at equality after the bump exactly as
after an install. The bumped view's era is
the era the nomination's own establishing run established, so the bump
enters the new arithmetic directly: the leader under the new
configuration is `record(era).primary(from + offset)`, the same node the
old arithmetic elected. The era component is never a claim the message
carries: it is the fold's own answer. Under the per-slot era law
(`docs/uvr-fuse.md` §1) a fused slab spans one era per establishing
slot, so the run a nomination sits in can establish an era several past the
view the committing advance started from, and a committed nomination
lands the serving view there in the one published transition — the walk
is grounded, every spanned era established by a slot the same advance
commits, which is the clause the transition gate's view-succession rule
checks. The law the walk is judged by is the per-slot advance: the slab
is transmitted as one uninterruptible unit and within it everything is
one slot at a time, so the total era jump divided by the slot count the
advance commits is a decimal in `(0, 1]`: one era per establishing
slot, no slot advancing the view by more than its unit, the walk always
advancing. A jump with no slots carrying it is not a commit-time walk.
The era window's adjacency, era equal or +1, still governs every view
change; the bump is not a view change, it is a commit. The walk's
correctness is not pen and paper: the same schedule fed through a node
one slot at a time, each step honouring the rule, lands in the same
final state the fused jump does, and that equivalence is the jump's
proof.

The nomination issues no `StartViewChange`, no fence, no evidence, no
install: the bump is not a view change, it is a commit. At the wrap the
bump IS the era-boundary crossing: the view's era must equal the
established era before the next establishing operation is proposed
(§8.7.8's gate, `PlanRefusal::EraTransitionOutstanding`), and the bump
enters it on the same published transition that carries the folded table,
so the wrap's boundary needs no view-change message at all. A node
not serving the named view, fenced, electing, replaying, or simply past
`from`, is outside the nomination's authority and does not bump; its own
path, the fence, the install, or the acquisition, sets its view. Install
transitions supersede the nomination outright: a `StartView` or NewState
install that covers a nomination carries its own view authority, and a
node whose election carried an old leader's nomination commits it as a
no-op, the cluster has moved on. Several nominations inside one covered
advance apply in slot order, each CAS predicated on the running number
the prior bumps of the same advance produced.

### The fold's seats

The nomination moves no mass and no membership. Folded in era it yields
the identical configuration, and it has only its standalone seat: a
`SystemOperation::Batch` carries no nomination (R15,
`ConfigError::NominateNotPlannable`), so a `Nominate` entry occupies its
own slot, folds in the current era and establishes no era of its own, and
its bump lands at that slot's commit. A zero offset is refused with
`ConfigError::ZeroNominationOffset`, the jump
strictly increases (ViewJump's rule).

In the pivot-armed path, `(from, offset)` names the planned target view. The
pair is internal solver input; it neither hides nor fuses the `Nominate`
entry, which remains standalone in its own slot.

R13's solitude reserves the scaling eras: `Double` and `Halve` preserve
the positive-weight sequence elementwise, a positive weight stays
positive and a zero stays zero, and they touch no order, so the wrap
never coincides with a scaling operation and the nomination never needs a
scaling seat. `Join` and `Leave` at weight zero insert and remove
learners only, the voter subsequence is unchanged. The wrap is exactly a
sub-operation that moves a member across weight zero: an `Increment`
from 0, or a `Decrement` to 0.

### The solver's emission

A plan is a pure establishing schedule. `uvr::solve::solve` computes the
legal path between two configurations and the path carries no `Nominate`
operation at all; the establishing alphabet the search walks holds none
(`src/solve.rs`), and a batch that carries a nomination is refused by name
(R15, `ConfigError::NominateNotPlannable`), so each emitted step of the
path is one establishing slot and nothing beside it. The Nominate
operation is the Planner's: the plan an intent produces places a
standalone `Nominate` at its own slot after each non-scaling establishing
step, `from` the running view and `u` the least positive offset
re-electing the serving leader, `primary(next, v + u) ==
primary(previous, v)` at `v` the running view, `next` the configuration
the step leaves and `previous` the one it entered. A
move-the-leadership intent's plan is the one nomination whose view
selects the identity the intent names. A step across which no positive
offset re-elects the serving leader, a step that evicts the serving
leader foremost, carries no nomination; the leadership passes at the
ordinary view change.

The fold folds what it is given, emits no nominations, and reports the
slot, era and view each step establishes. The fold's era advances at
every establishing slot; a standalone `Nominate` occupies its own slot
without establishing an era, the fold's view counter moving by the offset
that step names (§8.7.3 keeps named views without wraparound). The era
boundaries the plan establishes, every scaling boundary among them, are
crossed by the leader-preserving view change the host drives (§14.2). A
scaling boundary carries no nomination on its own account: `Double` and
`Halve` preserve the positive-weight sequence elementwise, a positive
weight stays positive and a zero stays zero (R13), so the modulo rule
names the same primary on both sides and no leader move is owed there.
The bump's authority stays the compare-and-swap of the NOMINATE rules,
the node serving `from` publishing the ballot the §8.7.8 gate demands,
and a step's nomination rides its own slot's commit as any other seat
above does.

The forced-reincarnation machine's own runtime recomputation
(`replica::forced_steps`) emits no nominations and places none: its §6
schedule is crash-restart idempotent and its leadership is the fence
machinery's business. The Planner's plans carry the nominations and the
machine's ticks do not.

The standing question (§4, R4): a weight-zero member's acknowledgement
counts against no quorum and is not recorded, but its arrival still asks
the leader whether its own implicit vote and the recorded
acknowledgements already commit anything outstanding. A drained
intermediate's sole voter is its own commit quorum, so the zero-mass
steps at one-voter eras commit without another voter's vote; at any era
where the recorded votes hold no quorum the question changes nothing.

### The invariants

* **The constant leader through the wrap.** At every committed slot, every
  live member whose own committed configuration gives it positive weight
  computes the same leader: the configuration its committed history has
  established, evaluated at its current view number, names the node the
  plan started under, at every step of every scenario.
* **Era adjacency.** The bump's era is the establishing run's era. The
  ordinary path establishes one era per committed entry, so the bump
  lands exactly one past the receiver's pre-fold row; the fused slab
  (`docs/uvr-fuse.md` §1) establishes one era per establishing slot and
  the walk across them is grounded — every spanned era is established by
  a slot the same advance commits, the clause the transition gate checks.
* **Weight-zero joins cannot vote.** The nomination moves no weights, and
  the §8.4 learner stays what it was: invisible to every majority and
  never the primary.

### The failure modes ruled out

* **Leader bounce.** The nomination occupies its own slot: there
  is no era between the old arithmetic and the bump in which the modulo
  rule would name the wrong leader, and no era after it in which the bump
  has not yet landed.
* **Era ambiguity.** The CAS predicate is the view number the sender
  believes the cluster holds, never a configuration-era claim; the bump's
  era component is the fold's own answer. No absolute era is committed at
  a slot a prior leader chose: the nomination's authority is the CAS, and
  a cluster that has moved on makes the commit a no-op.
* **Crash mid-transition.** A new leader committing an old leader's
  nomination finds the view moved, the CAS fails, and nothing bumps. An
  isolated node that bumped on its own is converged by later messages,
  the ordinary exchange; an overflowing `from + offset` is inert, the view
  space's exhaustion is the nomination's own dead end, never the node's.

### The force-feed test ladder

`tests/nominate_leader_assignment.rs` is the proof carrier: the solver's
pure establishing plans driven through the ordinary pipeline, membership
steps only. The ladder places no nomination and none is owed it: a
membership change never moves the leader, the leader-preserving crossing
re-elects the leader the plan started under the change's own arithmetic,
and a nomination's place, where a plan wants one, is the Planner's
own-slot placement after a non-scaling establishing step (the solver's
emission above), never a step the ladder carries.

The driver, per scenario: provision and bootstrap; force the cluster to
the scenario's serving view with the host-forced view change (§14.2),
whose primary is the scenario's constant leader; then, for each step of
the solver's schedule (the path folded into one plain establishing step
per path operation at the committed configuration and the serving view,
the fold emitting no nominations), the leader proposes the step as ONE
establishing `SystemOperation::Batch` entry at one slot through the
ordinary §8.7.4 pipeline, the batch's payload the step's operations,
never a `Fuse` envelope, and the script feeds every released message to
its addressee until the network is empty. Every step of the ladder is a
membership batch that establishes a successor era, so a boundary
crossing follows each step's commit: the node's view lags the
established era and the gate would refuse the next establishing
operation, so the script drives the leader-preserving forced view
change (§14.2, §8.7.8) to the least view past the current one selecting
the constant leader under the established era's positive-weight voters,
every living positive-weight voter installing the crossed view; a
standby outside the configuration does not cross, the §10 acquisition's
business, not the boundary's. The safety checker runs at every step and
every crossing. At the slot that just committed, and again after each
crossing, the ladder asserts the constant leader: every live voter
whose own committed configuration gives it positive weight names the
leader the plan started under, the leader a node computes being the
configuration its own committed history established, evaluated at its
current view number. The view moves at the forced crossings alone; no
placed nomination moves it.

The scenarios, in order:

1. **Expansion 3 to 5** at serving view 3, leader `n(0)`: the solver from
   the genesis `(1, 1, 1)` to `(1, 1, 1, 1, 1)`. The route keeps the
   genesis membership as the target's prefix and appends: join at
   weight zero, increment, second join, second increment, four steps, a
   crossing after each step's commit, the test asserting the route
   joins both appended members and promotes both at their joins. The
   final committed configuration is the unit-weight five, the leader
   constant through every step and every crossing.
2. **The three-node replacement** at serving view 3, leader `n(0)`:
   the solver from `(n0, n1, n2)` to `(n0, n1, n3)`. The route joins
   the fresh identity at the old one's position, promotes it, drains
   the old identity, and evicts it, four steps, a crossing after each
   step's commit. The final committed configuration has the old
   identity evicted and the fresh one seated in its system at unit
   weight, the box the same box, only its identity fresh, the leader
   constant through every step and every crossing.
3. **The five-node crash-reincarnation replace** at serving view 5,
   leader `n(0)`: crash `n(4)`, reopen its bumped life fenced, and the
   solver from the unit five to the reincarnated identity in the old
   one's seat: join the reincarnated identity at weight zero, promote
   it, drain the old identity, evict it, the test asserting the
   schedule is those four steps, a crossing after each step's commit.
   The final committed configuration seats the bumped identity in the
   old identity's seat, the leader constant after each forced
   crossing. The bumped life's own seating is the §10 acquisition, the
   reincarnation path's business, and is not the ladder's assertion:
   the scenario asserts the plan's commits and the leader's constancy
   at the serving voters.

The Red rung is the ladder run with the forced §14.2 crossings removed.
The boundary the crossing exists to carry is uncovered on both faces:
the view stays behind the established era, so the §8.7.8 gate refuses
the next establishing operation outright (`EraTransitionOutstanding`)
and the plan cannot proceed; and a step whose commit changes the
positive-weight sequence does not preserve the assignment by itself,
the modulo rule at the unchanged view number naming a node that is not
the plan's leader, the failure the constant-leader assertion exists to
catch. The ladder is green with the crossings alone, the constant
leader at every committed slot of all three scenarios, no nomination
ever placed; the standing question above (§4, R4) keeps its own name
and the ladder claims none of its ground.

## The ingress-guard drop ratchet

Every message a replica receives passes the ingress guards in a fixed
order: sender first, then, for the content class, slot before ballot. Each
refusal is named and total, published as a `Diagnostic` (or, where the
content outruns the journal, a `PlanRefusal`), never a silent no-op, and a
refused message leaves the progress record exactly where it was: the
publication revision advances by one either way, and nothing else moves.

The ballot and slot discipline of the content class, `Prepare` and
`Commit`, is one decision table, `ingress` (`src/ingress-policy.rs`), and
the table is the sole producer of the capability its handlers require: an
`Admitted` token, minted only by the guard's admit arm, carried in the
handler's signature. The compiler proves the guard ran; no handler can be
reached without it, no handler can construct the token, and no handler can
read the pieces of a ballot, the ballot being one packed opaque word whose
era and view parts only the wire codec and the C ABI see. The view-change
class, `StartViewChange`, `DoViewChange` and `StartView`, keeps its own
qualification in the view-change paths: those messages carry no content
slot, their header slot is a correlation token, and their ballots are
fenced by the view-change rules of §9.1. The ratchet is the
completeness argument for the property-test generators
(`docs/testing.md`): whatever the guards refuse, a generator need never
emit, so a generator's alphabet is only the messages the shield admits
and the search space closes at the guards' resolution. The proof is
exhaustive, not an argument: `tests/exhaustive_backdown.rs` runs the whole
lattice (the primary, the backup and the view-change participant, across
`Prepare`, `StartViewChange`, `DoViewChange` and `Commit`, the ballot and
slot relations materialised as anchors around the running view and the
committed frontier, the sender a peer, the node itself, an outsider; 324
cases) and asserts every junk case's named refusal against a
before/after progress pair that differs in nothing.

**Sender.** An identity outside the committed membership is refused as
`Diagnostic::UnknownSender` before any handler runs: the
membership-discard of the reincarnation chapter §6, with the documented
entry-ticket exceptions, the `Reincarnation` announcement, the
`GossipRequest`.

**Slot before ballot, the content class's own law.** A content message
whose slot sits at or below the receiver's committed frontier is dropped
whole as `Diagnostic::StaleSlot`, whatever its ballot carries, before the
ballot is read. The law is slot-drop-first, and its one sentence of
consequence: a higher ballot at an at-or-below-committed slot is a full
drop, the promise untouched.


**Ballot.** Above the committed frontier the ballot decides. A lower
ballot never passes: normal-operation traffic behind the current view is
`Diagnostic::ViewMismatch`, a same-view message the receiver's status
refuses to serve is `Diagnostic::StatusGate`, a fence vote at or behind
the fence target is `Diagnostic::StaleViewChange`, evidence for a view the
node is not fencing into is `Diagnostic::StaleEvidence`, and evidence at
a node that never solicited it is `Diagnostic::EvidenceNotCollected`. A
higher ballot from the sender the message's view legitimises is never
dropped: it fences the running view forward to exactly itself in the same
transition, and at a leader it clears the volatile leadership, the
proposal bookkeeping and the planned-overlap machine, in one move. The
lattice's fence arm pins the fence above the committed frontier at every
ballot relation, and the stale-slot arm pins the refusal below it.

**The boot-fence carve-out.** A node still at its boot fence (`Rejoining`
or `Joining` at `current == retained`, the reincarnation chapter §10)
keeps the fence's own ingress: its same-view traffic is judged by ballot
alone, so the legitimate stream's content at or below the committed
frontier still reaches the fence's handlers, the genesis bootstrap's
adoption vehicle and the retransmission re-acknowledgement included,
while a higher ballot is refused as `Diagnostic::ViewMismatch`, never
obeyed: adopting the advertised view would leave the boot fence behind,
and the node's own fetch is its only route back through it. A node at its
boot fence cannot ratchet, so the livelock the slot law forecloses for a
serving node cannot occur there.

**Slot, past the ingress.** An admitted entry at or below the accepted
frontier never appends and never replaces: a re-delivery of the held entry
re-acknowledges with its piggybacked frontier clamped at the accepted
frontier (the ingress has already refused the band at or below the
committed frontier, so the re-acknowledgement band is the
accepted-but-uncommitted stretch), a differing entry at a held slot is
refused as `Diagnostic::ConflictingEntry`, and content whose journal
support is missing is refused as `PlanRefusal::JournalEntryUnavailable`,
a refusal of the planned transition rather than a drop diagnostic. A slot
past the accepted frontier's successor is a gap under the contiguous-prefix
rule (`docs/architecture.md`): the replica's `PrepareOk` vouches
cumulatively for every slot it holds, so a replica with a hole sends no
acknowledgement. `Diagnostic::GapDetected`, with the fetch riding the same
transition.

Within a role, then, nothing outside the admitted alphabet can move the
tracked state: a foreign sender never reaches a handler, a lower ballot
never passes, backwards content never appends, and the one message that
crosses the lattice against time, the higher ballot, is not a case to
explore but the fence, one deterministic transition that exits the role
and clears what it tracked. As each reconfiguration rule is checked by
exactly one refusal in the fold, each ingress guard is checked by exactly
one named refusal on the wire, and the property generators license their
omissions on exactly this table.
