//! The fused jump and the per-slot step-through land in the same state:
//! the equivalence proof of the per-slot view-jump law
//! (`docs/uvr-protocols.md`, the NOMINATE chapter).
//!
//! The Repetitive Construct, made mechanical: the same pure establishing
//! schedule is driven through one cluster twice. The stepped run replays the
//! fused run's journal one operation per slot through the ordinary pipeline.
//! The fused run pairs the operations into legal batches submitted as the
//! leader's armed plan, whose batches travel as [`uvr::wire::Tag::Fuse`]
//! envelopes. Both runs cross each era boundary by the host's leader-preserving
//! view change. If both end in the same final state — the same journal whole,
//! committed configuration and serving view — the fused transport is exactly
//! the stepped run's legal schedule. The total era jump divided by the packed
//! slot count is in `(0, 1]`, one era per establishing slot.
//!
//! The scenario is the expansion of a three-member cluster to five at a
//! fixed serving view, the leader constant throughout (`tests/nominate_leader_assignment.rs`
//! is the same schedule's step-by-step ladder). Nothing here reads a
//! synthetic state pair: every number is a snapshot, a journal entry or
//! an era-table record the library itself installed.

#[path = "common/mod.rs"]
mod common;
mod harness;
#[path = "support/nominate.rs"]
mod nominate;

use common::op_id;
use harness::{Harness, StepOutcome};
use nominate::{committed_config, cross_boundary, member, n, serve_at, solver_steps};
use uvr::configuration::{Configuration, Snapshot, SystemOperation};
use uvr::ids::{Ballot, Era, NodeId, Slot, View};
use uvr::journal::{LogEntry, Payload};
use uvr::message::{Body, Message};
use uvr::plan::Plan;
use uvr::wire::{Header, Tag};

/// One run's final observation, named whole so the two runs' equality is
/// asserted in one step and a divergence prints both states entire.
#[derive(Clone, PartialEq, Eq, Debug)]
struct FinalState {
    /// The serving view's era and view number on every live node.
    serving: Vec<(NodeId, u32, u32)>,
    /// The frontiers on every live node.
    frontiers: Vec<(NodeId, u64, u64)>,
    /// The journal whole on the leader: the installed value and era stamp
    /// at every slot.
    journal: Vec<LogEntry>,
    /// The committed configuration on every live node.
    configs: Vec<(NodeId, Configuration)>,
}

fn observe(h: &Harness, roster: &[NodeId], journal_of: NodeId) -> FinalState {
    let mut serving = Vec::new();
    let mut frontiers = Vec::new();
    let mut configs = Vec::new();
    for id in roster {
        let Some(snapshot) = h.snapshot(*id) else {
            continue;
        };
        serving.push((*id, snapshot.era, snapshot.view));
        frontiers.push((*id, snapshot.accepted, snapshot.committed));
        configs.push((*id, committed_config(h, *id)));
    }
    FinalState {
        serving,
        frontiers,
        journal: h.journal_entries(journal_of),
        configs,
    }
}

/// The stepped run: the fused run's own journal, fed through a node one
/// at a time as individual `Prepare` datagrams, one op per slot, each
/// commit announcement covering a whole maximal same-era run (a run the
/// advance would split is refused). Every step is judged by the same
/// accept perimeter and the same transition gate the fused transport
/// meets.
fn run_stepped(journal: &[LogEntry]) -> FinalState {
    let mut h = Harness::provision(3);
    h.bootstrap();
    serve_at(&mut h, 3);
    let roster: Vec<NodeId> = vec![n(1), n(2)];
    let leader = n(0);
    let acceptor = n(1);

    // The run boundaries: the maximal runs of consecutive entries sharing
    // one entry era, above the genesis pair.
    let schedule: Vec<&LogEntry> = journal.iter().filter(|entry| entry.slot.0 > 2).collect();
    let mut run_ends: Vec<Slot> = Vec::new();
    for (index, entry) in schedule.iter().enumerate() {
        let last = index + 1 == schedule.len();
        let next_differs = !last && schedule[index + 1].era != entry.era;
        if last || next_differs {
            run_ends.push(entry.slot);
        }
    }

    let mut committed_runs = 0;
    for entry in &schedule {
        // The backups are in sync: the sender's view is either's.
        let header_view = {
            let snapshot = h.snapshot(acceptor).expect("live");
            Ballot::from_parts(Era::new(snapshot.era), View::new(snapshot.view))
        };
        let accepted_before = h.snapshot(acceptor).expect("live").accepted;
        let claim = Slot(h.snapshot(acceptor).expect("live").committed);
        for id in [leader, acceptor, n(2)] {
            h.inject(
                leader,
                id,
                Message {
                    header: Header {
                        tag: Tag::Prepare,
                        view: header_view,
                        slot: entry.slot,
                    },
                    body: Body::Prepare {
                        entry: LogEntry {
                            slot: entry.slot,
                            era: entry.era,
                            payload: entry.payload.clone(),
                        },
                        committed: claim,
                    },
                },
            );
        }
        if h.snapshot(acceptor).expect("live").accepted == accepted_before {
            panic!(
                "the Prepare at slot {:?} was refused: diagnostic {:?}\n{}",
                entry.slot,
                h.diagnostic(acceptor),
                h.trace_dump()
            );
        }
        if run_ends.contains(&entry.slot) {
            for id in [leader, acceptor, n(2)] {
                h.inject(
                    leader,
                    id,
                    Message {
                        header: Header {
                            tag: Tag::Commit,
                            view: header_view,
                            slot: entry.slot,
                        },
                        body: Body::Commit {
                            committed: entry.slot,
                        },
                    },
                );
            }
            committed_runs += 1;
        }
        h.quiesce();
        if run_ends.contains(&entry.slot) {
            cross_boundary(&mut h, &roster, leader, "the stepped jump");
        }
    }
    assert!(committed_runs > 0, "no run committed");
    h.assert_safety();
    observe(&h, &roster, acceptor)
}

/// The fused run: the same steps as the leader's armed plan, the machine
/// proposing each batch on the tick, the Fuse envelopes where the batch
/// packs two or more operations. Ticks and deliveries alternate until the
/// machine exhausts; the step budget bounds the wait, a committed
/// cascade may queue more.
fn run_fused(steps: Vec<Vec<SystemOperation>>) -> FinalState {
    let mut h = Harness::provision(3);
    h.bootstrap();
    serve_at(&mut h, 3);
    let roster: Vec<NodeId> = vec![n(1), n(2)];
    let leader = n(0);
    let plan = Plan {
        initial: vec![member(0, 1), member(1, 1), member(2, 1)],
        steps,
    };
    let outcome = h.submit_plan(leader, plan);
    assert!(
        matches!(outcome, StepOutcome::Published { .. }),
        "the plan arms: {outcome:?}\n{}",
        h.trace_dump()
    );
    for round in 0..64 {
        h.quiesce();
        if h.queued_len() == 0 {
            h.tick_all();
            h.quiesce();
        }
        cross_boundary(&mut h, &roster, leader, "the fused jump");
        let snapshot = h.snapshot(leader).expect("the leader is live");
        if snapshot.committed < snapshot.accepted {
            // The deferred tail commits behind the first proposal of the
            // view the host just installed. That proposal also advances the
            // armed plan past its now-complete establishing batch.
            let outcome = h.propose(leader, op_id(1_000 + round), b"pace the tail");
            assert!(matches!(outcome, StepOutcome::Published { .. }));
            h.quiesce();
            cross_boundary(&mut h, &roster, leader, "the fused jump tail");
        }
        let config = committed_config(&h, leader);
        if config.order()
            == [
                member(0, 1),
                member(1, 1),
                member(2, 1),
                member(3, 1),
                member(4, 1),
            ]
        {
            break;
        }
    }
    h.quiesce();
    assert_eq!(
        committed_config(&h, leader).order(),
        [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1),
        ],
        "the fused plan reaches its target within the round budget; diagnostic {:?}\n{}",
        h.diagnostic(leader),
        h.trace_dump()
    );
    h.assert_safety();
    observe(&h, &roster, n(1))
}

#[test]
fn the_fused_jump_lands_where_the_step_through_steps() {
    // The schedule is computed once, from the starting configuration both
    // runs boot into, so the two runs drive byte-identical steps.
    let probe = {
        let mut h = Harness::provision(3);
        h.bootstrap();
        serve_at(&mut h, 3);
        committed_config(&h, n(0))
    };
    let target = Snapshot {
        era: Era::new(1),
        order: [
            member(0, 1),
            member(1, 1),
            member(2, 1),
            member(3, 1),
            member(4, 1),
        ]
        .into(),
    }
    .inflate()
    .expect("the target is a legal configuration");
    let path_steps = solver_steps(&probe, &target, View::new(3));
    assert_eq!(path_steps.len(), 4, "join, promote, join, promote");
    let steps: Vec<Vec<SystemOperation>> = path_steps.chunks(2).map(|pair| pair.concat()).collect();
    assert_eq!(steps.len(), 2, "two pure establishing Fuse batches");

    // The fused run first: the armed plan's establishing batches travel as
    // Fuse envelopes and the host drives each era-boundary view change. Its
    // journal is then the schedule the stepped run feeds one slot at a time.
    let fused = run_fused(steps);
    let stepped = run_stepped(&fused.journal);

    // The claim under test: the same final state from both transports —
    // the same serving view, the same frontiers, the same journal whole,
    // the same committed configuration.
    assert_eq!(
        stepped, fused,
        "the fused jump and the per-slot step-through disagree\n\
         stepped: {stepped:?}\nfused: {fused:?}"
    );

    // The law, read off the fused run's own numbers: the total jump
    // divided by the packed slot count is a decimal in `(0, 1]` — one era
    // per establishing slot, so the average advance per committed slot
    // never exceeds one and the walk always advances.
    let start_era = 1_u32;
    let serving = &fused.serving;
    let acceptor_state = serving.iter().find(|(id, _, _)| *id == n(1)).expect("live");
    let final_era = acceptor_state.1;
    let jump = final_era - start_era;
    let count = fused
        .journal
        .iter()
        .filter(|entry| entry.slot.0 > 2 && matches!(entry.payload, Payload::System(_)))
        .count() as u64;
    assert!(count > 0, "the packed slots are observed");
    let per_slot = f64::from(jump) / f64::from(u32::try_from(count).expect("the count fits"));
    assert!(
        per_slot > 0.0 && per_slot <= 1.0,
        "the per-slot advance {jump}/{count} = {per_slot} must lie in (0, 1]\n{fused:?}"
    );
}
