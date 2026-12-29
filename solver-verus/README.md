# UVR solver and planner, Verus mirror

A Rust/Verus sibling of the `solver/` Java sources: the reducer atom of
`UvrSolver.java` — the operation alphabet, legality rules, `apply_one`, array
helpers, `suffix`, and three fold variants — and the bounded planner of
`UvrPlanner.java`, with the contracts mirrored clause for clause. The
membership is parallel arrays: `nodes[i]` votes with `weights[i]`.

## Toolchain

- Ordinary build and tests use the repository's Rust `1.96.0` pin.
- Verification uses Verus `0.2026.12.20.7c69201` and rustup toolchain
  `1.100.1-aarch64-apple-darwin`, isolated to the verify lane by
  `RUSTUP_TOOLCHAIN`. The repository pin does not move.
- `vstd` is optional proof tooling behind the `verus` feature, not a default
  dependency. `verus/bootstrap.sh` unpacks the pinned release into the
  gitignored `.tmp/verus-toolchain/` directory and runs the macOS Gatekeeper
  helper shipped with it.

## Commands

```sh
# One-time or clean-checkout setup.
sh verus/bootstrap.sh

# Verify every contract in the mirror.
sh verus/check.sh

# Compile and run the executable demonstrations with the repository toolchain.
cargo test --locked
```

The verify lane runs `cargo verus verify --features verus -- --expand-errors`.
A green run reports `verification results:: 153 verified, 0 errors`. The same
result must hold under the no-assumptions gate, which rejects `assume`,
`admit` and `external_body` rather than merely finding none:

```sh
.tmp/verus-toolchain/verus-arm64-macos/verus --no-cheating --crate-type lib src/lib.rs
```

`--no-cheating` cannot be passed through `cargo verus`, because cargo compiles
`vstd` itself with `--is-vstd`; the standalone run above verifies the same
crate sources.

The test lane reports twenty passing scenarios: the reducer's replacement,
exact scaling round trip, standalone-nomination and refusal tests; the
planner's add, remove, replacement, move leader, no plan and bad candidate
tests; and seven overlap scenarios covering the Java examples, every named
refusal, atomic cast/abort, own-log selection, live guards and exhaustive
closed-domain checks.

## Reducer surface

The legality rules:

- Void:      always legal, changes nothing.
- Join:      the node is not yet a member, joins at weight zero.
- Increment: the node is a member with weight below the cap 2.
- Decrement: the node is a member with weight above 0.
- Leave:     the node is a member at weight 0.
- Double:    global exact scaling by two; legal when every weight <= 1.
- Halve:     global exact scaling by a half; legal when every weight even.
- Nominate: no membership change and no era advance. A rider immediately after
  an establishing operation stays co-located at that operation's slot; a
  standalone Nominate occupies the next slot of its own. Both move the view by
  a strictly positive offset that must not wrap the u32 view domain.

The counters are independent: every non-Nominate operation consumed advances
era and slot by one; a Nominate rider advances neither era nor slot, while a
standalone Nominate advances only its slot. Every Nominate advances the view by
its offset. `consumed` counts every operation, riders included. Primary
selection belongs to the reducer model: `primary_node` names the serving
primary at a view — positive-weight voters in configuration order, indexed by
view modulo their count — and MoveLeader and Replace certify exactly that
selection at the final view.

## Planner

The planner constructs bounded reconfiguration plans and returns a
certificate only when the reducer consumes the candidate in full and the goal
predicate holds between the starting state and the reduced state. Each result
names the starting configuration and view, the goal, the operations and the
reducer report, plus a `goal_satisfied` flag. Refusals have empty operations and
a false flag. The goals are add a node, remove a node, move the leader, and
replace an outgoing identity with an incoming identity while naming the required leader.
Replacement is addition then removal, with its nomination rider last. The
search is exhaustive over the three possible starting weights (zero, one and
two) for removal and replacement, and leader-moving candidates exhaust the
positive view offsets through one final voter cycle, truncated at the u32
view boundary. No returned plan exceeds seven operations. Empty operations
mean no accepted plan in that finite space; the reduction still exposes the
last attempt, with its remaining suffix and the independent era, slot and view
deltas. The reducer is the only legality oracle: no second legality
implementation exists.

## Runtime-overlap kernel

`overlap` is the direct Rust/Verus port of the checked `solver/UvrOverlap.java`
kernel. The ordinary Rust build executes the same function bodies with the
Verus contracts erased. The scalar arrays, fixed witnesses, named unchanged
outcomes, `Runtime` fields and transition guards retain their Java meanings;
only Rust's total indexing and explicit numeric bounds are added.

The geometric witness is `valid_paper_pivot`: `active_q` is a strict majority
under the **old-era** weights (phase two of the old era), `prospective_q_prime`
is a strict majority under the **new-era** weights (phase one of the crossing
ballot's era), their intersection is exactly the leader, the era advances once,
and the new weights select the target primary. `valid_surface` additionally
makes malformed shapes ordinary false outcomes.

`admit_promise` and `admit_acceptance` keep phase-one and phase-two evidence in
separate boolean arrays. Their named outcomes cover state, kind, unknown sender,
stale target, duplicate, leader, nonmember, invalid report and wrong slot.
Every refusal is unchanged; an admitted identity is set exactly once. The
invariant `seen_promise[i] ==> prospective_q_prime[i] && i != leader`, together
with singleton geometry, proves `noninterference`.

`ready_cast` requires complete nonleader prospective evidence, a valid pivot,
an unreached self-promise, committed successor, valid suffix report, pipeline
frontier at the suffix boundary and no superseding fence. `Runtime::cast` then
performs the only cast: it advances the current ballot and deferred own promise,
closes old proposals and enters `CAST`, or leaves every runtime field unchanged.
`abort` clears volatile evidence without completing phase one.

`valid_suffix_reports`, `greatest_report_for_slot` and `report_permits_value`
implement P4/P5 directly. `may_propose_at_new_ballot` permits an own-log value
only after the cast and only when it equals the greatest reported value for
that slot; a free report permits the supplied value. There is no unproved
own-log shortcut. `may_choose_at_slot`, `may_choose_tail` and
`response_set_preserved` retain the separate per-slot P7 and fixed-response-set
obligations. No transport, C ABI, host wiring or liveness machinery is added.

## JML to Verus mapping

- `requires` becomes `requires`, `ensures` becomes `ensures`, loop
  `maintaining` becomes `invariant`, `decreasing` becomes `decreases`.
- A JML pure method called from a specification (`indexOf`, `weightOf`,
  `legal`, `primaryNode`, `goalMet`) becomes a dual-mode pair: a specification
  definition carrying the mathematical value, and an executable whose contract
  bridges to it (`r == <spec fn>(...)`).
- The Java records alias arrays by reference; the mirror's signatures borrow
  them, so wrap sites copy through `copy_long` and `copy_ops`, whose contracts
  are exactly the copy (`result@ == xs@`). The planner's accepted certificate
  carries the candidate's operations by value equality for the same reason.
- Nullness clauses have no counterpart: Rust has no null. The sealed-goal
  shape disjunctions are vacuous for a Rust enum and are dropped.
- The `i32::MAX` range guards are Rust-mirror facts: the executable index
  scans return `isize` sentinels and the counters are `i64`, so the Java `int`
  model's array bounds are stated explicitly.
- `view_advance` states legality against the configuration, where the Java
  helper takes only the operation, so the fold's `i64` view counter can prove
  its u32 view bound per constructor.

## Proof shape

The mathematical functions `first_index`, `weight_value`, `is_legal`,
`view_value`, `establishes_era`, `slot_value`, `positive_count`,
`kth_positive_from` and `primary_value` are specification definitions; the executables carry matching
contracts. `index_of_from` and `kth_positive` are recursive executable scans
whose contracts are the recursive specifications directly, which avoids an
early-return loop proof. Quantifiers that need them carry explicit slot
triggers. Beyond that, four facts the tooling settles in its own way:

- Loop invariants restate every bound the body relies on: loop-body proof
  obligations see the invariants, so a bound stated only in `requires` does
  not reach an arithmetic check inside a loop.
- Specification `%` is `spec_euclidean_mod` and is typed by its operands, so
  the primary cycle slot is reduced in `i64` on both sides of its bridge.
- `matches` pattern bindings scope over the consequent of an unparenthesised
  `matches ... ==> ...`; parenthesising the pattern severs the bindings.
- Data carriers and constants declared outside `verus!` blocks carry
  `verus_verify` to exist for the verifier at all.

There are no `assume`, `admit`, `external_body`, `assume_specification`,
`unimplemented!` or `todo!` escape hatches in the source, and the
`--no-cheating` run above enforces it. The quorum invariant lives in
independent proof files, so the parity mirror remains unchanged.

## Quorum invariant proof race

Six self-contained techniques prove the same complete arithmetic contract:
the total and selected response-set weights are exact sums of their respective
coordinates, a strict majority is `2 * quorum_weight > total_weight`, and the
margin is `2 * response_weight - total_weight`. `majority_at_both_ends` proves
that one response set has a positive margin under both the before and after
weightings. No technique replaces this with a non-strict comparison, a division,
or an aggregate bound detached from the selected coordinates.

| File | Proof shape | Verified / errors | Wall time | Record |
| --- | --- | ---: | ---: | --- |
| `quorum/direct.rs` | direct sequence sums over `Seq::take` prefixes | 9 / 0 | 0.49 s | `verus/runs/quorum-direct.log` |
| `quorum/prefix.rs` | materialised prefix-sum vectors | 12 / 0 | 0.54 s | `verus/runs/quorum-prefix.log` |
| `quorum/recursive.rs` | recursive specification and executable suffix ranges | 10 / 0 | 0.51 s | `verus/runs/quorum-recursive.log` |
| `quorum/induction.rs` | explicit terminating induction lemmas for sum bounds | 12 / 0 | 0.50 s | `verus/runs/quorum-induction.log` |
| `quorum/ghost.rs` | ghost mathematical accumulators shadow executable sums | 10 / 0 | 0.48 s | `verus/runs/quorum-ghost.log` |
| `quorum/model.rs` | indexed recursive prefix model with loop accumulators | 10 / 0 | 0.49 s | `verus/runs/quorum-model.log` |

Run all six concurrently, with a 3600-second cap and one Verus worker per file:

```sh
sh verus/race-quorum.sh
```

The runner uses the pinned release directly, clears the Homebrew environment,
and passes `--no-cheating`, so assumptions, admissions and external bodies are
rejected rather than merely absent by convention. The equivalent single-file
command is:

```sh
/usr/bin/time -p timeout 3600 \
  env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH \
  RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin \
  .tmp/verus-toolchain/verus-arm64-macos/verus \
  --no-cheating --num-threads 1 --expand-errors quorum/model.rs
```

Every technique has its own full output record, including `real` wall time and
exit status. `verus/runs/quorum-race.log` is the parallel run's status and wall-
time summary. All six exited zero. At this sub-second resolution the race
demonstrates six complete proofs rather than a meaningful performance ordering.
