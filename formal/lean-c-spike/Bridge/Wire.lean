import UVR.BallotEncoding

/-!
The fixed-width ballot word: era in the high 32 bits and view in the low
32 bits. The computational definitions are total; the proofs relate them to
the abstract era-first ballot order without changing the production proof
development.
-/

namespace Bridge.Wire

/-- The number of values carried by either 32-bit field. -/
def modulus : Nat := 4294967296

/-- Pack a machine-scalar era and view into one machine-scalar word. -/
def encode (era view : UInt32) : UInt64 :=
  UInt64.ofNat (BallotEncoding.pack modulus (era.toNat, view.toNat))

/-- Recover the abstract era/view pair from a packed word. -/
def decode (word : UInt64) : UVR.Ballot :=
  (word.toNat / modulus, word.toNat % modulus)

/-- The full 32-bit domain packs below the 64-bit modulus, so `ofNat` is
injective on every value this encoding can produce. -/
theorem encode_toNat (era view : UInt32) :
    (encode era view).toNat =
      BallotEncoding.pack modulus (era.toNat, view.toNat) := by
  have he : era.toNat < 4294967296 := era.toNat_lt
  have hv : view.toNat < 4294967296 := view.toNat_lt
  have hlt : BallotEncoding.pack modulus (era.toNat, view.toNat) <
      18446744073709551616 := by
    simp only [BallotEncoding.pack, modulus]
    omega
  simp [encode, Nat.mod_eq_of_lt hlt]

/-- Encoding followed by decoding recovers both fields without truncation. -/
theorem decode_encode (era view : UInt32) :
    decode (encode era view) = (era.toNat, view.toNat) := by
  rw [decode, encode_toNat]
  apply Prod.ext
  · change (era.toNat * 4294967296 + view.toNat) / 4294967296 = era.toNat
    have hv : view.toNat < 4294967296 := view.toNat_lt
    omega
  · change (era.toNat * 4294967296 + view.toNat) % 4294967296 = view.toNat
    have hv : view.toNat < 4294967296 := view.toNat_lt
    omega

/-- The concrete word is a lossless encoding whose order is the abstract
era-first ballot order. -/
theorem ballot_word_bridge (a b : UInt32 × UInt32) :
    decode (encode a.1 a.2) = (a.1.toNat, a.2.toNat) ∧
    (encode a.1 a.2).toNat =
      BallotEncoding.pack modulus (a.1.toNat, a.2.toNat) ∧
    ((encode a.1 a.2).toNat < (encode b.1 b.2).toNat ↔
      UVR.ballotLt
        (a.1.toNat, a.2.toNat)
        (b.1.toNat, b.2.toNat)) := by
  rcases a with ⟨aera, aview⟩
  rcases b with ⟨bera, bview⟩
  refine ⟨decode_encode aera aview, encode_toNat aera aview, ?_⟩
  rw [encode_toNat, encode_toNat]
  exact BallotEncoding.pack32_decides_bLt
    (a := (aera.toNat, aview.toNat)) (b := (bera.toNat, bview.toNat))
    aview.toNat_lt bview.toNat_lt

end Bridge.Wire
