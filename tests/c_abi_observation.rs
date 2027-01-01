//! The configuration observation over the replica seam's public C ABI
//! (`include/uvr.h`): `uvr_replica_config_json` belongs to the host C ABI
//! build, so the documented `cargo build --features c-abi` host reads the
//! configuration history its membership replies echo
//! (`docs/uvr-durability-model.md` §8.7.1) without a second feature.
//!
//! The blanket, black box through the exported item exactly as
//! `tests/c_abi_refusals.rs` reaches the seam. The assertions name the keys
//! the Python host reads (`scripts/lin_kv_host.py`, `config_view`): each
//! record's `era` and `members`, each member's `system`, `node` and `weight`.
#![cfg(feature = "c-abi")]

use uvr::c_abi::{
    CId, CMember, UvrReplica, uvr_replica_config_json, uvr_replica_free, uvr_replica_provision,
    uvr_string_free,
};

/// The genesis roster as (system, node, weight): own is the FIRST member,
/// so the replica is `config.primary(view 0)` — the roster the observation
/// must echo back.
const ROSTER: [(u128, u128, u32); 3] = [(1, 1, 1), (2, 2, 1), (3, 3, 1)];

/// One provisioned three-member replica, own first in the configuration.
fn provision() -> *mut UvrReplica {
    let members: Vec<CMember> = ROSTER
        .iter()
        .map(|&(system, node, weight)| CMember {
            system: CId(system.to_be_bytes()),
            node: CId(node.to_be_bytes()),
            weight,
        })
        .collect();
    let mut error = [0u8; 128];
    let handle = unsafe {
        uvr_replica_provision(
            CId(1u128.to_be_bytes()),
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

/// The observation as its JSON text: a fresh C string, UTF-8, released with
/// `uvr_string_free`.
fn observation(handle: *const UvrReplica) -> String {
    let text = unsafe { uvr_replica_config_json(handle) };
    assert!(!text.is_null(), "a provisioned replica has a configuration");
    let json = unsafe { std::ffi::CStr::from_ptr(text) }
        .to_str()
        .expect("the observation is UTF-8")
        .to_string();
    unsafe { uvr_string_free(text) };
    json
}

#[test]
fn the_host_c_abi_build_carries_the_configuration_observation() {
    let handle = provision();
    let observed: serde_json::Value =
        serde_json::from_str(&observation(handle)).expect("the observation is JSON");

    let era = observed
        .get("era")
        .and_then(serde_json::Value::as_u64)
        .expect("the current era is a JSON integer");
    let records = observed
        .get("records")
        .and_then(serde_json::Value::as_array)
        .expect("the history is a JSON array");
    assert!(!records.is_empty(), "the genesis configuration is recorded");

    // The serving record — the last of the ascending history — is the one
    // the host echoes in every membership reply, so it must name the roster
    // provision folded in, in configuration order.
    let serving = records.last().expect("the history is not empty");
    assert_eq!(
        serving.get("era").and_then(serde_json::Value::as_u64),
        Some(era),
        "the last record is the current era"
    );
    assert!(
        serving
            .get("established_by")
            .is_some_and(|by| by.is_number()),
        "the record names the operation that established it"
    );
    let members = serving
        .get("members")
        .and_then(serde_json::Value::as_array)
        .expect("the record carries its members");
    let echoed: Vec<(u128, u128, u32)> = members
        .iter()
        .map(|member| {
            // The identities are decimal strings, so a 128-bit value never
            // rides a JSON number: the host reads them with `int(...)`.
            let identity = |key: &str| {
                member
                    .get(key)
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or_else(|| panic!("the member's {key} is a decimal string"))
                    .parse::<u128>()
                    .unwrap_or_else(|_| panic!("the member's {key} is a decimal identity"))
            };
            let weight = member
                .get("weight")
                .and_then(serde_json::Value::as_u64)
                .expect("the member's weight is a JSON integer");
            (identity("system"), identity("node"), weight as u32)
        })
        .collect();
    assert_eq!(
        echoed,
        ROSTER.to_vec(),
        "the serving record echoes the provisioned roster in configuration order"
    );
    unsafe { uvr_replica_free(handle) };
}

#[test]
fn the_observation_is_a_fresh_string_and_null_safe_at_the_edges() {
    // Two live at once, each released exactly once with `uvr_string_free`,
    // and NULL answers where no replica exists — the string-free law of
    // `include/uvr.h`.
    let handle = provision();
    let first = unsafe { uvr_replica_config_json(handle) };
    let second = unsafe { uvr_replica_config_json(handle) };
    assert!(!first.is_null() && !second.is_null(), "both reads report");
    unsafe { uvr_string_free(first) };
    unsafe { uvr_string_free(second) };

    assert!(
        unsafe { uvr_replica_config_json(std::ptr::null()) }.is_null(),
        "a NULL replica has no configuration to report"
    );
    unsafe { uvr_string_free(std::ptr::null_mut()) };
    unsafe { uvr_replica_free(handle) };
}
