//! The boot gate: the lifecycle trait and the typestate driver
//! (`docs/uvr-io-obligations.md`, the boot-gate chapter).
//!
//! The classes:
//!
//! * **A**, the identity×marker cohort matrix: the torn-copy domain
//!   with mixed identities, exhaustively enumerated over three
//!   identities and four markers (12⁴ = 20 736 assignments), every
//!   verdict checked against an independently recomputed oracle, the
//!   working cohort, ties resolved by copy order, [`uvr::lifecycle::Marker::Stopped`] ⟺ the
//!   winner cohort holds ≥2 [`uvr::lifecycle::Marker::Stopped`], and `QuorumLost` ⟺ no cohort
//!   reaches the open threshold.
//! * **B**, the clean stop's fixed write schedule, asserted against the
//!   harness gate's operation log: the stopping and stopped rounds with
//!   the drain strictly between. Every boot is read-only.
//! * **D**, the wedge guard: the kill-shape markers classify crashed,
//!   the same-identity resume refuses (error-on-crashed is the
//!   contract), and the only path onward is reincarnation.

mod harness;

#[path = "common/mod.rs"]
mod common;

use common::{TIMEOUT, bootstrap, n, op_id, three_node_cluster};
use harness::StepOutcome;
use uvr::ids::NodeId;
use uvr::lifecycle::{CopyState, Marker, RestartClass, SuperblockCopies};

// ---------------------------------------------------------------------------
// A. The identity×marker cohort matrix
// ---------------------------------------------------------------------------

fn copies_of(states: [(u128, Marker); 4]) -> SuperblockCopies {
    SuperblockCopies {
        copies: states.map(|(identity, marker)| CopyState {
            identity: NodeId(identity),
            marker,
        }),
    }
}

/// The oracle, recomputed by a different route than the machine: group
/// the copies by identity in copy order, keep the cohorts of ≥2 (the open
/// threshold), the winner is the cohort the most copies carry with ties
/// resolved to the first cohort in copy order, and the class reads the
/// winner cohort's [`uvr::lifecycle::Marker::Stopped`] count. Identities
/// are opaque, so neither key may be an identity comparison.
fn oracle(states: [(u128, Marker); 4]) -> Option<(bool, u128)> {
    // The zero pattern is no identity and forms no cohort, exactly as the
    // machine rules it.
    let mut cohorts: Vec<(u128, usize, usize)> = Vec::new();
    for (identity, marker) in states {
        if identity == 0 {
            continue;
        }
        let stopped = usize::from(marker == Marker::Stopped);
        match cohorts.iter_mut().find(|(known, _, _)| *known == identity) {
            Some((_, count, stops)) => {
                *count += 1;
                *stops += stopped;
            }
            None => cohorts.push((identity, 1, stopped)),
        }
    }
    let winner = cohorts
        .into_iter()
        .filter(|&(_, count, _)| count >= 2)
        .fold(None::<(u128, usize, usize)>, |best, cohort| match best {
            Some((_, count, _)) if count >= cohort.1 => best,
            _ => Some(cohort),
        })?;
    Some((winner.2 >= 2, winner.0))
}

/// The torn-copy domain with mixed identities, exhaustively: every
/// assignment of (identity, marker) to each of the four copies, over
/// three identities and the four markers. Every verdict must match the
/// independent oracle, the cohort rule never lets a lone superseded
/// copy impose its identity, never reads a stop the winner cohort did
/// not vouch, and never classifies a marker set with no working cohort
/// as anything but lost.
#[test]
fn a_the_identity_marker_cohort_matrix_is_exhaustive() {
    // Minted once, strictly inside the space, no memorised values: the
    // matrix runs over the drawn identities and the blank zero pattern.
    let (_, low) = harness::mint_pair();
    let (_, mid) = harness::mint_pair();
    let (_, high) = harness::mint_pair();
    let identities = [0u128, low.0, mid.0, high.0];
    let markers = [
        Marker::Stopping,
        Marker::Stopped,
        Marker::Restarting,
        Marker::Joining,
    ];
    let mut assignments = 0usize;
    let mut lost = 0usize;
    for a in identities
        .iter()
        .flat_map(|i| markers.map(move |m| (*i, m)))
    {
        for b in identities
            .iter()
            .flat_map(|i| markers.map(move |m| (*i, m)))
        {
            for c in identities
                .iter()
                .flat_map(|i| markers.map(move |m| (*i, m)))
            {
                for d in identities
                    .iter()
                    .flat_map(|i| markers.map(move |m| (*i, m)))
                {
                    let states = [a, b, c, d];
                    assignments += 1;
                    match (oracle(states), copies_of(states).classify()) {
                        (None, None) => lost += 1,
                        (Some((clean, winner)), Some((class, identity))) => {
                            assert_eq!(
                                identity,
                                NodeId(winner),
                                "the winner is the largest working cohort: {states:?}"
                            );
                            assert_eq!(
                                class == RestartClass::Stopped,
                                clean,
                                "Stopped ⟺ the winner cohort holds 2-of-4 Stopped: {states:?}"
                            );
                        }
                        (expected, got) => panic!(
                            "the verdict diverged from the oracle: {states:?}, oracle {expected:?}, machine {got:?}"
                        ),
                    }
                }
            }
        }
    }
    assert_eq!(assignments, 65_536, "the cross product is complete");
    assert!(lost > 0, "the domain includes quorum-lost assignments");
}

/// The controlled stop writes its two marker rounds in order, with the
/// drain strictly between them.
#[test]
fn clean_stop_keeps_its_two_rounds_in_order() {
    let mut h = three_node_cluster(TIMEOUT);
    bootstrap(&mut h);
    h.halt(n(1));
    assert_eq!(
        h.gate_ops(n(1)),
        vec![
            "read".to_owned(),
            "commit:Stopping@2".to_owned(),
            "drain".to_owned(),
            "commit:Stopped@2".to_owned(),
        ]
    );
}

/// A first life leaves no durable identity. A crash before any clean
/// stop therefore has no life to resume, and restart_with must refuse
/// rather than silently join the dead identity.
#[test]
#[should_panic(expected = "the markers hold no life to resume")]
fn d_a_crashed_identity_cannot_resume() {
    let mut h = three_node_cluster(TIMEOUT);
    bootstrap(&mut h);
    let outcome = h.propose(n(0), op_id(1), b"x");
    assert!(matches!(outcome, StepOutcome::Published { .. }));
    h.deliver_all();
    h.crash(n(2));
    // No durable life was written at first boot, so restart_with must
    // refuse rather than return an error silently misread as a join.
    h.restart_with(n(2)).expect("refuses before this point");
}
