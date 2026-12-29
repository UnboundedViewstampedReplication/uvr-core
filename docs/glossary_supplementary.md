# UVR glossary - supplementary concepts

The vocabulary the design documentation and the decision rulings name and
the paper's sentence extraction did not promote to an E-code. Codes are
stable: a T-code never moves to a different sense. The abstract/concrete
split is recorded as `relation:` so no conflation survives a flat-file
search; fragments live in `glossary_fragments.md` under their `F` codes.

The rule the concrete records carry: this repository's Planner and Reducer
are the shape of one example. They are not a specification of UVR.

## T01
- term: Solver
- first: decision ruling 2026-12-28, "abstract and concrete names"; docs/solver-c-abi.md:21
- class: abstract mechanism
- meaning: UVR, in the abstract, has a Solver that makes a solution. Planning is a simulation with zero side effects; the actual state bump happens only at the commit-side upcall.
- relation: implemented concretely as the Planner (T03) in this example
- deps: fold (T02)

## T02
- term: fold
- first: decision ruling 2026-12-28, "abstract and concrete names"; docs/solver-c-abi.md:21
- class: abstract mechanism
- meaning: The fold consumes the Solver's solution at runtime; only a successful fold lets the host apply the reconfiguration and bump its durable state.
- relation: implemented concretely as the Reducer (T04) in this example
- deps: Solver (T01)

## T03
- term: Planner
- first: decision ruling 2026-12-28, "the concrete example is not a specification of UVR"; docs/solver-c-abi.md:30
- class: concrete component
- meaning: The component of this example's C API that produces the solution, in the solver role. Every candidate it considers is checked by the fold engine; the Planner decides no legality on its own.
- relation: concrete example of Solver (T01); the Planner's internal use of the fold is an implementation detail of this example, not a specification of UVR
- deps: Reducer (T04)

## T04
- term: Reducer
- first: decision ruling 2026-12-28, "the concrete example is not a specification of UVR"; docs/solver-c-abi.md:32
- class: concrete component
- meaning: The component of this example's C API that performs the fold, in the fold role; it runs the same fold engine the Planner checks candidates with.
- relation: concrete example of fold (T02); not a specification of UVR
- deps: fold (T02)

## T05
- term: solution
- first: docs/solver-c-abi.md:31
- class: abstract mechanism
- meaning: The path of operations the Solver makes and the fold consumes; in this example the response of `uvr_solve`. Computing it creates no host obligation of the kind a durable effect creates: the host may plan freely, refuse to plan, or plan and not nominate.
- relation: response of `uvr_solve` (T15)
- deps: Solver (T01)

## T06
- term: Solver subsystem
- first: docs/solver-c-abi.md:34
- class: concrete component
- meaning: The Planner and the Reducer together: pure and stateless, used by the host in two moods, planning and folding at the upcall.
- relation: this example's assembly of Solver and fold
- deps: Planner (T03); Reducer (T04)

## T07
- term: Concrete expression
- first: docs/solver-c-abi.md:8-11, :77
- class: expression
- meaning: One surface over exactly two expressions of the mathematics, the native Rust expression and the Verus-proved expression; nothing further sits behind it.
- deps: C API shim (T15)

## T08
- term: fold engine
- first: docs/solver-c-abi.md:35-36
- class: concrete component
- meaning: The legality checker every candidate passes through, the same engine the Reducer runs; the search never re-implements a rule.
- deps: Reducer (T04)

## T09
- term: Intent
- first: docs/solver-c-abi.md:44-45
- class: host obligation
- meaning: The target configuration and identity table the host chooses and resolves; the solver never chooses an intent.
- deps: Host (T20)

## T10
- term: Planning
- first: docs/solver-c-abi.md:82-85
- class: host obligation
- meaning: The first of the host's two moods with the subsystem: a simulation of a future that may never happen. Side effects are zero, nothing is persisted, no frontier moves, and the host is free to discard the path.
- relation: uses Planner (T03)
- deps: solution (T05)

## T11
- term: Folding at the upcall
- first: docs/solver-c-abi.md:86-89
- class: host obligation
- meaning: The second mood: at commit of a reconfiguration entry the host hands the Reducer the committed operations, and only a successful fold lets the host apply the reconfiguration and bump durable state.
- relation: uses Reducer (T04)
- deps: membership-change upcall (T12)

## T12
- term: membership-change upcall
- first: docs/solver-c-abi.md:127-128
- class: seam
- meaning: The upcall every replica gives its host when a reconfiguration entry commits. It is not the application's upcall.
- deps: Folding at the upcall (T11)

## T13
- term: Frontier rule
- first: docs/solver-c-abi.md:148-159
- class: invariant
- meaning: Three parties move frontiers and only two of them move anything: the replica core advances protocol frontiers as effects of its own transition through the replica seam; the host bumps its durable application state after a successful fold; the solver advances nothing and reports slot, era and view as information.
- deps: Solver subsystem (T06); replica seam (T14)

## T14
- term: replica seam
- first: docs/solver-c-abi.md:152-154
- class: seam
- meaning: The boundary the algorithm's own work is reached through: the replica core advances protocol frontiers as effects of its own transition, and nothing in the solver retains or mutates a frontier.
- deps: Frontier rule (T13)

## T15
- term: C API shim
- first: docs/solver-c-abi.md:8-11
- class: seam
- meaning: A shim, not an architecture: two calls, `uvr_solve` and `uvr_fold`, so a host can call the solver without knowing which expression of the mathematics sits behind it.
- deps: Concrete expression (T07)

## T16
- term: Maelstrom line pump
- first: docs/solver-c-abi.md:272-280
- class: demo component
- meaning: The launcher exported with the replica seam: `uvr_host_line` takes one Maelstrom JSON line, `uvr_host_tick` advances the host clock by its 100 ms tick, `uvr_host_eof` performs the clean stop. The launcher owns JSON parsing, identity mapping, persistence, timers and the lin-kv application.
- deps: lin-kv application (T17)

## T17
- term: lin-kv application
- first: docs/solver-c-abi.md:278, :296
- class: demo component
- meaning: The linearizable key-value application the launcher owns; the workload lane the demo runs, five nodes over one hundred and eighty seconds by the Makefile's defaults.
- deps: Maelstrom line pump (T16)

## T18
- term: Maelstrom node driver
- first: docs/solver-c-abi.md:282-288
- class: demo component
- meaning: The Python node that owns stdin's bytes, newline framing and the hundred-millisecond polling clock, passing complete lines through `uvr_host_line` and idle ticks through `uvr_host_tick`. It holds no protocol logic, keeps no state, and names its library on the command line.
- deps: Maelstrom line pump (T16)

## T19
- term: Caller-owned buffers
- first: docs/solver-c-abi.md:51-53
- class: invariant
- meaning: The solver is stateless: two identical requests give identical answers. It retains no pointer, holds no handle and advances nothing; the caller owns both buffers and every byte in them and nothing is allocated for the caller to free.
- deps: Solver subsystem (T06)

## T20
- term: Host
- first: docs/solver-c-abi.md:42-49
- class: host obligation
- meaning: The party that owns everything durable: it chooses the intent, resolves identities into it, persists anything at all, and tracks the identity table, frontiers and durable state. The solver subsystem computes and reports only.
- deps: Intent (T09)
