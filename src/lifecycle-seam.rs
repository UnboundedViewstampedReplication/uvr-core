//! The boot gate: the marker transition machine, the host's durable-write
//! boundary, and the typestate driver that owns the clean-stop write
//! schedule (`docs/uvr-io-obligations.md`, the boot-gate chapter).
//!
//! The crate owns the machine, which marker, which copies, when, and in
//! what order. The host owns the writes: it implements
//! [`LifecycleStore`] with its durable mechanics (a superblock quorum, or
//! plain marker files in a test) and plugs it into the driver. The stop
//! schedule is fixed by the types: a transition called out of order has
//! no type to be called on. Every boot only reads and classifies the
//! marker record, and the classification's verdict is carried in proof
//! tokens no host can construct.
//!
//! Mandated versus advisory. The only read that makes a decision is the
//! quorum read of `Stopped`: a 2-of-4 `Stopped` verdict is the clean
//! stop, so no identifier is minted and the node follows the standard
//! VR data sync path as a voting member of the cluster. Any other
//! verdict mints. The mandatory writes are two: the post-flush
//! `Stopped` write on the stop path, which marks the record clean, and
//! the boot write on the start path, which clears the `Stopped`
//! markers so a crash after a clean resume cannot read clean. Without
//! that start-path write the node loops amnesiac. Every other marker
//! (`Stopping`, and which of `Resuming` or `Joining` the boot write
//! carries) is advisory: it is there for direct read-only tooling to
//! improve the observability of the protocol state, and it is not
//! required for safety.
//!
//! A crash is the absence of transitions, no write, no state, nothing
//! (`docs/uvr-protocols.md`, the reincarnation chapter §1: a crash is final for the protocol
//! identity).

use crate::ids::NodeId;

/// One superblock copy's marker (`docs/uvr-io-obligations.md`, the boot-gate chapter §2): one state of the ordered marker
/// transition system. Each state names the transition that must have
/// completed for it to exist:
///
/// ```text
/// Running ──stop──> Stopping ──drain──> Stopped ──boot, 2-of-4──> same identity
///                   (4x write)  flush     (4x write)             (host writes
///                               WALs + grids                       Resuming 4x)
/// Running ──crash──> (markers unchanged) ──boot, no 2-of-4 Stopped──> fresh identity
///                                                        (host writes Joining 4x)
/// ```
///
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Marker {
    /// Advisory, not required for safety. The stop command was received
    /// (`Running ──stop──> Stopping`, 4x): the node has stopped sending
    /// and the drain has not yet been proven, so this marker vouches for
    /// nothing. It exists for read-only tooling: it shows that the stop
    /// began and how far the shutdown got.
    Stopping,
    /// The mandated clean marker. The drain happened strictly between
    /// the [`Marker::Stopping`] write and this one, so this marker
    /// vouches for the state under it. The only read that makes a
    /// decision is the quorum read of this marker: a 2-of-4
    /// [`Marker::Stopped`] verdict is the clean stop, so no identifier
    /// is minted and the node follows the standard VR data sync path as
    /// a voting member of the cluster. Any other verdict mints (the
    /// boot-gate chapter §3).
    Stopped,
    /// Advisory, not required for safety. The mandatory content of the
    /// boot write is the clearing of the [`Marker::Stopped`] markers.
    /// Which advisory value the write carries is observability for
    /// read-only tooling: `Resuming` says this life continues the saved
    /// identity of a controlled shutdown.
    Resuming,
    /// Advisory, not required for safety. The mandatory content of the
    /// boot write is the clearing of the [`Marker::Stopped`] markers.
    /// Which advisory value the write carries is observability for
    /// read-only tooling: `Joining` says the saved identity is dead and
    /// the host supplied a fresh replacement.
    Joining,
}

/// One superblock copy: the identity it records and its marker.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct CopyState {
    /// The identity this copy vouches for.
    pub identity: NodeId,
    /// The copy's marker.
    pub marker: Marker,
}

/// The four superblock copies a restart reads (§2). Exactly four, as the
/// vendored TigerBeetle store's `superblock_copies`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct SuperblockCopies {
    /// The four copies, in their on-disk order.
    pub copies: [CopyState; 4],
}

/// The quorum read's verdict (`docs/uvr-io-obligations.md`, the boot-gate chapter §2): did the Stopping→Stopped transition
/// complete?
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RestartClass {
    /// 2-of-4 copies hold [`Marker::Stopped`]: the transition completed, the drain
    /// is proven, there is no amnesiac risk, the clean stop.
    Stopped,
    /// No stopped quorum, a crash, a torn marker set, or death mid-join:
    /// no controlled shutdown. This identity is dead.
    NotStopped,
}

/// Why a restart refused (`docs/uvr-io-obligations.md`, the boot-gate chapter §2; the refusals of the Zig twin's `open`).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RestartRefusal {
    /// No identity cohort reaches the open threshold, 2 of 4: the marker
    /// set is torn beyond the quorum read (`QuorumLost` in the twin).
    QuorumLost,
    /// The replacement identity is zero or repeats the superseded identity.
    InvalidReplacement(NodeId),
}

/// What a restart decided (the boot-gate chapter §2's classification).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RestartDecision {
    /// A stopped quorum: continue under the saved identity. The model
    /// writes nothing. The host owes the mandatory boot write that
    /// clears the stopped markers; the `Resuming` value it carries is
    /// advisory observability.
    Continue {
        /// The identity the node continues under.
        identity: NodeId,
    },
    /// No stopped quorum: the saved identity is dead. The host supplies
    /// a fresh identity and owes the mandatory boot write that clears
    /// the stopped markers; the `Joining` value it carries is advisory
    /// observability.
    Bump {
        /// The superseded identity.
        old: NodeId,
        /// The host-supplied replacement identity.
        new: NodeId,
    },
}

impl SuperblockCopies {
    /// The quorum read (`docs/uvr-io-obligations.md`, the boot-gate chapter §2; the Zig twin's `open`, `zig/uvr/store.zig`
    /// lines 116–147). The boot question is *did the transition complete?*,
    /// answered by 2-of-4 copies holding the state to the right of the
    /// transition, the twin's open threshold.
    ///
    /// The working quorum resolves the identity: the copies agreeing on one
    /// identity form a cohort; a cohort reaching the open threshold (2 of
    /// 4) is a working cohort. The winner is the largest working cohort,
    /// with a tie resolved by copy order. Identities are opaque, so no read
    /// rule depends on their order. The verdict reads the winner's cohort:
    /// [`RestartClass::Stopped`] if and only if it holds at least two
    /// [`Marker::Stopped`] copies; anything else is not stopped.
    ///
    /// Over the marker system's written states (four uniform writes per
    /// stop transition) the winner cohort is all four copies, so the read
    /// is exactly "2-of-4 copies hold [`Marker::Stopped`]". The cohort rule
    /// keeps a lone stale copy from imposing its identity on a torn set.
    ///
    /// Returns `None` when no cohort reaches the threshold, the torn
    /// marker set with no quorum (the twin's `QuorumLost`).
    #[must_use]
    pub fn classify(&self) -> Option<(RestartClass, NodeId)> {
        // Per identity: how many copies carry it, and how many of those
        // hold `Stopped` (the state right of the Stopping→Stopped
        // transition). The blank zero pattern is no identity: a blank copy
        // forms no cohort, so a marker set whose only cohort is blank reads
        // as NO identity cohort reaching the open threshold, a torn set,
        // never a zero identity to replace. A crash picks up its actual
        // identity; nothing self-resets to zero.
        let mut cohorts: Vec<(NodeId, usize, usize)> = Vec::new();
        for copy in &self.copies {
            if copy.identity == NodeId(0) {
                continue;
            }
            if let Some((_, count, stopped)) = cohorts
                .iter_mut()
                .find(|(identity, _, _)| *identity == copy.identity)
            {
                *count += 1;
                *stopped += usize::from(copy.marker == Marker::Stopped);
            } else {
                cohorts.push((
                    copy.identity,
                    1,
                    usize::from(copy.marker == Marker::Stopped),
                ));
            }
        }
        // The working cohort is the one the most copies carry, and a tie
        // resolves to the earliest cohort in copy order. Both keys are
        // properties of the marker set, never of the identity's bits: the
        // identity is opaque and carries no order, so no read rule may
        // depend on how it sorts.
        let mut winner: Option<(NodeId, usize, usize)> = None;
        for cohort in cohorts {
            if cohort.1 < 2 {
                continue;
            }
            let better = match winner {
                None => true,
                Some((_, count, _)) => cohort.1 > count,
            };
            if better {
                winner = Some(cohort);
            }
        }
        let (identity, _, stopped) = winner?;
        let class = if stopped >= 2 {
            RestartClass::Stopped
        } else {
            RestartClass::NotStopped
        };
        Some((class, identity))
    }

    /// The boot decision over this marker set, with the host-supplied
    /// replacement identity the dirty path will use. The marker set is
    /// returned unchanged: this model is pure on the boot path. The host
    /// owes the mandatory dirty write, [`Marker::Resuming`] 4x on the
    /// continued identity or [`Marker::Joining`] 4x on the minted one,
    /// clearing any [`Marker::Stopped`] marker.
    pub fn restart(
        &self,
        new: NodeId,
    ) -> Result<(RestartDecision, SuperblockCopies), RestartRefusal> {
        match self.classify().ok_or(RestartRefusal::QuorumLost)? {
            (RestartClass::Stopped, identity) => {
                Ok((RestartDecision::Continue { identity }, *self))
            }
            (RestartClass::NotStopped, old) => {
                if new == old || new == NodeId(0) {
                    return Err(RestartRefusal::InvalidReplacement(new));
                }
                Ok((RestartDecision::Bump { old, new }, *self))
            }
        }
    }

    /// The stop command (`docs/uvr-io-obligations.md`, the boot-gate chapter §3): `Running ──stop──> Stopping`, written to
    /// all four copies. The node has stopped sending, no disk flush sits
    /// on the protocol's hot path; the drain, flushes of WALs and grids,
    /// is the HOST's and sits strictly between this write and
    /// [`SuperblockCopies::finish_stop`].
    #[must_use]
    pub fn begin_stop(&self) -> SuperblockCopies {
        self.rewrite(self.read_identity(), Marker::Stopping)
    }

    /// The drain's proof (`docs/uvr-io-obligations.md`, the boot-gate chapter §3): `Stopping ──drain──> Stopped`, written to
    /// all four copies, callable only AFTER the host drain completed. The
    /// marker order IS the drain's proof: the drain happened strictly
    /// between the [`Marker::Stopping`] write and this one, so a [`Marker::Stopped`] copy
    /// vouches for the state under it, and 2-of-4 [`Marker::Stopped`] at boot proves
    /// the clean stop with no amnesiac risk. A stop that dies partway
    /// still reads clean on the surviving quorum, correctly: the flush had
    /// already completed before the first [`Marker::Stopped`] write.
    #[must_use]
    pub fn finish_stop(&self) -> SuperblockCopies {
        self.rewrite(self.read_identity(), Marker::Stopped)
    }

    /// The identity the node's own copies record. Live copies are uniform
    /// within a life, and the identity was resolved at boot by the quorum
    /// read. This is the live read, not the boot resolution.
    fn read_identity(&self) -> NodeId {
        self.copies
            .first()
            .map(|copy| copy.identity)
            .expect("four copies are always present")
    }

    /// All four copies rewritten with `identity` and `marker`. The host
    /// applies the returned state with its durable write path.
    fn rewrite(&self, identity: NodeId, marker: Marker) -> SuperblockCopies {
        SuperblockCopies {
            copies: self.copies.map(|_| CopyState { identity, marker }),
        }
    }
}

// ---------------------------------------------------------------------------
// Debug for the session types: the store is opaque to the machine, so the
// sessions print their shape, never their store.
// ---------------------------------------------------------------------------

macro_rules! session_debug {
    ($($t:ident),* $(,)?) => {$(
        impl<S> std::fmt::Debug for $t<S> {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(stringify!($t))
            }
        }
    )*};
}

session_debug!(First, Clean, Crashed, Session, Halting, Draining, Halted);

// ---------------------------------------------------------------------------
// The host boundary
// ---------------------------------------------------------------------------

/// The host's durable mechanics for the boot gate, everything the crate
/// cannot do itself and everything the host must NOT decide itself
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §6).
///
/// The host implements exactly three operations; the driver owns which
/// marker is written, to which copies, and in what order. A superblock
/// quorum (four copies, checksummed, quorum-read) meets the contract
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §6); plain marker
/// files meet it in a
/// test harness.
pub trait LifecycleStore {
    /// The store's failure type.
    type Error;

    /// The quorum read: the working set of copies as the store observed
    /// them (`docs/uvr-io-obligations.md`, the boot-gate chapter §2). `None` when no marker has ever
    /// been written, the first life, which has no durable identity yet.
    ///
    /// The read takes the MINIMUM progress across the working copies: a
    /// crash during marker writes must never read as a clean stop
    /// (`docs/uvr-io-obligations.md`, the termination chapter §3).
    fn read_copies(&mut self) -> Result<Option<SuperblockCopies>, Self::Error>;

    /// The forced write of a decided rewrite: every copy, durably,
    /// flushed before the call returns, because the marker vouches for
    /// what the drain has already put beneath it (`docs/uvr-io-obligations.md`, the boot-gate chapter
    /// §3).
    fn commit(&mut self, copies: &SuperblockCopies) -> Result<(), Self::Error>;

    /// The drain: the host forces its WALs and grids to stable storage.
    /// The driver calls this strictly between the two halt rounds, the
    /// [`Marker::Stopped`] marker is written only over a proven drain
    /// (`docs/uvr-io-obligations.md`, the termination chapter §1).
    fn drain(&mut self) -> Result<(), Self::Error>;
}

// ---------------------------------------------------------------------------
// The proof tokens
// ---------------------------------------------------------------------------

/// Proof that a quorum read vouched the previous process's drain.
///
/// The stopped quorum itself is the proof. Constructing a session writes
/// nothing; the carried identity is the quorum-resolved identity.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Vouched(NodeId);

impl Vouched {
    /// The quorum-resolved identity the clean start vouches for.
    #[must_use]
    pub fn identity(&self) -> NodeId {
        self.0
    }
}

/// The crashed classification's replacement pair: the superseded identity
/// and a host-supplied fresh identity. The pair is volatile and is not a
/// durable latch.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Bumped {
    /// The superseded identity.
    pub old: NodeId,
    /// The host-supplied replacement identity.
    pub new: NodeId,
}

// ---------------------------------------------------------------------------
// The typestate driver
// ---------------------------------------------------------------------------

/// Why [`boot`] refused.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum BootError<E> {
    /// The store refused the marker read. The store is handed back with
    /// the error.
    Store(E),
    /// The marker set is torn beyond the quorum read, no identity cohort
    /// reaches the open threshold. A host that cannot classify from
    /// durable state is unsafe (`docs/uvr-io-obligations.md`, the boot-gate chapter): it must refuse
    /// to start.
    QuorumLost,
}

/// What the boot read decided (`docs/uvr-io-obligations.md`, the boot-gate chapter §1): the
/// classification chooses the path.
pub enum BootOutcome<S> {
    /// No marker has ever been written: the first life. The host names
    /// its identity; the host's store performs the joining dirty write.
    First(First<S>),
    /// A stopped quorum vouches for the previous process's drain. The
    /// saved identity continues; the host's store performs the resuming
    /// dirty write that clears the stopped marker.
    Clean(Clean<S>),
    /// No stopped quorum: the previous identity is dead. The host
    /// supplies a fresh identity; the host's store performs the joining
    /// dirty write.
    Crashed(Crashed<S>),
}

/// The first life: no durable identity has been saved.
pub struct First<S> {
    store: S,
}

impl<S: LifecycleStore> First<S> {
    /// The session's store, read-only.
    #[must_use]
    pub fn store(&self) -> &S {
        &self.store
    }

    /// Starts the host-named identity without changing the markers.
    #[must_use]
    pub fn start(self, identity: NodeId) -> Session<S> {
        Session {
            store: self.store,
            identity,
        }
    }
    /// Starts a host-named replacement after a first life crashed. No
    /// durable identity was saved, so the caller names the old identity
    /// explicitly. The markers are unchanged.
    ///
    /// # Errors
    ///
    /// [`RestartRefusal::InvalidReplacement`] when the replacement is
    /// zero or repeats the old identity.
    pub fn start_replacement(
        self,
        old: NodeId,
        new: NodeId,
    ) -> Result<(Session<S>, Bumped), RestartRefusal> {
        if new == NodeId(0) || new == old {
            return Err(RestartRefusal::InvalidReplacement(new));
        }
        Ok((
            Session {
                store: self.store,
                identity: new,
            },
            Bumped { old, new },
        ))
    }
}

/// The clean start: a stopped quorum vouches for the drain.
pub struct Clean<S> {
    store: S,
    identity: NodeId,
}

impl<S: LifecycleStore> Clean<S> {
    /// The session's store, read-only.
    #[must_use]
    pub fn store(&self) -> &S {
        &self.store
    }

    /// The quorum-resolved identity the clean start vouches for.
    #[must_use]
    pub fn identity(&self) -> NodeId {
        self.identity
    }

    /// Starts the same-identity resume without changing the markers.
    #[must_use]
    pub fn start(self) -> (Session<S>, Vouched) {
        (
            Session {
                store: self.store,
                identity: self.identity,
            },
            Vouched(self.identity),
        )
    }
}

/// The crashed classification: the saved identity is dead.
pub struct Crashed<S> {
    store: S,
    identity: NodeId,
}

impl<S: LifecycleStore> Crashed<S> {
    /// The session's store, read-only.
    #[must_use]
    pub fn store(&self) -> &S {
        &self.store
    }

    /// Starts the host's fresh replacement identity without changing
    /// the markers.
    ///
    /// # Errors
    ///
    /// [`RestartRefusal::InvalidReplacement`] when the replacement is
    /// zero or repeats the superseded identity.
    pub fn start(self, new: NodeId) -> Result<(Session<S>, Bumped), RestartRefusal> {
        if new == NodeId(0) || new == self.identity {
            return Err(RestartRefusal::InvalidReplacement(new));
        }
        Ok((
            Session {
                store: self.store,
                identity: new,
            },
            Bumped {
                old: self.identity,
                new,
            },
        ))
    }
}

/// A lifecycle session: its host-supplied identity and marker store.
///
/// Only the controlled stop changes the markers. Constructing a session is
/// read-only, so no startup transition or latch exists.
pub struct Session<S> {
    store: S,
    identity: NodeId,
}

impl<S: LifecycleStore> Session<S> {
    /// The host's store, read-only.
    #[must_use]
    pub fn store(&self) -> &S {
        &self.store
    }

    /// The host's store, for the host's own durable state transitions.
    pub fn store_mut(&mut self) -> &mut S {
        &mut self.store
    }

    /// The running identity.
    #[must_use]
    pub fn identity(&self) -> NodeId {
        self.identity
    }

    /// Round one of the controlled halt: `(identity, Stopping)` written
    /// 4x. The drain sits strictly between this write and
    /// [`Draining::finish_stop`].
    ///
    /// # Errors
    ///
    /// The store refused; the session is handed back with the error.
    pub fn begin_stop(self) -> Result<Halting<S>, (Self, S::Error)> {
        let mut session = self;
        let copies = SuperblockCopies {
            copies: [CopyState {
                identity: session.identity,
                marker: Marker::Stopping,
            }; 4],
        };
        match session.store.commit(&copies) {
            Ok(()) => Ok(Halting {
                store: session.store,
                identity: session.identity,
            }),
            Err(error) => Err((session, error)),
        }
    }
}

/// The halt's round-one failure: the session back with the store's error.
pub type HaltFailure<S> = (Session<S>, <S as LifecycleStore>::Error);

/// The halt has begun: round one is durable. The drain is next, nothing
/// else is legal.
pub struct Halting<S> {
    store: S,
    identity: NodeId,
}

impl<S: LifecycleStore> Halting<S> {
    /// The drain: the host forces its WALs and grids to stable storage.
    /// The [`Marker::Stopped`] marker of [`Draining::finish_stop`] vouches for
    /// exactly this, so the order is not a recommendation, it is the
    /// only type path to the flushed state.
    ///
    /// # Errors
    ///
    /// The store refused; the halting session is handed back with the
    /// error.
    pub fn drain(mut self) -> Result<Draining<S>, (Halting<S>, S::Error)> {
        match self.store.drain() {
            Ok(()) => Ok(Draining {
                store: self.store,
                identity: self.identity,
            }),
            Err(error) => Err((self, error)),
        }
    }
}

/// The drain completed: the flushed marker can now be written over it.
pub struct Draining<S> {
    store: S,
    identity: NodeId,
}

impl<S: LifecycleStore> Draining<S> {
    /// Round two of the controlled halt: `(identity, Stopped)` written
    /// 4x, the drain's proof. The process may exit; the next boot's
    /// quorum read vouches for everything beneath this marker.
    ///
    /// # Errors
    ///
    /// The store refused; the draining session is handed back with the
    /// error.
    pub fn finish_stop(mut self) -> Result<Halted<S>, (Draining<S>, S::Error)> {
        let copies = SuperblockCopies {
            copies: [CopyState {
                identity: self.identity,
                marker: Marker::Stopped,
            }; 4],
        };
        match self.store.commit(&copies) {
            Ok(()) => Ok(Halted { store: self.store }),
            Err(error) => Err((self, error)),
        }
    }
}

/// The controlled halt is complete: both rounds durable, the drain
/// proven. The store is handed back, the process exits.
pub struct Halted<S> {
    store: S,
}

impl<S> Halted<S> {
    /// The store, for inspection or teardown.
    pub fn into_store(self) -> S {
        self.store
    }
}

/// The boot gate: read the durable markers, classify the start, and hand
/// back the session whose type fixes the schedule
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §1, §3).
///
/// * `None` read → [`BootOutcome::First`]: no durable identity yet.
/// * Stopped quorum → [`BootOutcome::Clean`]: the drain was vouched.
/// * No stopped quorum → [`BootOutcome::Crashed`]: the identity is dead;
///   there is no function from here to a same-identity replica.
///
/// # Errors
///
/// [`BootError::QuorumLost`] when the marker set is torn beyond the
/// quorum read, a host that cannot classify from durable state is
/// unsafe and must refuse to start; [`BootError::Store`] when the read
/// itself refused, handing the store back.
pub fn boot<S: LifecycleStore>(mut store: S) -> Result<BootOutcome<S>, (S, BootError<S::Error>)> {
    let copies = match store.read_copies() {
        Ok(copies) => copies,
        Err(error) => return Err((store, BootError::Store(error))),
    };
    let Some(copies) = copies else {
        return Ok(BootOutcome::First(First { store }));
    };
    let (class, identity) = match copies.classify() {
        Some(verdict) => verdict,
        None => return Err((store, BootError::QuorumLost)),
    };
    Ok(match class {
        RestartClass::Stopped => BootOutcome::Clean(Clean { store, identity }),
        RestartClass::NotStopped => BootOutcome::Crashed(Crashed { store, identity }),
    })
}
