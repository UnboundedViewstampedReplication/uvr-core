import UVR.CastingVote
import UVR.Eras
import UVR.Adapter

/-!
# Planned evidence is not a promise (the G2 reconciliation)

The non-stop overlap transition solicits PLANNED evidence from the pivot's
vote set `q'`, the crossing ballot's prospective phase-one quorum (§8.7.7;
`paper.tex`'s governing equation `q ∈ QII_e`, `q' ∈ QI_{e+1}`, `q ∩ q' = {ℓ}`,
under the membership committed at the leader): a recipient retains its view, stays
`Normal`, keeps accepting valid era-e prepares, and its answer is a vote in
the planned quorum and nothing else — never counted toward a fence or an
ordinary view-change quorum. This module maps that mechanism onto the
era-indexed promise language of `UVR/Eras.lean` and rung 6
(`UVR/CastingVote.lean`) without relabelling an answer as a promise:

* the collection step is machine-local and enters NO promise space of any
  instance — the history's promise and bound-promise fields do not move, so
  the "not a fence, the recipient keeps accepting era-e prepares" ruling
  holds by the identity of the live acceptance discipline;
* the routing restriction is proved directly from the machine's admission
  discipline (the runtime's named `EvidenceNotCollected` drop), never from
  broadcast reachability, discharging rung 6's `noninterference` premise;
* the cast-time publication adds EXACTLY ONE promise to the history — the
  pivot's own casting-vote promise at the crossing instance, at the crossing
  ballot — and the collected answers, however many, are none of them
  promises: the correspondence `planned_promise_exactly_self` is the demanded
  mapping;
* the publication frames every other field, so the era-indexed premise set
  the agreement bridge needs (`Paxos.Inv`, `EraLe'`) is preserved and the
  bridge applies to the published history verbatim (`published_agreement`)
  — no axiom, no added assumption, no weakened statement.

What is deliberately NOT claimed here: the certification role of the
COLLECTED ANSWERS. The containment claim itself — that the pivot's own log
contains every committed entry of the era — is discharged in
`UVR/OwnLogContainment.lean`, and the argument is the pivot's own membership
of the committing quorum plus step 5's retention, not the answers. The
answers' role is the phase-one completeness proved here. The other own-log
composition obligation, the install's P4/P5 backing, is discharged in
`UVR/OwnLogInstall.lean` for a fresh crossing slot, with the era bound
and the crossing ballot's family membership as its premises. Both concern
the install, not the planned-evidence promise mapping.
-/

namespace PlannedEvidence

variable {A V : Type} {q q' : UVR.NSet A} {ℓ : A}

/-! ### The solicitation machine -/

/-- The §8.7.7 machine over a pivot's quorum pair: `q` the era-e phase-two
quorum the stream keeps serving, `q'` the prospective phase-one quorum of the
crossing ballot's own era that the pivot fixed, `ℓ` the pivot.

`collected a` says the pivot holds acceptor `a`'s PLANNED answer for the
target ballot. `admit` is the runtime's admission discipline: an answer
enters the record only from a member of `q'` that is not the leader — any
other sender, and the leader's own message, is dropped by name
(`EvidenceNotCollected`; the leader's own membership in `q'` is its casting
vote and is never counted twice). `pivot` is the pivot condition: the
quorum pair meets in the leader alone. -/
structure Machine (q q' : UVR.NSet A) (ℓ : A) where
  /-- The collected PLANNED answers. -/
  collected : A → Prop
  /-- Admission: membership in `q'`, never the leader itself. -/
  admit : ∀ a, collected a → q' a ∧ a ≠ ℓ
  /-- The pivot: `q ∩ q' = {ℓ}`. -/
  pivot : CastingVote.HasCastingVote q q' ℓ

/-- The machine's completeness record at the cast moment: the pivot's own
casting-vote promise joins the collected answers, and phase one of the
target ballot is complete without another network exchange for the pivot's
response. This predicate is the machine's own eligibility record; it is NOT
the era-indexed history's `promised` field (see
`planned_promise_exactly_self`). -/
def castEligible (m : Machine q q' ℓ) : A → Prop := fun a => m.collected a ∨ a = ℓ

/-- Step 5's precondition: every member of `q'` other than the pivot has
answered. -/
def Machine.Complete (m : Machine q q' ℓ) : Prop :=
  ∀ a, q' a → a ≠ ℓ → m.collected a

/-- The routing restriction, proved directly from the machine's admission
discipline: while the pivot withholds its own promise, no node of the
served phase-two quorum `q` other than the pivot has entered the record —
rung 6's `noninterference`, discharged by the named admission rule, never by
broadcast reachability. -/
theorem routing_direct (m : Machine q q' ℓ) :
    ∀ a, q a → a ≠ ℓ → ¬ m.collected a :=
  CastingVote.noninterference m.pivot m.collected m.admit

/-- Hence the era-e acceptance guard at every node of `q \ {ℓ}` is preserved
over the extended promise space `old promises, record entries at the target`:
the record adds no constraint on any node that keeps accepting era-e
prepares. This is rung 6's `guard_preserved` on the runtime's record. -/
theorem guard_preserved_by_record {B : Type} (lt : B → B → Prop) (m : Machine q q' ℓ)
    (promisedOld : A → B → Prop) (target : B) (b : B) (a : A) (hq : q a) (hne : a ≠ ℓ)
    (hold : CastingVote.Acceptable lt promisedOld a b) :
    CastingVote.Acceptable lt (fun x c => promisedOld x c ∨ (m.collected x ∧ c = target)) a b :=
  CastingVote.guard_preserved lt m.pivot promisedOld target m.collected m.admit b a hq hne hold

/-- The total and named admission refusal mirrored as a theorem: a sender
that is not a non-leader member of `q'` is never collected. -/
theorem evidence_not_collected (m : Machine q q' ℓ) {a : A} (h : ¬ (q' a ∧ a ≠ ℓ)) :
    ¬ m.collected a := fun hcol => h (m.admit a hcol)

/-- Completion: with every `q' \ {ℓ}` member answered and the pivot's own
promise in, the record's eligibility predicate covers all of `q'` — the
phase-one quorum obligation for the target ballot is met at the vote set the
pivot fixed. The vote set's membership of the target ballot's own phase-one
family is the install's premise (`UVR/OwnLogInstall.lean`'s `hfam`). -/
theorem completes_q' (m : Machine q q' ℓ) (hcomp : m.Complete) :
    ∀ a, q' a → castEligible m a :=
  CastingVote.completes_phase1 (castEligible m)
    (fun a ha hne => Or.inl (hcomp a ha hne)) (Or.inr rfl)

/-! ### The cast-time publication -/

/-- The publication of the completed planned exchange as ONE transition
(§8.7.7 step 5). The promise space gains, at the crossing instance `istar`
alone, the pivot's own casting-vote promise at the crossing ballot `target`;
the bound-promise field, the proposals, the acceptances, the choices, the
values, both quorum families and both era functions frame.

The collected planned answers stay OUT of the promise space: they are the
machine's completeness record, never a promise, and the answers never fence
their senders. -/
def publish (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat) (target : UVR.Ballot) :
    Paxos A UVR.Ballot V where
  lt := P.lt
  era := P.era
  QI := P.QI
  QII := P.QII
  eInst := P.eInst
  promised := fun i a b => P.promised i a b ∨ (i = istar ∧ b = target ∧ a = self)
  promisedV := P.promisedV
  proposed := P.proposed
  accepted := P.accepted
  chosen := P.chosen
  v := P.v

theorem publish_promised (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat)
    (target b : UVR.Ballot) (i : Nat) (a : A) :
    (publish P self istar target).promised i a b ↔
      P.promised i a b ∨ (i = istar ∧ b = target ∧ a = self) := Iff.rfl

/-- The bound-promise space frames: the planned exchange adds no `promisedV`
entry. -/
theorem publish_promisedV (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat)
    (target : UVR.Ballot) :
    (publish P self istar target).promisedV = P.promisedV := rfl

/-- The acceptances frame: the recipients keep accepting era-e prepares. -/
theorem publish_accepted (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat)
    (target : UVR.Ballot) :
    (publish P self istar target).accepted = P.accepted := rfl

/-- The correspondence theorem the mapping asks for: the planned exchange
generates EXACTLY ONE promise in the era-indexed history — the pivot's own
casting vote at the crossing instance — and no collected answer, however
many, is a promise. The record of a `q'` member is never an entry of the
history's promise space; only the pivot's own cast entry is. -/
theorem planned_promise_exactly_self (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat)
    (target : UVR.Ballot) (i : Nat) (a : A)
    (hne : i ≠ istar ∨ a ≠ self)
    (h : (publish P self istar target).promised i a target) :
    P.promised i a target := by
  rcases hne with hne | hne
  · rcases (publish_promised P self istar target target i a).mp h with h | ⟨⟨hi, _, _⟩⟩
    · exact h
    · exact absurd hi hne
  · rcases (publish_promised P self istar target target i a).mp h with h | ⟨⟨_, _, ha⟩⟩
    · exact h
    · exact absurd ha hne

/-! ### The published history satisfies the era-indexed premise set -/

/-- The era-indexed invariants are preserved by the publication: every
clause is framed, except P23 at the crossing instance, where the fresh
target's fence is supplied by the fresh-slot premise (the machine arms on a
fresh target: the establishing commit of the era used the old-era ballot, so
no acceptance lies at the crossing slot). -/
theorem publish_inv (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat) (target : UVR.Ballot)
    (hstar : ∀ a c, ¬ P.accepted istar a c) (hI : P.Inv) :
    (publish P self istar target).Inv := by
  refine ⟨fun e => hI.p1 e, hI.mono, hI.eraLe, ?_, hI.p4, ?_, hI.p6, hI.p7⟩
  · intro i a b c hp hlt hacc
    rcases (publish_promised P self istar target b i a).mp hp with h | ⟨⟨hi, _, _⟩⟩
    · exact hI.p23 i a b c h hlt hacc
    · rw [hi] at hacc
      exact absurd hacc (hstar a c)
  · -- P5: the proposals frame; the promiser clause strengthens by the cast
    -- entry's disjunct, everything else is the framed field.
    intro i b hb
    obtain ⟨qB, hqB, promis, great⟩ := hI.p5 i b hb
    refine ⟨qB, hqB, ?_, fun hex => great hex⟩
    intro a hqa
    rcases promis a hqa with h | ⟨c, hc⟩
    · exact Or.inl (Or.inl h)
    · exact Or.inr ⟨c, hc⟩

/-- The promised-ballot era bound for the published history: at the crossing
instance the new promises sit at the crossing ballot, whose era is the
crossing instance's era; everywhere else the space frames over `EraLe' P`. -/
theorem publish_eraLe' (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat) (target : UVR.Ballot)
    (hb'era : P.era target = P.eInst istar) (heraP : EraLe' P) :
    EraLe' (publish P self istar target) := by
  intro i a b hp
  rcases hp with h | ⟨c, hc⟩
  · rcases h with h | ⟨⟨hi, hbT, _⟩⟩
    · exact heraP i a b (Or.inl h)
    · rw [hi, hbT]
      exact Nat.le_of_eq hb'era
  · exact heraP i a b (Or.inr ⟨c, hc⟩)

/-- The publication adds no proposal, no choice and no value: the client
stream's decisions are the history's own, so the era advances exactly where
the underlying history's fold put it and nowhere else. -/
theorem publish_frames_outcome (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat)
    (target : UVR.Ballot) :
    (publish P self istar target).proposed = P.proposed ∧
      (publish P self istar target).chosen = P.chosen ∧
        (publish P self istar target).v = P.v :=
  ⟨rfl, rfl, rfl⟩

/-- Agreement for the published history through the Core bridge: the planned
exchange composes with the era-indexed agreement theorem verbatim — the
bridge's premise bundle is discharged from the underlying history's, and no
clause was weakened. -/
theorem published_agreement (P : Paxos A UVR.Ballot V) (self : A) (istar : Nat)
    (target : UVR.Ballot) (hb'era : P.era target = P.eInst istar)
    (hstar : ∀ a c, ¬ P.accepted istar a c)
    (horder : WellFounded P.lt ∧ (∀ a b c, P.lt a b → P.lt b c → P.lt a c) ∧
      (∀ a, ¬ P.lt a a) ∧ (∀ a b, P.lt a b ∨ a = b ∨ P.lt b a))
    (hI : P.Inv) (hneI : ∀ e q, P.QI e q → ∃ a, q a) (hneII : ∀ e q, P.QII e q → ∃ a, q a)
    (heraP : EraLe' P) {i : Nat} {b1 b2 : UVR.Ballot}
    (h1 : (publish P self istar target).chosen i b1)
    (h2 : (publish P self istar target).chosen i b2) :
    (publish P self istar target).v i b1 = (publish P self istar target).v i b2 :=
  theorem10_bridge (publish_inv P self istar target hstar hI) horder hneI hneII
    (publish_eraLe' P self istar target hb'era heraP) h1 h2

/-! ### The concrete three-node machine -/

/-- The kernel-checked three-node machine on rung 6's `example3` pair: era-e
phase-two quorum `{0, 1}`, crossing-era vote set `{0, 2}`, pivot `0`. Node `2` has
answered; node `0`'s own answer is its casting vote and is not collected
(the leader is never counted twice). -/
def three : Machine (fun a : Nat => a = 0 ∨ a = 1) (fun a => a = 0 ∨ a = 2) 0 where
  collected := fun a => a = 2
  admit := by
    intro a ha
    rw [ha]
    exact ⟨Or.inr rfl, by decide⟩
  pivot := CastingVote.example3

/-- The named refusal, kernel-checked: an answer from node `1` — the served
member of `q` outside `q'` — is never collected. -/
theorem three_refuses_outer (m : Machine (fun a : Nat => a = 0 ∨ a = 1)
    (fun a => a = 0 ∨ a = 2) 0) : ¬ m.collected 1 := by
  intro h
  obtain ⟨hq', hne⟩ := m.admit 1 h
  omega

/-- The leader's own message is never collected (`from == self.own`): the
pivot's casting vote is its own promise, added at the cast, never a second
counted answer. -/
theorem three_refuses_self (m : Machine (fun a : Nat => a = 0 ∨ a = 1)
    (fun a => a = 0 ∨ a = 2) 0) : ¬ m.collected 0 := by
  intro h
  obtain ⟨_, hne⟩ := m.admit 0 h
  exact hne rfl

/-- The concrete completion: with node `2`'s answer collected, the record's
eligibility predicate covers the whole vote set `{0, 2}` at the cast
moment, and node `1` — the served era-e member outside the vote set — is
eluded: the era-e stream's guards are untouched. -/
theorem three_completes (m : Machine (fun a : Nat => a = 0 ∨ a = 1)
    (fun a => a = 0 ∨ a = 2) 0) (h2 : m.collected 2) :
    ∀ a, (fun a => a = 0 ∨ a = 2) a → m.collected a ∨ a = 0 := by
  intro a ha
  rcases ha with rfl | rfl
  · exact Or.inr rfl
  · exact Or.inl h2

/-- The concrete underlying record: `eInst` puts era 3 at the crossing
instance `9` and era 2 at the live instances; the history starts with an
empty promise space. -/
def base3 : Paxos Nat UVR.Ballot Unit where
  lt := UVR.ballotLt
  era := UVR.era
  QI := fun _ _ => True
  QII := fun _ _ => True
  eInst := fun i => if i = 9 then 3 else 2
  promised := fun _ _ _ => False
  promisedV := fun _ _ _ _ => False
  proposed := fun _ _ => False
  accepted := fun _ _ _ => False
  chosen := fun _ _ => False
  v := fun _ _ => ()

/-- The published record's only added promise is the pivot's own: node `2`'s
collected answer at the crossing instance is NOT a promise — the
distinguishing fact the mapping must show. -/
theorem three_publish_excludes_answer :
    ¬ (publish base3 0 9 (3, 5)).promised 9 2 (3, 5) := by
  intro h
  rcases (publish_promised base3 0 9 (3, 5) (3, 5) 9 2).mp h with h | ⟨⟨_, _, ha⟩⟩
  · exact h
  · omega

/-- ... and the pivot's own cast entry IS the one promise the exchange
generates. -/
theorem three_publish_self_promise :
    (publish base3 0 9 (3, 5)).promised 9 0 (3, 5) :=
  (publish_promised base3 0 9 (3, 5) (3, 5) 9 0).mpr (Or.inr ⟨rfl, rfl, rfl⟩)

/-- The concrete era discipline: the crossing ballot `(3, 5)` carries era 3,
the crossing instance's own, so the cast entry meets the promised-ballot era
bound. -/
theorem three_cast_era_bound :
    UVR.era (3, 5) = base3.eInst 9 ∧ UVR.era (3, 5) ≤ base3.eInst 9 := by
  decide

/-! ### The forbidden relabelling, exhibited and refused -/

/-- The mis-mapping the build must not discharge with: recording the
collected answers as promises at a live instance. This is NOT the published
record — its promise space differs from both the underlying history and
`publish`'s, and the difference is precisely the fence the mis-mapping would
impose on the live instance. -/
def relabelled (P : Paxos A UVR.Ballot V) (m : Machine q q' ℓ) (ilive : Nat)
    (target : UVR.Ballot) : Paxos A UVR.Ballot V :=
  { P with
    promised := fun i a b => P.promised i a b ∨ (i = ilive ∧ b = target ∧ m.collected a) }

/-- The kernel-checked refusal of the mis-mapping: at the concrete
underlying record, whose promise space is empty at the live instance, the
mis-mapping's entry for node `2` distinguishes it from the history — the
fence it would impose is real, which is why the published record keeps the
answers out of the promise space. -/
theorem relabelled_fences :
    ¬ ∀ i a b, (relabelled base3 three 3 (3, 5)).promised i a b = base3.promised i a b := by
  intro h
  have h1 : (relabelled base3 three 3 (3, 5)).promised 3 2 (3, 5) :=
    Or.inr ⟨rfl, rfl, rfl⟩
  have h2 : ¬ base3.promised 3 2 (3, 5) := fun hbase => hbase
  rw [h 3 2 (3, 5)] at h1
  exact h2 h1

end PlannedEvidence
