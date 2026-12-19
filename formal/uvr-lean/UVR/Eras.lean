/-
  Rung 4 — Consistency of era-indexed Paxos (Turner, UPaxos paper, Appendix C).

  Configurations ⟨QI_e, QII_e⟩ are indexed by era e. Every ballot b carries an
  era e(b). Every instance (slot) i has an era e(i). Phase I for ballot b uses
  QI_{e(b)}; phase II for instance i uses QII_{e(i)}.

  P1 (the UPaxos safety equation)      QII_e ⌢ QI_e ⌢ QII_{e+1}   for every e
  is the ONLY assumption about configurations. This module now carries the
  specification surface only: the history structure and its premise language
  P1–P7, EraMono, EraLe, and Inv. The agreement proof lives once, on the Core
  spine — `UVR/Adapter.lean` embeds a history here as a Core history
  (`toCorePaxos`) and discharges the Core invariant from these premises
  (`old_inv_core`, `theorem10_bridge`); every consumer reaches agreement
  through that bridge. The old per-instance Synod projection (lemma 9,
  `toSynod`, `theorem10`) has been deleted with it, as has the lex special
  case `theorem10_lex` (the lex and encoded consumers build the order laws
  from `UVR.ballotOrder` themselves). `eraMono_lex` remains: the lex-ballot
  instances get `EraMono` for free from it, and `UVR.Frown.symm` remains for
  the adapter's topology fields.

  Honest scope: the paper derives "proposed_i(b) ⇒ e(b) ≤ e(i)" from the
  multi-promise machinery (P2–P5, i_max, e nondecreasing). We take that
  consequence as the hypothesis `eraLe` here; multi-promises are not modelled.
-/
import UVR.Core.Synod
import UVR.Core.Ballot

universe u v w

theorem UVR.Frown.symm {A : Type u} {Q1 Q2 : UVR.QSys A} (h : UVR.Frown Q1 Q2) : UVR.Frown Q2 Q1 := by
  intro q2 q1 h2 h1
  obtain ⟨a, ha1, ha2⟩ := h q1 q2 h1 h2
  exact ⟨a, ha2, ha1⟩

/-- Era-indexed Paxos history (instances indexed by `Nat`). -/
structure Paxos (A : Type u) (B : Type v) (V : Type w) where
  lt        : B → B → Prop
  era       : B → Nat                  -- e(b)
  QI        : Nat → UVR.QSys A             -- QI_e
  QII       : Nat → UVR.QSys A             -- QII_e
  eInst     : Nat → Nat                -- e(i)
  promised  : Nat → A → B → Prop       -- promised_i(a,b) (multi-promises already expanded)
  promisedV : Nat → A → B → B → Prop   -- promised_i(a,b;b')
  proposed  : Nat → B → Prop
  accepted  : Nat → A → B → Prop
  chosen    : Nat → B → Prop
  v         : Nat → B → V

namespace Paxos
variable {A : Type u} {B : Type v} {V : Type w} (P : Paxos A B V)

/-- P1: the UPaxos safety equation, era-adjacent. -/
def P1 : Prop := ∀ e, UVR.Frown (P.QII e) (P.QI e) ∧ UVR.Frown (P.QI e) (P.QII (e+1))

/-- UVR.Ballot order respects eras. -/
def EraMono : Prop := ∀ b1 b2, P.lt b2 b1 → P.era b2 ≤ P.era b1

/-- Consequence of P2–P5 in the paper: a proposal's ballot era is at most the instance era. -/
def EraLe : Prop := ∀ i b, P.proposed i b → P.era b ≤ P.eInst i

/-- P2/P3 (promise part): a free promise for b forbids acceptances below b. -/
def P23 : Prop := ∀ i a b b', P.promised i a b → P.lt b' b → ¬ P.accepted i a b'
/-- P4: promised_i(a,b;b') carries the greatest acceptance below b. -/
def P4 : Prop := ∀ i a b b', P.promisedV i a b b' →
  P.lt b' b ∧ P.accepted i a b' ∧ ∀ b'', P.lt b' b'' → P.lt b'' b → ¬ P.accepted i a b''
/-- P5: proposals are backed by a QI_{e(b)} quorum; value rule as in S4. -/
def P5 : Prop := ∀ i b, P.proposed i b → ∃ q, P.QI (P.era b) q ∧
  (∀ a, q a → P.promised i a b ∨ ∃ b', P.promisedV i a b b') ∧
  ((∃ a b', q a ∧ P.promisedV i a b b') →
    ∃ bm, (∃ a, q a ∧ P.promisedV i a b bm) ∧
      (∀ a b', q a → P.promisedV i a b b' → ¬ P.lt bm b') ∧
      P.v i b = P.v i bm)
/-- P6. -/
def P6 : Prop := ∀ i a b, P.accepted i a b → P.proposed i b
/-- P7: chosen_i(b) ⇒ e(i) ≤ e(b)+1 and a QII_{e(i)} quorum accepted. -/
def P7 : Prop := ∀ i b, P.chosen i b → P.eInst i ≤ P.era b + 1 ∧
  ∃ q, P.QII (P.eInst i) q ∧ ∀ a, q a → P.accepted i a b

structure Inv : Prop where
  p1    : P.P1
  mono  : P.EraMono
  eraLe : P.EraLe
  p23   : P.P23
  p4    : P.P4
  p5    : P.P5
  p6    : P.P6
  p7    : P.P7

/-- For lex ballots the `EraMono` invariant is free. -/
theorem eraMono_lex {A : Type} {V : Type} (P : Paxos A UVR.Ballot V)
    (hlt : P.lt = UVR.ballotLt) (hera : P.era = UVR.era) : P.EraMono := by
  intro b1 b2 h
  rw [hlt] at h; rw [hera]
  exact UVR.era_mono h

end Paxos
