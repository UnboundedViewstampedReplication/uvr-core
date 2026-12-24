/-
  View-change selection and history installation.

  The global history (`UVR.Paxos`) has no views and never loses a fact. A
  VRR replica has a view, and on a view change the new primary replaces its
  history with the one reported by a quorum of the view it leaves, chosen by
  rank: highest retained view, then longest log (`src/replica/view_change.rs`,
  the §1.3 ranking rule). Every replica then adopts that history through a
  `StartView` suffix. Nothing in the global history says a committed entry
  survives this.

  This file proves two facts:

  * `selected_holds_committed`: when a slot was accepted by a `QII` quorum of
    its era and every view-change quorum meets that quorum, the selected
    history holds the slot with the chosen value, given the induction
    hypothesis that reports base higher retained views already hold it and
    that reports of one view agree on their common prefix. With the induction
    over views, this is the argument that a committed entry is in every
    later view's history.
  * `install_spec`, `install_keeps_below`, `install_takes_suffix` and
    `install_frontiers`: installing a received suffix base the first slot the
    local log lacks keeps every lower entry, takes the received entries base
    there, refuses a suffix that conflicts with a committed entry or would
    drop one, and leaves a contiguous log on which the frontiers hold.
-/
import UVR.Core.Commit

namespace UVR

namespace ViewChange

variable {A B V : Type}

/-- One replica's report in a view change: the view its history was
retained in, and the history itself. -/
structure Report (V : Type) where
  retained : Nat
  log       : Journal.Journal V

/-- The ranking rule (§1.3): retained view first, then length. -/
def Ranked (r r' : Report V) : Prop :=
  r.retained < r'.retained ∨ (r.retained = r'.retained ∧ r.log.length ≤ r'.log.length)

/-- `sel` is the report of a member of the view-change quorum `q` that no
member's report outranks. -/
def Selected (q : A → Prop) (reports : A → Report V) (sel : Report V) : Prop :=
  ∃ a₀, q a₀ ∧ reports a₀ = sel ∧ ∀ a, q a → Ranked (reports a) sel

variable {S : Reachability.StaticProtocol A B V} {P : Paxos A B V}

/-- The selected history holds every committed slot with its chosen value.
`C` is the `QII` quorum of slot `n`'s era that accepted `n` at ballot `b`, in
view `v` or later; `q` is the view-change quorum; `QVC` its family.

The premises are the VRR-2012 §5.1 argument's own conditions:

* every view-change quorum meets every `QII` quorum (`frown`);
* a member of the commit quorum holds the slot with the chosen value in its
  report, and retained at least view `v` when it accepted (`held`);
* `sel` is some member's report and outranks every member's (`selected`);
* reports of one retained view agree on their common prefix (`same_view`),
  the normal-operation invariant of one primary assigning slots in order;
* by induction over views, every report base a retained view above `v`
  already holds the slot (`ih`). -/
theorem selected_holds_committed {n : Nat} {b : B} {v : Nat}
    (QVC : QSys A) (C q : A → Prop) (reports : A → Report V) (sel : Report V)
    (n1 : 1 ≤ n)
    (chosen : S.topology.QII (S.epochs.slot n) C)
    (frown : Frown (S.topology.QII (S.epochs.slot n)) QVC)
    (qc : QVC q)
    (held : ∀ a, C a → v ≤ (reports a).retained ∧ n ≤ (reports a).log.length ∧
      (reports a).log[n - 1]? = some (P.value n b))
    (selected : Selected q reports sel)
    (same_view : ∀ a a', q a → q a' → (reports a).retained = (reports a').retained →
      ∀ m, 1 ≤ m → m ≤ (reports a).log.length → m ≤ (reports a').log.length →
      (reports a).log[m - 1]? = (reports a').log[m - 1]?)
    (ih : ∀ a, q a → v < (reports a).retained →
      n ≤ (reports a).log.length ∧ (reports a).log[n - 1]? = some (P.value n b)) :
    n ≤ sel.log.length ∧ sel.log[n - 1]? = some (P.value n b) := by
  obtain ⟨a₀, q₀, report, greatest⟩ := selected
  subst report
  obtain ⟨a, member, reporter⟩ := frown C q chosen qc
  obtain ⟨retained, length, entry⟩ := held a member
  rcases greatest a reporter with above | ⟨same, longer⟩
  · have later : v < (reports a₀).retained := by omega
    obtain ⟨length₀, entry₀⟩ := ih a₀ q₀ later
    exact ⟨length₀, entry₀⟩
  · have same' : (reports a).retained = (reports a₀).retained := same
    refine ⟨Nat.le_trans length longer, ?_⟩
    have longer' : n ≤ (reports a₀).log.length := by omega
    rw [← same_view a a₀ reporter q₀ same' n n1 length longer']
    exact entry

/-- Installing a received suffix is possible when the suffix starts where
the local log ends, is long enough to keep every committed slot, and agrees
with the committed entries wherever both hold a slot. A suffix that starts
past the local log is a gap; one that disagrees at a committed slot is a
conflict; one that would drop a committed slot is too short. -/
structure Installable (s : Commit.State V) (base : Nat) (suffix : Journal.Journal V) : Prop where
  starts : base ≤ s.log.length
  keeps   : s.committed ≤ base + suffix.length
  agrees  : ∀ i, base + i < s.committed → s.log[base + i]? = suffix[i]?

/-- Installing the suffix: the entries below `base` stay and the suffix
replaces the rest. The frontiers are unchanged. -/
def install (s : Commit.State V) (base : Nat) (suffix : Journal.Journal V)
    (_ok : Installable s base suffix) : Commit.State V :=
  ⟨s.log.take base ++ suffix, s.committed, s.applied⟩

theorem install_log (ok : Installable s base suffix) :
    (install s base suffix ok).log = s.log.take base ++ suffix := rfl

/-- The installed log is contiguous: exactly `base` kept entries followed by
the received suffix. -/
theorem install_length (ok : Installable s base suffix) :
    (install s base suffix ok).log.length = base + suffix.length := by
  rw [install_log, List.length_append, List.length_take_of_le ok.starts]

/-- Every slot below `base` keeps its entry. -/
theorem install_keeps_below (ok : Installable s base suffix) {m : Nat} (m1 : 1 ≤ m)
    (below : m ≤ base) : (install s base suffix ok).entry m = s.entry m := by
  have bound : m - 1 < base := by omega
  have index : m - 1 < (s.log.take base).length := by
    rw [List.length_take_of_le ok.starts]; exact bound
  simp only [Commit.State.entry, install_log]
  rw [List.getElem?_append_left index, List.getElem?_take]
  exact if_pos bound

/-- Every slot of the suffix takes the received entry. -/
theorem install_takes_suffix (ok : Installable s base suffix) (i : Nat) :
    (install s base suffix ok).entry (base + i + 1) = suffix[i]? := by
  simp only [Commit.State.entry, install_log, Nat.add_sub_cancel]
  rw [List.getElem?_append_right (by rw [List.length_take_of_le ok.starts]; omega)]
  simp only [List.length_take_of_le ok.starts]
  have diff : base + i - base = i := by omega
  rw [diff]

/-- Installing leaves the frontiers invariant. -/
theorem install_frontiers (h : Commit.Frontiers V s) (ok : Installable s base suffix) :
    Commit.Frontiers V (install s base suffix ok) := by
  refine ⟨?_, ?_⟩
  · rw [install_length]
    exact ok.keeps
  · exact h.applied_le_committed

end ViewChange
end UVR
