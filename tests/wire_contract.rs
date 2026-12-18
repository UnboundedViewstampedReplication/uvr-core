//! Contract for [`uvr::wire`], the normative binary codec substrate.
//!
//! Spec §11 (opaque client payloads), §13.1 (bounded view-change suffix), and decisions
//! W1 (explicit [`uvr::ids::Ballot`], 20-byte big-endian header), W3 (own binary codec, serde
//! optional), W5 (no datagram sizing in the core), W4 (fixed-width big-endian, no
//! varints).
//!
//! This file gates the codec substrate only. It knows about no message body, because
//! [`uvr::wire::Tag::Prepare`] carries a log entry and [`uvr::wire::Tag::StartView`] carries configuration evidence, and
//! neither exists yet. Later message bodies add their own round-trip tests through the traits
//! pinned here.
//!
//! Five properties, each of which the rest of the crate is entitled to assume without
//! re-deriving it:
//!
//! 1. **The wire is pinned by golden vectors.** [`uvr::wire::Header`] is exactly 20 bytes in a
//!    stated order, and [`uvr::ids::OperationId`] is big-endian. A golden vector is the only test that
//!    catches a symmetric mistake, an encoder and decoder that agree with each other
//!    and disagree with the specification round-trip perfectly.
//! 2. **`packed_len()` is normative, not advisory (W3).** It equals the byte count
//!    `pack_into` writes, for every value. The §13.1 suffix budget is a sum only if
//!    this holds; if it were an upper bound the budget would be a search. This is why
//!    W4 forbids varints, and it is a test rather than a comment.
//! 3. **Totality (W5).** `UnpackCursor` returns `Ok` or `Err` on every input, including
//!    adversarial input, in release as well as debug. `Incomplete` and `Malformed` are
//!    distinguished so a host reassembling a fragmented datagram can tell "ask again"
//!    from "drop the peer" without guessing.
//! 4. **No partial write.** A failed `pack_into` leaves the caller's buffer untouched,
//!    so a host may reuse one scratch buffer across attempts.
//! 5. **The absence of a constant is enforced (W5).** No source file names a datagram
//!    size. A grep-as-test is crude and is exactly right: it makes an absence into a
//!    property the build checks.
//!
//! Groups 5, 7 and 10 are exhaustive loops rather than samplers, the domains are tiny
//! and total coverage is strictly stronger than any number of random draws.

use proptest::prelude::*;
use uvr::configuration::SystemOperation;
use uvr::ids::{Ballot, Era, HostId, NodeId, OperationId, Slot, View};
use uvr::journal::{LogEntry, Payload};
use uvr::message::{Body, EraProof, EvidenceKind, Message};
use uvr::wire::{Header, Malformed, Pack, PackError, Tag, Unpack, UnpackCursor, UnpackError};

/// Every [`uvr::wire::Tag`], in discriminant order. Used by the round-trip and exhaustiveness
/// groups. Kept as an explicit list rather than derived from a [`uvr::wire::Tag::ALL`] constant so
/// that the test agrees with the `Tag` table independently of the implementation.
const ALL_TAGS: [Tag; 14] = [
    Tag::Prepare,
    Tag::PrepareOk,
    Tag::Commit,
    Tag::StartViewChange,
    Tag::DoViewChange,
    Tag::StartView,
    Tag::PlannedViewChange,
    Tag::GetState,
    Tag::NewState,
    Tag::Reincarnation,
    Tag::Fuse,
    Tag::FuseOk,
    Tag::CommitBatch,
    Tag::GossipRequest,
];

/// Encodes `value` into a fresh `Vec` sized by `packed_len()` and asserts the write
/// filled it exactly. Test-side helper only: the crate API is allocation-free by
/// design, and a test is entitled to allocate.
fn encode<T: Pack>(value: &T) -> Vec<u8> {
    let needed = value.packed_len();
    let mut buf = vec![0u8; needed];
    let written = value
        .pack_into(&mut buf)
        .expect("a buffer of exactly packed_len() bytes must suffice");
    assert_eq!(
        written, needed,
        "packed_len() is normative (W3): it must equal the bytes written"
    );
    buf
}

// ---------------------------------------------------------------------------
// 1. `Header` golden vector
// ---------------------------------------------------------------------------

/// The 20-byte header of decision W7 (amending W1) is
/// `(tag: u32, ballot: u64, slot: u64)`, big-endian, in that order and with no
/// padding: the ballot is ONE packed word, era in its high 32 bits, view in
/// its low 32, and the word's big-endian bytes are exactly the era-then-view
/// pair W1's header always carried, so the ruling changes the field
/// structure, not the bytes.
///
/// Byte-for-byte rather than a round trip: a round trip passes when the encoder and the
/// decoder share a mistake. This is the assertion that a host writing a decoder in C or
/// LuaJIT from the specification will agree with.
#[test]
fn header_golden_vector() {
    assert_eq!(
        Header::LEN,
        20,
        "decisions W1 and W7 fix the header at 20 bytes"
    );

    let header = Header {
        tag: Tag::Prepare,
        view: Ballot::from_parts(Era::new(0x0102_0304), View::new(0x0506_0708)),
        slot: Slot(0x090a_0b0c_0d0e_0f10),
    };

    let bytes = encode(&header);

    assert_eq!(
        bytes,
        vec![
            // tag: Prepare = 2
            0x00, 0x00, 0x00, 0x02, //
            // ballot: the one packed word, era 0x01020304 high, view 0x05060708 low
            0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, //
            // slot
            0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10,
        ],
        "header field order and endianness are normative (W7, amending W1)"
    );
    assert_eq!(bytes.len(), Header::LEN);
    assert_eq!(header.packed_len(), Header::LEN);
}

// ---------------------------------------------------------------------------
// 2. `OperationId` golden vector
// ---------------------------------------------------------------------------

/// An [`uvr::ids::OperationId`] is 16 bytes, most-significant word first, each word
/// big-endian, like every other integer on this wire (W4). The identity is
/// opaque to the core (§11.1, B2), but its wire shape is pinned by a vector
/// so two hosts cannot disagree about the byte order.
#[test]
fn operation_id_golden_vector_is_big_endian() {
    let id = OperationId {
        msb: 0x0011_2233_4455_6677,
        lsb: 0x8899_aabb_ccdd_eeff,
    };
    assert_eq!(
        encode(&id),
        vec![
            0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd,
            0xee, 0xff,
        ],
        "OperationId is 16 bytes, msb first, both words big-endian (W4)"
    );
    assert_eq!(id.packed_len(), 16);

    // The most significant byte of the least significant word trails.
    let one = OperationId { msb: 0, lsb: 1 };
    let mut expect = vec![0u8; 16];
    expect[15] = 0x01;
    assert_eq!(encode(&one), expect);

    // The most significant word leads.
    let high = OperationId { msb: 1, lsb: 0 };
    let mut expect = vec![0u8; 16];
    expect[7] = 0x01;
    assert_eq!(encode(&high), expect);
}

// ---------------------------------------------------------------------------
// 3. `packed_len` is exact
// ---------------------------------------------------------------------------

/// A generator for arbitrary [`uvr::wire::Header`] values, reused by groups 3 and 4.
fn any_header() -> impl Strategy<Value = Header> {
    (
        0usize..ALL_TAGS.len(),
        any::<u32>(),
        any::<u32>(),
        any::<u64>(),
    )
        .prop_map(|(tag_index, era, view, slot)| Header {
            tag: ALL_TAGS[tag_index],
            view: Ballot::from_parts(Era::new(era), View::new(view)),
            slot: Slot(slot),
        })
}

proptest! {
    /// W3's claim in mechanical form: `packed_len()` is the exact encoded size, so the
    /// §13.1 suffix budget is a sum rather than a search. `encode` asserts the equality
    /// on every call; these cases exercise it across the primitive domain.
    #[test]
    fn packed_len_is_exact(
        a in any::<u8>(),
        c in any::<u32>(),
        d in any::<u64>(),
        e in any::<u128>(),
        f in any::<bool>(),
        header in any_header(),
        payload in prop::collection::vec(any::<u8>(), 0..512),
    ) {
        prop_assert_eq!(encode(&a).len(), 1);
        prop_assert_eq!(encode(&c).len(), 4);
        prop_assert_eq!(encode(&d).len(), 8);
        prop_assert_eq!(encode(&e).len(), 16);
        prop_assert_eq!(encode(&f).len(), 1);
        prop_assert_eq!(encode(&header).len(), Header::LEN);

        // Opaque bytes: a u32 big-endian length prefix and then the payload (§11).
        prop_assert_eq!(uvr::wire::opaque_packed_len(&payload), 4 + payload.len());
        let mut buf = vec![0u8; uvr::wire::opaque_packed_len(&payload)];
        let written = uvr::wire::pack_opaque_into(&payload, &mut buf)
            .expect("exactly-sized buffer must suffice");
        prop_assert_eq!(written, 4 + payload.len());
    }
}

// ---------------------------------------------------------------------------
// 4. Round trip
// ---------------------------------------------------------------------------

/// `unpack_from(encode(x)) == x`, for every primitive, every `ids` newtype, [`uvr::ids::Ballot`],
/// [`uvr::wire::Tag`], and [`uvr::wire::Header`]. `unpack_from` rejects trailing bytes, so this simultaneously
/// asserts that each encoding consumes exactly its own bytes.
fn round_trip<T>(value: T)
where
    T: Pack + Unpack + PartialEq + core::fmt::Debug,
{
    let bytes = encode(&value);
    let decoded = T::unpack_from(&bytes).expect("a self-produced encoding must decode");
    assert_eq!(decoded, value, "round trip must be the identity");
}

proptest! {
    #[test]
    fn round_trip_primitives_and_ids(
        a in any::<u8>(),
        c in any::<u32>(),
        d in any::<u64>(),
        e in any::<u128>(),
        f in any::<bool>(),
        host in any::<u128>().prop_filter("non-zero", |v| *v != 0),
        header in any_header(),
    ) {
        round_trip(a);
        round_trip(c);
        round_trip(d);
        round_trip(e);
        round_trip(f);

        round_trip(NodeId(e));
        round_trip(HostId::new(host).expect("a non-zero draw is lawful"));
        round_trip(Era::new(c));
        round_trip(View::new(c));
        round_trip(Slot(d));
        round_trip(OperationId { msb: d, lsb: d });
        round_trip(Ballot::from_parts(Era::new(c), View::new(c)));
        round_trip(header);
    }
}

proptest! {
    /// Opaque payloads round-trip by borrowing out of the cursor rather than copying, so
    /// a host client payload crosses the codec without an allocation (§11: the core never
    /// inspects it).
    #[test]
    fn round_trip_opaque(payload in prop::collection::vec(any::<u8>(), 0..1024)) {
        let mut buf = vec![0u8; uvr::wire::opaque_packed_len(&payload)];
        uvr::wire::pack_opaque_into(&payload, &mut buf).expect("exactly sized");
        let mut cursor = UnpackCursor::new(&buf);
        let seen = cursor.opaque().expect("self-produced encoding must decode");
        prop_assert_eq!(seen, payload.as_slice());
        prop_assert!(cursor.finish().is_ok());
    }
}

/// Every [`uvr::wire::Tag`] round-trips through its `u32` discriminant.
#[test]
fn round_trip_every_tag() {
    for tag in ALL_TAGS {
        round_trip(tag);
    }
}

// ---------------------------------------------------------------------------
// 5. Truncation is `Incomplete`, never `Malformed`, never a panic
// ---------------------------------------------------------------------------

/// Exhaustive over every proper prefix of a valid encoding.
///
/// This is the W5 distinction in its most load-bearing form: a host reassembling a
/// fragmented datagram must be able to keep asking for more bytes, and must never be
/// told the message is garbage merely because it has not all arrived. `needed` is the
/// total byte count required to pass the point that failed, so it is strictly greater
/// than the prefix length and a caller can use it directly as a reservation size.
#[test]
fn every_prefix_of_a_header_is_incomplete() {
    let header = Header {
        tag: Tag::StartView,
        view: Ballot::from_parts(Era::new(7), View::new(9)),
        slot: Slot(u64::MAX),
    };
    let bytes = encode(&header);

    for cut in 0..bytes.len() {
        let prefix = &bytes[..cut];
        match Header::unpack_from(prefix) {
            Err(UnpackError::Incomplete { needed }) => {
                assert!(
                    needed > prefix.len(),
                    "needed ({needed}) must exceed the prefix length ({cut}); it is a \
                     total requirement, not a shortfall"
                );
                assert!(
                    needed <= bytes.len(),
                    "needed ({needed}) must not exceed the true encoded length"
                );
            }
            other => panic!("prefix of length {cut} must be Incomplete, got {other:?}"),
        }
    }
}

/// The same property for the opaque-bytes primitive, whose length is data-dependent:
/// truncation inside the four-byte prefix and truncation inside the payload must both
/// report `Incomplete`.
#[test]
fn every_prefix_of_opaque_bytes_is_incomplete() {
    for payload_len in [0usize, 1, 2, 17, 255, 256, 300] {
        let payload: Vec<u8> = (0..payload_len)
            .map(|i| u8::try_from(i % 251).unwrap())
            .collect();
        let mut bytes = vec![0u8; uvr::wire::opaque_packed_len(&payload)];
        uvr::wire::pack_opaque_into(&payload, &mut bytes).expect("exactly sized");

        for cut in 0..bytes.len() {
            let prefix = &bytes[..cut];
            let mut cursor = UnpackCursor::new(prefix);
            match cursor.opaque() {
                Err(UnpackError::Incomplete { needed }) => {
                    assert!(
                        needed > prefix.len(),
                        "payload_len {payload_len}, cut {cut}: needed {needed} must exceed \
                         the prefix length"
                    );
                }
                other => {
                    panic!("payload_len {payload_len}, cut {cut} must be Incomplete, got {other:?}")
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 6. Adversarial input is total
// ---------------------------------------------------------------------------

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2048))]

    /// Totality is the headline property of this module. Arbitrary bytes must produce
    /// `Ok` or `Err`, never a panic, in release as well as debug, which is why
    /// `cargo test --release` is a required gate for this file. An overflow that only
    /// `debug_assert` catches is a production bug that the test suite hid.
    #[test]
    fn arbitrary_bytes_never_panic(bytes in prop::collection::vec(any::<u8>(), 0..400)) {
        let _ = Header::unpack_from(&bytes);
        let _ = Tag::unpack_from(&bytes);
        let _ = Ballot::unpack_from(&bytes);
        let _ = OperationId::unpack_from(&bytes);
        let _ = bool::unpack_from(&bytes);

        // Drive the cursor directly, in a sequence that mixes widths, so a length
        // prefix read at an arbitrary offset is exercised too.
        let mut cursor = UnpackCursor::new(&bytes);
        let _ = cursor.u8();
        let _ = cursor.bool();
        let _ = cursor.opaque();
        let _ = cursor.u128();
        let _ = cursor.u64();
        let _ = cursor.u32();
        let _ = cursor.finish();
    }
}

// ---------------------------------------------------------------------------
// 7. `Malformed` cases
// ---------------------------------------------------------------------------

/// Zero is reserved, so an all-zero buffer is not a message. Without the reservation a
/// zeroed page, a zero-filled scratch buffer, or a padded datagram would decode as the
/// lowest-numbered tag, and the codec would have no way to tell a message from an absence.
#[test]
fn tag_zero_is_reserved() {
    let bytes = [0u8; 4];
    assert_eq!(
        Tag::unpack_from(&bytes),
        Err(UnpackError::Malformed(Malformed::UnknownTag(0)))
    );

    let zeroed = [0u8; Header::LEN];
    assert_eq!(
        Header::unpack_from(&zeroed),
        Err(UnpackError::Malformed(Malformed::UnknownTag(0))),
        "an all-zero header must not be a valid message"
    );
}

/// Every discriminant outside the allocated space is an unknown tag, reported with the
/// offending value so a host can log what it dropped.
#[test]
fn unknown_tags_are_rejected() {
    for candidate in [0u32, 1, 11, 12, 18, 100, u32::MAX] {
        let bytes = candidate.to_be_bytes();
        assert_eq!(
            Tag::unpack_from(&bytes),
            Err(UnpackError::Malformed(Malformed::UnknownTag(candidate))),
            "discriminant {candidate} must be unknown"
        );
    }
}

/// `bool` is `0x00` or `0x01` and nothing else. A permissive "non-zero is true" reading
/// would make two distinct byte strings decode to the same message, which breaks any
/// later argument that a message has a canonical encoding.
#[test]
fn non_canonical_bool_is_out_of_domain() {
    assert_eq!(bool::unpack_from(&[0x00]), Ok(false));
    assert_eq!(bool::unpack_from(&[0x01]), Ok(true));
    for byte in 2u8..=255 {
        assert_eq!(
            bool::unpack_from(&[byte]),
            Err(UnpackError::Malformed(Malformed::OutOfDomain)),
            "byte {byte:#04x} is not a bool"
        );
    }
}

/// The `LengthPrefixOverflow` / `Incomplete` boundary.
///
/// Rule: a declared length is `Incomplete` whenever the total byte count it implies is
/// *representable*, and `LengthPrefixOverflow` only when it is not, that is, when
/// `cursor_offset + declared_len` overflows `usize`. A prefix that merely exceeds the
/// bytes currently in hand is unsatisfied, not impossible, because the host may still
/// be reassembling; telling it "malformed" would make it drop a peer over a fragment
/// boundary. A prefix whose implied total cannot be expressed as a `usize` can never be
/// satisfied by any input on this machine, so it is malformed.
///
/// On a 64-bit target a `u32` prefix can never overflow a `usize`, so the overflow arm
/// is unreachable there and the boundary is exercised by the `Incomplete` side; the arm
/// exists because a 32-bit target reaches it and because the check must not be an
/// unchecked add.
#[test]
fn length_prefix_boundary() {
    // Declared 8, supplied 7: unsatisfied, so Incomplete with the total requirement.
    let mut bytes = 8u32.to_be_bytes().to_vec();
    bytes.extend_from_slice(&[0u8; 7]);
    let mut cursor = UnpackCursor::new(&bytes);
    assert_eq!(
        cursor.opaque(),
        Err(UnpackError::Incomplete { needed: 12 }),
        "a prefix larger than the bytes in hand is Incomplete, not Malformed"
    );

    // Declared 8, supplied 8: satisfied exactly.
    let mut bytes = 8u32.to_be_bytes().to_vec();
    bytes.extend_from_slice(&[0xABu8; 8]);
    let mut cursor = UnpackCursor::new(&bytes);
    assert_eq!(cursor.opaque(), Ok(&[0xABu8; 8][..]));
    assert_eq!(cursor.finish(), Ok(()));

    // u32::MAX declared with nothing supplied: still merely unsatisfied on a 64-bit
    // target, and the arithmetic must not overflow while computing `needed`.
    let bytes = u32::MAX.to_be_bytes();
    let mut cursor = UnpackCursor::new(&bytes);
    let overflow_is_reachable = usize::BITS < 36;
    match cursor.opaque() {
        Err(UnpackError::Incomplete { needed }) => {
            assert!(needed > bytes.len());
            assert!(
                !overflow_is_reachable,
                "a target too narrow to express the total must report the overflow"
            );
        }
        Err(UnpackError::Malformed(Malformed::LengthPrefixOverflow)) => {
            // Only reachable where `usize` is too narrow to express the implied total.
            assert!(
                overflow_is_reachable,
                "on a target where the total is representable the prefix is merely \
                 unsatisfied, not impossible"
            );
        }
        other => panic!("expected Incomplete or LengthPrefixOverflow, got {other:?}"),
    }
}

/// A message with trailing garbage is not a message. `unpack_from` calls `finish()`, so
/// the surplus is reported with its count rather than silently ignored, a decoder that
/// ignores a suffix cannot detect a framing bug in the host's reassembly.
#[test]
fn trailing_bytes_are_rejected() {
    let header = Header {
        tag: Tag::Commit,
        view: Ballot::INITIAL,
        slot: Slot::NONE,
    };
    let mut bytes = encode(&header);
    bytes.extend_from_slice(&[0xFF, 0xFF, 0xFF]);

    assert_eq!(
        Header::unpack_from(&bytes),
        Err(UnpackError::Malformed(Malformed::TrailingBytes {
            unread: 3
        }))
    );
}

// ---------------------------------------------------------------------------
// 8. No partial write
// ---------------------------------------------------------------------------

/// [`uvr::wire::PackWriter::new`] performs the single bounds check, so a short buffer is refused
/// before any byte is written. A host reusing a scratch buffer across a
/// budget-exceeded retry relies on this: if a failed attempt could scribble a prefix,
/// the host would have to zero the buffer between attempts, which is exactly the cost
/// W5 is trying to keep out of the core.
#[test]
fn pack_into_makes_no_partial_write() {
    let header = Header {
        tag: Tag::DoViewChange,
        view: Ballot::from_parts(Era::new(1), View::new(2)),
        slot: Slot(3),
    };
    let needed = header.packed_len();

    for provided in 0..needed {
        let mut buf = vec![0xAAu8; needed];
        let outcome = header.pack_into(&mut buf[..provided]);
        assert_eq!(
            outcome,
            Err(PackError::BufferTooSmall { needed, provided }),
            "a {provided}-byte buffer must be refused with the size required"
        );
        assert!(
            buf.iter().all(|&b| b == 0xAA),
            "a refused pack must not touch the buffer"
        );
    }

    // And the exactly-sized buffer succeeds.
    let mut buf = vec![0xAAu8; needed];
    assert_eq!(header.pack_into(&mut buf), Ok(needed));
    assert_ne!(buf, vec![0xAAu8; needed]);
}

// ---------------------------------------------------------------------------
// 9. W5 mechanical gate
// ---------------------------------------------------------------------------

/// The forbidden names. `MTU` is matched case-sensitively and as an identifier fragment,
/// which is why the scan strips comments first: W5's own rationale has to be allowed to
/// *say* the words it forbids, or the decision could not be documented in the module
/// that implements it.
const FORBIDDEN: [&str; 4] = ["MAX_DATAGRAM", "65507", "1500", "MTU"];

/// Removes `//`-style comments, so the gate reads code and not prose.
///
/// Crude on purpose: it does not understand `//` inside a string literal or a block
/// comment. Both would only cause a false *failure*, never a false pass, and this crate
/// controls its own sources.
fn code_only(source: &str) -> String {
    source
        .lines()
        .map(|line| match line.find("//") {
            Some(at) => &line[..at],
            None => line,
        })
        .collect::<Vec<&str>>()
        .join("\n")
}

/// Makes the absence of a datagram-size constant a property the build enforces.
///
/// W5 says the core owns no packetization decision. That is easy to state and easy to
/// erode: one `const MAX_DATAGRAM` added for a plausible local reason and the core is
/// silently making a transport decision on behalf of a host it has never met. A grep is
/// a blunt instrument and it is the right one, because the property being asserted is
/// the absence of a name rather than the behaviour of a function.
#[test]
fn no_source_file_names_a_datagram_size() {
    let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut checked = 0usize;

    let entries = std::fs::read_dir(&src).expect("src/ must be readable");
    for entry in entries {
        let path = entry.expect("directory entry must be readable").path();
        if path.extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        let source = std::fs::read_to_string(&path).expect("source file must be readable");
        let code = code_only(&source);
        for needle in FORBIDDEN {
            assert!(
                !code.contains(needle),
                "{}: contains `{needle}`; the core owns no packetization decision (W5)",
                path.display()
            );
        }
        checked += 1;
    }

    assert!(
        checked >= 10,
        "expected to scan the whole module set, scanned only {checked} files"
    );
}

// ---------------------------------------------------------------------------
// 10. `Tag` exhaustiveness
// ---------------------------------------------------------------------------

/// A wildcard-free `match` over every variant. Adding a fourteenth tag without deciding
/// its discriminant and its round trip is a compile error here, which is the point of
/// the test: the wire numbering is not something a later change may extend by accident.
#[test]
fn tag_match_is_exhaustive_and_discriminants_are_pinned() {
    for tag in ALL_TAGS {
        let discriminant: u32 = match tag {
            Tag::Prepare => 2,
            Tag::PrepareOk => 3,
            Tag::Commit => 4,
            Tag::StartViewChange => 5,
            Tag::DoViewChange => 6,
            Tag::StartView => 7,
            Tag::PlannedViewChange => 8,
            Tag::GetState => 9,
            Tag::NewState => 10,
            Tag::Reincarnation => 13,
            Tag::Fuse => 14,
            Tag::FuseOk => 15,
            Tag::CommitBatch => 16,
            Tag::GossipRequest => 17,
        };
        assert_eq!(
            tag.as_u32(),
            discriminant,
            "{tag:?} must encode as {discriminant}"
        );
        assert_eq!(
            Tag::from_u32(discriminant),
            Some(tag),
            "discriminant {discriminant} must decode to {tag:?}"
        );
        assert_eq!(encode(&tag), discriminant.to_be_bytes().to_vec());
    }

    // The whole numbering, including both boundaries of the reserved space.
    // Discriminants 1, 11 and 12 belonged to the retired recovery-exchange
    // tags and the retired client-datagram tags (B2: client traffic is a
    // host concern, never a core datagram); they stay reserved, reuse
    // would collide with deployments that still carry the old numbering on
    // a wire.
    for candidate in 2u32..=10 {
        let tag = Tag::from_u32(candidate).expect("2..=10 are all tags");
        assert_eq!(tag.as_u32(), candidate);
    }
    assert_eq!(
        Tag::from_u32(13),
        Some(Tag::Reincarnation),
        "13 is the reincarnation tag"
    );
    for candidate in 14u32..=17 {
        let tag = Tag::from_u32(candidate).expect("14..=17 are all tags");
        assert_eq!(tag.as_u32(), candidate);
    }
    assert_eq!(Tag::from_u32(0), None, "0 is reserved, not a tag");
    assert_eq!(Tag::from_u32(1), None, "1 is retired, not a tag");
    assert_eq!(Tag::from_u32(11), None, "11 is retired, not a tag");
    assert_eq!(Tag::from_u32(12), None, "12 is retired, not a tag");

    // `PlannedViewChange` is a distinct tag rather than a flag on `StartViewChange`
    // (§8.7.7 step 4). Distinct discriminants are the mechanical expression of that.
    assert_ne!(
        Tag::PlannedViewChange.as_u32(),
        Tag::StartViewChange.as_u32()
    );
}

// ---------------------------------------------------------------------------
// 11. Fuse bodies (`docs/uvr-fuse.md`, decision W6)
// ---------------------------------------------------------------------------

/// The header of a [`uvr::wire::Tag::Fuse`] whose batch begins at `first_slot`.
fn fuse_header(first_slot: Slot) -> Header {
    Header {
        tag: Tag::Fuse,
        view: Ballot::from_parts(Era::new(1), View::new(0)),
        slot: first_slot,
    }
}

/// The representative op set for round-trip coverage: every
/// membership-command shape the codec must carry one slot at a time.
fn representative_ops() -> Vec<SystemOperation> {
    vec![
        SystemOperation::Join {
            system: uvr::ids::HostId::new(6).expect("non-zero"),
            node: NodeId(5),
            position: 2,
        },
        SystemOperation::Increment(NodeId(5)),
        SystemOperation::Decrement(NodeId(5)),
        SystemOperation::Double,
        SystemOperation::Halve,
        SystemOperation::Leave(NodeId(5)),
    ]
}

/// Byte-for-byte golden vector of a two-op [`uvr::wire::Tag::Fuse`] at `first_slot = 42`.
///
/// The header is the unchanged 20-byte W1 header with `Fuse = 14`; the body is
/// the discriminant byte, a `u32` count, then the packed operations in batch
/// order. No range encodings: count, then the things, one slot at a time.
#[test]
fn fuse_golden_vector() {
    let message = Message {
        header: fuse_header(Slot(42)),
        body: Body::Fuse {
            ops: vec![SystemOperation::Double, SystemOperation::Halve],
        },
    };

    let bytes = encode(&message);

    let expected = vec![
        // tag: Fuse = 14
        0x00, 0x00, 0x00, 0x0e, //
        // era, view (W1 header order)
        0x00, 0x00, 0x00, 0x01, //
        0x00, 0x00, 0x00, 0x00, //
        // first_slot
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x2a, //
        // body discriminant: Fuse = 14
        0x0e, //
        // count
        0x00, 0x00, 0x00, 0x02, //
        // Double = 5, Halve = 6, in batch order
        0x05, 0x06,
    ];
    assert_eq!(
        bytes.len(),
        27,
        "20-byte header, 1-byte discriminant, 4-byte count, one byte per slot-free op"
    );
    assert_eq!(bytes, expected);
    assert_eq!(Message::unpack_from(&bytes), Ok(message));
}

/// The representative op set round-trips through the whole [`uvr::message::Message`], header
/// included: decoding is the identity, and the header slot carries
/// `first_slot` unchanged.
#[test]
fn fuse_round_trip_representative_ops() {
    let message = Message {
        header: fuse_header(Slot(7)),
        body: Body::Fuse {
            ops: representative_ops(),
        },
    };
    let bytes = encode(&message);
    assert_eq!(Message::unpack_from(&bytes), Ok(message));

    // And one op at a time is what the body carries: no range encodings.
    if let Body::Fuse { ops } = &Message::unpack_from(&bytes)
        .expect("a self-produced encoding must decode")
        .body
    {
        assert_eq!(ops, &representative_ops());
    } else {
        panic!("decoded body must be Fuse");
    }
}

/// [`uvr::wire::Tag::FuseOk`] and [`uvr::wire::Tag::CommitBatch`] round-trip their per-slot lists in batch order.
#[test]
fn fuseok_and_commitbatch_round_trip() {
    let fuseok = Message {
        header: Header {
            tag: Tag::FuseOk,
            view: Ballot::from_parts(Era::new(1), View::new(0)),
            slot: Slot(12),
        },
        body: Body::FuseOk {
            acks: vec![Slot(7), Slot(8), Slot(9)],
        },
    };
    let commit_batch = Message {
        header: Header {
            tag: Tag::CommitBatch,
            view: Ballot::from_parts(Era::new(1), View::new(0)),
            slot: Slot(12),
        },
        body: Body::CommitBatch {
            committed: vec![Slot(7), Slot(8), Slot(9)],
        },
    };

    for message in [fuseok, commit_batch] {
        let bytes = encode(&message);
        assert_eq!(
            Message::unpack_from(&bytes),
            Ok(message),
            "round trip must be the identity"
        );
    }
}

/// A zero-count envelope is meaningless (`docs/uvr-fuse.md` §1): a batch
/// names its operations, and naming none is not a batch. Decode of count 0 is
/// `Malformed` for all three fuse bodies.
#[test]
fn fuse_zero_count_is_malformed() {
    for tag in [Tag::Fuse, Tag::FuseOk, Tag::CommitBatch] {
        let header = Header {
            tag,
            view: Ballot::INITIAL,
            slot: Slot(3),
        };
        let mut bytes = encode(&header);
        // Body: discriminant (the tag number, a u8), then count 0.
        bytes.push(u8::try_from(tag.as_u32()).expect("fuse discriminants fit in a u8"));
        bytes.extend_from_slice(&0u32.to_be_bytes());

        assert_eq!(
            Message::unpack_from(&bytes),
            Err(UnpackError::Malformed(Malformed::OutOfDomain)),
            "count 0 must be malformed for {tag:?}"
        );
    }
}

/// A count that disagrees with the payload the envelope actually carries is
/// refused, not guessed at. A count below the ops present leaves trailing
/// bytes (`Malformed`); a count above them runs off the end (`Incomplete`,
/// the established distinction of this codec, group 5: a fragment may still be
/// arriving, so a short supply is unsatisfied, not garbage). Neither decode
/// accepts a mismatched envelope.
#[test]
fn fuse_count_mismatch_is_refused() {
    let message = Message {
        header: fuse_header(Slot(7)),
        body: Body::Fuse {
            ops: vec![SystemOperation::Double, SystemOperation::Halve],
        },
    };
    let bytes = encode(&message);

    // The count field sits at header (20) + body discriminant (1).
    let at = Header::LEN + 1;

    // Count 1, two ops on the wire: trailing bytes, malformed.
    let mut short = bytes.clone();
    short[at..at + 4].copy_from_slice(&1u32.to_be_bytes());
    assert_eq!(
        Message::unpack_from(&short),
        Err(UnpackError::Malformed(Malformed::TrailingBytes {
            unread: 1
        })),
        "a count below the ops present must be refused, never trimmed"
    );

    // Count 3, two ops on the wire: the third op is unsatisfied.
    let mut long = bytes;
    long[at..at + 4].copy_from_slice(&3u32.to_be_bytes());
    match Message::unpack_from(&long) {
        Err(UnpackError::Incomplete { needed }) => {
            assert!(needed > long.len(), "needed is a total requirement");
        }
        other => panic!("a count above the ops present must be refused, got {other:?}"),
    }
}

/// A `SystemOperation` discriminant outside the alphabet is `Malformed`
/// (`OutOfDomain`), so a fuse envelope cannot smuggle an unnamed command past
/// the codec. The nomination is inside the alphabet (discriminant 10), so the
/// refused set begins at 11.
#[test]
fn fuse_unknown_op_discriminant_is_malformed() {
    for op_byte in [0u8, 11, 255] {
        let mut bytes = encode(&Message {
            header: fuse_header(Slot(7)),
            body: Body::Fuse {
                ops: vec![SystemOperation::Double],
            },
        });
        // The first op's discriminant sits at header (20) + body discriminant
        // (1) + count (4).
        bytes[Header::LEN + 5] = op_byte;

        assert_eq!(
            Message::unpack_from(&bytes),
            Err(UnpackError::Malformed(Malformed::OutOfDomain)),
            "op discriminant {op_byte} is outside the alphabet"
        );
    }
}

/// The cache-line-scale claim (`docs/uvr-fuse.md` §2): a full-cluster
/// reconfiguration is at most seven operations, and the whole envelope,
/// header included, travels well under a nominal 1300-byte payload. The
/// codec carries no size constant (W5); this is a property of the encoded
/// shape, checked here rather than assumed.
#[test]
fn fuse_full_cluster_shape_is_well_under_the_payload_budget() {
    let ops: Vec<SystemOperation> = (0..7)
        .map(|i| SystemOperation::Join {
            system: HostId::new(u128::try_from(i).expect("seven systems fit a host id") + 1)
                .expect("non-zero"),
            node: NodeId(u128::try_from(i + 1).expect("seven members fit a u32")),
            position: u32::try_from(i).expect("seven positions fit a u32"),
        })
        .collect();

    let message = Message {
        header: fuse_header(Slot(100)),
        body: Body::Fuse { ops },
    };

    // `encode` asserts packed_len() equals the bytes written (W3), so the
    // comparison below is against the exact encoded size.
    let bytes = encode(&message);
    assert_eq!(
        Message::unpack_from(&bytes),
        Ok(message),
        "round trip must be the identity"
    );
    assert!(
        bytes.len() < 1300,
        "a full-cluster fuse of {} bytes must stay well under the \
         nominal 1300-byte payload",
        bytes.len()
    );
}

// ---------------------------------------------------------------------------
// 13. Host identity width, satanic set, and the body golden vectors
// ---------------------------------------------------------------------------
//
// [`uvr::ids::HostId`] is 128 bits on the wire: sixteen big-endian bytes, the width
// of the ratified type law and of the [`uvr::ids::NodeId`] identity beside it. The
// byte-level claims below are golden vectors, not round trips, because a round
// trip passes when the encoder and the decoder share a mistake; only a literal
// catches an endianness, a width or a field-order change. Every vector uses
// asymmetric, interlocking byte values (no `0x00`/`0xFF` runs, no repeated
// words) so a transposed, truncated or sign-extended field cannot round-trip
// green by accident.

/// The shared golden header ballot and slot: asymmetric bytes, distinct in
/// every field, so the header's own order stays pinned in every body vector.
const GOLDEN_HEADER: (Ballot, Slot) = (
    Ballot::from_parts(Era::new(0x0102_0304), View::new(0x0506_0708)),
    Slot(0x090a_0b0c_0d0e_0f10),
);

/// A [`uvr::message::Message`] with the golden header and the given tag and body.
fn golden_message(tag: Tag, body: Body) -> Message {
    let (view, slot) = GOLDEN_HEADER;
    Message {
        header: Header { tag, view, slot },
        body,
    }
}

/// The 20 golden header bytes, as a literal, so each body vector below can
/// state the whole datagram without a helper that would have to be trusted.
const GOLDEN_HEADER_BYTES: [u8; 20] = [
    0x00, 0x00, 0x00, 0x00, // tag, per vector
    0x01, 0x02, 0x03, 0x04, // era
    0x05, 0x06, 0x07, 0x08, // view
    0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, // slot
];

/// A host identifier of sixteen asymmetric interlocking bytes.
fn golden_host_id() -> HostId {
    HostId::new(0x0102_0304_0506_0708_090a_0b0c_0d0e_0f10).expect("the golden value is non-zero")
}

/// The host identifier's wire shape is pinned: sixteen bytes, big-endian, the
/// value's own bytes in order. A little-endian codec, a truncating codec or a
/// padded codec fails here, not at some later peer.
#[test]
fn host_id_golden_vector() {
    assert_eq!(HostId::WIRE_LEN, 16, "the type pins the wire width");
    assert_eq!(
        encode(&golden_host_id()),
        vec![
            0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, //
            0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10,
        ],
        "HostId is 16 bytes, big-endian, in value order"
    );
    assert_eq!(golden_host_id().packed_len(), 16);
}

/// [`NodeId`] round-trips at full width in this suite. The 192 audit's last
/// open wire gap: the identity seat drew only u32-derived values here, with
/// the extremes forced in other files. The domain boundaries now travel
/// through the same sixteen-byte codec the golden vectors pin byte-exactly,
/// so a truncating or sign-extending codec fails on `u128::MAX` rather than
/// passing on small draws.
#[test]
fn node_id_full_width_round_trips_domain_bounds() {
    round_trip(NodeId(u128::MAX));
    round_trip(NodeId(0));
    round_trip(NodeId(1));
    round_trip(NodeId(0x8000_0000_0000_0000_0000_0000_0000_0000));
}

/// The satanic set over the host-identity seat: every value class that caught
/// a real bug in the width-upgrade trail (all-ones, DEADBEEF x4, the
/// 0xAAAA/0x5555 pair, the sign-extension MSB pair, the domain boundaries).
/// Byte-exact comparison against `to_be_bytes`, never value equality alone:
/// value equality passes a codec that agrees with itself about a wrong
/// endianness, and the whole point of the set is to catch the codec that
/// disagrees with the specification.
#[test]
fn host_id_satanic_set_is_byte_exact() {
    let satanic: [u128; 7] = [
        u128::MAX,                                 // all ones
        0xdead_beef_dead_beef_dead_beef_dead_beef, // DEADBEEF x4
        0xaaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa, // alternating seat word
        0x5555_5555_5555_5555_5555_5555_5555_5555, // its complement
        0x8000_0000_0000_0000_0000_0000_0000_0000, // MSB set, sign-extension probe
        0x8000_0000_0000_0000_0000_0000_0000_0001, // the MSB pair's neighbour
        1,                                         // domain min; u128::MAX above is the domain max
    ];
    for value in satanic {
        let id = HostId::new(value).expect("every satanic value is non-zero");
        let bytes = encode(&id);
        assert_eq!(
            bytes.len(),
            HostId::WIRE_LEN,
            "width is pinned, not derived"
        );
        assert_eq!(
            bytes,
            value.to_be_bytes().to_vec(),
            "byte-exact, big-endian, for {value:#034x}"
        );
        assert_eq!(HostId::unpack_from(&bytes), Ok(id), "and it decodes back");
    }
}

/// Zero is refused at the wire level, not only at the constructor: sixteen
/// zero bytes are `OutOfDomain`, because `HostId` is non-zero by type and a
/// decoder that accepted zero here would hand the core an uninitialised
/// marker dressed as a host identifier.
#[test]
fn host_id_zero_is_out_of_domain() {
    assert_eq!(
        HostId::unpack_from(&[0u8; 16]),
        Err(UnpackError::Malformed(Malformed::OutOfDomain)),
        "zero names no host"
    );
    // Fifteen bytes is a short supply, not garbage: the reservation is the
    // full sixteen.
    assert_eq!(
        HostId::unpack_from(&[0u8; 15]),
        Err(UnpackError::Incomplete { needed: 16 }),
        "a truncated identifier is Incomplete with the total requirement"
    );
}

/// [`Body::Prepare`]: the entry, then the piggybacked frontier. The entry's own
/// slot, era, payload discriminant, identity words, length prefix and bytes
/// are each stated, so a field-order swap inside the entry cannot survive.
#[test]
fn prepare_golden_vector() {
    let message = golden_message(
        Tag::Prepare,
        Body::Prepare {
            entry: LogEntry {
                slot: Slot(0x1112_1314_1516_1718),
                era: Era::new(0x191a_1b1c),
                payload: Payload::Operation {
                    id: OperationId {
                        msb: 0x2021_2223_2425_2627,
                        lsb: 0x2829_2a2b_2c2d_2e2f,
                    },
                    payload: Box::new([0x30, 0x31, 0x32]),
                },
            },
            committed: Slot(0x3334_3536_3738_393a),
        },
    );

    let mut expected = GOLDEN_HEADER_BYTES.to_vec();
    expected[0..4].copy_from_slice(&Tag::Prepare.as_u32().to_be_bytes());
    expected.extend_from_slice(&[
        // body discriminant: Prepare = 2
        0x02, //
        // entry slot
        0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, //
        // entry era
        0x19, 0x1a, 0x1b, 0x1c, //
        // payload discriminant: operation = 1
        0x01, //
        // operation identity, msb then lsb
        0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, //
        0x28, 0x29, 0x2a, 0x2b, 0x2c, 0x2d, 0x2e, 0x2f, //
        // opaque length 3, then the bytes
        0x00, 0x00, 0x00, 0x03, //
        0x30, 0x31, 0x32, //
        // piggybacked committed frontier
        0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a,
    ]);

    let bytes = encode(&message);
    assert_eq!(
        message.packed_len(),
        65,
        "20 header + 1 + 35 entry + 8 frontier"
    );
    assert_eq!(bytes.len(), 65);
    assert_eq!(bytes, expected, "byte-exact, field order pinned");
    assert_eq!(Message::unpack_from(&bytes), Ok(message));
}

/// [`Body::DoViewChange`]: the retained [`Ballot`] is nested inside the body,
/// and its bytes must be exactly the pair the header would carry (W1's one
/// field order). The era proof carries a [`SystemOperation::Join`], so the
/// host-identity seat inside a nested operation is byte-pinned at full width
/// too.
#[test]
fn do_view_change_golden_vector() {
    let message = golden_message(
        Tag::DoViewChange,
        Body::DoViewChange {
            retained: Ballot::from_parts(Era::new(0x2122_2324), View::new(0x2526_2728)),
            accepted: Slot(0x3132_3334_3536_3738),
            committed: Slot(0x393a_3b3c_3d3e_3f40),
            suffix: vec![LogEntry {
                slot: Slot(0x4142_4344_4546_4748),
                era: Era::new(0x494a_4b4c),
                payload: Payload::Operation {
                    id: OperationId {
                        msb: 0x5051_5253_5455_5657,
                        lsb: 0x5859_5a5b_5c5d_5e5f,
                    },
                    payload: Box::new([0x60, 0x61]),
                },
            }],
            evidence: EvidenceKind::Ordinary,
            era_proof: EraProof {
                op: SystemOperation::Join {
                    system: HostId::new(0xaaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa)
                        .expect("the satanic system is non-zero"),
                    node: NodeId(0x5555_5555_5555_5555_5555_5555_5555_5555),
                    position: 0x6263_6465,
                },
                committed_at: Slot(0x6667_6869_6a6b_6c6d),
            },
        },
    );

    let mut expected = GOLDEN_HEADER_BYTES.to_vec();
    expected[0..4].copy_from_slice(&Tag::DoViewChange.as_u32().to_be_bytes());
    expected.extend_from_slice(&[
        // body discriminant: DoViewChange = 6
        0x06, //
        // retained ballot, era then view, the W1 order
        0x21, 0x22, 0x23, 0x24, //
        0x25, 0x26, 0x27, 0x28, //
        // accepted, committed
        0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, //
        0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, //
        // suffix: one entry
        0x00, 0x00, 0x00, 0x01, //
        0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, //
        0x49, 0x4a, 0x4b, 0x4c, //
        0x01, //
        0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, //
        0x58, 0x59, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, //
        0x00, 0x00, 0x00, 0x02, //
        0x60, 0x61, //
        // evidence: Ordinary = 1
        0x01, //
        // era proof: Join = 7, then system (16B), node (16B), position
        0x07, //
        0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, //
        0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, //
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, //
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, //
        0x62, 0x63, 0x64, 0x65, //
        // committed_at
        0x66, 0x67, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d,
    ]);

    let bytes = encode(&message);
    assert_eq!(
        message.packed_len(),
        130,
        "20 header + 1 + 8 + 16 + 4 + 35 + 1 + 1 + 36"
    );
    assert_eq!(bytes.len(), 130);
    assert_eq!(bytes, expected, "byte-exact, field order pinned");
    assert_eq!(Message::unpack_from(&bytes), Ok(message));

    // The nested Ballot is byte-identical to the pair a header would carry.
    let nested = encode(&Ballot::from_parts(
        Era::new(0x2122_2324),
        View::new(0x2526_2728),
    ));
    assert_eq!(
        &bytes[21..29],
        &nested,
        "the retained ballot is the W1 pair"
    );
}

/// [`Body::StartView`]: the installed suffix, frontiers and era proof, one
/// entry carrying a [`SystemOperation`] payload so both payload kinds have a
/// byte-pinned home.
#[test]
fn start_view_golden_vector() {
    let message = golden_message(
        Tag::StartView,
        Body::StartView {
            suffix: vec![LogEntry {
                slot: Slot(0x7172_7374_7576_7778),
                era: Era::new(0x797a_7b7c),
                payload: Payload::System(SystemOperation::Double),
            }],
            accepted: Slot(0x8182_8384_8586_8788),
            committed: Slot(0x898a_8b8c_8d8e_8f90),
            era_proof: EraProof {
                op: SystemOperation::Void,
                committed_at: Slot(0x9192_9394_9596_9798),
            },
        },
    );

    let mut expected = GOLDEN_HEADER_BYTES.to_vec();
    expected[0..4].copy_from_slice(&Tag::StartView.as_u32().to_be_bytes());
    expected.extend_from_slice(&[
        // body discriminant: StartView = 7
        0x07, //
        // suffix: one system entry
        0x00, 0x00, 0x00, 0x01, //
        0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, //
        0x79, 0x7a, 0x7b, 0x7c, //
        0x02, // payload: system
        0x05, // Double = 5
        // accepted, committed
        0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, //
        0x89, 0x8a, 0x8b, 0x8c, 0x8d, 0x8e, 0x8f, 0x90, //
        // era proof: Void = 1, committed_at
        0x01, //
        0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98,
    ]);

    let bytes = encode(&message);
    assert_eq!(message.packed_len(), 64, "20 header + 1 + 4 + 14 + 16 + 9");
    assert_eq!(bytes.len(), 64);
    assert_eq!(bytes, expected, "byte-exact, field order pinned");
    assert_eq!(Message::unpack_from(&bytes), Ok(message));
}

/// [`Body::NewState`]: the chunk's entries, the cursor, the frontier and the
/// `more` byte, in that order, with the bool pinned canonical.
#[test]
fn new_state_golden_vector() {
    let message = golden_message(
        Tag::NewState,
        Body::NewState {
            entries: vec![LogEntry {
                slot: Slot(0xa1a2_a3a4_a5a6_a7a8),
                era: Era::new(0xa9aa_abac),
                payload: Payload::Operation {
                    id: OperationId {
                        msb: 0xb0b1_b2b3_b4b5_b6b7,
                        lsb: 0xb8b9_babb_bcbd_bebf,
                    },
                    payload: Box::new([0xc0, 0xc1, 0xc2, 0xc3]),
                },
            }],
            through: Slot(0xd1d2_d3d4_d5d6_d7d8),
            committed: Slot(0xd9da_dbdc_ddde_dfe0),
            more: true,
        },
    );

    let mut expected = GOLDEN_HEADER_BYTES.to_vec();
    expected[0..4].copy_from_slice(&Tag::NewState.as_u32().to_be_bytes());
    expected.extend_from_slice(&[
        // body discriminant: NewState = 10
        0x0a, //
        // entries: one operation entry
        0x00, 0x00, 0x00, 0x01, //
        0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, //
        0xa9, 0xaa, 0xab, 0xac, //
        0x01, //
        0xb0, 0xb1, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, //
        0xb8, 0xb9, 0xba, 0xbb, 0xbc, 0xbd, 0xbe, 0xbf, //
        0x00, 0x00, 0x00, 0x04, //
        0xc0, 0xc1, 0xc2, 0xc3, //
        // through, committed, more
        0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, //
        0xd9, 0xda, 0xdb, 0xdc, 0xdd, 0xde, 0xdf, 0xe0, //
        0x01,
    ]);

    let bytes = encode(&message);
    assert_eq!(
        message.packed_len(),
        79,
        "20 header + 1 + 4 + 37 + 8 + 8 + 1"
    );
    assert_eq!(bytes.len(), 79);
    assert_eq!(bytes, expected, "byte-exact, field order pinned");
    assert_eq!(Message::unpack_from(&bytes), Ok(message));
}

/// [`Body::Reincarnation`]: the host identifier at full width, the optional
/// past identity, the fresh identity and the two frontiers, in that order.
#[test]
fn reincarnation_golden_vector() {
    let message = golden_message(
        Tag::Reincarnation,
        Body::Reincarnation {
            system: golden_host_id(),
            old: Some(NodeId(0x5555_5555_5555_5555_5555_5555_5555_5555)),
            new: NodeId(0x1234_5678_9abc_def0_fedc_ba98_7654_3210),
            committed: Slot(0xf1f2_f3f4_f5f6_f7f8),
            prepared: Slot(0xf9fa_fbfc_fdfe_ff01),
        },
    );

    let mut expected = GOLDEN_HEADER_BYTES.to_vec();
    expected[0..4].copy_from_slice(&Tag::Reincarnation.as_u32().to_be_bytes());
    expected.extend_from_slice(&[
        // body discriminant: Reincarnation = 13
        0x0d, //
        // the host identifier, sixteen bytes big-endian
        0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, //
        0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, //
        // has-old = true, then the past identity
        0x01, //
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, //
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, //
        // the fresh identity
        0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, //
        0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32, 0x10, //
        // past-life frontiers
        0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, //
        0xf9, 0xfa, 0xfb, 0xfc, 0xfd, 0xfe, 0xff, 0x01,
    ]);

    let bytes = encode(&message);
    assert_eq!(
        message.packed_len(),
        86,
        "20 header + 1 + 16 + 1 + 16 + 16 + 16"
    );
    assert_eq!(bytes.len(), 86);
    assert_eq!(bytes, expected, "byte-exact, field order pinned");
    assert_eq!(Message::unpack_from(&bytes), Ok(message));
}

/// The 0xAAAA/0x5555 pair in BOTH assignments: the host-identifier seat and
/// the past-identity seat are adjacent sixteen-byte fields, and a decoder that
/// transposes them still round-trips. Encoding each assignment and comparing
/// bytes pins which seat is which; a swap cannot pass.
#[test]
fn reincarnation_identity_seats_hold_both_assignments() {
    let aaa = HostId::new(0xaaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa)
        .expect("the satanic value is non-zero");
    let five = NodeId(0x5555_5555_5555_5555_5555_5555_5555_5555);

    let first = golden_message(
        Tag::Reincarnation,
        Body::Reincarnation {
            system: aaa,
            old: Some(five),
            new: NodeId(1),
            committed: Slot(1),
            prepared: Slot(1),
        },
    );
    let second = golden_message(
        Tag::Reincarnation,
        Body::Reincarnation {
            system: HostId::new(0x5555_5555_5555_5555_5555_5555_5555_5555)
                .expect("the complement is non-zero"),
            old: Some(NodeId(0xaaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa)),
            new: NodeId(1),
            committed: Slot(1),
            prepared: Slot(1),
        },
    );

    let first_bytes = encode(&first);
    let second_bytes = encode(&second);

    // The system seat sits at header (20) + discriminant (1).
    assert_eq!(&first_bytes[21..37], &[0xaa; 16], "AAAA is the system seat");
    assert_eq!(&first_bytes[38..54], &[0x55; 16], "5555 is the old seat");
    assert_eq!(&second_bytes[21..37], &[0x55; 16], "and the swap lands too");
    assert_eq!(&second_bytes[38..54], &[0xaa; 16]);

    assert_eq!(Message::unpack_from(&first_bytes), Ok(first));
    assert_eq!(Message::unpack_from(&second_bytes), Ok(second));
}

/// [`Body::GossipRequest`]: the two frontiers, prepared then committed, and
/// nothing else.
#[test]
fn gossip_request_golden_vector() {
    let message = golden_message(
        Tag::GossipRequest,
        Body::GossipRequest {
            prepared: Slot(0x0e0f_1011_1213_1415),
            committed: Slot(0x1617_1819_1a1b_1c1d),
        },
    );

    let mut expected = GOLDEN_HEADER_BYTES.to_vec();
    expected[0..4].copy_from_slice(&Tag::GossipRequest.as_u32().to_be_bytes());
    expected.extend_from_slice(&[
        // body discriminant: GossipRequest = 17
        0x11, //
        // prepared, then committed
        0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, //
        0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d,
    ]);

    let bytes = encode(&message);
    assert_eq!(message.packed_len(), 37, "20 header + 1 + 8 + 8");
    assert_eq!(bytes.len(), 37);
    assert_eq!(bytes, expected, "byte-exact, field order pinned");
    assert_eq!(Message::unpack_from(&bytes), Ok(message));
}

/// A zero host identifier inside a body is refused exactly as the bare value
/// is: the seat is non-zero by type, and a body that smuggled zero past the
/// codec would hand the core an uninitialised marker as a durable name.
#[test]
fn reincarnation_with_a_zero_host_id_is_refused() {
    let message = golden_message(
        Tag::Reincarnation,
        Body::Reincarnation {
            system: golden_host_id(),
            old: None,
            new: NodeId(1),
            committed: Slot(1),
            prepared: Slot(1),
        },
    );
    let mut bytes = encode(&message);
    // The system seat sits at header (20) + discriminant (1).
    bytes[21..37].fill(0x00);

    assert_eq!(
        Message::unpack_from(&bytes),
        Err(UnpackError::Malformed(Malformed::OutOfDomain)),
        "a zeroed system seat must be refused, never defaulted"
    );
}

/// Every proper prefix of every golden body is `Incomplete`: a fragment may
/// still be arriving, so a short supply is unsatisfied, not garbage (W5's
/// distinction, exercised on each new body shape).
#[test]
fn every_prefix_of_every_golden_body_is_incomplete() {
    let goldens: Vec<Message> = vec![
        golden_message(
            Tag::Prepare,
            Body::Prepare {
                entry: LogEntry {
                    slot: Slot(0x1112_1314_1516_1718),
                    era: Era::new(0x191a_1b1c),
                    payload: Payload::Operation {
                        id: OperationId {
                            msb: 0x2021_2223_2425_2627,
                            lsb: 0x2829_2a2b_2c2d_2e2f,
                        },
                        payload: Box::new([0x30, 0x31, 0x32]),
                    },
                },
                committed: Slot(0x3334_3536_3738_393a),
            },
        ),
        golden_message(
            Tag::DoViewChange,
            Body::DoViewChange {
                retained: Ballot::from_parts(Era::new(0x2122_2324), View::new(0x2526_2728)),
                accepted: Slot(0x3132_3334_3536_3738),
                committed: Slot(0x393a_3b3c_3d3e_3f40),
                suffix: vec![LogEntry {
                    slot: Slot(0x4142_4344_4546_4748),
                    era: Era::new(0x494a_4b4c),
                    payload: Payload::Operation {
                        id: OperationId {
                            msb: 0x5051_5253_5455_5657,
                            lsb: 0x5859_5a5b_5c5d_5e5f,
                        },
                        payload: Box::new([0x60, 0x61]),
                    },
                }],
                evidence: EvidenceKind::Ordinary,
                era_proof: EraProof {
                    op: SystemOperation::Join {
                        system: HostId::new(0xaaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa)
                            .expect("the satanic system is non-zero"),
                        node: NodeId(0x5555_5555_5555_5555_5555_5555_5555_5555),
                        position: 0x6263_6465,
                    },
                    committed_at: Slot(0x6667_6869_6a6b_6c6d),
                },
            },
        ),
        golden_message(
            Tag::StartView,
            Body::StartView {
                suffix: vec![LogEntry {
                    slot: Slot(0x7172_7374_7576_7778),
                    era: Era::new(0x797a_7b7c),
                    payload: Payload::System(SystemOperation::Double),
                }],
                accepted: Slot(0x8182_8384_8586_8788),
                committed: Slot(0x898a_8b8c_8d8e_8f90),
                era_proof: EraProof {
                    op: SystemOperation::Void,
                    committed_at: Slot(0x9192_9394_9596_9798),
                },
            },
        ),
        golden_message(
            Tag::NewState,
            Body::NewState {
                entries: vec![LogEntry {
                    slot: Slot(0xa1a2_a3a4_a5a6_a7a8),
                    era: Era::new(0xa9aa_abac),
                    payload: Payload::Operation {
                        id: OperationId {
                            msb: 0xb0b1_b2b3_b4b5_b6b7,
                            lsb: 0xb8b9_babb_bcbd_bebf,
                        },
                        payload: Box::new([0xc0, 0xc1, 0xc2, 0xc3]),
                    },
                }],
                through: Slot(0xd1d2_d3d4_d5d6_d7d8),
                committed: Slot(0xd9da_dbdc_ddde_dfe0),
                more: true,
            },
        ),
        golden_message(
            Tag::Reincarnation,
            Body::Reincarnation {
                system: golden_host_id(),
                old: Some(NodeId(0x5555_5555_5555_5555_5555_5555_5555_5555)),
                new: NodeId(0x1234_5678_9abc_def0_fedc_ba98_7654_3210),
                committed: Slot(0xf1f2_f3f4_f5f6_f7f8),
                prepared: Slot(0xf9fa_fbfc_fdfe_ff01),
            },
        ),
        golden_message(
            Tag::GossipRequest,
            Body::GossipRequest {
                prepared: Slot(0x0e0f_1011_1213_1415),
                committed: Slot(0x1617_1819_1a1b_1c1d),
            },
        ),
    ];

    for message in &goldens {
        let bytes = encode(message);
        for cut in 0..bytes.len() {
            let prefix = &bytes[..cut];
            match Message::unpack_from(prefix) {
                Err(UnpackError::Incomplete { needed }) => {
                    assert!(
                        needed > prefix.len(),
                        "{:?}: needed ({needed}) must exceed the prefix length ({cut})",
                        message.header.tag
                    );
                    assert!(
                        needed <= bytes.len(),
                        "{:?}: needed ({needed}) must not exceed the encoded length",
                        message.header.tag
                    );
                }
                other => panic!(
                    "{:?}: prefix of length {cut} must be Incomplete, got {other:?}",
                    message.header.tag
                ),
            }
        }
    }
}

/// A golden body with trailing garbage is refused with the count: a decoder
/// that ignored a suffix cannot detect a framing bug in the host's reassembly.
#[test]
fn golden_bodies_refuse_trailing_bytes() {
    let message = golden_message(
        Tag::GossipRequest,
        Body::GossipRequest {
            prepared: Slot(0x0e0f_1011_1213_1415),
            committed: Slot(0x1617_1819_1a1b_1c1d),
        },
    );
    let mut bytes = encode(&message);
    bytes.push(0xa5);

    assert_eq!(
        Message::unpack_from(&bytes),
        Err(UnpackError::Malformed(Malformed::TrailingBytes {
            unread: 1
        })),
        "a message with a suffix is not a message"
    );
}

// ---------------------------------------------------------------------------
// 12. serde round trip
// ---------------------------------------------------------------------------

/// Serde is for hosts that want their own encoding and for the debug bridge; it is never
/// on the datagram path (W3). The round trip is asserted so that the two encoders cannot
/// drift into disagreeing about which fields exist or in what order.
///
/// The format is `serde_json`, a `[dev-dependencies]` entry. It is deliberately *not*
/// reachable from `[dependencies]` without the `maelstrom` feature: what W3 protects is a
/// consumer's dependency set, and a dev-dependency is build-time tooling for `cargo test`
/// that no downstream crate resolves. Asserting against a real format keeps this test
/// about our derives; a hand-rolled `Serializer` would test serde.
#[cfg(feature = "serde")]
#[test]
fn serde_round_trip_header() {
    let header = Header {
        tag: Tag::PlannedViewChange,
        view: Ballot::from_parts(Era::new(4), View::new(11)),
        slot: Slot(1234),
    };

    let json = serde_json::to_string(&header).expect("Header must serialize");

    // The exact string, not a parsed `Value`: serde_json emits struct fields in
    // declaration order, so the literal pins the field set *and* the order, whereas a
    // `Value` comparison would sort the keys and lose the ordering assertion. `Tag` is a
    // fieldless enum, so it travels as its variant name; `Ballot` nests rather than
    // flattening, because it is a struct field and not `#[serde(flatten)]`.
    assert_eq!(
        json, r#"{"tag":"PlannedViewChange","view":{"era":4,"view":11},"slot":1234}"#,
        "serde must visit tag, view (era then view), slot in the W1 header order"
    );

    let back: Header = serde_json::from_str(&json).expect("Header must deserialize");
    assert_eq!(back, header, "round trip must be the identity");
}

/// The `ids` newtypes carry the same feature-gated derives, so a host imposing its own
/// encoding gets the whole identity surface rather than only the header.
#[cfg(feature = "serde")]
#[test]
fn serde_round_trip_ids() {
    fn assert_round_trip<T>(value: T)
    where
        T: serde::Serialize + serde::de::DeserializeOwned + PartialEq + core::fmt::Debug,
    {
        let json = serde_json::to_string(&value).expect("must serialize");
        let back: T = serde_json::from_str(&json).expect("must deserialize");
        assert_eq!(back, value, "round trip must be the identity: {json}");
    }

    assert_round_trip(NodeId(7));
    assert_round_trip(Era::new(3));
    assert_round_trip(View::new(9));
    assert_round_trip(Slot(u64::MAX));
    assert_round_trip(uvr::ids::Tick(1_000_000));
    assert_round_trip(OperationId {
        msb: u64::MAX,
        lsb: u64::MAX,
    });
    assert_round_trip(OperationId { msb: 0, lsb: 42 });
    assert_round_trip(Ballot::from_parts(Era::new(1), View::new(2)));

    for tag in ALL_TAGS {
        assert_round_trip(tag);
    }
}

/// The binary-to-JSON debug bridge renders a datagram captured off the *binary* path,
/// which is the whole point: a JSON-native debug path would exercise the wrong codec
/// and prove nothing about the encoding that shipped.
#[cfg(feature = "maelstrom")]
#[test]
fn unpack_to_json_renders_a_binary_header() {
    let header = Header {
        tag: Tag::PlannedViewChange,
        view: Ballot::from_parts(Era::new(2), View::new(5)),
        slot: Slot(77),
    };
    let bytes = encode(&header);

    let rendered = uvr::wire::unpack_to_json::<Header>(&bytes).expect("must render");
    assert!(
        rendered.contains("PlannedViewChange"),
        "rendered: {rendered}"
    );
    assert!(rendered.contains("77"), "rendered: {rendered}");

    assert!(
        uvr::wire::unpack_to_json::<Header>(&[0u8; 4]).is_err(),
        "a short buffer must not render"
    );
}
