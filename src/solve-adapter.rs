//! The adapter between the production reconfiguration fold and the
//! Verus-proved reducer: production values in, proved values out, and back.
//!
//! The production fold is [`crate::configuration::Configuration::apply`]; the
//! proved reducer is `solver_verus::reduce_indexed`, reached through the
//! `c-abi` feature. The adapter is one pure module: a plan of
//! [`SystemOperation`] values is mapped onto the proved alphabet, folded by
//! the proved reducer, and the reached configuration is mapped back through
//! the checked constructor ([`Snapshot::inflate`]). The adapter holds no
//! legality of its own: every refusal it reports is one fold's or the other's.
//!
//! # The identity table
//!
//! The proved arrays name members by an `i64`; production names a member by a
//! pair of 128-bit values, a [`HostId`] and a [`NodeId`]. No injective map from
//! 128 bits to 64 exists, so identities never cross as numbers. An
//! [`IdentityTable`] carries each pair in a row, and row `i` is the proved
//! value `i + 1`: zero and the negatives are never a seat, so the proved
//! absent sentinel `-1` cannot collide with a member. Rows are append-only,
//! a departed member's row is kept, and a pair that returns reuses its row,
//! so the table is a bijection between the pairs it holds and their seats.
//! Membership order is never the table's business: the proved arrays carry
//! the succession order exactly as production does.
//!
//! # The shared subset
//!
//! The proved alphabet and the proved legality are narrower than
//! production's, and the adapter names the boundary rather than papering over
//! it. A plan folds under the proved reducer for as long as every operation
//! is inside the shared subset; at the first operation outside it the fold
//! stops and reports why ([`Stop`]):
//!
//! * [`Outside::Genesis`] and [`Outside::Batch`]: genesis and batches are
//!   not plan operations the reducer consumes one by one.
//! * [`Outside::InteriorJoin`]: [`SystemOperation::Join`] inserts at a
//!   succession position; the proved join appends. Only a join at the end of
//!   the sequence, which an append represents exactly, is shared.
//! * [`Outside::Nomination`]: a standalone nomination keeps its own slot in
//!   production; the proved reducer places a nomination by its context. The
//!   nomination is left to production.
//! * [`Stop::ProductionOwned`]: the operation has a seat in the proved
//!   alphabet but production refuses it by a name the proved legality does
//!   have: the total-weight floor, the membership cap, the era space.
//! * [`Stop::Shared`]: both folds refuse the operation, under one name.
//!
//! Inside the shared subset the two folds are checked against each other at
//! every step: they must agree on legality, and the configuration mapped back
//! from the proved arrays must equal the configuration production reached. A
//! disagreement is a [`Fault`], never an outcome.
//!
//! Nothing here replaces [`crate::solve`]; operations outside the subset stay
//! under production handling with their named refusals.

use crate::configuration::{
    ConfigError, Configuration, MAX_WEIGHT, Member, Snapshot, SystemOperation, Weight,
};
use crate::ids::{Era, HostId, NodeId, Slot, View};
use solver_verus::{Config, Op, reduce_indexed};

/// The proved configuration and operation shapes, re-exported so a consumer
/// names them without depending on the proof crate directly.
pub use solver_verus::{Config as ProvedConfig, Op as ProvedOp};

/// The bijection between production member identities and proved seats:
/// row `i` is the proved value `i + 1`. Rows are appended and never reused for
/// a different pair.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct IdentityTable {
    rows: Vec<(HostId, NodeId)>,
}

/// An operation shape the proved alphabet cannot represent without loss.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outside {
    /// A genesis operation: [`SystemOperation::Void`] or [`SystemOperation::Init`].
    Genesis,
    /// A [`SystemOperation::Batch`].
    Batch,
    /// A join at a position before the end of the sequence; `position` is the
    /// one it named.
    InteriorJoin {
        /// The succession position the join named.
        position: u32,
    },
    /// A standalone [`SystemOperation::Nominate`].
    Nomination,
}

/// Why the fold stopped at an operation of the plan.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stop {
    /// Both folds refuse the operation, under this production name.
    Shared {
        /// The index of the operation in the plan.
        at: usize,
        /// The refusal, by name.
        error: ConfigError,
    },
    /// Production refuses the operation by a name the proved legality has no
    /// seat for; the operation stays under production handling.
    ProductionOwned {
        /// The index of the operation in the plan.
        at: usize,
        /// The refusal, by name.
        error: ConfigError,
    },
    /// The operation's shape is outside the proved alphabet.
    Outside {
        /// The index of the operation in the plan.
        at: usize,
        /// What is outside.
        operation: Outside,
    },
}

/// A disagreement between the two folds, or a value one side cannot express.
/// Never an outcome of a lawful plan: a fault is a defect in this module or in
/// the proved mirror.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Fault {
    /// A join binds a seated node to a host other than the one its row holds.
    IdentityRebound {
        /// The node.
        node: NodeId,
        /// The host its row holds.
        seated: HostId,
        /// The host the join named.
        joined: HostId,
    },
    /// The proved arrays name a seat the table does not hold.
    Unseated {
        /// The proved value.
        ordinal: i64,
    },
    /// The proved arrays hold a weight outside the production domain.
    WeightOutOfRange {
        /// The seat.
        ordinal: i64,
        /// The weight.
        weight: i64,
    },
    /// The configuration mapped back from the proved arrays is outside the
    /// fold's domain, so the checked constructor refused it.
    OutOfDomain(ConfigError),
    /// The two folds disagree on the legality of one operation.
    Legality {
        /// The index of the operation in the plan.
        at: usize,
    },
    /// The configuration mapped back from the proved arrays differs from the
    /// one production reached under the same operations.
    Drift {
        /// The number of operations both folds had applied.
        consumed: usize,
    },
    /// The proved counters overflow a production counter.
    CounterExhausted,
}

impl IdentityTable {
    /// An empty table.
    #[must_use]
    pub fn new() -> IdentityTable {
        IdentityTable { rows: Vec::new() }
    }

    /// The rows, in seat order: row `i` is the proved value `i + 1`.
    #[must_use]
    pub fn rows(&self) -> &[(HostId, NodeId)] {
        &self.rows
    }

    /// The seat of a node already in the table, with its host.
    fn seated(&self, node: NodeId) -> Option<(usize, HostId)> {
        self.rows
            .iter()
            .position(|(_, n)| *n == node)
            .map(|at| (at, self.rows[at].0))
    }

    /// The seat of a pair, appending its row when the table does not hold it.
    fn intern(&mut self, system: HostId, node: NodeId) -> Result<i64, Fault> {
        if let Some((at, seated)) = self.seated(node) {
            if seated != system {
                return Err(Fault::IdentityRebound {
                    node,
                    seated,
                    joined: system,
                });
            }
            return Ok(row_seat(at));
        }
        self.rows.push((system, node));
        Ok(row_seat(self.rows.len() - 1))
    }

    /// The proved seat of a node of a configuration under production, seating
    /// every member first.
    fn seat_of_member(&mut self, member: &Member) -> Result<i64, Fault> {
        self.intern(member.system, member.node)
    }

    /// The configuration in the proved shape, seating every member. The
    /// succession order is the proved array order.
    fn proved_config(&mut self, current: &Configuration) -> Result<Config, Fault> {
        let mut nodes = Vec::with_capacity(current.order().len());
        let mut weights = Vec::with_capacity(current.order().len());
        for member in current.order() {
            nodes.push(self.seat_of_member(member)?);
            weights.push(i64::from(member.weight.0));
        }
        Ok(Config { nodes, weights })
    }

    /// The production operation in the proved shape, seating a joining pair.
    /// The caller has already checked the shape is inside the shared subset.
    fn proved_operation(&mut self, op: &SystemOperation) -> Result<Op, Fault> {
        Ok(match op {
            SystemOperation::Increment(node) => Op::Increment(self.seat(*node)?),
            SystemOperation::Decrement(node) => Op::Decrement(self.seat(*node)?),
            SystemOperation::Leave(node) => Op::Leave(self.seat(*node)?),
            SystemOperation::Double => Op::Double,
            SystemOperation::Halve => Op::Halve,
            SystemOperation::Join { system, node, .. } => Op::Join(self.intern(*system, *node)?),
            SystemOperation::Void
            | SystemOperation::Init { .. }
            | SystemOperation::Nominate { .. }
            | SystemOperation::Batch(_) => {
                unreachable!("the shared subset holds none of these shapes")
            }
        })
    }

    /// The seat of a node the configuration already holds.
    fn seat(&self, node: NodeId) -> Result<i64, Fault> {
        self.seated(node)
            .map(|(at, _)| row_seat(at))
            .ok_or(Fault::Unseated { ordinal: 0 })
    }

    /// The proved configuration mapped back to production, through the checked
    /// constructor. `era` is the era the configuration establishes.
    ///
    /// # Errors
    ///
    /// [`Fault::Unseated`] when the arrays name a seat the table does not hold
    /// or are of different lengths, [`Fault::WeightOutOfRange`] when a weight
    /// is outside the production domain, and [`Fault::OutOfDomain`] when the
    /// checked constructor refuses the mapped membership.
    pub fn inflate(&self, proved: &Config, era: Era) -> Result<Configuration, Fault> {
        if proved.nodes.len() != proved.weights.len() {
            return Err(Fault::Unseated { ordinal: 0 });
        }
        let mut order = Vec::with_capacity(proved.nodes.len());
        for (ordinal, weight) in proved.nodes.iter().zip(&proved.weights) {
            let at = usize::try_from(ordinal - 1)
                .ok()
                .and_then(|at| self.rows.get(at).copied())
                .ok_or(Fault::Unseated { ordinal: *ordinal })?;
            let weight = u32::try_from(*weight)
                .ok()
                .filter(|w| *w <= MAX_WEIGHT)
                .ok_or(Fault::WeightOutOfRange {
                    ordinal: *ordinal,
                    weight: *weight,
                })?;
            order.push(Member {
                system: at.0,
                node: at.1,
                weight: Weight(weight),
            });
        }
        Snapshot { era, order }
            .inflate()
            .map_err(Fault::OutOfDomain)
    }
}

/// The seat of row `at`: rows are numbered from one.
fn row_seat(at: usize) -> i64 {
    i64::try_from(at).expect("a membership-capped table") + 1
}

/// Whether production refuses this operation under a name the proved
/// legality also has, so both folds refuse it alike. The names the proved
/// legality has no seat for are listed in the module documentation.
fn is_shared(error: ConfigError) -> bool {
    matches!(
        error,
        ConfigError::NotAMember(_)
            | ConfigError::DuplicateNode(_)
            | ConfigError::WeightCapExceeded { .. }
            | ConfigError::WeightUnderflow(_)
            | ConfigError::NonZeroWeight(_)
            | ConfigError::OddWeight(_)
    )
}

/// Why an operation's shape is outside the proved alphabet, if it is. A join
/// is inside only at the end of the sequence, where an append represents it.
fn outside(op: &SystemOperation, current: &Configuration) -> Option<Outside> {
    match op {
        SystemOperation::Void | SystemOperation::Init { .. } => Some(Outside::Genesis),
        SystemOperation::Batch(_) => Some(Outside::Batch),
        SystemOperation::Nominate { .. } => Some(Outside::Nomination),
        SystemOperation::Join { position, .. } if *position != current.len() => {
            Some(Outside::InteriorJoin {
                position: *position,
            })
        }
        SystemOperation::Join { .. }
        | SystemOperation::Increment(_)
        | SystemOperation::Decrement(_)
        | SystemOperation::Double
        | SystemOperation::Halve
        | SystemOperation::Leave(_) => None,
    }
}

/// One plan folded through both folds, as far as the shared subset reaches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Folded {
    /// The configuration reached, mapped back from the proved arrays.
    pub config: Configuration,
    /// The era the configuration establishes.
    pub era: Era,
    /// The view the plan leaves the cluster holding.
    pub view: View,
    /// The slot the last consumed operation occupies, or the starting slot
    /// when the plan consumed nothing.
    pub slot: Slot,
    /// How many operations of the plan both folds consumed.
    pub consumed: usize,
    /// The proved reducer's own result, verbatim.
    pub proved: solver_verus::Result,
    /// Why the fold stopped short of the plan's end, if it did.
    pub stop: Option<Stop>,
}

/// Fold a plan through the proved reducer and back, as far as the shared
/// subset reaches.
///
/// The operations before the stop are applied by both folds and checked
/// against each other; the configuration handed back is the one mapped back
/// from the proved arrays. The era is `current`'s, advanced once per
/// establishing operation as the proved reducer counted them; the view and
/// the slot start at `start` and advance as it counted them. A refused
/// operation that names an identity the table does not hold is never handed
/// to the proved reducer: production's refusal stands alone, by name. A
/// [`Stop`] is part of the result; a [`Fault`] is not.
///
/// # Errors
///
/// Every [`Fault`] variant: a disagreement between the folds or a proved
/// value that maps to nothing in production.
pub fn fold(
    table: &mut IdentityTable,
    path: &[SystemOperation],
    current: &Configuration,
    start: (View, Slot),
) -> Result<Folded, Fault> {
    let proved_start = table.proved_config(current)?;
    let mut shadow = current.clone();
    let mut mapped: Vec<Op> = Vec::with_capacity(path.len());
    let mut stop = None;
    // Whether the operation the fold stopped on was handed to the proved
    // reducer: an applied one always is, a shared refusal is when it has a seat.
    let mut stopped_on_handed = false;
    for (at, op) in path.iter().enumerate() {
        if let Some(operation) = outside(op, &shadow) {
            stop = Some(Stop::Outside { at, operation });
            break;
        }
        match shadow.apply(op, Slot(0)) {
            Ok(next) => {
                mapped.push(table.proved_operation(op)?);
                stopped_on_handed = true;
                shadow = next;
            }
            Err(error) if is_shared(error) => {
                match table.proved_operation(op) {
                    // The proved reducer refuses it too, under its own rule.
                    Ok(proved_op) => {
                        mapped.push(proved_op);
                        stopped_on_handed = true;
                    }
                    // The operation names an identity that was never a
                    // member: there is no seat to hand it, and production's
                    // refusal is the only one.
                    Err(Fault::Unseated { ordinal: 0 }) => stopped_on_handed = false,
                    Err(fault) => return Err(fault),
                }
                stop = Some(Stop::Shared { at, error });
                break;
            }
            Err(error) => {
                stop = Some(Stop::ProductionOwned { at, error });
                break;
            }
        }
    }

    let proved = reduce_indexed(proved_start, &mapped);
    // The proved reducer consumed every operation but a handed refusal.
    let expected = match stop {
        Some(Stop::Shared { .. }) if stopped_on_handed => mapped.len().checked_sub(1),
        _ => Some(mapped.len()),
    };
    if Some(proved.consumed) != expected {
        return Err(Fault::Legality {
            at: stop.map_or(mapped.len(), |s| match s {
                Stop::Shared { at, .. }
                | Stop::ProductionOwned { at, .. }
                | Stop::Outside { at, .. } => at,
            }),
        });
    }

    let era = Era::new(advance(proved.eras, current.era().get())?);
    let view = View::new(advance(proved.views, start.0.get())?);
    let config = table.inflate(&proved.config, era)?;
    if config != shadow {
        return Err(Fault::Drift {
            consumed: proved.consumed,
        });
    }
    let slot = advance_u64(proved.slots, start.1.0)?;
    Ok(Folded {
        config,
        era,
        view,
        slot: Slot(slot),
        consumed: proved.consumed,
        proved,
        stop,
    })
}

/// Add a proved counter to a `u32` production counter, or report that the
/// production counter would wrap.
fn advance(by: i64, start: u32) -> Result<u32, Fault> {
    u32::try_from(by)
        .ok()
        .and_then(|by| start.checked_add(by))
        .ok_or(Fault::CounterExhausted)
}

/// Add a proved counter to a `u64` production counter.
fn advance_u64(by: i64, start: u64) -> Result<u64, Fault> {
    u64::try_from(by)
        .ok()
        .and_then(|by| start.checked_add(by))
        .ok_or(Fault::CounterExhausted)
}
