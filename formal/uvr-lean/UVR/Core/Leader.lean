/-!
# The leader arithmetic

The UVR leader at view `v` is the voter at position `v` modulo the size of
the (nonempty, positive-weight) voter sequence. The two facts the paper
claims about it are purely arithmetic: a view can always be advanced until
it points at any given leader position, and the leader depends only on the
voter sequence, so scaling or weight edits that preserve the
positive-weight sequence do not move it.
-/

namespace UVR
namespace Leader

variable {A : Type}

/-- The leader at view `v`: the voter at position `v` modulo the number of
voters. -/
def leaderAt [Inhabited A] (voters : List A) (v : Nat) : A :=
  voters[v % voters.length]!

/-- The view can always be advanced to point at any given leader position:
for every position `i` within the voter sequence there is a positive view
advance after which the leader slot is `i`. -/
theorem view_advances_to_any_leader (voters : List A) (v i : Nat)
    (hi : i < voters.length) :
    ∃ u, 0 < u ∧ (v + u) % voters.length = i := by
  have hn : 0 < voters.length := by omega
  have hmod : v % voters.length < voters.length := Nat.mod_lt _ hn
  rcases Nat.lt_trichotomy i (v % voters.length) with hlt | heq | hgt
  · refine ⟨voters.length - v % voters.length + i, by omega, ?_⟩
    have hlen : voters.length - v % voters.length + i < voters.length := by omega
    have hfold : v % voters.length + (voters.length - v % voters.length + i) =
        1 * voters.length + i := by
      rw [← Nat.add_assoc, Nat.add_sub_cancel' (Nat.le_of_lt hmod), Nat.one_mul]
    rw [Nat.add_mod, Nat.mod_eq_of_lt hlen, hfold, Nat.add_comm,
      Nat.add_mul_mod_self_right, Nat.mod_eq_of_lt hi]
  · refine ⟨voters.length, by omega, ?_⟩
    rw [Nat.add_mod, Nat.mod_self, Nat.add_zero, Nat.mod_eq_of_lt hmod]
    exact heq.symm
  · refine ⟨i - v % voters.length, by omega, ?_⟩
    have hlen : i - v % voters.length < voters.length := by omega
    rw [Nat.add_mod, Nat.mod_eq_of_lt hlen,
      show v % voters.length + (i - v % voters.length) = i by
        exact Nat.add_sub_cancel' (Nat.le_of_lt hgt),
      Nat.mod_eq_of_lt hi]

/-- The leader depends only on the voter sequence: scaling or weight edits
that preserve the positive-weight sequence do not move the leader, so the
leader is unchanged across an era boundary that leaves the sequence alone. -/
theorem leader_stable_while_unchanged [Inhabited A] (voters voters' : List A) (v : Nat)
    (h : voters' = voters) :
    leaderAt voters' v = leaderAt voters v := by
  rw [h]

end Leader
end UVR
