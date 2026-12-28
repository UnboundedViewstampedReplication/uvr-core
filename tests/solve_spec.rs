//! The solver's spec, written clean-room against the alphabet's law.
//!
//! The alphabet is `Increment`, `Decrement`, `Double`, `Halve`, `Join`,
//! `Leave`, `Nominate`; legality is `Configuration::apply`'s; the search is
//! exhaustive; the fold computes the era and view per slot and emits only
//! establishing steps. The host drives the leader-preserving era transitions.

use uvr::configuration::Member;
use uvr::configuration::{Configuration, INIT_SLOT, SystemOperation};
use uvr::ids::{Era, NodeId, Slot, View};
use uvr::solve::{self, Step};

/// A lawful identity: host id in the high half, the first life.
fn node(system: u128) -> NodeId {
    NodeId(system)
}

/// A configuration built through the public fold: init at weight 1, then the
/// alphabet adjusts each member to its named weight.
fn configuration(members: &[(u128, u32)]) -> Configuration {
    let order: Vec<Member> = members
        .iter()
        .map(|(system, weight)| Member {
            system: uvr::ids::HostId::new(*system).expect("non-zero"),
            node: node(*system),
            weight: uvr::configuration::Weight(*weight),
        })
        .collect();
    let mut built = Configuration::void()
        .apply(&SystemOperation::Init { order }, INIT_SLOT)
        .expect("the init is legal");
    for (system, weight) in members {
        let node = node(*system);
        loop {
            let have = built.weight_of(node).expect("the member exists").0;
            if have == *weight {
                break;
            }
            let op = if have < *weight {
                SystemOperation::Increment(node)
            } else {
                SystemOperation::Decrement(node)
            };
            built = built.apply(&op, Slot(0)).expect("the adjustment is legal");
        }
    }
    built
}

/// The path is sound: every op applies legally in order and the result is the
/// target's shape. The fold has exactly one establishing step per path
/// operation, advances the era at each, and emits no nomination or view jump.
fn assert_legal_path(current: &Configuration, target: &Configuration) -> Vec<Step> {
    let path = solve::solve(current, target).expect("a legal path exists");
    let mut walking = current.clone();
    for op in &path {
        walking = walking.apply(op, Slot(0)).expect("every step is legal");
    }
    let shape = |c: &Configuration| -> Vec<(u128, u32)> {
        c.order().iter().map(|m| (m.node.0, m.weight.0)).collect()
    };
    assert_eq!(
        shape(&walking),
        shape(target),
        "the path reaches the target"
    );
    let steps = solve::fold(&path, current, (Era::new(1), View::new(0), Slot(10)))
        .expect("the fold accepts a legal path");
    assert_eq!(steps.len(), path.len(), "one step per path operation");
    let mut before = current.clone();
    let mut slot = Slot(10);
    for (op, step) in path.iter().zip(&steps) {
        slot = slot.next().expect("the test slot space is sufficient");
        assert_eq!(step.slot, slot, "every step occupies the next slot");
        assert_eq!(step.ops, vec![op.clone()], "the step is its path operation");
        assert_eq!(step.view, View::new(0), "the fold emits no view jump");
        assert_eq!(
            step.era,
            before
                .era()
                .next()
                .expect("the test era space is sufficient")
        );
        before = before
            .apply(&step.payload(), step.slot)
            .expect("the establishing payload is legal");
    }
    steps
}

#[test]
fn three_members_gain_two_and_reach_five() {
    let steps = assert_legal_path(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        &configuration(&[(1, 1), (2, 1), (3, 1), (4, 1), (5, 1)]),
    );
    assert!(!steps.is_empty());
}

#[test]
fn five_members_shed_two_and_reach_three() {
    let steps = assert_legal_path(
        &configuration(&[(1, 1), (2, 1), (3, 1), (4, 1), (5, 1)]),
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
    );
    assert!(!steps.is_empty());
}

#[test]
fn a_member_is_replaced_in_place() {
    let steps = assert_legal_path(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        &configuration(&[(1, 1), (2, 1), (4, 1)]),
    );
    assert!(!steps.is_empty());
}

#[test]
fn fold_emits_only_the_establishing_step() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let steps = solve::fold(
        &[SystemOperation::Increment(node(1))],
        &current,
        (Era::new(1), View::new(0), Slot(10)),
    )
    .expect("the path folds");

    assert_eq!(
        steps,
        vec![Step {
            slot: Slot(11),
            era: Era::new(2),
            view: View::new(0),
            ops: vec![SystemOperation::Increment(node(1))],
        }]
    );
}

#[test]
fn a_standalone_nominate_takes_its_own_slot_without_establishing_an_era() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let steps = solve::fold(
        &[SystemOperation::Nominate {
            from: View::new(0),
            offset: 3,
        }],
        &current,
        (Era::new(1), View::new(0), Slot(10)),
    )
    .expect("the nomination folds");

    assert_eq!(
        steps,
        vec![Step {
            slot: Slot(11),
            era: Era::new(1),
            view: View::new(3),
            ops: vec![SystemOperation::Nominate {
                from: View::new(0),
                offset: 3,
            }],
        }]
    );
}

#[test]
fn a_nominate_between_establishing_steps_leaves_the_era_running() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let steps = solve::fold(
        &[
            SystemOperation::Increment(node(1)),
            SystemOperation::Nominate {
                from: View::new(0),
                offset: 1,
            },
            SystemOperation::Increment(node(2)),
        ],
        &current,
        (Era::new(1), View::new(0), Slot(10)),
    )
    .expect("the path folds");

    assert_eq!(
        steps,
        vec![
            Step {
                slot: Slot(11),
                era: Era::new(2),
                view: View::new(0),
                ops: vec![SystemOperation::Increment(node(1))],
            },
            Step {
                slot: Slot(12),
                era: Era::new(2),
                view: View::new(1),
                ops: vec![SystemOperation::Nominate {
                    from: View::new(0),
                    offset: 1,
                }],
            },
            Step {
                slot: Slot(13),
                era: Era::new(3),
                view: View::new(1),
                ops: vec![SystemOperation::Increment(node(2))],
            },
        ]
    );
}

#[test]
fn the_fold_returns_none_for_a_zero_offset_nomination() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let refused = solve::fold(
        &[SystemOperation::Nominate {
            from: View::new(0),
            offset: 0,
        }],
        &current,
        (Era::new(1), View::new(0), Slot(10)),
    );
    assert_eq!(refused, None, "the offset is strictly positive");
}

#[test]
fn a_weight_raise_solves() {
    let steps = assert_legal_path(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        &configuration(&[(1, 2), (2, 1), (3, 1)]),
    );
    assert_eq!(steps.len(), 1, "one unit edit");
}

#[test]
fn scaling_is_one_establishing_step_without_a_nomination() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let steps = solve::fold(
        &[SystemOperation::Double],
        &current,
        (Era::new(1), View::new(0), Slot(10)),
    )
    .expect("Double folds");
    assert_eq!(
        steps,
        vec![Step {
            slot: Slot(11),
            era: Era::new(2),
            view: View::new(0),
            ops: vec![SystemOperation::Double],
        }]
    );
}

#[test]
fn a_weight_above_the_domain_is_unrepresentable() {
    let config = configuration(&[(1, 2), (2, 1), (3, 1)]);
    let refused = config.apply(&SystemOperation::Increment(node(1)), Slot(0));
    assert!(
        refused.is_err(),
        "the domain is {{0, 1, 2}}: the fold refuses"
    );
}

#[test]
fn a_singleton_target_is_unreachable() {
    let path = solve::solve(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        &configuration(&[(1, 1)]),
    );
    assert_eq!(path, None, "the cluster never drops below two members");
}

#[test]
fn the_exhaustive_grid_over_three_members_is_sound() {
    let weights = [1u32, 2u32];
    for a in weights {
        for b in weights {
            for c in weights {
                let current = configuration(&[(1, a), (2, b), (3, c)]);
                for d in weights {
                    for e in weights {
                        for f in weights {
                            let target = configuration(&[(1, d), (2, e), (3, f)]);
                            assert_legal_path(&current, &target);
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn the_exhaustive_grid_over_five_members_is_sound() {
    let configurations: Vec<Configuration> = (0..32)
        .map(|bits| {
            let members: Vec<(u128, u32)> = (1..=5)
                .map(|system| (system, 1 + ((bits >> (system - 1)) & 1)))
                .collect();
            configuration(&members)
        })
        .collect();
    for current in &configurations {
        for target in &configurations {
            assert_legal_path(current, target);
        }
    }
}
