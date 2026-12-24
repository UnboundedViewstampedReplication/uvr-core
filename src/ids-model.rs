//! Identity: node identifiers, view identifiers, slots, operation identities.
//!
//! Spec §1.2 (view and configuration generation), §1.3 (slots and frontiers), and
//! decision W1.
//!
//! A view is an explicit `Ballot`, one packed word whose era part and view part
//! are visible only to the codec and the C ABI.
//!
//! Identifiers are supplied by the host (decision W2): [`OperationId`] is 128
//! host-chosen bits the core carries opaque. The core never mints one, so it needs
//! no randomness source and no `uuid` dependency; correlation is whatever the
//! host's naming discipline says it is.
//!
//! Ordering on identifiers is total and lexicographic in `(era, view)`, because the
//! higher-view rule of §10 must be decidable from the header alone, without consulting
//! configuration state that a boot-fenced replica may not yet hold.
//!
//! # Why newtypes rather than aliases
//!
//! `type View = u32` is naming, not typing: it lets a slot be passed where a view is
//! expected, and the resulting bug is a silent safety violation rather than a type
//! error. Each identifier below is a distinct `#[repr(transparent)]` newtype, so the
//! confusion is rejected at compile time while the C ABI still passes the
//! value as the bare primitive with no marshalling layer to disagree with itself. The
//! `const` layout assertions exist so a later added field or changed repr is a
//! compile error here rather than an ABI break discovered by a host.
//!
//! # Why every successor returns `Option`
//!
//! §8.7.3 forbids wraparound outright. A wrapped view number reuses a primary term and
//! a wrapped slot reuses a log position; both are unrecoverable divergence, not a
//! recoverable error. There is therefore no `+ 1`, no `wrapping_*`, and no `as` cast
//! between integer widths anywhere in this module: the exhaustion of a 32-bit view
//! space is a state the caller must handle explicitly.
//!
//! # Why no `Default`
//!
//! [`Era`], [`View`], [`Slot`], [`NodeId`] and [`Tick`] deliberately do not implement `Default`.
//! A defaulted identifier is a value nobody chose, and any of these can reach a journal
//! record or a published [`crate::progress::Progress`] (§5), where "zero because nobody set it" and "zero
//! because that is the genesis value" are indistinguishable after the fact. Where a base
//! value is genuinely meaningful it is a named constant with documented meaning:
//! [`Era::INITIAL`], [`View::INITIAL`], [`Slot::NONE`]. [`NodeId`] and [`Tick`] get none,
//! because no node identifier is privileged (§8.7.1: the succession is plan-authored)
//! and no tick is (S4: every tick comes from the host).
//!
//! # Why the serde derives are `cfg_attr` and not `derive`
//!
//! Each type below carries `#[cfg_attr(feature = "serde", derive(...))]` so the default
//! build contains no trace of serde and a consumer's non-optional dependency set stays
//! empty (W3, enforced by `tests/manifest_contract.rs`). Serde exists for a host that
//! wants its own encoding and for the `maelstrom` debug bridge. It is never the wire
//! format: the normative encoding is the binary codec in [`crate::wire`], because only a
//! fixed-width encoding makes the §13.1 suffix budget an exact sum (W4).

use core::mem::{align_of, size_of};
use core::num::NonZeroU128;

/// A replica identity: an opaque 128-bit minted value (a Type 7 UUID — minted
/// at the first boot of a fresh host, and afresh by the store on every crash).
///
/// The core compares identities for equality and hashes them; the boot
/// gate alone reads their mint order: a minted identity is a UUIDv7, so
/// the higher identity is the more recently minted life, and the boot's
/// winner cohort is the highest-identity working cohort (the Zig store's
/// rule). A replacement identity is a fresh mint, and the core never
/// derives one from a predecessor.
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct NodeId(pub u128);

const _: () = assert!(size_of::<NodeId>() == size_of::<u128>());
const _: () = assert!(align_of::<NodeId>() == align_of::<u128>());

/// The sysadmin-assigned host identifier: the durable name of a box.
/// Zero is unrepresentable, so an uninitialised or corrupt marker cannot be
/// read as a host identifier.
///
/// 128 bits, the width of the ratified type law: the same width as the
/// [`NodeId`] identity it names, so the pair travels on the wire and on disk
/// at one width, with no dual-width seam for a host to straddle. The bits
/// are the operator's to choose freely (a datacentre and rack packing, for
/// example); the core assigns them no order and no meaning beyond equality.
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct HostId(NonZeroU128);

const _: () = assert!(size_of::<HostId>() == size_of::<u128>());
const _: () = assert!(align_of::<HostId>() == align_of::<u128>());

impl HostId {
    /// The lawful constructor: zero is refused, not defaulted.
    pub const fn new(value: u128) -> Option<HostId> {
        match NonZeroU128::new(value) {
            Some(v) => Some(HostId(v)),
            None => None,
        }
    }

    /// The number the sysadmin assigned.
    pub const fn get(self) -> u128 {
        self.0.get()
    }
}

impl NodeId {
    /// The minted identity. Every bit is opaque to the core; the mint
    /// itself happens outside the core, which never assigns one.
    pub const fn new(value: u128) -> NodeId {
        NodeId(value)
    }

    /// The identity as its 128-bit value.
    pub const fn get(self) -> u128 {
        self.0
    }

    /// Whether the bit pattern is non-zero. Zero names no system identity.
    pub const fn is_lawful(self) -> bool {
        self.0 != 0
    }
}

impl From<NodeId> for u128 {
    /// The opaque wire value.
    fn from(id: NodeId) -> u128 {
        id.0
    }
}

impl From<u128> for NodeId {
    /// Decodes an opaque bit pattern.
    fn from(value: u128) -> NodeId {
        NodeId(value)
    }
}

impl core::fmt::Display for NodeId {
    /// The full identity as 32 hexadecimal digits.
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        write!(f, "{:032x}", self.0)
    }
}
// The pure identifier and ballot vocabulary lives inside one `verus!` block:
// its laws are postconditions on the production bodies, checked by
// `cargo verus verify`. The same bodies compile on the default build with
// the proofs erased.
#[cfg(verus_only)]
use vstd::prelude::*;

// Default-build proof erasure. Under Verus, vstd supplies the real proof!
// macro; under cargo build the proof block has no runtime content.
#[cfg(not(verus_only))]
macro_rules! proof {
    ($($body:tt)*) => {{}};
}

#[cfg(verus_only)]
verus! {


/// The era a packed ballot word carries: the high 32 bits.
pub open spec fn ballot_era(word: u64) -> u32 {
    (word >> 32) as u32
}

/// The view a packed ballot word carries: the low 32 bits.
pub open spec fn ballot_view(word: u64) -> u32 {
    word as u32
}

/// The distance, modulo `members`, from `floor` up to the next view selecting
/// `index`, written in the two cases that keep every intermediate non-negative.
pub open spec fn selection_gap(floor: u32, index: u32, members: u32) -> int {
    let residue = floor % members;
    if residue <= index {
        index - residue
    } else {
        members - (residue - index)
    }
}

/// The packed ballot's word order is exactly the `(era, view)` lexicographic
/// order: the packing itself establishes the whole-value comparison the
/// higher-view rule needs, so no field-order edit can reverse it.
pub proof fn ballot_word_order_is_lexicographic(a: u64, b: u64)
    ensures
        (a < b) <==> (
            ballot_era(a) < ballot_era(b)
                || (ballot_era(a) == ballot_era(b) && ballot_view(a) < ballot_view(b))
        ),
{
    let a_word = a;
    let b_word = b;
    assert((a_word < b_word) <==> (
        ballot_era(a_word) < ballot_era(b_word)
            || (ballot_era(a_word) == ballot_era(b_word) && ballot_view(a_word) < ballot_view(b_word))
    )) by(bit_vector);
}

}

// The production vocabulary is plain Rust. `verus_only` attributes add its
// specifications only for `cargo verus verify --features verus`.
/// Configuration generation.
///
/// Spec §8.7.1: era `e` indexes the configuration sequence, and `config(e)` is the fold
/// of committed reconfiguration operations through the operation establishing `e`. It is
/// a separate field from [`View`], so a host can
/// dispatch overlap-mode traffic on era.
///
/// The numeric field is public so Verus can state public postconditions on the
/// value. Protocol code uses the whole-value constructors and accessors rather
/// than assembling or comparing fields directly; the wire codec and C ABI read
/// the number through [`Era::get`].
#[cfg_attr(verus_only, verus_verify)]
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct Era(pub u32);

const _: () = assert!(size_of::<Era>() == size_of::<u32>());
const _: () = assert!(align_of::<Era>() == align_of::<u32>());

#[cfg_attr(verus_only, verus_verify)]
impl Era {
    /// The lawful constructor: every era in the core arrives through here or
    /// [`Era::INITIAL`], so a bit pattern nobody vouched for cannot appear.
    pub const fn new(value: u32) -> Era {
        Era(value)
    }

    /// The number the configuration sequence assigned. The codec and the C ABI
    /// read the era through this accessor; the rest of the crate holds the
    /// whole value and never reaches inside.
    pub const fn get(self) -> u32 {
        self.0
    }
}

#[cfg_attr(verus_only, verus_verify)]
// Verus cannot use a tuple constructor as an Option::map function value.
#[allow(clippy::manual_map)]
impl Era {
    /// The era established at provisioning, before any reconfiguration operation has
    /// committed. Named rather than defaulted: this is the era of the genesis
    /// configuration (§8.7.1), not a placeholder for an unknown era.
    pub const INITIAL: Era = Era(0);

    /// The next configuration generation, or `None` if the era space is exhausted.
    ///
    /// §8.7.3 forbids wraparound: a reused era would make `config(e)` ambiguous and
    /// break the `R1`/`R2` intersection argument (§8.7.4), which is stated over
    /// consecutive eras.
    #[must_use]
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            match result {
                Some(next) => next.0 == self.0 + 1 && self.0 < u32::MAX,
                None => self.0 == u32::MAX,
            },
    ))]
    pub fn next(self) -> Option<Era> {
        match self.0.checked_add(1) {
            Some(next) => Some(Era(next)),
            None => None,
        }
    }
}

///
/// Spec §1.2 and §15 item 2: `view` selects the primary via `primary(v) = order[v mod
/// N]`. Membership and quorum-policy changes advance [`Era`], never this. View-number
/// gaps are legal (§8.7.3), so a successor is not required to be the immediate integer
/// successor of its predecessor.
///
/// The numeric field is public for the same verification reason as [`Era`]'s:
/// the view is carried whole or not at all, and protocol code uses the
/// constructors and accessors here rather than piecewise comparisons.
#[cfg_attr(verus_only, verus_verify)]
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct View(pub u32);

const _: () = assert!(size_of::<View>() == size_of::<u32>());
const _: () = assert!(align_of::<View>() == align_of::<u32>());

#[cfg_attr(verus_only, verus_verify)]
impl View {
    /// The lawful constructor: every view in the core arrives through here or
    /// [`View::INITIAL`].
    pub const fn new(value: u32) -> View {
        View(value)
    }

    /// The succession number itself, for the codec and the C ABI.
    pub const fn get(self) -> u32 {
        self.0
    }
}

#[cfg_attr(verus_only, verus_verify)]
// Verus cannot use a tuple constructor as an Option::map function value.
#[allow(clippy::manual_map)]
impl View {
    /// The view a freshly provisioned replica starts in. Named rather than defaulted:
    /// `primary(0) = order[0]` is a real protocol fact (§1.2), not an absence of
    /// information.
    pub const INITIAL: View = View(0);

    /// The immediately following view, or `None` if the view space is exhausted.
    ///
    /// Only the *immediate* successor. View gaps are legal (§8.7.3) and a planned view
    /// change chooses its target with [`next_view_selecting`] instead, so this is the
    /// ordinary timeout-driven step and not the general succession rule.
    #[must_use]
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            match result {
                Some(next) => next.0 == self.0 + 1 && self.0 < u32::MAX,
                None => self.0 == u32::MAX,
            },
    ))]
    pub fn next(self) -> Option<View> {
        match self.0.checked_add(1) {
            Some(next) => Some(View(next)),
            None => None,
        }
    }
}

///
/// Spec §1.3: the `applied <= committed <= accepted` frontiers are all slots. A slot is
/// assigned once in a legitimate history, which is why [`Slot::next`] is checked rather
/// than wrapping.
#[cfg_attr(verus_only, verus_verify)]
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct Slot(pub u64);

const _: () = assert!(size_of::<Slot>() == size_of::<u64>());
const _: () = assert!(align_of::<Slot>() == align_of::<u64>());

/// Host-supplied event value carried by every input.
///
/// Spec §6.1 and decision S4: the core reads no clock, and for a restart input this
/// value **is** the restart nonce. One value cannot disagree with itself, which is why
/// there is no separate nonce type. The core treats it as opaque and converts no units,
/// so nanoseconds, milliseconds and a harness counter are all admissible; the §6.1
/// obligation that no restart attempt reuse a nonce while an earlier attempt's message
/// can still be delivered is a property of the host's declared clock strategy and is not
/// checkable here.
#[cfg_attr(verus_only, verus_verify)]
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct Tick(pub u64);

const _: () = assert!(size_of::<Tick>() == size_of::<u64>());
const _: () = assert!(align_of::<Tick>() == align_of::<u64>());

/// An operation's identity at the application boundary (§11.1, B2): 128
/// bits the proposing host assigns, and the core carries opaque, proposed
/// with the operation, replicated inside its log entry, and handed back on
/// [`crate::effects::Effect::Apply`]. The core never generates one, never inspects one, and
/// never deduplicates on one: the same identity proposed twice is two
/// operations. Deduplication is the host's policy above the boundary.
///
/// Two `u64` words rather than a `u128` or a byte array: the words are the
/// host's name for the operation (a split such as `{client, sequence}` is
/// the host's scheme, invisible here), the pair is `Ord`, `Hash` and `Copy`
/// with machine-level comparisons, and the W3 wire codec fixes the byte
/// order, most significant word first, both words big-endian, at the one
/// place byte order is a decision rather than an accident.
///
/// `#[repr(C)]` so the layout is as fixed as the newtypes': `msb` at offset
/// 0, `lsb` at offset 8, no padding, a host handing the identity across an
/// FFI boundary reads the words where it wrote them.
#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct OperationId {
    /// The most significant 64 bits of the identity.
    pub msb: u64,
    /// The least significant 64 bits of the identity.
    pub lsb: u64,
}

const _: () = assert!(size_of::<OperationId>() == 2 * size_of::<u64>());
const _: () = assert!(align_of::<OperationId>() == align_of::<u64>());

/// One host operation at the application boundary (§11.1, B2): the identity
/// the proposing host assigned and the opaque bytes to be ordered. This is
/// the unit [`crate::replica::Input::Propose`] carries; commitment hands its parts back on
/// [`crate::effects::Effect::Apply`], same identity, same bytes, at every replica.
#[derive(Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct Operation {
    /// The operation's identity, host-assigned (§11.1). Opaque to the core.
    pub id: OperationId,
    /// Opaque application bytes. The core stores and carries them, and
    /// never inspects them (§11.1).
    pub payload: Box<[u8]>,
}

#[cfg_attr(verus_only, verus_verify)]
// Verus cannot use a tuple constructor as an Option::map function value.
#[allow(clippy::manual_map)]
impl Slot {
    /// The crate-wide no-slot sentinel: strictly below the first history position
    /// ([`crate::configuration::VOID_SLOT`], slot 1), at a position that can never hold
    /// an entry. Named rather than defaulted, and named `NONE` rather than `ZERO`
    /// because §1.3's frontiers are positions in a history, so the absence of a
    /// position is a protocol fact while the integer that represents it is not.
    pub const NONE: Slot = Slot(0);

    /// The next log position, or `None` if the slot space is exhausted.
    ///
    /// A wrapped slot would reassign a position that already holds an accepted
    /// operation, so exhaustion is reported rather than absorbed.
    #[must_use]
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            match result {
                Some(next) => next.0 == self.0 + 1 && self.0 < u64::MAX,
                None => self.0 == u64::MAX,
            },
    ))]
    pub fn next(self) -> Option<Slot> {
        match self.0.checked_add(1) {
            Some(next) => Some(Slot(next)),
            None => None,
        }
    }

    /// The preceding log position, or `None` at [`Slot::NONE`].
    ///
    /// `None` rather than a saturating sentinel because "the slot before the
    /// sentinel" is not a position, and a caller walking a history backwards must
    /// terminate on the absence rather than loop on a fixed point.
    #[must_use]
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            match result {
                Some(previous) => previous.0 + 1 == self.0 && self.0 > 0,
                None => self.0 == 0,
            },
    ))]
    pub fn prev(self) -> Option<Slot> {
        match self.0.checked_sub(1) {
            Some(previous) => Some(Slot(previous)),
            None => None,
        }
    }

    /// The number of positions from `self` up to `other`, or `None` if `other` is
    /// behind `self`.
    ///
    /// Suffix-length arithmetic for §13.1's bounded view-change suffix and for state
    /// transfer ranges. It saturates nowhere: a negative length coerced to zero would
    /// make a truncated suffix indistinguishable from a complete one, and the caller
    /// that asked for a backwards range has a bug the core must not hide. Reflexive
    /// distance is `0`, so the result counts steps, not elements.
    #[must_use]
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            match result {
                Some(distance) => self.0 <= other.0 && self.0 + distance == other.0,
                None => other.0 < self.0,
            },
    ))]
    pub fn distance_to(self, other: Slot) -> Option<u64> {
        other.0.checked_sub(self.0)
    }
}

/// A view together with the configuration generation that authorises it.
///
/// Spec §1.2, §8.7.3, decision W1.
///
/// # One packed word, and the ordering claim it rests on
///
/// The ballot is one packed `u64`: the era in the high 32 bits, the view in the low
/// 32. The derived [`Ord`] is therefore the whole-value order of that word, which IS
/// the lexicographic `(era, view)` order the protocol speaks, established by the
/// packing itself rather than by field order, so no later edit can silently reverse
/// it.
///
/// On any legal pair the orderings `(era, view)` and `(view, era)` coincide, because
/// era advances only as views advance, a higher era implies a higher view within any
/// single legitimate history. Pairs on which the two orderings disagree are illegal
/// and are rejected by `invariant`, not silently ordered. `Ord` is therefore a total
/// order that is only *meaningful* on validated pairs, and callers must validate
/// before they compare across nodes.
///
/// # Whole-ballot comparison
///
/// A ballot is compared whole or not at all. The numeric field is public so
/// Verus can state public postconditions on the packed value; protocol code
/// nevertheless compares the whole ballot rather than introducing a second,
/// piecewise ordering. The wire codec and C ABI carry the whole packed word
/// (`Ballot::word`, `Ballot::from_word`) or read the parts through
/// [`Ballot::resolve`] where a body genuinely carries one part alone.
#[cfg_attr(verus_only, verus_verify)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Ballot(pub u64);

const _: () = assert!(size_of::<Ballot>() == size_of::<u64>());
const _: () = assert!(align_of::<Ballot>() == align_of::<u64>());

#[cfg_attr(verus_only, verus_verify)]
impl Ballot {
    /// Packs `era` into the high 32 bits and `view` into the low 32 of one word.
    ///
    /// The one widening cast in this module: `u32` into the half of a `u64` that
    /// holds it is lossless by construction, the cast the no-`as` law below
    /// carves out, because every other width change here narrows and can lie.
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
result == ((era.0 as u64) << 32) | (view.0 as u64)
    ))]
    const fn pack(era: Era, view: View) -> u64 {
        ((era.0 as u64) << 32) | (view.0 as u64)
    }

    /// The lawful constructor: the one place a ballot is assembled from its parts,
    /// which is why the wire codec decodes through it and nothing else constructs
    /// a ballot by hand.
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            result.0 == ((era.0 as u64) << 32) | (view.0 as u64),
    ))]
    pub const fn from_parts(era: Era, view: View) -> Ballot {
        Ballot(Self::pack(era, view))
    }

    /// The pair the word carries, in packing order, for the codec and the C ABI.
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            result.0.0 == ballot_era(self.0),
            result.1.0 == ballot_view(self.0),
    ))]
    pub const fn resolve(self) -> (Era, View) {
        let word = self.0;
        let era = (word >> 32) as u32;
        let view = word as u32;
        proof! {
            assert(era == ballot_era(word)) by(bit_vector)
                requires era == (word >> 32) as u32;
            assert(view == ballot_view(word)) by(bit_vector)
                requires view == word as u32;
        }
        (Era(era), View(view))
    }

    /// The configuration generation authorising the view (§8.7.1).
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
result.0 == ballot_era(self.0)
    ))]
    pub const fn era(self) -> Era {
        self.resolve().0
    }

    /// The primary-succession number within that generation (§1.2).
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
result.0 == ballot_view(self.0)
    ))]
    pub const fn view(self) -> View {
        self.resolve().1
    }

    /// The packed word itself, era in the high 32 bits, view in the low 32.
    ///
    /// Crate-scoped, because exactly two boundaries carry the word as a word:
    /// the wire codec (the ballot crosses the wire whole, one `u64` field,
    /// decision W7) and the C ABI. Everywhere else a ballot is built through
    /// [`Ballot::from_parts`] and read through [`Ballot::resolve`], and no
    /// handler recombines the parts; the crate-scoped accessor keeps the
    /// recombination inside the conversion, in one place.
    pub(crate) const fn word(self) -> u64 {
        self.0
    }

    /// The ballot a packed word carries, the decode side of
    /// [`Ballot::word`]: the wire codec and the C ABI build a ballot from
    /// exactly the word they read, and the packing is stated once, here.
    pub(crate) const fn from_word(word: u64) -> Ballot {
        Ballot(word)
    }

    /// The **genesis view**: [`Era::INITIAL`] and [`View::INITIAL`], the view a
    /// freshly provisioned node advertises, pinned by [`crate::progress::Progress::genesis`] (the
    /// genesis ruling, §1.3). Era 0 is the void configuration, quorum-impossible by arithmetic,
    /// and view 0 is the first primary term once [`crate::configuration::SystemOperation::Init`] commits (§1.2:
    /// `primary(0) = order[0]`). It is not "no view": a freshly provisioned node
    /// has a real genesis view, so no `Option<Ballot>` appears anywhere. Named
    /// rather than a `Default` impl, because a [`Ballot`] that nobody chose can
    /// reach a journal record and a [`crate::wire::Tag::StartView`] message, where it is
    /// indistinguishable from the genesis view.
    pub const INITIAL: Ballot = Ballot(((Era::INITIAL.0 as u64) << 32) | View::INITIAL.0 as u64);

    /// Next view in the same era, or `None` on [`View`] overflow.
    ///
    /// The ordinary view change: the configuration is unchanged, so only the primary
    /// term advances (§9.1).
    #[must_use]
    pub fn next_in_era(self) -> Option<Ballot> {
        self.view()
            .next()
            .map(|view| Ballot::from_parts(self.era(), view))
    }

    /// Next view in the next era, or `None` on either overflow.
    ///
    /// The pivot of §8.7.7 step 3: the primary picks `v' > v` with `era(v') = e+1` once
    /// the reconfiguration establishing `e+1` has committed. Both parts are checked
    /// independently because they cannot alias (W1), so exhausting one must not
    /// silently alter the other.
    #[must_use]
    pub fn next_in_next_era(self) -> Option<Ballot> {
        match (self.era().next(), self.view().next()) {
            (Some(era), Some(view)) => Some(Ballot::from_parts(era, view)),
            (None, _) | (_, None) => None,
        }
    }

    /// Is `next` a legal successor of `self`?
    ///
    /// True exactly when `next.view > self.view` and `next.era` is either `self.era` or
    /// `self.era + 1`. This is §8.7.3's surviving relation `era(view) <= era(slot) <=
    /// era(view) + 1` read across a view change: a view change strictly increases the
    /// view, while the era either stands still or advances by exactly one, because era
    /// `e+1` is established by a single committed reconfiguration operation. View gaps
    /// are legal, so the view increase need not be by one.
    ///
    /// This is the single point of truth for the rule. Callers use it; they do not
    /// re-derive it, because two copies of an inequality are two chances to get it
    /// wrong. Note the asymmetry with the era: an era jump of two is refused even though
    /// a view jump of two is accepted, since skipping an era means skipping a
    /// configuration whose intersection obligations were never checked (§8.7.4, Q1).
    #[must_use]
    #[cfg_attr(verus_only, verus_spec(result =>
        ensures
            result == (
                ballot_view(next.0) > ballot_view(self.0)
                    && (
                        ballot_era(next.0) == ballot_era(self.0)
                            || (ballot_era(self.0) < u32::MAX
                                && ballot_era(next.0) == ballot_era(self.0) + 1)
                    )
            ),
    ))]
    pub fn is_legal_successor(self, next: Ballot) -> bool {
        let view_advances = next.view().0 > self.view().0;
        let era_legal = match self.era().next() {
            Some(era_plus_one) => next.era().0 == self.era().0 || next.era().0 == era_plus_one.0,
            // The era space is exhausted, so only "era unchanged" remains legal.
            None => next.era().0 == self.era().0,
        };
        view_advances && era_legal
    }
}

/// Least `v' > current` with `v' % members == index`, or `None` on [`View`] overflow.
///
/// This is the arithmetic a primary uses to choose its own next view during a planned
/// view change (spec §8.7.7 step 4). It knows nothing about membership; the caller
/// supplies `index` and `members` from the configuration it has already validated, which
/// is why this lives in `ids` and not in `configuration`, it is modular arithmetic over
/// §1.2's `primary(v) = order[v mod N]`, with no notion of who occupies the slot.
///
/// The result normally skips views. That is correct: §8.7.3 states that view-number gaps
/// are legal, and the skipped views are precisely those that would select some other
/// member.
///
/// Returns `None` rather than panicking when `members == 0` or `index >= members`. Both
/// are unsatisfiable rather than erroneous, no view selects a member of an empty
/// configuration, and the core does not abort a host process over an argument it can
/// refuse. `None` is also returned when the least satisfying view is not representable;
/// there is no wraparound (§8.7.3), so a cluster that exhausts the view space stops
/// rather than reuses a primary term.
// Verus cannot use a tuple constructor as an Option::map function value, and
// the explicit checked_add match is the verified form of the `?` body.
#[allow(clippy::manual_map, clippy::question_mark)]
#[cfg_attr(verus_only, verus_verify(rlimit(50)))]
#[cfg_attr(verus_only, verus_spec(result =>
    ensures
        match result {
            Some(next) =>
                members > 0
                    && index < members
                    && next.0 > current.0
                    && next.0 % members == index,
            None =>
                members == 0
                    || index >= members
                    || current.0 == u32::MAX
                    || current.0 + 1 + selection_gap(add(current.0, 1), index, members) > u32::MAX,
        },
))]
pub fn next_view_selecting(current: View, index: u32, members: u32) -> Option<View> {
    if members == 0 || index >= members {
        return None;
    }

    let floor = match current.0.checked_add(1) {
        Some(floor) => floor,
        None => return None,
    };

    let residue = floor % members;
    let gap = if residue <= index {
        index - residue
    } else {
        members - (residue - index)
    };

    proof! {
        use vstd::arithmetic::div_mod::{lemma_fundamental_div_mod, lemma_fundamental_div_mod_converse_mod};
        assert(gap == selection_gap(floor, index, members));
        let m = members as int;
        let f = floor as int;
        let i = index as int;
        let q = f / m;
        let selected = f + gap;
        lemma_fundamental_div_mod(f, m);
        if residue <= index {
            assert(selected == m * q + i) by(nonlinear_arith)
                requires
                    selected == f + gap,
                    f == m * q + residue,
                    gap == i - residue;
            assert(selected == q * m + i);
            lemma_fundamental_div_mod_converse_mod(selected, m, q, i);
        } else {
            assert(selected == m * (q + 1) + i) by(nonlinear_arith)
                requires
                    selected == f + gap,
                    f == m * q + residue,
                    gap == m - (residue - i);
            assert(selected == (q + 1) * m + i);
            lemma_fundamental_div_mod_converse_mod(selected, m, q + 1, i);
        }
    }

    match floor.checked_add(gap) {
        Some(selecting) => Some(View(selecting)),
        None => None,
    }
}

// The serde shape is the host's, not the word's: a host that wants its own
// encoding (`serde` is never the wire format, the binary codec is) has
// always seen a ballot as its two parts, era first, the same W1 order the
// header's bytes use, and the packed word must not leak into that contract.
// The impls read and build through [`Ballot::resolve`] and
// [`Ballot::from_parts`], so the parts stay private to the lawful readers.
#[cfg(feature = "serde")]
impl serde::Serialize for Ballot {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let (era, view) = self.resolve();
        let mut state = serializer.serialize_struct("Ballot", 2)?;
        state.serialize_field("era", &era)?;
        state.serialize_field("view", &view)?;
        state.end()
    }
}

#[cfg(feature = "serde")]
impl<'de> serde::Deserialize<'de> for Ballot {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(serde::Deserialize)]
        struct Parts {
            era: Era,
            view: View,
        }
        let parts = Parts::deserialize(deserializer)?;
        Ok(Ballot::from_parts(parts.era, parts.view))
    }
}

/// Why a node has declared itself unfit to participate.
///
/// A fault is **sticky**: once set it is never cleared, and a faulted node refuses all
/// new input, forcing a host restart and an explicit restart that establishes a coherent
/// state (§5 invariant 5, §12's `Indeterminate persistence result -> Faulted`). The
/// variants below are the complete set of sources, enumerated rather than collapsed into
/// a string, so that a `match` over them is a compile-time obligation for every consumer
/// and a new source cannot be introduced without classifying it.
///
/// The distinction that matters most here is the one S3 draws: a *determinate*
/// persistence failure is a normal, survivable event and is **not** a fault. Only an
/// outcome the host could not determine is, because that is the only case in which the
/// node cannot say what its own durable state is.
///
/// This enum lives in `ids`, not in `invariant`, by architectural ruling: [`Fault`] names
/// fault *kinds* and is identity-level state carried inside [`crate::progress::Progress`]. Placing it in
/// `invariant` would close a module cycle, `invariant::legal` consumes [`crate::progress::Progress`]
/// while `progress` would have to import [`Fault`] back from `invariant`, and the
/// architecture prohibits cycles. `invariant` re-exports it so existing citations keep
/// compiling.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Fault {
    /// A planned transition would have produced a state unreachable from the
    /// current one. Spec §5, §15.
    IllegalTransition,
    /// A persistence attempt returned an outcome the host could not determine
    /// (S3, spec §5 invariant 5). A *determinate* failure is NOT a fault.
    IndeterminatePersistence,
    /// The declared quorum strategy failed a closed intersection obligation
    /// (Q1: R1, R2, §8.3).
    QuorumObligation,
    /// Progress and journal disagreed about the accepted frontier.
    ProgressJournalDivergence,
    /// The host declared this node unfit (spec §12).
    HostDeclared,
}

impl Fault {
    /// Always `true`.
    ///
    /// This exists so that stickiness is a stated property of the type rather than a
    /// convention observed by whichever code happens to hold a [`Fault`]. There is
    /// deliberately no clear, reset, or `try_recover` path anywhere in the crate; a
    /// reviewer encountering that absence should read this method and conclude it is the
    /// design, not an oversight. Restart from a fault is a host lifecycle event, the
    /// node is restarted and re-establishes a coherent state through the ordinary
    /// restart path (§5 invariant 5), not a state transition the core can perform on
    /// itself, because a node that has lost track of its own durable state cannot be the
    /// authority that declares itself sound again.
    #[must_use]
    pub fn is_sticky(self) -> bool {
        match self {
            Fault::IllegalTransition
            | Fault::IndeterminatePersistence
            | Fault::QuorumObligation
            | Fault::ProgressJournalDivergence
            | Fault::HostDeclared => true,
        }
    }
}
