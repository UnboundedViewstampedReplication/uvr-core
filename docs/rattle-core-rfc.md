# RFC: A formally verified sans-I/O UVR core in Rattle

Status: this RFC is the specification and compliance target. The `uvr-core`
crate under `rattle/examples/` has checked AnTT proofs for its concrete
guards, state invariants and handler contracts. It does not yet meet
section 12: cross-ballot agreement, era discipline and view-change evidence
are not proved at the crate, and the section 8 refinement is not complete.
Open obligations are tracked as GitHub issues #264, #254 and #255.

## 1. Purpose

The deliverable is a **Rattle library component**, not an application, host,
framework, operating system, or port of the Rust crate's implementation. It
implements the UVR consensus algorithm as a pure transition function and
is specified, in AnTT, to preserve the safety invariants of the
UVR model.

The component accepts one typed input at a time. It returns a candidate state,
an explicit persistence requirement, and an ordered list of inert output
commands. Output commands describe peer messages and application upcalls. The
component performs no persistence, messaging, or application action itself.

The verified artefact has one central equation:

```text
transition : State -> Input -> Outcome

Outcome =
    Rejected Refusal
  | Accepted {
        candidate : State,
        persistence : PersistenceIntent,
        outputs : List Output
    }
```

The host supplies the current state and input, publishes the returned candidate
under the durability contract, and performs the returned outputs. There is no
hidden process state, callback, queue, clock, file, socket, thread, or runtime
service beneath this interface.

The Rust implementation is a source of protocol knowledge and counterexamples.
Its data structures, module boundaries, optimisation machinery, C ABI, and host
integration are not specification requirements.

## 2. Normative language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**,
**SHOULD**, and **MAY** are to be interpreted as described in RFC 2119 and
RFC 8174 when, and only when, they appear in capitals.

## 3. Verification claim

A compliant implementation establishes all of the following:

1. **Functional correctness of the component.** Every accepted transition
   satisfies the UVR state invariant and corresponds, through a stated
   abstraction relation, to zero or more guarded transitions of the formal UVR
   history, or to stuttering.
2. **Agreement.** In every reachable composition of compliant replicas, two
   choices for the same slot have the same value.
3. **Application safety.** An application upcall is emitted only for a chosen
   operation, in contiguous slot order, and no compliant execution emits
   different operations for the same slot.
4. **Output legitimacy.** Every emitted protocol message is justified by the
   quorum evidence, ballot, era, and local history required by its transition.
5. **Determinism and totality.** Equal states and inputs produce equal outcomes.
   Every input produces an acceptance, an idempotent no-op, or a named refusal.
   There is no unspecified wraparound, panic path, or partial state update.
6. **Termination of each transition.** Each call to `transition` terminates.
   This is not a claim that the distributed protocol is live or that a host
   performs the returned commands.

The proofs MUST be checked by AnTT as part of the Rattle library. A comment or
test citing a Lean theorem is not a substitute for a checked Rattle proof. The
Lean development is the mathematical specification and the source of the
invariants and proof argument. Translating that argument into checked AnTT is
valid; asserting its conclusion as an unproved axiom is not.

No claim about an executable is made merely by verifying this library. A binary
correctness claim additionally requires Rattle's backend refinement theorem for
that target and build. That backend claim is separate from component
compliance.

## 4. Scope of the algorithm

The component implements the semantic UVR protocol, including:

- opaque client operation proposals;
- phase-one promises and the selection of a proposal from the greatest accepted
  ballot reported by a phase-one quorum;
- normal prepare, acknowledgement, and commit processing;
- phase-two quorum choice using the quorum family of the slot's era;
- view fencing and view-change evidence;
- selection and installation of retained history during view change;
- logical state transfer for a replica missing required history;
- era-aware quorum evaluation and committed configuration changes;
- application delivery of the committed contiguous prefix.

Configuration changes are protocol operations in the replicated history, not an
administrative application embedded in the component. The pure configuration
fold checks membership, weights, succession, and the required cross-era quorum
overlap. Planning a sequence of administrative changes, rendering it as JSON,
and answering an operator are outside this component.

Recovery and state transfer operate on typed protocol state. Fresh host or node
identity generation, dirty-boot detection, marker files, and cluster-manager
policy are host concerns. They may supply inputs or initial state, but they are
not additional algorithm hidden inside the transition function.

Every state-changing handler MUST have a mapping to the formal model. A handler
whose semantics are absent from that model does not acquire safety by being
implemented or tested. The model and the checked proof must cover it before the
handler can be part of a compliant core.

## 5. Public semantic boundary

### 5.1 Inputs

The public input alphabet is typed and closed:

```text
Input =
    Propose Operation
  | Receive { from : NodeId, message : Message }
  | Tick { at : Tick }
  | RequestViewChange { target : Ballot }
  | Applied { slot : Slot }
  | Checkpointed { through : Slot }
```

`Propose` carries an operation identifier and an opaque payload. The component
does not inspect the payload, interpret it as an application command, or
deduplicate it. Configuration operations use a distinct, core-defined operation
payload at the protocol level; application payloads remain opaque.

`Receive` carries an already decoded semantic message. Byte decoding, network
framing, checksums, and transport authentication do not enter the core.

`Tick` carries a host-supplied value. The core compares tick values but never
reads a clock or assigns physical meaning to their units. A timeout is an
ordinary deterministic input and is replayable in a test or proof.

`RequestViewChange` requests the ordinary fencing and evidence protocol. It
does not install a view directly and does not bypass any quorum guard.

`Applied` reports completion of a previously emitted application upcall. It
carries no application result. Application results never re-enter consensus.

`Checkpointed` authorises logical history reclamation only within the frontier
already applied and committed. Physical files and storage segments are not
represented in the core.

Inputs reporting host persistence outcomes are unnecessary at this functional
boundary. The caller owns the candidate until its persistence requirement has
been met. An indeterminate persistence result forbids publication and continued
use of that candidate under the host contract in section 9.

### 5.2 Messages

`Message` is the closed semantic vocabulary needed by the algorithm in section
4. It includes normal-operation messages, view-change messages, state-transfer
messages, and the era evidence required to authenticate their configuration.

Messages contain values such as ballots, slots, log entries, history suffixes,
and quorum evidence. They do not contain pointers, host handles, callbacks,
socket addresses, or serialisation state.

A message is not trusted because it decoded successfully. Its handler MUST
check all applicable semantic guards, including:

- sender and primary legitimacy;
- ballot and era compatibility;
- slot and frontier admissibility;
- uniqueness of votes and evidence contributors;
- membership of every contributor in the claimed quorum;
- contiguity and agreement of supplied history;
- the value-selection rule for a proposal;
- the cross-era overlap conditions for a configuration change.

`Receive` handles the complete semantic message alphabet. Entering or joining a
view change broadcasts `StartViewChange`; `retained` remains the last normal-view
ballot rather than becoming the proposed target. A fence quorum, including the
node itself, precedes evidence collection. Each node then records its own
retained ballot, accepted and committed frontiers, suffix and suffix base, and
sends `DoViewChange` to `primary(target)`; the primary keeps its own evidence
locally. `DoViewChange` is never a fence vote.

At `primary(target)`, a distinct view-change evidence quorum selects history by
the full retained ballot in lexicographic `(era, view)` order, then by accepted
frontier. The winner's committed frontier is the maximum truthfully reported
committed frontier, bounded by the selected acceptance. Installation uses the
ordinary guarded suffix installation, re-seeds proposals for the uncommitted
tail, applies the newly committed client prefix in slot order, and broadcasts
`StartView` without forwarding it. Era proofs derive from a corresponding
`EraRecord` and its committed establishing operation; an unavailable record or
operation refuses as `UnevaluableEra` rather than manufacturing evidence.
`StartView` derives the suffix base as `accepted - length(suffix)`. `Install` and
`Transfer` use the same installation guard and publish
`HistoryWrite::InstallSuffix`. Refusals are atomic and preserve the stale-view,
stale-evidence and illegal-install names. Era-indexed quorum configuration and
global history refinement are separate obligations.

Malformed, stale, duplicate, conflicting, and unauthorised messages have
explicit outcomes. No handler partially applies a message and then refuses the
remainder.

### 5.3 Outputs

The local transition contract proves the structural invariants: soundness,
slot ordering, frontier bounds, and preservation of previously committed
entries. On the primary quorum-driven path it constructs choice evidence from
`Proposal { slot, ballot, value, oks }` and the primary's exact local journal
acceptance, and preserves `Backed` for newly committed entries. A backup's
carried `Commit` frontier has no vote-bearing payload, so its `Backed`
justification is not a backup-local theorem: authenticated non-Byzantine
primaries emit `Commit` only after quorum evidence, and the reachable-history
global refinement establishes that fact. The universal local boundary
therefore does not claim to derive global evidence from a carried datagram.

The output alphabet is equally small:

```text
Output =
    Send {
        to : NodeId,
        era : Era,
        message : Message
    }
  | Apply {
        slot : Slot,
        operation : Operation
    }
```

`Send` is an instruction to transmit one typed message to one named peer. The
era is explicit because overlap processing can send protocol copies authorised
by different eras. The host MUST NOT infer or rewrite it.

`Apply` is an application upcall represented as data. It instructs the host to
apply exactly the identified operation at exactly the identified slot. The
component does not invoke the application and does not wait for its result.

The output list is finite, ordered, and returned atomically with the candidate.
A rejected transition has no outputs. A pure observation or diagnostic MAY be
included in a refusal value, but logging, metrics, JSON, tracing, and diagnostic
storage are not outputs of the consensus component.

### 5.4 Persistence requirement

`PersistenceIntent` describes only logical changes that the host must make
durable before publishing the candidate and releasing dependent outputs:

```text
PersistenceIntent =
    Unchanged
  | Changes {
        progress : Option ProgressRecord,
        history  : List HistoryWrite
    }
```

`HistoryWrite` identifies an accepted entry or a selected history suffix. It
does not name a file, device, transaction, or storage technology. `Unchanged`
requires no barrier before candidate publication. The host's declared
volatile, forced, or wider-transaction profile determines what satisfying the
intent means, not the logical content of the write.

### 5.5 Construction and restoration

Pure checked constructors establish valid initial and restored states:

```text
initialise : InitialConfiguration -> NodeId -> Result State ConfigurationError
restore    : PersistedState       -> Result State RestorationError
```

No constructor generates identity, reads storage, contacts peers, or chooses a
fresh view. Validity is established once and preserved by every transition.
Invalid configurations and incoherent persisted states are refused before a
`State` exists.

## 6. Minimal state and data representations

The implementation MUST use the simplest representations that express the
protocol and its proofs. It MUST NOT reproduce the Rust crate's storage and
optimisation architecture merely because that architecture exists.

The required semantic state is:

```text
State {
    identity          : NodeId,
    configuration     : EraConfiguration,
    progress          : Progress,
    history           : AcceptedHistory,
    quorum_evidence   : QuorumEvidence,
    transfer          : TransferState,
    reclamation       : ReclamationFrontier
}
```

`Progress` contains the current ballot, retained ballot, lifecycle status, and
accepted, committed, and applied frontiers. `AcceptedHistory` is the logical
mapping from slots to operations and their ballots. `QuorumEvidence` contains
only evidence for in-flight protocol decisions. `TransferState` describes
logical missing ranges and received entries. Physical storage layout is absent.

The minimal construction vocabulary is:

- dependently typed records and enumerations;
- bounded or unbounded integer values with explicit, proved arithmetic;
- immutable lists for messages, outputs, history fragments, and evidence;
- finite association lists with uniqueness invariants where lookup by node or
  slot is required;
- pure recursion or folds with checked termination arguments;
- Boolean decision procedures accompanied by equivalence proofs to their
  mathematical predicates.

There is no requirement for hash maps, mutable vectors, segmented journals,
arenas, caches, memoisation, batching buffers, or specialised iterators. A more
efficient representation is admissible only with the same public semantics and
proofs. Simplicity of the invariant and transition proof takes precedence over
data-structure sophistication.

Mathematical natural numbers in the model MAY be represented by bounded machine
integers only if the executable domain is explicit and every overflow is
refused without changing state. Wrapping arithmetic is never compliant. A
bounded representation proves the algorithm over that representation's stated
domain; it does not silently strengthen the theorem to unbounded execution.

## 7. State invariants

Every value of public `State` satisfies a proved invariant. At minimum it
includes:

1. `applied <= committed <= accepted`.
2. Accepted history is slot-contiguous up to the accepted frontier, apart from
   explicitly represented and proof-covered retention boundaries. A handler
   emits an acknowledgement for slot `k` only when the state holds every slot
   up to `k`: the acknowledgement is cumulative, and this clause is what
   makes it honest.
3. No slot contains two conflicting entries.
4. The current and retained ballots are ordered as the protocol requires.
5. Every accepted entry has the provenance required by its ballot and era.
6. Every banked vote or promise is attributable to a distinct eligible member.
7. No quorum is counted from a member count rather than the applicable quorum
   family and weights.
8. Every committed configuration change satisfies the required intra-era and
   cross-era intersection conditions.
9. Application delivery never exceeds the chosen contiguous prefix.
10. Reclamation never removes state still required by the protocol or by an
    outstanding output.

These are executable-state invariants. They complement, rather than replace,
the history invariants in the Lean UVR model.

Invalid peer input does not manufacture a valid-looking new state. Rejection
leaves the input state unchanged and releases no output. An impossible local
state is a proof failure to eliminate, not an undocumented runtime branch.

## 8. Refinement to the UVR model

### 8.1 Abstraction

The proof defines an abstraction from composed concrete replica states and
in-flight typed messages to the UVR history. The abstraction records promises,
proposals, acceptances, choices, values, ballots, slots, and era topology. It
ignores representation details that do not change those facts.

A single concrete handler MAY correspond to several abstract events. For
example, installing a selected history and releasing its commit upcalls can
require several abstract steps. Conversely, ticks, duplicate messages,
refusals, and observations can stutter.

The required local refinement theorem has this shape:

```text
forall state input outcome,
    Invariant state ->
    WellFormed input ->
    transition state input = outcome ->
    match outcome with
    | Rejected _ =>
        Abstract state stutters and no output is released
    | Accepted result =>
        Invariant result.candidate and
        there exists a finite sequence of GSteps, or stuttering,
            relating the abstract pre-state and post-state and
        every result.output is justified by that sequence
```

`WellFormed` is not a licence to discard arbitrary hostile messages before
verification. Arbitrary decodable inputs remain within totality and safety.
Only genuinely unrepresentable values, such as a finite list exceeding the
implementation's stated representation bound, belong to the interface domain.

### 8.2 Guard correspondence

The checked correspondence includes the following semantic cases:

| UVR guarded event | Concrete obligation |
| --- | --- |
| `freePromise` | No conflicting prior acceptance exists, and the promised ballot satisfies its era bound. |
| `boundPromise` | The reported previous acceptance is the greatest required by the rule, is below the new ballot, and fixes the proposal value. |
| `phaseOne` | The ballot is fresh, a phase-one quorum of the new ballot's era reported promises, and its value is selected from the greatest previous acceptance in that quorum. |
| `acceptance` | The proposal exists and no higher promise forbids acceptance. |
| `choice` | A phase-two quorum of the slot's era accepted one ballot and value, with the required epoch bound. |
| `multiPromise` | Any normalisation is abstractly a no-op. |

View change, state transfer, and reconfiguration use the same rule: their
concrete guards must establish the premises of the corresponding formal
transitions. Extra local bookkeeping must stutter or preserve the abstraction.
It cannot weaken a quorum, value-selection, ballot, or era guard.

### 8.3 Composition and agreement

The library defines a global composition containing finitely many replica
states and an unordered message medium. The medium may lose, duplicate, delay,
and reorder messages. Global transitions select one replica and one enabled
input, apply its public transition function, publish its candidate, and place
its `Send` commands in the medium. `Apply` commands are observed as ordered
application events.

No fair scheduler is required for the safety theorem. Liveness, fault detection,
retransmission strategy, and eventual delivery are not part of agreement.

The checked global theorem is:

```text
Reachable global ->
Chosen global slot ballot1 ->
Chosen global slot ballot2 ->
Value global slot ballot1 = Value global slot ballot2
```

The application agreement corollary states that `Apply` observations for one
slot carry the same operation at every replica. Both theorems quantify over all
reachable finite executions, not a selected test schedule.

The proof MAY reproduce the Lean invariant and agreement argument in AnTT and
use refinement to instantiate it. Every lemma used by that argument MUST be
checked in the same proof environment or be an explicitly declared property of
the mathematical primitives.

## 9. Host publication and durability contract

The component computes; the host publishes. For an accepted result, the host
performs this order:

1. retain the old state as the only published state;
2. satisfy the returned `PersistenceIntent` for the candidate's logical
   progress and history changes;
3. publish the candidate atomically as the state for the next input;
4. release dependent `Send` and `Apply` outputs in their returned order;
5. feed later application completions back as ordinary inputs.

For a volatile host, publication in memory is the declared persistence level.
For a durable host, no message or upcall depending on a state change may be
released before the corresponding storage barrier. The proof does not assume
that calling a storage API made data durable.

A definite persistence failure leaves the old state published and releases no
dependent output. An indeterminate result is fatal to that publication attempt:
the host MUST NOT guess which state survived, release dependent outputs, or
continue from the candidate. Controlled restoration establishes a coherent
state before the component is used again.

The host serialises transitions for one replica. Concurrent calls against the
same published state are outside the component contract. Different replicas
remain independent and are composed only by the global model.

These obligations are assumptions about a host using the component, not hidden
features to implement inside it. A host seeking an end-to-end system proof must
discharge them separately.

## 10. What is deliberately absent

A compliant core contains none of the following:

- an operating-system interface or Linux process runtime;
- socket, file, clock, random-number, thread, or allocator APIs;
- FFI, C ABI, opaque pointers, or foreign callbacks;
- byte codecs, JSON, text protocols, or transport framing;
- executable entry points, command-line interfaces, or demo applications;
- Maelstrom, Java, Python, C, or Rust hosts;
- logging frameworks, metrics registries, or observation seqlocks;
- administrative plan solvers or operator response formats;
- physical journal segments, marker files, or checkpoint file formats;
- network retransmission loops or timer threads;
- performance optimisations without a protocol need and a proof obligation.

Rattle's repository contains formal models of x86 execution and Linux process
behaviour and can execute programs on those models. That is not a proof that the
Linux kernel implementation itself is correct, and neither claim is needed here.
The pure component depends on neither Linux nor its model.

The component does not require a verified AArch64 backend in order to state or
check its source-level algorithm theorem. Conversely, compiling it for AArch64
without a backend refinement proof does not justify a theorem about those
AArch64 bytes. The two claims remain distinct and explicit.

## 11. Proof and test artefacts

The Rattle package contains:

- the public state, input, message, output, and outcome types;
- checked constructors and the single public transition function;
- Boolean guard procedures and proofs relating them to protocol predicates;
- the concrete state invariant and preservation proofs;
- the abstraction relation and local refinement proofs;
- the global composition, reachability, agreement, and application-safety
  proofs;
- black-box tests through construction and `transition` alone.

Tests exercise the whole component as a public-interface black box. Small
configuration and guard domains use exhaustive enumeration. Larger domains use
property-based generation constrained by proved invariants. Loss, duplication,
reordering, stale views, repeated delivery, conflicting entries, invalid
quorums, era boundaries, and frontier limits are generated behaviours, not
hand-picked success demonstrations.

Differential comparison with the Rust implementation MAY detect behavioural
disagreement, but agreement with Rust is neither the specification nor a proof.
A difference is resolved against the formal UVR model.

Proof auditing checks that no protocol guard or agreement conclusion is supplied
by `sorry`, an unproved axiom, an opaque foreign contract, or a test-only
assumption. Tests support the proof artefacts; they do not replace them.

## 12. Compliance definition

An artefact is a compliant formally verified sans-I/O UVR core only when all of
these statements hold simultaneously:

- It is a Rattle library exposing the pure semantic boundary in section 5.
- Its implementation uses no I/O, hidden global state, foreign code, or host
  callback.
- It implements the protocol scope in section 4 without silently ignoring an
  input class or omitting a required guard.
- Its public transitions are deterministic, total over the stated domain, and
  proved to terminate.
- Its checked AnTT proofs establish state-invariant preservation, guarded
  refinement, global agreement, and application safety.
- Its output commands and persistence ordering match the host contract.
- Its proof claims identify any representation bounds and trusted mathematical
  primitives precisely.
- Its tests exercise only the public component boundary and cannot pass because
  a handler is stubbed or a refusal is silently accepted as success.
- It makes no executable, operating-system, liveness, or host-durability claim
  beyond what its separate proofs establish.

Anything less may be a prototype, a host, a codec, a Rust compatibility layer,
or an unverified Rattle program. It is not the component specified by this RFC.
