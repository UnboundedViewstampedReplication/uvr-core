//! The adapter between the production reconfiguration fold and the Verus-proved
//! reducer, exercised through both crates' public interfaces: every operation
//! of the shared subset round-trips unchanged, every refusal is preserved by
//! name, and the operations outside the subset stop under their own name.
//!
//! The domain is closed and small, so the round-trip is exhaustive: every
//! membership shape of three members over the weight domain {0, 1, 2} against
//! every plan of one operation, then every plan of two. A property generator
//! extends the same law to longer plans with joins and leaves.

#![cfg(feature = "c-abi")]

use proptest::prelude::*;
use uvr::configuration::{
    ConfigError, Configuration, INIT_SLOT, MAX_MEMBERS, MAX_WEIGHT, Member, SystemOperation, Weight,
};
use uvr::ids::{Era, HostId, NodeId, Slot, View};
use uvr::solve_adapter::{
    self, Fault, Folded, IdentityTable, Outside, ProvedConfig, ProvedOp, Stop,
};

/// A lawful identity: `NodeId(system)`.
fn node(system: u128) -> NodeId {
    NodeId(system)
}

fn member(system: u128, weight: u32) -> Member {
    Member {
        system: HostId::new(system).expect("non-zero"),
        node: node(system),
        weight: Weight(weight),
    }
}

/// The configuration of a membership shape, built through the public fold:
/// genesis at unit weights, double, then step each member down to its weight.
/// Every intermediate total exceeds the final one, which is at least one, so
/// no decrement is refused.
fn configuration(shape: &[(u128, u32)]) -> Configuration {
    assert!(
        shape.iter().any(|(_, w)| *w > 0),
        "a zero-total shape is outside the domain"
    );
    let order: Vec<Member> = shape.iter().map(|(s, _)| member(*s, 1)).collect();
    let mut built = Configuration::void()
        .apply(&SystemOperation::Init { order }, INIT_SLOT)
        .expect("genesis is legal");
    if shape.iter().all(|(_, w)| *w == 1) {
        return built;
    }
    built = built
        .apply(&SystemOperation::Double, Slot(0))
        .expect("unit weights double");
    for system in shape.iter().map(|(s, _)| *s) {
        let identity = node(system);
        let wanted = shape.iter().find(|(s, _)| *s == system).expect("listed").1;
        while built.weight_of(identity).expect("a member").0 != wanted {
            built = built
                .apply(&SystemOperation::Decrement(identity), Slot(0))
                .expect("stepping down to a positive total is legal");
        }
    }
    built
}

/// The members of a configuration, both identities and the weight.
fn members(c: &Configuration) -> Vec<Member> {
    c.order().to_vec()
}

/// The plan's outcome under production alone: the configuration after the
/// whole plan, or the first refusal by name.
fn production(
    path: &[SystemOperation],
    current: &Configuration,
) -> Result<Configuration, ConfigError> {
    let mut walking = current.clone();
    for op in path {
        walking = walking.apply(op, Slot(0))?;
    }
    Ok(walking)
}

/// Fold the plan through the adapter; a fault is never lawful.
fn adapt(path: &[SystemOperation], current: &Configuration) -> Folded {
    fold_with(&mut IdentityTable::new(), path, current)
}

fn fold_with(
    table: &mut IdentityTable,
    path: &[SystemOperation],
    current: &Configuration,
) -> Folded {
    solve_adapter::fold(table, path, current, (View::new(7), Slot(10)))
        .expect("the two folds agree on the shared subset")
}

/// Every one-operation plan over a membership shape. The joining node is fresh
/// and joins at the end of the sequence.
fn single_operations(shape: &[(u128, u32)]) -> Vec<SystemOperation> {
    let mut ops = Vec::new();
    for system in shape.iter().map(|(s, _)| *s) {
        let identity = node(system);
        ops.push(SystemOperation::Increment(identity));
        ops.push(SystemOperation::Decrement(identity));
        ops.push(SystemOperation::Leave(identity));
    }
    ops.push(SystemOperation::Double);
    ops.push(SystemOperation::Halve);
    ops.push(SystemOperation::Join {
        system: HostId::new(99).expect("non-zero"),
        node: node(99),
        position: shape.len() as u32,
    });
    ops
}

/// Every three-member shape over the weight domain, minus the zero total.
fn shapes() -> Vec<Vec<(u128, u32)>> {
    let mut out = Vec::new();
    for a in 0..=MAX_WEIGHT {
        for b in 0..=MAX_WEIGHT {
            for c in 0..=MAX_WEIGHT {
                if a + b + c > 0 {
                    out.push(vec![(1, a), (2, b), (3, c)]);
                }
            }
        }
    }
    out
}

// ------------------------------------------------------------ round trips

#[test]
fn a_weight_edit_round_trips() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let target = configuration(&[(1, 2), (2, 1), (3, 1)]);
    let path = uvr::solve::solve(&current, &target).expect("a legal path exists");
    assert_eq!(path, vec![SystemOperation::Increment(node(1))]);

    let folded = adapt(&path, &current);
    assert_eq!(folded.stop, None);
    assert_eq!(folded.consumed, 1);
    assert_eq!(members(&folded.config), members(&target));
    assert_eq!(folded.proved.consumed, 1);
    assert!(folded.proved.remaining.is_empty());
    assert_eq!(folded.proved.config.weights, vec![2, 1, 1]);
    // The counters: one establishing slot.
    assert_eq!(folded.era, Era::new(2));
    assert_eq!(folded.view, View::new(7));
    assert_eq!(folded.slot, Slot(11));
}

#[test]
fn an_appending_join_round_trips_with_both_identities() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let path = vec![
        SystemOperation::Join {
            system: HostId::new(4).expect("non-zero"),
            node: node(4),
            position: 3,
        },
        SystemOperation::Increment(node(4)),
    ];
    let reached = production(&path, &current).expect("production applies the plan");
    let members_before = members(&current);

    let mut table = IdentityTable::new();
    let folded = fold_with(&mut table, &path, &current);
    assert_eq!(folded.stop, None);
    assert_eq!(folded.consumed, 2);
    // The whole member, host identifier and identity alike, not just the weight.
    assert_eq!(members(&folded.config)[..3], members_before[..]);
    assert_eq!(members(&folded.config)[3], member(4, 1));
    assert_eq!(folded.config, reached);
    assert_eq!(folded.proved.config.nodes, vec![1, 2, 3, 4]);
    assert_eq!(folded.proved.config.weights, vec![1, 1, 1, 1]);

    // The table holds both identities of every member, one row per seat.
    assert_eq!(
        table.rows(),
        (1..=4)
            .map(|s| (HostId::new(s).expect("non-zero"), node(s)))
            .collect::<Vec<_>>()
    );
    // And the seat is the row's own ordinal, nothing derived from the value.
    assert_eq!(table.rows()[3].1.0, 4);
}

#[test]
fn a_leave_then_rejoin_reuses_the_seat() {
    let current = configuration(&[(1, 1), (2, 0)]);
    let path = vec![
        SystemOperation::Leave(node(2)),
        SystemOperation::Join {
            system: HostId::new(2).expect("non-zero"),
            node: node(2),
            position: 1,
        },
    ];
    let mut table = IdentityTable::new();
    let folded = fold_with(&mut table, &path, &current);
    assert_eq!(folded.stop, None);
    assert_eq!(members(&folded.config), vec![member(1, 1), member(2, 0)]);
    // The departed member's row is kept, and the returning pair reuses it.
    assert_eq!(table.rows().len(), 2);
    assert_eq!(folded.proved.config.nodes, vec![1, 2]);
}

#[test]
fn the_128_bit_identities_cross_by_table_not_by_number() {
    // Two identities that differ only above 64 bits: no `i64` seat
    // distinguishes them, the table's rows do.
    let a = 1u128 << 80;
    let b = 2u128 << 80;
    let host_a = HostId::new(1u128 << 100).expect("non-zero");
    let host_b = HostId::new(2u128 << 100).expect("non-zero");
    assert_eq!(a as u64, b as u64);
    assert_eq!(host_a.get() as u64, host_b.get() as u64);
    let order = vec![
        Member {
            system: host_a,
            node: NodeId(a),
            weight: Weight(1),
        },
        Member {
            system: host_b,
            node: NodeId(b),
            weight: Weight(1),
        },
    ];
    let both = Configuration::void()
        .apply(&SystemOperation::Init { order }, INIT_SLOT)
        .expect("genesis is legal");
    let path = vec![
        SystemOperation::Increment(NodeId(a)),
        SystemOperation::Decrement(NodeId(b)),
    ];

    let mut table = IdentityTable::new();
    let folded = fold_with(&mut table, &path, &both);
    assert_eq!(folded.stop, None);
    let back = members(&folded.config);
    assert_eq!(
        back[0],
        Member {
            system: host_a,
            node: NodeId(a),
            weight: Weight(2)
        }
    );
    assert_eq!(
        back[1],
        Member {
            system: host_b,
            node: NodeId(b),
            weight: Weight(0)
        }
    );
    assert_eq!(
        folded.config,
        production(&path, &both).expect("production applies")
    );
    assert_eq!(table.rows(), vec![(host_a, NodeId(a)), (host_b, NodeId(b))]);
}

// ------------------------------------------------------- exhaustive laws

/// The exhaustive law, for one plan: no fault, and either the whole plan round
/// trips or the fold stops where production stops, under the same name.
fn check_law(shape: &[(u128, u32)], path: &[SystemOperation]) -> Result<(), String> {
    let current = configuration(shape);
    let mut table = IdentityTable::new();
    let folded = solve_adapter::fold(&mut table, path, &current, (View::new(0), Slot(0)))
        .map_err(|fault| format!("fault {fault:?} for {path:?}"))?;
    let label = format!("{path:?} over {shape:?}");
    match (&folded.stop, production(path, &current)) {
        (None, Ok(reached)) => {
            assert_eq!(folded.consumed, path.len(), "{label}");
            assert_eq!(folded.config, reached, "{label}");
            assert_eq!(folded.proved.consumed, path.len(), "{label}");
            assert!(folded.proved.remaining.is_empty(), "{label}");
        }
        (None, Err(error)) => {
            return Err(format!(
                "{label}: folded a plan production refuses with {error:?}"
            ));
        }
        (Some(stop), Ok(_)) => {
            return Err(format!(
                "{label}: stopped at {stop:?} where production folded"
            ));
        }
        (Some(Stop::Shared { at, error }), Err(refused)) => {
            assert_eq!(*error, refused, "{label}");
            assert_eq!(folded.consumed, *at, "{label}");
            // The proved reducer's own remaining tail names the refused
            // operation, unless the operation named an identity that was
            // never a member and was never handed over.
            assert!(folded.proved.remaining.len() <= 1, "{label}");
        }
        (Some(Stop::ProductionOwned { at, error }), Err(refused)) => {
            assert_eq!(*error, refused, "{label}");
            assert_eq!(folded.consumed, *at, "{label}");
            assert_eq!(folded.proved.consumed, *at, "{label}");
            assert!(folded.proved.remaining.is_empty(), "{label}");
        }
        (Some(Stop::Outside { at, .. }), production_result) => {
            // The fold stopped before the operation, under production's
            // configuration at that point; the rest of the plan is production's.
            assert_eq!(folded.consumed, *at, "{label}");
            assert_eq!(
                folded.config,
                production(&path[..*at], &current).expect("applies"),
                "{label}"
            );
            assert_eq!(folded.proved.consumed, *at, "{label}");
            assert!(folded.proved.remaining.is_empty(), "{label}");
            let _ = production_result;
        }
    }
    Ok(())
}

#[test]
fn every_single_operation_of_every_shape_round_trips_or_stops_by_name() {
    let mut checked = 0;
    for shape in shapes() {
        for op in single_operations(&shape) {
            check_law(&shape, &[op]).expect("the law");
            checked += 1;
        }
    }
    assert_eq!(checked, shapes().len() * 12);
}

#[test]
fn every_two_operation_plan_round_trips_or_stops_by_name() {
    let singles: Vec<_> = shapes().iter().map(|s| single_operations(s)).collect();
    let mut checked = 0;
    for (shape, ops) in shapes().iter().zip(&singles) {
        for first in ops {
            for second in ops {
                check_law(shape, &[first.clone(), second.clone()]).expect("the law");
                checked += 1;
            }
        }
    }
    assert_eq!(checked, shapes().len() * 12 * 12);
}

/// A solver path from any shape to any other shape: the solver's own output is
/// inside the shared subset whenever its joins land at the end, and then it
/// round-trips end to end.
#[test]
fn solver_paths_between_shapes_round_trip_when_shared() {
    let all = shapes();
    let mut shared = 0;
    for from in &all {
        for to in &all {
            let Some(path) = uvr::solve::solve(&configuration(from), &configuration(to)) else {
                continue;
            };
            let folded = adapt(&path, &configuration(from));
            let joined = path
                .iter()
                .any(|op| matches!(op, SystemOperation::Join { .. }));
            match folded.stop {
                None => {
                    shared += 1;
                    assert_eq!(members(&folded.config), members(&configuration(to)));
                }
                Some(Stop::Outside {
                    operation: Outside::InteriorJoin { .. },
                    ..
                }) => {
                    assert!(joined, "only an interior join stops a solver path");
                }
                other => panic!("a solver path stopped unexpectedly: {other:?}"),
            }
        }
    }
    assert!(shared > 0);
}

// --------------------------------------------------------- scoped cases

#[test]
fn an_interior_join_is_outside_and_left_to_production() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let target = configuration(&[(1, 1), (4, 1), (2, 1), (3, 1)]);
    let path = uvr::solve::solve(&current, &target).expect("a legal path exists");
    assert_eq!(
        path,
        vec![
            SystemOperation::Join {
                system: HostId::new(4).expect("non-zero"),
                node: node(4),
                position: 1,
            },
            SystemOperation::Increment(node(4)),
        ],
        "production joins at the interior position"
    );
    let mut table = IdentityTable::new();
    let folded = fold_with(&mut table, &path, &current);
    assert_eq!(
        folded.stop,
        Some(Stop::Outside {
            at: 0,
            operation: Outside::InteriorJoin { position: 1 }
        })
    );
    assert_eq!(folded.consumed, 0);
    assert!(table.rows().len() == 3, "the joining pair is never seated");
    assert_eq!(folded.config, current);
    // Production still owns it, interior position preserved.
    assert_eq!(
        members(&production(&path, &current).expect("production applies"))[1],
        member(4, 1)
    );
}

#[test]
fn a_standalone_nomination_is_outside_and_left_to_production() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let path = vec![
        SystemOperation::Increment(node(1)),
        SystemOperation::Nominate {
            from: View::new(0),
            offset: 1,
        },
        SystemOperation::Increment(node(2)),
    ];
    let steps = uvr::solve::fold(&path, &current, (Era::new(1), View::new(0), Slot(10)))
        .expect("the production fold accepts the plan");
    assert_eq!(steps.len(), 3, "every operation occupies its own slot");

    let folded = adapt(&path, &current);
    assert_eq!(
        folded.stop,
        Some(Stop::Outside {
            at: 1,
            operation: Outside::Nomination
        })
    );
    assert_eq!(folded.consumed, 1);
    assert_eq!(
        members(&folded.config),
        members(&production(&path[..1], &current).expect("applies"))
    );
    assert_eq!(folded.era, Era::new(2));
    assert_eq!(folded.slot, Slot(11));
}

/// A departed member returning under a fresh host binds production alone:
/// the seat the table holds is never rebound, and the operations after the
/// rejoin keep folding. The run before the rejoin, the rejoin's own slot,
/// and the run after it stay under production where the table cannot seat
/// the binding, so the fold accepts what production accepts.
#[test]
fn a_rebinding_rejoin_folds_under_production_in_its_own_slot() {
    let current = configuration(&[(1, 1), (2, 1)]);
    let path = vec![
        SystemOperation::Decrement(node(2)),
        SystemOperation::Leave(node(2)),
        SystemOperation::Join {
            system: HostId::new(22).expect("non-zero"),
            node: node(2),
            position: 1,
        },
        SystemOperation::Increment(node(2)),
    ];
    let reached = production(&path, &current).expect("production applies the rejoin");
    let steps = uvr::solve::fold(&path, &current, (Era::new(1), View::new(0), Slot(10)))
        .expect("the fold accepts a member returning under a fresh host");
    assert_eq!(
        steps.len(),
        path.len(),
        "every operation occupies its own slot"
    );
    assert_eq!(
        steps[2].ops,
        vec![path[2].clone()],
        "the rejoin is the fold's third slot"
    );
    assert_eq!(steps[2].slot, Slot(13));
    assert!(
        steps[3].era > steps[2].era,
        "the rejoin's promotion establishes"
    );
    assert_eq!(steps[3].slot, Slot(14));
    assert_eq!(steps[3].view, View::new(0), "the fold emits no view jump");
    assert_eq!(
        members(&reached),
        vec![
            Member {
                system: HostId::new(1).expect("non-zero"),
                node: node(1),
                weight: Weight(1),
            },
            Member {
                system: HostId::new(22).expect("non-zero"),
                node: node(2),
                weight: Weight(1),
            },
        ],
        "the returning member holds the fresh host the rejoin named"
    );
}

#[test]
fn the_total_floor_refusal_is_production_owned_by_name() {
    let singleton = configuration(&[(1, 1)]);
    let refused = production(&[SystemOperation::Decrement(node(1))], &singleton);
    assert_eq!(refused.err(), Some(ConfigError::TotalWouldBeZero));

    let folded = adapt(&[SystemOperation::Decrement(node(1))], &singleton);
    assert_eq!(
        folded.stop,
        Some(Stop::ProductionOwned {
            at: 0,
            error: ConfigError::TotalWouldBeZero
        })
    );
    assert_eq!(folded.consumed, 0);
    // The proved reducer was never asked: its tail is empty and its state the start.
    assert!(folded.proved.remaining.is_empty());
    assert_eq!(folded.config, singleton);
}

#[test]
fn the_membership_cap_refusal_is_production_owned_by_name() {
    let members_list: Vec<(u128, u32)> = (1..=u128::from(MAX_MEMBERS)).map(|s| (s, 1)).collect();
    let capped = configuration(&members_list);
    let op = SystemOperation::Join {
        system: HostId::new(17).expect("non-zero"),
        node: node(17),
        position: MAX_MEMBERS,
    };
    assert_eq!(
        production(std::slice::from_ref(&op), &capped).err(),
        Some(ConfigError::MembershipCapExceeded { cap: MAX_MEMBERS })
    );

    let mut table = IdentityTable::new();
    let folded = fold_with(&mut table, &[op], &capped);
    assert_eq!(
        folded.stop,
        Some(Stop::ProductionOwned {
            at: 0,
            error: ConfigError::MembershipCapExceeded { cap: MAX_MEMBERS }
        })
    );
    assert_eq!(table.rows().len(), MAX_MEMBERS as usize);
    assert_eq!(folded.config, capped);
    assert_eq!(folded.proved.config.nodes.len(), MAX_MEMBERS as usize);
}

#[test]
fn genesis_and_batches_are_outside() {
    let current = configuration(&[(1, 1), (2, 1)]);
    let batch = SystemOperation::Batch(vec![SystemOperation::Increment(node(1))]);
    let folded = adapt(&[SystemOperation::Double, batch.clone()], &current);
    assert_eq!(
        folded.stop,
        Some(Stop::Outside {
            at: 1,
            operation: Outside::Batch
        })
    );
    assert_eq!(folded.consumed, 1);

    let genesis = SystemOperation::Init {
        order: vec![member(9, 1)],
    };
    assert_eq!(
        adapt(&[genesis], &current).stop,
        Some(Stop::Outside {
            at: 0,
            operation: Outside::Genesis
        })
    );
    assert_eq!(
        adapt(&[SystemOperation::Void], &current).stop,
        Some(Stop::Outside {
            at: 0,
            operation: Outside::Genesis
        })
    );
}

#[test]
fn an_uninitialised_receiver_is_production_owned() {
    let void = Configuration::void();
    let folded = adapt(&[SystemOperation::Increment(node(1))], &void);
    assert_eq!(
        folded.stop,
        Some(Stop::ProductionOwned {
            at: 0,
            error: ConfigError::NotInitialised
        })
    );
    assert_eq!(
        production(&[SystemOperation::Increment(node(1))], &void).err(),
        Some(ConfigError::NotInitialised)
    );
}

#[test]
fn every_shared_refusal_keeps_its_name() {
    let two = configuration(&[(1, 1), (2, 1)]);
    let doubled = configuration(&[(1, 2), (2, 1)]);
    let odd = configuration(&[(1, 1), (2, 2)]);
    let learner = configuration(&[(1, 1), (2, 0)]);
    let cases: Vec<(Configuration, SystemOperation)> = vec![
        (two.clone(), SystemOperation::Increment(node(9))),
        (two.clone(), SystemOperation::Decrement(node(9))),
        (two.clone(), SystemOperation::Leave(node(9))),
        (doubled.clone(), SystemOperation::Increment(node(1))),
        (learner.clone(), SystemOperation::Decrement(node(2))),
        (two.clone(), SystemOperation::Leave(node(1))),
        (
            two.clone(),
            SystemOperation::Join {
                system: HostId::new(2).expect("non-zero"),
                node: node(2),
                position: 2,
            },
        ),
        (doubled, SystemOperation::Double),
        (odd, SystemOperation::Halve),
    ];
    let expected = [
        ConfigError::NotAMember(node(9)),
        ConfigError::NotAMember(node(9)),
        ConfigError::NotAMember(node(9)),
        ConfigError::WeightCapExceeded {
            node: node(1),
            cap: MAX_WEIGHT,
        },
        ConfigError::WeightUnderflow(node(2)),
        ConfigError::NonZeroWeight(node(1)),
        ConfigError::DuplicateNode(node(2)),
        ConfigError::WeightCapExceeded {
            node: node(1),
            cap: MAX_WEIGHT,
        },
        ConfigError::OddWeight(node(1)),
    ];
    for ((current, op), name) in cases.into_iter().zip(expected) {
        assert_eq!(
            production(std::slice::from_ref(&op), &current).err(),
            Some(name)
        );
        let folded = adapt(std::slice::from_ref(&op), &current);
        assert_eq!(
            folded.stop,
            Some(Stop::Shared { at: 0, error: name }),
            "{op:?}"
        );
        // The proved reducer refused the same operation itself: its
        // remaining tail is that one operation, unless the operation named an
        // identity that was never a member and was never handed over.
        let unseated = matches!(name, ConfigError::NotAMember(_));
        assert_eq!(
            folded.proved.remaining.len(),
            usize::from(!unseated),
            "{op:?}"
        );
        assert_eq!(folded.config, current, "{op:?}");
    }
    // A shared refusal after applied operations: the refused operation is
    // the proved reducer's whole remaining tail.
    let path = vec![
        SystemOperation::Leave(node(2)),
        SystemOperation::Leave(node(2)),
    ];
    let folded = adapt(&path, &learner);
    assert_eq!(
        folded.stop,
        Some(Stop::Shared {
            at: 1,
            error: ConfigError::NotAMember(node(2)),
        })
    );
    assert_eq!(folded.proved.remaining, vec![ProvedOp::Leave(2)]);
    assert_eq!(folded.consumed, 1);

    // A refusal naming an identity that was never a member, after an applied
    // operation: the reducer consumed the applied one and was never shown
    // the refused one.
    let path = vec![SystemOperation::Double, SystemOperation::Leave(node(9))];
    let folded = adapt(&path, &two);
    assert_eq!(
        folded.stop,
        Some(Stop::Shared {
            at: 1,
            error: ConfigError::NotAMember(node(9)),
        })
    );
    assert_eq!(folded.consumed, 1);
    assert!(folded.proved.remaining.is_empty());
    assert_eq!(
        folded.config,
        production(&path[..1], &two).expect("applies")
    );
}

// ---------------------------------------------------------------- faults

#[test]
fn a_seated_node_cannot_be_rebound_to_another_host() {
    let current = configuration(&[(1, 1), (2, 1)]);
    // Seat the pair, then take node 2 out of the membership.
    let mut table = IdentityTable::new();
    let left = fold_with(
        &mut table,
        &[
            SystemOperation::Decrement(node(2)),
            SystemOperation::Leave(node(2)),
        ],
        &current,
    );
    assert_eq!(left.stop, None);
    // Production accepts the rejoin: the node is no longer a member.
    let rejoin = SystemOperation::Join {
        system: HostId::new(22).expect("non-zero"),
        node: node(2),
        position: 1,
    };
    assert!(production(std::slice::from_ref(&rejoin), &left.config).is_ok());
    // The table refuses to bind the seated identity to a different host.
    let fault = solve_adapter::fold(&mut table, &[rejoin], &left.config, (View::new(0), Slot(0)))
        .expect_err("a rebound identity is a fault");
    assert_eq!(
        fault,
        Fault::IdentityRebound {
            node: node(2),
            seated: HostId::new(2).expect("non-zero"),
            joined: HostId::new(22).expect("non-zero"),
        }
    );
}

#[test]
fn a_proved_configuration_without_seats_is_refused() {
    let table = IdentityTable::new();
    let proved = ProvedConfig {
        nodes: vec![1],
        weights: vec![1],
    };
    assert_eq!(
        table.inflate(&proved, Era::new(1)),
        Err(Fault::Unseated { ordinal: 1 })
    );
    let mut seated = IdentityTable::new();
    let _ = fold_with(&mut seated, &[], &configuration(&[(1, 1)]));
    let zero = ProvedConfig {
        nodes: vec![1],
        weights: vec![0],
    };
    assert_eq!(
        seated.inflate(&zero, Era::new(1)),
        Err(Fault::OutOfDomain(ConfigError::SnapshotZeroTotal {
            era: Era::new(1)
        }))
    );
    let wide = ProvedConfig {
        nodes: vec![1],
        weights: vec![3],
    };
    assert_eq!(
        seated.inflate(&wide, Era::new(1)),
        Err(Fault::WeightOutOfRange {
            ordinal: 1,
            weight: 3
        })
    );
}

#[test]
fn the_slot_width_is_a_fault() {
    let current = configuration(&[(1, 1)]);
    // Both folds apply the operation, and the proved slot counter does not fit
    // the production slot.
    let last_slot = solve_adapter::fold(
        &mut IdentityTable::new(),
        &[SystemOperation::Double],
        &current,
        (View::new(0), Slot(u64::MAX)),
    )
    .expect_err("the slot would wrap");
    assert_eq!(last_slot, Fault::CounterExhausted);
    // The view has no movement in the shared subset, so its width holds.
    let last_view = solve_adapter::fold(
        &mut IdentityTable::new(),
        &[SystemOperation::Double],
        &current,
        (View::new(u32::MAX), Slot(0)),
    )
    .expect("no operation of the subset moves the view");
    assert_eq!(last_view.view, View::new(u32::MAX));
}

// ------------------------------------------------------------- property

prop_compose! {
    /// One planned choice: a membership edit of a listed member, a scaling, or
    /// the join of a fresh pair.
    fn choice()(kind in 0..6u8, member in 0..3usize, fresh in 0..4u128) -> (u8, usize, u128) {
        (kind, member, fresh)
    }
}

/// A plan of choices expanded against the configuration it meets: a join takes
/// the end of the current sequence, the position an append represents.
fn expand(choices: &[(u8, usize, u128)], current: &Configuration) -> Vec<SystemOperation> {
    let mut shadow = current.clone();
    let mut ops = Vec::new();
    for (kind, member, fresh) in choices {
        let listed = shadow.order().get(*member).map(|m| m.node);
        let op = match (*kind, listed) {
            (0, Some(n)) => SystemOperation::Increment(n),
            (1, Some(n)) => SystemOperation::Decrement(n),
            (2, Some(n)) => SystemOperation::Leave(n),
            (3, _) | (5, _) => SystemOperation::Double,
            (4, _) => SystemOperation::Halve,
            _ => SystemOperation::Double,
        };
        let op = if *kind == 5 {
            let system = 100 + fresh;
            SystemOperation::Join {
                system: HostId::new(system).expect("non-zero"),
                node: node(system),
                position: shadow.len(),
            }
        } else {
            op
        };
        if let Ok(next) = shadow.apply(&op, Slot(0)) {
            shadow = next;
        }
        ops.push(op);
    }
    ops
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2000))]

    /// No fault, and the fold ends where production ends, under the same name,
    /// for any plan of shared-subset operations over any three-member shape.
    #[test]
    fn any_plan_of_shared_operations_round_trips_or_stops_by_name(
        shape in prop::collection::vec(0..=MAX_WEIGHT, 3),
        choices in prop::collection::vec(choice(), 0..8),
    ) {
        prop_assume!(shape.iter().any(|w| *w > 0));
        let shape: Vec<(u128, u32)> = shape.into_iter().enumerate().map(|(i, w)| (i as u128 + 1, w)).collect();
        let current = configuration(&shape);
        let path = expand(&choices, &current);
        check_law(&shape, &path).map_err(TestCaseError::fail)?;
    }
}
