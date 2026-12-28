//! Contract for [`uvr::quorum`], the quorum rule and the closed gate.
//!
//! Spec §8.3 (the diskless obligations `F_g ⌢ R_g` and `V_g ⌢ V_g`), §8.4 (weighted
//! quorums and the strict-majority family), §8.7.4 (R1/`R2`), §8.7.5 (closure of
//! weighted-majority configurations), and decision Q1.
//!
//! What is gated here:
//!
//! 1. **[`uvr::quorum::WeightedMajority`] re-proves §8.7.5 computationally.** Every configuration
//!    reachable from genesis by at most four operations on 3–6 initial members, and
//!    every single-step transition between them, validates. A proof we can re-run is
//!    worth more than a proof we cite.

use std::collections::HashSet;

use uvr::configuration::{Configuration, MAX_MEMBERS, Member, SystemOperation, Weight};
use uvr::ids::HostId;
use uvr::ids::NodeId;
use uvr::quorum::{
    QuorumError, R2Direction, Role, WeightedMajority, validate_era, validate_transition,
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn members(order: &[NodeId]) -> Vec<Member> {
    order
        .iter()
        .enumerate()
        .map(|(i, &node)| Member {
            system: HostId::new(u128::try_from(i).expect("fits") + 1).expect("non-zero"),
            node,
            weight: Weight(1),
        })
        .collect()
}

/// A void configuration followed by [`uvr::configuration::SystemOperation::Init`] over `order`, at the two genesis slots,
/// the only way a [`uvr::configuration::Configuration`] can come to exist, which is the property under test
/// in `configuration_contract.rs` and the precondition for every argument here.
fn initialised(order: &[NodeId]) -> Configuration {
    let void = Configuration::void()
        .apply(&SystemOperation::Void, uvr::configuration::VOID_SLOT)
        .expect("Void at slot 1 on the void configuration");
    void.apply(
        &SystemOperation::Init {
            order: members(order),
        },
        uvr::configuration::INIT_SLOT,
    )
    .expect("Init at slot 2 immediately after Void")
}

/// The members of `subset` that are present, as a mask over `universe`.
fn members_of(universe: &[NodeId], mask: u32) -> Vec<NodeId> {
    universe
        .iter()
        .zip(0u32..)
        .filter(|(_, bit)| mask & (1u32 << bit) != 0)
        .map(|(node, _)| *node)
        .collect()
}

// ---------------------------------------------------------------------------
// 1. WeightedMajority always validates, §8.7.5, re-run
// ---------------------------------------------------------------------------

/// Every configuration reachable from genesis by at most four §8.7.2 operations on
/// 3–6 initial members, together with every single-step edge between a reached
/// configuration and its successor. This is the domain over which §8.7.5's closure
/// lemmas are re-verified computationally.
///
/// [`uvr::configuration::SystemOperation::Join`] inserts at position 0 only, and always the same fresh id per depth: the
/// succession position and the identity of a zero-weight learner change no quorum
/// family (§8.4: weight 0 grants no voting authority), so enumerating positions and
/// fresh ids would multiply the work without enlarging the set of *families* under
/// test. Everything else, the member every weight operation names, is enumerated in
/// full.
fn reachable() -> (Vec<Configuration>, Vec<(Configuration, Configuration)>) {
    let mut configurations = Vec::new();
    let mut edges = Vec::new();

    for size in 3u32..=6 {
        let nodes: Vec<NodeId> = (0..size).map(|i| NodeId(u128::from(i + 1))).collect();
        let genesis = initialised(&nodes);

        let mut seen: HashSet<Vec<(NodeId, u32)>> = HashSet::new();
        let shape = |config: &Configuration| -> Vec<(NodeId, u32)> {
            config
                .order()
                .iter()
                .map(|member| (member.node, member.weight.0))
                .collect()
        };
        seen.insert(shape(&genesis));
        configurations.push(genesis.clone());

        // (configuration, depth): depth counts operations from genesis.
        let mut frontier: Vec<(Configuration, u32)> = vec![(genesis, 0)];
        while let Some((config, depth)) = frontier.pop() {
            if depth == 4 {
                continue;
            }
            let fresh = NodeId(u128::from(1000 + depth));
            let mut alphabet: Vec<SystemOperation> = vec![
                SystemOperation::Double,
                SystemOperation::Halve,
                SystemOperation::Join {
                    system: HostId::new(u128::from(1001 + depth)).expect("non-zero"),
                    node: fresh,
                    position: 0,
                },
            ];
            for member in config.order() {
                alphabet.push(SystemOperation::Increment(member.node));
                alphabet.push(SystemOperation::Decrement(member.node));
                alphabet.push(SystemOperation::Leave(member.node));
            }
            for op in &alphabet {
                // Any non-genesis slot: the fold consults `at` only for the two
                // genesis ordinals.
                let Ok(next) = config.apply(op, uvr::ids::Slot(3)) else {
                    continue;
                };
                edges.push((config.clone(), next.clone()));
                if seen.insert(shape(&next)) {
                    configurations.push(next.clone());
                    frontier.push((next, depth + 1));
                }
            }
        }
    }

    (configurations, edges)
}

/// The computational re-verification of §8.7.5: [`uvr::quorum::validate_era`] passes on every
/// reachable configuration and [`uvr::quorum::validate_transition`] passes on every single-step edge
/// , both directions of the boundary, since the gate checks both.
#[test]
fn weighted_majority_validates_every_reachable_era_and_transition() {
    let (configurations, edges) = reachable();

    assert!(
        configurations.len() > 100,
        "the enumeration must be substantive, got {}",
        configurations.len()
    );
    for config in &configurations {
        validate_era(config)
            .unwrap_or_else(|refusal| panic!("era refused for {config:?}: {refusal:?}"));
    }
    for (current, next) in &edges {
        validate_transition(current, next).unwrap_or_else(|refusal| {
            panic!("transition refused for {current:?} -> {next:?}: {refusal:?}")
        });
    }
}

// ---------------------------------------------------------------------------
// 2. Threshold agreement
// ---------------------------------------------------------------------------

/// For [`uvr::quorum::WeightedMajority`], `threshold()` must agree with the quorum family found by
/// brute-force enumeration, the declared threshold and the actual family may not
/// drift apart, because diagnostics and minimal-quorum construction trust the
/// declared value while safety rests on the actual one.
///
/// The precise universal statement is **family agreement**: a set is a quorum iff its
/// weight meets `threshold()`, checked here over every subset. Plain equality between
/// `threshold()` and the smallest weight of any quorum does *not* hold under
/// indivisible weights, `(2,2,0)` is reachable (`DECREMENT`, then `DOUBLE`), has
/// `T = 4` and threshold 3, yet no subset weighs exactly 3, so the lightest quorum
/// weighs 4. §8.4 flags exactly this: the threshold inequality is sufficient but not
/// necessary for every indivisible weight assignment. What is asserted, beyond family
/// agreement, is that the enumerated lightest quorum weighs exactly the smallest
/// *attainable* weight at or above the declared threshold, so the two coincide
/// whenever `floor(T/2) + 1` is attainable, which is every unit-weight case.
#[test]
fn weighted_majority_threshold_matches_enumerated_minimum() {
    let strategy = WeightedMajority;
    let (configurations, _) = reachable();

    for config in &configurations {
        let members: Vec<NodeId> = config.order().iter().map(|member| member.node).collect();
        let full = (1u32 << members.len()) - 1;
        for role in [Role::Commit, Role::ViewChange, Role::Restart, Role::Fence] {
            let declared = strategy
                .threshold(role, config)
                .expect("WeightedMajority is threshold-expressible");
            let mut lightest_quorum: Option<u64> = None;
            let mut lightest_attainable_at_or_above: Option<u64> = None;
            for mask in 0..=full {
                let subset = members_of(&members, mask);
                let weight = config
                    .weight_of_set(&subset)
                    .expect("an enumerated subset is known and duplicate-free");
                assert_eq!(
                    strategy.is_quorum(role, config, &subset),
                    weight >= declared,
                    "{role:?} family disagrees with threshold {declared} for {subset:?} in {config:?}"
                );
                if weight >= declared {
                    lightest_attainable_at_or_above = Some(
                        lightest_attainable_at_or_above.map_or(weight, |best| best.min(weight)),
                    );
                }
                if strategy.is_quorum(role, config, &subset) {
                    lightest_quorum = Some(lightest_quorum.map_or(weight, |best| best.min(weight)));
                }
            }
            assert_eq!(
                lightest_quorum, lightest_attainable_at_or_above,
                "{role:?}: lightest quorum must weigh the smallest attainable weight \
                 at or above the threshold, for {config:?}"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// 3. Cap enforcement (via the fold)
// ---------------------------------------------------------------------------

/// The membership cap is a validation-cost bound, not a protocol limit: 17-member
/// [`uvr::configuration::SystemOperation::Init`] and [`uvr::configuration::SystemOperation::Join`] past 16 are refused by the fold with a named cap, so no
/// over-cap [`uvr::configuration::Configuration`] can ever reach the gate. At the cap itself, the gate's
/// `2^16` enumeration is expected to be routine, validated here, once, on the
/// boundary.
#[test]
fn membership_cap_is_enforced_by_the_fold_and_the_gate_runs_at_the_cap() {
    let seventeen: Vec<NodeId> = (1..=17).map(NodeId).collect();
    let void = Configuration::void()
        .apply(&SystemOperation::Void, uvr::configuration::VOID_SLOT)
        .expect("Void");
    assert_eq!(
        void.apply(
            &SystemOperation::Init {
                order: members(&seventeen)
            },
            uvr::configuration::INIT_SLOT,
        ),
        Err(uvr::configuration::ConfigError::MembershipCapExceeded { cap: MAX_MEMBERS })
    );

    let sixteen: Vec<NodeId> = seventeen[..16].to_vec();
    let at_cap = void
        .apply(
            &SystemOperation::Init {
                order: members(&sixteen),
            },
            uvr::configuration::INIT_SLOT,
        )
        .expect("Init at exactly the cap");
    assert_eq!(at_cap.len(), MAX_MEMBERS);
    for (position, node) in sixteen.iter().enumerate() {
        assert_eq!(
            at_cap.index_of(*node),
            Some(u32::try_from(position).expect("position < 16"))
        );
    }

    assert_eq!(
        at_cap.apply(
            &SystemOperation::Join {
                system: HostId::new(1000).expect("non-zero"),
                node: NodeId(1000),
                position: 0,
            },
            uvr::ids::Slot(3),
        ),
        Err(uvr::configuration::ConfigError::MembershipCapExceeded { cap: MAX_MEMBERS })
    );

    validate_era(&at_cap).expect("the gate runs at the cap");
}

// ---------------------------------------------------------------------------
// 4. The distance-two cross-era refusal, per Lean's distance-two sharpness
// ---------------------------------------------------------------------------

/// §8.7.5 closure holds only for **fold-adjacent** pairs: one membership-changing
/// step moves exactly one member at weight 0, so era `e`'s view-change quorum and
/// era `e+1`'s commit quorum can never be disjoint. The gate must not inherit that
/// blind spot — it is written over the pair of configurations alone, and a
/// non-adjacent pair may have disjoint memberships. Lean's distance-two sharpness
/// example is the witness: era `e` `{0, 1}` against era `e+2` `{3, 4}` are disjoint,
/// so `ViewChange_e ⌢ Commit_{e+2}` (R2 forward) must be refused **by name**, with
/// the inclusion-minimal witness the error type promises.
#[test]
fn distance_two_disjoint_eras_are_refused_by_name() {
    let era_e = initialised(&[NodeId(1), NodeId(2)]);
    let era_e_plus_two = initialised(&[NodeId(3), NodeId(4)]);

    // Each two-member era is a legal era in its own right, so the refusal can only
    // come from the cross-era obligation.
    validate_era(&era_e).expect("era e validates");
    validate_era(&era_e_plus_two).expect("era e+2 validates");

    // The quorum under total weight 2 is strict-majority: both members. So the
    // forward witness is exactly `ViewChange_e = {1, 2}` against
    // `Commit_{e+2} = {3, 4}`, disjoint, and enumerated in universe order.
    assert_eq!(
        validate_transition(&era_e, &era_e_plus_two),
        Err(QuorumError::R2Violation {
            direction: R2Direction::Forward,
            view_change: vec![NodeId(1), NodeId(2)],
            commit: vec![NodeId(3), NodeId(4)],
        })
    );
}
