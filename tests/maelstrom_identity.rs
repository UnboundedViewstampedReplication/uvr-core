//! The host transport's identity map over its public surface, the tests
//! the record contract moved out of `src/maelstrom-host/mod.rs`.
#![cfg(feature = "maelstrom")]

use std::collections::HashMap;
use uvr::ids::NodeId;
use uvr::maelstrom_host::Identity;

/// The identity map the host holds after a reincarnation wave: every
/// seat's first life is known from init, and a seat that died and
/// returned keeps its superseded lives beside its current one. The
/// Maelstrom name is fixed across reincarnations while the core
/// identity changes (`docs/uvr-io-obligations.md`, the boot-gate
/// chapter §5), so the transport must resolve every life a seat has
/// held to that seat's one name: a core effect addressed to a
/// superseded life is routed to the same process, never dropped as an
/// identity outside the roster.
#[test]
fn every_life_a_seat_has_held_resolves_to_its_one_name() {
    let members = vec!["n0".to_owned(), "n1".to_owned(), "n2".to_owned()];
    let mut identity = Identity {
        roster: members.clone(),
        current: HashMap::new(),
        systems: members
            .iter()
            .enumerate()
            .map(|(index, name)| (name.clone(), Identity::system(index)))
            .collect(),
        known: HashMap::new(),
    };
    for (index, name) in members.iter().enumerate() {
        let first = Identity::genesis(&members, index);
        identity.known.insert(first, Identity::system(index));
        identity.current.insert(name.clone(), first);
    }
    // n2's seat dies and returns twice: each announcement remaps the
    // name to the newest life (the `Reincarnation` arm of
    // `NodeRunner::on_peer`), and the superseded lives stay known.
    let first_life = Identity::genesis(&members, 2);
    let first_bump = NodeId(0x1111);
    let second_bump = NodeId(0x2222);
    for bump in [first_bump, second_bump] {
        identity.known.insert(bump, Identity::system(2));
        assert!(
            identity.remap("n2", Identity::system(2), bump),
            "an announcement names the sender's own seat"
        );
    }
    for (life, id) in [
        ("first", first_life),
        ("superseded", first_bump),
        ("current", second_bump),
    ] {
        assert_eq!(
            identity.string_of(id),
            Some("n2"),
            "the {life} life of n2's seat routes to the name n2"
        );
    }
    // An identity no roster seat has ever held stays outside the
    // roster's reach: the transport drops it loudly.
    assert_eq!(identity.string_of(NodeId(0xdead)), None);
}
