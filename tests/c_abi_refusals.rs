//! Refusal observability over the replica seam's public C ABI
//! (`include/uvr.h`): every reachable refusal of `uvr_replica_step` returns
//! 2 AND leaves `uvr_replica_last_refusal` holding non-empty text; a
//! successful step clears it; NULL answers where no reason exists.
//!
//! The blanket, black box through the exported items exactly as
//! `tests/overlap_c_abi.rs` reaches its kernel (imported `pub extern "C"`
//! items; a raw extern block does not link in an integration test here).
//!
//! The "the step panicked" reason records `catch_unwind`'s Err branch, which
//! is a NATIVE-ONLY safety net: on wasm32-unknown-unknown a panic lowers to
//! `unreachable` and traps the call (`.tmp/report-1.md`, step 1's probe and
//! real-artifact observations agree), so there the host sees a trapped call,
//! not a returned 2, and must re-provision. No test triggers that branch:
//! panics are not honestly reachable through a valid input, and the one
//! seam input that could panic does so outside the net — recorded as extra
//! work, not provoked here.
#![cfg(feature = "c-abi")]

use uvr::c_abi::{
    CBytes, CId, CInput, CMember, COperationId, UvrReplica, uvr_replica_free,
    uvr_replica_last_refusal, uvr_replica_provision, uvr_replica_step, uvr_string_free,
};
use uvr::configuration::{INIT_SLOT, Member, SystemOperation, Weight};
use uvr::ids::{Ballot, Era, HostId, NodeId, OperationId, Slot, View};
use uvr::journal::{LogEntry, Payload};
use uvr::message::{Body, EraProof, Message};
use uvr::wire::{Header, Pack, Tag};

/// The genesis roster as (system, node, weight): own is the FIRST member, so
/// the replica is `config.primary(view 0)` and the tick below promotes it.
const ROSTER: [(u128, u128, u32); 3] = [(1, 1, 1), (2, 2, 1), (3, 3, 1)];

const OWN: u128 = 1;
/// The primary of view 1: `voters[view mod |voters|]` over the configuration
/// order, index 1 of the roster.
const VIEW_1_PRIMARY: u128 = 2;

/// The roster as the seam's member array.
fn c_members() -> Vec<CMember> {
    ROSTER
        .iter()
        .map(|&(system, node, weight)| CMember {
            system: CId(system.to_be_bytes()),
            node: CId(node.to_be_bytes()),
            weight,
        })
        .collect()
}

/// The same roster as the genesis configuration's own record, byte-for-byte
/// what `uvr_replica_provision` folds into `SystemOperation::Init` — the era
/// proof must name that operation exactly (`era_proof_ok`).
fn genesis_order() -> Vec<Member> {
    ROSTER
        .iter()
        .map(|&(system, node, weight)| Member {
            system: HostId::new(system).expect("the roster's systems are non-zero"),
            node: NodeId(node),
            weight: Weight(weight),
        })
        .collect()
}

/// One provisioned three-member replica, own first in the configuration.
fn provision() -> *mut UvrReplica {
    let members = c_members();
    let mut error = [0u8; 128];
    let handle = unsafe {
        uvr_replica_provision(
            CId(OWN.to_be_bytes()),
            members.as_ptr(),
            members.len(),
            25,
            error.as_mut_ptr().cast(),
            error.len(),
        )
    };
    assert!(!handle.is_null(), "the three-member genesis provisions");
    handle
}

/// A host input of one kind with the given payload bytes.
fn input(kind: u32, payload: &mut [u8]) -> CInput {
    CInput {
        kind,
        tick: 1,
        from: CId([0; 16]),
        operation_id: COperationId { msb: 0, lsb: 0 },
        payload: CBytes {
            data: payload.as_mut_ptr(),
            len: payload.len(),
        },
        slot: 0,
        ballot: 0,
    }
}

/// The contract's first half: a refusal names itself — the accessor is
/// non-NULL with non-empty text — and the text is a fresh string the host
/// releases with `uvr_string_free`.
fn assert_refusal_names_itself(handle: *mut UvrReplica, context: &str) {
    let text = unsafe { uvr_replica_last_refusal(handle) };
    assert!(!text.is_null(), "{context}: the refusal is observable");
    let reason = unsafe { std::ffi::CStr::from_ptr(text) }
        .to_str()
        .expect("a reason is UTF-8");
    assert!(!reason.is_empty(), "{context}: the reason is non-empty");
    unsafe { uvr_string_free(text) };
}

// ---------------------------------------------------------------------------
// Each refusal kind in its own case
// ---------------------------------------------------------------------------

#[test]
fn fresh_replica_reports_no_refusal() {
    // NULL before any step has refused: there is no reason to report.
    let handle = provision();
    assert!(
        unsafe { uvr_replica_last_refusal(handle) }.is_null(),
        "no step has refused, so no reason exists"
    );
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn null_replica_reports_no_refusal() {
    // A NULL replica is unrecordable by contract; the accessor answers NULL.
    assert!(
        unsafe { uvr_replica_last_refusal(std::ptr::null()) }.is_null(),
        "a NULL replica has no state to report"
    );
}

#[test]
fn null_input_records_a_reason() {
    let handle = provision();
    let status = unsafe { uvr_replica_step(handle, std::ptr::null()) };
    assert_eq!(status, 2, "a NULL input is refused");
    assert_refusal_names_itself(handle, "null input");
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn unknown_input_kind_records_a_reason() {
    let handle = provision();
    let mut empty = [];
    let status = unsafe { uvr_replica_step(handle, &input(99, &mut empty)) };
    assert_eq!(status, 2, "an input kind outside the alphabet is refused");
    assert_refusal_names_itself(handle, "unknown input kind");
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn null_payload_with_nonzero_length_records_a_reason() {
    let handle = provision();
    let refused = CInput {
        payload: CBytes {
            data: std::ptr::null_mut(),
            len: 5,
        },
        ..input(1, &mut [])
    };
    let status = unsafe { uvr_replica_step(handle, &refused) };
    assert_eq!(status, 2, "a null payload with a nonzero length is refused");
    assert_refusal_names_itself(handle, "null payload with nonzero length");
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn undecodable_peer_payload_records_a_reason() {
    let handle = provision();
    let mut garbage = *b"not a message";
    let status = unsafe { uvr_replica_step(handle, &input(2, &mut garbage)) };
    assert_eq!(status, 2, "a payload the wire codec refuses is refused");
    assert_refusal_names_itself(handle, "undecodable peer payload");
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn unsupported_reconfigure_operation_records_a_reason() {
    let handle = provision();
    let mut nonsense = *b"nonsense";
    let status = unsafe { uvr_replica_step(handle, &input(7, &mut nonsense)) };
    assert_eq!(
        status, 2,
        "a reconfigure payload outside the alphabet is refused"
    );
    assert_refusal_names_itself(handle, "unsupported reconfigure operation");
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn plan_refusal_records_a_reason() {
    // `UVR_APPLIED` at a slot the walked frontier does not expect:
    // `plan` refuses (step 1 observed this exact path through the seam).
    let handle = provision();
    let mut refused = input(3, &mut []);
    refused.slot = 999;
    let status = unsafe { uvr_replica_step(handle, &refused) };
    assert_eq!(
        status, 2,
        "an unexpected applied slot is refused by the planner"
    );
    assert_refusal_names_itself(handle, "plan refusal");
    unsafe { uvr_replica_free(handle) };
}

/// The publish-refusal case: the view-change path's one deliberate
/// fault-on-peer-input, planner-declared because the breach is visible only
/// against the journal (`src/replica/view_change.rs`,
/// `SuffixCheck::Conflict`).
///
/// The choreography: the fresh replica holds the committed genesis (slots
/// 1-2, era 1, view 0). A `StartView` arrives for view 1 FROM that view's
/// primary, its era proof is the real `Init` at `INIT_SLOT`, its shape ends
/// exactly at the local accepted frontier — and its suffix carries a
/// DIFFERENT entry at committed slot 2. Every pre-check passes, the suffix
/// check finds the conflict, the plan declares `Fault::IllegalTransition`,
/// and `publish` refuses with it: step returns 2 with the refusal recorded.
#[test]
fn publish_refusal_records_a_reason() {
    let handle = provision();
    let conflicting = Message {
        header: Header {
            tag: Tag::StartView,
            view: Ballot::from_parts(Era::new(1), View::new(1)),
            slot: Slot(2),
        },
        body: Body::StartView {
            suffix: vec![LogEntry {
                slot: Slot(2),
                era: Era::new(1),
                payload: Payload::Operation {
                    id: OperationId { msb: 1, lsb: 1 },
                    payload: b"conflicting".to_vec().into_boxed_slice(),
                },
            }],
            accepted: Slot(2),
            committed: Slot(2),
            era_proof: EraProof {
                op: SystemOperation::Init {
                    order: genesis_order(),
                },
                committed_at: INIT_SLOT,
            },
        },
    };
    let mut wire = vec![0u8; conflicting.packed_len()];
    let written = conflicting
        .pack_into(&mut wire)
        .expect("a buffer of exactly packed_len() bytes suffices");
    wire.truncate(written);

    let peer = CInput {
        from: CId(VIEW_1_PRIMARY.to_be_bytes()),
        ..input(2, &mut wire)
    };
    let status = unsafe { uvr_replica_step(handle, &peer) };
    assert_eq!(
        status, 2,
        "a StartView suffix conflicting at a committed slot is refused at publish"
    );
    assert_refusal_names_itself(handle, "publish refusal");
    unsafe { uvr_replica_free(handle) };
}

// ---------------------------------------------------------------------------
// Success clears; the free paths run clean
// ---------------------------------------------------------------------------

#[test]
fn a_successful_step_clears_a_stale_reason() {
    let handle = provision();
    // Refuse first, so there IS a stale reason to clear.
    let mut empty = [];
    let status = unsafe { uvr_replica_step(handle, &input(99, &mut empty)) };
    assert_eq!(status, 2, "the refusal lands first");
    assert_refusal_names_itself(handle, "the pre-success refusal");

    // The tick promotes the genesis primary: a successful step (0) that must
    // leave no reason behind.
    let status = unsafe { uvr_replica_step(handle, &input(0, &mut [])) };
    assert_eq!(status, 0, "the promotion tick succeeds");
    assert!(
        unsafe { uvr_replica_last_refusal(handle) }.is_null(),
        "a stale reason never survives a success"
    );
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn free_paths_run_clean() {
    let handle = provision();
    let mut empty = [];
    let status = unsafe { uvr_replica_step(handle, &input(99, &mut empty)) };
    assert_eq!(status, 2, "the refusal lands first");

    // Every accessor call returns a FRESH string: two live at once, each
    // released exactly once with `uvr_string_free`; NULL is safe to free.
    let first = unsafe { uvr_replica_last_refusal(handle) };
    let second = unsafe { uvr_replica_last_refusal(handle) };
    assert!(!first.is_null() && !second.is_null(), "both reads report");
    unsafe { uvr_string_free(first) };
    unsafe { uvr_string_free(second) };
    unsafe { uvr_string_free(std::ptr::null_mut()) };

    // Free the replica with its effect queue undrained (the promotion tick
    // below enqueues sends): `uvr_replica_free` drains and releases them.
    let status = unsafe { uvr_replica_step(handle, &input(0, &mut [])) };
    assert_eq!(status, 0, "the promotion tick succeeds");
    unsafe { uvr_replica_free(handle) };
}
