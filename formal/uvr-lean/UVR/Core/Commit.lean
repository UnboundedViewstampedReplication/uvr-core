/-
  The commit frontier.

  The global history (`UVR.Paxos`) has `chosen` slot by slot and independently.
  A VRR replica holds a log, and its primary advances a commit frontier that
  is a prefix: slot `k` commits only when every slot at or below `k` holds a
  commit quorum (`src/replica/normal.rs`, `commit_cascade_frontier`), and the
  replica applies committed operations in slot order (`applied <= committed
  <= accepted`). Nothing in the global history says so.

  This file states the frontier and proves three facts:

  * `cascaded_holds`: the primary's cascade yields a prefix in which every
    slot holds its commit quorum.
  * `cascaded_commits_are_choices`: when the primary's counted support for a
    slot is a `QII` quorum of the slot's era whose members accepted that slot
    at one ballot within the era bound, every slot of the cascade is a legal
    `choice` step of the global history. The frontier moves only over slots
    the model can choose.
  * `applied_agree`: two replicas whose committed slots are chosen in one
    history apply the same entry at every slot either has applied. This is
    the state-machine safety that per-slot agreement gives once the frontier
    is a prefix of chosen slots.
-/
import UVR.Core.Synod
import UVR.Core.ReachableHistory
import UVR.Core.Journal

namespace UVR

namespace Commit

variable {A B V : Type}

/-- One replica's log state: the accepted history, the commit frontier and
the applied frontier. -/
structure State (V : Type) where
  log       : Journal.Journal V
  committed : Nat
  applied   : Nat

/-- The entry at slot `n`, if the log holds it. -/
def State.entry (s : State V) (n : Nat) : Option V :=
  s.log[n - 1]?

/-- The frontier invariant: the commit frontier is a prefix of the log and
the applied frontier a prefix of the committed prefix. -/
structure Frontiers (V : Type) (s : State V) : Prop where
  committed_le_log     : s.committed ≤ s.log.length
  applied_le_committed : s.applied ≤ s.committed

/-- Advancing the commit frontier to `k`: only over the prefix, never past
the log, never backward. -/
def advance (s : State V) (k : Nat) : Option (State V) :=
  if s.committed ≤ k ∧ k ≤ s.log.length then some { s with committed := k } else none

theorem advance_frontiers {s : State V} {k : Nat} {s' : State V}
    (h : Frontiers V s) (step : advance s k = some s') : Frontiers V s' := by
  unfold advance at step
  split at step
  next reached =>
    injection step with eq
    subst eq
    exact ⟨reached.2, Nat.le_trans h.applied_le_committed reached.1⟩
  · exact absurd step (by simp)

theorem advance_monotone {s : State V} {k : Nat} {s' : State V}
    (step : advance s k = some s') : s.committed ≤ s'.committed := by
  unfold advance at step
  split at step
  next reached =>
    injection step with eq
    subst eq
    exact reached.1
  · exact absurd step (by simp)

theorem advance_entry {s s' : State V} {k : Nat} (step : advance s k = some s') (m : Nat) :
    s'.entry m = s.entry m := by
  unfold advance at step
  split at step
  · injection step with eq
    subst eq
    rfl
  · exact absurd step (by simp)

/-- Applying the next committed operation: the entry at slot `applied + 1`
and the state with the applied frontier one further. Nothing else changes. -/
def apply (s : State V) : Option (State V × V) :=
  match s.log[s.applied]? with
  | some v => some ({ s with applied := s.applied + 1 }, v)
  | none => none

/-- When a committed slot is not yet applied, applying succeeds, moves the
applied frontier by one slot and yields exactly that slot's entry. -/
theorem apply_spec {s : State V} (h : Frontiers V s) (next : s.applied < s.committed)
    {s' : State V} {v : V} (step : apply s = some (s', v)) :
    s'.applied = s.applied + 1 ∧ s'.committed = s.committed ∧ s'.log = s.log ∧
    s.entry (s.applied + 1) = some v := by
  have length : s.applied < s.log.length := by
    have c := h.committed_le_log
    omega
  unfold apply at step
  split at step
  next v' held =>
    simp only [Option.some.injEq, Prod.mk.injEq] at step
    obtain ⟨st, v'⟩ := step
    subst st
    subst v'
    refine ⟨rfl, rfl, rfl, ?_⟩
    simp only [State.entry, Nat.add_sub_cancel]
    exact held
  · exact absurd step (by simp)

/-- Applying never leaves the committed prefix. -/
theorem apply_frontiers {s : State V} (h : Frontiers V s) (next : s.applied < s.committed)
    {s' : State V} {v : V} (step : apply s = some (s', v)) : Frontiers V s' := by
  obtain ⟨applied, committed, log, _⟩ := apply_spec h next step
  have c := h.committed_le_log
  have a := h.applied_le_committed
  constructor
  · rw [committed, log]
    exact c
  · rw [applied, committed]
    omega

/-- The primary's prefix check: every slot `1..k` holds its commit quorum. -/
def prefixHolds (q : Nat → Bool) (k : Nat) : Bool :=
  (List.range' 1 k).all q

/-- The cascade: the longest prefix of slots each holding its commit quorum,
at most `bound` (`commit_cascade_frontier`). -/
def cascaded : (Nat → Bool) → Nat → Nat
  | _, 0 => 0
  | q, k + 1 => if prefixHolds q (k + 1) then k + 1 else cascaded q k

theorem cascaded_le (q : Nat → Bool) (k : Nat) : cascaded q k ≤ k := by
  induction k with
  | zero => simp [cascaded]
  | succ k ih =>
    unfold cascaded
    split
    · exact Nat.le_refl _
    · exact Nat.le_trans ih (Nat.le_succ _)

/-- Every slot of the cascade holds its quorum. -/
theorem cascaded_holds (q : Nat → Bool) {k m : Nat} (hm : m ≤ cascaded q k) (m1 : 1 ≤ m) :
    q m = true := by
  induction k generalizing m with
  | zero =>
    have : cascaded q 0 = 0 := rfl
    omega
  | succ k ih =>
    unfold cascaded at hm
    split at hm
    · next holds =>
      have member : m ∈ List.range' 1 (k + 1) := List.mem_range'.mpr ⟨m - 1, by omega, by omega⟩
      simp only [prefixHolds, List.all_eq_true] at holds
      exact holds m member
    · exact ih (by omega) m1

/-- The cascade never moves backward when the bound grows. -/
theorem cascaded_mono (q : Nat → Bool) (k : Nat) : cascaded q k ≤ cascaded q (k + 1) := by
  cases k with
  | zero => simp [cascaded]
  | succ k =>
    have rhs : cascaded q (k + 1 + 1) =
        (if prefixHolds q (k + 1 + 1) then k + 1 + 1 else cascaded q (k + 1)) := rfl
    rw [rhs]
    split
    · exact Nat.le_trans (cascaded_le q (k + 1)) (Nat.le_succ _)
    · exact Nat.le_refl _

variable {S : Reachability.StaticProtocol A B V} {P : Paxos A B V}

/-- The primary's recorded acknowledgements, by the slot they are counted
for and the member that sent them. -/
structure Evidence (A : Type) (V : Type) where
  acks : Nat → A → Option (Journal.Ack V)

/-- The members whose acknowledgement at or above `m` the primary counted
for `m`. -/
def Evidence.counted (e : Evidence A V) (m : Nat) (a : A) : Prop :=
  ∃ ack, e.acks m a = some ack ∧ Journal.vouches ack m

/-- A quorum of the slot's era lies in the counted support of `m`. -/
def quorumSound (S : Reachability.StaticProtocol A B V) (e : Evidence A V) (m : Nat) (q : A → Prop) : Prop :=
  S.topology.QII (S.epochs.slot m) q ∧ ∀ a, q a → e.counted m a

/-- When the primary's Boolean quorum for every cascade slot is a sound
`QII` quorum whose members accepted the slot at one ballot within the era
bound, every slot the cascade commits is a legal `choice` step. The frontier
moves only over slots the model can choose. -/
theorem cascaded_commits_are_choices
    (e : Evidence A V) (q : Nat → Bool) (ballot : Nat → B) (k : Nat)
    (sound : ∀ m, q m = true → ∃ q', quorumSound S e m q')
    (voted : ∀ m a, e.counted m a → P.accepted m a (ballot m))
    (era : ∀ m, 1 ≤ m → m ≤ k → S.epochs.slot m ≤ S.epochs.ballot (ballot m) + 1) :
    ∀ m, 1 ≤ m → m ≤ cascaded q k → Reachability.GStep S P (Reachability.update S P (.choice m (ballot m))) := by
  intro m m1 hm
  obtain ⟨q', quorum, counted⟩ := sound m (cascaded_holds q hm m1)
  exact Reachability.GStep.choice quorum (fun x hx => voted m x (counted x hx))
    (era m m1 (Nat.le_trans hm (cascaded_le q k)))

/-- What ties a replica's committed prefix to the global history: every
committed slot is chosen, and the replica's entry is the chosen value. -/
structure ChosenPrefix (P : Paxos A B V) (s : State V) : Prop where
  chosen : ∀ m, 1 ≤ m → m ≤ s.committed → ∃ b, P.chosen m b ∧ s.entry m = some (P.value m b)

/-- Advancing over newly chosen slots keeps the committed prefix chosen. -/
theorem advance_chosenPrefix {s s' : State V} {k : Nat}
    (h : ChosenPrefix P s) (step : advance s k = some s')
    (fresh : ∀ m, s.committed < m ∧ m ≤ s'.committed → ∃ b, P.chosen m b ∧ s.entry m = some (P.value m b)) :
    ChosenPrefix P s' := by
  refine ⟨?_⟩
  intro m m1 hm
  by_cases old : m ≤ s.committed
  · obtain ⟨b, chosen, eq⟩ := h.chosen m m1 old
    exact ⟨b, chosen, by rw [advance_entry step m, eq]⟩
  · obtain ⟨b, chosen, eq⟩ := fresh m ⟨by omega, hm⟩
    exact ⟨b, chosen, by rw [advance_entry step m, eq]⟩

/-- State-machine safety: two replicas whose committed slots are chosen in
one history apply the same entry at every slot either has applied. -/
theorem applied_agree (hinv : P.Inv) {s s' : State V}
    (hf : Frontiers V s) (hf' : Frontiers V s')
    (hc : ChosenPrefix P s) (hc' : ChosenPrefix P s') {m : Nat}
    (m1 : 1 ≤ m) (hm : m ≤ s.applied) (hm' : m ≤ s'.applied) : s.entry m = s'.entry m := by
  obtain ⟨b, chosen, eq⟩ := hc.chosen m m1 (Nat.le_trans hm hf.applied_le_committed)
  obtain ⟨b', chosen', eq'⟩ := hc'.chosen m m1 (Nat.le_trans hm' hf'.applied_le_committed)
  rw [eq, eq']
  simp only [Option.some.injEq]
  exact Paxos.agreement hinv chosen chosen'

/-- An accepted ballot's era is at most the slot's era. An acceptance
follows a proposal, a proposal rests on a phase-one quorum's promises, and
every promise at a slot is bounded by that slot's era. The era of a slot's
ballots is therefore fixed by the operations the history has applied, which
is UVR's era discipline for acceptances. -/
theorem accepted_era_le {P : Paxos A B V}
    (h : P.Inv) {i : Nat} {a : A} {b : B} (accepted : P.accepted i a b) :
    P.epochs.ballot b ≤ P.epochs.slot i := by
  have proposed := h.core.acceptance i a b accepted
  obtain ⟨q, quorum, promises, _⟩ := h.core.proposal i b proposed
  obtain ⟨a', member⟩ := h.core.nonemptyI _ _ quorum
  exact h.promisedTopology i a' b (promises a' member)
/-- Eras follow the log. Turner's condition on the eras of ballots and
instances (paxos-reconf, section IV): a proposal at instance `i` rests on
promises bounded by `i`'s era, so the accepted ballot's era is at most the
instance's era, and a choice at `i` is made under `i`'s era or the one after
it. Together `e(b) ≤ e(i) ≤ e(b) + 1` for every chosen ballot, which makes
the phase-one family of the ballot's era intersect the phase-two family of
the instance's era. -/
def ErasFollowTheLog (P : Paxos A B V) : Prop :=
  (∀ i a b, P.accepted i a b → P.epochs.ballot b ≤ P.epochs.slot i) ∧
  (∀ i b, P.chosen i b → P.epochs.slot i ≤ P.epochs.ballot b + 1)

/-- The invariant of a history implies that eras follow the log. -/
theorem eras_follow_the_log {P : Paxos A B V} (h : P.Inv) : ErasFollowTheLog P :=
  ⟨fun _ _ _ accepted => accepted_era_le h accepted, fun i b chosen => h.core.choiceEpoch i b chosen⟩

/-- The form Turner states: a chosen ballot's era and its instance's era
differ by at most one. -/
theorem chosen_era_within_one {P : Paxos A B V} (h : P.Inv) {i : Nat} {b : B}
    (chosen : P.chosen i b) : P.epochs.slot i ≤ P.epochs.ballot b + 1 :=
  h.core.choiceEpoch i b chosen

end Commit
end UVR
