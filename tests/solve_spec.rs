//! The solver's spec, written clean-room against the alphabet's law.
//!
//! The alphabet is `Increment`, `Decrement`, `Double`, `Halve`, `Join`,
//! `Leave`, `Nominate`; legality is `Configuration::apply`'s; the search is
//! exhaustive; the fold computes the era and view per slot and emits only
//! establishing steps. The host drives the leader-preserving era transitions.

use uvr::configuration::Member;
use uvr::configuration::{Configuration, INIT_SLOT, SystemOperation};
use uvr::ids::{Era, HostId, NodeId, Slot, View};
use uvr::solve::{self, Step};

/// A lawful identity: host id in the high half, the first life.
fn node(system: u128) -> NodeId {
    NodeId(system)
}

/// A configuration built through the public fold: init at weight 1, then the
/// alphabet adjusts each member to its named weight.
fn configuration(members: &[(u128, u32)]) -> Configuration {
    // Genesis carries the unit weight §8.7.2 fixes for every founding
    // member; `Init` refuses anything else by name. The named weight is
    // reached the supported way, one `Increment` or `Decrement` per unit
    // of difference, and each of those is an establishing operation of
    // its own era — which is why the caller's fold below starts at
    // `current.era()` rather than at era 1.
    let order: Vec<Member> = members
        .iter()
        .map(|(system, _)| Member {
            system: uvr::ids::HostId::new(*system).expect("non-zero"),
            node: node(*system),
            weight: uvr::configuration::Weight(1),
        })
        .collect();
    let mut built = Configuration::void()
        .apply(&SystemOperation::Init { order }, INIT_SLOT)
        .expect("the unit genesis is legal");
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
    // The fold's start era is the configuration it walks from: a target
    // reached through the alphabet sits in the era those establishing
    // operations advanced it to, and the step it emits for the first
    // path operation is that era's successor.
    let steps = solve::fold(&path, current, (current.era(), View::new(0), Slot(10)))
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
fn a_singleton_target_reaches_one_voter_by_the_drain_schedule() {
    // The solver's paths are legality only, availability the cluster administrator's
    // judgement (`docs/planner-protocol.md`): a one-voter era is legal, and
    // `the drained intermediate's sole voter is its own commit quorum`
    // (`docs/uvr-protocols.md`, the NOMINATE chapter). The search plans the
    // drain that reaches it, the drain's leaves at weight zero.
    let path = solve::solve(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        &configuration(&[(1, 1)]),
    )
    .expect("the drain schedule reaches the one-voter era");
    let leaves = path
        .iter()
        .filter(|op| matches!(op, SystemOperation::Leave(_)))
        .count();
    assert_eq!(leaves, 2, "the drained members leave at weight zero");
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

// The Planner protocol (`docs/planner-protocol.md`, `docs/architecture.md`
// Q3/Q4): the host states one intent; the Planner returns the plan, its
// nominations included; a membership intent keeps the serving leader at
// every step's quiesce, and a move-leadership intent lands it on the
// identity named. The primary is positive-weight voters indexed by the view.

use uvr::solve::Intent;

/// The leader of `current` at `view`: the positive-weight members in succession
/// order, indexed by the view, exactly as `Configuration::primary` elects.
fn primary_of(current: &Configuration, view: View) -> NodeId {
    current.primary(view).expect("a voter serves")
}

/// The plan's soundness: every op applies legally in order with its slot
/// space, the nominations ride their establishing steps, and the leader named
/// in `kept` elects at every step's quiesce, the establishing operation
/// followed by the nomination that carries the view.
fn assert_intent(
    current: &Configuration,
    view: View,
    intent: &Intent,
    kept: Option<NodeId>,
) -> Vec<Step> {
    let plan = solve::plan(current, view, intent)
        .unwrap_or_else(|| panic!("the intent {intent:?} has a legal plan"));
    let mut walking = current.clone();
    let mut serving = view;
    let mut slot = Slot(10);
    let mut open = false;
    for op in &plan {
        slot = slot.next().expect("the test slot space is sufficient");
        if let SystemOperation::Nominate { from, offset } = op {
            assert_eq!(*from, serving, "a nomination's CAS names the running view");
            assert!(*offset > 0, "a nomination strictly increases the view");
            serving = View::new(serving.get() + offset);
            if let Some(kept) = kept {
                assert_eq!(
                    walking.primary(serving),
                    Some(kept),
                    "the leader holds at the nomination's commit"
                );
            }
            open = false;
            continue;
        }
        assert!(
            !open,
            "every establishing step carries at most one nomination"
        );
        walking = walking.apply(op, slot).expect("every step is legal");
        if matches!(op, SystemOperation::Double | SystemOperation::Halve) {
            continue;
        }
        open = true;
    }
    assert!(
        !open,
        "every establishing operation is followed by its nomination"
    );
    if let Some(kept) = kept {
        assert_eq!(
            walking.primary(serving),
            Some(kept),
            "the leader holds at the plan's end"
        );
    }
    solve::fold(&plan, current, (Era::new(1), view, Slot(10))).expect("the fold accepts the plan")
}

#[test]
fn an_add_intent_joins_at_weight_zero_and_keeps_the_leader() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    let plan = assert_intent(
        &current,
        View::new(3),
        &Intent::Add {
            system: HostId::new(104).expect("non-zero"),
            node: node(4),
            weight: 0,
        },
        Some(primary_of(&current, View::new(3))),
    );
    assert!(plan.len() >= 2, "a join and its nomination, at least");
}

#[test]
fn a_remove_intent_drains_then_leaves_and_keeps_the_leader() {
    assert_intent(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        View::new(3),
        &Intent::Remove(node(3)),
        Some(node(1)),
    );
}

#[test]
fn a_replace_intent_seats_the_replacement_in_place_and_keeps_the_leader() {
    assert_intent(
        &configuration(&[(1, 1), (2, 1), (3, 1)]),
        View::new(3),
        &Intent::Replace {
            system: HostId::new(108).expect("non-zero"),
            node: node(5),
            replaced: node(3),
        },
        Some(node(1)),
    );
}

#[test]
fn a_move_leadership_intent_is_one_nomination_on_unchanged_membership() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1), (4, 1), (5, 1)]);
    let steps = assert_intent(
        &current,
        View::new(1),
        &Intent::MoveLeadership {
            from: node(2),
            to: node(4),
        },
        None,
    );
    assert_eq!(steps.len(), 1, "one nomination, no membership change");
    assert_eq!(
        steps[0].view,
        View::new(3),
        "the least view past 1 selecting NodeId 4 is 3"
    );
    assert_eq!(current.primary(View::new(3)), Some(node(4)));
}

#[test]
fn an_intent_whose_leader_is_not_serving_has_no_plan() {
    let current = configuration(&[(1, 1), (2, 1), (3, 1)]);
    assert!(
        solve::plan(
            &current,
            View::new(3),
            &Intent::MoveLeadership {
                from: node(2),
                to: node(4)
            }
        )
        .is_none(),
        "the intent names a leadership that is not serving"
    );
}
#[test]
fn probe_leave_of_a_standby() {
    let current = configuration(&[(1, 1), (3, 0)]);
    let next = current.apply(&SystemOperation::Leave(node(3)), Slot(20));
    match next {
        Ok(folded) => println!(
            "fold ok: {:?}",
            folded
                .order()
                .iter()
                .map(|m| (m.node.0, m.weight.0))
                .collect::<Vec<_>>()
        ),
        Err(refusal) => println!("PROBE REFUSED: {refusal:?}"),
    }
}
