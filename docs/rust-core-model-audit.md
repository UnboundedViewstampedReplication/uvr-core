# Audit: the sans-I/O Rust core against the UVR model

What the Rust core does that the Lean model does not state: message filters,
panics, asserts and faults. For each one: what the code does, what the model
permits, whether the behaviour is a **restriction** (the code refuses
something the model would accept), a **refinement** (the code does exactly a
guarded step), or an **extension** (the code does something the model has no
transition for). Restrictions are sound: refusing a message the model would
have accepted is message loss at the receiver rather than on the network, and
the safety theorem quantifies over all schedules, so loss is immaterial. What
a restriction buys is a smaller state space to implement and verify. What it
costs is nothing in safety and possibly something in liveness, which the
model does not claim anyway.

Extensions and panics are the findings that matter. An extension has no
theorem. A panic path is a transition to a state the model has no history for.

Sources audited: `src/*.rs`, `src/replica/*.rs`, `src/lifecycle/*.rs`; the
model is `formal/uvr-lean/UVR/Core/*.lean` (`Synod`, `Paxos`, `Acceptor`,
`ReachableHistory`, `GlobalFrame`, `GlobalExecution`).

## 1. The model in the terms the audit needs

The model is a **global history**: predicates over slots, acceptors,
ballots and values.

```text
Paxos = { promisedFree, promisedPrev, proposed, accepted, chosen, value,
          lt, topology, epochs }
```

A `GStep` is one of six guarded events (`UVR/Core/ReachableHistory.lean`):

| Event | Guard (abridged) |
| --- | --- |
| `freePromise i a b` | `¬ accepted i a c` for all `c`; `era b ≤ era i` |
| `boundPromise i a b c` | `accepted i a c`; `c` is the greatest acceptance; `c < b`; `value i b = value i c`; no promise above `c`; era bound |
| `proposal i b v` | `¬ proposed i b`; a `QI` quorum promised `b`; `v` is the value of the greatest bound promise in the quorum |
| `acceptance i a b` | `proposed i b`; every promise of `a` at `i` is `≤ b` |
| `choice i b` | a `QII` quorum accepted `b`; `era i ≤ era b + 1` |
| `multiPromise i a b` | none (no history effect) |

`Reachable` is the empty history closed under `GStep`. `exec_agreement`
holds of every `Reachable` history. There is **no** notion of: a commit
frontier, a view, a lifecycle status, a timer, a journal, a quorum-counting
rule for a local replica, or a refusal. Those are implementation.

The model is permissive about slot and timing. In particular:

- A promise at a slot that already has a `chosen` value is a legal
  `freePromise` or `boundPromise` step. The model has no commit frontier to
  refuse it with.
- A promise at a ballot below a previous promise is refused only by the
  acceptor's local floor in the concrete `Acceptor` model
  (`promise s b = some` only when `maxBal < b`); in the global `GStep`
  there is no such guard, because a second promise adds a fact and cannot
  break S2 or S3.
- An acceptance of a second ballot at a chosen slot is refused by S5 via
  the proposer's guard, not by the acceptor's state.

## 2. The filters in the Rust core

Every filter is listed with its location and its class. "Model" says what
the model would say about the same message.

### 2.1 The ingress guard (all content messages)

`src/ingress-policy.rs`, `guard`, called before any handler.

| Filter | Code | Model | Class |
| --- | --- | --- | --- |
| `slot <= committed` → `Drop(StaleSlot)` | `guard` | A legal `freePromise`, `boundPromise` or `acceptance` at that slot (the model has no frontier). Dropping it loses nothing: the slot is chosen, S6 already holds, and no later guard at that slot can produce a second choice (`theorem8`). | **Restriction** |
| `incoming < promised` → `Drop(ViewMismatch)` | `guard` | The global model has no view. In the concrete acceptor model, `promise` refuses `b ≤ maxBal` and `accept` refuses `b < maxBal`; the message is exactly Lamport's rejected lower ballot. | **Refinement** (of the concrete acceptor) |
| `incoming == promised` → `Continue` | `guard` | Serves the current view's traffic. | Refinement |
| `incoming > promised` → `Promise` | `guard` | A higher ballot from the legitimate primary: the acceptor raises its floor (a `freePromise`/`boundPromise` step) and fetches what it lacks. | Refinement |
| Boot fence: `incoming > promised` → `Drop` | `guard_at_boot_fence` | A fenced node (`Rejoining`, `Joining`) refuses a higher view rather than adopting it. The model has no boot state. A node that is not yet a member of any era refuses everything: it is absent from `A`, and no quorum counts it. | **Restriction** |

### 2.2 Normal operation (`src/replica/normal.rs`)

| Filter | Where | Model | Class |
| --- | --- | --- | --- |
| `StatusGate`: not `Normal` and not at boot fence | `plan_prepare`, `plan_commit` | No status in the model. A non-participating acceptor takes no step: stuttering. | Restriction |
| `EraDiscipline`: `era(entry) ∉ {era(view), era(view)+1}` | `plan_prepare` | `epochs.ballot b ≤ epochs.slot i` is the model's era guard on promises; here it is a tighter relation tying the entry's era to the view's. | Restriction, tighter than the model's |
| `PrepareSlotMismatch`: header slot ≠ entry slot | `plan_prepare` | Malformed; the model has no wire. A malformed message is not a protocol event. | Refinement (not an event) |
| `slot ≤ accepted`, held entry differs → `ConflictingEntry` | `plan_prepare` | A second acceptance of a different value at the same ballot would break S6/the value function. The model's `acceptance` guard does not by itself forbid two values at one ballot: `value i b` is fixed at `proposal`, and the proposer sends one value per ballot, so a conflicting entry is a byzantine or buggy sender. | **Refinement** (the invariant "one value per ballot" is in the model's `value` field) |
| `slot ≤ accepted`, held entry equal → re-acknowledge, no append | `plan_prepare` | `accepted i a b` already holds; the model's `update` is a disjunction so re-adding it changes nothing: stuttering. | Refinement |
| `GapDetected`: `entry.slot ≠ accepted + 1` → drop and fetch | `plan_prepare` | The model's `acceptance` has no contiguity guard: acceptance at slot `i` is independent of `i−1`. The reason for the rule is the cumulative `PrepareOk` (VRR-2012 §4): an acknowledgement for slot `k` vouches for every slot at or below `k`, so a replica that accepted `n + 1` while lacking `n` would vouch for an entry it does not hold, and a quorum of such replicas would let the primary commit `n` while no replica but itself held it. The rule is the local invariant that makes the acknowledgement honest. | **Restriction** (the model, with a global history and per-slot acceptance, tolerates the dropped message as lost) |
| `InvalidSystemOperation`: a system entry that does not fold | `plan_prepare` | The model's `topology` is static per history (`StaticFrame`). A configuration change is an era step the model fixes as `epochs`, not something a message can write. An invalid system operation is not an event. | Refinement (not an event) |
| `CommitFold::Breach` below the arriving slot → `breach_plan` (fault) | `plan_prepare`, `plan_commit`, `finish_commit_quorum` | Committed history that the configuration cannot hold. In the model this cannot occur for a `Reachable` history; it is a contradiction between the journal and the topology, which only a host that lost or corrupted state can produce. | **Extension** (a fault transition; see section 3) |
| `PrepareOkNotPrimary`: not the primary | `plan_prepare_ok` | A proposer counts votes only for its own proposals; a message to a non-proposer is not an event for it. | Refinement |
| `ViewMismatch` on `PrepareOk` | `plan_prepare_ok` | As the ingress guard. | Refinement |
| `UnknownSender`: sender not in configuration | `plan_prepare_ok`, `plan_fuse_ok` | `QI`/`QII` quantify over acceptors in the configuration; a sender outside `A` is in no quorum. | Refinement |
| Learner (weight 0): vote dropped, standing commit question asked | `plan_prepare_ok` | A weight-0 member is in no weighted quorum. | Refinement |
| `SlotNotOutstanding`: `slot ≤ committed` or no proposal record | `plan_prepare_ok` | A delayed duplicate: `accepted` already holds. Stuttering. | Refinement |
| `DuplicatePrepareOk`: sender already counted | `plan_prepare_ok` | The model's `accepted` is a predicate: a second copy of the same fact is nothing. | Refinement |
| Commit cascade: a slot commits when its `QII` is met and every earlier one holds | `commit_cascade_frontier` | This is the `choice` guard with the pipeline's contiguity. | Refinement |
| `SplitBatch` → `FuseRefusal` | several | A run of system entries commits as one era; the model commits eras atomically in `epochs`. | Refinement |

### 2.3 View change (`src/replica/view_change.rs`), transfer and recovery

| Filter | Count in the tree | Model | Class |
| --- | --- | --- | --- |
| `StaleEvidence`, `StaleViewChange`, `EvidenceNotCollected`, `StartViewFromStaleView`, `StartViewNotFromPrimary`, `MalformedViewChange` | 15 | The model has **no view-change transition at all**. Its `proposal` guard requires a `QI` quorum of promises; the implementation obtains that quorum through the view-change protocol, which is where a new ballot is established. Each refusal is a refusal to count evidence that would not satisfy the `proposal` guard. | **Restriction** of an **unmodelled** protocol phase. See section 4. |
| `UnevaluableEra`: era outside the retention window | 7 | `promisedTopology` bounds a promise's ballot era by the slot's era. | Refinement |
| `UnknownSender` | 4 | As above. | Refinement |
| `GapDetected`, `StaleTransfer`, `MalformedTransfer`, `TransferNotServed` | 12 | State transfer is how a replica obtains entries another has accepted. The model's history is global, so transfer is not a transition; refusing to serve or accept a transfer is loss. | Restriction |
| `ReincarnationRefused` | 3 | No reincarnation in the model; identity is fixed. | Restriction of an unmodelled phase |
| `PlanAborted` | 3 | Admin plan execution; not protocol. | Not in the model; outside the core's subject |

### 2.4 Tick and timeouts (`src/replica/mod.rs`, `plan_tick`)

| Behaviour | Model | Class |
| --- | --- | --- |
| Genesis promotion on a tick | No genesis in the model; `emptyHistory` is the start. | Implementation start-up |
| `primary_timeout` ticks of silence → `StartViewChange` | No time in the model. A timeout that produces nothing is stuttering; one that produces a view change is section 2.3. | Liveness only; outside the model |
| `Tick` on a faulted node → refused | No faults in the model. | Extension (section 3) |

## 3. Panics, asserts, expects and faults

### 3.1 Compile-time layout asserts

`src/ids-model.rs` (16), `src/configuration-model.rs` (3), `src/wire-codec.rs` (2):
`const _: () = assert!(size_of::<T>() == ...)`. These are type-level facts about
the wire layout, checked at compile time. They cannot fire at run time and
have no protocol content. **Harmless**; they are how the wire format is made a
compile-time property.

### 3.2 `expect` on arithmetic that the code has just proved

`src/journal-seam.rs` (10), `src/wire-codec.rs` (8), `src/message-model.rs` (3),
`src/configuration-model.rs` (4), `src/replica/mod.rs` (4), `src/replica/reconfiguration.rs` (7).

Examples: `.expect("`from < through <= u64::MAX`, so `from` has a successor")`,
`.expect("slab length fits u64")`, `.expect("tag discriminants fit in a u8")`.
Each is a cast that succeeds because of a bound established a few lines
above. They are reachable only if that reasoning is wrong. In Rattle these
become **proof obligations**: the bound is a `requires` or a `prove!`, and
there is no `expect`. **Class: latent panic**. None has been observed to
fire; each is a place where the Rust code trusts an argument the Rattle code
must prove.

### 3.3 `unreachable!`

`src/quorum-check.rs:269` ("the fast scan and the thorough pass decide the
same predicate") and `src/configuration-model.rs:693` ("genesis and batch
operations never reach the in-era applier"). Both state an invariant of the
code's own control flow. In Rattle: the exhaustive `match` makes the second
unrepresentable; the first is a theorem that two implementations agree.
**Class: latent panic, removable by construction.**

### 3.4 Sticky faults (`Fault::IllegalTransition` and friends)

The `invariant::legal` gate (`src/invariant-check.rs`) runs on every
publish and, on failure, the node declares `Fault::IllegalTransition` and
refuses every later input (`PlanRefusal::Faulted`). The same fault is declared
by `breach_plan` when committed history does not fold.

The model has no fault state. A faulted node takes no further steps, which
in the model is a crashed acceptor: it is simply absent from later quorums.
So a fault is **crash**, which the model tolerates.

The difference is what the fault says about the code. `invariant::legal`
exists because the Rust code does not prove that each transition preserves
the progress invariants; the gate checks them at run time and crashes on
failure. In Rattle, each transition **proves** the invariants, and the gate
has nothing to check. The fault paths should not exist in the Rattle core.
A transition that cannot preserve an invariant must be refused before it is
a candidate, never published-then-detected.

Finding: the fault paths are the Rust code's admission that its invariants
are checked, not proved. They are the largest single reduction available
to the Rattle port: proving the transition removes the gate, the fault
state, the sticky-fault rule, `PlanRefusal::Faulted`, `PublishRefusal::Faulted`,
`rule5_sticky_fault`, and `TransitionOutstanding`.

One genuine exception: `Fault::IndeterminatePersistence` is about the host's
storage, which the RFC already leaves to the host.

### 3.5 The panic in the C ABI

`src/c-abi-seam.rs`: `uvr_replica_progress` panics on a NULL replica; the rest
return sentinels. `catch_unwind` wraps `provision` and `step`. This is the
adapter, not the core. It leaves with the adapter.

## 4. What is in the code and not in the global history

Three protocol phases in the Rust core have **no transition** in the global
history:

1. **View change** (`StartViewChange`, `DoViewChange`, `StartView`,
   `PlannedViewChange`, the evidence ranking, history selection).
2. **State transfer** (`GetState`, `NewState`, chunking, the gap fetch).
3. **Reincarnation and recovery** (`Reincarnation`, `GossipRequest`, boot
   fences, the tick-driven genesis promotion). Crash detection is a host
   obligation. The core is sans-I/O and diskless on its critical path, and the
   model states nothing about it by design (section 7).

The local obligations of the first two are stated and proved on a replica's
own state: `UVR.Core.Journal` (the contiguous prefix behind a cumulative
acknowledgement), `UVR.Core.Commit` (the commit frontier as a prefix of
slots the history can choose, and application agreement) and
`UVR.Core.ViewChange` (the selected history keeps every committed slot;
installing a suffix keeps lower entries, takes the suffix and refuses a
conflicting or short one). Each carries its premises as hypotheses: the
intersection of the view-change quorum with the commit quorum, the fact that
reports of one view agree on their common prefix, and the induction over
views.

What the global history still lacks is the transition itself. Its `proposal`
guard says "a `QI` quorum promised this ballot" and nothing about how a
replica comes to hold such a ballot, which is what a view change does. A
Rattle view-change handler can be proved to preserve the local state
invariant against the premises above, but there is no `GStep` for it to
refine to, so no theorem connects it to agreement. For these phases the
Rattle statement is: **local obligations proved against stated premises;
no refinement to the global history**, until the history gains a guarded
view-change transition. The alternative is that the Rattle core takes ballot
changes as **inputs** from an unproved driver and proves agreement
conditional on them.

## 5. Summary

| Class | Count of sites | Verdict for the Rattle core |
| --- | --- | --- |
| Restriction (drop what the model allows) | ingress slot filter, status gate, boot fence, contiguous-prefix rule, era discipline, all view-change/transfer/recovery refusals | Keep as `requires` on the handler; the boundary drops the rest. Sound. Shrinks the state space. |
| Refinement (the model's own guard, or a non-event) | ballot floor, conflicting entry, duplicate, unknown sender, learner, non-primary, malformed | Keep; each is one Lean guard or "not an event". |
| Latent panic (`expect`, `unreachable!`) | 33 sites | Becomes proof obligations; none survive. |
| Fault transitions (`invariant::legal`, breach) | the whole gate and sticky-fault machinery | Remove: prove the transition instead of checking it after. |
| Host fault (indeterminate persistence) | `IndeterminatePersistence` | Host obligation per RFC section 9. |
| Phases with no global transition | view change, state transfer, reincarnation | Local obligations of the first two are proved in `UVR.Core.ViewChange`; no refinement to the global history (section 4). |

The Rattle core is therefore smaller than the Rust core in every dimension
that matters for proof: no post-hoc legality gate, no fault state, no
`expect`, no filter inside a handler. What remains is a state record with an
invariant, one pure function per `GStep`, and a refusal value for inputs the
guard does not admit.

## 6. How the code establishes the model's guards

The global history states its guards as facts. A replica has only messages,
so each guard has a counterpart in the code: the evidence by which a replica
accepts that the fact holds. These counterparts are refinements when the
evidence matches the fact, and each states a premise the Rattle core carries.

| Grade | Rule | Rust enforcement | Model |
| --- | --- | --- | --- |
| --- | --- | --- | --- | --- |
| 1 | The sender is the primary of the view it names | `ingress::guard`, `Diagnostic::SenderNotPrimary` | Covered by the system model. The model and the code assume a non-Byzantine cluster on authenticated, integrity-protected channels, so a message's sender is who it says it is. The check reads the model's `proposed i b` from the header view and `primary(view)` | Ruling, section 7 |
| 1 | An entry's era is the view's era or its successor | `Diagnostic::EraDiscipline` | Present. An accepted ballot's era is at most its slot's era (`UVR.Core.Commit.accepted_era_le`, axiom-free): an acceptance follows a proposal, a proposal rests on a quorum's promises, and every promise at a slot is bounded by that slot's era, which the applied operations fix. The code's window is this bound read at the boundary | Covered |
| 2 | One value per ballot at an acceptor | `Diagnostic::ConflictingEntry` | Present: `value i b` is a function and `acceptance` records the ballot only | Covered |
| 2 | Votes come from distinct, weighted members | `DuplicatePrepareOk`, `UnknownSender`, weight-0 learners | Present: `q a` is a predicate over acceptors, so a member counts once or not at all | Covered |
| 2 | A ballot at or below the floor takes no promise and no acceptance | `ingress::guard` less/equal/greater; the acceptor's promised ballot | Present for the concrete acceptor (`Acceptor.promise`, `Acceptor.accept`) and as `freeLe`/`boundLe` on `acceptance` | Covered |
| 3 | Nothing observable is released before the state supporting it is stable | plan/publish/confirm, three-way stability | Absent by design: the model is of a volatile protocol and says so | Host obligation (RFC section 9); not a model gap |

What the grades mean. Grade 1 rules are how a replica establishes a
guard the history states as a fact: the code has the evidence, and the Rattle
core carries the correspondence as a premise of its handlers. Grade 2 rules
are already the history's own facts, and the code's check is the same fact
read from a message. Grade 3 is outside the model on purpose.

The Rattle core proves the local obligations of `UVR.Core.Journal`,
`UVR.Core.Commit` and `UVR.Core.ViewChange` as invariants of its own state,
with the same premises. Ballot changes are inputs until the global history
gains a guarded view-change transition.

## 7. Rulings

These settle the open questions of this audit. Each is a property of the
system as it is, not a task.

**The phase-one promise is a transition of the model.** A replica adopts a
new ballot on the reports of a quorum, and the new primary may then propose.
The model gains a guarded step for it. Its quorum is the phase-one quorum
family of the new ballot's era, which is what makes the third quorum overlap
(`QII_e` with `QI_{e+1}`) the view-change protocol's requirement, as the paper
states. The reports themselves are the existing promise steps.

**The premises of the selection theorem are obligations of the port.** That
reports of one view agree on their common prefix, that an accepted slot
survives an install, and that a primary's counted acknowledgements imply the
history's acceptances are each to be proved from the definitions already in
the model, or carried as named premises of the Rattle handlers.

**Recovery and crash detection are the host's.** The core is sans-I/O and
diskless on its critical path. How a host detects a crash, by a boot fence
written to a superblock or by any other means, does not enter the model or
the core. The code states this at the boundary and changes nothing else.

**The system model is non-Byzantine.** Messages arrive on authenticated,
integrity-protected channels (the reference host uses TLS~1.3 with a shared
key and AES-GCM), so a message is from the identity it names and is unmodified.
The model's `proposed i b` is a fact of the history, and the code's check of the
sender against the primary of the view is how a replica reads that fact from a
message. Nothing more is stated or proved.

**Eras follow the log, and that is a theorem.** `ErasFollowTheLog` and
`eras_follow_the_log` state and prove Turner's condition: the era of an accepted
ballot is at most the era of its slot, and a chosen ballot's era is within one
of it. The era of a slot is fixed by the committed log prefix, since a replica
applies that prefix to its clone of the membership. The ballot
$b = (\mathit{era}, \mathit{view})$ at which a slot is accepted therefore carries
the era the applied operations have established. The code's era window is that
bound read at the boundary, and the ballot `b = (era, view)` carries the era
whose membership selected its sender.

**Proof replaces crash-on-corruption.** The Rust crate checks invariants after
each transition and kills the process on a violation (`invariant::legal`,
`expect`, `unreachable!`). That is what an unproved implementation must do. The
Rattle core proves each transition preserves the invariant, so the gate, the
fault state and the aborts have no counterpart there. This is the purpose of
the port, not a defect of the reference.

**The publication handshake is a style difference, to be reviewed.** The
Rust crate's plan, publish and confirm steps and its persistence effects
express the host's durability contract in code. The Rattle core returns a
candidate state and a persistence intent instead. Whether aligning the Rust
crate to the Rattle shape is acceptable is an ergonomics question for later.

**The RFC is committed only with a checked Rattle proof.** Until the compiler
on the target checks a proof, the port's specification stays out of the
repository's history.
