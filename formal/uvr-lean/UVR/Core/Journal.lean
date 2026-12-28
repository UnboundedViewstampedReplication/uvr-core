/-
  The replica journal and the contiguous-prefix rule.

  The global history (`UVR.Paxos`) records acceptance slot by slot and has no
  notion of a replica's local log. A VRR replica has one, and its `PrepareOk`
  for slot `k` is cumulative: the primary counts that acknowledgement for
  every outstanding slot at or below `k`. The count is honest only if the
  acking replica holds slots `1..k` contiguously. That is the rule
  `docs/architecture.md` states (the contiguous-prefix rule) and the Rust
  core enforces: a `Prepare` that does not extend the journal by one slot is
  refused and fetched (`Diagnostic::GapDetected`), never acknowledged.

  This file states the rule in the model and proves the two facts that make it
  a correctness requirement rather than a convenience:

  * `naive_commit_can_lose_entry`: a replica that acknowledges any slot,
    whatever it holds, lets a primary count a quorum for a slot that no
    backup holds. Losing the primary then loses a committed entry. The
    global history does not forbid this by itself, which is why the rule is
    stated here.
  * `commit_is_backed`: under the rule, a commit at slot `n` counted from a
    quorum of acknowledgements at or above `n` means a quorum of replicas
    holds `n`. The committed entry survives the loss of any replica outside
    that quorum, the primary included.

  The rule restricts the algorithm: a refused `Prepare` is, to the global
  history, a lost message, which `UVR.Paxos.agreement` tolerates. Nothing
  here weakens that theorem.
-/
import UVR.Core.Synod

namespace UVR

namespace Journal

variable {A : Type u} {V : Type v}

/-- A replica's accepted history: entry `i` is slot `i + 1`. -/
abbrev Journal (V : Type v) := List V

/-- The replica holds slot `n`. -/
def holds (j : Journal V) (n : Nat) : Prop :=
  n ≤ j.length

/-- A `PrepareOk` the replica sent: the slot it acknowledged and the journal
it held when it sent it. -/
structure Ack (V : Type v) where
  slot : Nat
  log  : Journal V

/-- The primary's cumulative count: an acknowledgement at or above `n`
vouches for `n` (`src/replica/normal.rs`, `plan_prepare_ok`). -/
def vouches (ack : Ack V) (n : Nat) : Prop :=
  n ≤ ack.slot

/-- The permissive transition the rule replaces: acknowledge a `Prepare` for
any slot, whatever the journal holds. -/
def naiveAck (j : Journal V) (k : Nat) : Ack V :=
  ⟨k, j⟩

/-- The contiguous-prefix rule as a transition: a `Prepare` for slot `k` is
accepted only when it extends the journal by one slot, and only then is it
acknowledged. Any other slot is refused and nothing is acknowledged. -/
def prefixAccept (j : Journal V) (k : Nat) (v : V) : Option (Ack V) :=
  if k = j.length + 1 then some ⟨k, j ++ [v]⟩ else none

/-- A refused `Prepare` acknowledges nothing. -/
theorem prefixAccept_refuses {j : Journal V} {k : Nat} {v : V} (h : k ≠ j.length + 1) :
    prefixAccept j k v = none := by
  simp [prefixAccept, h]

/-- An accepted `Prepare` is acknowledged for exactly the slot the new
journal reaches. -/
theorem prefixAccept_holds {j : Journal V} {k : Nat} {v : V} {ack : Ack V}
    (h : prefixAccept j k v = some ack) : ack.log.length = ack.slot := by
  unfold prefixAccept at h
  split at h
  next reached =>
    obtain ⟨slot, log⟩ := ack
    simp only [Option.some.injEq] at h
    injection h with e1 e2
    subst e2
    have grown : List.length (j ++ [v]) = List.length j + 1 := by simp
    simp only [grown]
    omega
  · exact absurd h (by simp)

/-- Majorities of a three-member cluster, as an explicit quorum system. -/
def majorityThree : QSys Nat :=
  fun q => (q 0 ∧ q 1) ∨ (q 0 ∧ q 2) ∨ (q 1 ∧ q 2)

/-- The primary's commit of one slot: the acknowledgements it holds, the
support it counted, a quorum, and the count itself. -/
structure Commit (A : Type u) (V : Type v) (Q : QSys A) where
  slot    : Nat
  acks    : A → Option (Ack V)
  support : A → Prop
  quorum  : Q support
  counted : ∀ a, support a → ∃ ack, acks a = some ack ∧ vouches ack slot

/-- Under the permissive transition, two backups of a three-member cluster
that hold nothing each acknowledge slot 2. The primary counts both for
slot 1 and commits it. No supporter holds slot 1: the committed entry exists
only at the primary, and its loss loses a committed entry. -/
theorem naive_commit_can_lose_entry (_v : V) :
    ∃ c : Commit Nat V majorityThree,
      c.slot = 1 ∧
      (∀ a ack, c.acks a = some ack → vouches ack 1 ∧ ¬ holds ack.log 1) := by
  refine ⟨⟨1, fun a => if a = 0 ∨ a = 1 then some (naiveAck [] 2) else none,
    fun a => a = 0 ∨ a = 1, Or.inl (by simp), ?_⟩, rfl, ?_⟩
  · intro a h
    refine ⟨naiveAck [] 2, ?_, ?_⟩
    · simp [h]
    · show (1 : Nat) ≤ 2
      decide
  · intro a ack h
    by_cases member : a = 0 ∨ a = 1
    · simp only [if_pos member] at h
      injection h with eq
      subst eq
      refine ⟨?_, by simp [naiveAck, holds]⟩
      have two : naiveAck ([] : Journal V) 2 = ⟨2, []⟩ := rfl
      rw [two]
      unfold vouches
      exact Nat.le_of_ble_eq_true (by rfl)
    · simp only [if_neg member] at h
      exact absurd h (by simp)

variable {Q : QSys A}

/-- A replica's run under the rule. -/
inductive Trace : Journal V → List (Ack V) → Prop where
  | init : Trace [] []
  | accept {j : Journal V} {acks : List (Ack V)} {k : Nat} {v : V} {ack : Ack V}
      (rest : Trace j acks) (step : prefixAccept j k v = some ack) :
      Trace ack.log (ack :: acks)

/-- Every acknowledgement of a run vouches only for slots the replica held
when it sent it. -/
theorem trace_holds {j : Journal V} {acks : List (Ack V)}
    (h : Trace j acks) : ∀ ack ∈ acks, ack.log.length = ack.slot := by
  induction h with
  | init => intro ack mem; simp at mem
  | accept _ step ih =>
    intro ack mem
    rcases List.mem_cons.1 mem with rfl | mem
    · exact prefixAccept_holds step
    · exact ih ack mem

/-- Under the rule, a commit counted from a quorum of acknowledgements is
backed: the same quorum held the committed slot when it acknowledged. -/
theorem commit_is_backed {c : Commit A V Q}
    (honest : ∀ a ack, c.acks a = some ack → ack.log.length = ack.slot) :
    ∃ q, Q q ∧ ∀ a ack, q a → c.acks a = some ack → holds ack.log c.slot := by
  refine ⟨c.support, c.quorum, ?_⟩
  intro a ack hq hsome
  obtain ⟨ack', some', vouched⟩ := c.counted a hq
  rw [hsome] at some'
  injection some' with eq
  subst eq
  have length := honest a ack hsome
  simp only [holds, vouches] at vouched ⊢
  omega

end Journal
end UVR
