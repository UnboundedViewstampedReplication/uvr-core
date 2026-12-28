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
//! standalone `Nominate` remains a manual rotation instrument; the solver
//! emits none, and the host crosses each era boundary by a leader-preserving
//! view change (`docs/uvr-protocols.md`, the NOMINATE chapter).

use crate::configuration::{Configuration, MAX_WEIGHT, SystemOperation};
use crate::ids::{Era, NodeId, Slot, View};
use std::collections::HashSet;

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
        if at(target, m.node) == 0 && current.len() > 2 {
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

/// The legal operation path from `current` to `target`, or `None` when none
/// exists: the search is exhaustive, so `None` is a proof of unreachability
/// under the rules, not a timeout. The path carries no `Nominate` operations:
/// manual view rotation is outside the solver's establishing schedules.
pub fn solve(current: &Configuration, target: &Configuration) -> Option<Vec<SystemOperation>> {
    fn go(
        current: &Configuration,
        target: &Configuration,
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
            if let Ok(next) = current.apply(&op, Slot(0))
                && go(&next, target, visited, path)
            {
                path.push(op);
                return true;
            }
        }
        false
    }
    let mut path = Vec::new();
    if go(current, target, &mut HashSet::new(), &mut path) {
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

/// The reduce-left fold: one establishing step per path operation. The era
/// advances at every establishing slot. A standalone [`SystemOperation::Nominate`]
/// occupies its own slot without establishing an era: the step's era is
/// unchanged and the reported view advances by the strictly positive offset
/// (§8.7.3 keeps named views without wraparound). Legality stays
/// [`Configuration::apply`]'s, so a zero offset and a batch-borne nomination
/// are refused by name. The host drives the leader-preserving view change
/// across each resulting era boundary; the fold emits no nominations.
pub fn fold(
    path: &[SystemOperation],
    current: &Configuration,
    start: (Era, View, Slot),
) -> Option<Vec<Step>> {
    let (mut era, mut view, mut slot) = start;
    let mut base = current.clone();
    let mut steps = Vec::with_capacity(path.len());
    for op in path {
        slot = slot.next()?;
        base = base.apply(op, slot).ok()?;
        if let SystemOperation::Nominate { offset, .. } = op {
            view = View::new(view.get().checked_add(*offset)?);
        } else {
            era = era.next()?;
        }
        steps.push(Step {
            slot,
            era,
            view,
            ops: vec![op.clone()],
        });
    }
    Some(steps)
}
