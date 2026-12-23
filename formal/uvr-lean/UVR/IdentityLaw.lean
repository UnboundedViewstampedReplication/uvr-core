import UVR.Reincarnation

/-! The identity law (`docs/uvr-io-obligations.md`, boot-gate chapter §5): an
incarnation identity is unique and never recycled — the nonreuse obligation
of Paxos Made Simple applied to node identity. An identity is an opaque
128-bit random value. The host identifier is separate metadata, not a
component of identity, and no identity component is a counter. Nonreuse is a
premise about the generator, not a consequence of UUIDv7 ordering. The boot
gate alone uses ordering: its resilient read selects the highest-identity
working cohort. Startup owes a mandatory `Resuming` or `Joining` write, and
clean shutdown owes a mandatory post-flush `Stopped` write; `Stopping` is
advisory.

This module states nonreuse as injectivity of identity assignments over
lives. It makes the injectivity of distinct random draws an explicit premise;
Lean proves the conditional law, not the randomness or collision resistance of
a random generator. Independence is stated separately within and across
origins, with negative controls showing why neither clause subsumes the other.
The boot-read model is parameterised by an ordered identity representation;
its UUIDv7 instance compares the 128-bit numeric image. The weight-0
observation ruling is independent of identity generation: a weight-0 member
is invisible to every majority, so a seated observation at weight 0 cannot be
mistaken for a voter.
-/

namespace IdentityLaw

/-- An opaque 128-bit identity. Its value is a pair of machine words; no
field is a host identifier or counter. Protocol equality is defined here;
the boot gate supplies ordering separately. -/
structure Identity where
  high : UInt64
  low : UInt64

/-- A separate stable host identifier, which is not part of identity. -/
abbrev HostId := Nat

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

/-! ### UUIDv7 ordering is separate from generator nonreuse

The UUIDv7 representation is its big-endian 128-bit image. The boot gate
compares that image; the random-draw law above still requires injectivity as
an explicit premise. A timestamp prefix determines order only when the
prefixes differ, and equal prefixes do not imply equal identities. -/

/-- The UUIDv7 representation used at the boot gate. -/
abbrev UuidV7 := BitVec 128

/-- UUIDv7's 48-bit millisecond prefix in the numeric boot-gate image. -/
def timestampMs (id : UuidV7) : Nat := id.toNat >>> 80

/-- A later UUIDv7 timestamp gives a strictly larger numeric identity. -/
theorem uuidv7_timestamp_order {a b : UuidV7}
    (h : timestampMs a < timestampMs b) : a.toNat < b.toNat := by
  unfold timestampMs at h
  omega

/-- Equal timestamps do not imply equal identities: the random tail differs. -/
theorem uuidv7_timestamp_not_unique :
    timestampMs 0x0123_4567_89ab_0000_0000_0000_0000_0001 =
      timestampMs 0x0123_4567_89ab_0000_0000_0000_0000_0002 ∧
    0x0123_4567_89ab_0000_0000_0000_0000_0001 ≠
      0x0123_4567_89ab_0000_0000_0000_0000_0002 := by
  decide

/-! ### The resilient boot read

A failed or stale copy is absent from the working copyset. Among the copies
that remain, each identity forms a cohort. A cohort reaching two copies is a
working cohort, and the highest-identity working cohort wins. Only the
winner's own `Stopped` count decides cleanliness. -/

/-- A marker value in the boot-gate model. -/
inductive BootMarker where
  /-- Advisory halt observability; vouches for no flush. -/
  | stopping
  /-- Post-flush clean-stop marker. -/
  | stopped
  /-- Mandatory clean-start marker. -/
  | resuming
  /-- Mandatory dirty-start marker. -/
  | joining
  deriving DecidableEq

/-- One working superblock copy. -/
structure BootCopy (A : Type) where
  identity : A
  marker : BootMarker
  deriving DecidableEq

/-- The resilient read's working copyset: `none` is a failed or stale copy. -/
abbrev ResilientCopies (A : Type) := Fin 4 → Option (BootCopy A)

/-- The clean-stop verdict for the winning cohort. -/
inductive BootClass where
  | stopped
  | notStopped
  deriving DecidableEq

/-- Copies observed by the resilient read, in slot order. -/
def observedCopies {A : Type} (copies : ResilientCopies A) : List (BootCopy A) :=
  (List.ofFn copies).filterMap id

/-- Number of working copies carrying one identity. -/
def cohortSize {A : Type} [DecidableEq A] (copies : ResilientCopies A) (id : A) : Nat :=
  (observedCopies copies).countP (fun copy => copy.identity = id)

/-- Number of `Stopped` copies carrying one identity. -/
def stoppedSize {A : Type} [DecidableEq A] (copies : ResilientCopies A) (id : A) : Nat :=
  (observedCopies copies).countP
    (fun copy => copy.identity = id ∧ copy.marker = .stopped)

/-- The open threshold: two working copies of one identity. -/
def workingCohort {A : Type} [DecidableEq A] (copies : ResilientCopies A) (id : A) : Prop :=
  2 ≤ cohortSize copies id

instance {A : Type} [DecidableEq A] (copies : ResilientCopies A) (id : A) :
    Decidable (workingCohort copies id) := by
  unfold workingCohort
  infer_instance

/-- The working identities reaching the open threshold. -/
def workingIdentities {A : Type} [DecidableEq A] (copies : ResilientCopies A) : List A :=
  ((observedCopies copies).map BootCopy.identity).filter
    (fun id => decide (workingCohort copies id))

/-- The highest-identity working cohort, or no cohort reaching the threshold. -/
def winner {A : Type} [DecidableEq A] [LE A] [Max A]
    [Std.IsLinearOrder A] [Std.LawfulOrderMax A]
    (copies : ResilientCopies A) : Option A :=
  (workingIdentities copies).max?

/-- The resilient read: select the winning cohort, then read its marker count. -/
def classifyResilient {A : Type} [DecidableEq A] [LE A] [Max A]
    [Std.IsLinearOrder A] [Std.LawfulOrderMax A]
    (copies : ResilientCopies A) : Option (BootClass × A) :=
  (winner copies).map fun id =>
    (if 2 ≤ stoppedSize copies id then .stopped else .notStopped, id)

/-- The selected identity is working, and no working identity is higher. -/
theorem winner_spec {A : Type} [DecidableEq A] [LE A] [Max A]
    [Std.IsLinearOrder A] [Std.LawfulOrderMax A]
    {copies : ResilientCopies A} {id : A} (h : winner copies = some id) :
    workingCohort copies id ∧ ∀ other, workingCohort copies other → other ≤ id := by
  rw [winner, workingIdentities, List.max?_eq_some_iff] at h
  have hidmem := List.mem_filter.mp h.1
  refine ⟨of_decide_eq_true hidmem.2, ?_⟩
  intro other hother
  have hpos : 0 < cohortSize copies other := Nat.lt_of_lt_of_le Nat.zero_lt_two hother
  obtain ⟨copy, hcopy, hid⟩ := List.countP_pos_iff.mp hpos
  exact h.2 other (List.mem_filter.mpr ⟨List.mem_map.mpr
    ⟨copy, hcopy, of_decide_eq_true hid⟩, decide_eq_true hother⟩)

/-! ### The mandatory lifecycle writes

The write schedule separates mandatory markers from advisory observability.
Startup invalidates stale clean-stop state with `Resuming` or `Joining`.
Clean shutdown writes `Stopped` only after the drain. `Stopping` never
occupies either mandatory position. -/

/-- A lifecycle marker write. -/
inductive LifecycleWrite where
  | stopping
  | stopped
  | resuming
  | joining
  deriving DecidableEq

/-- Mandatory and advisory writes are distinct channels. -/
structure LifecycleWrites where
  mandatory : List LifecycleWrite
  advisory : List LifecycleWrite
  drained : Bool

/-- The mandatory startup write selected by the resilient read. -/
def startupWrite (verdict : BootClass) : LifecycleWrites :=
  match verdict with
  | .stopped => { mandatory := [.resuming], advisory := [], drained := false }
  | .notStopped => { mandatory := [.joining], advisory := [], drained := false }

/-- Clean shutdown owes a post-flush `Stopped`; `Stopping` remains optional. -/
def stopWrite (writeAdvisoryStopping : Bool) : LifecycleWrites :=
  { mandatory := [.stopped]
    advisory := if writeAdvisoryStopping then [.stopping] else []
    drained := true }

/-- Clean startup must not omit its stale-clean-state invalidation. -/
theorem clean_startup_write_required :
    (startupWrite .stopped).mandatory = [.resuming] := rfl

/-- Dirty startup must not omit its dirty-marker write. -/
theorem dirty_startup_write_required :
    (startupWrite .notStopped).mandatory = [.joining] := rfl

/-- The mandatory shutdown write follows the drain. -/
theorem clean_stop_write_required :
    (stopWrite true).drained ∧ (stopWrite true).mandatory = [.stopped] := ⟨rfl, rfl⟩

/-- Negative control: advisory `Stopping` cannot replace post-flush `Stopped`. -/
theorem stopping_cannot_replace_stopped :
    (stopWrite true).mandatory ≠ [.stopping] := by decide

/-- Four-copy constructor used by the closed-domain controls. -/
def fourCopies {A : Type} (a b c d : Option (BootCopy A)) : ResilientCopies A :=
  fun i => [a, b, c, d][i]

/-- Two stopped copies are sufficient for a clean read. -/
example : classifyResilient
    (fourCopies (some ⟨1, .stopped⟩) (some ⟨1, .stopped⟩) none none) =
      some (.stopped, 1) := by decide

/-- One stopped copy is below the resilient threshold. -/
example : classifyResilient
    (fourCopies (some ⟨1, .stopped⟩) none none none) = none := by decide

/-- A lone higher identity cannot impose its cohort. -/
example : classifyResilient
    (fourCopies (some ⟨1, .stopped⟩) (some ⟨1, .stopped⟩) (some ⟨2, .joining⟩) none) =
      some (.stopped, 1) := by decide

/-- A higher dirty cohort wins over a lower clean cohort and reads dirty. -/
example : classifyResilient
    (fourCopies (some ⟨1, .stopped⟩) (some ⟨1, .stopped⟩)
      (some ⟨2, .joining⟩) (some ⟨2, .joining⟩)) =
      some (.notStopped, 2) := by decide

/-- No identity cohort reaching two copies is quorum loss. -/
example : classifyResilient
    (fourCopies (some ⟨1, .stopped⟩) (some ⟨2, .stopped⟩) none none) = none := by decide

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
    (q : UVR.NSet A) (a : A) (h : w a = 0) :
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
    (q : UVR.NSet A) (a : A) (h : w a = 0) :
    WeightedGeneral.majority nodes w q ↔
      WeightedGeneral.majority nodes w (fun x => x ≠ a ∧ q x) := by
  rw [WeightedGeneral.majority, WeightedGeneral.majority, weight0_mass_irrelevant nodes w q a h]

end IdentityLaw
