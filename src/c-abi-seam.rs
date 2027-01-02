//! C ownership seam for the sans-I/O replica.
//!
//! Every pointer is borrowed for one call except the opaque replica and the
//! heap-allocated effect. No Rust callback crosses into C. The C caller owns
//! serialisation, storage, clocks and transport
//! (`docs/uvr-io-obligations.md`, the termination chapter;
//! `docs/architecture.md` S4). This module exposes volatile state
//! (`docs/uvr-durability-model.md` §7) and the normative wire codec through a
//! concurrent C ABI (`docs/uvr-durability-model.md` §12).
//!
//! This module is the C ABI boundary for the Rust implementation and the
//! extension point for future non-Rust implementations.
//!
//! Who does what (`docs/architecture.md` Q3): the replica core reached through
//! this seam advances the protocol frontiers as effects of its own transition
//! and commits the reconfiguration plan's operations and nominations at their
//! slots. It selects no view, no primary and no transition ballot: the Planner
//! (`uvr_solve`) names the view in the nomination its plan carries, and the
//! fold reports it. The host behind the seam states intents and owns
//! persistence, the clock and the transport.

#![allow(unsafe_code)]
#![allow(missing_docs)]
#![allow(clippy::missing_safety_doc)]

use std::collections::VecDeque;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

use crate::configuration::{INIT_SLOT, Member, OverlapTable, SystemOperation, VOID_SLOT, Weight};
use crate::effects::{Effect, Stability};
use crate::ids::{Ballot, Era, HostId, NodeId, Operation, OperationId, Slot, Tick, View};
use crate::journal::{Journal, JournalView, LogEntry, Payload, SegmentedBlackboard};
use crate::message::Message;
use crate::progress::Status;
use crate::replica::{
    Input, PersistedProgress, PublishOutcome, Replica, TimedInput, ViewChangeKnobs,
};
use crate::wire::{Pack, Unpack, UnpackCursor};

type Core = Replica<SegmentedBlackboard>;

/// Opaque to C. Effects are owned by this queue until the host drains them.
pub struct UvrReplica {
    core: Core,
    effects: VecDeque<CEffect>,
    /// Why the most recent `uvr_replica_step` refused (returned 2), cleared
    /// by a successful step and `None` before any refusal; the host reads it
    /// through `uvr_replica_last_refusal`.
    last_refusal: Option<String>,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct CId(pub [u8; 16]);

#[repr(C)]
#[derive(Clone, Copy)]
pub struct CMember {
    pub system: CId,
    pub node: CId,
    pub weight: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct CBytes {
    pub data: *mut u8,
    pub len: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct COperationId {
    pub msb: u64,
    pub lsb: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct CInput {
    pub kind: u32,
    pub tick: u64,
    pub from: CId,
    pub operation_id: COperationId,
    pub payload: CBytes,
    pub slot: u64,
    pub ballot: u64,
}

#[repr(C)]
pub struct CEffect {
    pub kind: u32,
    pub to: CId,
    pub message: CBytes,
    pub slot: u64,
    pub operation_id: COperationId,
    pub payload: CBytes,
}

fn id(value: CId) -> u128 {
    u128::from_be_bytes(value.0)
}

fn cid(value: u128) -> CId {
    CId(value.to_be_bytes())
}

fn copy_bytes(value: &[u8]) -> CBytes {
    if value.is_empty() {
        return CBytes {
            data: std::ptr::null_mut(),
            len: 0,
        };
    }
    let boxed = value.to_vec().into_boxed_slice();
    CBytes {
        data: Box::into_raw(boxed).cast(),
        len: value.len(),
    }
}

/// Constructs a volatile, in-memory replica (`docs/uvr-durability-model.md`
/// §7; `docs/architecture.md` S2 and S3). Returns NULL on invalid input and
/// writes the reason to `error`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_provision(
    own: CId,
    members: *const CMember,
    member_count: usize,
    primary_timeout: u64,
    error: *mut std::ffi::c_char,
    error_size: usize,
) -> *mut UvrReplica {
    let result = catch_unwind(AssertUnwindSafe(|| {
        if members.is_null() || member_count == 0 {
            return Err("a non-empty member array is required".to_string());
        }
        let input = unsafe { std::slice::from_raw_parts(members, member_count) };
        let mut roster = Vec::with_capacity(member_count);
        for member in input {
            let system = HostId::new(id(member.system)).ok_or("system identity is zero")?;
            roster.push(Member {
                system,
                node: NodeId(id(member.node)),
                weight: Weight(member.weight),
            });
        }
        Replica::provision(
            NodeId(id(own)),
            *roster
                .iter()
                .find(|member| member.node == NodeId(id(own)))
                .map(|member| &member.system)
                .ok_or("own identity is absent from the roster")?,
            roster,
            SegmentedBlackboard::new(),
            Stability::Volatile,
            ViewChangeKnobs {
                primary_timeout,
                view_change_budget: usize::MAX,
            },
        )
        .map(|core| {
            Box::into_raw(Box::new(UvrReplica {
                core,
                effects: VecDeque::new(),
                last_refusal: None,
            }))
        })
        .map_err(|reason| format!("{reason:?}"))
    }));
    match result {
        Ok(Ok(replica)) => replica,
        Ok(Err(reason)) => {
            write_error(error, error_size, &reason);
            std::ptr::null_mut()
        }
        Err(_) => {
            write_error(error, error_size, "replica construction panicked");
            std::ptr::null_mut()
        }
    }
}

/// Constructs a fresh, fenced joiner over the shared genesis. The identity is
/// not a genesis member; the host announces its superseded identity with
/// `UVR_REINCARNATE`, and the serving cluster supplies the missing history.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_join(
    own: CId,
    members: *const CMember,
    member_count: usize,
    primary_timeout: u64,
    error: *mut std::ffi::c_char,
    error_size: usize,
) -> *mut UvrReplica {
    let result = catch_unwind(AssertUnwindSafe(|| {
        if members.is_null() || member_count == 0 {
            return Err("a non-empty member array is required".to_string());
        }
        let input = unsafe { std::slice::from_raw_parts(members, member_count) };
        let mut roster = Vec::with_capacity(member_count);
        for member in input {
            let system = HostId::new(id(member.system)).ok_or("system identity is zero")?;
            roster.push(Member {
                system,
                node: NodeId(id(member.node)),
                weight: Weight(member.weight),
            });
        }
        let own = NodeId(id(own));
        if own == NodeId(0) || roster.iter().any(|member| member.node == own) {
            return Err(
                "a fresh joiner identity outside the genesis roster is required".to_string(),
            );
        }
        let table = OverlapTable::genesis()
            .extend(&SystemOperation::Void, VOID_SLOT)
            .and_then(|table| {
                table.extend(
                    &SystemOperation::Init {
                        order: roster.clone(),
                    },
                    INIT_SLOT,
                )
            })
            .map_err(|reason| format!("{reason:?}"))?;
        let era = table.current().era;
        let mut journal = SegmentedBlackboard::new();
        journal
            .install_suffix(
                VOID_SLOT,
                &[
                    LogEntry {
                        slot: VOID_SLOT,
                        era: Era::INITIAL,
                        payload: Payload::System(SystemOperation::Void),
                    },
                    LogEntry {
                        slot: INIT_SLOT,
                        era,
                        payload: Payload::System(SystemOperation::Init { order: roster }),
                    },
                ],
            )
            .map_err(|reason| format!("{reason:?}"))?;
        let view = Ballot::from_parts(era, View::INITIAL);
        let persisted = PersistedProgress {
            current: view,
            retained: view,
            status: Status::Rejoining,
            accepted: INIT_SLOT,
            committed: INIT_SLOT,
            applied: INIT_SLOT,
            checkpoint: Slot::NONE,
            revision: 0,
            fault: None,
        };
        Replica::join(
            own,
            journal,
            persisted,
            Arc::new(table),
            Stability::Volatile,
            ViewChangeKnobs {
                primary_timeout,
                view_change_budget: usize::MAX,
            },
        )
        .map(|core| {
            Box::into_raw(Box::new(UvrReplica {
                core,
                effects: VecDeque::new(),
                last_refusal: None,
            }))
        })
        .map_err(|reason| format!("{reason:?}"))
    }));
    match result {
        Ok(Ok(replica)) => replica,
        Ok(Err(reason)) => {
            write_error(error, error_size, &reason);
            std::ptr::null_mut()
        }
        Err(_) => {
            write_error(error, error_size, "replica construction panicked");
            std::ptr::null_mut()
        }
    }
}

fn decode_checkpoint_journal(bytes: &[u8]) -> Result<Vec<LogEntry>, String> {
    let mut entries = Vec::new();
    let mut offset = 0;
    while offset < bytes.len() {
        if bytes.len() - offset < 4 {
            return Err("the checkpoint journal has a truncated entry length".to_string());
        }
        let length = u32::from_be_bytes(
            bytes[offset..offset + 4]
                .try_into()
                .expect("four bytes make one length"),
        ) as usize;
        offset += 4;
        let end = offset
            .checked_add(length)
            .ok_or_else(|| "the checkpoint entry length overflows".to_string())?;
        if end > bytes.len() {
            return Err("the checkpoint journal has a truncated entry".to_string());
        }
        let mut cursor = UnpackCursor::new(&bytes[offset..end]);
        let entry = LogEntry::unpack(&mut cursor)
            .map_err(|reason| format!("the checkpoint journal entry is malformed: {reason:?}"))?;
        cursor.finish().map_err(|reason| {
            format!("the checkpoint journal entry has trailing bytes: {reason:?}")
        })?;
        entries.push(entry);
        offset = end;
    }
    Ok(entries)
}

fn fold_checkpoint(entries: &[LogEntry], committed: Slot) -> Result<OverlapTable, String> {
    let mut table = OverlapTable::genesis();
    for entry in entries {
        if entry.slot > committed {
            break;
        }
        if let Payload::System(operation) = &entry.payload {
            table = table.extend(operation, entry.slot).map_err(|reason| {
                format!(
                    "the checkpoint history does not fold at slot {}: {reason:?}",
                    entry.slot.0
                )
            })?;
        }
    }
    Ok(table)
}

/// Restores a complete write-through checkpoint under the continuing identity.
/// The journal is the same packed u32-length-prefixed encoding returned by
/// `uvr_replica_journal`; the flat progress record is the host's durable
/// evidence. The reconstructed replica always starts fenced.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_restore(
    own: CId,
    primary_timeout: u64,
    progress: *const crate::progress::ProgressSnapshot,
    journal: *const u8,
    journal_len: usize,
    error: *mut std::ffi::c_char,
    error_size: usize,
) -> *mut UvrReplica {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let own = NodeId(id(own));
        if own == NodeId(0) {
            return Err("the restored identity is zero".to_string());
        }
        if progress.is_null() {
            return Err("a progress record is required".to_string());
        }
        if journal.is_null() && journal_len != 0 {
            return Err("the checkpoint journal is null with a nonzero length".to_string());
        }
        let snapshot = unsafe { progress.as_ref() }
            .ok_or_else(|| "the progress record is null".to_string())?;
        let snapshot = *snapshot;
        if snapshot.faulted {
            return Err(
                "a faulted checkpoint cannot be restored through the flat progress ABI".to_string(),
            );
        }
        let status = Status::from_word(snapshot.status)
            .ok_or_else(|| "the checkpoint progress status is unknown".to_string())?;
        let bytes = if journal_len == 0 {
            &[][..]
        } else {
            unsafe { std::slice::from_raw_parts(journal, journal_len) }
        };
        let entries = decode_checkpoint_journal(bytes)?;
        let mut restored = SegmentedBlackboard::new();
        restored
            .install_suffix(VOID_SLOT, &entries)
            .map_err(|reason| {
                format!("the checkpoint journal is not a contiguous history: {reason:?}")
            })?;
        let table = fold_checkpoint(&entries, Slot(snapshot.committed))?;
        if table.current().config.weight_of(own).is_none() {
            return Err(
                "the restored identity is absent from the checkpoint configuration".to_string(),
            );
        }
        let persisted = PersistedProgress {
            current: Ballot::from_parts(Era::new(snapshot.era), View::new(snapshot.view)),
            retained: Ballot::from_parts(
                Era::new(snapshot.retained_era),
                View::new(snapshot.retained_view),
            ),
            status,
            accepted: Slot(snapshot.accepted),
            committed: Slot(snapshot.committed),
            applied: Slot(snapshot.applied),
            checkpoint: Slot(snapshot.checkpoint),
            revision: snapshot.revision,
            fault: None,
        };
        Replica::restore_checkpoint(
            own,
            restored,
            persisted,
            Arc::new(table),
            Stability::Volatile,
            ViewChangeKnobs {
                primary_timeout,
                view_change_budget: usize::MAX,
            },
        )
        .map(|core| {
            Box::into_raw(Box::new(UvrReplica {
                core,
                effects: VecDeque::new(),
                last_refusal: None,
            }))
        })
        .map_err(|reason| format!("{reason:?}"))
    }));
    match result {
        Ok(Ok(replica)) => replica,
        Ok(Err(reason)) => {
            write_error(error, error_size, &reason);
            std::ptr::null_mut()
        }
        Err(_) => {
            write_error(error, error_size, "replica restoration panicked");
            std::ptr::null_mut()
        }
    }
}

fn write_error(error: *mut std::ffi::c_char, error_size: usize, text: &str) {
    if error.is_null() || error_size == 0 {
        return;
    }
    let bytes = text.as_bytes();
    let count = bytes.len().min(error_size - 1);
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), error.cast(), count);
        *error.add(count) = b'\0' as std::ffi::c_char;
    }
}

/// Releases a replica and any effects the host has not drained.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_free(replica: *mut UvrReplica) {
    if let Some(replica) = unsafe { replica.as_mut() } {
        while let Some(effect) = replica.effects.pop_front() {
            free_effect(effect);
        }
        drop(unsafe { Box::from_raw(replica) });
    }
}

/// Applies one host input (`docs/uvr-durability-model.md` §7 and §12;
/// `docs/architecture.md` S2). Returns 0 when planned and published (or
/// parked with no effects), and 2 for invalid foreign input or a refused
/// transition. A refusal records its reason for `uvr_replica_last_refusal`;
/// a successful step clears the recorded reason.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_step(replica: *mut UvrReplica, input: *const CInput) -> i32 {
    let Some(replica) = (unsafe { replica.as_mut() }) else {
        return 2;
    };
    let Some(input) = (unsafe { input.as_ref() }) else {
        replica.last_refusal = Some("the input is null".to_string());
        return 2;
    };
    let payload = if input.payload.data.is_null() && input.payload.len == 0 {
        &[][..]
    } else if input.payload.data.is_null() {
        replica.last_refusal = Some("the payload is null with a nonzero length".to_string());
        return 2;
    } else {
        unsafe { std::slice::from_raw_parts(input.payload.data, input.payload.len) }
    };
    let operation_id = OperationId {
        msb: input.operation_id.msb,
        lsb: input.operation_id.lsb,
    };
    let event = match input.kind {
        0 => Input::Tick,
        1 => Input::Propose {
            operation: Operation {
                id: operation_id,
                payload: payload.into(),
            },
        },
        2 => match Message::unpack_from(payload) {
            Ok(message) => Input::Peer {
                from: NodeId(id(input.from)),
                message,
            },
            Err(error) => {
                replica.last_refusal = Some(format!("the peer payload did not decode: {error:?}"));
                return 2;
            }
        },
        3 => Input::Applied {
            slot: Slot(input.slot),
        },
        4 => Input::AdminForceView {
            target: crate::ids::Ballot::from_word(input.ballot),
        },
        5 => Input::Checkpointed {
            through: Slot(input.slot),
        },
        6 => {
            let old = if payload.is_empty() {
                None
            } else if payload.len() == 16 {
                Some(NodeId(u128::from_be_bytes(
                    payload.try_into().expect("a sixteen-byte identity"),
                )))
            } else {
                replica.last_refusal = Some(
                    "the reincarnation payload must be empty or one sixteen-byte identity"
                        .to_string(),
                );
                return 2;
            };
            let Some(system) = HostId::new(id(input.from)) else {
                replica.last_refusal =
                    Some("the reincarnation system identity is zero".to_string());
                return 2;
            };
            Input::Reincarnate { system, old }
        }
        7 => match decode_system_operation(payload) {
            Some(operation) => Input::Reconfigure {
                op: operation,
                pivot: None,
                nomination: None,
            },
            None => {
                replica.last_refusal = Some("the reconfigure operation is unsupported".to_string());
                return 2;
            }
        },
        other => {
            replica.last_refusal = Some(format!("unknown input kind {other}"));
            return 2;
        }
    };
    // A refusal's detail reaches the host through `uvr_replica_last_refusal`
    // and nowhere else. Ordinary refusals are protocol weather, so they never
    // write to stderr: that descriptor carries crash, violation, invariant and
    // panic lines only, and on wasm32 it carries nothing at all.
    let result = catch_unwind(AssertUnwindSafe(|| {
        let journal = replica.core.journal().view();
        let transition = replica
            .core
            .transition(
                &TimedInput {
                    at: Tick(input.tick),
                    event,
                },
                &journal,
            )
            .map_err(|reason| format!("{reason:?}"))?;
        match replica.core.publish(transition) {
            Ok(PublishOutcome::Published { effects, .. }) => Ok(effects),
            Ok(PublishOutcome::Parked { .. }) => Ok(Vec::new()),
            Err(reason) => Err(format!("{reason:?}")),
        }
    }));
    match result {
        Ok(Ok(effects)) => {
            for effect in effects {
                if let Some(effect) = make_effect(effect) {
                    replica.effects.push_back(effect);
                }
            }
            replica.last_refusal = None;
            0
        }
        Ok(Err(reason)) => {
            replica.last_refusal = Some(reason);
            2
        }
        Err(_) => {
            replica.last_refusal = Some("the step panicked".to_string());
            2
        }
    }
}

fn decode_system_operation(payload: &[u8]) -> Option<crate::configuration::SystemOperation> {
    use crate::configuration::SystemOperation;
    let text = std::str::from_utf8(payload).ok()?;
    let mut fields = text.split(';');
    match fields.next()? {
        "increment" => Some(SystemOperation::Increment(NodeId(
            fields.next()?.parse().ok()?,
        ))),
        "decrement" => Some(SystemOperation::Decrement(NodeId(
            fields.next()?.parse().ok()?,
        ))),
        "leave" => Some(SystemOperation::Leave(NodeId(fields.next()?.parse().ok()?))),
        "join" => Some(SystemOperation::Join {
            system: HostId::new(fields.next()?.parse().ok()?)?,
            node: NodeId(fields.next()?.parse().ok()?),
            position: fields.next()?.parse().ok()?,
        }),
        _ => None,
    }
}

fn make_effect(effect: Effect) -> Option<CEffect> {
    match effect {
        Effect::Send { to, message, .. } => {
            let mut bytes = vec![0; message.packed_len()];
            message.pack_into(&mut bytes).ok()?;
            Some(CEffect {
                kind: 0,
                to: cid(to.0),
                message: copy_bytes(&bytes),
                slot: 0,
                operation_id: COperationId { msb: 0, lsb: 0 },
                payload: CBytes {
                    data: std::ptr::null_mut(),
                    len: 0,
                },
            })
        }
        Effect::Apply {
            slot,
            operation_id,
            payload,
        } => Some(CEffect {
            kind: 1,
            to: CId([0; 16]),
            message: CBytes {
                data: std::ptr::null_mut(),
                len: 0,
            },
            slot: slot.0,
            operation_id: COperationId {
                msb: operation_id.msb,
                lsb: operation_id.lsb,
            },
            payload: copy_bytes(&payload),
        }),
        Effect::Persist(_) | Effect::AdminResponse { .. } => None,
    }
}

/// Transfers ownership of the next effect to the caller.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_next_effect(replica: *mut UvrReplica) -> *mut CEffect {
    unsafe { replica.as_mut() }
        .and_then(|replica| replica.effects.pop_front())
        .map(|effect| Box::into_raw(Box::new(effect)))
        .unwrap_or(std::ptr::null_mut())
}

fn free_effect(effect: CEffect) {
    for bytes in [effect.message, effect.payload] {
        if !bytes.data.is_null() {
            drop(unsafe {
                Box::from_raw(std::ptr::slice_from_raw_parts_mut(bytes.data, bytes.len))
            });
        }
    }
}

/// Frees an effect and its owned buffers. Safe to call with NULL.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_effect_free(effect: *mut CEffect) {
    if let Some(effect) = unsafe { effect.as_mut() } {
        free_effect(unsafe { std::ptr::read(effect) });
        drop(unsafe { Box::from_raw(effect) });
    }
}

/// Whether this replica is the normal primary of its current view
/// (`docs/uvr-durability-model.md` §1.2 and §5).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_is_primary(replica: *const UvrReplica) -> i32 {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        return 0;
    };
    let progress = replica.core.progress();
    let primary = progress
        .config()
        .record(progress.current().era())
        .and_then(|record| record.config.primary(progress.current().view()));
    (progress.status() == crate::progress::Status::Normal && primary == Some(replica.core.own()))
        as i32
}

/// Returns the current packed ballot: era in the high 32 bits and view in
/// the low 32, or 0 for a NULL replica (`docs/uvr-durability-model.md` §1.2;
/// `docs/architecture.md` W1).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_ballot(replica: *const UvrReplica) -> u64 {
    unsafe { replica.as_ref() }
        .map(|replica| replica.core.progress().current().word())
        .unwrap_or(0)
}

/// Returns the current primary's identity, or zero when none exists
/// (`docs/uvr-durability-model.md` §1.2).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_primary(replica: *const UvrReplica) -> CId {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        return CId([0; 16]);
    };
    let progress = replica.core.progress();
    cid(progress
        .config()
        .record(progress.current().era())
        .and_then(|record| record.config.primary(progress.current().view()))
        .unwrap_or(NodeId(0))
        .0)
}

/// Returns the status word of the core's progress model, or 0 for a NULL
/// replica (`docs/uvr-durability-model.md` §5).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_status(replica: *const UvrReplica) -> u32 {
    unsafe { replica.as_ref() }
        .map(|replica| replica.core.progress().status().to_word())
        .unwrap_or(0)
}

/// Why the most recent `uvr_replica_step` refused (returned 2): a fresh C
/// string the caller releases with `uvr_string_free`, or NULL when no step
/// has refused, when the last step succeeded, or for a NULL replica
/// (`include/uvr.h`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_last_refusal(
    replica: *const UvrReplica,
) -> *mut std::ffi::c_char {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        return std::ptr::null_mut();
    };
    match &replica.last_refusal {
        Some(reason) => std::ffi::CString::new(reason.as_str())
            .expect("a refusal reason has no NUL")
            .into_raw(),
        None => std::ptr::null_mut(),
    }
}

/// JSON rendering of the current committed configuration and its history
/// (`docs/uvr-durability-model.md` §8.7.1). This is host-facing observability
/// only, never a second wire protocol (`docs/architecture.md` W3); free the
/// returned string with `uvr_string_free`.
///
/// Ungated: the observation is part of the host C ABI surface
/// (`include/uvr.h`), so `c-abi` implies `serde` in `Cargo.toml` and this
/// module cannot compile without the JSON lane. The compiler enforces that
/// law; there is no configuration in which the header declares the symbol and
/// the build withholds it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_config_json(
    replica: *const UvrReplica,
) -> *mut std::ffi::c_char {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        return std::ptr::null_mut();
    };
    let table = replica.core.progress().config();
    let mut history = Vec::new();
    for era in 0..=table.current().era.get() {
        if let Some(record) = table.record(crate::ids::Era::new(era)) {
            history.push(serde_json::json!({
                "era": record.era.get(),
                "established_by": record.established_by.0,
                "members": record.config.order().iter().map(|member| serde_json::json!({
                    "system": member.system.get().to_string(),
                    "node": member.node.0.to_string(),
                    "weight": member.weight.0,
                })).collect::<Vec<_>>(),
            }));
        }
    }
    let text = serde_json::json!({
        "era": table.current().era.get(),
        "records": history,
    })
    .to_string();
    std::ffi::CString::new(text)
        .expect("JSON has no NUL")
        .into_raw()
}

/// Releases a string returned by the observation ABI
/// (`uvr_replica_config_json`, `uvr_replica_last_refusal`). Pure ownership
/// code: no serde is involved, so this free is not feature-gated.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_string_free(text: *mut std::ffi::c_char) {
    if !text.is_null() {
        drop(unsafe { std::ffi::CString::from_raw(text) });
    }
}

/// Returns the full current progress snapshot for host observation and
/// persistence (`docs/uvr-durability-model.md` §5 and §7); panics on a NULL
/// replica.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_progress(
    replica: *const UvrReplica,
) -> crate::progress::ProgressSnapshot {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        panic!("NULL replica has no progress")
    };
    replica.core.progress().to_snapshot()
}

/// Returns the node's own identity, or an all-zero identity for a NULL
/// replica (`docs/uvr-io-obligations.md`, the boot-gate chapter §5).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_own(replica: *const UvrReplica) -> CId {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        return CId([0; 16]);
    };
    cid(replica.core.own().0)
}

/// Packs the in-memory journal for the host's persistence seam
/// (`docs/uvr-durability-model.md` §4 and §7). Each entry is a big-endian u32
/// length followed by its normative binary encoding (`docs/architecture.md`
/// W4); free the returned buffer with `uvr_journal_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_replica_journal(replica: *const UvrReplica) -> *mut CBytes {
    let Some(replica) = (unsafe { replica.as_ref() }) else {
        return std::ptr::null_mut();
    };
    let view = replica.core.journal().view();
    let mut bytes = Vec::new();
    for slot in 1..=view.accepted().unwrap_or(Slot::NONE).0 {
        if let Some(entry) = view.get(Slot(slot)) {
            let mut encoded = vec![0; entry.packed_len()];
            entry
                .pack_into(&mut encoded)
                .expect("journal entry fits its own size");
            bytes.extend_from_slice(&(encoded.len() as u32).to_be_bytes());
            bytes.extend_from_slice(&encoded);
        }
    }
    Box::into_raw(Box::new(copy_bytes(&bytes)))
}

/// Frees a journal buffer returned by the observation ABI.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_journal_free(bytes: *mut CBytes) {
    if let Some(bytes) = unsafe { bytes.as_mut() } {
        if !bytes.data.is_null() {
            drop(unsafe {
                Box::from_raw(std::ptr::slice_from_raw_parts_mut(bytes.data, bytes.len))
            });
        }
        drop(unsafe { Box::from_raw(bytes) });
    }
}
