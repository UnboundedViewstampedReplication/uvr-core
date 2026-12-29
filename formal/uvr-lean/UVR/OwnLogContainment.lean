import UVR.OwnLogInstall

/-!
# Own-log containment: the pivot's own log holds the era's committed entries

The certification claim of the durability model (§8.7.6's intersection
argument, §8.7.7 step 5), stated against an explicit history model rather
than against agreement among chosen values. `UVR/OwnLogInstall.lean` proves
the install's invariant backing; this module proves what the install is FOR.

The history model is deliberately small. A log is the value held at each
instance (`OwnLog`); retention (`Retains`) is step 5's own clause, that the
pivot keeps the value of every acceptance it made. A history the pivot
generated and sent during overlap is a set of instance/ballot/value triples,
each an acceptance of the pivot (`GeneratedBy`).

The argument is the pivot's OWN membership of the committing quorum, not the
collected answers:

* a committed entry at instance `i` and ballot `b` was accepted by every
  member of the phase-two quorum that committed it;
* the pivot condition `q ∩ q' = {ℓ}` with `ℓ ∈ q'` puts the pivot inside
  that quorum, so the pivot itself accepted the entry;
* retention moves that acceptance into the pivot's own log.

Hence the collected answers certify nothing here: the certification is the
pivot's casting-vote position, and the answers' role remains the phase-one
completeness proved in `UVR/PlannedEvidence.lean`. Containment does NOT
depend on the install's fresh-slot premise — it is a statement about the
underlying history, and it covers fresh and non-fresh instances equally.

Binder names carry a `_` prefix where a premise is not used by the proof
(`_hch`, `_hq'`, `_hI`, `_hq`): the choice itself and the quorum's family
membership are what make the entry COMMITTED rather than merely accepted, so
they belong to the statement even where the proof term does not mention
them. The propositions are exactly as drafted and proved.

Provenance: all three proofs are Leanstral's, each compiled on the first
attempt through the harness (run ids `9aae852e4b8e`, `650a1f682703`,
`3551c29e4eaf`), statement fidelity verified, no `sorry`, no added premise.
-/

namespace OwnLogContainment

variable {A V : Type}

/-- The pivot's own log: the value held at each instance, if any. -/
def OwnLog (V : Type) := Nat → Option V

/-- Retention (§8.7.7 step 5, first clause): the pivot's own log holds the
value of every acceptance the pivot itself made. -/
def Retains (P : Paxos A UVR.Ballot V) (ℓ : A) (log : OwnLog V) : Prop :=
  ∀ i b, P.accepted i ℓ b → log i = some (P.v i b)

/-- The certification claim, per committed entry: every entry chosen at an
instance of era `e`, committed through the pivot's own phase-two quorum `q`,
is present in the pivot's own log with the chosen value.

The pivot condition is the load-bearing premise: `q ∩ q' = {ℓ}` together with
the pivot's membership of its own vote set gives `ℓ ∈ q`. -/
theorem committed_entry_in_own_log (P : Paxos A UVR.Ballot V)
    (q q' : UVR.NSet A) (ℓ : A) (hpivot : CastingVote.HasCastingVote q q' ℓ)
    (_hq' : q' ℓ) (log : OwnLog V) (hret : Retains P ℓ log)
    (i : Nat) (b : UVR.Ballot) (_hch : P.chosen i b)
    (hcommit : ∀ a, q a → P.accepted i a b) :
    log i = some (P.v i b) := by
  have hpivot_at_ℓ : q ℓ ∧ q' ℓ := (hpivot ℓ).mpr rfl
  have hq_ℓ : q ℓ := hpivot_at_ℓ.1
  have hacc : P.accepted i ℓ b := hcommit ℓ hq_ℓ
  exact hret i b hacc

/-- The same claim with the committing quorum's family membership named: the
quorum is a `QII` quorum of the instance's own era, which is what P7 supplies
for any choice. The proof is the carried containment theorem; the invariant
premise is retained because it is what makes P7 available to a caller. -/
theorem chosen_entry_in_own_log (P : Paxos A UVR.Ballot V) (_hI : P.Inv)
    (q q' : UVR.NSet A) (ℓ : A) (hpivot : CastingVote.HasCastingVote q q' ℓ)
    (_hq' : q' ℓ) (log : OwnLog V) (hret : Retains P ℓ log)
    (i : Nat) (b : UVR.Ballot) (_hch : P.chosen i b)
    (_hq : P.QII (P.eInst i) q) (hcommit : ∀ a, q a → P.accepted i a b) :
    log i = some (P.v i b) := by
  exact committed_entry_in_own_log P q q' ℓ hpivot _hq' log hret i b _hch hcommit

/-- A history sent during overlap: instance/ballot/value triples. -/
def SentHistory (_A V : Type) := Nat → UVR.Ballot → V → Prop

/-- What it is for a sent history to be one the pivot generated: every entry
is an acceptance of the pivot carrying that value. -/
def GeneratedBy (P : Paxos A UVR.Ballot V) (ℓ : A) (sent : SentHistory A V) : Prop :=
  ∀ i b v, sent i b v → P.accepted i ℓ b ∧ P.v i b = v

/-- Step 5's second clause, "at least as complete as every history it
generated and sent during overlap mode": an entry the pivot generated and
sent is one the pivot accepted, so retention covers it. -/
theorem own_log_covers_sent (P : Paxos A UVR.Ballot V) (ℓ : A)
    (log : OwnLog V) (hret : Retains P ℓ log)
    (sent : SentHistory A V) (hgen : GeneratedBy P ℓ sent)
    (i : Nat) (b : UVR.Ballot) (v : V) (h : sent i b v) :
    log i = some v := by
  rcases hgen i b v h with ⟨hacc, hv⟩
  rw [hret i b hacc, hv]

end OwnLogContainment
