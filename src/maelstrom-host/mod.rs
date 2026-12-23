//! Maelstrom node that runs the unmodified VRR replication core against the
//! `lin-kv` workload, so Knossos can check the protocol for linearizability
//! under Maelstrom's partition / kill / pause nemeses.
//!
//! The core is used as a Rust library ([`crate::replica::Replica`]), planner
//! architecture: every event becomes a [`crate::replica::TimedInput`], [`crate::replica::Replica::plan`]
//! computes a transition against the published state and a journal view, and
//! this host publishes it with [`crate::replica::Replica::publish`] and executes the released
//! effects. The host owns time, transport, storage and the application,
//! exactly the split the core is written against.
//!
//! Architecture: two producer threads (stdin reader, ticker) feed one
//! channel; a single core thread owns all state and is the only writer to
//! stdout, so there is no lock around the replica.
//!
//! # Durability: two modes, one host
//!
//! The bench host has two durability modes, fixed by the environment at
//! init:
//!
//! - **Volatile, the default.** `MAELSTROM_UVR_STATE_DIR` unset or
//!   empty: no store at all, no file is opened, written or fsynced, and
//!   every construction takes the [`crate::effects::Stability::Volatile`] provision path:
//!   first boot provisions fenced [`crate::progress::Status::Joining`] (the genesis
//!   ruling, §1.3), and a node becomes [`crate::progress::Status::Normal`]
//!   only through the bootstrap adoption (the reincarnation chapter §4). A voter whose volatile
//!   state vanished while retaining authority is unrepresentable in this
//!   host: a restarted node rejoins fenced, and the next view change
//!   deposes any stale primary. A kill loses the process's state; the
//!   survivors inside the fault bound keep serving.
//! - **Persisted, opt-in.** `MAELSTROM_UVR_STATE_DIR` set: the state dir
//!   is the persistence home, and the write-through barrier and the
//!   marker machine below govern it. The state file carries exactly
//!   what the core considers durable: the §5 persisted progress record,
//!   the journal's retained history, and the boot-gate chapter §2 four-superblock
//!   identity the marker machine transitions. A kill loses at most the
//!   in-flight input; every effect the client or a peer ever observed
//!   rests on a file the host fsynced first.
//!
//! # The persisted mode's write-through (§7)
//!
//! In both modes the node runs [`crate::effects::Stability::Volatile`], the core's
//! statement that effects release at `publish`. In the persisted mode the
//! host enforces the durability ordering itself, between publish and
//! observability: after every published transition the host rewrites the
//! node's state file (temp file, fsync, atomic rename, fsync of the
//! directory, the §7 [`crate::effects::Stability::Forced`] barrier shape) and only then routes any
//! released effect.
//!
//! The stability handshake stays [`crate::effects::Stability::Volatile`] because it is the only level
//! whose contract this host can discharge honestly: every other level parks
//! each transition behind an [`crate::effects::Effect::Persist`] intent, and the parked
//! transition, the would-be durable state the host would have to write,
//! is not observable through the core's public surface (the plan's candidate
//! and journal mutation are consumed by `publish`; PublishOutcome::Parked
//! releases only the intent's revision and ranges). A host outside the
//! crate cannot build the state it would be confirming, so the core's
//! parked protocol cannot be selected without confirming a barrier the host
//! cannot actually build. The honest equivalent is the host-side barrier
//! above: same ordering, enforced where the effects become observable.
//! (Reported core limitation, not papered over.)
//!
//! # The marker machine (the persisted mode's restart discipline)
//!
//! In the persisted mode the state dir is the persistence home, and the
//! state file's four superblock copies are the core's marker transition
//! machine, the host invents no rule, it writes the markers exactly
//! where the machine puts them (the write-through below carries them
//! untouched in between):
//!
//! - **A clean stop (stdin EOF):** [`crate::lifecycle::SuperblockCopies::begin_stop`]
//!   writes [`crate::lifecycle::Marker::Stopping`] 4x, durable; the host then drains, flushes the
//!   WALs and grids, this store's one state file its own WAL and grid,
//!   so the drain is the file's fsync, strictly between the marker
//!   writes; [`crate::lifecycle::SuperblockCopies::finish_stop`] writes [`crate::lifecycle::Marker::Stopped`] 4x. The
//!   marker order is the drain's proof: a [`crate::lifecycle::Marker::Stopped`] copy vouches for the
//!   state under it.
//! - **A clean restart.** A boot whose read (the lifecycle
//!   gate's classification) sees 2-of-4 [`crate::lifecycle::Marker::Stopped`] has the transition's
//!   proof, the drain completed, no amnesiac risk, so the node
//!   continues under the same identity; the
//!   [`crate::lifecycle::Vouched`] token the classification mints is the only
//!   same-identity resume.
//! - **A resurrect.** A crash, a torn marker
//!   set, or death mid-join, means the identity is dead: the host mints
//!   a fresh identity, the gate's `Bumped` pair names the replacement,
//!   and the host reopens through [`crate::replica::Replica::reincarnate`],
//!   reporting `Input::Reincarnate { old }`,
//!   from which point the core's reincarnation machinery owns the
//!   restart: the announcement (the reincarnation chapter §4), the leader's forced weight
//!   sequence (the reincarnation chapter §5, one era per batch), and the re-announce this host
//!   re-drives on every tick until the identity is a voting member
//!   again (the reincarnation chapter §8).
//!
//! Torn or corrupt state files are crash artifacts, not inputs: the host
//! refuses the reopen by name (the core's [`crate::replica::LifecycleRefusal`] path),
//! answers `error`, and exits nonzero so Jepsen restarts the node. Never
//! a panic.
//!
//! # Identity mapping (host-side, transparent to Maelstrom)
//!
//! The core's [`crate::ids::NodeId`] is 128 opaque host-assigned bits. The
//! roster position names the host identifier and the Maelstrom node
//! string stays fixed across reincarnations. The host maps between them
//! ([`Identity`]): it records each process's current identity and the
//! system each observed identity belongs to. A `Reincarnation(old, new)`
//! announcement remaps the sender's transport id onto the announced new
//! identity (§6's attribution rule, enforced host-side). Before a peer's
//! process reports in, its durable configuration member supplies the
//! current identity and system association.
//!
//! # Time (S4)
//!
//! The core reads no clock; the host owns time. This host's clock is a
//! single `u64` counter, bumped once per driven input and carried as
//! [`crate::replica::TimedInput::at`].
//!
//! # Membership verbs (§8.7)
//!
//! Four Maelstrom message kinds drive cluster making through the core's
//! public [`crate::replica::Input::Reconfigure`] path, the §8.7.2 pre-proposal gates are
//! the core's, and every core refusal becomes a named Maelstrom `error`,
//! never a crash:
//!
//! - `join {node_id}`, admit an already-running bench node at weight 0
//!   ([`crate::configuration::SystemOperation::Join`], stop-the-world). The bench roster is fixed
//!   by `node_ids`, so a join naming an id outside the roster is refused by
//!   the host (`malformed-request`, code 12) before the core is touched; a
//!   join of a member the configuration already holds is refused by the
//!   fold itself.
//! - `promote {node_id}`, one weight step toward voting
//!   ([`crate::configuration::SystemOperation::Increment`]); takes the §8.7.6 pivot when one
//!   exists for this leader, and falls back to stop-the-world when the
//!   leader is non-pivotal, a latency outcome, not an error.
//! - `demote {node_id}`, one weight step down ([`crate::configuration::SystemOperation::Decrement`],
//!   stop-the-world).
//! - `leave {node_id}`, remove a weight-0 member ([`crate::configuration::SystemOperation::Leave`],
//!   stop-the-world); the canonical departure is `demote` to 0 then `leave`
//!   of the same node.
//!
//! A verb is a client RPC like any other: a node that does not lead
//! forwards it once, exactly as the lin-kv path does. The reply is not the
//! proposal's: it leaves when the establishing operation COMMITS and the
//! era folds on this node (§8.7.1), and every reply, `*_ok` or `error`,
//! echoes the node's current configuration view: the established era, the
//! current view, and the member order with weights. A refusal is definite
//! (the gates run before the proposal; the operation never entered the
//! log); a verb whose establishing operation dies uncommitted in a view
//! change gets no reply at all, which is the honest indeterminate.

mod kv;
mod proto;
mod store;

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, Write};
use std::sync::{Arc, mpsc};
use std::time::Duration;

use crate::configuration::Member;
use crate::configuration::{SystemOperation, VOID_SLOT};
use crate::effects::{Effect, Stability};
use crate::ids::HostId;
use crate::ids::{Era, NodeId, Operation, OperationId, Slot, Tick};
use crate::journal::{Journal, JournalView, LogEntry, Payload, SegmentedBlackboard};
use crate::lifecycle::{
    BootError, BootOutcome, Clean, CopyState, Crashed, LifecycleStore, Marker, Session,
    SuperblockCopies, boot,
};
use crate::message::{Body, Message};
use crate::progress::Status;
use crate::quorum::WeightedMajority;
use crate::replica::{
    Input, PlanRefusal, PublishOutcome, Replica, TimedInput, ViewChangeKnobs, construct_pivot,
};
use crate::wire::{Pack, Unpack};
use serde_json::Value;

use kv::Kv;
use proto::{Incoming, KvRequest, KvResponse, Outgoing, error, from_hex, to_hex};
use store::{NodeState, Store};

#[cfg(feature = "c-abi")]
use std::ffi::{CStr, c_char, c_int};

/// Scheduler granularity. Everything below is expressed in ticks.
const TICK: Duration = Duration::from_millis(100);
/// Ticks of primary silence a [`crate::progress::Status::Normal`] backup tolerates before fencing into
/// the next view (W5: the knob is host policy, uniform across the cluster).
/// With client traffic flowing, the primary's [`crate::wire::Tag::Prepare`]/[`crate::wire::Tag::Commit`] stream is
/// the activity evidence and suspicion never fires; the knob only decides
/// how quickly a genuinely dead primary is deposed. A [`crate::lifecycle::Marker::Resuming`] node,
/// the marker machine's clean-reopen boot, suspects through the same
/// knob like any backup (the core's plan-tick ruling), so the host arms
/// no first fence of its own.
const PRIMARY_TIMEOUT_TICKS: u64 = 25;

/// The replica this host runs: the default journal and the default quorum
/// strategy, exactly as the test harness provisions them.
type Node = Replica<SegmentedBlackboard, WeightedMajority>;

enum Event {
    Message(Incoming),
    Tick,
    Eof,
}

#[cfg(feature = "c-abi")]
mod launcher {
    use super::*;
    use std::sync::Mutex;

    static HOST: Mutex<Option<NodeRunner>> = Mutex::new(None);

    fn with_host(f: impl FnOnce(&mut NodeRunner)) {
        let mut host = HOST.lock().expect("host lock poisoned");
        f(host.get_or_insert_with(NodeRunner::default));
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn uvr_host_line(line: *const c_char) -> c_int {
        if line.is_null() {
            return -1;
        }
        let text = unsafe { CStr::from_ptr(line) }.to_string_lossy();
        match serde_json::from_str::<Incoming>(&text) {
            Ok(message) => {
                with_host(|host| host.on_message(message));
                0
            }
            Err(reason) => {
                eprintln!("undecodable Maelstrom line: {reason}");
                -1
            }
        }
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn uvr_host_tick() {
        with_host(NodeRunner::on_tick);
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn uvr_host_eof() {
        with_host(NodeRunner::clean_shutdown);
    }
}

/// Run the original Rust Maelstrom process.
pub fn run() {
    let (sender, receiver) = mpsc::channel();

    let reader = sender.clone();
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Incoming>(&line) {
                Ok(message) => {
                    if reader.send(Event::Message(message)).is_err() {
                        return;
                    }
                }
                Err(error) => eprintln!("undecodable maelstrom line: {error}: {line}"),
            }
        }
        let _ = reader.send(Event::Eof);
    });

    std::thread::spawn(move || {
        loop {
            std::thread::sleep(TICK);
            if sender.send(Event::Tick).is_err() {
                return;
            }
        }
    });

    let mut node = NodeRunner::default();
    while let Ok(event) = receiver.recv() {
        match event {
            Event::Message(message) => node.on_message(message),
            Event::Tick => node.on_tick(),
            // A clean stop (persisted mode):
            // the markers walk `Stopping` → drain → `Stopped`, so the
            // next init under the same state dir reopens cleanly under
            // the same identity.
            // A kill leaves the markers unchanged: the next init
            // resurrects. The volatile
            // mode has nothing to stop; EOF is just exit.
            Event::Eof => {
                node.clean_shutdown();
                return;
            }
        }
    }
}

enum Core {
    Rust(Box<Node>),
    #[cfg(feature = "c-abi")]
    C(*mut crate::c_abi::UvrReplica),
}

unsafe impl Send for Core {}

fn current(snapshot: crate::progress::ProgressSnapshot) -> crate::ids::Ballot {
    crate::ids::Ballot::from_parts(Era::new(snapshot.era), crate::ids::View::new(snapshot.view))
}

fn progress_for_host(
    snapshot: crate::progress::ProgressSnapshot,
) -> crate::replica::PersistedProgress {
    crate::replica::PersistedProgress {
        current: crate::ids::Ballot::from_parts(
            Era::new(snapshot.era),
            crate::ids::View::new(snapshot.view),
        ),
        retained: crate::ids::Ballot::from_parts(
            Era::new(snapshot.retained_era),
            crate::ids::View::new(snapshot.retained_view),
        ),
        status: Status::from_word(snapshot.status).expect("valid status"),
        accepted: Slot(snapshot.accepted),
        committed: Slot(snapshot.committed),
        applied: Slot(snapshot.applied),
        checkpoint: Slot(snapshot.checkpoint),
        revision: snapshot.revision,
        fault: snapshot
            .faulted
            .then_some(crate::ids::Fault::IllegalTransition),
    }
}

#[cfg(feature = "c-abi")]
mod core_abi {
    use super::*;
    use crate::c_abi::{CBytes, CEffect, CId, CInput, CMember, COperationId, UvrReplica};

    fn id(node: NodeId) -> CId {
        CId(node.0.to_be_bytes())
    }
    fn node(id: CId) -> NodeId {
        NodeId(u128::from_be_bytes(id.0))
    }
    fn bytes(data: &[u8]) -> CBytes {
        CBytes {
            data: data.as_ptr().cast_mut(),
            len: data.len(),
        }
    }

    pub fn provision(
        own: NodeId,
        roster: &[Member],
        knobs: ViewChangeKnobs,
    ) -> Result<*mut UvrReplica, String> {
        let members = roster
            .iter()
            .map(|member| CMember {
                system: CId(member.system.get().to_be_bytes()),
                node: id(member.node),
                weight: member.weight.0,
            })
            .collect::<Vec<_>>();
        let mut error = [0 as std::ffi::c_char; 256];
        let replica = unsafe {
            crate::c_abi::uvr_replica_provision(
                id(own),
                members.as_ptr(),
                members.len(),
                knobs.primary_timeout,
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if replica.is_null() {
            Err("C ABI provisioning refused".to_string())
        } else {
            Ok(replica)
        }
    }

    pub fn step(replica: *mut UvrReplica, input: Input, tick: u64) -> Result<(), String> {
        let input_bytes;
        let (kind, from, operation_id, slot, ballot) = match input {
            Input::Tick => {
                input_bytes = Vec::new();
                (0, NodeId(0), OperationId { msb: 0, lsb: 0 }, 0, 0)
            }
            Input::Propose { operation } => {
                input_bytes = operation.payload.into_vec();
                (1, NodeId(0), operation.id, 0, 0)
            }
            Input::Peer { from, message } => {
                let mut wire = vec![0; message.packed_len()];
                message
                    .pack_into(&mut wire)
                    .map_err(|reason| format!("{reason:?}"))?;
                input_bytes = wire;
                (2, from, OperationId { msb: 0, lsb: 0 }, 0, 0)
            }
            Input::Applied { slot } => {
                input_bytes = Vec::new();
                (3, NodeId(0), OperationId { msb: 0, lsb: 0 }, slot.0, 0)
            }
            Input::AdminForceView { target } => {
                input_bytes = Vec::new();
                let (era, view) = target.resolve();
                (
                    4,
                    NodeId(0),
                    OperationId { msb: 0, lsb: 0 },
                    0,
                    (u64::from(era.get()) << 32) | u64::from(view.get()),
                )
            }
            Input::Checkpointed { through } => {
                input_bytes = Vec::new();
                (5, NodeId(0), OperationId { msb: 0, lsb: 0 }, through.0, 0)
            }
            Input::Reincarnate { system, old: _ } => {
                input_bytes = Vec::new();
                (
                    6,
                    NodeId(system.get()),
                    OperationId { msb: 0, lsb: 0 },
                    0,
                    0,
                )
            }
            Input::Reconfigure { op, pivot: _ } => {
                input_bytes = match op {
                    SystemOperation::Increment(node) => {
                        format!("increment;{}", node.0).into_bytes()
                    }
                    SystemOperation::Decrement(node) => {
                        format!("decrement;{}", node.0).into_bytes()
                    }
                    SystemOperation::Leave(node) => format!("leave;{}", node.0).into_bytes(),
                    SystemOperation::Join {
                        system,
                        node,
                        position,
                    } => format!("join;{};{};{}", system.get(), node.0, position).into_bytes(),
                    other => return Err(format!("unsupported C ABI operation {other:?}")),
                };
                (7, NodeId(0), OperationId { msb: 0, lsb: 0 }, 0, 0)
            }
            other => return Err(format!("unsupported C ABI input {other:?}")),
        };
        let foreign = CInput {
            kind,
            tick,
            from: id(from),
            operation_id: COperationId {
                msb: operation_id.msb,
                lsb: operation_id.lsb,
            },
            payload: bytes(&input_bytes),
            slot,
            ballot,
        };
        let result = unsafe { crate::c_abi::uvr_replica_step(replica, &foreign) };
        if result == 2 {
            Err("C ABI step refused its input".to_string())
        } else {
            Ok(())
        }
    }

    pub fn drain(replica: *mut UvrReplica) -> Vec<Effect> {
        let mut result = Vec::new();
        loop {
            let effect = unsafe { crate::c_abi::uvr_replica_next_effect(replica) };
            let Some(effect) = (unsafe { effect.as_ref() }) else {
                break;
            };
            let effect: &CEffect = effect;
            if effect.kind == 0 {
                let wire =
                    unsafe { std::slice::from_raw_parts(effect.message.data, effect.message.len) };
                if let Ok(message) = Message::unpack_from(wire) {
                    result.push(Effect::Send {
                        to: node(effect.to),
                        era: Era::INITIAL,
                        message,
                    });
                }
            } else if effect.kind == 1 {
                let payload =
                    unsafe { std::slice::from_raw_parts(effect.payload.data, effect.payload.len) };
                result.push(Effect::Apply {
                    slot: Slot(effect.slot),
                    operation_id: OperationId {
                        msb: effect.operation_id.msb,
                        lsb: effect.operation_id.lsb,
                    },
                    payload: payload.into(),
                });
            }
            unsafe { crate::c_abi::uvr_effect_free(effect as *const CEffect as *mut CEffect) };
        }
        result
    }

    pub fn config(replica: *mut UvrReplica) -> Arc<crate::configuration::OverlapTable> {
        let text = unsafe { crate::c_abi::uvr_replica_config_json(replica) };
        let text = unsafe { std::ffi::CStr::from_ptr(text) }
            .to_string_lossy()
            .into_owned();
        let value: Value = serde_json::from_str(&text).expect("C ABI configuration JSON");
        let mut table = crate::configuration::OverlapTable::genesis();
        for record in value["records"].as_array().expect("configuration records") {
            let era = Era::new(record["era"].as_u64().expect("era") as u32);
            let members = record["members"]
                .as_array()
                .expect("members")
                .iter()
                .map(|member| Member {
                    system: HostId::new(
                        member["system"]
                            .as_str()
                            .expect("system")
                            .parse()
                            .expect("system number"),
                    )
                    .expect("system"),
                    node: NodeId(
                        member["node"]
                            .as_str()
                            .expect("node")
                            .parse()
                            .expect("node number"),
                    ),
                    weight: crate::configuration::Weight(
                        member["weight"].as_u64().expect("weight") as u32,
                    ),
                })
                .collect::<Vec<_>>();
            let config = crate::configuration::Snapshot {
                era,
                order: members.clone(),
            }
            .inflate()
            .expect("valid C ABI configuration");
            let slot = Slot(record["established_by"].as_u64().expect("slot"));
            let operation = match (era, slot) {
                (Era::INITIAL, Slot::NONE) => continue,
                (Era::INITIAL, _) => SystemOperation::Void,
                (era, _) if era == Era::new(1) => SystemOperation::Init { order: members },
                _ => continue,
            };
            let _ = config;
            table = table
                .extend(&operation, slot)
                .expect("C ABI configuration fold");
        }
        Arc::new(table)
    }

    pub fn journal(replica: *mut UvrReplica) -> SegmentedBlackboard {
        let bytes = unsafe { crate::c_abi::uvr_replica_journal(replica) };
        let bytes = unsafe { bytes.as_ref() }.expect("journal bytes");
        let data = unsafe { std::slice::from_raw_parts(bytes.data, bytes.len) };
        let mut entries = Vec::new();
        let mut offset = 0;
        while offset < data.len() {
            let size =
                u32::from_be_bytes(data[offset..offset + 4].try_into().expect("length")) as usize;
            offset += 4;
            entries.push(
                LogEntry::unpack_from(&data[offset..offset + size]).expect("valid journal entry"),
            );
            offset += size;
        }
        unsafe { crate::c_abi::uvr_journal_free(bytes as *const CBytes as *mut CBytes) };
        let mut journal = SegmentedBlackboard::new();
        if let Some(first) = entries.first() {
            journal
                .install_suffix(first.slot, &entries)
                .expect("C ABI journal");
        }
        journal
    }
}

impl Core {
    fn progress(&self) -> crate::progress::ProgressSnapshot {
        match self {
            Core::Rust(core) => core.progress().to_snapshot(),
            #[cfg(feature = "c-abi")]
            Core::C(core) => unsafe { crate::c_abi::uvr_replica_progress(*core) },
        }
    }

    fn own(&self) -> NodeId {
        match self {
            Core::Rust(core) => core.own(),
            #[cfg(feature = "c-abi")]
            Core::C(core) => NodeId(u128::from_be_bytes(
                unsafe { crate::c_abi::uvr_replica_own(*core) }.0,
            )),
        }
    }

    fn config(&self) -> Arc<crate::configuration::OverlapTable> {
        match self {
            Core::Rust(core) => Arc::clone(core.progress().config()),
            #[cfg(feature = "c-abi")]
            Core::C(core) => core_abi::config(*core),
        }
    }

    fn journal(&self) -> SegmentedBlackboard {
        match self {
            Core::Rust(core) => {
                let view = core.journal().view();
                let mut journal = SegmentedBlackboard::new();
                let entries = (1..=view.accepted().unwrap_or(Slot::NONE).0)
                    .filter_map(|slot| view.get(Slot(slot)).cloned())
                    .collect::<Vec<_>>();
                if let Some(first) = entries.first() {
                    journal
                        .install_suffix(first.slot, &entries)
                        .expect("journal clone");
                }
                journal
            }
            #[cfg(feature = "c-abi")]
            Core::C(core) => core_abi::journal(*core),
        }
    }

    fn step(&mut self, input: Input, tick: u64) -> Result<Vec<Effect>, PlanRefusal> {
        match self {
            Core::Rust(core) => {
                let planned = core.plan(
                    &TimedInput {
                        at: Tick(tick),
                        event: input,
                    },
                    &core.journal().view(),
                )?;
                match core.publish(planned) {
                    Ok(PublishOutcome::Published { effects, .. }) => Ok(effects),
                    _ => Ok(Vec::new()),
                }
            }
            #[cfg(feature = "c-abi")]
            Core::C(core) => {
                core_abi::step(*core, input, tick)
                    .map_err(|_| PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))?;
                Ok(core_abi::drain(*core))
            }
        }
    }
}

/// The host-side identity map: a core identity is 128 opaque bits. The
/// roster position names the host identifier and the Maelstrom node
/// string stays fixed across reincarnations. The host records which
/// identity currently belongs to each string.
#[derive(Default)]
struct Identity {
    /// The sorted genesis roster, fixed by `node_ids` (§8.7.2's genesis
    /// order); each host identifier names a position in it.
    roster: Vec<String>,
    /// The current identity attributed to each Maelstrom node string.
    current: HashMap<String, NodeId>,
    /// The system each Maelstrom node string names.
    systems: HashMap<String, HostId>,
    /// Every identity observed for a system, including evicted lives.
    known: HashMap<NodeId, HostId>,
}

impl Identity {
    /// The host identifier of the node at roster position `index`.
    fn system(index: usize) -> HostId {
        HostId::new(u128::try_from(index).expect("a roster position names a system") + 1)
            .expect("a host identifier is non-zero")
    }

    /// The deterministic genesis identity shared by every process in a
    /// Maelstrom run. Maelstrom supplies only the roster, so the fixture
    /// must be reproducible across processes; this is not the host's
    /// dirty-boot mint, which always draws a fresh identity.
    fn genesis(roster: &[String], index: usize) -> NodeId {
        const OFFSET: u128 = 0x6c62_272e_85bb_3af6_7f53_7c4e_19a2_8d31;
        const PRIME: u128 = 0x0000_0000_0100_0000_0000_0000_0000_01b3;
        let mut hash = OFFSET;
        for byte in b"uvr-maelstrom-genesis\0".iter().chain(
            roster
                .iter()
                .flat_map(|member| member.as_bytes())
                .chain(index.to_le_bytes().iter()),
        ) {
            hash ^= u128::from(*byte);
            hash = hash.wrapping_mul(PRIME);
        }
        if hash == 0 { NodeId(1) } else { NodeId(hash) }
    }

    /// A genesis member at a roster position.
    fn member(roster: &[String], index: usize) -> Member {
        Member {
            system: Self::system(index),
            node: Self::genesis(roster, index),
            weight: crate::configuration::Weight(1),
        }
    }

    /// Validates a persisted identity against the system association the
    /// committed membership carries.
    fn of(&self, id: NodeId, system: HostId) -> Option<NodeId> {
        (id.is_lawful() && self.system_of(id) == Some(system)).then_some(id)
    }

    /// The Maelstrom node string a core identity resolves to: the current
    /// identity attributed to each roster name, or the persisted genesis
    /// identity before this process has observed the remap. `None` for an
    /// identity outside the roster's reach, which the transport drops.
    fn string_of(&self, id: NodeId) -> Option<&str> {
        if let Some(name) = self
            .current
            .iter()
            .find_map(|(name, current)| (*current == id).then_some(name))
        {
            return self
                .roster
                .iter()
                .find(|member| *member == name)
                .map(String::as_str);
        }
        self.roster
            .iter()
            .find(|member| self.genesis_identity(member) == Some(id))
            .map(String::as_str)
    }

    /// The genesis identity persisted for a roster name, when this process
    /// has observed that roster's durable state.
    fn genesis_identity(&self, name: &str) -> Option<NodeId> {
        self.known.iter().find_map(|(id, system)| {
            let expected = self.systems.get(name).copied();
            (*system == expected?).then_some(*id)
        })
    }

    /// The durable system associated with an identity.
    fn system_of(&self, id: NodeId) -> Option<HostId> {
        self.known.get(&id).copied().or_else(|| {
            self.current.iter().find_map(|(name, current)| {
                (*current == id)
                    .then(|| self.systems.get(name).copied())
                    .flatten()
            })
        })
    }

    /// The identity the host's transport attributes an incoming datagram
    /// to: the identity the sender's process announced for itself.
    fn attributed(&self, src: &str) -> Option<NodeId> {
        self.current.get(src).copied().or_else(|| {
            self.roster
                .iter()
                .find(|member| *member == src)
                .and_then(|name| {
                    let system = self.systems.get(name).copied()?;
                    self.known
                        .iter()
                        .find_map(|(id, known)| (*known == system).then_some(*id))
                })
        })
    }

    /// The transport remap a `Reincarnation(old, new)` announcement
    /// carries (the reincarnation chapter §6): the restarted node announced the pair from its
    /// transport id, so the transport id now names `new`. Refused when
    /// the announcement's `old` does not resolve to the sender's own
    /// transport id, the host does not move another node's traffic on
    /// the announcer's word.
    fn remap(&mut self, src: &str, system: HostId, new: NodeId) -> bool {
        let index = self.roster.iter().position(|member| member == src);
        if index.is_none_or(|index| Self::system(index) != system) {
            return false;
        }
        self.current.insert(src.to_owned(), new);
        true
    }
}

/// Where the answer to an in-flight operation has to go.
#[derive(Debug, Clone)]
enum Waiter {
    /// The client asked this node directly.
    Client { node: String, msg_id: u64 },
    /// A peer forwarded the op here because this node is the primary. The
    /// reply goes back the way it came, so every Maelstrom request is
    /// answered by the node the client actually addressed.
    Forwarded {
        via: String,
        client: String,
        client_msg_id: u64,
    },
}

/// A membership verb proposed and accepted, whose answer still waits: the
/// establishing operation commits only through a quorum, and the era folds
/// exactly there (§8.7.1). The request names the successor era it watches
/// and the slot its establishing operation accepted; the reply leaves when
/// that era's record names that slot.
struct PendingMembership {
    /// The era the establishing operation establishes once it commits.
    watch_era: Era,
    /// The slot the proposal accepted.
    slot: Slot,
    /// Where the answer goes.
    waiter: Waiter,
    /// The reply body's type: the verb's `*_ok`.
    reply_kind: String,
}

#[derive(Default)]
struct NodeRunner {
    id: String,
    identity: Identity,
    replica: Option<Core>,
    kv: Kv,
    next_msg_id: u64,
    /// The host clock (S4): bumped once per driven input, carried as
    /// [`crate::replica::TimedInput::at`].
    tick: u64,
    /// `(client_id, request_num)` of an in-flight op -> where its answer
    /// goes. The operation identity the core carries opaque (§11.1) is
    /// exactly this pair, so an [`crate::effects::Effect::Apply`] correlates back to the
    /// Maelstrom client that is waiting.
    waiting: HashMap<(u64, u64), Waiter>,
    /// Membership verbs proposed but not yet committed: the establishing
    /// operation's slot and the era to watch for its fold.
    pending: Vec<PendingMembership>,
    /// The persistence home, when the node opts in:
    /// `MAELSTROM_UVR_STATE_DIR` set at init. `None` is the volatile
    /// default, no store, no file I/O; the provision path is the
    /// historical one, and no write is ever issued. The store moves into
    /// the boot gate at init and rides inside the marker session for the
    /// rest of the life; this slot is the pre-boot resting place only.
    store: Option<Store>,
    /// The running marker session, consumed by the clean shutdown's
    /// two-round halt.
    session: Option<Session<Gate>>,
    /// The boot-gate chapter §2 four-superblock copies this node carries, written on every
    /// persist. `None` before the first init completes, and always in
    /// the volatile mode, which carries no restart model and writes
    /// nothing.
    copies: Option<SuperblockCopies>,
    /// The old identity of a dirty restart whose bump is announced (§4)
    /// and re-announced on every tick (§8) until the identity is a voting
    /// member again. `None` on a fresh provision or a clean reopen.
    announce: Option<(HostId, Option<NodeId>)>,
}

#[cfg(feature = "c-abi")]
unsafe impl Send for NodeRunner {}

impl NodeRunner {
    fn on_message(&mut self, message: Incoming) {
        match message.kind() {
            "init" => self.on_init(&message),
            "vrr" => self.on_peer(&message),
            "proxy" => self.on_proxy(&message),
            "proxy_reply" => self.on_proxy_reply(&message),
            "read" | "write" | "cas" => self.on_client(&message),
            "join" | "promote" | "demote" | "leave" => self.on_membership(&message),
            other => eprintln!("ignoring unsupported message type {other}"),
        }
        self.flush_membership();
    }

    /// The init handshake: parse the roster, take the durability mode the
    /// environment selects (volatile default, persisted opt-in), and, in
    /// the persisted mode, decide the restart (§2): provision a first
    /// life, or reopen the durable evidence, cleanly
    /// under the saved identity, or dirty
    /// under a fresh host identity,
    /// whose restart the core's reincarnation machinery then owns. A
    /// state file the host cannot vouch for is the reopen refusal path:
    /// named, answered `error`, exit nonzero.
    fn on_init(&mut self, message: &Incoming) {
        let node_id = message
            .field("node_id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let mut members: Vec<String> = message
            .field("node_ids")
            .and_then(Value::as_array)
            .map(|ids| {
                ids.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        // The genesis order is the sorted membership; the node's own
        // `NodeId` is its position in that array.
        members.sort();
        self.id = node_id.clone();
        self.identity = Identity {
            roster: members.clone(),
            current: HashMap::new(),
            systems: members
                .iter()
                .enumerate()
                .map(|(index, name)| (name.clone(), Identity::system(index)))
                .collect(),
            known: HashMap::new(),
        };
        let Some(index) = members.iter().position(|member| member == &node_id) else {
            eprintln!("cannot provision replica for {node_id}");
            if let Some(msg_id) = message.msg_id() {
                self.reply(
                    &message.src,
                    msg_id,
                    serde_json::json!({
                        "type": "error",
                        "code": error::TEMPORARILY_UNAVAILABLE,
                        "text": "membership rejected",
                    }),
                );
            }
            return;
        };
        // The mode selection: a set, non-empty `MAELSTROM_UVR_STATE_DIR`
        // opts the node into the persisted mode; unset or empty is the
        // volatile default, no store, no file I/O, the provision path
        // below.
        self.store = match std::env::var("MAELSTROM_UVR_STATE_DIR") {
            Ok(dir) if !dir.is_empty() => match Store::open(std::path::Path::new(&dir), &node_id) {
                Ok(store) => Some(store),
                Err(reason) => self.refuse_node(
                    message,
                    format!("the state dir {dir} is unusable: {reason}"),
                ),
            },
            // Unset or empty: the volatile default. No store is opened and
            // no file is ever touched; the absent-evidence arm below takes
            // the historical provision path.
            _ => None,
        };
        let genesis_order = (0..members.len())
            .map(|index| Identity::member(&members, index))
            .collect::<Vec<_>>();
        for member in &genesis_order {
            self.identity.known.insert(member.node, member.system);
        }

        let knobs = ViewChangeKnobs {
            primary_timeout: PRIMARY_TIMEOUT_TICKS,
            // The §13.1 suffix budget: unbounded. The histories this harness
            // replicates are small, and the budget is a host policy knob (W5),
            // never a correctness input.
            view_change_budget: usize::MAX,
        };

        // The boot gate decides on durable evidence, the marker machine's
        // own ruling, never the host's (§2's superblocks). The volatile
        // default provisions exactly as the unpersisted host always ran.
        let gate = self.store.take().map(Gate::new);
        match gate {
            None => {
                // The volatile default: no store, no markers, the
                // historical provision path. The identity is the
                // deterministic genesis one, bitwise-recycled across
                // boots within a run: a harness shortcut against the
                // letter of the nonreuse law (uvr-io-obligations §5),
                // its amnesiac-voter risk discharged by the Joining
                // fence. The persisted mode draws a fresh identity per
                // life and is fully lawful.
                let own = genesis_order[index].node;
                #[cfg(feature = "c-abi")]
                if std::env::var_os("UVR_C_ABI").is_some() {
                    match core_abi::provision(own, &genesis_order, knobs) {
                        Ok(core) => {
                            self.identity.known.insert(own, Identity::system(index));
                            self.identity.current.insert(node_id.clone(), own);
                            self.replica = Some(Core::C(core));
                        }
                        Err(reason) => self.refuse_node(message, reason),
                    }
                    if let Some(msg_id) = message.msg_id() {
                        self.reply(&message.src, msg_id, serde_json::json!({"type": "init_ok"}));
                    }
                    self.drive(Input::Tick);
                    return;
                }
                match Node::provision(
                    own,
                    Identity::system(index),
                    genesis_order,
                    WeightedMajority,
                    SegmentedBlackboard::new(),
                    Stability::Volatile,
                    knobs,
                ) {
                    Ok(replica) => {
                        eprintln!(
                            "uvr-init: node {node_id} provisions the deterministic genesis identity (volatile mode; recycled across boots within a run)"
                        );
                        self.identity.known.insert(own, Identity::system(index));
                        self.identity.current.insert(node_id.clone(), own);
                        self.replica = Some(Core::Rust(Box::new(replica)));
                    }
                    Err(reason) => {
                        self.refuse_node(message, format!("provision refused: {reason:?}"))
                    }
                }
            }
            Some(gate) => match boot(gate) {
                Ok(BootOutcome::First(first)) => {
                    // The first life starts under a host-drawn identity.
                    let own = genesis_order[index].node;
                    match Node::provision(
                        own,
                        Identity::system(index),
                        genesis_order,
                        WeightedMajority,
                        SegmentedBlackboard::new(),
                        Stability::Volatile,
                        knobs,
                    ) {
                        Ok(replica) => {
                            eprintln!(
                                "uvr-init: node {node_id} provisions a fresh identity (first life)"
                            );
                            let session = first.start(own);
                            self.identity.known.insert(own, Identity::system(index));
                            self.identity.current.insert(node_id.clone(), own);
                            self.replica = Some(Core::Rust(Box::new(replica)));
                            self.session = Some(session);
                            self.copies = Some(lifecycle_markers(own, Marker::Joining));
                        }
                        Err(reason) => {
                            self.refuse_node(message, format!("provision refused: {reason:?}"))
                        }
                    }
                }
                Ok(BootOutcome::Clean(clean)) => {
                    self.reopen_clean(message, clean, index, knobs, &members);
                }
                Ok(BootOutcome::Crashed(crashed)) => {
                    self.reopen_crashed(message, crashed, index, knobs, &members);
                }
                Err((_, BootError::QuorumLost)) => self.refuse_node(
                    message,
                    "the marker set is torn: no identity cohort reaches the open threshold".into(),
                ),
                Err((_, BootError::Store(reason))) => {
                    // A torn or corrupt file is a crash artifact: the
                    // named refusal path, `error` to the init request,
                    // nonzero exit so Jepsen restarts the node.
                    self.refuse_node(
                        message,
                        format!("the persisted state is unreadable: {reason}"),
                    );
                }
            },
        }

        // Initialise the running state after the read-only boot. The
        // volatile mode has no file to write.
        if let Err(reason) = self.write_state() {
            self.refuse_node(message, format!("the state file is unwritable: {reason}"));
        }
        if let Some(msg_id) = message.msg_id() {
            self.reply(&message.src, msg_id, serde_json::json!({"type": "init_ok"}));
        }
        // The handshake completes before the first protocol emission.
        if let Some((system, old)) = self.announce {
            self.drive(Input::Reincarnate { system, old });
        }
    }

    /// The clean start: the saved identity continues. The
    /// [`crate::lifecycle::Vouched`] token constructs the same-identity resume.
    fn reopen_clean(
        &mut self,
        message: &Incoming,
        clean: Clean<Gate>,
        index: usize,
        knobs: ViewChangeKnobs,
        members: &[String],
    ) {
        let state = match clean.store().take_loaded() {
            Some(state) => state,
            None => self.refuse_node(message, "a clean boot read no state".into()),
        };
        if state.roster != members {
            self.refuse_node(
                message,
                format!(
                    "the persisted state names roster {:?}, not the init's {:?}",
                    state.roster, members
                ),
            );
        }
        let identity = clean.identity();
        self.identity
            .known
            .insert(identity, Identity::system(index));
        self.identity.current.insert(self.id.clone(), identity);
        let own = match self.identity.of(identity, Identity::system(index)) {
            Some(own) => own,
            None => self.refuse_node(
                message,
                format!(
                    "the persisted identity {} does not name system {}",
                    identity,
                    Identity::system(index).get()
                ),
            ),
        };
        let (journal, table) = match self.rebuild(&state, message) {
            Some(built) => built,
            None => return,
        };
        let (session, vouched) = clean.start();
        match Replica::resume(
            vouched,
            own,
            WeightedMajority,
            journal,
            state.progress,
            table,
            Stability::Volatile,
            knobs,
        ) {
            Ok(replica) => {
                eprintln!(
                    "uvr-init: node {} reopens cleanly (the stopped quorum proved the drain; identity {})",
                    self.id, own
                );
                self.replica = Some(Core::Rust(Box::new(replica)));
                self.session = Some(session);
                self.copies = Some(state.copies);
            }
            Err(reason) => self.refuse_node(message, format!("resume refused: {reason:?}")),
        }
    }

    /// The reincarnation: the saved identity is
    /// dead and the host mints a fresh one.
    /// The announcement follows immediately. A crash before the seat
    /// re-reads the old markers and mints another identity.
    fn reopen_crashed(
        &mut self,
        message: &Incoming,
        crashed: Crashed<Gate>,
        index: usize,
        knobs: ViewChangeKnobs,
        members: &[String],
    ) {
        let state = match crashed.store().take_loaded() {
            Some(state) => state,
            None => self.refuse_node(message, "a crashed boot read no state".into()),
        };
        if state.roster != members {
            self.refuse_node(
                message,
                format!(
                    "the persisted state names roster {:?}, not the init's {:?}",
                    state.roster, members
                ),
            );
        }
        let new = fresh_identity();
        let (session, pair) = match crashed.start(new) {
            Ok(started) => started,
            Err(crate::lifecycle::RestartRefusal::InvalidReplacement(identity)) => self
                .refuse_node(
                    message,
                    format!("the replacement identity is invalid: {identity}"),
                ),
            Err(crate::lifecycle::RestartRefusal::QuorumLost) => self.refuse_node(
                message,
                "the marker set is torn: no identity cohort reaches the open threshold".into(),
            ),
        };
        self.identity
            .known
            .insert(pair.old, Identity::system(index));
        self.identity
            .known
            .insert(pair.new, Identity::system(index));
        self.identity.current.insert(self.id.clone(), pair.new);
        let own = match self.identity.of(pair.new, Identity::system(index)) {
            Some(own) => own,
            None => self.refuse_node(
                message,
                format!(
                    "the bumped identity {} does not name system {}",
                    pair.new,
                    Identity::system(index).get()
                ),
            ),
        };
        let crashed_identity = match self.identity.of(pair.old, Identity::system(index)) {
            Some(crashed) => crashed,
            None => self.refuse_node(
                message,
                format!(
                    "the superseded identity {} does not name system {}",
                    pair.old,
                    Identity::system(index).get()
                ),
            ),
        };
        let (journal, table) = match self.rebuild(&state, message) {
            Some(built) => built,
            None => return,
        };
        match Replica::reincarnate(
            pair,
            own,
            WeightedMajority,
            journal,
            state.progress,
            table,
            Stability::Volatile,
            knobs,
        ) {
            Ok(replica) => {
                eprintln!(
                    "uvr-init: node {} reopens dirty under a fresh identity: {} -> {}",
                    self.id, crashed_identity, own
                );
                self.replica = Some(Core::Rust(Box::new(replica)));
                self.identity
                    .known
                    .insert(crashed_identity, Identity::system(index));
                self.identity.known.insert(own, Identity::system(index));
                self.announce = Some((Identity::system(index), Some(crashed_identity)));
                self.session = Some(session);
                // The markers stay exactly as read. Runtime persistence
                // writes the running state beneath them.
                self.copies = Some(state.copies);
            }
            Err(reason) => self.refuse_node(message, format!("reincarnate refused: {reason:?}")),
        }
    }

    /// The shared reconstruction of a later life: the journal rebuilt from
    /// the persisted history, the overlap table folded at the committed
    /// frontier, and the application state replayed to the applied
    /// frontier. `None` is a refusal, already answered.
    fn rebuild(
        &mut self,
        state: &NodeState,
        message: &Incoming,
    ) -> Option<(
        SegmentedBlackboard,
        std::sync::Arc<crate::configuration::OverlapTable>,
    )> {
        let mut journal = SegmentedBlackboard::new();
        if let Some(first) = state.entries.first() {
            if first.slot != VOID_SLOT {
                self.refuse_node(
                    message,
                    format!(
                        "the persisted history begins at slot {}, not the genesis anchor {}",
                        first.slot.0, VOID_SLOT.0
                    ),
                );
            }
            if let Err(reason) = journal.install_suffix(first.slot, &state.entries) {
                self.refuse_node(
                    message,
                    format!("the persisted history is not contiguous: {reason:?}"),
                );
            }
        }
        let table = match fold_table(&state.entries, state.progress.committed) {
            Ok(table) => std::sync::Arc::new(table),
            Err(reason) => {
                self.refuse_node(message, reason);
            }
        };
        // The application state the applied frontier names is rebuilt from
        // the persisted history (replay-safe: `kv.rs`); the core re-emits
        // the committed-but-unapplied upcalls itself.
        for entry in &state.entries {
            if entry.slot > state.progress.applied {
                break;
            }
            if let Payload::Operation { id, payload } = &entry.payload {
                let _ = self.execute(*id, payload);
            }
        }
        Some((journal, table))
    }

    /// A restart this node cannot honestly enter: the named refusal path,
    /// the diagnostic on stderr, `error` to the init request, nonzero exit
    /// so Jepsen restarts the node. Never a panic.
    fn refuse_node(&mut self, message: &Incoming, why: String) -> ! {
        eprintln!("uvr-init: node {} refuses to start: {why}", self.id);
        if let Some(msg_id) = message.msg_id() {
            self.reply(
                &message.src,
                msg_id,
                serde_json::json!({
                    "type": "error",
                    "code": error::TEMPORARILY_UNAVAILABLE,
                    "text": format!("node refuses to start: {why}"),
                }),
            );
        }
        std::process::exit(1);
    }

    /// The write-through barrier: the file carries the state the core just
    /// published BEFORE any released effect is routed, the invariant that
    /// makes a kill lose at most the in-flight input (§7). A failure is
    /// determinate: the node stops (exit nonzero, Jepsen restarts it from
    /// the last good file) rather than serving on a store it cannot vouch
    /// for.
    fn persist(&mut self) {
        if self.replica.is_none() {
            return;
        }
        if let Err(reason) = self.write_state() {
            eprintln!("uvr-init: the state file failed write-through: {reason}");
            std::process::exit(1);
        }
    }

    /// Builds the snapshot and writes it: the first life creates the
    /// whole file; an armed store commits the delta, the new entries
    /// append, then the header slot rewrites (the store's own barrier).
    /// The store rides inside the running session, or in its pre-boot
    /// resting place, and the write reaches it there.
    fn write_state(&mut self) -> Result<(), String> {
        let Some(replica) = &self.replica else {
            return Ok(());
        };
        let Some(copies) = self.copies else {
            return Ok(());
        };
        let progress = progress_for_host(replica.progress());
        let journal = replica.journal();
        let view = journal.view();
        let roster = self.identity.roster.clone();
        let write = |store: &mut Store| {
            if store.armed() {
                store.commit(copies, progress, &view)
            } else {
                let state = NodeState::snapshot(copies, roster, progress, &view)?;
                store.create(&state)
            }
        };
        if let Some(session) = self.session.as_mut() {
            return session.store_mut().write_through(write);
        }
        if let Some(store) = self.store.as_mut() {
            return write(store);
        }
        Ok(())
    }

    /// A clean stop. Any failure is logged, not
    /// fatal: the markers keep the last honest
    /// reading and the next init resurrects, never
    /// a [`crate::lifecycle::Marker::Stopped`] claim the drain did not earn
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    /// The volatile mode carries no markers; EOF is just exit.
    fn clean_shutdown(&mut self) {
        if self.replica.is_none() {
            return;
        }
        let Some(mut session) = self.session.take() else {
            // No marker session: the volatile mode. EOF is just exit.
            return;
        };
        // Stage the current running state beneath both marker writes.
        let Some(replica) = self.replica.as_ref() else {
            self.session = Some(session);
            return;
        };
        let progress = progress_for_host(replica.progress());
        let journal = replica.journal();
        let view = journal.view();
        session.store_mut().stage_state(progress, view);
        // The two-round halt; a failure at any round leaves the
        // honest markers on disk and
        // the next init resurrects, never a `Stopped` claim the
        // drain did not earn.
        match session.begin_stop() {
            Ok(halting) => match halting.drain() {
                Ok(draining) => {
                    if let Err((_, reason)) = draining.finish_stop() {
                        eprintln!(
                            "uvr-init: the clean stop did not write the stopped marker: {reason}"
                        );
                    }
                }
                Err((_, reason)) => {
                    eprintln!("uvr-init: the clean stop did not drain: {reason}");
                }
            },
            Err((session, reason)) => {
                eprintln!("uvr-init: the clean stop did not write the stopping marker: {reason}");
                self.session = Some(session);
            }
        }
    }

    fn on_peer(&mut self, message: &Incoming) {
        let Some(wire) = message
            .field("wire")
            .and_then(Value::as_str)
            .and_then(from_hex)
        else {
            eprintln!("peer message without a decodable wire field");
            return;
        };
        let decoded = match Message::unpack_from(&wire) {
            Ok(decoded) => decoded,
            Err(reason) => {
                eprintln!("peer message failed the VRR codec: {reason:?}");
                return;
            }
        };
        // Transport attribution. A `Reincarnation(old, new)` announcement
        // (§4) is attributed to the identity it names: the announcement's
        // sender is the transport-attributed restarted node, and the pair
        // is the transport remap (§6), from here on, the sender's traffic
        // is attributed to the new identity, and the superseded one's
        // replies can never regain eligibility.
        let from = match &decoded.body {
            Body::Reincarnation {
                system,
                new,
                committed: _,
                prepared: _,
                ..
            } if self.identity.remap(&message.src, *system, *new) => {
                self.identity.known.insert(*new, *system);
                *new
            }
            _ => {
                let system = self.identity.systems.get(&message.src).copied();
                let association = system.and_then(|system| {
                    self.replica.as_ref().and_then(|replica| {
                        replica
                            .config()
                            .current()
                            .config
                            .order()
                            .iter()
                            .find(|member| member.system == system)
                            .map(|member| (member.node, member.system))
                    })
                });
                if let Some((node, system)) = association {
                    self.identity.known.insert(node, system);
                    self.identity.current.insert(message.src.clone(), node);
                }
                let Some(from) = self.identity.attributed(&message.src) else {
                    eprintln!("peer message from unknown node {}", message.src);
                    return;
                };
                from
            }
        };
        self.drive(Input::Peer {
            from,
            message: decoded,
        });
    }

    fn on_client(&mut self, message: &Incoming) {
        let Some(msg_id) = message.msg_id() else {
            eprintln!("client op without msg_id");
            return;
        };
        let Some(client_id) = client_number(&message.src) else {
            eprintln!("unparseable client id {}", message.src);
            return;
        };
        let waiter = Waiter::Client {
            node: message.src.clone(),
            msg_id,
        };
        // The client's own `msg_id` is per-client monotonic and identical at
        // every node, so it is the request number. A per-node counter would
        // diverge across replicas and stall a client after a primary change.
        self.submit(client_id, msg_id, &message.body, waiter);
    }

    /// A peer forwarded a client op here because it believes this node leads.
    fn on_proxy(&mut self, message: &Incoming) {
        let Some(client) = message.field("client").and_then(Value::as_str) else {
            eprintln!("proxy without a client");
            return;
        };
        let Some(client_msg_id) = message.field("client_msg_id").and_then(Value::as_u64) else {
            eprintln!("proxy without a client_msg_id");
            return;
        };
        let Some(op) = message.field("op").cloned() else {
            eprintln!("proxy without an op");
            return;
        };
        let Some(client_id) = client_number(client) else {
            eprintln!("proxy for unparseable client {client}");
            return;
        };
        let waiter = Waiter::Forwarded {
            via: message.src.clone(),
            client: client.to_string(),
            client_msg_id,
        };
        self.submit(client_id, client_msg_id, &op, waiter);
    }

    /// Submits one client operation, forwarding to the primary when this
    /// node does not lead. Without forwarding, Maelstrom's client picks a
    /// node at random and roughly `1 - 1/K` of all operations are refused
    /// outright, which starves the log and leaves the checker almost
    /// nothing to verify.
    fn submit(&mut self, client_id: u64, request_num: u64, op: &Value, waiter: Waiter) {
        let kind = op.get("type").and_then(Value::as_str).unwrap_or("");
        if matches!(kind, "join" | "promote" | "demote" | "leave") {
            return self.submit_membership(kind, op, waiter);
        }
        let key = op.get("key").cloned().unwrap_or(Value::Null);
        let request = match kind {
            "read" => KvRequest::Read {
                client_id,
                request_num,
                key,
            },
            "write" => KvRequest::Write {
                client_id,
                request_num,
                key,
                value: op.get("value").cloned().unwrap_or(Value::Null),
            },
            "cas" => KvRequest::Cas {
                client_id,
                request_num,
                key,
                from: op.get("from").cloned().unwrap_or(Value::Null),
                to: op.get("to").cloned().unwrap_or(Value::Null),
            },
            other => {
                eprintln!("unsupported client op {other}");
                return;
            }
        };

        if !self.leads() {
            // Forward once. A node that received a forward and still does
            // not lead refuses rather than bouncing it on, so a stale view
            // cannot start a forwarding loop.
            let primary = self
                .primary()
                .and_then(|id| self.identity.string_of(id).map(str::to_owned));
            match (&waiter, primary) {
                (Waiter::Client { node, msg_id }, Some(primary)) if primary != self.id => {
                    let body = serde_json::json!({
                        "type": "proxy",
                        "client": node,
                        "client_msg_id": msg_id,
                        "op": op,
                    });
                    // Deliberately no reply here: if the primary never
                    // answers, the operation is genuinely indeterminate, and
                    // claiming a definite failure would be a lie to the
                    // checker.
                    self.send(&primary, body);
                }
                _ => self.refuse(&waiter, "not the primary"),
            }
            return;
        }

        let payload = match serde_json::to_vec(&request) {
            Ok(payload) => payload,
            Err(reason) => {
                eprintln!("cannot encode kv request: {reason}");
                return;
            }
        };
        self.waiting
            .insert((client_id, request_num), waiter.clone());
        // The operation identity is the (client, request) pair itself:
        // assigned by the host, carried opaque by the core (§11.1, B2), and
        // handed back at `Effect::Apply`, where it finds the waiter.
        let stepped = self.step(Input::Propose {
            operation: Operation {
                id: OperationId {
                    msb: client_id,
                    lsb: request_num,
                },
                payload: payload.into(),
            },
        });
        match stepped {
            Ok(effects) => self.route(effects),
            Err(rejection) => {
                // `plan` refused before anything appended: the operation
                // provably never entered the log, so a definite failure is
                // the honest answer.
                self.waiting.remove(&(client_id, request_num));
                eprintln!("proposal refused: {rejection:?}");
                self.refuse(&waiter, "request refused by primary");
            }
        }
    }

    /// One membership verb, addressed by a client. The verb targets a node
    /// by `node_id`; the answering path is the KV path's: the addressed
    /// node submits, a backup forwards once to the primary.
    fn on_membership(&mut self, message: &Incoming) {
        let Some(msg_id) = message.msg_id() else {
            eprintln!("membership verb without msg_id");
            return;
        };
        let waiter = Waiter::Client {
            node: message.src.clone(),
            msg_id,
        };
        self.submit_membership(message.kind(), &message.body, waiter);
    }

    /// Submits one membership verb, direct or forwarded. The host's own
    /// pre-gates run before the core is touched: a verb without a
    /// `node_id`, or naming an id outside the bench roster (fixed by
    /// `node_ids`), is a definite malformed request. At the primary the
    /// verb becomes [`crate::replica::Input::Reconfigure`], [`crate::configuration::SystemOperation::Join`]/[`crate::configuration::SystemOperation::Decrement`]/[`crate::configuration::SystemOperation::Leave`] stop
    /// the world (`pivot: None`), [`crate::configuration::SystemOperation::Increment`] takes the §8.7.6 pivot when
    /// one exists for this leader. The reply is not the proposal's: it
    /// leaves at the era fold (§8.7.1), so a primary death or a view
    /// change that drops the uncommitted establishing operation leaves
    /// the request unanswered, the honest indeterminate. Every core
    /// refusal is answered as a named Maelstrom error carrying the
    /// refusal diagnostic, never a crash.
    fn submit_membership(&mut self, kind: &str, request: &Value, waiter: Waiter) {
        let Some(target) = request.get("node_id").and_then(Value::as_str) else {
            self.membership_error(
                &waiter,
                error::MALFORMED_REQUEST,
                "membership verb without a node_id".to_string(),
            );
            return;
        };
        // A peer that gossips a view before it sends a commit still
        // identifies its sender's current core identity. Persisted peers
        // have no transport map until their process reports in, so the
        // system association is reconstructed from the configuration.
        for member in self
            .replica
            .as_ref()
            .map(|replica| replica.config().current().config.order().to_vec())
            .unwrap_or_default()
        {
            self.identity
                .known
                .entry(member.node)
                .or_insert(member.system);
        }
        if !self.identity.roster.iter().any(|member| member == target) {
            self.membership_error(
                &waiter,
                error::MALFORMED_REQUEST,
                format!("membership verb names {target}, which is not a bench node"),
            );
            return;
        }
        let Some(node) = self.identity.attributed(target) else {
            self.membership_error(
                &waiter,
                error::MALFORMED_REQUEST,
                format!("membership verb names {target}, which is not a bench node"),
            );
            return;
        };
        if !self.leads() {
            // Forward once. The same ruling as the KV path: a node that
            // received a forward and still does not lead refuses rather
            // than bouncing it on.
            let primary = self
                .primary()
                .and_then(|id| self.identity.string_of(id).map(str::to_owned));
            match (&waiter, primary) {
                (Waiter::Client { node, msg_id }, Some(primary)) if primary != self.id => {
                    let body = serde_json::json!({
                        "type": "proxy",
                        "client": node,
                        "client_msg_id": msg_id,
                        "op": request,
                    });
                    self.send(&primary, body);
                }
                _ => self.refuse(&waiter, "not the primary"),
            }
            return;
        }
        let replica = self.replica.as_ref().expect("leads() held a live replica");
        // A join appends a learner at the end of the succession sequence:
        // position <= len() is the fold's R11 precondition, and len() of
        // the current configuration is the only position that appends.
        let position = replica.config().current().config.len();
        let operation = match kind {
            "join" => SystemOperation::Join {
                system: self.identity.system_of(node).unwrap_or_else(|| {
                    Identity::system(
                        self.identity
                            .roster
                            .iter()
                            .position(|name| name == target)
                            .expect("target is in roster"),
                    )
                }),
                node,
                position,
            },
            "promote" => SystemOperation::Increment(node),
            "demote" => SystemOperation::Decrement(node),
            "leave" => SystemOperation::Leave(node),
            _ => unreachable!("the dispatch match admits four membership kinds"),
        };
        let pivot = match &operation {
            SystemOperation::Increment(_) => self.pivot_for(&operation),
            _ => None,
        };
        let stepped = self.step(Input::Reconfigure {
            op: operation.clone(),
            pivot: pivot.clone(),
        });
        let stepped = match (&pivot, stepped) {
            (Some(_), Err(PlanRefusal::ReconfigureViewExhausted { .. })) => {
                // The named `v'` is not representable (§8.7.3 forbids
                // wraparound); the stop-the-world path names no `v'`,
                // retry without the pivot.
                self.step(Input::Reconfigure {
                    op: operation,
                    pivot: None,
                })
            }
            (_, stepped) => stepped,
        };
        match stepped {
            Ok(effects) => {
                self.route(effects);
                let replica = self
                    .replica
                    .as_ref()
                    .expect("an accepted proposal implies a live replica");
                let progress = replica.progress();
                let watch_era = current(progress)
                    .era()
                    .next()
                    .expect("an accepted establishing operation has a successor era");
                self.pending.push(PendingMembership {
                    watch_era,
                    slot: Slot(progress.accepted),
                    waiter,
                    reply_kind: format!("{kind}_ok"),
                });
            }
            Err(rejection) => {
                eprintln!("reconfiguration refused: {rejection:?}");
                self.membership_error(
                    &waiter,
                    error::TEMPORARILY_UNAVAILABLE,
                    format!("reconfiguration refused: {rejection:?}"),
                );
            }
        }
    }

    /// The concrete pivot for this leader under the fold of `operation`,
    /// when one exists (§8.7.6). A leader with no legal split gets `None`:
    /// the stop-the-world fallback is a latency outcome, not an error.
    fn pivot_for(&self, operation: &SystemOperation) -> Option<crate::replica::Pivot> {
        let replica = self.replica.as_ref()?;
        let progress = replica.progress();
        let current = replica.config();
        let slot = Slot(progress.accepted).next()?;
        let next = current.extend(operation, slot).ok()?;
        construct_pivot(
            &WeightedMajority,
            &current.current().config,
            &next.current().config,
            replica.own(),
        )
    }

    /// A membership refusal: a named Maelstrom error carrying the core's
    /// refusal diagnostic, echoing the node's current configuration view
    /// , the same shape the KV path's definite failures answer with.
    fn membership_error(&mut self, waiter: &Waiter, code: u32, text: String) {
        let body = serde_json::json!({
            "type": "error",
            "code": code,
            "text": text,
            "config": self.config_view(),
        });
        self.answer(waiter, body);
    }

    /// Answers every membership request whose establishing operation has
    /// committed and folded (§8.7.1): the watched era's record names the
    /// proposal's slot. Runs after every driven input, because the commit
    /// cascade rides ordinary peer traffic and ticks. An establishing
    /// operation a view change replaced never establishes anything here,
    /// whether it committed elsewhere is unknowable from this node, so
    /// the request gets no answer and the pending entry is dropped.
    fn flush_membership(&mut self) {
        if self.pending.is_empty() {
            return;
        }
        let Some(table) = self.replica.as_ref().map(|replica| replica.config()) else {
            self.pending.clear();
            return;
        };
        let view = self.config_view();
        let mut answered: Vec<(Waiter, String, Value)> = Vec::new();
        let mut settled: Vec<usize> = Vec::new();
        for (index, pending) in self.pending.iter().enumerate() {
            match table.record(pending.watch_era) {
                Some(record) if record.established_by == pending.slot => {
                    answered.push((
                        pending.waiter.clone(),
                        pending.reply_kind.clone(),
                        view.clone(),
                    ));
                    settled.push(index);
                }
                Some(_) => {
                    eprintln!("membership verb lost: its establishing operation never committed");
                    settled.push(index);
                }
                None => {}
            }
        }
        for index in settled.iter().rev() {
            self.pending.remove(*index);
        }
        for (waiter, reply_kind, config) in answered {
            let body = serde_json::json!({
                "type": reply_kind,
                "config": config,
            });
            self.answer(&waiter, body);
        }
    }

    /// The node's current configuration view (§8.7.1), read through the
    /// same public surface the KV path drives: the published progress and
    /// its overlap table's newest record, the member order in succession
    /// sequence, each with its weight, with the current view and era.
    fn config_view(&self) -> Value {
        let Some(replica) = self.replica.as_ref() else {
            return serde_json::json!({ "era": 0, "view_era": 0, "view": 0, "members": [] });
        };
        let progress = replica.progress();
        let current = current(progress);
        let established = replica.config();
        let established = established.current();
        let members = established
            .config
            .order()
            .iter()
            .map(|member| {
                serde_json::json!({
                    "node": self.identity.string_of(member.node),
                    "weight": member.weight.0,
                })
            })
            .collect::<Vec<_>>();
        serde_json::json!({
            "era": established.era.get(),
            "view_era": current.era().get(),
            "view": current.view().get(),
            "members": members,
        })
    }

    /// Reconstructs the transport attribution of a configured peer from
    /// the replicated system-to-identity association.
    fn observe_membership(&mut self) {
        let members = self
            .replica
            .as_ref()
            .map(|replica| replica.config().current().config.order().to_vec())
            .unwrap_or_default();
        for member in members {
            self.identity
                .known
                .entry(member.node)
                .or_insert(member.system);
            if let Some(name) = self
                .identity
                .roster
                .iter()
                .find(|name| self.identity.systems.get(*name) == Some(&member.system))
            {
                self.identity
                    .current
                    .entry(name.clone())
                    .or_insert(member.node);
            }
        }
    }

    fn on_tick(&mut self) {
        let Some(_replica) = &self.replica else {
            return;
        };
        self.observe_membership();

        // The tick drives the bootstrap promotion path's decisions and the
        // view-change suspicion timeout (S4).
        self.drive(Input::Tick);
        // The §8 re-announce: a bumped identity that is not yet a voting
        // member re-announces on every tick until the forced sequence
        // promotes it (or a stable leader exists to finish it). The
        // announcement is idempotent at the leader (§4).
        if let Some((system, old)) = self.announce {
            let voting = self.replica.as_ref().is_some_and(|replica| {
                replica
                    .config()
                    .current()
                    .config
                    .weight_of(replica.own())
                    .is_some_and(|weight| weight.0 >= 1)
            });
            if !voting {
                self.drive(Input::Reincarnate { system, old });
            } else {
                self.announce = None;
            }
        }
    }

    /// Whether this node is the [`crate::progress::Status::Normal`] primary of its current view, the
    /// only node a client op may be proposed to (§4).
    fn leads(&self) -> bool {
        match &self.replica {
            Some(replica) => {
                replica.progress().status == Status::Normal.to_word()
                    && self.primary() == Some(replica.own())
            }
            None => false,
        }
    }

    /// The primary of the node's current view under its own configuration
    /// history, when the configuration can name one.
    fn primary(&self) -> Option<NodeId> {
        let replica = self.replica.as_ref()?;
        let current = current(replica.progress());
        replica
            .config()
            .record(current.era())?
            .config
            .primary(current.view())
    }

    /// Steps the replica and routes everything that falls out. Plan
    /// rejections here are protocol weather (a fenced node refusing a peer
    /// message, a duplicate acknowledgement), each already named by the
    /// core; the drop diagnostics live on the observation handle.
    fn drive(&mut self, input: Input) {
        if let Ok(effects) = self.step(input) {
            self.route(effects);
        }
    }

    /// One plan/publish interval (§7, §12), closed by the host's own
    /// write-through barrier: the published state reaches the state file
    /// (fsynced) BEFORE the released effects are returned for routing, so
    /// no effect, a peer datagram, an applied answer to a client, is
    /// observable before what supports it is durable. [`crate::effects::Stability::Volatile`] always
    /// publishes; the parked outcome cannot arise at [`crate::effects::Stability::Volatile`]
    /// and is refused loudly rather than absorbed.
    fn step(&mut self, input: Input) -> Result<Vec<Effect>, PlanRefusal> {
        let Some(replica) = &mut self.replica else {
            return Ok(Vec::new());
        };
        self.tick += 1;
        let effects = replica.step(input, self.tick)?;
        self.persist();
        Ok(effects)
    }

    /// Executes released effects, including the [`crate::replica::Input::Applied`] feedback each
    /// [`crate::effects::Effect::Apply`] cascades into (§11.1): the acknowledgement carries no
    /// result, the boundary is one-way, and the core never answers a
    /// proposal (B2), so the waiting client is answered here, at apply
    /// time, by the host.
    fn route(&mut self, effects: Vec<Effect>) {
        let mut pending = VecDeque::from(effects);
        while let Some(effect) = pending.pop_front() {
            match effect {
                Effect::Send { to, message, .. } => {
                    // The effect's route era is a transport-visible fact
                    // (W1) that matters under overlap mode; this cluster
                    // runs a single era, so routing needs only the
                    // recipient. A core identity the roster's reach cannot
                    // resolve is a host defect: dropped, loudly.
                    let peer = self.identity.string_of(to).map(str::to_owned);
                    match peer {
                        Some(peer) => self.send_peer(&peer, &message),
                        None => eprintln!("effect names identity {} outside the roster", to.0),
                    }
                }
                Effect::Apply {
                    slot,
                    operation_id,
                    payload,
                } => {
                    // Every replica executes; only the node holding the
                    // waiter answers. Replay after a reincarnation
                    // restore is safe for this service (see kv.rs), and finds no
                    // waiter.
                    let response = self.execute(operation_id, &payload);
                    if let Some(waiter) = self.waiting.remove(&(operation_id.msb, operation_id.lsb))
                    {
                        self.answer(&waiter, response.body());
                    }
                    match self.step(Input::Applied { slot }) {
                        Ok(more) => {
                            for effect in more.into_iter().rev() {
                                pending.push_front(effect);
                            }
                        }
                        Err(rejection) => {
                            eprintln!("applied acknowledgement refused: {rejection:?}")
                        }
                    }
                }
                Effect::Persist(_) => {
                    eprintln!("volatile stability releases no persistence intents")
                }
                Effect::AdminResponse { .. } => {
                    // The admin ingress is the operator CLI's
                    // (`Input::SubmitPlan`); the bench host submits no
                    // plans, so no verdict can arrive here. The arm keeps
                    // the match exhaustive; a verdict that somehow
                    // arrives is dropped, loudly.
                    eprintln!("the bench host renders no admin verdicts");
                }
            }
        }
    }

    /// Runs one committed entry against the replicated service. The
    /// envelope is cross-checked against the payload, so a mismatched
    /// replication envelope cannot execute silently.
    fn execute(&mut self, operation_id: OperationId, payload: &[u8]) -> KvResponse {
        let (client_id, request_num) = (operation_id.msb, operation_id.lsb);
        match serde_json::from_slice::<KvRequest>(payload) {
            Ok(request) if request.ids() == (client_id, request_num) => self.kv.execute(&request),
            Ok(_) => KvResponse::Failed {
                client_id,
                request_num,
                code: error::TEMPORARILY_UNAVAILABLE,
                text: "replication envelope does not match payload".into(),
            },
            Err(reason) => KvResponse::Failed {
                client_id,
                request_num,
                code: error::TEMPORARILY_UNAVAILABLE,
                text: format!("undecodable payload: {reason}"),
            },
        }
    }

    /// Routes one answer to whoever is waiting, hopping back through the
    /// forwarding node when the op arrived by proxy.
    fn answer(&mut self, waiter: &Waiter, body: Value) {
        match waiter {
            Waiter::Client { node, msg_id } => self.reply(&node.clone(), *msg_id, body),
            Waiter::Forwarded {
                via,
                client,
                client_msg_id,
            } => {
                let body = serde_json::json!({
                    "type": "proxy_reply",
                    "client": client,
                    "client_msg_id": client_msg_id,
                    "body": body,
                });
                self.send(&via.clone(), body);
            }
        }
    }

    /// The primary answered a forwarded op; relay it to the client that
    /// this node originally accepted the request from.
    fn on_proxy_reply(&mut self, message: &Incoming) {
        let Some(client) = message
            .field("client")
            .and_then(Value::as_str)
            .map(str::to_owned)
        else {
            eprintln!("proxy_reply without a client");
            return;
        };
        let Some(client_msg_id) = message.field("client_msg_id").and_then(Value::as_u64) else {
            eprintln!("proxy_reply without a client_msg_id");
            return;
        };
        let Some(body) = message.field("body").cloned() else {
            eprintln!("proxy_reply without a body");
            return;
        };
        self.reply(&client, client_msg_id, body);
    }

    /// A definite failure: the operation provably never entered the log.
    fn refuse(&mut self, waiter: &Waiter, text: &str) {
        let body = serde_json::json!({
            "type": "error",
            "code": error::TEMPORARILY_UNAVAILABLE,
            "text": text,
        });
        self.answer(waiter, body);
    }

    fn send_peer(&mut self, peer: &str, message: &Message) {
        let mut bytes = vec![0u8; message.packed_len()];
        match message.pack_into(&mut bytes) {
            Ok(_) => {
                let body = serde_json::json!({"type": "vrr", "wire": to_hex(&bytes)});
                self.send(peer, body);
            }
            Err(reason) => eprintln!("cannot encode VRR message: {reason:?}"),
        }
    }

    fn reply(&mut self, dest: &str, in_reply_to: u64, mut body: Value) {
        if let Value::Object(fields) = &mut body {
            fields.insert("in_reply_to".into(), Value::from(in_reply_to));
        }
        self.send(dest, body);
    }

    fn send(&mut self, dest: &str, mut body: Value) {
        self.next_msg_id += 1;
        if let Value::Object(fields) = &mut body {
            fields.insert("msg_id".into(), Value::from(self.next_msg_id));
        }
        let envelope = Outgoing {
            src: self.id.clone(),
            dest: dest.to_string(),
            body,
        };
        match serde_json::to_string(&envelope) {
            Ok(line) => {
                let mut stdout = std::io::stdout().lock();
                if writeln!(stdout, "{line}").is_err() {
                    return;
                }
                let _ = stdout.flush();
            }
            Err(reason) => eprintln!("cannot encode outgoing envelope: {reason}"),
        }
    }
}

/// A fresh opaque identity minted by the host for a first or dirty boot.
/// No relationship to a host identifier or an earlier identity is used.
fn fresh_identity() -> NodeId {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    NodeId(nanos ^ (u128::from(std::process::id()) << 64) ^ (nanos >> 64) | 1)
}

/// Four uniform copies of one marker state, the shape every marker
/// write leaves on disk.
fn lifecycle_markers(identity: NodeId, marker: Marker) -> SuperblockCopies {
    SuperblockCopies {
        copies: std::array::from_fn(|_| CopyState { identity, marker }),
    }
}

/// The boot gate's host store: read the durable marker copies and run
/// the controlled stop. The stop writes state beneath
/// its marker rounds through the gate's staged snapshot.
struct Gate {
    store: std::cell::RefCell<Option<Store>>,
    staged: std::cell::RefCell<Option<StagedBeneath>>,
    loaded: std::cell::RefCell<Option<NodeState>>,
}

/// What a marker commit writes beneath the markers.
enum StagedBeneath {
    /// The durable state beneath the controlled stop's marker rounds.
    State {
        /// The progress record written beneath the markers.
        progress: crate::replica::PersistedProgress,
        /// The journal written beneath the markers.
        view: <SegmentedBlackboard as Journal>::View,
    },
}

impl Gate {
    /// The gate over a freshly opened store.
    fn new(store: Store) -> Gate {
        Gate {
            store: std::cell::RefCell::new(Some(store)),
            staged: std::cell::RefCell::new(None),
            loaded: std::cell::RefCell::new(None),
        }
    }

    /// The state the boot read, taken by the runtime for its
    /// reconstruction.
    fn take_loaded(&self) -> Option<NodeState> {
        self.loaded.borrow_mut().take()
    }

    /// Stages the durable state a marker rewrite lands over.
    fn stage_state(
        &self,
        progress: crate::replica::PersistedProgress,
        view: <SegmentedBlackboard as Journal>::View,
    ) {
        *self.staged.borrow_mut() = Some(StagedBeneath::State { progress, view });
    }

    /// The runtime's write-through: its own durable write (progress and
    /// journal under the current, unchanged markers) while the gate is
    /// held by a session.
    fn write_through(
        &self,
        write: impl FnOnce(&mut Store) -> Result<(), String>,
    ) -> Result<(), String> {
        match self.store.borrow_mut().as_mut() {
            Some(store) => write(store),
            None => Ok(()),
        }
    }
}

impl LifecycleStore for Gate {
    type Error = String;

    fn read_copies(&mut self) -> Result<Option<SuperblockCopies>, String> {
        let mut slot = self.store.borrow_mut();
        let Some(store) = slot.as_mut() else {
            return Ok(None);
        };
        match store.load() {
            Ok(state) => {
                let copies = state.copies;
                *self.loaded.borrow_mut() = Some(state);
                Ok(Some(copies))
            }
            Err(store::StoreError::Absent) => Ok(None),
            Err(store::StoreError::Corrupt(reason)) => Err(reason),
        }
    }

    fn commit(&mut self, copies: &SuperblockCopies) -> Result<(), String> {
        let mut slot = self.store.borrow_mut();
        let Some(store) = slot.as_mut() else {
            return Err("a marker commit without a store".into());
        };
        // The stage is read, not consumed: the controlled halt's two
        // rounds each write the same staged state beneath their markers
        // (the drain between them changes nothing the markers vouch
        // for), so a stage set before round one still stands at round
        // two.
        let staged = self.staged.borrow();
        let Some(StagedBeneath::State { progress, view }) = staged.as_ref() else {
            return Err("a marker commit with nothing staged beneath it".into());
        };
        store.commit(*copies, *progress, view)
    }

    fn drain(&mut self) -> Result<(), String> {
        let mut slot = self.store.borrow_mut();
        let Some(store) = slot.as_mut() else {
            return Ok(());
        };
        store.drain()
    }
}

/// The overlap table a reopen needs, rebuilt from the persisted journal: the
/// core folds a committed system operation exactly when the commit frontier
/// covers it (§8.7.1), so replaying every system entry at or below the
/// persisted committed frontier, in slot order, reproduces the table, the
/// construction Node::reopen's own documentation prescribes ("the host
/// reconstructs it from the journal it also persists"). A fold refusal is
/// persisted history the core would refuse: the reopen refusal path, named.
fn fold_table(
    entries: &[LogEntry],
    committed: Slot,
) -> Result<crate::configuration::OverlapTable, String> {
    let mut table = crate::configuration::OverlapTable::genesis();
    for entry in entries {
        if entry.slot > committed {
            break;
        }
        if let crate::journal::Payload::System(operation) = &entry.payload {
            table = table.extend(operation, entry.slot).map_err(|reason| {
                format!(
                    "the persisted history does not fold at slot {}: {reason:?}",
                    entry.slot.0
                )
            })?;
        }
    }
    Ok(table)
}

/// `c7` -> 7. Maelstrom client node IDs are `c` followed by an integer.
fn client_number(src: &str) -> Option<u64> {
    src.strip_prefix('c')?.parse().ok()
}
