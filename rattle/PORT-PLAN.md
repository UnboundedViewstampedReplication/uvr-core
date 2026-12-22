# Lean and Rust to Rattle port plan

## Status and scope

This is an experimental second implementation of UVR, not a replacement for
the Rust core or the Lean formalisation. The Rust implementation is the
executable reference and the Lean development is the formal semantic
reference. The eventual artifact is one Rattle executable containing the UVR
state machine and the Maelstrom host, so Maelstrom can run the same workloads
against either implementation.

No UVR port starts until the native hello-world and C-ABI smoke tests have
reported real results on an x86-64 Linux host. Rattle currently supports only
x86-64 Linux without glibc. The Darwin arm64 checkout cannot execute its
compiler or programs.

## Current execution blocker

The scaffold is present, but no Rattle code has compiled or executed. Bazel
resolves the local module and analyses the app test target, then stops at the
upstream `bootstrapped` genrule because `build/rattle` is absent. The host is
Darwin arm64 and upstream requires x86-64 Linux with AVX2. Ticket 1238 must
supply that builder before tickets 1235, 1236 and 1239 can complete.

## What the specification establishes

Rattle is a Rust-like language with AnTT contracts. A normal proved build
checks memory safety and any written functional contracts. The Rust dialect
removes many proof obligations by inserting checks and making types droppable,
but it does not remove the obligation to prove functional claims.

The executable-level theorem applies only without foreign code. Calling C
takes each foreign function's declared contract as an axiom. A false foreign
contract invalidates the program's guarantees, and the resulting executable is
covered only down to MIR. A program that foreign code calls into must be built
with `proved = False`. C-ABI success therefore permits a Zig/tbio-core adapter
for experimentation, but it cannot be presented as an executable-level proof
of the combined system.

The trusted base also includes AnTT, the source-to-MIR frontend, the standard
library contracts, the compiler driver, the build and caches, and the model of
x86 and Linux. Resource exhaustion and timing are outside the functional
claim. The upstream threat model lists known holes and frontend bugs. These
limits must appear in the integration documentation.

## Architectural constraints

### One executable, explicit modules

Use one Bazel package and one Rattle binary crate under `rattle/app`. Modules
inside the crate mirror the Rust layering:

- `ids`, `wire`, `configuration`, `message`, `effects`, `journal`, `progress`,
  `quorum`, `ingress`, `invariant`, `plan`, `lifecycle`;
- `replica`, split internally into normal operation, view change, transfer,
  reincarnation and reconfiguration;
- `host`, containing the Maelstrom JSON bridge, identity map, clock and
  volatile store.

This is monolithic at the executable and crate boundary. It does not require
one source file. Keeping module boundaries makes the proof campaign and the
comparison with the Rust implementation tractable.

### Preserve the normative wire format and formal semantics

The Rust binary codec is normative. The Rattle host must exchange exactly the
same datagrams with Rust peers and produce the same Maelstrom-visible replies.
Do not introduce a second protocol encoding for the port. Shared golden
vectors and mixed clusters are the acceptance evidence.

The Lean formalisation under `formal/uvr-lean/` is the semantic reference for
transition legality, configuration folds, quorum intersections, identity
nonreuse and fused acceptance. Each ported module needs an explicit mapping
from its Rattle contracts to the corresponding Lean definitions and theorems.
AnTT proofs do not import Lean proofs: the Lean development establishes what
must be proved, while AnTT checks the Rattle implementation against its own
mathematical specification. Any mismatch between the two specifications is a
blocking finding, not a detail to reconcile silently.

### Start with volatile execution

The first executable uses the Maelstrom volatile mode. It performs no file IO
and introduces no persistence implementation. This isolates language, codec,
state-machine and host behaviour from storage questions.

Persistence is a separate gated track. It begins only after the C-ABI result
and an owner decision. If FFI is unavailable, the deliverable stops at a
minimal volatile PoC scaffold plus smoke-test evidence; no redundant
superblock-write implementation is attempted.

### Proof strategy

1. Compile the initial monolith in the Rust dialect to obtain memory-safety
   checking and runtime behaviour without hand-written functional proofs.
2. Add plain-Rattle modules from the bottom up. Begin with fixed-width
   identities, markers, wire decoding and configuration arithmetic.
3. State mathematical specifications in `specs/` before proving each module.
   Reuse the existing Lean and executable definitions as the semantic
   reference, not as proof terms.
4. Prove module contracts and then the replica transition contract. Keep IO
   and scheduling in the unconfined host.
5. Prove the deterministic transition relation before making claims about
   distributed liveness. Maelstrom remains the adversarial execution check.
6. Record every foreign contract and axiom. Never hide an unsupported proof
   with `unproved`, `proved = False` or an invented axiom in a module claimed
   as verified.

The initial functional target is safety: no invalid transition, no divergent
wire encoding, no illegal membership fold and no identity reuse. Termination
and liveness require separate statements and fairness assumptions.

## Build and execution boundary

`rattle/justfile` is the local entry point. It must expose bootstrap, build,
test and Maelstrom commands without changing the existing Rust lanes. The
Maelstrom target accepts an explicit binary path so the same harness can test
`target/release/maelstrom-lin-kv` and the Rattle executable.

The Linux builder must provide AVX2, the upstream memory and disk
requirements, Bazelisk, GCC and the pinned Rust toolchain needed by AnTT's
bootstrap. Do not move this repository's Rust toolchain pin. Build outputs and
caches stay outside tracked source.

## Semantic mapping from Lean and Rust

| Rattle module | Rust reference | Lean reference | Required correspondence |
|---|---|---|---|
| `ids`, `wire` | `ids-model.rs`, `wire-codec.rs` | `Core/Ballot.lean`, `BallotEncoding.lean` | Fixed widths, canonical bytes, total decode |
| `configuration`, `quorum` | `configuration-model.rs`, `quorum-check.rs` | `WeightedGeneral.lean`, `WeightedReachability.lean`, `Core/Topology.lean` | Weights, mass, majority and intersection |
| `journal`, `progress` | `journal-seam.rs`, `progress-model.rs` | `Core/AppendOnly.lean`, `NormalLog.lean`, `LogProvenance.lean` | Prefix, frontier and provenance laws |
| `replica` normal path | `replica/normal.rs`, `replica/mod.rs` | `Core/Synod.lean`, `Core/Paxos.lean`, `Core/Pipeline.lean` | Legal transitions and chosen evidence |
| view change | `replica/view_change.rs` | `ViewFence.lean`, `ViewSelection.lean`, `ViewJump.lean` | Fence, selection and ballot advance |
| transfer | `replica/transfer.rs` | `Core/Reachability.lean`, `Core/ReachableHistory.lean` | Retained history and catch-up |
| reincarnation | `replica/reincarnation.rs` | `Reincarnation.lean`, `IdentityLaw.lean`, `ReincarnationSafety.lean` | Fresh identity and safe replacement |
| fused reconfiguration | `replica/reconfiguration.rs` | `Fuse.lean`, `CommitTelescoping.lean`, `Core/Reconfiguration.lean` | Atomic range acceptance and era folds |
| host | `src/bin/maelstrom-lin-kv/` | `Adapter.lean` where applicable | Wire-visible behaviour and scheduling boundary |

The table names semantic references, not a claim that the Lean model already
covers every host detail. Missing coverage must be recorded explicitly.

## Known formal-model mismatch, resolved

`formal/uvr-lean/UVR/IdentityLaw.lean` previously described identity as opaque
and unordered, with no startup-write requirement. Main commit `c2c74ce`
resolved this: the formal model keeps generator nonreuse separate from
boot-gate ordering, models the highest-identity working cohort at the
resilient 2-of-4 read, and states the mandatory startup and post-flush writes
with `Stopping` advisory. Public issue #240 is closed. CI and Documentation
are green on `fe6d036`. The Rattle lifecycle port can now proceed against the
corrected formal model.

## Delivery ladder

1. Establish a real x86-64 Linux build and execution environment.
2. Build one Rattle crate that reads and writes Maelstrom JSON lines and
   completes the `init` handshake.
3. Port the fixed-width vocabulary and binary wire codec. Check exhaustive
   round trips and malformed-input refusals against Rust.
4. Port configuration, quorum, journal and progress. Compare pure transitions
   exhaustively over the small closed domains used by the Rust tests.
5. Port normal operation and view change.
6. Port state transfer, reincarnation and reconfiguration.
7. Connect the modules to the Maelstrom host and run the volatile workload.
8. Compare deterministic traces and run repeated fault workloads against the
   Rust binary.
9. Gate persistence on C-ABI evidence and an owner decision.
10. Run the functional proof campaign and document the exact verified boundary.

## Acceptance evidence

- Native Rattle hello world and C-ABI smoke test with captured output.
- One Rattle-built Maelstrom executable, not a shell wrapper around Rust.
- Byte-identical wire vectors and mixed Rust/Rattle peer communication.
- Matching replies for deterministic client and membership transcripts.
- Repeated clean, partition, kill and combined Maelstrom lanes on the same
  workloads as the Rust binary.
- A documented list of proved modules, open goals, foreign axioms and excluded
  host behaviour.
- No claim of end-to-end executable verification when foreign code is linked.

## Stop conditions

The Lean identity/lifecycle mismatch is a SEV1 release blocker. The `rattle`
experiment stays paused until the Lean formalisation is corrected, all gates
pass and the fix is pushed to `main`.

Stop and report rather than proceeding when:

- the Linux toolchain or smoke tests cannot run;
- C-ABI calls are unsupported or their contract boundary is unacceptable;
- a required language feature is missing and the workaround would change the
  protocol semantics;
- a proof requires weakening a safety invariant;
- mixed Rust/Rattle wire behaviour diverges;
- the build would require moving the repository's pinned Rust toolchain.

## Primary references

All paths are relative to `rattle/vendor/rattle/`:

- `rattle/docs/GUIDE.md`: language, contracts, proofs and missing features.
- `rattle/docs/REFERENCE.md`: crate layout, build rules and detailed rules.
- `rattle/docs/THREAT_MODEL.md` and `THREAT_MODEL_DETAILS.md`: trust boundary.
- `rattle/compiler/backend/abi/ffi/README.md`: C ABI, callbacks and axioms.
- `rattle/compiler/backend/refinement/README.md`: executable theorem limits.
- `rattle/library/std/README.md`: IO, threads, sockets and library limits.
- `rattle/tests/dialect/README.md`: Rust-dialect behaviour and restrictions.
- `rattle/tests/outside/`: external Bazel module pattern.
- `skills/rattle/SKILL.md` and `skills/antt/SKILL.md`: implementation workflow.
