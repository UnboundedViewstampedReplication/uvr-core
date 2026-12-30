//! This demonstrates the UVR replication core under Maelstrom's simulated
//! network partitions, process kills and pauses, checked for
//! linearizability with the `lin-kv` workload.
//!
//! It uses the sans-I/O replica core ([`crate::replica::Replica`],
//! [`crate::lifecycle`], [`crate::configuration`], [`crate::ids`]) through
//! the planner/publish seam ([`crate::replica::Replica::plan`],
//! [`crate::replica::Replica::publish`], [`crate::replica::TimedInput`]),
//! the wire codec (`crate::wire`), and the Maelstrom harness in `maelstrom/`.
//!
//! See `paper/paper.tex` for the protocol and `paper/paper_results.tex` for
//! the Maelstrom results; `docs/uvr-io-obligations.md` (the boot-gate
//! chapter and the termination chapter) states the host I/O obligations.
//!
//! # The trace switch
//!
//! The node's process log is one line per event, the node's name leading
//! every line (`src/maelstrom-host/logging.rs`). This application's two
//! channels are spoken for — stdout is the Maelstrom wire, stderr is the
//! node log the harness captures, where crashes, refusals and violations
//! must appear clearly and never drown in volume — so the per-message
//! trace band (every peer message the node receives, every effect it
//! routes, the retransmission summary) never writes to either: the
//! channels belong to the application's protocol, not to logging, so the
//! band is bound to a file by nature, not by preference. Set
//! `MAELSTROM_UVR_TRACE` to a file path and the band appends to that
//! file in the same grammar. The band is voluminous — a busy node writes
//! megabytes over a Maelstrom run — and the disk available where the
//! node runs cannot be assumed, cloud or otherwise, so the trace cannot
//! be on by default: a little unfortunate, but simply a consequence of
//! this application's special nature. A path the trace file cannot be
//! opened at refuses the start. Turning it on is the first thing to try
//! when a Maelstrom run fails — run the node locally with the switch on
//! and read the trace before theorising. The core's own trace is a
//! separate, compile-time developer option (the `trace` feature,
//! `src/lib.rs`); the runtime switch cannot reach it without a rebuild.
//!
//! # Two entry points, one host
//!
//! The host runs as a Rust binary (`src/bin/maelstrom-lin-kv/main.rs`). The
//! same host also drives the core through the C ABI seam
//! (`src/c-abi-seam.rs`, `include/uvr.h`), so the seam is exercised under
//! Maelstrom as the native core is; the ABI is plain C, so a host in any
//! language can embed the same node (`docs/uvr-durability-model.md` §12).

#[macro_use]
mod logging;

mod address_book;
mod kv;
mod overlap;
mod proto;
mod store;

use std::collections::{BTreeSet, HashMap, VecDeque};
use std::io::{BufRead, Write};
use std::sync::{Arc, mpsc};
use std::time::Duration;

use crate::configuration::Member;
use crate::configuration::{SystemOperation, VOID_SLOT};
use crate::effects::{Effect, Stability};
use crate::ids::HostId;
use crate::ids::{Era, NodeId, Operation, OperationId, Slot, Tick, View};
use crate::journal::{Journal, JournalView, LogEntry, Payload, SegmentedBlackboard};
use crate::lifecycle::{
    BootError, BootOutcome, Clean, CopyState, Crashed, LifecycleStore, Marker, Session,
    SuperblockCopies, boot,
};
use crate::message::{Body, Message};
use crate::progress::Status;
use crate::replica::{
    Input, PlanRefusal, PublishOutcome, Replica, TimedInput, ViewChangeKnobs, construct_pivot,
};
use crate::solve::{self, Intent};
use crate::wire::{Pack, Unpack};
use serde_json::Value;

use crate::wire::Tag;
use address_book::AddressBook;
use kv::Kv;
use overlap::{Boundary, Collector, Installed, Settle};
use proto::{Incoming, KvRequest, KvResponse, Outgoing, error, from_hex, to_hex};
use store::{NodeState, Store};

#[cfg(feature = "c-abi")]
use std::ffi::{CStr, c_char, c_int};

/// One Maelstrom clock tick is 100 ms; every timeout is counted in ticks
/// (`docs/architecture.md` S4, `docs/uvr-durability-model.md` §6.1).
const TICK: Duration = Duration::from_millis(100);
/// Heartbeats suppress replica timeouts: a backup suspects a silent primary
/// after this many ticks. The knob is host policy, uniform across the
/// cluster (`docs/architecture.md` W5, `docs/uvr-durability-model.md` §6.1).
const PRIMARY_TIMEOUT_TICKS: u64 = 25;

/// The replica this host runs: the default journal
/// (`docs/uvr-durability-model.md` §4 and §8.4).
type Node = Replica<SegmentedBlackboard>;

enum Event {
    Message(Incoming),
    Tick,
    Eof,
}

/// C ABI entry points a foreign-language caller uses to drive this host
/// line by line (`docs/uvr-durability-model.md` §12).
#[cfg(feature = "c-abi")]
mod launcher {
    use super::*;
    use std::sync::Mutex;

    static HOST: Mutex<Option<NodeRunner>> = Mutex::new(None);

    fn with_host(f: impl FnOnce(&mut NodeRunner)) {
        let mut host = HOST.lock().expect("host lock poisoned");
        f(host.get_or_insert_with(NodeRunner::default));
    }

    /// Feeds one JSON line from a foreign-language caller into the Maelstrom host.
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
                host_log!("wire", "undecodable Maelstrom line: {reason}");
                -1
            }
        }
    }

    /// Advances the host clock by one tick; the caller polls every 100 ms
    /// (`docs/architecture.md` S4).
    #[unsafe(no_mangle)]
    pub extern "C" fn uvr_host_tick() {
        with_host(NodeRunner::on_tick);
    }

    /// Handles stdin EOF: performs a clean stop when persistence is active,
    /// otherwise exits (`docs/uvr-io-obligations.md`, the boot-gate chapter
    /// §3).
    #[unsafe(no_mangle)]
    pub extern "C" fn uvr_host_eof() {
        with_host(NodeRunner::clean_shutdown);
    }
}

/// Runs the Maelstrom node over stdin/stdout.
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
                Err(error) => host_log!("wire", "undecodable Maelstrom line: {error}: {line}"),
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
            // A clean stop (`docs/uvr-io-obligations.md`, the boot-gate
            // chapter §3): markers walk Stopping -> drain -> Stopped so the
            // next init reopens under the same identity. A kill leaves them
            // unchanged and the next init resurrects. Volatile mode has
            // nothing to stop, so EOF is just exit.
            Event::Eof => {
                node.clean_shutdown();
                return;
            }
        }
    }
}

/// The replica under test: either the in-process Rust core or the C ABI
/// handle, driven through the seam (`docs/uvr-durability-model.md` §12).
enum Core {
    Rust(Box<Node>),
    #[cfg(feature = "c-abi")]
    C(*mut crate::c_abi::UvrReplica),
}

unsafe impl Send for Core {}

/// Converts a progress snapshot into the packed current ballot: era in the
/// high 32 bits and view in the low 32 (`docs/uvr-durability-model.md` §1.2;
/// `docs/architecture.md` W1).
fn current(snapshot: crate::progress::ProgressSnapshot) -> crate::ids::Ballot {
    crate::ids::Ballot::from_parts(Era::new(snapshot.era), crate::ids::View::new(snapshot.view))
}

/// Converts a progress snapshot into the host persistence record
/// (`docs/uvr-durability-model.md` §5 and §7).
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

/// Adapts host inputs and effects to the C ABI seam (`src/c-abi-seam.rs`).
/// Enabled by the `c-abi` feature (`docs/uvr-durability-model.md` §12).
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

    /// Provisions one C ABI replica over the host roster
    /// (`docs/uvr-durability-model.md` §12).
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

    /// Translates one host input into a `uvr_input` and steps the C ABI core
    /// (`docs/uvr-durability-model.md` §7 and §12, `docs/architecture.md`
    /// S2).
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
            Input::Reconfigure {
                op,
                pivot: _,
                nomination: _,
            } => {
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

    /// Drains the C ABI effect queue into host [`Effect`] values
    /// (`docs/uvr-durability-model.md` §12).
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

    /// Rebuilds the configuration overlap table from the C ABI JSON view
    /// (`docs/uvr-durability-model.md` §8.7.1, `docs/architecture.md` W3).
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

    /// Rebuilds the journal from the C ABI journal buffer
    /// (`docs/uvr-durability-model.md` §4 and §7).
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
    fn from_rust(core: Box<Node>) -> Self {
        Self::Rust(core)
    }

    /// Returns the core's progress snapshot from either the in-process core
    /// or the C ABI seam (`docs/uvr-durability-model.md` §5).
    fn progress(&self) -> crate::progress::ProgressSnapshot {
        match self {
            Core::Rust(core) => core.progress().to_snapshot(),
            #[cfg(feature = "c-abi")]
            Core::C(core) => unsafe { crate::c_abi::uvr_replica_progress(*core) },
        }
    }

    /// Returns this replica's core identity, as used for roster attribution
    /// and primary checks (`docs/uvr-durability-model.md` §1.2;
    /// `docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    fn own(&self) -> NodeId {
        match self {
            Core::Rust(core) => core.own(),
            #[cfg(feature = "c-abi")]
            Core::C(core) => NodeId(u128::from_be_bytes(
                unsafe { crate::c_abi::uvr_replica_own(*core) }.0,
            )),
        }
    }

    /// Returns the current configuration overlap table used for primary and
    /// membership lookups (`docs/uvr-durability-model.md` §8.7.1).
    fn config(&self) -> Arc<crate::configuration::OverlapTable> {
        match self {
            Core::Rust(core) => Arc::clone(core.progress().config()),
            #[cfg(feature = "c-abi")]
            Core::C(core) => core_abi::config(*core),
        }
    }

    /// Returns a copy of the current journal, rebuilt from a view or a C ABI
    /// buffer (`docs/uvr-durability-model.md` §4).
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

    /// Steps the core with one input and returns its released effects; the C
    /// ABI variant drains its effect queue into host effects
    /// (`docs/uvr-durability-model.md` §7 and §12, `docs/architecture.md`
    /// S2).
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
                // The §12 parked interval releases exactly one effect, the
                // stability intent (`Effect::Persist`), and parks the rest
                // until the host's confirmation. The wrapper persists first
                // and routes second, and `route` confirms the intent's
                // revision and releases the transition's own effects (S2, S3).
                match core.publish(planned) {
                    Ok(PublishOutcome::Published { effects, .. }) => Ok(effects),
                    Ok(PublishOutcome::Parked {
                        effects: parked, ..
                    }) => Ok(parked),
                    other => {
                        host_log!("core", "publish outcome {other:?}");
                        Ok(Vec::new())
                    }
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

/// Maps core identities to Maelstrom node names and system identifiers.
/// Core identities are 128 opaque bits; the Maelstrom node name stays fixed
/// across reincarnations while the core identity changes
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5;
/// `docs/architecture.md` G2).
#[derive(Default)]
pub struct Identity {
    /// Sorted genesis roster; a host identifier is its position
    /// (`docs/uvr-durability-model.md` §8.7.2).
    pub roster: Vec<String>,
    /// Current core identity attributed to each Maelstrom node name
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    pub current: HashMap<String, NodeId>,
    /// System identifier for each Maelstrom node name
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    pub systems: HashMap<String, HostId>,
    /// Every identity observed for each system, including evicted lives
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    pub known: HashMap<NodeId, HostId>,
}

impl Identity {
    /// Returns the system identifier for roster position `index`
    /// (`docs/uvr-durability-model.md` §8.7.2).
    pub fn system(index: usize) -> HostId {
        HostId::new(u128::try_from(index).expect("a roster position names a system") + 1)
            .expect("a host identifier is non-zero")
    }

    /// Returns the deterministic genesis identity shared by every process in
    /// a Maelstrom run. This is a test fixture, not the fresh identity a
    /// dirty-boot reopen mints (`docs/uvr-io-obligations.md`, the boot-gate
    /// chapter §5; `docs/architecture.md` G2).
    pub fn genesis(roster: &[String], index: usize) -> NodeId {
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

    /// Builds the genesis member for roster position `index`
    /// (`docs/uvr-durability-model.md` §8.7.2).
    fn member(roster: &[String], index: usize) -> Member {
        Member {
            system: Self::system(index),
            node: Self::genesis(roster, index),
            weight: crate::configuration::Weight(1),
        }
    }

    /// Checks that `id` is lawful and belongs to `system`
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    fn of(&self, id: NodeId, system: HostId) -> Option<NodeId> {
        (id.is_lawful() && self.system_of(id) == Some(system)).then_some(id)
    }

    /// Resolves a core identity to its Maelstrom node name. Returns `None`
    /// for an identity outside the roster's reach; the transport drops it
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5). Every life a
    /// roster seat has held resolves to that seat's one name, superseded
    /// lives included: the name is fixed across reincarnations while the
    /// core identity changes, so an effect addressed to a superseded life
    /// reaches the same process and the core judges it.
    pub fn string_of(&self, id: NodeId) -> Option<&str> {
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
        let system = self.known.get(&id)?;
        self.roster
            .iter()
            .find(|member| self.systems.get(member.as_str()).copied() == Some(*system))
            .map(String::as_str)
    }

    /// Returns the system associated with an identity
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    fn system_of(&self, id: NodeId) -> Option<HostId> {
        self.known.get(&id).copied().or_else(|| {
            self.current.iter().find_map(|(name, current)| {
                (*current == id)
                    .then(|| self.systems.get(name).copied())
                    .flatten()
            })
        })
    }

    /// Attributes an incoming peer message to the sender's core identity
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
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

    /// Applies the `Reincarnation(old, new)` transport remap and refuses an
    /// announcement whose `old` is not the sender's own transport id
    /// (`docs/uvr-protocols.md`, the reincarnation chapter §6).
    pub fn remap(&mut self, src: &str, system: HostId, new: NodeId) -> bool {
        let index = self.roster.iter().position(|member| member == src);
        if index.is_none_or(|index| Self::system(index) != system) {
            return false;
        }
        self.current.insert(src.to_owned(), new);
        true
    }
}

/// Where the answer to an in-flight operation goes.
#[derive(Debug, Clone)]
enum Waiter {
    /// The client asked this node directly.
    Client { node: String, msg_id: u64 },
    /// A peer forwarded the op here because this node is the primary
    /// (`docs/uvr-durability-model.md` §1.2). The reply goes back the way it
    /// came, so every Maelstrom request is answered by the node the client
    /// addressed.
    Forwarded {
        via: String,
        client: String,
        client_msg_id: u64,
    },
}

/// A membership verb accepted by the primary and waiting for its era to
/// fold (`docs/uvr-durability-model.md` §8.7.1).
struct PendingMembership {
    /// Era the plan's last establishing operation creates when it commits
    /// (`docs/uvr-durability-model.md` §8.7.1).
    watch_era: Era,
    /// Slot the proposal accepted (`docs/uvr-durability-model.md` §1.3);
    /// the target membership governs the answer for a multi-operation plan.
    slot: Slot,
    /// Where the answer goes.
    waiter: Waiter,
    /// Reply type, for example `promote_ok`.
    reply_kind: String,
    /// The membership the plan reaches: the answer releases when the
    /// committed configuration's era and shape both match.
    target: Vec<(NodeId, u32)>,
}

/// A proposal the primary has released and not yet seen acknowledged: the
/// datagram as the core released it, and the identities that have
/// acknowledged it. The host re-sends it on its tick to the address book
/// through the same effect path the first send took; the core judges every
/// copy (`docs/uvr-host-notes.md`, the retransmission note).
#[derive(Debug, Clone)]
struct Unacknowledged {
    /// The era authorising this copy of the message (`Effect::Send`).
    era: Era,
    /// The proposal datagram, a [`Tag::Prepare`] or a [`Tag::Fuse`].
    message: Message,
    /// Identities whose acknowledgement covers the proposal's slot.
    acknowledged: BTreeSet<NodeId>,
}

/// Per-node Maelstrom host state and message handlers.
#[derive(Default)]
struct NodeRunner {
    id: String,
    identity: Identity,
    replica: Option<Core>,
    kv: Kv,
    next_msg_id: u64,
    /// Host clock (`docs/architecture.md` S4), bumped once per driven input.
    tick: u64,
    /// `(client_id, request_num)` of an in-flight operation -> waiter. The
    /// core returns the same pair on `Effect::Apply`
    /// (`docs/uvr-durability-model.md` §11.1, `docs/architecture.md` B2).
    waiting: HashMap<(u64, u64), Waiter>,
    /// Membership verbs accepted but not yet answered
    /// (`docs/uvr-durability-model.md` §8.7.1).
    pending: Vec<PendingMembership>,
    /// Persistence home when `MAELSTROM_UVR_STATE_DIR` is set; `None` is the
    /// volatile default with no file I/O (`docs/uvr-io-obligations.md`, the
    /// boot-gate chapter §2 and §3; `docs/uvr-durability-model.md` §7).
    store: Option<Store>,
    /// Running marker session used by the clean stop
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    session: Option<Session<Gate>>,
    /// Four superblock marker copies written on every persist
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2).
    copies: Option<SuperblockCopies>,
    /// Old identity of a dirty restart, announced and re-announced on
    /// every tick until the node is a voting member again
    /// (`docs/uvr-protocols.md`, the reincarnation chapter §4 and §8).
    announce: Option<(HostId, Option<NodeId>)>,
    /// The era boundary's collector: the runtime-overlap kernel driven
    /// through its specified C API (`docs/runtime-overlap-c-abi.md`).
    overlap: Collector,
    /// The Planner's plan in flight (`docs/planner-protocol.md`): the
    /// operations still to propose, each with the nomination that rides it.
    /// The host names no view; the core reads the plan's nomination and
    /// commits what the plan carries (`docs/architecture.md` Q3).
    plan_queue: VecDeque<(SystemOperation, Option<(View, u32)>)>,
    /// How this host finds the cluster (`src/maelstrom-host/address_book.rs`):
    /// transport, never membership.
    address_book: AddressBook,
    /// Proposals released while leading and not yet committed.
    unacknowledged: Vec<Unacknowledged>,
}

// The C ABI replica is single-threaded and only used under the host lock.
#[cfg(feature = "c-abi")]
unsafe impl Send for NodeRunner {}

impl NodeRunner {
    /// Dispatches one decoded Maelstrom message and flushes membership replies
    /// (`docs/uvr-durability-model.md` §8.7.1).
    fn on_message(&mut self, message: Incoming) {
        match message.kind() {
            "init" => self.on_init(&message),
            "vrr" => self.on_peer(&message),
            "proxy" => self.on_proxy(&message),
            "proxy_reply" => self.on_proxy_reply(&message),
            "read" | "write" | "cas" => self.on_client(&message),
            "join" | "add" | "promote" | "demote" | "remove" | "leave" | "move" => {
                self.on_membership(&message)
            }
            other => host_log!("wire", "ignoring unsupported message type {other}"),
        }
        self.flush_membership();
    }

    /// Handles `init`: parses the roster, chooses volatile or persisted mode
    /// from `MAELSTROM_UVR_STATE_DIR`, and builds the replica. In persisted
    /// mode the boot gate classifies the marker copies as first life, clean
    /// reopen or crashed reopen (`docs/uvr-io-obligations.md`, the boot-gate
    /// chapter §2 and §3); a crashed reopen announces its new identity
    /// (`docs/uvr-protocols.md`, the reincarnation chapter §4).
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
        // Genesis order is the sorted roster; the node's own identity comes
        // from its position in that array (`docs/uvr-durability-model.md`
        // §8.7.2; `docs/uvr-io-obligations.md`, the boot-gate chapter §5).
        members.sort();
        self.id = node_id.clone();
        // The process's logging starts here: every line carries this name,
        // and the trace switch (`MAELSTROM_UVR_TRACE`, a trace file path)
        // is read once (`src/maelstrom-host/logging.rs`). A path the
        // trace file cannot be opened at refuses the start.
        if let Err(reason) = logging::start(&node_id) {
            self.refuse_node(message, reason);
        }
        self.address_book = AddressBook::new(members.iter().cloned());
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
            host_log!("uvr-init", "cannot provision a replica for {node_id}");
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
        // A non-empty MAELSTROM_UVR_STATE_DIR selects persisted mode; unset or
        // empty selects the volatile default with no file I/O
        // (`docs/uvr-io-obligations.md`, the boot-gate chapter §2;
        // `docs/uvr-durability-model.md` §7).
        self.store = match std::env::var("MAELSTROM_UVR_STATE_DIR") {
            Ok(dir) if !dir.is_empty() => match Store::open(std::path::Path::new(&dir), &node_id) {
                Ok(store) => Some(store),
                Err(reason) => self.refuse_node(
                    message,
                    format!("the state dir {dir} is unusable: {reason}"),
                ),
            },
            // Volatile default: no store is opened and no file is touched
            // (`docs/uvr-io-obligations.md`, the boot-gate chapter §2;
            // `docs/uvr-durability-model.md` §7).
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
            // Unbounded suffix budget: these histories are small and the
            // budget is host policy (docs/uvr-durability-model.md §13.1,
            // docs/architecture.md W5), never a correctness input.
            view_change_budget: usize::MAX,
        };

        // Volatile mode has no gate; persisted mode classifies the marker
        // copies in the boot gate (docs/uvr-io-obligations.md, the boot-gate
        // chapter §2).
        let gate = self.store.take().map(Gate::new);
        match gate {
            None => {
                // Volatile mode recycles the deterministic genesis identity
                // across boots within a run. The Joining fence discharges the
                // amnesiac-voter risk (docs/uvr-io-obligations.md, the
                // boot-gate chapter §5).
                let own = genesis_order[index].node;
                // UVR_C_ABI selects the C ABI seam as the core under
                // test (`docs/uvr-durability-model.md` §12).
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
                    SegmentedBlackboard::new(),
                    Stability::Volatile,
                    knobs,
                ) {
                    Ok(replica) => {
                        host_log!(
                            "uvr-init",
                            "provisions the deterministic genesis identity (volatile mode; recycled across boots within a run)"
                        );
                        self.identity.known.insert(own, Identity::system(index));
                        self.identity.current.insert(node_id.clone(), own);
                        self.replica = Some(Core::from_rust(Box::new(replica)));
                    }
                    Err(reason) => {
                        self.refuse_node(message, format!("provision refused: {reason:?}"))
                    }
                }
            }
            Some(gate) => match boot(gate) {
                Ok(BootOutcome::First(first)) => {
                    // First life starts under a host-drawn identity
                    // (`docs/uvr-io-obligations.md`, the boot-gate chapter
                    // §5).
                    let own = genesis_order[index].node;
                    match Node::provision(
                        own,
                        Identity::system(index),
                        genesis_order,
                        SegmentedBlackboard::new(),
                        Stability::Volatile,
                        knobs,
                    ) {
                        Ok(replica) => {
                            host_log!("uvr-init", "provisions a fresh identity (first life)");
                            let session = first.start(own);
                            self.identity.known.insert(own, Identity::system(index));
                            self.identity.current.insert(node_id.clone(), own);
                            self.replica = Some(Core::from_rust(Box::new(replica)));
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
                    // A torn or corrupt file is a crash artifact: answer the
                    // init request with `error` and exit nonzero so Jepsen
                    // restarts the node (`docs/uvr-io-obligations.md`, the
                    // boot-gate chapter §2 and §3).
                    self.refuse_node(
                        message,
                        format!("the persisted state is unreadable: {reason}"),
                    );
                }
            },
        }

        // Create the state file on first life; volatile mode writes nothing
        // (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3;
        // `docs/uvr-durability-model.md` §7).
        if let Err(reason) = self.write_state() {
            self.refuse_node(message, format!("the state file is unwritable: {reason}"));
        }
        if let Some(msg_id) = message.msg_id() {
            self.reply(&message.src, msg_id, serde_json::json!({"type": "init_ok"}));
        }
        // Answer init before the first protocol emission
        // (`docs/uvr-durability-model.md` §7).
        if let Some((system, old)) = self.announce {
            self.drive(Input::Reincarnate { system, old });
        }
    }

    /// Reopens under the saved identity after a clean stop; the
    /// [`crate::lifecycle::Vouched`] token proves the drain completed
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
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
            journal,
            state.progress,
            table,
            Stability::Volatile,
            knobs,
        ) {
            Ok(replica) => {
                host_log!(
                    "uvr-init",
                    "reopens cleanly (the stopped quorum proved the drain; identity {own})"
                );
                self.replica = Some(Core::from_rust(Box::new(replica)));
                self.session = Some(session);
                self.copies = Some(state.copies);
            }
            Err(reason) => self.refuse_node(message, format!("resume refused: {reason:?}")),
        }
    }

    /// Reopens after a crash under a fresh identity and announces the swap
    /// (`docs/uvr-protocols.md`, the reincarnation chapter §4).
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
            journal,
            state.progress,
            table,
            Stability::Volatile,
            knobs,
        ) {
            Ok(replica) => {
                host_log!(
                    "uvr-init",
                    "reopens dirty under a fresh identity: {crashed_identity} -> {own}"
                );
                self.replica = Some(Core::from_rust(Box::new(replica)));
                self.identity
                    .known
                    .insert(crashed_identity, Identity::system(index));
                self.identity.known.insert(own, Identity::system(index));
                self.announce = Some((Identity::system(index), Some(crashed_identity)));
                self.session = Some(session);
                // Markers stay as read; runtime persistence writes the running
                // state beneath them (`docs/uvr-io-obligations.md`, the
                // boot-gate chapter §3).
                self.copies = Some(state.copies);
            }
            Err(reason) => self.refuse_node(message, format!("reincarnate refused: {reason:?}")),
        }
    }

    /// Rebuilds the journal, overlap table and application state for a reopen
    /// (`docs/uvr-durability-model.md` §4, §8.7.1 and §11.1). Returns `None`
    /// after refusing an unreadable history.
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
        // Replay the persisted history up to the applied frontier
        // (`docs/uvr-durability-model.md` §4 and §11.1); this KV service is
        // replay-safe (src/maelstrom-host/kv.rs) and the core re-emits
        // committed-but-unapplied upcalls itself.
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

    /// Refuses to start: logs the reason, answers the init request with
    /// `error` and exits nonzero so Jepsen restarts the node
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3).
    /// Never panics.
    fn refuse_node(&mut self, message: &Incoming, why: String) -> ! {
        host_log!("uvr-init", "refuses to start: {why}");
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

    /// Write-through barrier: persist published state before routing effects
    /// (`docs/uvr-durability-model.md` §7). A failure stops the node so the
    /// harness restarts it from the last good file.
    fn persist(&mut self) {
        if self.replica.is_none() {
            return;
        }
        if let Err(reason) = self.write_state() {
            host_log!("uvr-init", "the state file failed write-through: {reason}");
            std::process::exit(1);
        }
    }

    /// Snapshots the running state and writes it through the active store:
    /// the first life creates the file, otherwise the store commits the delta
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3;
    /// `docs/uvr-durability-model.md` §7).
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

    /// Marks a clean stop at the boot fence: stages the running state, writes
    /// the stopping marker, drains, then writes the stopped marker
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3). Volatile
    /// mode has no markers, so EOF is just exit.
    fn clean_shutdown(&mut self) {
        if self.replica.is_none() {
            return;
        }
        let Some(mut session) = self.session.take() else {
            // No marker session: volatile mode, so EOF is just exit
            // (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
            return;
        };
        // Stage the running state beneath both marker rounds
        // (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
        let Some(replica) = self.replica.as_ref() else {
            self.session = Some(session);
            return;
        };
        let progress = progress_for_host(replica.progress());
        let journal = replica.journal();
        let view = journal.view();
        session.store_mut().stage_state(progress, view);
        // Two marker rounds. A failed round leaves the earlier markers in
        // place, so the next init resurrects rather than claiming a stopped
        // marker the drain did not earn
        // (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
        match session.begin_stop() {
            Ok(halting) => match halting.drain() {
                Ok(draining) => {
                    if let Err((_, reason)) = draining.finish_stop() {
                        host_log!(
                            "uvr-init",
                            "the clean stop did not write the stopped marker: {reason}"
                        );
                    }
                }
                Err((_, reason)) => {
                    host_log!("uvr-init", "the clean stop did not drain: {reason}");
                }
            },
            Err((session, reason)) => {
                host_log!(
                    "uvr-init",
                    "the clean stop did not write the stopping marker: {reason}"
                );
                self.session = Some(session);
            }
        }
    }

    /// Handles a decoded VRR peer message and drives it into the replica
    /// (`docs/uvr-durability-model.md` §6; `paper/paper.tex`).
    fn on_peer(&mut self, message: &Incoming) {
        let Some(wire) = message
            .field("wire")
            .and_then(Value::as_str)
            .and_then(from_hex)
        else {
            host_log!("wire", "peer message without a decodable wire field");
            return;
        };
        let decoded = match Message::unpack_from(&wire) {
            Ok(decoded) => decoded,
            Err(reason) => {
                host_log!("wire", "peer message failed the VRR codec: {reason:?}");
                return;
            }
        };
        // Reincarnation announcements remap the sender's transport id to
        // the announced identity (`docs/uvr-protocols.md`, the reincarnation
        // chapter §4 and §6); other peers are attributed from the
        // configuration.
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
                    host_log!("wire", "peer message from unknown node {}", message.src);
                    return;
                };
                from
            }
        };
        self.address_book.learn(message.src.clone());
        self.record_acknowledgement(from, &decoded);
        host_trace!(
            "recv {:?} view {}:{} slot {} from {}",
            decoded.header.tag,
            decoded.header.view.era().get(),
            decoded.header.view.view().get(),
            decoded.header.slot.0,
            self.identity.string_of(from).unwrap_or("?")
        );
        self.overlap_observe_peer(from, &decoded);
        self.drive(Input::Peer {
            from,
            message: decoded,
        });
    }

    /// The kernel's host at the era boundary
    /// (`docs/runtime-overlap-c-abi.md`): every planned answer and
    /// phase-two acceptance is offered to the kernel's admissions, and any
    /// superseding fence abandons the attempt. The replica's protocol path
    /// runs unchanged beside it: this observes and certifies, and decides
    /// nothing the kernel decides.
    fn overlap_observe_peer(&mut self, from: NodeId, message: &Message) {
        let name = self.identity.string_of(from).unwrap_or("?").to_string();
        match &message.body {
            Body::DoViewChange {
                retained,
                accepted,
                committed,
                suffix,
                evidence: crate::message::EvidenceKind::Planned,
                ..
            } => {
                let mut rows = Vec::new();
                for entry in suffix.iter() {
                    let value = self.overlap.value_of(&entry.payload);
                    rows.push((entry.slot, value));
                }
                let report_ok = message.header.slot == *accepted && *committed <= *accepted;
                let status = self.overlap.offer_promise(
                    from,
                    u64::from(message.header.view.era().get()),
                    u64::from(message.header.view.view().get()),
                    *retained,
                    report_ok,
                    &rows,
                );
                if status == overlap::OK {
                    host_log!("overlap", "promise admitted {name}");
                } else {
                    host_log!(
                        "overlap",
                        "promise refused {name}: {}",
                        overlap::status_name(status)
                    );
                }
            }
            Body::PrepareOk {} => {
                // The acceptance set extends only while the attempt is
                // collecting: a closed attempt's set is the kernel's, and
                // offering into it names no verdict at all.
                if self.overlap.is_collecting() {
                    let status = self.overlap.offer_acceptance(
                        from,
                        message.header.slot.0,
                        u64::from(message.header.view.era().get()),
                        u64::from(message.header.view.view().get()),
                    );
                    if status == overlap::OK {
                        host_log!("overlap", "acceptance admitted {name}");
                    } else {
                        host_log!(
                            "overlap",
                            "acceptance refused {name}: {}",
                            overlap::status_name(status)
                        );
                    }
                }
            }
            Body::StartViewChange { .. } | Body::DoViewChange { .. } | Body::StartView { .. } => {
                self.overlap.abandon("superseded by an ordinary attempt");
            }
            _ => {}
        }
    }

    /// The kernel's gate on the outgoing transition messages: the
    /// solicitation opens the collection at the boundary derived from the
    /// committed configuration, and the announcement settles it — readiness
    /// over the live guards, the one atomic casting vote and self-promise,
    /// then the proved selection certificate on every announced value. An
    /// uncertified announcement is withheld and never installed anywhere.
    fn overlap_gate(&mut self, message: &Message) -> bool {
        match message.header.tag {
            crate::wire::Tag::PlannedViewChange => {
                self.overlap_open(message);
                true
            }
            crate::wire::Tag::StartView
                if self.overlap.is_collecting()
                    && self.overlap.target() == Some(message.header.view) =>
            {
                let mut announced = Vec::new();
                if let Body::StartView { suffix, .. } = &message.body {
                    // The boundary's retained suffix begins at its chosen
                    // `k`, exactly as the promise admission carried; the
                    // entries below it are history no report covers, and
                    // the certificate rightly refuses a value whose slot
                    // era it cannot authorise.
                    let boundary = self.overlap.suffix_boundary();
                    // The era the certificate asks about is the fold's own
                    // answer (§8.7.1): the era whose record establishes
                    // this slot, not the journal stamp the proposal took at
                    // a view that had not yet folded it.
                    let covering = |slot: Slot| -> u64 {
                        let Some(replica) = self.replica.as_ref() else {
                            return slot.0;
                        };
                        let table = replica.config();
                        let mut era = table.current().era;
                        while let Some(record) = table.record(era) {
                            if record.established_by <= slot {
                                return u64::from(era.get());
                            }
                            let Some(earlier) = era.get().checked_sub(1) else {
                                break;
                            };
                            era = Era::new(earlier);
                        }
                        u64::from(era.get())
                    };
                    for entry in suffix.iter().filter(|entry| Some(entry.slot.0) >= boundary) {
                        let value = self.overlap.value_of(&entry.payload);
                        announced.push(Installed {
                            slot: entry.slot,
                            era: covering(entry.slot),
                            value,
                        });
                    }
                }
                let frontier = self
                    .replica
                    .as_ref()
                    .map(|replica| Slot(replica.progress().accepted))
                    .unwrap_or(Slot::NONE);
                match self.overlap.settle(frontier, false, &announced) {
                    Settle::Certified => true,
                    Settle::Withheld | Settle::Refused => false,
                }
            }
            _ => true,
        }
    }

    /// Derives the boundary from the committed configuration at the
    /// solicitation — the two resident eras' memberships, the recorded
    /// pivot witness, the target the solicitation names and the pipeline
    /// frontier — and opens the kernel's collection over it.
    fn overlap_open(&mut self, message: &Message) {
        let Some(replica) = self.replica.as_ref() else {
            return;
        };
        let table = replica.config();
        let Some(pivot) = table.current().pivot.clone() else {
            host_log!("overlap", "no recorded pivot at the solicitation");
            return;
        };
        let successor = table.current().era;
        let Some(predecessor) = successor.get().checked_sub(1) else {
            return;
        };
        let Some(old) = table.record(Era::new(predecessor)) else {
            host_log!("overlap", "the predecessor era is not resident");
            return;
        };
        let snapshot = replica.progress();
        let boundary = Boundary::derive(
            old.config.order(),
            table.current().config.order(),
            &pivot.q_ii,
            &pivot.q_i,
            replica.own(),
            current(snapshot),
            message.header.view,
            Slot(snapshot.accepted),
        );
        let Some(boundary) = boundary else {
            host_log!("overlap", "the boundary does not derive");
            return;
        };
        if self.overlap.open(boundary) {
            host_log!(
                "overlap",
                "boundary admitted at era {} view {}",
                message.header.view.era().get(),
                message.header.view.view().get()
            );
        }
    }

    /// Handles a client KV request (`docs/uvr-durability-model.md` §11.1).
    fn on_client(&mut self, message: &Incoming) {
        let Some(msg_id) = message.msg_id() else {
            host_log!("wire", "client op without msg_id");
            return;
        };
        let Some(client_id) = client_number(&message.src) else {
            host_log!("wire", "unparseable client id {}", message.src);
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

    /// Handles a client operation forwarded by a peer that believes this node
    /// leads (`docs/uvr-durability-model.md` §1.2).
    fn on_proxy(&mut self, message: &Incoming) {
        let Some(client) = message.field("client").and_then(Value::as_str) else {
            host_log!("wire", "proxy without a client");
            return;
        };
        let Some(client_msg_id) = message.field("client_msg_id").and_then(Value::as_u64) else {
            host_log!("wire", "proxy without a client_msg_id");
            return;
        };
        let Some(op) = message.field("op").cloned() else {
            host_log!("wire", "proxy without an op");
            return;
        };
        let Some(client_id) = client_number(client) else {
            host_log!("wire", "proxy for unparseable client {client}");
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
        if matches!(
            kind,
            "join" | "add" | "promote" | "demote" | "remove" | "leave" | "move"
        ) {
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
                host_log!("wire", "unsupported client op {other}");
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
                    // Deliberately no reply here: if the primary never answers
                    // the operation is genuinely indeterminate, and claiming
                    // a definite failure would lie to the checker.
                    self.send(&primary, body);
                }
                _ => {
                    host_log!("wire", "refused: not the primary");
                    self.refuse(&waiter, "not the primary");
                }
            }
            return;
        }

        let payload = match serde_json::to_vec(&request) {
            Ok(payload) => payload,
            Err(reason) => {
                host_log!("wire", "cannot encode kv request: {reason}");
                return;
            }
        };
        self.waiting
            .insert((client_id, request_num), waiter.clone());
        // The operation identity is the `(client, request)` pair itself:
        // assigned by the host, carried opaque by the core
        // (`docs/uvr-durability-model.md` §11.1, `docs/architecture.md` B2),
        // and returned at `Effect::Apply` where it finds the waiter.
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
                // never entered the log, so a definite failure is the honest
                // answer (`docs/uvr-durability-model.md` §4 and §7).
                self.waiting.remove(&(client_id, request_num));
                host_log!("core", "proposal refused: {rejection:?}");
                self.refuse(&waiter, "request refused by primary");
            }
        }
    }

    /// Handles a membership verb addressed by a client. The verb names its
    /// target by `node_id`; a backup forwards once to the primary, like the KV
    /// path (`docs/uvr-durability-model.md` §8.7.1 and §8.7.2).
    fn on_membership(&mut self, message: &Incoming) {
        let Some(msg_id) = message.msg_id() else {
            host_log!("membership", "verb without msg_id");
            return;
        };
        let waiter = Waiter::Client {
            node: message.src.clone(),
            msg_id,
        };
        self.submit_membership(message.kind(), &message.body, waiter);
    }

    /// Submits one membership verb after host pre-gates and, at the primary,
    /// turns it into `Input::Reconfigure`. The reply leaves at the era fold
    /// (`docs/uvr-durability-model.md` §8.7.1 and §8.7.2), not at proposal
    /// time; an uncommitted establishing operation leaves it unanswered.
    fn submit_membership(&mut self, kind: &str, request: &Value, waiter: Waiter) {
        let Some(target) = request.get("node_id").and_then(Value::as_str) else {
            self.membership_error(
                &waiter,
                error::MALFORMED_REQUEST,
                "membership verb without a node_id".to_string(),
            );
            return;
        };
        // Seed the identity association from the configuration: persisted
        // peers have no transport map until their process reports in
        // (`docs/uvr-protocols.md`, the reincarnation chapter §6).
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
                _ => {
                    host_log!("wire", "refused: not the primary");
                    self.refuse(&waiter, "not the primary");
                }
            }
            return;
        }
        // Who does what (`docs/planner-protocol.md`; `docs/architecture.md`
        // Q3, Q4): the host states ONE intent per verb; the Planner computes
        // the plan, its nominations included; the host submits the plan's
        // operations one at a time, each carrying the nomination that rides
        // it, and names no view, a ballot or a nomination of its own. The
        // replica core reads the plan's nomination and commits what the
        // plan carries.
        let replica = self.replica.as_ref().expect("leads() held a live replica");
        let serving = current(replica.progress()).view();
        let current = (*replica.config().current().config).clone();
        let system = self.identity.system_of(node).unwrap_or_else(|| {
            Identity::system(
                self.identity
                    .roster
                    .iter()
                    .position(|name| name == target)
                    .expect("target is in roster"),
            )
        });
        let seated = |node: &NodeId| {
            current
                .order()
                .iter()
                .find(|member| member.node == *node)
                .map(|member| member.weight.0)
        };
        let intent = match kind {
            "join" | "add" | "demote" => {
                // The identity-table lookup decides add or replace
                // (`docs/planner-protocol.md`): a joining identity whose
                // host identifier the configuration holds under another
                // identity is that identity's replacement. A fresh
                // identity replaces nobody and joins at weight zero.
                match current
                    .order()
                    .iter()
                    .find(|member| member.system == system && member.node != node)
                {
                    Some(held) => Intent::Replace {
                        system,
                        node,
                        replaced: held.node,
                    },
                    _ => Intent::Add {
                        system,
                        node,
                        weight: 0,
                    },
                }
            }
            "promote" => {
                // The add intent's second face: the member's vote, one
                // unit at a time (the domain is {0, 1, 2}).
                let have =
                    seated(&node).expect("the verb's member is seated, the add intent placed it");
                Intent::Add {
                    system,
                    node,
                    weight: have + 1,
                }
            }
            "remove" | "leave" => Intent::Remove(node),
            "move" => Intent::MoveLeadership {
                from: replica.own(),
                to: node,
            },
            _ => unreachable!("the dispatch match admits the Planner's intents"),
        };
        let plan = match solve::plan(&current, serving, &intent) {
            Some(plan) => plan,
            None => {
                self.membership_error(
                    &waiter,
                    error::TEMPORARILY_UNAVAILABLE,
                    "no plan for the intent: UVR_SOLVE_NO_PLAN".to_string(),
                );
                return;
            }
        };
        // The plan's establishing operations, each with the nomination that
        // rides its commit. A pivot the pivot condition admits arms the
        // kernel's planned transition, whose announcement carries the
        // nomination's view; without one the nomination is proposed at its
        // own slot and its bump lands at that commit.
        let mut operations: VecDeque<(SystemOperation, Option<(View, u32)>)> = VecDeque::new();
        let mut establishing = 0usize;
        let mut index = 0usize;
        while index < plan.len() {
            let op = &plan[index];
            let rider = plan.get(index + 1).and_then(|rider| match rider {
                SystemOperation::Nominate { from, offset } => Some((*from, *offset)),
                _ => None,
            });
            if rider.is_some() {
                index += 2;
            } else {
                index += 1;
            }
            operations.push_back((op.clone(), rider));
            establishing += 1;
        }
        // The reply's era watch and the plan's target membership: the verb
        // answers at the fold of the plan's last establishing operation.
        let served_era = replica.progress().era;
        let accepted = replica.progress().accepted;
        let mut final_era = Era::new(served_era);
        for _ in 0..establishing {
            let Some(next) = final_era.next() else {
                self.membership_error(
                    &waiter,
                    error::TEMPORARILY_UNAVAILABLE,
                    "the plan exhausts the era space".to_string(),
                );
                return;
            };
            final_era = next;
        }
        let mut target_config = current.clone();
        let mut target: Vec<(NodeId, u32)> = Vec::new();
        for (operation, _) in &operations {
            if matches!(operation, SystemOperation::Nominate { .. }) {
                continue;
            }
            match target_config.apply(operation, Slot(0)) {
                Ok(folded) => target_config = folded,
                Err(refusal) => {
                    self.membership_error(
                        &waiter,
                        error::TEMPORARILY_UNAVAILABLE,
                        format!("reconfiguration refused: {refusal:?}"),
                    );
                    return;
                }
            }
        }
        target.extend(
            target_config
                .order()
                .iter()
                .map(|member| (member.node, member.weight.0)),
        );
        // The tail slot: the fold's slot for the plan's LAST establishing
        // operation, the record `established_by` the commit-side fold
        // names. One journal slot per proposed operation, the pivot-armed
        // attempt's rider excepted, its kernel announcement carrying the
        // view.
        let mut slots = 0usize;
        let mut tail: Option<Slot> = None;
        for (operation, rider) in &operations {
            tail = Some(Slot(accepted.saturating_add(slots as u64) + 1));
            slots += if self.pivot_for(operation).is_some() {
                1
            } else {
                1 + usize::from(rider.is_some())
            };
        }
        let tail_slot = tail.unwrap_or(Slot(accepted.saturating_add(1)));
        // The head goes out now; the queue holds the rest for the next
        // ready cluster (`flush_plan`).
        let (head_op, head_rider) = operations
            .pop_front()
            .expect("the plan's head, even an empty membership's own op");
        self.plan_queue = operations;
        let head_pivot = self.pivot_for(&head_op);
        let stepped = if head_pivot.is_some() {
            self.step(Input::Reconfigure {
                op: head_op.clone(),
                pivot: head_pivot,
                nomination: head_rider,
            })
        } else {
            // A pivot-less establishing operation's rider rides the same
            // fused advance: one entry per packed slot, the nomination its
            // own non-establishing slot (`docs/uvr-fuse.md` §1), and its
            // bump lands at the advance's commit.
            let schedule = match head_rider {
                Some((from, offset)) => {
                    vec![head_op.clone(), SystemOperation::Nominate { from, offset }]
                }
                None => vec![head_op.clone()],
            };
            self.step(Input::Reconfigure {
                op: SystemOperation::Batch(schedule),
                pivot: None,
                nomination: None,
            })
        };
        match stepped {
            Ok(effects) => {
                self.route(effects);
                self.pending.push(PendingMembership {
                    watch_era: final_era,
                    slot: tail_slot,
                    waiter,
                    reply_kind: format!("{kind}_ok"),
                    target,
                });
            }
            Err(
                PlanRefusal::EraTransitionOutstanding { .. }
                | PlanRefusal::ReconfigureOutstanding { .. },
            ) => {
                // The cluster is mid-transition: the queue keeps the plan,
                // and the next ready flush proposes it.
                self.plan_queue.push_front((head_op, head_rider));
            }
            Err(rejection) => {
                self.membership_error(
                    &waiter,
                    error::TEMPORARILY_UNAVAILABLE,
                    format!("reconfiguration refused: {rejection:?}"),
                );
            }
        }
    }

    /// Returns the legal pivot for this leader under `operation`, when one
    /// exists (`docs/uvr-durability-model.md` §8.7.6); `None` falls back to
    /// stop-the-world.
    fn pivot_for(&self, operation: &SystemOperation) -> Option<crate::replica::Pivot> {
        let replica = self.replica.as_ref()?;
        let progress = replica.progress();
        let current = replica.config();
        let slot = Slot(progress.accepted).next()?;
        let next = current.extend(operation, slot).ok()?;
        construct_pivot(
            &current.current().config,
            &next.current().config,
            replica.own(),
        )
    }

    /// Answers a membership refusal with a Maelstrom error carrying the
    /// core's diagnostic and the current configuration view
    /// (`docs/uvr-durability-model.md` §8.7.1). The refusal is the
    /// public surface's, so it reaches the log here, once, whatever
    /// pre-gate or step refused it.
    fn membership_error(&mut self, waiter: &Waiter, code: u32, text: String) {
        host_log!("membership", "{text}");
        let body = serde_json::json!({
            "type": "error",
            "code": code,
            "text": text,
            "config": self.config_view(),
        });
        self.answer(waiter, body);
    }

    /// Answers membership requests whose establishing operation committed and
    /// folded (`docs/uvr-durability-model.md` §8.7.1). Runs after every driven
    /// input because commits ride peer traffic and ticks; a proposal replaced
    /// by a view change is dropped without an answer.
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
        let shape_now = || -> Vec<(NodeId, u32)> {
            table
                .current()
                .config
                .order()
                .iter()
                .map(|member| (member.node, member.weight.0))
                .collect()
        };
        for (index, pending) in self.pending.iter().enumerate() {
            let shape = shape_now();
            let matches_target = shape == *pending.target;
            let settled_now = 'settled: {
                if let Some(record) = table.record(pending.watch_era) {
                    if matches_target {
                        // The tail folded the plan's membership: the verb
                        // answers even where the slot accounting of the
                        // kernel's own advance differs by a rider.
                        break 'settled Some(true);
                    }
                    if record.established_by != pending.slot {
                        break 'settled Some(false);
                    }
                    break 'settled None;
                }
                if matches_target && self.plan_queue.is_empty() {
                    // Every operation is proposed and the configuration
                    // matches: the plan whose operations establish no era
                    // (the move intent) answers from the shape alone.
                    Some(true)
                } else {
                    // The plan is still in flight; the verb waits.
                    None
                }
            };
            match settled_now {
                None => {
                    // The plan is still in flight; the verb waits. A waiting
                    // line per tick would be noise: the deferral and the
                    // proposal logs carry the visible trace.
                }
                Some(served) if served => {
                    answered.push((
                        pending.waiter.clone(),
                        pending.reply_kind.clone(),
                        view.clone(),
                    ));
                    settled.push(index);
                }
                Some(_) => {
                    host_log!(
                        "membership",
                        "verb lost: its establishing operation never committed"
                    );
                    settled.push(index);
                }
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
        self.flush_plan();
    }

    /// Proposes the plan's next operation when the cluster is ready
    /// (`docs/planner-protocol.md`): the leader only, one establishing
    /// operation at a time, each carrying the nomination that rides it. A
    /// pivot the pivot condition arms carries the nomination to the
    /// kernel's planned transition; without one the rider is proposed at
    /// its own slot and its bump lands at its commit.
    fn flush_plan(&mut self) {
        if !self.leads() || self.plan_queue.is_empty() {
            return;
        }
        let (operation, rider) = self
            .plan_queue
            .front()
            .expect("the queue is not empty")
            .clone();
        match &operation {
            SystemOperation::Increment(node) => host_log!("plan", "proposing increment {node:?}"),
            SystemOperation::Decrement(node) => host_log!("plan", "proposing decrement {node:?}"),
            SystemOperation::Leave(node) => host_log!("plan", "proposing leave {node:?}"),
            SystemOperation::Join { node, .. } => host_log!("plan", "proposing join {node:?}"),
            SystemOperation::Nominate { from, offset } => {
                host_log!("plan", "proposing nominate view {}+{offset}", from.get())
            }
            other => host_log!("plan", "proposing {other:?}"),
        }
        let pivot = self.pivot_for(&operation);
        let proposed = if pivot.is_some() {
            self.step(Input::Reconfigure {
                op: operation.clone(),
                pivot: pivot.clone(),
                nomination: rider,
            })
        } else {
            // A pivot-less establishing operation's rider rides the same
            // fused advance, one entry per packed slot (`docs/uvr-fuse.md` §1).
            let schedule = match rider {
                Some((from, offset)) => vec![
                    operation.clone(),
                    SystemOperation::Nominate { from, offset },
                ],
                None => vec![operation.clone()],
            };
            self.step(Input::Reconfigure {
                op: SystemOperation::Batch(schedule),
                pivot: None,
                nomination: None,
            })
        };
        match proposed {
            Ok(effects) => {
                host_log!("plan", "proposed");
                self.route(effects);
                self.plan_queue.pop_front();
            }
            Err(
                rejection @ (PlanRefusal::EraTransitionOutstanding { .. }
                | PlanRefusal::ReconfigureOutstanding { .. }),
            ) => {
                // The cluster is mid-transition: the queue keeps the plan
                // and the next ready flush proposes it.
                host_log!("plan", "deferred: {rejection:?}");
            }
            Err(rejection) => {
                host_log!("plan", "refused: {rejection:?}");
                self.plan_queue.clear();
            }
        }
    }

    /// Returns the node's current configuration view
    /// (`docs/uvr-durability-model.md` §8.7.1): current era, view, and
    /// members with weights.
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

    /// Reconstructs the transport attribution of configured peers from the
    /// replicated system-to-identity association
    /// (`docs/uvr-protocols.md`, the reincarnation chapter §6).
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
            if let Some(name) = self.identity.string_of(member.node) {
                self.address_book.learn(name.to_owned());
            }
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

    /// Drives one host tick and re-announces a bumped identity until it votes
    /// again (`docs/uvr-protocols.md`, the reincarnation chapter §8).
    fn on_tick(&mut self) {
        let Some(_replica) = &self.replica else {
            return;
        };
        self.observe_membership();

        // Drive bootstrap promotion and the view-change suspicion timeout
        // (`docs/architecture.md` S4).
        self.drive(Input::Tick);
        self.flush_membership();
        self.resend();
        // Re-announce a bumped identity on every tick until the forced
        // sequence promotes it (`docs/uvr-protocols.md`, the reincarnation
        // chapter §4 and §8). The leader treats the announcement as
        // idempotent.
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

    /// Records a proposal the core released, one record per slot
    /// (`docs/uvr-host-notes.md`, the retransmission note).
    fn record_proposal(&mut self, era: Era, message: &Message) {
        if !self
            .unacknowledged
            .iter()
            .any(|held| held.message.header == message.header)
        {
            self.unacknowledged.push(Unacknowledged {
                era,
                message: message.clone(),
                acknowledged: BTreeSet::new(),
            });
        }
    }

    /// Records whose acknowledgement covers a proposal's slot: an acceptance
    /// vouches for every slot at or below its own (the contiguous-prefix
    /// rule, `src/replica/normal.rs`, the re-acknowledge rule).
    fn record_acknowledgement(&mut self, from: NodeId, message: &Message) {
        if !matches!(message.body, Body::PrepareOk {} | Body::FuseOk { .. }) {
            return;
        }
        for held in &mut self.unacknowledged {
            if message.header.slot >= held.message.header.slot {
                held.acknowledged.insert(from);
            }
        }
    }

    /// Re-sends the unacknowledged proposals, on every tick while leading,
    /// to every host in the address book that has not acknowledged them,
    /// through the effect path the first send took (the collector's gate
    /// included). A committed slot leaves the record; a primary that
    /// stopped leading drops them all: its view's datagrams are stale and
    /// the next view's primary re-proposes the installed tail.
    fn resend(&mut self) {
        if !self.unacknowledged.is_empty() {
            host_trace!(
                "resend leads={} status={} unacked={}",
                self.leads(),
                self.replica
                    .as_ref()
                    .map(|r| r.progress().status)
                    .unwrap_or(0),
                self.unacknowledged.len()
            );
        }
        if !self.leads() {
            self.unacknowledged.clear();
            return;
        }
        let committed = self
            .replica
            .as_ref()
            .map(|replica| Slot(replica.progress().committed))
            .unwrap_or(Slot::NONE);
        self.unacknowledged
            .retain(|held| held.message.header.slot > committed);
        if self.unacknowledged.is_empty() {
            return;
        }
        self.address_book.reload();
        let own = self.replica.as_ref().map(Core::own);
        // A name resolves to the identity the host attributes to its
        // seat; the core judges a copy that reaches a superseded life, and a
        // name with no attributed identity yet is skipped.
        let recipients: Vec<NodeId> = self
            .address_book
            .names()
            .iter()
            .filter_map(|name| self.identity.attributed(name))
            .collect();
        let held: Vec<Unacknowledged> = self.unacknowledged.clone();
        for proposal in held {
            for to in &recipients {
                if Some(*to) == own || proposal.acknowledged.contains(to) {
                    continue;
                }
                self.route(vec![Effect::Send {
                    to: *to,
                    era: proposal.era,
                    message: proposal.message.clone(),
                }]);
            }
        }
    }

    /// Returns true when this node is the normal primary of its current view,
    /// the only node a client operation may be proposed to
    /// (`docs/uvr-durability-model.md` §1.2 and §5).
    fn leads(&self) -> bool {
        match &self.replica {
            Some(replica) => {
                replica.progress().status == Status::Normal.to_word()
                    && self.primary() == Some(replica.own())
            }
            None => false,
        }
    }

    /// Returns the primary of the node's current view from its configuration
    /// history (`docs/uvr-durability-model.md` §1.2).
    fn primary(&self) -> Option<NodeId> {
        let replica = self.replica.as_ref()?;
        let current = current(replica.progress());
        replica
            .config()
            .record(current.era())?
            .config
            .primary(current.view())
    }

    /// Steps the replica and routes released effects. Plan rejections here
    /// are normal protocol weather (stale peers, duplicate acknowledgements)
    /// and are dropped (`docs/uvr-durability-model.md` §6.2 and §7).
    fn drive(&mut self, input: Input) {
        match self.step(input) {
            Ok(effects) => self.route(effects),
            Err(rejection) => host_log!("core", "input refused: {rejection:?}"),
        }
    }

    /// One plan/publish interval (`docs/uvr-durability-model.md` §7 and §12),
    /// followed by the host write-through barrier: published state is
    /// persisted before effects are returned for routing.
    fn step(&mut self, input: Input) -> Result<Vec<Effect>, PlanRefusal> {
        let Some(replica) = &mut self.replica else {
            return Ok(Vec::new());
        };
        self.tick += 1;
        let effects = replica.step(input, self.tick)?;
        self.persist();
        Ok(effects)
    }

    /// Executes released effects, including the
    /// [`crate::replica::Input::Applied`] feedback each
    /// [`crate::effects::Effect::Apply`] cascades into
    /// (`docs/uvr-durability-model.md` §11.1). The core never answers a
    /// proposal (`docs/architecture.md` B2), so the waiting client is
    /// answered here, at apply time.
    fn route(&mut self, effects: Vec<Effect>) {
        let mut pending = VecDeque::from(effects);
        while let Some(effect) = pending.pop_front() {
            match effect {
                Effect::Send { to, era, message } => {
                    host_trace!(
                        "send {:?} view {}:{} slot {} to {}",
                        message.header.tag,
                        message.header.view.era().get(),
                        message.header.view.view().get(),
                        message.header.slot.0,
                        self.identity.string_of(to).unwrap_or("?")
                    );
                    // The era boundary's collector certifies what the
                    // transition installs (`docs/runtime-overlap-c-abi.md`);
                    // a message it withholds is never sent.
                    if !self.overlap_gate(&message) {
                        continue;
                    }
                    // This single-era cluster routes by recipient
                    // (`docs/architecture.md` W1); an identity outside the
                    // roster is dropped loudly.
                    if matches!(message.header.tag, Tag::Prepare | Tag::Fuse) {
                        self.record_proposal(era, &message);
                    }
                    let peer = self.identity.string_of(to).map(str::to_owned);
                    match peer {
                        Some(peer) => self.send_peer(&peer, &message),
                        None => {
                            host_log!("wire", "effect names identity {} outside the roster", to.0)
                        }
                    }
                }
                Effect::Apply {
                    slot,
                    operation_id,
                    payload,
                } => {
                    // Every replica executes; only the node holding the
                    // waiter answers. Replay after a reincarnation restore is
                    // safe for this KV service (src/maelstrom-host/kv.rs) and
                    // finds no waiter (`docs/uvr-protocols.md`, the
                    // reincarnation chapter §4; `docs/uvr-durability-model.md`
                    // §11.1).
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
                            host_log!("core", "applied acknowledgement refused: {rejection:?}");
                        }
                    }
                }
                Effect::Persist(intent) => {
                    // The §12 parked interval's durable intent: the
                    // write-through barrier ran at step time, before route;
                    // the host confirms Stable and routes what the interval
                    // releases (`docs/architecture.md` S2, S3). The receipt
                    // is the host's own opaque evidence of the barrier.
                    match self.step(Input::StabilityConfirmation {
                        revision: intent.revision,
                        result: crate::effects::StabilityResult::Stable {
                            receipt: b"maelstrom-host persist barrier".to_vec().into(),
                        },
                    }) {
                        Ok(released) => {
                            for effect in released.into_iter().rev() {
                                pending.push_front(effect);
                            }
                        }
                        Err(rejection) => {
                            host_log!("core", "stability confirmation refused: {rejection:?}");
                        }
                    }
                }
                Effect::AdminResponse { .. } => {
                    // This host submits no admin plans, so no verdict should
                    // arrive here; keep the match exhaustive and drop it
                    // loudly (`docs/architecture.md`, the leader's admin
                    // ingress; `docs/uvr-protocols.md`, the solver chapter).
                    host_log!("plan", "the bench host renders no admin verdicts");
                }
            }
        }
    }

    /// Runs one committed entry against the replicated KV service
    /// (`docs/uvr-durability-model.md` §4 and §11.1). The envelope is
    /// cross-checked against the payload, so a mismatched envelope cannot
    /// execute silently.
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

    /// Routes one answer to the waiter, hopping back through the forwarding
    /// node when the operation arrived by proxy.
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

    /// Relays a primary's proxy reply to the client that this node accepted
    /// the request from.
    fn on_proxy_reply(&mut self, message: &Incoming) {
        let Some(client) = message
            .field("client")
            .and_then(Value::as_str)
            .map(str::to_owned)
        else {
            host_log!("wire", "proxy_reply without a client");
            return;
        };
        let Some(client_msg_id) = message.field("client_msg_id").and_then(Value::as_u64) else {
            host_log!("wire", "proxy_reply without a client_msg_id");
            return;
        };
        let Some(body) = message.field("body").cloned() else {
            host_log!("wire", "proxy_reply without a body");
            return;
        };
        self.reply(&client, client_msg_id, body);
    }

    /// Answers a definite failure: the operation provably never entered the
    /// log (`docs/uvr-durability-model.md` §7).
    fn refuse(&mut self, waiter: &Waiter, text: &str) {
        let body = serde_json::json!({
            "type": "error",
            "code": error::TEMPORARILY_UNAVAILABLE,
            "text": text,
        });
        self.answer(waiter, body);
    }

    /// Encodes a VRR message into a Maelstrom `vrr` envelope whose `wire`
    /// field is the hex-encoded message, then sends it to `peer`
    /// (`docs/architecture.md` W3 and W4).
    fn send_peer(&mut self, peer: &str, message: &Message) {
        let mut bytes = vec![0u8; message.packed_len()];
        match message.pack_into(&mut bytes) {
            Ok(_) => {
                let body = serde_json::json!({"type": "vrr", "wire": to_hex(&bytes)});
                self.send(peer, body);
            }
            Err(reason) => host_log!("wire", "cannot encode VRR message: {reason:?}"),
        }
    }

    /// Adds `in_reply_to` to the body and sends it to `dest`; the outgoing
    /// `msg_id` is allocated by `send`.
    fn reply(&mut self, dest: &str, in_reply_to: u64, mut body: Value) {
        if let Value::Object(fields) = &mut body {
            fields.insert("in_reply_to".into(), Value::from(in_reply_to));
        }
        self.send(dest, body);
    }

    /// Allocates the next host `msg_id`, wraps the body in a Maelstrom
    /// `src`/`dest` envelope, and writes one JSON line to stdout.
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
            Err(reason) => host_log!("wire", "cannot encode outgoing envelope: {reason}"),
        }
    }
}

/// Mints a fresh opaque identity for a crashed restart by mixing nanoseconds
/// with the process id and forcing a non-zero bit, so `NodeId::is_lawful`
/// holds (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
fn fresh_identity() -> NodeId {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    NodeId(nanos ^ (u128::from(std::process::id()) << 64) ^ (nanos >> 64) | 1)
}

/// Returns four copies of one marker state for `identity`
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3).
fn lifecycle_markers(identity: NodeId, marker: Marker) -> SuperblockCopies {
    SuperblockCopies {
        copies: std::array::from_fn(|_| CopyState { identity, marker }),
    }
}

/// Boot-gate host store: loads the marker copies and drives the controlled
/// stop (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3).
struct Gate {
    store: std::cell::RefCell<Option<Store>>,
    staged: std::cell::RefCell<Option<StagedBeneath>>,
    loaded: std::cell::RefCell<Option<NodeState>>,
}

/// State written beneath the markers by a marker commit
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
enum StagedBeneath {
    /// Durable state beneath the controlled stop's marker rounds
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    State {
        /// Progress record written beneath the markers
        /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
        progress: crate::replica::PersistedProgress,
        /// Journal written beneath the markers
        /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
        view: <SegmentedBlackboard as Journal>::View,
    },
}

impl Gate {
    /// Creates the gate over a freshly opened store.
    fn new(store: Store) -> Gate {
        Gate {
            store: std::cell::RefCell::new(Some(store)),
            staged: std::cell::RefCell::new(None),
            loaded: std::cell::RefCell::new(None),
        }
    }

    /// Takes the state the boot read for runtime reconstruction
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2).
    fn take_loaded(&self) -> Option<NodeState> {
        self.loaded.borrow_mut().take()
    }

    /// Stages the durable state written beneath the marker rounds
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    fn stage_state(
        &self,
        progress: crate::replica::PersistedProgress,
        view: <SegmentedBlackboard as Journal>::View,
    ) {
        *self.staged.borrow_mut() = Some(StagedBeneath::State { progress, view });
    }

    /// Writes the running state (progress and journal) through the store
    /// under the current, unchanged markers (`docs/uvr-io-obligations.md`,
    /// the boot-gate chapter §3; `docs/uvr-durability-model.md` §7).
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

    /// Loads the marker copies and retains the persisted state for rebuild
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2).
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

    /// Writes the staged state beneath the new marker copies
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3).
    fn commit(&mut self, copies: &SuperblockCopies) -> Result<(), String> {
        let mut slot = self.store.borrow_mut();
        let Some(store) = slot.as_mut() else {
            return Err("a marker commit without a store".into());
        };
        // Read, not consumed: both rounds of the controlled halt write the
        // same staged state beneath their markers
        // (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
        let staged = self.staged.borrow();
        let Some(StagedBeneath::State { progress, view }) = staged.as_ref() else {
            return Err("a marker commit with nothing staged beneath it".into());
        };
        store.commit(*copies, *progress, view)
    }

    /// Flushes the store between the two marker rounds
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    fn drain(&mut self) -> Result<(), String> {
        let mut slot = self.store.borrow_mut();
        let Some(store) = slot.as_mut() else {
            return Ok(());
        };
        store.drain()
    }
}

/// Rebuilds the overlap table from the persisted journal up to the committed
/// frontier (`docs/uvr-durability-model.md` §8.7.1). Replaying system entries
/// in slot order reproduces the table; a fold refusal is a named reopen
/// refusal.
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

/// Parses a Maelstrom client name such as `c7` into `7`; the host uses the
/// number as the high word of `OperationId` (`docs/uvr-durability-model.md`
/// §11.1; `docs/architecture.md` B2).
fn client_number(src: &str) -> Option<u64> {
    src.strip_prefix('c')?.parse().ok()
}
