//! The host-memory seam's C ABI over its public functions, with raw buffers
//! (`include/uvr.h`, "Host memory and layout"). The module is `wasm_seam`
//! and the gate below is `c-abi`: the header declares these functions for
//! every build of the ABI, the browser's and a native host's alike. The
//! layout record is checked against the host's own declarations below —
//! mirror structs computed independently of the crate's Rust types, exactly
//! as `browser/web/marshaller.mjs` holds them for JavaScript — so the
//! header's law and the seam's `size_of`/`offset_of!` source cannot drift
//! apart unnoticed.
#![cfg(feature = "c-abi")]

use std::mem::{offset_of, size_of};

use uvr::c_abi::{
    CId, CMember, UvrReplica, uvr_replica_free, uvr_replica_own, uvr_replica_provision,
};
use uvr::wasm_seam::{uvr_abi_layout, uvr_alloc, uvr_free};

/// The host's `uvr_id`: one 128-bit identity in network byte order.
#[repr(C)]
struct HId {
    bytes: [u8; 16],
}

/// The host's `uvr_operation_id`.
#[repr(C)]
struct HOperationId {
    msb: u64,
    lsb: u64,
}

/// The host's `uvr_bytes`.
#[repr(C)]
struct HBytes {
    data: *mut u8,
    len: usize,
}

/// The host's `uvr_member`.
#[repr(C)]
struct HMember {
    system: HId,
    node: HId,
    weight: u32,
}

/// The host's `uvr_input`.
#[repr(C)]
struct HInput {
    kind: u32,
    tick: u64,
    from: HId,
    operation_id: HOperationId,
    payload: HBytes,
    slot: u64,
    ballot: u64,
}

/// The host's `uvr_effect`.
#[repr(C)]
struct HEffect {
    kind: u32,
    to: HId,
    message: HBytes,
    slot: u64,
    operation_id: HOperationId,
    payload: HBytes,
}

/// The host's expected layout record: the documented word order
/// (`include/uvr.h`, "Host memory and layout"), computed from the host's own
/// declarations alone.
fn host_layout_words() -> [u32; 25] {
    [
        1,
        size_of::<HId>() as u32,
        size_of::<HOperationId>() as u32,
        size_of::<HBytes>() as u32,
        offset_of!(HBytes, data) as u32,
        offset_of!(HBytes, len) as u32,
        size_of::<HMember>() as u32,
        offset_of!(HMember, system) as u32,
        offset_of!(HMember, node) as u32,
        offset_of!(HMember, weight) as u32,
        size_of::<HInput>() as u32,
        offset_of!(HInput, kind) as u32,
        offset_of!(HInput, tick) as u32,
        offset_of!(HInput, from) as u32,
        offset_of!(HInput, operation_id) as u32,
        offset_of!(HInput, payload) as u32,
        offset_of!(HInput, slot) as u32,
        offset_of!(HInput, ballot) as u32,
        size_of::<HEffect>() as u32,
        offset_of!(HEffect, kind) as u32,
        offset_of!(HEffect, to) as u32,
        offset_of!(HEffect, message) as u32,
        offset_of!(HEffect, slot) as u32,
        offset_of!(HEffect, operation_id) as u32,
        offset_of!(HEffect, payload) as u32,
    ]
}

#[test]
fn alloc_round_trips_and_free_is_null_safe() {
    let len = 64;
    let ptr = unsafe { uvr_alloc(len) };
    assert!(!ptr.is_null(), "uvr_alloc returns a buffer");
    let fresh = unsafe { std::slice::from_raw_parts(ptr, len) };
    assert!(
        fresh.iter().all(|byte| *byte == 0),
        "the buffer arrives zeroed"
    );
    let pattern: Vec<u8> = (0..len).map(|index| (index * 7 + 3) as u8).collect();
    unsafe { std::ptr::copy_nonoverlapping(pattern.as_ptr(), ptr, len) };
    let readback = unsafe { std::slice::from_raw_parts(ptr, len) };
    assert_eq!(readback, pattern.as_slice(), "the pattern reads back");
    unsafe { uvr_free(ptr, len) };
    unsafe { uvr_free(std::ptr::null_mut(), 0) };
    unsafe { uvr_free(std::ptr::null_mut(), 4096) };
    let empty = unsafe { uvr_alloc(0) };
    unsafe { uvr_free(empty, 0) };
}

#[test]
fn abi_layout_matches_the_host_declarations_word_for_word() {
    let expected = host_layout_words();
    let mut record = [0u32; 25];
    let written = unsafe { uvr_abi_layout(record.as_mut_ptr(), record.len()) };
    assert_eq!(written, 25, "the record's own word count comes back");
    for (index, (want, got)) in expected.iter().zip(record.iter()).enumerate() {
        assert_eq!(want, got, "layout word {index} disagrees");
    }
    // The TOO_SMALL convention (`docs/solver-c-abi.md`): a short count
    // writes nothing and returns the count needed.
    let mut untouched = [0xaaaa_aaaau32; 25];
    let needed = unsafe { uvr_abi_layout(untouched.as_mut_ptr(), 24) };
    assert_eq!(needed, 25, "a short count reports the count needed");
    assert!(
        untouched.iter().all(|word| *word == 0xaaaa_aaaa),
        "a short count writes nothing"
    );
}

#[test]
fn abi_layout_with_a_null_out_writes_nothing() {
    // A null `out` writes nothing whatever `count` says — `uvr_abi_layout`'s
    // own documented contract (`src/wasm-seam.rs`: "A null `out` writes
    // nothing"). The case is sharp at count 25: a full count covers the
    // record, so only the null rule stops the write, and a write through the
    // null pointer would fault this binary — surviving with the word count
    // back is the proof that no word was written. Coverage guard over
    // documented behaviour, not a reproduction claim.
    let needed = unsafe { uvr_abi_layout(std::ptr::null_mut(), 25) };
    assert_eq!(needed, 25, "a null out reports the record's word count");
}

#[test]
fn provision_reports_its_own_identity_and_frees() {
    // The Rust twin of `make replica-self-check`: one roster entry, the
    // provisioned identity reported back by the replica itself.
    let roster = [CMember {
        system: CId(1u128.to_be_bytes()),
        node: CId(1u128.to_be_bytes()),
        weight: 1,
    }];
    let mut error = [0u8; 128];
    let handle: *mut UvrReplica = unsafe {
        uvr_replica_provision(
            CId(1u128.to_be_bytes()),
            roster.as_ptr(),
            roster.len(),
            25,
            error.as_mut_ptr().cast(),
            error.len(),
        )
    };
    assert!(
        !handle.is_null(),
        "provisioning one replica returns a handle"
    );
    let own = unsafe { uvr_replica_own(handle) };
    assert_eq!(
        u128::from_be_bytes(own.0),
        1,
        "the replica reports its provisioned identity"
    );
    unsafe { uvr_replica_free(handle) };
}
