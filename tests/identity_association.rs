use uvr::configuration::{Configuration, INIT_SLOT, Member, SystemOperation, VOID_SLOT, Weight};
use uvr::ids::{NodeId, SystemId};
use uvr::message::{Body, Message};
use uvr::wire::{Header, Pack, Tag, Unpack};

fn system(value: u16) -> SystemId {
    SystemId::new(value).expect("a non-zero system identifier is lawful")
}

fn identity(value: u128) -> NodeId {
    NodeId(value)
}

fn round_trip<T: Pack + Unpack + PartialEq + std::fmt::Debug>(value: &T) {
    let mut bytes = vec![0; value.packed_len()];
    let len = value.pack_into(&mut bytes).expect("pack");
    bytes.truncate(len);
    assert_eq!(&T::unpack_from(&bytes).expect("unpack"), value);
}

fn genesis(order: Vec<NodeId>) -> Configuration {
    Configuration::void()
        .apply(&SystemOperation::Void, VOID_SLOT)
        .expect("void")
        .apply(
            &SystemOperation::Init {
                order: order
                    .iter()
                    .enumerate()
                    .map(|(i, &node)| Member {
                        system: system(u16::try_from(i + 21).expect("fits")),
                        node,
                        weight: Weight(1),
                    })
                    .collect(),
            },
            INIT_SLOT,
        )
        .expect("genesis")
}

#[test]
fn identities_are_exactly_128_bits_and_pack_exactly() {
    assert_eq!(std::mem::size_of::<NodeId>(), 16);
    assert_eq!(
        NodeId::packed_len(&identity(0x0011_2233_4455_6677_8899_aabb_ccdd_eeff)),
        16
    );
    let mut bytes = vec![0; 16];
    identity(0x0011_2233_4455_6677_8899_aabb_ccdd_eeff)
        .pack_into(&mut bytes)
        .expect("pack");
    assert_eq!(
        bytes,
        vec![
            0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd,
            0xee, 0xff
        ]
    );
    round_trip(&identity(0x0011_2233_4455_6677_8899_aabb_ccdd_eeff));
    round_trip(&identity(0));
    round_trip(&identity(u128::MAX));
}

#[test]
fn random_identities_are_distinct_and_equality_is_not_order() {
    let mut state = 0x9e37_79b9_7f4a_7c15u64;
    let mut draw = || {
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        (state.wrapping_mul(0x2545_f491_4f6c_dd1d) as u128) << 64
            | (state.wrapping_mul(0x9e37_79b9_7f4a_7c15) as u128)
    };
    let mut identities = std::collections::HashSet::new();
    for _ in 0..128 {
        let id = NodeId(draw());
        assert!(identities.insert(id));
    }
    assert_eq!(NodeId(7), NodeId(7));
    assert_ne!(NodeId(7), NodeId(8));
}

#[test]
fn genesis_and_live_join_replicate_system_to_identity_associations() {
    let first = identity(0x1111_1111_1111_1111_1111_1111_1111_1111);
    let second = identity(0x2222_2222_2222_2222_2222_2222_2222_2222);
    let joining = identity(0x3333_3333_3333_3333_3333_3333_3333_3333);
    let mut config = genesis(vec![first, second]);
    assert_eq!(config.identity_for_system(system(21)), Some(first));
    assert_eq!(config.identity_for_system(system(22)), Some(second));
    config = config
        .apply(
            &SystemOperation::Join {
                node: joining,
                system: system(23),
                position: 2,
            },
            uvr::ids::Slot(3),
        )
        .expect("live join");
    assert_eq!(config.identity_for_system(system(23)), Some(joining));
    assert_eq!(config.order()[2].system, system(23));
    let snapshot = config.to_snapshot();
    let restored = snapshot.inflate().expect("snapshot inflates");
    assert_eq!(restored.identity_for_system(system(21)), Some(first));
    assert_eq!(restored.identity_for_system(system(22)), Some(second));
    assert_eq!(restored.identity_for_system(system(23)), Some(joining));
    for member in &snapshot.order {
        round_trip(member);
    }
}

#[test]
fn reincarnation_round_trips_system_and_optional_old_identity() {
    let old = identity(0xaaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa_aaaa);
    let new = identity(0xbbbb_bbbb_bbbb_bbbb_bbbb_bbbb_bbbb_bbbb);
    for old in [Some(old), None] {
        let message = Message {
            header: Header {
                tag: Tag::Reincarnation,
                view: uvr::ids::Ballot {
                    era: uvr::ids::Era(1),
                    view: uvr::ids::View(0),
                },
                slot: uvr::ids::Slot::NONE,
            },
            body: Body::Reincarnation {
                system: system(7),
                old,
                new,
                committed: uvr::ids::Slot(9),
                prepared: uvr::ids::Slot(11),
            },
        };
        round_trip(&message);
        let Body::Reincarnation {
            system: actual_system,
            old: actual_old,
            ..
        } = message.body
        else {
            panic!("reincarnation")
        };
        assert_eq!(actual_system, system(7));
        assert_eq!(actual_old, old);
    }
}
