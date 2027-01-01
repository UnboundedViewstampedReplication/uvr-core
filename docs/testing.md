# The testing regime

This document states what the tests of this crate ARE: the three styles, the
roles they run against, and the layering that makes the small tests
trustworthy. The placement rules (no test modules under `src/`, everything
through the public interface) are [tests/README.md](../tests/README.md); the
discipline bullets are in `AGENTS.md`. This is the regime those rules serve.

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.

The crate publishes a proof ladder (Lean), TLA+ models, a Maelstrom
fault-injection harness and this test corpus. No layer claims the code is
bug-free. The claim is narrower and honest: a reasonable implementation of an
algorithm that has a proof, demonstrated by executable evidence a reader can
check against the artefacts. The Lean proofs are driven by the Leanstral
harness ([RUNPOD.md](../RUNPOD.md)) against an OpenAI-compatible pod
endpoint; it is the dedicated lane for the proof obligations the general
agents are forbidden from. The runbook is [RUNPOD-SMOKE.md](../RUNPOD-SMOKE.md),
entry `just runpod-smoke`. When a Maelstrom run fails, the first thing to try
is the `lin-kv` node's log switch: run the node with `MAELSTROM_UVR_LOG` set
to a file path and read the node log it appends there — one line per event,
the node's name leading, in the process log's one-line grammar. The log never
touches the node's stdout or stderr: stdout is the Maelstrom wire and stderr
is the crash class the harness captures, where crashes, refusals and
violations must appear clearly and never drown in volume — the channels
belong to the application's protocol, not to logging, so the log is bound to
a file by nature, not by preference. An unset switch discards the log, a path
that cannot be opened refuses the start, and the log is therefore off by
default in the battery.

## The three styles

## Multiple expressions of the algorithm

Each algorithm language family owns native evidence for its own
implementation. The two families are Rust and Zig. The Rust family contains
the native production implementation and its Verus-proved sibling; the Zig
family contains its native implementation. The Java/OpenJML solver is a
proof-of-concept expression of the same mathematics, not a third algorithm
language family. These suites exercise the language-level operations,
contracts, invariants and finite domains directly. A foreign caller cannot
replace that evidence: C ABI parity can show equal boundary answers, but it
cannot show that a language's internal proof obligations or native exhaustive
domains were exercised.

The shared C ABI has a separate black-box role. A Python harness sends the
same encoded requests to each implementation that exports the call and
compares statuses and response bytes across the complete shared finite domain.
For the pivot this means complete transition sequences over valid and refused
evidence, ballots, guards, casts, aborts and installs, with each next call
receiving the exact runtime bytes returned by the preceding call. For the
solver calls, parity is claimed only for exported surfaces: the Rust family
exports `uvr_solve`, `uvr_plan`, `uvr_fold` and `uvr_leader`; the Zig family
exports `uvr_fold` and the overlap calls. The Rust Planner and the shared
Reducer domains include refusals and counter boundaries. Domain bounds and enumeration counts
are part of the recorded evidence; a choreography is illustrative and does not
stand in for exhaustion.

The pivot ABI is stateless per call: its request contains the explicit
boundary or runtime bytes and its response returns the next runtime bytes and
verdict. A host retains those bytes between calls, so the protocol is a
sequence of pure transitions rather than hidden library state. The Python
parity harness compares those transitions without taking over native tests.
The pivot parity domain exhausts 1,119,744 three-member `uvr_overlap_open`
requests: all six identity orders, all old/new weight vectors in `{0,1,2}^3`,
all pairs of three-member quorum masks, and leader indices 0 through 3. The
parity choreography also drives one stateful sequence through all eight
overlap calls, named refusal cases, malformed requests and optional C
pointers. The request sweep and choreography are distinct evidence: the
former exhausts that bounded opening-message domain, while the Zig native
suite exhausts the kernel transition lattice.

Deterministic scenario testing and the nemesis battery are separate lanes, and
only one of them is a Maelstrom run. The deterministic scenario tests
force-feed a fixed message sequence to one selected core implementation and
assert the transitions that follow; each implementation carries its own
deterministic suite, and none of it is called Maelstrom, stress or partition
testing. A Maelstrom run is a non-deterministic nemesis run under
`maelstrom/`'s simulated network, and it drives the `lin-kv` node. The Zig
library exports no host or replica seam, so the `lin-kv` nemesis run uses the
Rust family.

Browser JavaScript/WASM is a
different host arrangement with its own host obligations and browser tests;
it does not change the algorithmic parity boundary.

**Manual choreographies.** Hand-scripted message choreographies
(`tests/nonstop_overlap_protocol.rs`, `tests/view_change.rs`,
`tests/reincarnation.rs`). Their job is to show the principle: the reader
follows one walk of the protocol and sees it work. A manual test is a
choreography, never the only coverage of the behaviour it walks.

**Exhaustive over a closed domain — the shield check.** For-loops over every
case a domain admits, run against the public transition function as a black
box: snapshot the state before, deliver the input, snapshot the state after,
and assert one rule: **the after-state differs from the before-state only for
a legal transition**. Dropping a message is doing nothing, and the guards are
cheap comparisons, so there is no pruning and no need for any: brute force
the whole lattice and let the drop assert itself as `after == before`. The
wire-tag matrices (`tests/exhaustive_*.rs`, one file per tag) throw at the
replica every message shape it can receive on the wire, legal and illegal,
forwards and backwards in time. The assertion is the invariant, not a replay
of the implementation. The likely role transitions the shield guards:

- primary → follower: **backing down** (a higher ballot from any member at a
  legal slot), or the fence/evidence quorum of a later view;
- backup → primary: the view-change win (`StartView` installs the new
  history), or the era-boundary nomination operation re-electing the same leader;
- Normal → ViewChange: a higher-view `StartViewChange` fence, or the election
  timeout tick;
- ViewChange → Normal: a new history installed, or a later committed view
  adopted;
- Joining → standby → voter: the joining node tracks its catch-up until a
  committed `Increment` admits it, then it stops tracking the join and emits
  as a regular node (the promise ratchet applies while it still may not
  vote);
- Rejoining → Normal: resumption under the same identity with its state
  currency proven;
- Replaying → Normal: the transferred suffix is re-applied and the node
  catches up;
- any role → reincarnated fresh identity: the old identity is crash-stopped
  and the fresh one starts as an outsider.

A guard no test exercises is a guard nobody has. The invariants are checked
in the test harness, on the state pair — not on a production path: the core
is a total function over immutable state that returns its effects for the
host to drain, so no side effect can corrupt the transition mid-flight and
no production-path validator is owed the critical path.

**Property tests — the tracked things inside a role.** Within any role there
is state that accrues or follows (the primary's proposal bookkeeping, the
planned-overlap latch and its per-sender evidence, a witness's streamed
suffix, a learner's catch-up frontier). Those are the property tests' domain:
generators (`proptest`, 512 cases, shrinking on failure) whose alphabet is
only the messages that legally pass through the shield — a sender among the
few members, a ballot equal to the current or higher, a slot above the
committed frontier, contiguous or gapped. Never a lower ballot, never an
at-or-below-committed slot, never a foreign sender: those omissions are licensed by the
exhaustive layer, and the generator is allowed to be small and obvious
precisely because the shield has already proven that anything it omits is
dropped, refused, or collapses the scenario to a follower. The property then
asserts the tracked state's own invariant (the latch fires exactly when the
quorum completes; the witness's prefix never retreats) against inputs only
the shield admits.

## The keystone: backing down

The replica is split by role (`src/replica/`: normal, view change, transfer,
reconfiguration, reincarnation). A role's exhaustive domain test asserts its
transitions; the one transition every role shares with the leader is
**backing down**: any message, from any member, at a slot ABOVE the
committed frontier, carrying a ballot higher than the current one, must move
the promise to that ballot, and a replica that was leading must stop leading
in the same transition (the ingress ruling is slot-drop-first: at or below
the committed frontier the message is a named drop before its ballot is
read, so the promise never ratchets on committed-slot gossip) — the leader's in-flight tracking (the planned-overlap
machine, the proposal bookkeeping) is cleared in one move, and the node
continues as an ordinary voter. A joining standby holds the same promise
ratchet internally and may not vote until a commit admits it.

Backing down is a guard. Because it is a guard, the property tests of the
leader's accounting never need to generate view-change traffic or stale
ballots: any such message provably collapses the scenario to a follower, so
the generator omits it without loss.

## The matrix

Styles across the replica's statuses (`uvr::progress::Status`), with the
evidence each role carries. A cell naming a file holds; a cell naming a gap is
an acknowledged absence, not a deliberately failing test in `tests/`.

| Role / status | Manual choreography | Exhaustive domain | Property (pruned) |
|---|---|---|---|
| Primary (Normal, leading) | `normal_operation.rs`, `nominate_leader_assignment.rs` | tag matrices + `replica_contract.rs`; **backing-down proof: `tests/exhaustive_backdown.rs`, the 324-case lattice** | **pivot-latch property: `tests/pivot_latch_lattice.rs`, 10,208 cases at sizes 3/4/5/6** (axes: sender ∈ {A,B,C(,D)}, ballot = current or higher, slot = current or gapped; the latch fires exactly when the quorum completes) |
| Backup (Normal, following) | `normal_operation.rs` | tag matrices (`exhaustive_prepare.rs`, `exhaustive_commit.rs`, …) | covered by the model-layer properties transitively |
| View-change participant | `view_change.rs`, `admin_forced_view.rs` | `exhaustive_start_view_change.rs`, `exhaustive_do_view_change.rs`, `exhaustive_start_view.rs` | gap (the exhaustive matrices carry the non-novel view-change properties) |
| Joining standby (weight 0) | `learner_acquisition.rs`, `gossip_reincarnation.rs` | `exhaustive_gossip_request.rs`, `exhaustive_reincarnation.rs`; **ingress-guard ratchet: `tests/exhaustive_backdown.rs`, which names the eight drops** | gap (the non-voter ingress is the remaining edge; the boot-fence carve-out refuses the ratchet whole, a higher ballot is never obeyed) |
| Rejoining / Replaying | `cold_start.rs`, `higher_view_transfer.rs` | `exhaustive_new_state.rs`, `exhaustive_get_state.rs` | gap (transfer is exercised by the compliance corpus) |
| Leader mid non-stop overlap (the pivot) | `nonstop_overlap_protocol.rs`, `pivot_matrix.rs`, `leave_pivot_qi.rs` | none beyond the general matrices | `tests/pivot_latch_lattice.rs` (the cell above), licensed by the exhaustive lattice |
| Phase-two steady state (growth, shrink, the nominated change of leader, the clean patch) | `phase_two_support.rs`, over `tests/support/phase_two.rs` | the guard's negative control in the same file | gap |

The solver and the pivot are the novel contributions, and the licence chain
is explicit: the exhaustive layer proves the guards
(`tests/exhaustive_backdown.rs` backs down and names the drop ratchet), and
only a green exhaustive layer makes the pivot-latch lattice's small alphabet
sound.

## What the model layer holds

The pure vocabulary and laws are covered by both exhaustive enumeration and
generated streams: `tests/solve_spec.rs` enumerates the whole solver grids
(weights {1,2}: 3 identities → 8 configurations × 64 ordered pairs, 5
identities → 32 × 1,024), `tests/reconfiguration_property.rs` runs 512
random operation streams against first-principles oracles, and the contract
files (`configuration_contract.rs`, `journal_contract.rs`, `wire_contract.rs`,
`ids_contract.rs`) pin the folds, the blackboard and the codec. The compliance
corpus (`docs/uvr-host-compliance.md`) replays committed reference behaviour
and gates drift on every push.

## Run records and seals

A run record is evidence only for the exact bytes it names. The seal
covers the proof inputs a check consumes, in one folder; nothing else;
the toolchain (TLC jar, OpenJML, Lean) is outside the seal by ruling.
Every pull request to main checks each committed record against its
folder (`scripts/seal.py <folder> --check <record>`); a stale record
fails the pull request, and the remedy is a fresh record behind a
passing run of the lane, never an edit to the record.
`scripts/seal.py` computes a folder's seal: every regular file included
by default, exclusion by naming only (the folder's committed `.seal`
file, plus the record itself when it lives inside the folder — both
configuration and record, never sealed inputs), files sorted by path
bytes, each file hashed streamed, and the seal is one SHA-256 over the
`sha256sum`-shaped lines `{file-sha256}  {path}` in that order. A check
can also consume repository-relative inputs declared in `.seal.inputs` as
`file PATH` or `record PATH`. A dependent record must still hold, including
its own declared inputs; cycles and missing inputs fail closed. These inputs
are folded into the same digest as `@PATH` entries. A check
is run by its caller, and the record is written only when the caller
chained it behind success — `complex-stuff && scripts/seal.py <folder>
--record <record.json>` — so a record exists only for bytes whose check
passed, and a failed check writes nothing. The record follows
[schemas/seal.jtd.json](../schemas/seal.jtd.json) and is checked by the
committed validator [generated/seal.py](../generated/seal.py) (generated
from it by `jtd-codegen`, so an evidence check needs no codegen
dependency), reached as `validate_seal` through the barrel
[generated/__init__.py](../generated/__init__.py). In a record, `files`
is a JSON array in the seal's order: a `values` map is forbidden, because
JSON objects give no key order. The record carries `_type`; unknown keys
are rejected; numbers are numbers and free text is a string, with no
human-writable representations of containers inside string fields. The
64-hex digest content and the ISO timestamps are prose obligations rather
than schema forms — RFC 8927 has no regex, no ordering and no patterned
content, so the seal itself is what enforces them. `scripts/seal.py
<folder> --check <record.json>` holds (exit 0) while the folder's bytes
match the record, and mismatches (exit 1) with `+` added, `-` removed and
`~` changed per path and both seals; the remedy for a changed input is a
new record, never an edited one. The records under
`formal/uvr-lean/evidence/` that no value-preserving `_type` insertion alone
can make valid — the five `validation.json` files (`checkpoint`,
`normal-log`, `shared-model`, `view-fence`, `view-selection`), the baseline
manifests (`baseline/original-sha256.json`, `baseline/ladder-contract.json`)
and the TLC run records and toolchain manifest (`evidence/tlc/*.cfg.json`,
`evidence/tlc/toolchain.json`) — stay outside the format and are historic,
not evidence for current files; nothing under `evidence/` is rewritten by
the mechanic, and a record made valid by `_type` alone may gain it.
