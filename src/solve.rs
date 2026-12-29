//! The reconfiguration solver: the legal path of alphabet operations between
//! two configurations, and the reduce-left fold that places the path into
//! slots, computing the era and the view each slot establishes.
//!
//! The establishing alphabet is [`crate::configuration::SystemOperation`]:
//! `Increment`, `Decrement`, `Double`, `Halve`, `Join`, and `Leave`.
//! Legality is judged by [`Configuration::apply`], the proved fold engine
//! (rules §3–§4, R7–R15); the search never re-implements a rule. The search
//! is exhaustive over the mover set with a visited set over membership
//! shapes, so termination follows from the finite space (at most 16 members,
//! weights in {0, 1, 2}). The era advances at every establishing slot. A
//! standalone `Nominate` sits outside the establishing alphabet the search
//! walks.
//!
//! # Who does what
//!
//! The Planner is where every computation of a reconfiguration lives
//! (`docs/architecture.md` Q3, `docs/solver-c-abi.md`). The host states an
//! intent, a target configuration or a change of leader, and asks for a path;
//! it never asks for a view, a ballot or a nomination. The leader's
//! assignment across the boundaries of the path is the Planner's, carried by
//! the nomination the plan places at each boundary, and by default that
//! nomination keeps the serving leader: a membership change never moves the
//! leader (`docs/uvr-protocols.md`, the NOMINATE chapter). The fold reports
//! the slot, era and view each step establishes; the replica core commits
//! what the plan carries and computes no view of its own. The leader of a
//! view is `voters[view mod |voters|]` over the positive-weight members in
//! configuration order (`Configuration::primary`); a weight-zero member never
//! enters that modulus.
//!
//! # Delegation through the adapter
//!
//! Where the shared subset of [`crate::solve_adapter`] reaches — the
//! operations whose shape and legality both folds carry: the weight edits,
//! the scalings, the leaves and the appending joins — the computation
//! delegates to the Verus-proved reducer. The search's candidate steps and
//! the fold's slots compute through [`crate::solve_adapter::fold`], which
//! folds the same operations through the proved reducer and checks the two
//! folds against each other at every step; what remains here is the search's
//! own move heuristics, the visited-set shape keying, and the per-slot glue
//! the adapter does not carry. A disagreement between the two folds is a
//! fault, never an outcome: the search and the fold stop loudly rather than
//! guess.
//!
//! Operations outside the shared subset keep production handling, with their
//! existing named refusals: genesis, batches, interior joins, standalone
//! nominations, the total-weight floor, the membership cap and the era
//! space. The delegation holds where the adapter is compiled (`c-abi`);
//! without the feature the two public functions are the production folds
//! alone.

use crate::configuration::{Configuration, MAX_WEIGHT, SystemOperation};
use crate::ids::{Era, NodeId, Slot, View};
use std::collections::HashSet;

use crate::ids::HostId;
#[cfg(feature = "c-abi")]
use crate::solve_adapter::{self, Fault, IdentityTable, Stop};

/// The membership shape: the ordered (node, weight) pairs; the visited set
/// keys on this, so an era bump can never disguise an exhausted shape.
fn shape(c: &Configuration) -> Vec<(u128, u32)> {
    c.order().iter().map(|m| (m.node.0, m.weight.0)).collect()
}

/// The candidate movers, ordered towards the target first. Legality is
/// `apply`'s to refuse, except the two structural floors the solver owns: the
/// cluster never drops below two members, and `Join` positions name the
/// target's own succession index.
fn candidates(current: &Configuration, target: &Configuration) -> Vec<SystemOperation> {
    let at = |c: &Configuration, n: NodeId| c.weight_of(n).map(|w| w.0).unwrap_or(0);
    let mut ops = Vec::new();
    for m in target.order() {
        if !current.order().iter().any(|x| x.node == m.node) {
            let position = target
                .order()
                .iter()
                .position(|x| x.node == m.node)
                .expect("in target") as u32;
            ops.push(SystemOperation::Join {
                system: m.system,
                node: m.node,
                position,
            });
        }
        match at(current, m.node).cmp(&m.weight.0) {
            std::cmp::Ordering::Less => ops.push(SystemOperation::Increment(m.node)),
            std::cmp::Ordering::Greater => ops.push(SystemOperation::Decrement(m.node)),
            std::cmp::Ordering::Equal => {}
        }
    }
    for m in current.order() {
        if at(target, m.node) == 0 && current.len() > 1 {
            let op = if m.weight.0 == 0 {
                SystemOperation::Leave(m.node)
            } else {
                SystemOperation::Decrement(m.node)
            };
            ops.push(op);
        }
    }
    if current.order().iter().all(|m| m.weight.0 < MAX_WEIGHT) {
        ops.push(SystemOperation::Double);
    }
    if current.order().iter().all(|m| m.weight.0 % 2 == 0) {
        ops.push(SystemOperation::Halve);
    }
    ops
}

/// The configuration the candidate operation reaches, or nothing when the
/// candidate is refused.
#[cfg(feature = "c-abi")]
struct Oracle {
    /// The seat table, carried across the search's branches: a seat is
    /// interned once and reused wherever a branch returns to it.
    seats: IdentityTable,
}

/// The configuration the candidate operation reaches, or nothing when the
/// candidate is refused.
#[cfg(not(feature = "c-abi"))]
struct Oracle;

#[cfg(feature = "c-abi")]
impl Oracle {
    fn new() -> Oracle {
        Oracle {
            seats: IdentityTable::new(),
        }
    }

    /// The candidate's next configuration, computed through the adapter and
    /// the proved reducer where the shared subset reaches, and through
    /// production where the operation's shape or floor is production's own.
    fn step(&mut self, current: &Configuration, op: &SystemOperation) -> Option<Configuration> {
        match solve_adapter::fold(
            &mut self.seats,
            std::slice::from_ref(op),
            current,
            (View::new(0), Slot(0)),
        ) {
            Ok(folded) => match folded.stop {
                // Both folds consumed the operation; the reached configuration
                // is the one mapped back from the proved arrays.
                None => Some(folded.config),
                // The proved alphabet cannot carry the operation's shape:
                // production's legality decides it, and production reaches it.
                Some(Stop::Outside { .. }) => current.apply(op, Slot(0)).ok(),
                // Both folds refuse, or production refuses by a name of its own.
                Some(_) => None,
            },
            // The oracle's own counters start at zero, so only a disagreement
            // between the two folds reaches here. A disagreement is a defect
            // in the mirror or in this delegation, never an outcome of the
            // search.
            Err(fault) => panic!("the candidate {op:?} disagreed between the folds: {fault:?}"),
        }
    }
}

#[cfg(not(feature = "c-abi"))]
impl Oracle {
    fn new() -> Oracle {
        Oracle
    }

    /// The candidate's next configuration under the production fold.
    fn step(&mut self, current: &Configuration, op: &SystemOperation) -> Option<Configuration> {
        current.apply(op, Slot(0)).ok()
    }
}

/// The legal operation path from `current` to `target`, or `None` when none
/// exists: the search is exhaustive, so `None` is a proof of unreachability
/// under the rules, not a timeout. The path carries no `Nominate` operations:
/// the establishing alphabet this search walks holds none. The nomination
/// that carries the serving leader across each boundary is the Planner's to
/// place, and the host asks for it here rather than selecting any view
/// (`docs/architecture.md` Q3).
pub fn solve(current: &Configuration, target: &Configuration) -> Option<Vec<SystemOperation>> {
    fn go(
        current: &Configuration,
        target: &Configuration,
        oracle: &mut Oracle,
        visited: &mut HashSet<Vec<(u128, u32)>>,
        path: &mut Vec<SystemOperation>,
    ) -> bool {
        if shape(current) == shape(target) {
            return true;
        }
        if !visited.insert(shape(current)) {
            return false;
        }
        for op in candidates(current, target) {
            if let Some(next) = oracle.step(current, &op)
                && go(&next, target, oracle, visited, path)
            {
                path.push(op);
                return true;
            }
        }
        false
    }
    let mut path = Vec::new();
    let mut oracle = Oracle::new();
    if go(current, target, &mut oracle, &mut HashSet::new(), &mut path) {
        path.reverse();
        Some(path)
    } else {
        None
    }
}

/// One slot of the plan: its era, the view the cluster holds at its commit,
/// and the operations it carries.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Step {
    /// The slot the operation occupies.
    pub slot: Slot,
    /// The era the establishing slot establishes.
    pub era: Era,
    /// The view the cluster holds at the slot's commit.
    pub view: View,
    /// The operations the slot carries.
    pub ops: Vec<SystemOperation>,
}

impl Step {
    /// The slot's payload: one bare operation, or a batch of ordinary
    /// reconfiguration operations.
    pub fn payload(&self) -> SystemOperation {
        match self.ops.as_slice() {
            [op] => op.clone(),
            _ => SystemOperation::Batch(self.ops.clone()),
        }
    }
}

/// One intent of the Planner protocol (`docs/planner-protocol.md`): the
/// host states exactly one, with the current configuration, and never a
/// target configuration, a view, a ballot or a nomination.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Intent {
    /// Add a node or set its vote weight: a weight-0 add joins a new
    /// identity at weight zero, and an add for a held identity raises its
    /// weight to the intent's.
    Add {
        /// The identity's durable host identifier.
        system: HostId,
        /// The identity.
        node: NodeId,
        /// The weight the member ends at, in the domain {0, 1, 2}.
        weight: u32,
    },
    /// Remove a node: the identity whose weight drains to zero before it leaves.
    Remove(NodeId),
    /// Replace a node: the replacement is seated in the replaced identity's place.
    Replace {
        /// The replacement's durable host identifier.
        system: HostId,
        /// The replacement's identity.
        node: NodeId,
        /// The identity the replacement supersedes.
        replaced: NodeId,
    },
    /// Move the leadership from one identity to another, on unchanged membership.
    MoveLeadership {
        /// The identity the leadership leaves, the serving leader.
        from: NodeId,
        /// The identity the leadership moves to.
        to: NodeId,
    },
}

/// The least positive offset whose view selects `wanted` under `config`'s
/// positive-weight voters, or `None` when no view does.
fn least_view_selecting(config: &Configuration, from: View, wanted: NodeId) -> Option<u32> {
    let voters = config
        .order()
        .iter()
        .filter(|member| member.weight.0 != 0)
        .count();
    (1..=u32::try_from(voters).ok()?).find(|offset| {
        from.get()
            .checked_add(*offset)
            .and_then(|view| config.primary(View::new(view)))
            == Some(wanted)
    })
}

/// The plan for one intent (`docs/planner-protocol.md`, `docs/architecture.md`
/// Q4): the path to the intent's target with, after every establishing
/// operation that is not a scaling operation, the nomination that carries
/// the serving leader across the boundary, or `None` when no legal path
/// exists. A move-leadership intent's plan is the one nomination whose view
/// selects the identity named. The Planner names every view; the host and
/// the replica core name none.
pub fn plan(current: &Configuration, view: View, intent: &Intent) -> Option<Vec<SystemOperation>> {
    if let Intent::MoveLeadership { from, to } = intent {
        if current.primary(view) != Some(*from) {
            return None;
        }
        let offset = least_view_selecting(current, view, *to)?;
        return Some(vec![SystemOperation::Nominate { from: view, offset }]);
    }
    let weight_of = |node: &NodeId| {
        current
            .order()
            .iter()
            .find(|member| member.node == *node)
            .map(|member| member.weight.0)
    };
    let position = |node: &NodeId| {
        current
            .order()
            .iter()
            .position(|member| member.node == *node)
            .and_then(|position| u32::try_from(position).ok())
    };
    let target = match intent {
        Intent::Add {
            system,
            node,
            weight,
        } => {
            let held = current.order().iter().any(|member| member.node == *node);
            if held {
                // The weight raise is the add intent's second face: the
                // increments the member needs, or an empty plan when it
                // already ends at the intent's weight.
                let have = weight_of(node).expect("the held member's weight");
                if *weight == have {
                    Some(current.clone())
                } else if matches!(*weight, 1 | 2) && *weight > have {
                    let mut reached = current.clone();
                    for _ in have..*weight {
                        reached = reached
                            .apply(&SystemOperation::Increment(*node), Slot(0))
                            .ok()?;
                    }
                    Some(reached)
                } else {
                    return None; // a raise needs an add intent; a drain, a removal
                }
            } else {
                if *weight > 0 {
                    return None; // a fresh identity joins at weight zero (R2)
                }
                let end = u32::try_from(current.order().len()).ok()?;
                Some(
                    current
                        .apply(
                            &SystemOperation::Join {
                                system: *system,
                                node: *node,
                                position: end,
                            },
                            Slot(0),
                        )
                        .ok()?,
                )
            }
        }
        Intent::Remove(node) => {
            if !current.order().iter().any(|member| member.node == *node) {
                // The identity is already gone: an empty plan answers the
                // intent, the idempotent removal.
                return Some(Vec::new());
            }
            let mut reached = current.clone();
            for _ in 0..weight_of(node)? {
                reached = reached
                    .apply(&SystemOperation::Decrement(*node), Slot(0))
                    .ok()?;
            }
            Some(
                reached
                    .apply(&SystemOperation::Leave(*node), Slot(0))
                    .ok()?,
            )
        }
        Intent::Replace {
            system,
            node,
            replaced,
        } => {
            let steps = weight_of(replaced)?;
            let at = position(replaced)?;
            let mut reached = current
                .apply(
                    &SystemOperation::Join {
                        system: *system,
                        node: *node,
                        position: at,
                    },
                    Slot(0),
                )
                .ok()?;
            for _ in 0..steps {
                reached = reached
                    .apply(&SystemOperation::Increment(*node), Slot(0))
                    .ok()?;
            }
            for _ in 0..steps {
                reached = reached
                    .apply(&SystemOperation::Decrement(*replaced), Slot(0))
                    .ok()?;
            }
            Some(
                reached
                    .apply(&SystemOperation::Leave(*replaced), Slot(0))
                    .ok()?,
            )
        }
        Intent::MoveLeadership { .. } => unreachable!("a move of the leadership returned above"),
    };
    let path = solve(current, &target?)?;
    let leader = current.primary(view)?;
    let mut running = current.clone();
    let mut serving = view;
    let mut plan = Vec::with_capacity(path.len() * 2);
    for operation in path {
        running = running.apply(&operation, Slot(0)).ok()?;
        plan.push(operation.clone());
        if matches!(operation, SystemOperation::Double | SystemOperation::Halve) {
            continue;
        }
        if let Some(offset) = least_view_selecting(&running, serving, leader) {
            plan.push(SystemOperation::Nominate {
                from: serving,
                offset,
            });
            serving = View::new(serving.get() + offset);
        }
    }
    Some(plan)
}

/// The fold's running state: the configuration reached, the counters, and the
/// steps emitted so far.
struct Running {
    /// The configuration the folded operations have reached.
    base: Configuration,
    /// The era the fold's start carried, one successor per establishing slot.
    era: Era,
    /// The view the fold's start carried, moved by nominations alone.
    view: View,
    /// The slot the fold's start carried, one successor per slot.
    slot: Slot,
    /// The steps emitted so far, one per folded operation.
    steps: Vec<Step>,
}

impl Running {
    /// The production fold of one operation: the next slot, the establishment
    /// of the successor era, or the nomination's view move in its own slot.
    fn step(&mut self, op: &SystemOperation) -> Option<()> {
        self.slot = self.slot.next()?;
        self.base = self.base.apply(op, self.slot).ok()?;
        if let SystemOperation::Nominate { offset, .. } = op {
            self.view = View::new(self.view.get().checked_add(*offset)?);
        } else {
            self.era = self.era.next()?;
        }
        self.steps.push(Step {
            slot: self.slot,
            era: self.era,
            view: self.view,
            ops: vec![op.clone()],
        });
        Some(())
    }
}

/// Whether the adapter can seat the operation's identity binding: a join of
/// a seated node names the host its row holds, and the adapter seats every
/// member of the base configuration before a run's first operation, so the
/// same holds for a member the rows do not carry yet.
#[cfg(feature = "c-abi")]
fn seatable(rows: &[(HostId, NodeId)], base: &Configuration, op: &SystemOperation) -> bool {
    match op {
        SystemOperation::Join { system, node, .. } => {
            let seated = rows
                .iter()
                .find(|(_, seated)| *seated == *node)
                .map(|(host, _)| host)
                .or_else(|| {
                    base.order()
                        .iter()
                        .find(|member| member.node == *node)
                        .map(|member| &member.system)
                });
            seated.is_none_or(|host| *host == *system)
        }
        _ => true,
    }
}

/// Whether every member the base configuration holds is seated under the
/// host binding its row records: the adapter seats the whole base before a
/// run, so a member the table can seat only by rebinding it — the work of a
/// joining pair under production handling — puts the whole run under
/// production.
#[cfg(feature = "c-abi")]
fn table_seats(rows: &[(HostId, NodeId)], base: &Configuration) -> bool {
    base.order().iter().all(|member| {
        rows.iter()
            .find(|(_, seated)| *seated == member.node)
            .is_none_or(|(host, _)| *host == member.system)
    })
}

/// What a proved run of the path leaves the fold to do next.
#[cfg(feature = "c-abi")]
enum Turn {
    /// The operation after the run opens another proved run.
    Proved,
    /// The fold refuses the path: both folds refused the operation, or
    /// production refused by a name of its own.
    Refused,
    /// The operation after the run is production's again.
    Production,
}

/// Fold one run of the path through the adapter and the proved reducer: the
/// leading operations the adapter can carry, up to where the shared subset
/// ends. The steps the run consumed are pushed onto the fold's running
/// state; the fold stops where both folds refuse.
#[cfg(feature = "c-abi")]
fn proved_run(
    seats: &mut IdentityTable,
    path: &[SystemOperation],
    at: &mut usize,
    running: &mut Running,
) -> Option<Turn> {
    let handable = if table_seats(seats.rows(), &running.base) {
        path[*at..]
            .iter()
            .take_while(|op| seatable(seats.rows(), &running.base, op))
            .count()
    } else {
        // The base holds a member whose host binding the table can seat only
        // by rebinding it: production folds the rest of the path alone.
        0
    };
    if handable == 0 {
        // The head operation binds an identity the table can seat only by
        // rebinding it: production folds it alone.
        return Some(Turn::Production);
    }
    // The adapters count the era from the base configuration's own; the
    // cross-check of that counter holds only when the fold's start era is
    // the same. The slot and the view always start where the fold hands them
    // over, so their cross-check holds unconditionally.
    let era_aligned = running.era == running.base.era();
    let folded = match solve_adapter::fold(
        seats,
        &path[*at..*at + handable],
        &running.base,
        (running.view, running.slot),
    ) {
        Ok(folded) => folded,
        // The era or the slot space ran out: the fold refuses the path.
        Err(Fault::CounterExhausted) => return None,
        // A disagreement between the two folds is a defect in the mirror or
        // in this delegation, never an outcome of a lawful path.
        Err(fault) => panic!("the fold met a disagreement between the folds: {fault:?}"),
    };
    for op in &path[*at..*at + folded.consumed] {
        // Every operation of the shared subset is establishing: the era
        // advances at every slot of a proved run.
        running.slot = running.slot.next()?;
        running.era = running.era.next()?;
        running.steps.push(Step {
            slot: running.slot,
            era: running.era,
            view: running.view,
            ops: vec![op.clone()],
        });
    }
    assert_eq!(
        folded.view, running.view,
        "the proved reducer's view counter disagreed with the fold's"
    );
    assert_eq!(
        folded.slot, running.slot,
        "the proved reducer's slot counter disagreed with the fold's"
    );
    if era_aligned {
        assert_eq!(
            folded.era, running.era,
            "the proved reducer's era counter disagreed with the fold's"
        );
    }
    running.base = folded.config;
    *at += folded.consumed;
    Some(match folded.stop {
        Some(Stop::Shared { .. } | Stop::ProductionOwned { .. }) => Turn::Refused,
        Some(Stop::Outside { .. }) => Turn::Production,
        None if *at < path.len() => Turn::Production,
        None => Turn::Proved,
    })
}

/// The reduce-left fold: one establishing step per path operation. The era
/// advances at every establishing slot. A standalone [`SystemOperation::Nominate`]
/// occupies its own slot without establishing an era: the step's era is
/// unchanged and the reported view advances by the strictly positive offset
/// (§8.7.3 keeps named views without wraparound). Legality stays
/// [`Configuration::apply`]'s, so a zero offset and a batch-borne nomination
/// are refused by name. The host drives the leader-preserving view change
/// across each resulting era boundary; the fold emits no nominations.
///
/// Where the shared subset of [`crate::solve_adapter`] reaches, the
/// computation delegates to the proved reducer through the adapter, and the
/// two folds are checked against each other; where it does not — genesis,
/// batches, interior joins, nominations, the total-weight floor, the
/// membership cap, the era space — the operation folds under production
/// alone, with its named refusals.
pub fn fold(
    path: &[SystemOperation],
    current: &Configuration,
    start: (Era, View, Slot),
) -> Option<Vec<Step>> {
    let (era, view, slot) = start;
    let mut running = Running {
        base: current.clone(),
        era,
        view,
        slot,
        steps: Vec::with_capacity(path.len()),
    };
    let mut at = 0;
    #[cfg(feature = "c-abi")]
    let mut seats = IdentityTable::new();

    while at < path.len() {
        // Where the shared subset reaches, the run computes through the
        // adapter and the proved reducer; the fold stops where both refuse.
        #[cfg(feature = "c-abi")]
        match proved_run(&mut seats, path, &mut at, &mut running)? {
            Turn::Proved => continue,
            Turn::Refused => return None,
            Turn::Production => {}
        }

        // Genesis, batches, interior joins, nominations and every other
        // operation outside the shared subset fold under production alone.
        running.step(&path[at])?;
        at += 1;
    }
    Some(running.steps)
}
