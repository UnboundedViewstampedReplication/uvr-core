import UVR.Eras
import UVR.Core.Paxos

/-!
# The Eras-to-Core adapter

The old era-indexed history (`Paxos` from `UVR/Eras.lean`, with its premise
language P1-P7, `EraMono`, `EraLe`) is a specification surface; the Core
spine carries the algorithm once. `toCorePaxos` embeds an old history as a
Core history, and `old_inv_core` discharges the Core invariant from the old
premises. `theorem10_bridge` is the resulting agreement bridge through
`UVR.Paxos.agreement`.

Two Core obligations are NOT consequences of the old premise set and are
taken as explicit premises (see `old_inv_core`):

- Core's `CoreInv` requires BOTH quorum nonemptinesses; the old theorem 10
  hypothesizes only phase-II nonemptiness.
- Core's `Paxos.Inv.promisedTopology` bounds the era of every PROMISED
  ballot by the instance's era. The old `EraLe` bounds only PROPOSED
  ballots, and no P-clause constrains a promise's own ballot era (the old
  conditional model admits a promise for a future-era ballot at a
  past-era instance), so the promise-version `EraLe'` is genuinely
  stronger than `EraLe`.

The old `theorem10` statement therefore cannot route through
`UVR.Paxos.agreement` without those extra premises (and this module imports
`UVR/Eras.lean`, so the old statement cannot delegate here either); it
keeps its existing proof, which already routes through Core's own
`UVR.Synod.theorem8`. `theorem10_bridge` is the route keepers use once they
can supply the Core premise set.
-/

universe u v w

section Embed
variable {A : Type} {B : Type} {V : Type}

/-- The old era-indexed history as a Core history: the quorum families
become the topology (P1 is exactly its overlap laws), the era and
instance-era functions become the epoch functions, and the message fields
carry over — `promised` to `promisedFree` and `promisedV` to
`promisedPrev`, with identical binder orders `(i, a, b)` and
`(i, a, b, b')`. -/
def toCorePaxos (P : Paxos A B V) (hp1 : P.P1) : UVR.Paxos A B V where
  lt := P.lt
  topology :=
    { QI := P.QI
      QII := P.QII
      same := fun e => (hp1 e).1.symm
      next := fun e => (hp1 e).2 }
  epochs := ⟨P.era, P.eInst⟩
  promisedFree := P.promised
  promisedPrev := P.promisedV
  proposed := P.proposed
  accepted := P.accepted
  chosen := P.chosen
  value := P.v

/-- The promised-ballot version of `EraLe` that Core's `promisedTopology`
clause requires. -/
def EraLe' (P : Paxos A B V) : Prop :=
  ∀ i a b, (P.promised i a b ∨ ∃ c, P.promisedV i a b c) → P.era b ≤ P.eInst i

/-- The old premises discharge the Core invariant of the embedded history.
The promise-era premise `EraLe'` and the phase-I nonemptiness are genuinely
new obligations (see the module doc); the rest of the discharge map is
definitional: P1 becomes the topology's overlap fields, `EraMono` becomes
`CoreInv.ballotEraMono`, P23/P4 become `CoreInv.free`/`CoreInv.previous`,
P5/P6 become `CoreInv.proposal`/`CoreInv.acceptance`, and P7 splits into
`CoreInv.choiceEpoch` and `CoreInv.choice`. -/
theorem old_inv_core {P : Paxos A B V} (hI : P.Inv)
    (ho : WellFounded P.lt ∧ (∀ a b c, P.lt a b → P.lt b c → P.lt a c) ∧
      (∀ a, ¬ P.lt a a) ∧ (∀ a b, P.lt a b ∨ a = b ∨ P.lt b a))
    (hneI : ∀ e q, P.QI e q → ∃ a, q a)
    (hneII : ∀ e q, P.QII e q → ∃ a, q a)
    (heraP : EraLe' P) :
    (toCorePaxos P hI.p1).Inv where
  core := {
    order := ho
    ballotEraMono := hI.mono
    free := hI.p23
    previous := hI.p4
    proposal := hI.p5
    acceptance := hI.p6
    choiceEpoch := fun i b h => (hI.p7 i b h).1
    choice := fun i b h => (hI.p7 i b h).2
    nonemptyI := hneI
    nonemptyII := hneII
  }
  promisedTopology := heraP

/-- Agreement through the Core spine: the embedded history satisfies the
Core invariant, so Core's own agreement theorem applies. -/
theorem theorem10_bridge {P : Paxos A B V} (hI : P.Inv)
    (ho : WellFounded P.lt ∧ (∀ a b c, P.lt a b → P.lt b c → P.lt a c) ∧
      (∀ a, ¬ P.lt a a) ∧ (∀ a b, P.lt a b ∨ a = b ∨ P.lt b a))
    (hneI : ∀ e q, P.QI e q → ∃ a, q a)
    (hneII : ∀ e q, P.QII e q → ∃ a, q a)
    (heraP : EraLe' P)
    {i : Nat} {b1 b2 : B} (h1 : P.chosen i b1) (h2 : P.chosen i b2) :
    P.v i b1 = P.v i b2 :=
  UVR.Paxos.agreement (old_inv_core hI ho hneI hneII heraP) h1 h2

end Embed