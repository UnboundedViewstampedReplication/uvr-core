import UVR.Core.Leader
import UVR.ViewJump

/-!
# Rider and standalone nomination

A nomination advances the view by a positive offset to any in-range leader
position; it needs no membership plan. A nomination riding at the end of a
membership sequence is co-located with that sequence's final slot and takes
the era established there. A standalone nomination instead occupies the next
slot of its own and leaves the era unchanged.

In either placement the nomination is effective only when its bumped ballot
is chosen at its placement slot. The standalone case therefore advances the
slot without establishing an era. Both placements strictly increase the view.
The standalone ballot also satisfies `ViewJump.Rule` under that rule's usual
freshness and entitlement premises, and an effective placement satisfies both
era bounds used by the era-indexed history conditions.
-/

namespace Nominate

/-- A request to select `target` by advancing the view by `offset`. -/
structure Command where
  target : Nat
  offset : Nat

/-- A legal nomination has a positive offset, an in-range target and a view
advance which lands at exactly that target. -/
def Legal {A : Type} (voters : List A) (baseView : Nat) (n : Command) : Prop :=
  0 < n.offset ∧ n.target < voters.length ∧
    (baseView + n.offset) % voters.length = n.target

/-- Every leader position is selectable without a membership plan. -/
theorem any_leader {A : Type} (voters : List A) (baseView target : Nat)
    (hi : target < voters.length) :
    ∃ n : Command, Legal voters baseView n := by
  obtain ⟨offset, hpositive, hview⟩ :=
    UVR.Leader.view_advances_to_any_leader voters baseView target hi
  exact ⟨⟨target, offset⟩, hpositive, hi, hview⟩

/-- A legal nomination selects the requested member of the voter sequence. -/
theorem legal_selects {A : Type} [Inhabited A] (voters : List A)
    (baseView : Nat) (n : Command) (h : Legal voters baseView n) :
    UVR.Leader.leaderAt voters (baseView + n.offset) = voters[n.target]! := by
  unfold UVR.Leader.leaderAt
  rw [h.2.2]

/-- The placement coordinates relevant to a nomination. For a rider, the input
state is already at the end of its membership sequence. -/
structure State where
  slot : Nat
  era : Nat
  view : Nat

/-- The ballot at a placement. -/
def ballot (s : State) : UVR.Ballot := (s.era, s.view)

/-- Apply a nomination at the end of a membership sequence. The slot and era
are those established by the sequence; only the view moves. -/
def rider (membershipEnd : State) (n : Command) : State :=
  { membershipEnd with view := membershipEnd.view + n.offset }

/-- Apply a standalone nomination in its own next slot. Its era is unchanged. -/
def standalone (previous : State) (n : Command) : State where
  slot := previous.slot + 1
  era := previous.era
  view := previous.view + n.offset

/-- A rider adds no slot and no era movement to its membership sequence. -/
theorem rider_co_located (membershipEnd : State) (n : Command) :
    (rider membershipEnd n).slot = membershipEnd.slot ∧
      (rider membershipEnd n).era = membershipEnd.era ∧
        (rider membershipEnd n).view = membershipEnd.view + n.offset :=
  ⟨rfl, rfl, rfl⟩

/-- A standalone nomination has slot weight one and era weight zero. -/
theorem standalone_own_slot (previous : State) (n : Command) :
    (standalone previous n).slot = previous.slot + 1 ∧
      (standalone previous n).era = previous.era ∧
        (standalone previous n).view = previous.view + n.offset :=
  ⟨rfl, rfl, rfl⟩

/-- A positive rider is a strict view jump from the membership sequence's
final ballot, within the era that sequence established. -/
theorem rider_strict (membershipEnd : State) (n : Command)
    (hpositive : 0 < n.offset) :
    UVR.ballotLt (ballot membershipEnd) (ballot (rider membershipEnd n)) := by
  exact Prod.Lex.right membershipEnd.era (by
    change membershipEnd.view < membershipEnd.view + n.offset
    omega)

/-- A positive standalone nomination is a strict view jump within its
unchanged era. -/
theorem standalone_strict (previous : State) (n : Command)
    (hpositive : 0 < n.offset) :
    UVR.ballotLt (ballot previous) (ballot (standalone previous n)) := by
  exact Prod.Lex.right previous.era (by
    change previous.view < previous.view + n.offset
    omega)

/-- A legal standalone nomination satisfies the complete view-jump rule when
the target has the rule's usual freshness and entitlement evidence. Its era
adjacency is immediate because a standalone nomination changes no era. -/
theorem standalone_rule {C A V : Type} (voters : List C)
    (P : Paxos A UVR.Ballot V) (hlt : P.lt = UVR.ballotLt)
    (hera : P.era = UVR.era) (previous : State) (n : Command)
    (hlegal : Legal voters previous.view n)
    (hno : (∀ i a, ¬ P.promised i a (ballot (standalone previous n))) ∧
      (∀ i a b, ¬ P.promisedV i a (ballot (standalone previous n)) b) ∧
      (∀ i a, ¬ P.accepted i a (ballot (standalone previous n))))
    (hent : ∃ i bc, P.chosen i bc ∧ P.lt bc (ballot (standalone previous n))) :
    ViewJump.Rule P (ballot previous) (ballot (standalone previous n)) where
  strictIncrease := by
    rw [hlt]
    exact standalone_strict previous n hlegal.1
  noReuse := hno
  eraAdjacency := by
    rw [hera]
    change previous.era ≤ previous.era + 1
    omega
  entitlement := hent

/-- A placement is effective when its own slot carries its era and chooses
its bumped ballot. For a standalone placement this is the new next slot; for
a rider it is the membership sequence's existing final slot. -/
def Effective {A V : Type} (P : Paxos A UVR.Ballot V) (s : State) : Prop :=
  P.eInst s.slot = s.era ∧ P.chosen s.slot (ballot s)

/-- An effective placement meets the proposal/choice era bounds of
`Paxos.EraLe` and `Paxos.P7`. This is the history-consistency obligation for
both placements; in particular, a standalone nomination needs no era bump. -/
theorem effective_era_bounds {A V : Type} (P : Paxos A UVR.Ballot V)
    (hera : P.era = UVR.era) (s : State) (h : Effective P s) :
    P.era (ballot s) ≤ P.eInst s.slot ∧ P.eInst s.slot ≤ P.era (ballot s) + 1 := by
  rw [hera]
  change s.era ≤ P.eInst s.slot ∧ P.eInst s.slot ≤ s.era + 1
  rw [h.1]
  exact ⟨Nat.le_refl _, Nat.le_succ _⟩

/-- Committing a standalone nomination in its own slot preserves per-slot
agreement. This is the existing era-indexed view-jump safety theorem applied
at precisely the standalone placement's new slot. -/
theorem standalone_safe {A V : Type} (P : Paxos A UVR.Ballot V)
    (hlt : P.lt = UVR.ballotLt) (hera : P.era = UVR.era)
    (hI : P.Inv) (hneI : ∀ e q, P.QI e q → ∃ a, q a)
    (hne : ∀ e q, P.QII e q → ∃ a, q a) (heraP : EraLe' P)
    (previous : State) (n : Command)
    (r : ViewJump.Rule P (ballot previous) (ballot (standalone previous n)))
    (heffective : Effective P (standalone previous n))
    {c : UVR.Ballot} (hother : P.chosen (standalone previous n).slot c) :
    P.v (standalone previous n).slot (ballot (standalone previous n)) =
      P.v (standalone previous n).slot c :=
  ViewJump.view_jump_safe P hlt hera hI hneI hne heraP r heffective.2 hother

end Nominate
