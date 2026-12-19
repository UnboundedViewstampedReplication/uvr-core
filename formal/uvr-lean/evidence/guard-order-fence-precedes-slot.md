# Verdict note: fence-precedes-slot guard order (ticket #207, GitHub issue #232)

Question under investigation: the ingress guard order is sender, then ballot,
then slot; a higher ballot arriving at an ALREADY-COMMITTED slot still
ratchets the promise (`Progress.current` fences forward; the content is
dropped). Pinned by `tests/exhaustive_backdown.rs` (the ratchet arm). Owner
hypothesis: no safety harm in VRR/UVR (a higher ballot is gossip of a new
leader; ratcheting may speed recovery), but in multi-Paxos/Raft it could
encourage livelock. This note records the in/out experiment on both sides and
the verdict. Production code in `src/` was NOT changed; the Rust variant ran in
a throwaway copy under `.tmp/pivot-latch/out-variant/`, never committed.

## Method

- Lean side: `formal/uvr-lean` (Mathlib v4.33.1 pinned, toolchain v4.33.1).
  Baseline `lake build` first, then two variants in scratch modules kept in
  place, untracked, per owner instruction: `UVR/GuardOrder.lean` (IN and the
  cross-slot OUT) and `UVR/GuardOrderSlot.lean` (the sharp per-slot OUT).
- Explicit-test side: `tests/exhaustive_backdown.rs` (324 cases) and
  `tests/pivot_latch_lattice.rs` (10,208 cases, sizes 3/4/5/6) run against a
  slot-drop-first variant of `plan_prepare`/`plan_commit` in the throwaway
  copy, plus the full default-feature suite there.

## Lean side results

Baseline: `lake build` green, "Build completed successfully (32 jobs)",
EXIT=0 (log `.tmp/pivot-latch/lean-baseline.txt`; re-confirmed green with the
scratch modules present, `.tmp/pivot-latch/lean-baseline2.txt`).

Where the order lives in the proofs: `UVR/Core/Acceptor.lean:14` (the `promise`
step's guard is `s.maxBal < b`, ballot alone, no slot notion); the per-instance
model's ratchet is `UVR/MultiPromise.lean` `History.expanded` (lines 24-26)
and the `p2`/`p3` clauses (lines 43-48), which count a suffix promise at every
instance `i >= j` with no exemption for chosen instances; `UVR/Eras.lean` P23
(line 57) is the per-instance form.

- IN (fence-precedes-slot, the code's law, already the model): green.
  `GuardOrder.in_ratchet_at_chosen_slot` (UVR/GuardOrder.lean:31) states the
  ratchet at a chosen frontier explicitly and compiles axiom-free;
  `GuardOrder.in_agreement_at_chosen` (line 38) re-derives agreement at chosen
  instances; axioms `[propext, Classical.choice, Quot.sound]`, the same
  footprint as the existing theorem 10 proofs
  (`.tmp/pivot-latch/lean-guardorder-axioms.txt`). No proof breaks.
- OUT, cross-slot (slot-drop-first: a suffix promise made at a CHOSEN frontier
  does not ratchet): `GuardOrder.expandedOut` / `InvOut` weaken exactly that;
  `GuardOrder.expandedOut_inv` and `GuardOrder.agreement_out`
  (UVR/GuardOrder.lean:98, 113) compile clean. Per-instance agreement
  (theorem 10) still holds under the weakened ratchet, axioms
  `[propext, Quot.sound]` and `[propext, Classical.choice, Quot.sound]`
  respectively. No proof breaks.
- OUT, sharp per-slot (the ratchet exempting chosen TARGET instances, i.e. P23
  weakened to unchosen instances): BREAKS at exactly one place,
  `UVR/GuardOrderSlot.lean:56`, the `s2` field of `toSynod_inv_out`: Synod's
  theorem 8 discharges the free-promise case of lemma 7 with S2 at the chosen
  instance itself, so the agreement proof cannot go through without the
  per-slot ratchet there. Operationally this variant is vacuous in the code:
  content offered at a committed slot is dropped, so no accept at a chosen
  slot can ever follow a promise there. The load-bearing fence is the
  cross-slot one from an UNCHOSEN frontier, which the cross-slot OUT keeps and
  which suffices for agreement.

## Explicit-test side results

Baseline on main, `RUSTFLAGS="-D warnings"`: `exhaustive_backdown` 2 passed,
`pivot_latch_lattice` 1 passed (log `.tmp/pivot-latch/rust-baseline.txt`).

Variant (throwaway copy `.tmp/pivot-latch/out-variant/`): in
`src/replica/normal.rs`, `plan_prepare` (the `header.view > current` branch at
~line 176) and `plan_commit` (~line 751) fence only when the message's slot is
above the committed frontier; a higher-ballot Prepare/Commit at an
at-or-below-committed slot falls through to the `ViewMismatch` drop with no
ratchet.

- Unpatched lattices against the variant: `exhaustive_backdown` fails at
  `tests/exhaustive_backdown.rs:563` ("the fence enters the view change",
  got `Normal`), proving the variant changes behaviour
  (`.tmp/pivot-latch/rust-out-variant.txt`).
- With the Fence arm of that one test branched on the slot relation (the 12
  expected arms: tags Prepare/Commit x ballot Greater x slot at/below
  committed x legitimate sender, over 3 roles): `exhaustive_backdown` 2 passed
  and `pivot_latch_lattice` 1 passed, all 10,208 cases green, EXIT=0
  (`.tmp/pivot-latch/rust-out-variant2.txt`). Every per-case safety invariant
  (no fault on a live node; current view, committed and accepted frontiers
  never retreat) held on all 324 + 10,208 cases under the variant.
- Full default-feature suite in the variant copy: 415 passed, 2 failed
  (`.tmp/pivot-latch/rust-out-variant-full.txt`). The only failures are the
  fence-behaviour pins themselves: `tests/exhaustive_commit.rs:127`
  (`exhaustive_commit_at_a_backup`, Route::Fence "two fences and the fetch")
  and `tests/exhaustive_prepare.rs:146` (`exhaustive_prepare_at_a_backup`,
  Route::Fence expects `ViewChange`, got `Normal`). No safety property
  inverted anywhere in the suite.

## Verdict

No safety problem found. In the Lean model, agreement (per-instance value
uniqueness, theorem 10) holds both with the fence preceding the slot rule and
with the slot-drop-first variant; the only variant that breaks a proof is the
one that removes the per-slot ratchet at chosen slots, which the code never
exercises because content at committed slots is dropped. In the explicit tests,
the slot-drop-first variant changes exactly the fence-behaviour arms (12 lattice
cases plus the two `exhaustive_*` Fence routes); no safety property (no dual
chosen values, promise monotonicity, frontier monotonicity, no fault) inverts
in any of the 324 + 10,208 lattice cases or the 417-test suite. The
fence-precedes-slot order is therefore a liveness choice, not a safety bug:
ratcheting on a committed-slot higher-ballot hint can fence a node on gossip of
a new leader (the multi-Paxos/Raft livelock hypothesis stands as a liveness
concern), while dropping the ratchet there leaves the node serving the old
view until the ordinary view-change quorum fences it, which the safety proofs
and tests show is still safe. Recommendation: keep the current order; it is
the conservative direction and costs nothing in safety. Ticket #207 and
GitHub issue #232 can be closed as "no safety harm; liveness trade-off noted".

Artifacts (kept, untracked, per owner): `.tmp/pivot-latch/lean-baseline.txt`,
`lean-baseline2.txt`, `lean-guardorder-axioms.txt`, `rust-baseline.txt`,
`rust-out-variant.txt`, `rust-out-variant2.txt`, `rust-out-variant-full.txt`,
the variant copy `.tmp/pivot-latch/out-variant/`, and the scratch modules
`UVR/GuardOrder.lean`, `UVR/GuardOrderSlot.lean`.
