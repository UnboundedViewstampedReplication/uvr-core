import UVR.Reincarnation

/-! The identity law (`docs/uvr-io-obligations.md`, boot-gate chapter §5): an
incarnation identity is unique and never recycled — the nonreuse obligation
of Paxos Made Simple applied to node identity. An identity is an opaque
128-bit random value. The system identifier is separate metadata, not a
component of identity, and identity has no counter, order or startup-write
requirement. Persisting identity is an optional observability policy, not a
crash-safety prerequisite.

This module states nonreuse as injectivity of identity assignments over
lives. It makes the injectivity of distinct random draws an explicit premise;
Lean proves the conditional law, not the randomness or collision resistance of
a random generator. Independence is stated separately within and across
origins, with negative controls showing why neither clause subsumes the other.
The weight-0 observation ruling is independent of identity generation: a
weight-0 member is invisible to every majority, so a seated observation at
weight 0 cannot be mistaken for a voter.
-/

namespace IdentityLaw

/-- An opaque 128-bit identity. Its value is a pair of machine words; no
field is a system identifier or counter, and the type defines no ordering. -/
structure Identity where
  high : UInt64
  low : UInt64

/-- A separate stable system identifier, which is not part of identity. -/
abbrev SystemId := Nat

/-- One indexed origin and one indexed life to the identity that life
announces. The indices are proof labels, not identity components. -/
abbrev Assignment := Nat → Nat → Identity

/-- The law, unique clause: no two distinct lives — of any origins — ever
receive the same identity. -/
def Unique (f : Assignment) : Prop :=
  ∀ s₁ s₂ k₁ k₂, f s₁ k₁ = f s₂ k₂ → s₁ = s₂ ∧ k₁ = k₂

/-- The random-draw construction is lawful when draws for distinct lives are
injective. This is an explicit premise about the generator: the theorem does
not prove randomness, independence or collision resistance of UUIDs. -/
theorem random_draw_unique (draw : Assignment)
    (hinjective : ∀ s₁ s₂ k₁ k₂, draw s₁ k₁ = draw s₂ k₂ → s₁ = s₂ ∧ k₁ = k₂) :
    Unique draw :=
  hinjective

/-! ### Independence obligations

Freshness within one origin does not rule out cross-origin reuse, and
independence between origins does not rule out reuse within one origin.
Both obligations must be discharged for nonreuse. The negative controls
express those obligations directly; they are not models of a random
generator. -/

/-- Per-origin freshness does not imply global nonreuse: even distinct random
draws can collide if the generator reuses its stream across origins. -/
theorem per_origin_fresh_not_unique
    (draw : Assignment)
    (_hwithin : ∀ s k₁ k₂, draw s k₁ = draw s k₂ → k₁ = k₂)
    (hcollision : ∀ k, draw 1 k = draw 2 k) :
    ¬ Unique draw := by
  intro huniq
  have h := huniq 1 2 0 0 (hcollision 0)
  rcases h with ⟨horigin, _⟩
  omega

/-- Cross-origin independence does not imply per-origin freshness: a separate
stream per origin can still repeat a value within one origin. -/
theorem cross_origin_independent_not_unique
    (draw : Assignment)
    (_hacross : ∀ s₁ s₂ k₁ k₂, s₁ ≠ s₂ → draw s₁ k₁ ≠ draw s₂ k₂)
    (hreuse : ∀ s k, draw s k = draw s (k + 1)) :
    ¬ Unique draw := by
  intro huniq
  have h := huniq 1 1 0 1 (hreuse 1 0)
  rcases h with ⟨_, hlife⟩
  omega

/-! ### The weight-0 observation ruling

A weight-0 member contributes nothing to any response set's mass, so no
majority depends on its presence: its answers are invisible to every quorum
the cluster can form. A seated observation at weight 0 therefore cannot be
mistaken for a promoted voter. -/

/-- Weight 0 is never voting. -/
theorem weight0_not_voting {A : Type} (w : Reincarnation.Config A) (a : A)
    (h : w a = 0) : ¬ Reincarnation.voting w a := by
  simp [Reincarnation.voting, h]

/-- A weight-0 identity's presence never changes a set's mass. -/
theorem weight0_mass_irrelevant {A : Type} (nodes : List A) (w : A → Nat)
    (q : NSet A) (a : A) (h : w a = 0) :
    WeightedGeneral.mass nodes w q =
      WeightedGeneral.mass nodes w (fun x => x ≠ a ∧ q x) := by
  classical
  unfold WeightedGeneral.mass
  induction nodes with
  | nil => rfl
  | cons x rest ih =>
    simp only [WeightedGeneral.total]
    rw [ih]
    congr 1
    split <;> rename_i hq
    · split <;> rename_i hq'
      · rfl
      · have hxa : x = a := by
          by_cases hne : x = a
          · exact hne
          · exact absurd ⟨hne, hq⟩ hq'
        rw [hxa]; exact h
    · split <;> rename_i hq'
      · exact absurd hq'.2 hq
      · rfl

/-- So no majority family changes when a weight-0 identity is removed. -/
theorem weight0_majority_irrelevant {A : Type} (nodes : List A) (w : A → Nat)
    (q : NSet A) (a : A) (h : w a = 0) :
    WeightedGeneral.majority nodes w q ↔
      WeightedGeneral.majority nodes w (fun x => x ≠ a ∧ q x) := by
  rw [WeightedGeneral.majority, WeightedGeneral.majority, weight0_mass_irrelevant nodes w q a h]

end IdentityLaw
