import UVR.Core.Synod

namespace UVR

/-- A concrete ballot: the pair (era, view), under the era-first
lexicographic order — the configuration era first, then the view within
that era. -/
abbrev Ballot := Nat × Nat

/-- Era-first lexicographic order on (era, view) pairs. -/
def ballotLt (a b : Ballot) : Prop := Prod.Lex (· < ·) (· < ·) a b

/-- A ballot’s configuration era: the first component of the (era, view)
pair. -/
def era (b : Ballot) : Nat := b.1

/-- The order needed by the Synod proof. -/
structure Order : Prop where
  wf : WellFounded ballotLt
  trans : ∀ a b c, ballotLt a b → ballotLt b c → ballotLt a c
  irrefl : ∀ a, ¬ ballotLt a a
  total : ∀ a b, ballotLt a b ∨ a = b ∨ ballotLt b a

theorem ballotOrder : Order where
  wf := (Prod.lex Nat.lt_wfRel Nat.lt_wfRel).wf
  trans := by
    intro a b c ab bc
    cases ab with
    | left _ _ h => cases bc with
      | left _ _ h' => exact Prod.Lex.left _ _ (Nat.lt_trans h h')
      | right _ h' => exact Prod.Lex.left _ _ h
    | right _ h => cases bc with
      | left _ _ h' => exact Prod.Lex.left _ _ h'
      | right _ h' => exact Prod.Lex.right _ (Nat.lt_trans h h')
  irrefl := by
    intro a h
    cases h with
    | left _ _ h => exact Nat.lt_irrefl _ h
    | right _ h => exact Nat.lt_irrefl _ h
  total := by
    intro a b
    rcases a with ⟨era, round⟩
    rcases b with ⟨era', round'⟩
    rcases Nat.lt_trichotomy era era' with lower | equal | higher
    · exact Or.inl (Prod.Lex.left _ _ lower)
    · subst era'
      rcases Nat.lt_trichotomy round round' with lower | equal | higher
      · exact Or.inl (Prod.Lex.right _ lower)
      · exact Or.inr (Or.inl (by rw [equal]))
      · exact Or.inr (Or.inr (Prod.Lex.right _ higher))
    · exact Or.inr (Or.inr (Prod.Lex.left _ _ higher))

/-- The lexicographic order unfolded: era first, then the view. -/
theorem ballotLt_iff (a b : Ballot) :
    ballotLt a b ↔ a.1 < b.1 ∨ (a.1 = b.1 ∧ a.2 < b.2) := by
  constructor
  · intro h
    cases h with
    | left _ _ h => exact Or.inl h
    | right _ h => exact Or.inr ⟨rfl, h⟩
  · intro h
    obtain ⟨a1, a2⟩ := a
    obtain ⟨b1, b2⟩ := b
    rcases h with h | ⟨h1, h2⟩
    · exact Prod.Lex.left _ _ h
    · simp only at h1; subst h1; exact Prod.Lex.right _ h2

/-- A later ballot never belongs to an earlier configuration era. -/
theorem era_mono {b c : Ballot} (later : ballotLt c b) : era c ≤ era b := by
  cases later with
  | left _ _ h => exact Nat.le_of_lt h
  | right _ _ => exact Nat.le_refl _

/-- Every era has arbitrarily large ballots. -/
theorem next_ballot (b : Ballot) (e : Nat) (above : era b ≤ e) :
    ∃ c, ballotLt b c ∧ era c = e := by
  refine ⟨(e, b.2 + 1), ?_, rfl⟩
  rcases Nat.eq_or_lt_of_le above with equal | lower
  · subst e
    exact Prod.Lex.right _ (Nat.lt_succ_self _)
  · exact Prod.Lex.left _ _ lower
end UVR
