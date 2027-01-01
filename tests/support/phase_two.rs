//! The phase-two grammar's shared support (`docs/phase-two-forever.md`;
//! `docs/testing.md`, the matrix): one scripted cluster whose clock is
//! manual, whose every input is force-fed and whose every send is routed by
//! the underlying harness and scanned here.
//!
//! The support wraps [`Harness`] and duplicates none of it. Every step a
//! scenario drives goes through one of its methods, and each one scans the
//! messages the step released, so the crash-machinery record is complete:
//! a `StartViewChange` or `DoViewChange` datagram any node sends, ever, is
//! recorded with the step that released it.
//!
//! The leader is looked up by the pinned rule itself,
//! [`uvr::configuration::Configuration::primary`], over the configuration a
//! node's own committed history established, at that node's view. No second
//! copy of the rule exists here and no C entry point is involved.

use uvr::configuration::{Configuration, SystemOperation};
use uvr::conformance::harness::{Harness, StepOutcome};
use uvr::effects::Effect;
use uvr::ids::{Ballot, Era, NodeId, OperationId, Slot, View};
use uvr::message::{Body, EvidenceKind, Message};
use uvr::replica::{Pivot, ViewChangeKnobs};
use uvr::wire::Tag;

/// The suspicion timeout, in ticks: the same bound the view-change scripts
/// name. The phase-two scenarios never reach it, and a scenario that does has
/// left the steady state.
pub const PRIMARY_TIMEOUT: u64 = 3;

/// The harness's provisioned identity by index.
pub fn n(id: usize) -> NodeId {
    uvr::conformance::harness::provisioned_id(id)
}

/// A crash-machinery datagram one node sent: the step that released it, the
/// sender, the addressee and the tag.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CrashEvent {
    /// The one-based number of the step that released the datagram.
    pub step: u64,
    /// The sender.
    pub from: NodeId,
    /// The addressee.
    pub to: NodeId,
    /// The datagram's tag.
    pub tag: Tag,
}

/// The leader of a view under a configuration: the pinned rule, called
/// directly. `None` is the void configuration's answer.
#[must_use]
pub fn leader_of(configuration: &Configuration, view: View) -> Option<NodeId> {
    configuration.primary(view)
}

/// The phase-two cluster: the underlying harness, the roster and the
/// crash-machinery record.
pub struct PhaseTwo {
    harness: Harness,
    roster: Vec<NodeId>,
    steps: u64,
    /// Every datagram every node has sent, in release order.
    sent: Vec<CrashEvent>,
    /// The crash-machinery datagrams among them.
    crash_machinery: Vec<CrashEvent>,
}

impl PhaseTwo {
    /// `count` nodes at genesis, every one live, bootstrapped: the genesis
    /// primary serves and the backups hold its view. Suspicion is live at
    /// [`PRIMARY_TIMEOUT`], so a scenario that leaves the steady state is
    /// caught, not silenced. No tick passes unless [`Self::advance`] is
    /// called.
    #[must_use]
    pub fn genesis(count: usize) -> PhaseTwo {
        assert!(count >= 3, "a cluster votes from three");
        let mut cluster = PhaseTwo {
            harness: Harness::with_knobs(
                count,
                ViewChangeKnobs {
                    primary_timeout: PRIMARY_TIMEOUT,
                    view_change_budget: usize::MAX,
                },
            ),
            roster: (0..count).map(n).collect(),
            steps: 0,
            sent: Vec::new(),
            crash_machinery: Vec::new(),
        };
        cluster.harness.bootstrap();
        cluster
    }

    /// Every provisioned identity, in configuration order.
    #[must_use]
    pub fn roster(&self) -> &[NodeId] {
        &self.roster
    }

    /// Whether the node is up.
    #[must_use]
    pub fn is_up(&self, id: NodeId) -> bool {
        self.harness.snapshot(id).is_some()
    }

    /// The serving view of a live node.
    #[must_use]
    pub fn view_of(&self, id: NodeId) -> Ballot {
        let snapshot = self.harness.snapshot(id).expect("the node is live");
        Ballot::from_parts(Era::new(snapshot.era), View::new(snapshot.view))
    }

    /// The node's committed frontier.
    #[must_use]
    pub fn committed_at(&self, id: NodeId) -> Slot {
        Slot(
            self.harness
                .snapshot(id)
                .expect("the node is live")
                .committed,
        )
    }

    /// The leader, as the first live node's own committed history names it at
    /// that node's view: the record of the era the node serves in, evaluated at
    /// its view by [`leader_of`]. The history may have established a later era
    /// the view has not entered; that record does not govern the serving view.
    #[must_use]
    pub fn leader(&self) -> NodeId {
        let observer = self.observer();
        let view = self.view_of(observer);
        let table = self
            .harness
            .overlap_table(observer)
            .expect("the node is live");
        let record = table
            .record(view.era())
            .expect("the node's history holds the era it serves in");
        leader_of(&record.config, view.view()).expect("a serving configuration names a leader")
    }

    /// The configuration the node's own committed history established.
    #[must_use]
    pub fn configuration_at(&self, id: NodeId) -> Configuration {
        let table = self.harness.overlap_table(id).expect("the node is live");
        (*table.current().config).clone()
    }

    /// Cuts one node off from the rest for the rest of the run: its datagrams
    /// to them and theirs to it are held, not delivered. The negative
    /// control's control; no phase-two scenario calls it.
    pub fn cut(&mut self, id: NodeId) {
        let rest: Vec<NodeId> = self
            .roster
            .iter()
            .copied()
            .filter(|other| *other != id)
            .collect();
        self.harness.partition(vec![id], rest);
    }

    /// The first live node: the observer the leader lookup reads.
    fn observer(&self) -> NodeId {
        *self
            .roster
            .iter()
            .find(|id| self.is_up(**id))
            .expect("a live node observes the cluster")
    }

    /// The harness's step trace, one line per step, for a script's
    /// diagnosis of a failure.
    #[must_use]
    pub fn trace(&self) -> String {
        self.harness.trace_dump()
    }

    /// How many datagrams could not be delivered because their addressee
    /// was down: zero while every node a plan names is running.
    #[must_use]
    pub fn undeliverable(&self) -> u64 {
        self.harness.undeliverable_count()
    }

    /// The crash-machinery datagrams sent so far.
    #[must_use]
    pub fn crash_machinery(&self) -> &[CrashEvent] {
        &self.crash_machinery
    }

    /// How many datagrams of `tag` the nodes have sent so far, crash
    /// machinery or not.
    #[must_use]
    pub fn sent_count(&self, tag: Tag) -> usize {
        self.sent.iter().filter(|event| event.tag == tag).count()
    }

    /// The assertion of the phase-two steady state: no node has sent a
    /// `StartViewChange` or a `DoViewChange` in the whole run.
    pub fn assert_no_crash_machinery(&self, scenario: &str) {
        assert!(
            self.crash_machinery.is_empty(),
            "{scenario}: the crash machinery ran: {:?}",
            self.crash_machinery
        );
    }

    /// The invariants, after every step the harness took.
    pub fn assert_safety(&self) {
        self.harness.assert_safety();
    }

    /// One client write, proposed to the leader and committed everywhere:
    /// the proposal is routed, every node's sends are delivered to
    /// quiescence, and every live node applies.
    pub fn write(&mut self, key: &[u8], value: &[u8]) {
        let mut payload = key.to_vec();
        payload.push(0);
        payload.extend_from_slice(value);
        let id = OperationId {
            msb: 0,
            lsb: self.steps + 1,
        };
        let leader = self.leader();
        let outcome = self.harness.propose(leader, id, &payload);
        assert!(
            matches!(outcome, StepOutcome::Published { .. }),
            "the leader {leader:?} proposes: {outcome:?}"
        );
        self.record(leader, &outcome);
        self.settle();
        self.apply_everywhere();
    }

    /// The value the cluster holds for `key`, read from the observer's
    /// applied history; `None` when no write of it has applied there.
    #[must_use]
    pub fn read(&self, key: &[u8]) -> Option<Vec<u8>> {
        self.store().get(key).cloned()
    }

    /// The observer's applied history as a map.
    fn store(&self) -> std::collections::BTreeMap<Vec<u8>, Vec<u8>> {
        self.harness
            .applied(self.observer())
            .iter()
            .filter_map(|(_, payload)| {
                payload
                    .iter()
                    .position(|byte| *byte == 0)
                    .map(|at| (payload[..at].to_vec(), payload[at + 1..].to_vec()))
            })
            .collect()
    }

    /// Advances the clock one tick at every live node, then routes and
    /// delivers every send to quiescence.
    pub fn advance(&mut self) {
        for (id, outcome) in self.harness.tick_all() {
            self.record(id, &outcome);
        }
        self.settle();
    }

    /// Delivers every queued datagram until the network is empty, scanning
    /// what each delivery released.
    pub fn settle(&mut self) {
        while self.harness.queued_len() > 0 {
            for delivery in self.harness.deliver_all() {
                self.record(delivery.to, &delivery.outcome);
            }
        }
    }

    /// Applies at every live node, in slot order.
    pub fn apply_everywhere(&mut self) {
        for id in self.roster.clone() {
            if self.is_up(id) {
                for applied in self.harness.execute_apply_effects(id) {
                    self.record(id, &applied.outcome);
                }
            }
        }
        self.settle();
    }

    /// Force-feeds one datagram, as if sent by `from`: the exact-sequence
    /// control. The receiver's own sends are routed and scanned.
    pub fn feed(&mut self, from: NodeId, to: NodeId, message: Message) {
        let outcome = self.harness.inject(from, to, message);
        self.record(to, &outcome);
    }

    /// Submits one reconfiguration operation to `id`, as the Planner
    /// produced it. The `nomination` pair is inert on this path: the
    /// pivot is always `None`, and `plan_reconfigure` reads the pair only
    /// when a pivot arms the request.
    pub fn submit(&mut self, id: NodeId, op: SystemOperation, nomination: Option<(View, u32)>) {
        let outcome = self.harness.reconfigure_planned(id, op, None, nomination);
        assert!(
            matches!(outcome, StepOutcome::Published { .. }),
            "the operation is proposed: {outcome:?}"
        );
        self.record(id, &outcome);
    }

    /// Submits one reconfiguration operation without asserting the
    /// outcome: a script states what it expects, a refusal included.
    pub fn offer(
        &mut self,
        id: NodeId,
        op: SystemOperation,
        nomination: Option<(View, u32)>,
    ) -> StepOutcome {
        let outcome = self.harness.reconfigure_planned(id, op, None, nomination);
        self.record(id, &outcome);
        outcome
    }

    /// Submits one establishing operation through the non-stop overlap
    /// transition: the pivot's two vote sets and the plan's nomination
    /// pair, which names the planned transition target. The path journals
    /// only the establishing operation and enters that target by planned
    /// evidence and install, as the Planner produced it. The outcome is
    /// returned, not asserted: a script states what it expects of it.
    pub fn submit_overlapping(
        &mut self,
        id: NodeId,
        op: SystemOperation,
        pivot: Pivot,
        nomination: (View, u32),
    ) -> StepOutcome {
        let outcome = self
            .harness
            .reconfigure_planned(id, op, Some(pivot), Some(nomination));
        self.record(id, &outcome);
        outcome
    }

    /// Boots a node that has never been a member, ready to join.
    pub fn boot_joiner(&mut self, id: NodeId) {
        self.harness
            .boot_as(id)
            .expect("the identity boots over genesis knowledge");
        if !self.roster.contains(&id) {
            self.roster.push(id);
        }
        self.settle();
    }

    /// The clean stop of one node: the two marker rounds, the drain, and the
    /// disk's record. Its sends are routed first.
    pub fn stop(&mut self, id: NodeId) {
        self.settle();
        self.harness.halt(id);
    }

    /// The same node's resume under the same identity, its sends routed and
    /// delivered, the clock not advanced.
    pub fn resume(&mut self, id: NodeId) {
        self.harness
            .restart_with(id)
            .expect("a cleanly stopped node resumes under its same identity");
        self.settle();
    }

    /// The step record: scans the datagrams a step released, counts the
    /// step, and keeps the crash-machinery ones.
    fn record(&mut self, from: NodeId, outcome: &StepOutcome) {
        let StepOutcome::Published { effects, .. } = outcome else {
            return;
        };
        self.steps += 1;
        for effect in effects {
            if let Effect::Send { to, message, .. } = effect {
                let event = CrashEvent {
                    step: self.steps,
                    from,
                    to: *to,
                    tag: message.header.tag,
                };
                self.sent.push(event.clone());
                let crash = match (&message.header.tag, &message.body) {
                    (Tag::StartViewChange, _) => true,
                    // Planned evidence is solicited by the non-stop
                    // transition and fences nothing; ordinary evidence is
                    // the view change's own.
                    (Tag::DoViewChange, Body::DoViewChange { evidence, .. }) => {
                        *evidence == EvidenceKind::Ordinary
                    }
                    _ => false,
                };
                if crash {
                    self.crash_machinery.push(event);
                }
            }
        }
    }
}

impl PhaseTwo {
    /// The datagrams every node has sent, in release order.
    #[must_use]
    pub fn sent(&self) -> &[CrashEvent] {
        &self.sent
    }
}
