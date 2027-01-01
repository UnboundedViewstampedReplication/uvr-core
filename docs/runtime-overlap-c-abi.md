# The runtime-overlap C API

## Abstract pivot, concrete overlap kernel

Solver, fold and pivot are the three abstract capabilities. Here the
Planner expresses the solver, the Reducer expresses the fold, and the
runtime-overlap kernel expresses the pivot. The pivot is the leader's
runtime crossing of an era boundary, including evidence admission, the
deferred self-promise, the casting vote and certified resumption. Overlap
names this concrete kernel and the quorum relationship it checks.

The Planner checks candidates through the Reducer before returning a plan.
During execution the leader drives the pivot through `uvr_overlap_*`;
after reconfiguration commits, each replica's host uses `uvr_fold` at the
upcall to compute the committed configuration and counters. The
[component diagram](solver-c-abi.md#the-pivots-c-api-and-its-place-in-execution)
shows these separate C API surfaces and their order in the demonstration.

The runtime-overlap kernel (`solver-verus/src/overlap.rs`, described in
`solver-verus/README.md`) is the leader's collector across one era boundary: it
admits the planned phase-one evidence, detects readiness, performs the one
atomic casting vote that also advances the leader's own deferred promise, and
certifies which value the leader may install or propose at the new ballot.
This document specifies the C API that drives it. It is a runtime surface, not
part of the solver API (`docs/solver-c-abi.md`), and it shares that API's
conventions: a shim, not an architecture. The kernel has expressions in both
algorithm language families: the Rust family's Verus-proved sibling and the
Zig family's native implementation.

Wherever UVR does not state a behaviour, VR as defined in the Viewstamped Replication Revisited paper is the default behaviour.

Every value crosses as bytes of the normative wire codec (`src/wire-codec.rs`):
fixed-width, big-endian, `0x00`/`0x01` booleans, `u32` length prefixes. No type
is laid out for the caller and no second field numbering exists. The kernel's
own constants (its states, evidence kinds and named outcomes) are returned
unchanged, so the header names them rather than inventing a parallel set.

## What the host owns, and what the kernel never does

| Obligation | Owner |
| --- | --- |
| Keep the boundary and the runtime bytes between calls | host |
| Derive the boundary from the committed configuration | host |
| Decide which evidence to offer, and whether to cast or abort | host |
| Name the transition's view | the Planner's plan (`docs/architecture.md` Q3); neither the host nor the kernel |
| Persist anything, keep timers, or talk to the network | host |
| Keep the address book of host addresses current, by which a server outside the cluster finds it (`docs/architecture.md`) | host |
| Admit, refuse, cast, abort and certify | kernel |

The kernel is stateless. Each call takes the complete state it needs as bytes
and returns the complete state it produced as bytes; the library retains no
pointer, holds no handle and keeps no global state between calls. Two identical
requests give identical answers.

## Sequence: collect, cast, install

```mermaid
sequenceDiagram
    autonumber
    participant H as Host
    participant K as Kernel
    H->>K: uvr_overlap_open (boundary)
    K-->>H: runtime, COLLECTING, self-promise deferred
    loop one promise per nonleader member of q'
        H->>K: uvr_overlap_promise (runtime, evidence)
        K-->>H: outcome, runtime
    end
    H->>K: uvr_overlap_ready (boundary, runtime, live guards)
    K-->>H: true
    H->>K: uvr_overlap_cast (boundary, runtime, live guards)
    K-->>H: OK, runtime, CAST, own promise advanced
    H->>K: uvr_overlap_install (runtime, suffix reports, slot, value)
    K-->>H: permitted, or not
```

## The calls

Every call has one shape:

```c
int32_t uvr_overlap_xxx(const uint8_t *req, size_t req_len,
                        uint8_t *out, size_t out_cap, size_t *out_len);
```

The request is the `req_len` bytes at `req`. The response is written to the
`out_cap` bytes at `out`, its length to `out_len`. `req` may be null only when
`req_len` is 0; `out` may be null only when `out_cap` is 0; the buffers must not
overlap. Input and output are borrowed for the duration of the call only.

```c
int32_t uvr_overlap_open(const uint8_t *req, size_t req_len,
                         uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_promise(const uint8_t *req, size_t req_len,
                            uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_acceptance(const uint8_t *req, size_t req_len,
                               uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_ready(const uint8_t *req, size_t req_len,
                          uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_cast(const uint8_t *req, size_t req_len,
                         uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_abort(const uint8_t *req, size_t req_len,
                          uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_guards(const uint8_t *req, size_t req_len,
                           uint8_t *out, size_t out_cap, size_t *out_len);
int32_t uvr_overlap_install(const uint8_t *req, size_t req_len,
                             uint8_t *out, size_t out_cap, size_t *out_len);
```

| Call | Request | Response on `UVR_OVERLAP_OK` |
| --- | --- | --- |
| `uvr_overlap_open` | a boundary | a runtime, collecting with no evidence and the self-promise deferred |
| `uvr_overlap_promise` | a runtime, a promise | the outcome is the status; a runtime |
| `uvr_overlap_acceptance` | an acceptor set, a membership mask, a slot, a ballot, an acceptance | the outcome is the status; an acceptor set |
| `uvr_overlap_ready` | a boundary, a runtime, the live guards | a boolean: readiness to cast |
| `uvr_overlap_cast` | a boundary, a runtime, the live guards | a runtime |
| `uvr_overlap_abort` | a runtime | a runtime |
| `uvr_overlap_guards` | a runtime, a ballot | three booleans: old proposals may be emitted, an acceptance at the ballot may be taken at the leader, phase one is complete |
| `uvr_overlap_install` | a runtime, the suffix reports, a slot, the slot's era, a value | a boolean: the value is permitted at the slot |

## Status

Every status other than `UVR_OVERLAP_OK` leaves `out_len` 0, except
`UVR_OVERLAP_TOO_SMALL`, which leaves the size needed.

| Status | Meaning |
| --- | --- |
| `UVR_OVERLAP_OK` (0) | The call succeeded. For the two admission calls this is the kernel's `ADMITTED`: the evidence joined its set. |
| `UVR_OVERLAP_UNCHANGED_UNKNOWN_SENDER` (1) | Admission only: the sender is not an index into the set. |
| `UVR_OVERLAP_UNCHANGED_STALE_TARGET` (2) | Admission only: the evidence is not for the target the set is fixed at. |
| `UVR_OVERLAP_UNCHANGED_DUPLICATE` (3) | Admission only: the sender is already in the set. |
| `UVR_OVERLAP_UNCHANGED_NONMEMBER` (4) | Admission only: the sender is outside the witness the set collects. |
| `UVR_OVERLAP_UNCHANGED_LEADER` (5) | Promise admission only: the leader's own promise is deferred, never admitted as evidence. |
| `UVR_OVERLAP_UNCHANGED_KIND` (6) | Admission only: the evidence is not of the kind the call admits. |
| `UVR_OVERLAP_UNCHANGED_STATE` (7) | Promise admission only: the runtime is no longer collecting. |
| `UVR_OVERLAP_UNCHANGED_REPORT` (8) | Admission only: the reported evidence is not valid. |
| `UVR_OVERLAP_UNCHANGED_SLOT` (9) | Acceptance admission only: the acceptance is for another slot. |
| `UVR_OVERLAP_REFUSED` (-1) | `open`: the boundary is not a valid surface. `cast`: the runtime is not ready, and it is returned unchanged. `abort`: the runtime is not collecting with its promise unreached, and it is returned unchanged. |
| `UVR_OVERLAP_MALFORMED` (-2) | The request is not a well-formed encoding, a state breaks an invariant the kernel's contracts presuppose, or a pointer is not as the call requires. Nothing is evaluated. |
| `UVR_OVERLAP_TOO_SMALL` (-3) | The response needs more than `out_cap` bytes; `out_len` holds the size needed. |
| `UVR_OVERLAP_PANICKED` (-4) | The call panicked. No state exists to corrupt; the caller may retry. |

The kernel's admissions name every refusal; its readiness and abort guards
answer only yes or no. The API reports exactly that: the named outcomes are
returned by value, and the unnamed refusals are `UVR_OVERLAP_REFUSED`.

## Byte layout

A **list** of `n` items is a `u32` count followed by that many items. Lists of
identities, weights, slots, eras, views and values hold eight-byte integers,
each the big-endian encoding of a non-negative number. Lists of flags hold
one-byte booleans.

A **boundary** is the frozen surface of one era boundary:

| Field | Bytes |
| --- | --- |
| ordered node identities | list |
| old-era weights | list |
| new-era weights | list |
| `active_q`, the active old-era witness | list of flags |
| `prospective_q_prime`, the crossing-ballot new-era witness | list of flags |
| leader, its index among the nodes | 4 |
| old era, old view | 8 each |
| target era, target view | 8 each |
| suffix boundary, the first retained slot | 8 |

A **runtime** is the collector's whole state, exactly as the kernel keeps it:

| Field | Bytes |
| --- | --- |
| `seen_promise`, the nonleader promise evidence | list of flags |
| `prospective_q_prime`, the fixed witness | list of flags |
| leader | 4 |
| state: `UVR_OVERLAP_COLLECTING`, `UVR_OVERLAP_CAST` or `UVR_OVERLAP_ABORTED` | 1 |
| self-promise reached, old-proposal channel open | 1 each |
| current era, current view | 8 each |
| target era, target view | 8 each |
| suffix boundary | 8 |

A **promise** is an evidence kind (`UVR_OVERLAP_KIND_PROMISE`), a sender
index, the message's era and view, and whether the report is valid: 1, 4, 8, 8
and 1 bytes. An **acceptance** is an evidence kind
(`UVR_OVERLAP_KIND_ACCEPTANCE`), a sender index, the message's slot, era and
view, and whether the acceptance is valid: 1, 4, then four 8-byte fields, then
1.

The **live guards** a readiness or cast request carries after the runtime are
the phase-two acceptor set (a list of flags), whether the successor is
committed, whether the suffix report is valid, the pipeline frontier (8) and
whether a superseding fence is in force.

A **ballot** is an era and a view, 8 bytes each. The **suffix reports** an
install request carries are four lists of one length: slots, ballot eras,
ballot views and values.

## Well-formedness

The kernel's contracts presuppose shapes it indexes by; a request outside them
is `UVR_OVERLAP_MALFORMED` rather than an evaluation:

- every list of a boundary has the same length, at least one, and the leader
  is an index into it; the weights lie in {0, 1, 2};
- a runtime's two lists have the same length, at least one, its leader is an
  index into it, its state is one of the three, and every promise recorded
  lies in the witness and is not the leader's;
- a boundary and a runtime offered together have the same length, and the
  weights of both eras lie in {0, 1, 2};
- an acceptor set and its membership mask have the same length, and every
  acceptor is a member;
- the four suffix-report lists have the same length;
- every request is consumed to its last byte.

## Tests

The calls are tested in Rust, in `src/c-abi-overlap.rs`, through the exported
functions with raw buffers, and from Python, in `scripts/overlap_driver.py`,
end to end:

- the Java example boundary opens, admits its promise, is ready, casts once
  and installs the greatest reported value;
- every named refusal of both admissions is returned and leaves its set
  unchanged;
- a cast before readiness, a second cast and an abort after the cast are
  `UVR_OVERLAP_REFUSED` and change nothing;
- a value other than the greatest reported one is not installed, and a free
  slot installs any value;
- an invalid boundary, a truncated request, trailing bytes, a runtime whose
  evidence lies outside its witness and a null pointer are
  `UVR_OVERLAP_MALFORMED`;
- a short buffer is `UVR_OVERLAP_TOO_SMALL` with the size needed.

```sh
cargo test --locked --features c-abi --lib c_abi_overlap
```

## The driver

`scripts/overlap_driver.py` loads the built library and declares the eight
calls. It holds the boundary and runtime bytes as the host would and walks the
sequence above, checking every status, every returned state and every guard.
It is glue: standard library only, no protocol logic, no state of its own and
no implicit discovery of the library.

```sh
make overlap-driver
```

## The `lin-kv` host

The kernel's host, as the table above defines one, is the direct Python
driver: `scripts/overlap_driver.py` keeps the boundary and the runtime bytes
between calls, derives the boundary from the committed configuration at the
solicitation, and runs the whole sequence through these calls; it holds no
overlap decision of its own. The `lin-kv` host does not open the kernel
itself: `uvr_replica_step` carries `pivot: None` for every reconfigure
input, so the host never derives a boundary and the collector never opens
(`scripts/lin_kv_host.py`, the duties the seam cannot express).

- **Planned-evidence collection.** Every planned answer that crosses the host
  is offered with `uvr_overlap_promise`. Only `UVR_OVERLAP_OK` counts: a
  duplicate, an out-of-set sender, a stale target, the leader's own answer and
  an invalid report come back as their named `UVR_OVERLAP_UNCHANGED_*` and
  never enter the set.
- **The atomic casting vote and self-promise.** The transition is settled in
  one place: `uvr_overlap_ready` over the live guards, then `uvr_overlap_cast`
  on exactly the same bytes. The self-promise advances in that call and in no
  other, so it is deferred until the evidence covers the fixed witness.
- **Certified resumption.** After the cast, every value of the installed
  suffix is offered to `uvr_overlap_install` with the collected suffix
  reports. A value the certificate refuses is never installed or announced at
  the new ballot: the announcement is withheld and the attempt degrades to the
  ordinary path. New-ballot proposals are free slots and certify trivially.

Each verdict is checked by the driver itself: skipped evidence collection, an
early promise, duplicate, out-of-set or stale evidence counted, or an install
without the proved selection certificate each end the script non-zero, so a
refusal shows a cluster administrator what was refused. The exported-ABI
parity sweep drives that driver over the Rust and Zig libraries and fails if
the two transcripts differ.

For the Rust library, the Python bindings declare the same eight calls beside
the replica seam in `scripts/uvr_replica_ffi.py`, so one loaded library carries
the replica seam and the kernel for a foreign caller.

## Implementation surface

- Header: `include/uvr.h`, the `uvr_overlap_*` declarations and their
  constants beside the solver calls.
- Shim: `src/c-abi-overlap.rs`, behind the `c-abi` feature, exported from the
  same `staticlib` and `cdylib` targets. It decodes, checks well-formedness,
  calls the kernel and encodes; it holds no decision of its own.
- Kernel: `solver-verus/src/overlap.rs`, reached as an optional path
  dependency behind `c-abi` (`docs/architecture.md`, P3). The kernel is
  compiled once, as the same source the Verus lane verifies; nothing is
  duplicated.
- Bindings and driver: `scripts/overlap_driver.py`.

The optional path dependency on the unpublished first-party kernel blocks Cargo
packaging and registry publication of this crate. That consequence and its
packaging boundary are recorded in `docs/architecture.md`, P3; the dependency stays
optional for consumers and is not removed to make a release package.
