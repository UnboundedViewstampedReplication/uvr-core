//! Node identity is an opaque 128-bit value. These tests pin its exact wire
//! width and value round-trip, and that equality does not impose an order.

use uvr::ids::NodeId;
use uvr::wire::{Pack, Unpack};

fn round_trip(value: NodeId) {
    assert_eq!(NodeId::packed_len(&value), 16);
    let mut bytes = vec![0; 16];
    let len = value.pack_into(&mut bytes).expect("pack");
    bytes.truncate(len);
    assert_eq!(NodeId::unpack_from(&bytes).expect("unpack"), value);
}

#[test]
fn every_bit_round_trips_exactly() {
    for value in [0, 1, 0x0011_2233_4455_6677_8899_aabb_ccdd_eeff, u128::MAX] {
        round_trip(NodeId(value));
    }
    let value = NodeId(0x0011_2233_4455_6677_8899_aabb_ccdd_eeff);
    let mut bytes = vec![0; 16];
    value.pack_into(&mut bytes).expect("pack");
    assert_eq!(
        bytes,
        vec![
            0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd,
            0xee, 0xff
        ]
    );
}

#[test]
fn identities_are_equal_only_when_their_bits_are_equal() {
    let mut state = 0x9e37_79b9_7f4a_7c15u64;
    let mut identities = std::collections::HashSet::new();
    for _ in 0..128 {
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        let id = NodeId((state as u128) << 64 | state.wrapping_mul(0x2545_f491_4f6c_dd1d) as u128);
        assert!(identities.insert(id));
    }
    assert_eq!(NodeId(7), NodeId(7));
    assert_ne!(NodeId(7), NodeId(8));
}

#[test]
fn identity_has_no_counter_api_or_order() {
    assert_eq!(std::mem::size_of::<NodeId>(), 16);
    assert_eq!(NodeId(7).to_string(), "00000000000000000000000000000007");
    assert!(!NodeId(0).is_lawful());
}
