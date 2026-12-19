import UVR.Core.Ballot
import UVR.Eras
import UVR.Adapter

/-! Rung 32 — UVR.Ballot encodings: when a scalar host representation is sound.

The ladder's ballots are `(era, view)` pairs under the lexicographic order
`UVR.ballotLt` (`LexBallot.lean`). A host is free to carry one scalar instead — a byte
packing, a scaled integer, an IEEE binary64 — provided the encoding is
strictly monotone into a well-founded strict total order. This module proves
the transfer theorem that licenses any such encoding: the pulled-back scalar
comparison *is* `UVR.ballotLt`, so every order-theoretic side condition of
the agreement route (the Core bridge `theorem10_bridge`) is inherited
unchanged.

The float reading: a binary64 significand is 53 bits, so an integer-valued
scalar is exact below `2^53`. With 32 view bits the era horizon is `2^21`;
inside it the scaled packing is exact and strictly monotone (`pack_strictMono`,
`pack_u32_below_f64_horizon`). Past the horizon the representation rounds, two
ballots share one scalar, and totality of the pulled-back order fails at
exactly the colliding pair (`collision_not_total`). -/

namespace BallotEncoding

/-- The relation a host actually decides: comparison of the scalar encodings. -/
def encodedLt {α : Type} (encode : UVR.Ballot → α) (lt : α → α → Prop) :
    UVR.Ballot → UVR.Ballot → Prop :=
  fun a b => lt (encode a) (encode b)

/-- The requirements on the scalar side: a well-founded strict total order. -/
structure StrictTotalOrderSpec {α : Type} (lt : α → α → Prop) : Prop where
  wf : WellFounded lt
  trans : ∀ a b c, lt a b → lt b c → lt a c
  irrefl : ∀ a, ¬ lt a a
  total : ∀ a b, lt a b ∨ a = b ∨ lt b a

/-- The encoding ruling: a strictly monotone encoding decides exactly the
lexicographic ballot order. The converse direction is where monotonicity is
load-bearing: were two distinct ballots to share one scalar, neither
trichotomy branch could be recovered. -/
theorem encodedLt_iff_bLt {α : Type} {lt : α → α → Prop}
    (ho : StrictTotalOrderSpec lt) {encode : UVR.Ballot → α}
    (hmono : ∀ a b, UVR.ballotLt a b → lt (encode a) (encode b)) :
    ∀ a b, encodedLt encode lt a b ↔ UVR.ballotLt a b := by
  intro a b
  constructor
  · intro h
    rcases UVR.ballotOrder.total a b with hab | hab | hab
    · exact hab
    · subst hab; exact absurd h (ho.irrefl _)
    · exact absurd (ho.trans _ _ _ h (hmono _ _ hab)) (ho.irrefl _)
  · exact hmono a b

/-- The pulled-back relation and `UVR.ballotLt` are the same relation. -/
theorem encodedLt_eq_bLt {α : Type} {lt : α → α → Prop}
    (ho : StrictTotalOrderSpec lt) {encode : UVR.Ballot → α}
    (hmono : ∀ a b, UVR.ballotLt a b → lt (encode a) (encode b)) :
    encodedLt encode lt = UVR.ballotLt := by
  funext a b
  exact propext (encodedLt_iff_bLt ho hmono a b)

/-- Any UVR.Synod history whose ballot order is the pulled-back scalar comparison
satisfies the order side conditions outright. -/
theorem UVR.Synod.order_encoded {A V : Type} (S : UVR.Synod A UVR.Ballot V)
    {α : Type} {lt : α → α → Prop} (ho : StrictTotalOrderSpec lt)
    {encode : UVR.Ballot → α} (hmono : ∀ a b, UVR.ballotLt a b → lt (encode a) (encode b))
    (hlt : S.lt = encodedLt encode lt) : S.Order := by
  have hb : S.lt = UVR.ballotLt := by rw [hlt, encodedLt_eq_bLt ho hmono]
  refine ⟨?_, ?_, ?_, ?_⟩ <;> rw [hb]
  · exact UVR.ballotOrder.wf
  · exact UVR.ballotOrder.trans
  · exact UVR.ballotOrder.irrefl
  · exact UVR.ballotOrder.total

/-- Theorem 10 specialised to scalar-encoded ballots: agreement is inherited
through any sound encoding, exactly as for the literal lexicographic pair.
The route is the Core bridge (`theorem10_bridge`); its phase-I nonemptiness
and promised-ballot era bound `EraLe'` are explicit premises (statement
change: the old route through `Paxos.theorem10` required neither). -/
theorem Paxos.theorem10_encoded {A V : Type} (P : Paxos A UVR.Ballot V)
    {α : Type} {lt : α → α → Prop} (ho : StrictTotalOrderSpec lt)
    {encode : UVR.Ballot → α} (hmono : ∀ a b, UVR.ballotLt a b → lt (encode a) (encode b))
    (hlt : P.lt = encodedLt encode lt) (_hera : P.era = UVR.era)
    (hI : P.Inv) (hneI : ∀ e q, P.QI e q → ∃ a, q a)
    (hne : ∀ e q, P.QII e q → ∃ a, q a) (heraP : EraLe' P)
    {i : Nat} {b1 b2 : UVR.Ballot} (h1 : P.chosen i b1) (h2 : P.chosen i b2) :
    P.v i b1 = P.v i b2 := by
  have hoP : WellFounded P.lt ∧ (∀ a b c, P.lt a b → P.lt b c → P.lt a c) ∧
      (∀ a, ¬ P.lt a a) ∧ (∀ a b, P.lt a b ∨ a = b ∨ P.lt b a) := by
    rw [hlt, encodedLt_eq_bLt ho hmono]
    exact ⟨UVR.ballotOrder.wf, UVR.ballotOrder.trans, UVR.ballotOrder.irrefl,
      UVR.ballotOrder.total⟩
  exact theorem10_bridge hI hoP hneI hne heraP h1 h2

/-- The scaled packing: era in the high position, view below the modulus. -/
def pack (m : Nat) (b : UVR.Ballot) : Nat := b.1 * m + b.2

/-- The scaled packing is strictly monotone in `UVR.ballotLt` on its domain (views
below the modulus): era dominates because a full view cycle is one era step. -/
theorem pack_strictMono {m : Nat} {a b : UVR.Ballot} (ha : a.2 < m) (_hb : b.2 < m)
    (h : UVR.ballotLt a b) : pack m a < pack m b := by
  rw [UVR.ballotLt_iff] at h
  obtain ⟨a1, a2⟩ := a
  obtain ⟨b1, b2⟩ := b
  rcases h with h | ⟨he, hv⟩
  · have h1 : a1 * m + a2 < a1 * m + m := Nat.add_lt_add_left ha _
    have h2 : a1 * m + m = (a1 + 1) * m := (Nat.succ_mul a1 m).symm
    have h3 : (a1 + 1) * m ≤ b1 * m := Nat.mul_le_mul_right m (Nat.succ_le_of_lt h)
    have h4 : b1 * m ≤ b1 * m + b2 := Nat.le_add_right _ _
    exact Nat.lt_of_lt_of_le h1 (h2 ▸ Nat.le_trans h3 h4)
  · subst he
    exact Nat.add_lt_add_left hv _

/-- The natural-number order is a well-founded strict total order. -/
theorem natOrder : StrictTotalOrderSpec (· < · : Nat → Nat → Prop) where
  wf := Nat.lt_wfRel.wf
  trans := fun _ _ _ => Nat.lt_trans
  irrefl := Nat.lt_irrefl
  total := fun _ _ => by omega

/-- The IEEE binary64 exactness horizon: `2^53`. Integer-valued scalars below
this are exactly representable, so a host comparing packed ballots as
binary64 values decides the same order as `Nat` comparison. -/
def f64ExactHorizon : Nat := 9007199254740992

/-- With thirty-two view bits, era `2^21` is the horizon: every scaled packing
below it is exactly representable in binary64. -/
theorem pack_u32_below_f64_horizon {e v : Nat}
    (he : e < 2097152) (hv : v < 4294967296) :
    pack 4294967296 (e, v) < f64ExactHorizon := by
  have h1 : e * 4294967296 + (v + 1) ≤ (e + 1) * 4294967296 := by
    rw [Nat.succ_mul]
    exact Nat.add_le_add_left (Nat.succ_le_of_lt hv) _
  have h2 : (e + 1) * 4294967296 ≤ 2097152 * 4294967296 :=
    Nat.mul_le_mul_right _ (Nat.succ_le_of_lt he)
  show e * 4294967296 + v < 9007199254740992
  exact Nat.lt_of_lt_of_le (Nat.lt_succ_self _) (Nat.le_trans h1 h2)

/-- The u64 wire instance: inside the domain (both views below the modulus),
the scalar comparison of the packings decides `UVR.ballotLt` in both directions. The
strict monotonicity of the packing holds only on the domain, so the ruling is
stated per compared pair — which is what a host's comparison site discharges. -/
theorem pack32_decides_bLt {a b : UVR.Ballot}
    (ha : a.2 < 4294967296) (hb : b.2 < 4294967296) :
    encodedLt (pack 4294967296) (· < ·) a b ↔ UVR.ballotLt a b := by
  constructor
  · intro h
    rcases UVR.ballotOrder.total a b with hab | hab | hab
    · exact hab
    · subst hab; exact absurd h (Nat.lt_irrefl _)
    · exact absurd (Nat.lt_trans h (pack_strictMono hb ha hab)) (Nat.lt_irrefl _)
  · intro h
    exact pack_strictMono ha hb h

/-- The colliding encoding: the scalar retains the view only. -/
def viewOnly (b : UVR.Ballot) : Nat := b.2

/-- Negative control: two ballots of different eras share one scalar, and the
pulled-back relation cannot decide them — totality fails at exactly the
colliding pair. This is the shape of the float failure past the exactness
horizon: rounding is a collision. -/
theorem collision_not_total :
    ¬ (encodedLt viewOnly (· < ·) (1, 0) (0, 0) ∨ (1, 0) = (0, 0) ∨
        encodedLt viewOnly (· < ·) (0, 0) (1, 0)) := by
  simp [encodedLt, viewOnly]

end BallotEncoding
