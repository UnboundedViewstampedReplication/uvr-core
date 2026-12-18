//! The ingress ruling: the ballot and slot discipline every content message
//! passes before its handler may run.
//!
//! The law is slot-drop-first: a message whose slot sits at or below the
//! receiver's committed frontier is dropped whole, whatever its ballot
//! carries, BEFORE the ballot is compared. A higher ballot riding
//! committed-slot traffic is therefore refused rather than obeyed, the
//! promise does not ratchet on it, and the content handlers below the guard
//! (`replica`'s Prepare and Commit paths) never see it. One boundary: a
//! node still at its boot fence keeps the fence's own ingress, see
//! [`guard_at_boot_fence`]; the fence's adoption and retransmission
//! discipline rides same-view content the serving node would drop.
//!
//! # What the drop foregoes, and why it is free
//!
//! The drop is a refinement of the model, not a weakening of it. The safety
//! proofs' environment already admits message loss, and delivery is never
//! assumed anywhere: a guard that deterministically drops an arrival is
//! indistinguishable, to every proof and to every peer, from the network
//! losing it. What the model's ratchet is denied by the drop is only
//! redundant view gossip riding content the receiver has already committed:
//! no data is lost, a committed slot already holds its data by quorum; no
//! progress is lost, progress concerns uncommitted slots; and the view news
//! the message carried is learned from current traffic by any reachable
//! node, and on its first leader attempt by an unreachable one. The checked
//! corroboration is recorded in
//! `formal/uvr-lean/evidence/guard-order-fence-precedes-slot.md`: the
//! cross-slot discharge holds under the weaker ratchet too, belt and braces
//! on top of the refinement argument.
//!
//! # Scope, and the boundary the guard does not cross
//!
//! The guard covers the content class, [`crate::wire::Tag::Prepare`] and
//! [`crate::wire::Tag::Commit`], the messages whose payload is log content at
//! a slot. The view-change class, [`crate::wire::Tag::StartViewChange`],
//! [`crate::wire::Tag::DoViewChange`] and [`crate::wire::Tag::StartView`],
//! keeps its own qualification in `replica`'s view-change paths: those
//! messages carry no content slot (their header slot is a correlation
//! token), their ballots are fenced by the view-change rules of §9.1, and
//! routing them through this table would drop every fence vote at the
//! no-slot sentinel. The transfer class (`GetState`, `NewState`) and the
//! acknowledgement class (`PrepareOk`, `FuseOk`) are likewise qualified
//! where they are handled.
//!
//! The capability: [`Admitted`] is minted only here. A content handler takes
//! it in its signature, so the compiler proves the guard ran, no handler can
//! be reached without the guard's decision, and no `unsafe` and no runtime
//! check are involved. The permission is the type.

use core::cmp::Ordering;

use crate::ids::{Ballot, Slot};
use crate::observe::Diagnostic;

/// The proof the ingress guard admitted a message: the capability the content
/// handlers require.
///
/// The field is private and no public constructor exists outside this
/// module's [`guard`] and [`guard_at_boot_fence`], so a value of this type can
/// only have been minted by the guard's `Continue` arm, which is why a
/// handler that takes one is a handler the guard cleared. The view the
/// message was admitted under is carried with the proof so the handler
/// serves the ballot it was actually admitted for, not a re-read of state
/// the guard already compared against.
#[derive(Clone, Copy, Debug)]
pub struct Admitted {
    view: Ballot,
}

impl Admitted {
    /// The view the guard admitted the message under: equal to the node's
    /// current view at admission, the only arm that mints.
    pub fn view(self) -> Ballot {
        self.view
    }
}

/// Why the guard dropped a message. The reason is carried, not re-derived at
/// the call site: two copies of an inequality are two chances to get it
/// wrong, and the drop's name is part of the ruling, so the ruling states
/// it here.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Dropped {
    /// The message's slot sits at or below the committed frontier, so the
    /// content is already durable: the ruling's first law, whatever the
    /// ballot carries.
    StaleSlot {
        /// The slot the message offered: the entry's slot for a Prepare, the
        /// carried frontier for a Commit.
        slot: Slot,
        /// The receiver's committed frontier at the drop.
        committed: Slot,
    },
    /// The ballot is behind the promise, or a higher ballot arrived at a
    /// node still inside its boot fence, whose §10 carve-out refuses to
    /// fence into the advertised view (`docs/uvr-protocols.md`, the
    /// reincarnation chapter §10): adopting it would leave the boot fence
    /// behind, and the node's only route back through it, its own fetch, is
    /// lost with the fence.
    ViewMismatch {
        /// The view the message named.
        got: Ballot,
        /// The node's current view.
        current: Ballot,
    },
}

impl Dropped {
    /// The drop's observable name, stated by the ruling rather than
    /// reconstructed by whichever handler would have dropped it.
    pub fn diagnostic(self) -> Diagnostic {
        match self {
            Dropped::StaleSlot { slot, committed } => Diagnostic::StaleSlot { slot, committed },
            Dropped::ViewMismatch { got, current } => Diagnostic::ViewMismatch { got, current },
        }
    }
}

/// The guard's whole answer for one content message.
#[derive(Clone, Copy, Debug)]
pub enum Decision {
    /// The message is dropped whole; the named reason is its diagnostic.
    Drop(Dropped),
    /// A higher ballot from a sender the message's view legitimises: the
    /// staleness signal of §10. The caller fences into exactly this ballot
    /// and fetches; the message itself installs nothing (§13.4).
    Promise(Ballot),
    /// The message is admitted: its content handler may run, and the proof
    /// travels with it.
    Continue(Admitted),
}

/// The guard itself: the slot relation first, then the whole-ballot
/// comparison.
///
/// A ballot is compared whole or not at all. The comparison is on the
/// packed word's total order, which is the `(era, view)` order, so a piece
/// of a ballot is never consulted, and this table is the single place the
/// ingress law is stated.
///
/// No `unsafe`, no clock, no configuration lookup: the inputs are the two
/// frontiers and the two ballots, and the answer is total.
pub fn guard(slot: Slot, committed: Slot, incoming: Ballot, promised: Ballot) -> Decision {
    // The ruling's first law: content at or below the committed frontier is
    // already durable, so it is dropped before any ballot is read. A higher
    // ballot riding such content is gossip, not a staleness signal the
    // promise must answer.
    if slot <= committed {
        return Decision::Drop(Dropped::StaleSlot { slot, committed });
    }
    match incoming.cmp(&promised) {
        Ordering::Less => Decision::Drop(Dropped::ViewMismatch {
            got: incoming,
            current: promised,
        }),
        Ordering::Equal => Decision::Continue(Admitted { view: incoming }),
        Ordering::Greater => Decision::Promise(incoming),
    }
}

/// The boot-fence variant of the guard: the §10 carve-out
/// (`docs/uvr-protocols.md`, the reincarnation chapter §10).
///
/// A node still at its boot fence (`Rejoining` or `Joining` at `current ==
/// retained`) keeps the fence's own ingress discipline, which predates the
/// slot law and must: the legitimate stream's same-view traffic at or below
/// the committed frontier is exactly what the fence lives on. The genesis
/// bootstrap's adoption vehicle is the leader's commit announcement at a
/// frontier the provisioned node already holds committed (its history is
/// pre-journaled at provision), the reopened member re-enters `Normal` the
/// same way, and the reincarnated standby takes the committed operations
/// the memo stream carries. Dropping that class would leave every
/// boot-fenced node fenced until unrelated traffic advances the frontier,
/// and an idle fresh cluster would never form at all.
///
/// The carve-out is narrow in the one direction the ruling cares about: a
/// higher ballot is REFUSED, never obeyed. Adopting the advertised view
/// would leave the boot fence behind, and the node's only route back
/// through it, its own fetch, is lost with the fence, so the `Promise` arm
/// becomes the same named view-mismatch drop the view comparison would
/// publish: the node neither fences nor serves the higher view. A node at
/// its boot fence cannot ratchet, so the livelock the slot law forecloses
/// for a serving node cannot occur here.
pub fn guard_at_boot_fence(
    slot: Slot,
    committed: Slot,
    incoming: Ballot,
    promised: Ballot,
) -> Decision {
    // The slot and committed parameters are deliberately unread: at the
    // boot fence the slot law is suspended whole (the fence's content
    // discipline is the handler's own, below the guard), and the ballot
    // alone decides. The signature keeps the fence's variant recognisable
    // as the guard's sibling.
    let _ = (slot, committed);
    match incoming.cmp(&promised) {
        Ordering::Less => Decision::Drop(Dropped::ViewMismatch {
            got: incoming,
            current: promised,
        }),
        Ordering::Equal => Decision::Continue(Admitted { view: incoming }),
        Ordering::Greater => Decision::Drop(Dropped::ViewMismatch {
            got: incoming,
            current: promised,
        }),
    }
}
