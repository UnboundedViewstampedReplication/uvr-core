import UVR.PlannedEvidence
import UVR.ReincarnationFive

/-!
# The cast completes the exchange: the own-log install is P4/P5-backed

The planned-evidence exchange (`UVR/PlannedEvidence.lean`) leaves two own-log
composition obligations open: the certification role of the collected
answers (§8.7.6's intersection argument) and the own-log install's P4/P5
backing. This module discharges both, in the era-indexed promise language of
`UVR/Eras.lean`, as ONE further transition over the bridgehead.

The transition is §8.7.7 step 5's serialised node transition. The
bridgehead's `publish` is the pre-cast stage: the exchange has completed and
the pivot's own promise sits in the promise space while the collected answers
stay outside it. Completing the phase-one quorum was never in doubt
(`PlannedEvidence.completes_q'`); what the cast adds is the serialisation:

* the collected answers enter the promise space as the crossing ballot's
  promises — they never fence the live era slots, because every fresh promise
  sits at the crossing instance alone and the crossing slot is virgin
  (`PlannedEvidence.publish_inv`'s arm discipline), so the era-e pipeline's
  guards frame across the cast (`install_frames_live`);
* the pivot's own-log proposal is admitted at the crossing instance and
  ballot, carrying the pivot's installed log entry as its value.

What is then proved:

* `install_inv` — the composed record satisfies the era-indexed invariant
  `Paxos.Inv`. P4 frames: no `promisedV` enters, because P4 itself plus the
  crossing slot's virginity makes any promisedV at the crossing ballot
  impossible. P5's promiser clause discharges from the machine's
  completeness over the prospective quorum, and P5's own family clause — the
  crossing ballot's phase-one quorum family must admit the vote set the
  pivot fixed — is the one load-bearing premise, taken exactly as P5 states
  it, never weakened;
* `install_demands_family` — the kernel-checked negative control: with
  concrete two-era phase-one families in which the era-e vote set is legal
  but the crossing ballot's own family refuses it, the composed record
  VIOLATES P5 at the added proposal. The family clause is therefore not an
  invention: without it the own-log install has no phase-one backing, which
  is precisely the disagreement this module reconciles;
* `install_agreement` — agreement among chosen values: the composed record
  carries the invariant, so the Core agreement bridge applies verbatim. This
  is NOT the durability model's certification claim. Nothing here identifies a
  chosen value with the installed `own`, and under `hstar` no choice at the
  crossing instance exists. The claim that the pivot's own log contains every
  committed entry of the era is a different statement about histories; it is
  proved in `UVR/OwnLogContainment.lean`, where the pivot's own membership of
  the committing quorum plus retention does the work;
* the standing five-node instance exercises the reconciliation:
  `ReincarnationFive.e1_e2_pivot`'s vote set is a member of the crossing
  ballot's own phase-one family — and provably NOT of the old era's family,
  so the pivot-selection duty is the crossing ballot's own era, exactly as
  the negative control demands.

What is deliberately not claimed: liveness (that a pivot exists, that
messages arrive); the non-virgin crossing slot (the bridgehead's machine
arms on a fresh target, so no promisedV record enters at the cast); and any
change to the era-indexed agreement or selection statements — none is made.

The family premise is the protocol's own: `hfam` requires the prospective
vote set in the CROSSING ballot's phase-one family, which is what P5 needs
(the negative control shows the requirement is real). The durability model's
pivot condition (`qI` legal under `config(e+1)`), the paper's governing
equation (`q' ∈ QI_{e+1}`) and the TLA+ `PivotExists` guard
(`IsViewQuorum(1, …)`) state the same crossing-era reading. The five-node
instance is provably not an old-era majority, which is the point: the guard
is the new era's.
-/

namespace OwnLogInstall

variable {A V : Type} {q q' : UVR.NSet A} {ℓ : A}

/-! ### The cast-and-install transition -/

/-- The cast-and-install transition (§8.7.7 step 5, the serialised node
transition): over the bridgehead's published record, the promise space
additionally admits the machine's collected answers as the crossing ballot's
promises and the pivot's cast entry (already added by `publish`); the
proposal space additionally admits the pivot's own-log proposal at the
crossing instance and ballot; the value at the crossing slot is the pivot's
installed log entry `own`. Every other field frames over the underlying
history. -/
def install (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) : Paxos A UVR.Ballot V :=
  { P with
    promised := fun i a b =>
      P.promised i a b ∨ (i = istar ∧ b = target ∧ a = ℓ) ∨
        (i = istar ∧ b = target ∧ m.collected a)
    proposed := fun i b => P.proposed i b ∨ (i = istar ∧ b = target)
    v := fun i b =>
      if i = istar ∧ b.1 = target.1 ∧ b.2 = target.2 then own else P.v i b }

/-- The cast's promise space: the underlying history's, plus the pivot's
cast entry plus the collected answers, all at the crossing instance and
ballot and nowhere else. -/
theorem install_promised (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) (i : Nat) (a : A) (b : UVR.Ballot) :
    (install P m istar target own).promised i a b ↔
      P.promised i a b ∨ (i = istar ∧ b = target ∧ a = ℓ) ∨
        (i = istar ∧ b = target ∧ m.collected a) :=
  ⟨fun h => h, fun h => h⟩

/-- The cast's proposal space: the underlying history's plus the own-log
proposal at the crossing instance and ballot. -/
theorem install_proposed (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) (i : Nat) (b : UVR.Ballot) :
    (install P m istar target own).proposed i b ↔
      P.proposed i b ∨ (i = istar ∧ b = target) :=
  ⟨fun h => h, fun h => h⟩

/-- The installed value sits at the crossing slot. -/
theorem install_v_self (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) :
    (install P m istar target own).v istar target = own := by
  show (if istar = istar ∧ target.1 = target.1 ∧ target.2 = target.2 then own
    else P.v istar target) = own
  split
  · rfl
  · rename_i h
    exact (h ⟨rfl, rfl, rfl⟩).elim

/-- Any other slot keeps the underlying history's value: the installation
moves no committed decision. -/
theorem install_v_other (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) (i : Nat) (b : UVR.Ballot)
    (hne : i ≠ istar ∨ b ≠ target) :
    (install P m istar target own).v i b = P.v i b := by
  show (if i = istar ∧ b.1 = target.1 ∧ b.2 = target.2 then own else P.v i b) = P.v i b
  split
  · rename_i h
    rcases h with ⟨hi, hb1, hb2⟩
    have hb : b = target := by
      show (b.1, b.2) = target
      rw [hb1, hb2]
    rcases hne with hne | hne
    · exact absurd hi hne
    · exact absurd hb hne
  · rfl

/-- The era-(e) live slots frame across the cast: no promise outside the
crossing instance moves. -/
theorem install_frames_live (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) (i : Nat) (hne : i ≠ istar)
    (a : A) (b : UVR.Ballot) :
    (install P m istar target own).promised i a b = P.promised i a b := by
  simp [install, hne]

/-- The cast adds the exchange's promises and nothing else: a cast promise
at a slot or ballot other than the crossing is already an underlying
promise, and at the crossing the added promises are the pivot's own entry
and the collected answers — never the served quorum's outer members. -/
theorem install_promised_exactly (P : Paxos A UVR.Ballot V)
    (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) (i : Nat) (a : A) (b : UVR.Ballot)
    (h : (install P m istar target own).promised i a b) :
    P.promised i a b ∨ (i = istar ∧ b = target ∧ (a = ℓ ∨ m.collected a)) := by
  rcases (install_promised P m istar target own i a b).mp h with h | h | h
  · exact Or.inl h
  · exact Or.inr ⟨h.1, h.2.1, Or.inl h.2.2⟩
  · exact Or.inr ⟨h.1, h.2.1, Or.inr h.2.2⟩

/-- With the machine complete, the cast's promise space covers the whole
prospective quorum `q'` at the crossing ballot: the pivot's own promise plus
the collected answers. This is the cast-stage version of
`PlannedEvidence.completes_q'`. -/
theorem install_promised_q' (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V) (a : A) (ha : q' a)
    (hcomp : m.Complete) :
    (install P m istar target own).promised istar a target := by
  by_cases h : a = ℓ
  · exact (install_promised P m istar target own istar a target).mpr
      (Or.inr (Or.inl ⟨rfl, rfl, h⟩))
  · exact (install_promised P m istar target own istar a target).mpr
      (Or.inr (Or.inr ⟨rfl, rfl, hcomp a ha h⟩))

/-! ### The composed record satisfies the era-indexed invariant -/

/-- P5's discharge for the own-log proposal: the prospective quorum's
coverage by the cast's promises, with the value rule's promisedV branch
witness-free because any promisedV at the crossing ballot would carry an
acceptance at the virgin crossing slot. -/
theorem install_p5_self (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (hstar : ∀ a c, ¬ P.accepted istar a c)
    (hfam : P.QI (P.era target) q') (hcomp : m.Complete) :
    ∃ q, (install P m istar target own).QI
        ((install P m istar target own).era target) q ∧
      (∀ a, q a → (install P m istar target own).promised istar a target ∨
        ∃ b', (install P m istar target own).promisedV istar a target b') ∧
      ((∃ a b', q a ∧ (install P m istar target own).promisedV istar a target b') →
        ∃ bm, (∃ a, q a ∧ (install P m istar target own).promisedV istar a target bm) ∧
          (∀ a b', q a → (install P m istar target own).promisedV istar a target b' →
            ¬ (install P m istar target own).lt bm b') ∧
            (install P m istar target own).v istar target =
              (install P m istar target own).v istar bm) := by
  refine ⟨q', hfam, fun a hqa => Or.inl (install_promised_q' P m istar target own a hqa hcomp),
    fun hex => ?_⟩
  obtain ⟨a, b', _, hv⟩ := hex
  exact absurd (hI.p4 istar a target b' hv).2.1 (hstar a b')

/-- P1 (quorum intersection) frames: the install changes no quorum field. -/
theorem install_p1 (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (_hstar : ∀ a c, ¬ P.accepted istar a c)
    (_hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).P1 := by
  exact hI.p1
/-- EraMono (ballot order respects eras) frames: `lt` and `era` are unchanged. -/
theorem install_mono (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (_hstar : ∀ a c, ¬ P.accepted istar a c)
    (_hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).EraMono := by
  exact hI.mono
/-- EraLe: an underlying proposal keeps its bound; the own-log proposal's
bound is exactly `hble`, the crossing ballot's era against the crossing
instance's era. -/
theorem install_eraLe (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (hble : P.era target ≤ P.eInst istar)
    (hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).EraLe := by
  intro i b hprop
  rcases hprop with (hpropP | ⟨hi, hb⟩)
  · have := hI.eraLe i b hpropP
    simpa [install] using this
  · subst hi
    subst hb
    simpa [install] using hble
/-- P23: a fresh promise at the crossing slot forbids nothing, because that
slot is virgin — `hstar` — so only underlying promises reach the rule. -/
theorem install_p23 (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).P23 := by
  intro i a b b' hprom hlt
  unfold install at hprom
  rcases hprom with (hpromP | ⟨hi, hb, ha⟩ | ⟨hi, hb, ha⟩)
  · have h := hI.p23 i a b b' hpromP hlt
    simpa [install] using h
  · subst hi
    have h := hstar a b'
    simpa [install] using h
  · subst hi
    have h := hstar a b'
    simpa [install] using h
/-- P4 frames: it mentions only `promisedV`, `lt` and `accepted`, none of
which the install changes. -/
theorem install_p4 (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (_hstar : ∀ a c, ¬ P.accepted istar a c)
    (_hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).P4 := by
  intro i a b b' hpromV
  have h := hI.p4 i a b b' hpromV
  simpa [install] using h
/-- P5 at a proposal of the underlying history: the same quorum and promises
carry over, and the value rule is untouched away from the crossing instance.
At the crossing instance itself the maximal-promise clause is vacuous for the
same virginity reason. -/
theorem install_p5_other (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (_hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete)
    (i : Nat) (b : UVR.Ballot) (hpropP : P.proposed i b) :
    ∃ q, (install P m istar target own).QI
        ((install P m istar target own).era b) q ∧
      (∀ a, q a → (install P m istar target own).promised i a b ∨
        ∃ b', (install P m istar target own).promisedV i a b b') ∧
      ((∃ a b', q a ∧ (install P m istar target own).promisedV i a b b') →
        ∃ bm, (∃ a, q a ∧ (install P m istar target own).promisedV i a b bm) ∧
          (∀ a b', q a → (install P m istar target own).promisedV i a b b' →
            ¬ (install P m istar target own).lt bm b') ∧
            (install P m istar target own).v i b =
              (install P m istar target own).v i bm) := by
  obtain ⟨q, hQI, hprom, hmin⟩ := hI.p5 i b hpropP
  refine ⟨q, hQI, ?_, ?_⟩
  · intro a ha
    obtain h | ⟨b', h⟩ := hprom a ha
    · exact Or.inl ((install_promised P m istar target own i a b).mpr (Or.inl h))
    · exact Or.inr ⟨b', h⟩
  · intro hex
    obtain ⟨a, b', ha, hpV⟩ := hex
    obtain ⟨bm, ⟨a', ha', hpVm⟩, hmax, hval⟩ := hmin ⟨a, b', ha, hpV⟩
    refine ⟨bm, ⟨a', ha', hpVm⟩, ?_, ?_⟩
    · intro a2 b2 ha2 hpV2
      exact hmax a2 b2 ha2 hpV2
    · by_cases hi : i = istar
      · subst i
        exact absurd (hI.p4 istar a b b' hpV).2.1 (hstar a b')
      · rw [install_v_other P m istar target own i b (Or.inl hi),
            install_v_other P m istar target own i bm (Or.inl hi)]
        exact hval
/-- P5 for the installed record: the proposal space splits into the two cases
proved above, the own-log proposal and the underlying proposals. -/
theorem install_p5 (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (heraP : EraLe' P)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (hble : P.era target ≤ P.eInst istar)
    (hfam : P.QI (P.era target) q') (hcomp : m.Complete) :
    (install P m istar target own).P5 := by
  intro i b hprop
  rcases (install_proposed P m istar target own i b).mp hprop with h | h
  · exact install_p5_other P m istar target own hI heraP hstar hble hfam hcomp i b h
  · obtain ⟨hi, hb⟩ := h
    subst i
    subst b
    exact install_p5_self P m istar target own hI hstar hfam hcomp
/-- P6 (accepted implies proposed) frames: the acceptances are the underlying
history's, and every underlying proposal survives the cast. -/
theorem install_p6 (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (_hstar : ∀ a c, ¬ P.accepted istar a c)
    (_hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).P6 := by
  intro i a b hacc
  have hpropP : P.proposed i b := hI.p6 i a b hacc
  have hproposed : (install P m istar target own).proposed i b := by
    rw [install_proposed]
    left
    exact hpropP
  exact hproposed
/-- P7 frames: it mentions only `chosen`, `eInst`, `era`, `QII` and
`accepted`, none of which the install changes. -/
theorem install_p7 (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (_heraP : EraLe' P)
    (_hstar : ∀ a c, ¬ P.accepted istar a c)
    (_hble : P.era target ≤ P.eInst istar)
    (_hfam : P.QI (P.era target) q') (_hcomp : m.Complete) :
    (install P m istar target own).P7 := by
  exact hI.p7

/-- The era-indexed invariant of the composed record. Premises: the
underlying invariant and promised-ballot era bound; the crossing slot's
virginity (the bridgehead's arm discipline); the crossing ballot's era
bound; P5's own family clause `P.QI (P.era target) q'` — the pivot-selection
duty the negative control below proves load-bearing; and the machine's
completeness. No selection statement is weakened. -/
theorem install_inv (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hI : P.Inv) (heraP : EraLe' P)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (hble : P.era target ≤ P.eInst istar)
    (hfam : P.QI (P.era target) q') (hcomp : m.Complete) :
    (install P m istar target own).Inv := by
  refine ⟨install_p1 P m istar target own hI heraP hstar hble hfam hcomp,
    install_mono P m istar target own hI heraP hstar hble hfam hcomp,
    install_eraLe P m istar target own hI heraP hstar hble hfam hcomp,
    install_p23 P m istar target own hI heraP hstar hble hfam hcomp,
    install_p4 P m istar target own hI heraP hstar hble hfam hcomp,
    install_p5 P m istar target own hI heraP hstar hble hfam hcomp,
    install_p6 P m istar target own hI heraP hstar hble hfam hcomp,
    install_p7 P m istar target own hI heraP hstar hble hfam hcomp⟩
/-- The promised-ballot era bound for the composed record: the fresh
promises sit at the crossing ballot, whose era is at most the crossing
instance's era; everywhere else the underlying bound frames. -/
theorem install_eraLe' (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (heraP : EraLe' P) (hble : P.era target ≤ P.eInst istar) :
    EraLe' (install P m istar target own) := by
  intro i a b hp
  rcases hp with h | ⟨c, hc⟩
  · rcases (install_promised P m istar target own i a b).mp h with h | h | h
    · exact heraP i a b (Or.inl h)
    · obtain ⟨hi, hb, _⟩ := h
      rw [hi, hb]
      exact hble
    · obtain ⟨hi, hb, _⟩ := h
      rw [hi, hb]
      exact hble
  · exact heraP i a b (Or.inr ⟨c, hc⟩)

/-! ### The certification: agreement at the crossing slot -/

/-- Agreement among chosen values under the installed record: the composed
record carries the invariant, so the Core agreement bridge applies verbatim
and any two choices at one instance carry equal values. The premises are the
bridge's own: the underlying invariant set, the two quorum nonemptinesses, the
promised-ballot era bound, plus the cast's premises.

What this does NOT say: nothing here specialises the instance to `istar` or a
ballot to `target`, and nothing concludes equality with `own`. Under `hstar`
no choice at `istar` exists at all, since a choice there would need an
acceptance there. The certification claim of the durability model — that the
pivot's own log contains every committed entry of the era — is a different
statement about histories, proved in `UVR/OwnLogContainment.lean` rather than
here. -/
theorem install_agreement (P : Paxos A UVR.Ballot V) (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (horder : WellFounded P.lt ∧ (∀ a b c, P.lt a b → P.lt b c → P.lt a c) ∧
      (∀ a, ¬ P.lt a a) ∧ (∀ a b, P.lt a b ∨ a = b ∨ P.lt b a))
    (hI : P.Inv) (hneI : ∀ e q, P.QI e q → ∃ a, q a) (hneII : ∀ e q, P.QII e q → ∃ a, q a)
    (heraP : EraLe' P) (hble : P.era target ≤ P.eInst istar)
    (hfam : P.QI (P.era target) q') (hcomp : m.Complete)
    {i : Nat} {b1 b2 : UVR.Ballot}
    (h1 : (install P m istar target own).chosen i b1)
    (h2 : (install P m istar target own).chosen i b2) :
    (install P m istar target own).v i b1 = (install P m istar target own).v i b2 :=
  theorem10_bridge (install_inv P m istar target own hI heraP hstar hble hfam hcomp) horder
    hneI hneII (install_eraLe' P m istar target own heraP hble) h1 h2

/-! ### The concrete three-node cast -/

/-- The concrete three-node record over the bridgehead's shape: era 3 at the
crossing instance 9, era 2 at the live instances, empty promise, bound, and
acceptance spaces. The quorum families are the concrete `{0, 2}`-rooted
pair, so the frown laws and the nonemptiness premises hold and the family
clause is witnessed. -/
def base3 : Paxos Nat UVR.Ballot Unit where
  lt := UVR.ballotLt
  era := UVR.era
  QI := fun _ q => q 0 ∧ q 2
  QII := fun _ q => q 0 ∧ q 2
  eInst := fun i => if i = 9 then 3 else 2
  promised := fun _ _ _ => False
  promisedV := fun _ _ _ _ => False
  proposed := fun _ _ => False
  accepted := fun _ _ _ => False
  chosen := fun _ _ => False
  v := fun _ _ => ()

theorem base3_inv : base3.Inv := by
  refine ⟨?_, Paxos.eraMono_lex base3 rfl rfl, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · intro e
    exact ⟨fun q r hq hr => ⟨0, hq.1, hr.1⟩, fun q r hq hr => ⟨0, hq.1, hr.1⟩⟩
  · intro i b hp
    simp [base3] at hp
  · intro i a b b' hp hlt hacc
    simp [base3] at hp
  · intro i a b b' hp
    simp [base3] at hp
  · intro i b hp
    simp [base3] at hp
  · intro i a b hp
    simp [base3] at hp
  · intro i b hp
    simp [base3] at hp

theorem base3_virgin : ∀ a c, ¬ base3.accepted 9 a c := fun _ _ hp => hp

/-- The concrete completeness: node 2 has answered; the pivot's own answer
is its casting vote, never a counted answer. -/
theorem base3_complete : PlannedEvidence.three.Complete := by
  intro a ha hne
  rcases ha with rfl | rfl
  · exact absurd rfl hne
  · rfl

/-- The concrete family clause: the concrete era-3 phase-one family admits
the bridgehead's vote set. -/
theorem base3_family : base3.QI (UVR.era (3, 5)) (fun a => a = 0 ∨ a = 2) := by
  rw [show UVR.era (3, 5) = 3 from rfl]
  exact ⟨Or.inl rfl, Or.inr rfl⟩

/-- The concrete era bound: the crossing ballot's era equals the crossing
instance's era. -/
theorem base3_era_bound : UVR.era (3, 5) ≤ base3.eInst 9 := by
  rw [show UVR.era (3, 5) = 3 from rfl]
  simp [base3]

theorem base3_eraLe : EraLe' base3 := by
  intro i a b hp
  simp [base3] at hp

/-- The kernel-checked end-to-end cast invariant at the concrete record. -/
theorem base3_install_inv (own : Unit) :
    (install base3 PlannedEvidence.three 9 (3, 5) own).Inv :=
  install_inv base3 PlannedEvidence.three 9 (3, 5) own base3_inv base3_eraLe
    base3_virgin base3_era_bound base3_family base3_complete

/-- The pivot's cast entry is in the composed promise space. -/
theorem base3_install_promises_self (own : Unit) :
    (install base3 PlannedEvidence.three 9 (3, 5) own).promised 9 0 (3, 5) := by
  simp [install, base3]

/-- The collected answer is in the composed promise space. -/
theorem base3_install_promises_answer (own : Unit) :
    (install base3 PlannedEvidence.three 9 (3, 5) own).promised 9 2 (3, 5) := by
  simp [install, base3, PlannedEvidence.three]

/-- The served quorum's outer member — promised by neither the exchange nor
the cast — stays out: the era-e pipeline's routing restriction carries
across the cast (`PlannedEvidence.three_refuses_outer` at the cast stage). -/
theorem base3_install_excludes_outer (own : Unit) :
    ¬ (install base3 PlannedEvidence.three 9 (3, 5) own).promised 9 1 (3, 5) := by
  simp [install, base3, PlannedEvidence.three]

/-- The live era-2 slots frame across the cast. -/
theorem base3_install_frames_live (own : Unit) (i : Nat) (hne : i ≠ 9) (a : Nat)
    (b : UVR.Ballot) :
    (install base3 PlannedEvidence.three 9 (3, 5) own).promised i a b =
      base3.promised i a b :=
  install_frames_live base3 PlannedEvidence.three 9 (3, 5) own i hne a b

/-! ### The family clause is load bearing: the exposing model check -/

/-- A concrete two-era phase-one family pair: the era-e vote set is legal in
the era the vote set was fixed in, and the crossing ballot's own era-3
family refuses it. -/
def gapQI : Nat → UVR.QSys Nat :=
  fun e q => if e = 2 then q 0 ∧ (q 1 ∨ q 2) else q 1 ∧ q 2

/-- The gap record: the same shape as `base3`, with the gap families. -/
def gap : Paxos Nat UVR.Ballot Unit where
  lt := UVR.ballotLt
  era := UVR.era
  QI := gapQI
  QII := fun _ q => q 0 ∧ q 1
  eInst := fun i => if i = 9 then 3 else 2
  promised := fun _ _ _ => False
  promisedV := fun _ _ _ _ => False
  proposed := fun _ _ => False
  accepted := fun _ _ _ => False
  chosen := fun _ _ => False
  v := fun _ _ => ()

/-- The casting-vote premises hold: the pivot pair is era-legal under the
era the vote set was fixed in, the machine is complete, and the crossing
slot is virgin with the ballot's era bound met. -/
theorem gap_fixed_under_current_era : gap.QI 2 (fun a => a = 0 ∨ a = 2) := by
  simp [gap, gapQI]

theorem gap_complete : PlannedEvidence.three.Complete := base3_complete

theorem gap_virgin : ∀ a c, ¬ gap.accepted 9 a c := fun _ _ hp => hp

theorem gap_era_bound : UVR.era (3, 5) ≤ gap.eInst 9 := by
  rw [show UVR.era (3, 5) = 3 from rfl]
  simp [gap]

/-- The exposing model check: with every casting-vote premise met but the
crossing ballot's own phase-one family refusing the vote set, the composed
record violates P5 at the added proposal — no era-3 phase-one quorum is
covered by the cast's promise space, because every such quorum contains node
1, whom the exchange never collected and the cast never promised. The
own-log install has no phase-one backing without the family clause. -/
theorem install_demands_family :
    ¬ Paxos.P5 (install gap PlannedEvidence.three 9 (3, 5) ()) := by
  intro h
  obtain ⟨q, hq, cov, _⟩ := h 9 (3, 5) (Or.inr ⟨rfl, rfl⟩)
  have hq3 : gap.QI 3 q := hq
  simp [gap, gapQI] at hq3
  obtain ⟨h1, _⟩ := hq3
  specialize cov 1 h1
  rcases cov with hcov | hcov
  · simp [install, gap, PlannedEvidence.three] at hcov
  · simp [install, gap] at hcov

/-! ### The standing five-node instance meets exactly the crossing family -/

/-- At the standing five-node pivot the pivot's vote set is NOT a member of
the old era's phase-one family: the reconciliation cannot demand the old
era's family membership. -/
theorem five_pivot_not_old_family :
    ¬ WeightedGeneral.majority ReincarnationFive.nodes5 ReincarnationFive.c1
      ReincarnationFive.pivotNew := by
  intro h
  simp [WeightedGeneral.majority, WeightedGeneral.mass, WeightedGeneral.total,
    ReincarnationFive.nodes5, ReincarnationFive.c1, Reincarnation.crossEra,
    ReincarnationFive.unit5, ReincarnationFive.pivotNew] at h

/-- The standing five-node instance, assembled: the casting vote holds, the
vote set is a member of the crossing ballot's own phase-one family, and the
old era's family refuses it. The pivot-selection duty for the own-log
install is therefore the crossing ballot's own era — the family clause
`install_demands_family` names — exactly what the standing instance
supplies. -/
theorem five_install_family :
    CastingVote.HasCastingVote ReincarnationFive.forming ReincarnationFive.pivotNew 3 ∧
    WeightedGeneral.majority ReincarnationFive.nodes5 ReincarnationFive.c2
      ReincarnationFive.pivotNew ∧
    ¬ WeightedGeneral.majority ReincarnationFive.nodes5 ReincarnationFive.c1
      ReincarnationFive.pivotNew :=
  ⟨ReincarnationFive.e1_e2_pivot.2.2, ReincarnationFive.e1_e2_pivot.2.1,
    five_pivot_not_old_family⟩

/-- The fresh-slot premise is necessary, not incidental (ticket 1530): the
cast adds fresh promises at the crossing ballot for the pivot and every
collected node, and P23 turns such a promise into a ban on acceptances below
the crossing ballot. So if the crossing slot already holds an acceptance at a
lower ballot, at such a node, the installed record violates P23 outright. -/
theorem install_requires_fresh_slot (P : Paxos A UVR.Ballot V)
    (m : PlannedEvidence.Machine q q' ℓ)
    (istar : Nat) (target : UVR.Ballot) (own : V)
    {a : A} {b' : UVR.Ballot}
    (hacc : P.accepted istar a b') (hlt : P.lt b' target)
    (hcol : m.collected a ∨ a = ℓ) :
    ¬ (install P m istar target own).P23 := by
  intro h23
  have hp : (install P m istar target own).promised istar a target := by
    rcases hcol with hcol | rfl
    · exact Or.inr (Or.inr ⟨rfl, rfl, hcol⟩)
    · exact Or.inr (Or.inl ⟨rfl, rfl, rfl⟩)
  exact h23 istar a target b' hp hlt hacc

/-- On a fresh slot no ballot is chosen: P7 supplies a nonempty `QII` quorum
of acceptances, and the fresh-slot premise forbids every acceptance. -/
theorem no_choice_at_fresh_slot (P : Paxos A UVR.Ballot V) (hI : P.Inv)
    (hneII : ∀ e q, P.QII e q → ∃ a, q a)
    (istar : Nat) (hstar : ∀ a c, ¬ P.accepted istar a c) (b : UVR.Ballot) :
    ¬ P.chosen istar b := by
  intro hch
  obtain ⟨_, q, hq, hacc⟩ := hI.p7 istar b hch
  obtain ⟨a, ha⟩ := hneII _ q hq
  exact hstar a b (hacc a ha)

end OwnLogInstall
