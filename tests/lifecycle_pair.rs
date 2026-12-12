//! The marker store preserves an opaque 128-bit identity exactly, refuses a
//! zero or malformed identity, and never derives a replacement from it.

use std::fs;
use std::path::PathBuf;

mod harness;

use harness::{TmpGate, mint_pair};
use uvr::ids::NodeId;
use uvr::lifecycle::{
    CopyState, LifecycleStore, Marker, RestartClass, RestartDecision, RestartRefusal,
    SuperblockCopies,
};

fn gate_dir(tag: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "uvr-lifecycle-identity-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0)
    ))
}

fn copies(identity: NodeId, marker: Marker) -> SuperblockCopies {
    SuperblockCopies {
        copies: core::array::from_fn(|_| CopyState { identity, marker }),
    }
}

#[test]
fn identity_survives_the_marker_write_and_read_exactly() {
    let (_, id) = mint_pair();
    let dir = gate_dir("survives");
    let mut gate = TmpGate::open(dir.clone()).expect("the gate opens");
    gate.commit(&copies(id, Marker::Joining))
        .expect("the identity commits");
    let read = gate
        .read_copies()
        .expect("the identity reads back")
        .expect("copies");
    assert!(read.copies.iter().all(|copy| copy.identity == id));
    let raw = fs::read_to_string(dir.join("copy0")).expect("the raw file reads");
    assert!(raw.starts_with("v1\n"), "the format stamp remains: {raw:?}");
    assert!(
        raw.contains(&id.0.to_string()),
        "the raw identity is exact: {raw:?}"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn zero_identity_under_a_real_marker_refuses() {
    let dir = gate_dir("zero");
    let mut gate = TmpGate::open(dir.clone()).expect("the gate opens");
    fs::write(dir.join("copy0"), "v1\n0\nStopped\n").expect("write");
    let refusal = gate.read_copies().expect_err("zero is no identity");
    assert!(refusal.to_string().contains("corrupt"), "{refusal}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn old_format_marker_refuses_as_incompatible() {
    let dir = gate_dir("old");
    let mut gate = TmpGate::open(dir.clone()).expect("the gate opens");
    fs::write(dir.join("copy0"), "123\nStopped\n").expect("write");
    let refusal = gate.read_copies().expect_err("old format is incompatible");
    assert!(refusal.to_string().contains("incompatible"), "{refusal}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn clean_stop_continues_and_each_dirty_boot_uses_a_host_supplied_identity() {
    let (_, life) = mint_pair();
    let first = NodeId(life.0 ^ 0x8000_0000_0000_0000_0000_0000_0000_0001);
    let second = NodeId(life.0 ^ 0x4000_0000_0000_0000_0000_0000_0000_0001);
    let mut marker_set = copies(life, Marker::Joining);
    marker_set = marker_set.begin_stop();
    marker_set = marker_set.finish_stop();
    let (decision, written) = marker_set.restart(first).expect("clean restart");
    assert_eq!(decision, RestartDecision::Continue { identity: life });
    assert_eq!(written.copies[0].identity, life);
    let (decision, written) = written.restart(first).expect("first dirty boot");
    assert_eq!(
        decision,
        RestartDecision::Bump {
            old: life,
            new: first
        }
    );
    assert_eq!(written.copies[0].identity, first);
    let (decision, written) = written.restart(second).expect("second dirty boot");
    assert_eq!(
        decision,
        RestartDecision::Bump {
            old: first,
            new: second
        }
    );
    assert_eq!(written.copies[0].identity, second);
    let stopped = written.finish_stop();
    let (decision, continued) = stopped.restart(second).expect("clean restart");
    assert_eq!(decision, RestartDecision::Continue { identity: second });
    assert_eq!(continued.copies[0].identity, second);
}

#[test]
fn a_replacement_must_be_non_zero_and_distinct() {
    let old = NodeId(7);
    let stored = copies(old, Marker::Joining);
    assert_eq!(
        stored.restart(NodeId(0)).err(),
        Some(RestartRefusal::InvalidReplacement(NodeId(0)))
    );
    assert_eq!(
        stored.restart(old).err(),
        Some(RestartRefusal::InvalidReplacement(old))
    );
}

#[test]
fn blank_or_single_copy_cohorts_read_as_lost() {
    let (_, life) = mint_pair();
    let mut torn = copies(NodeId(0), Marker::Stopping);
    torn.copies[0] = CopyState {
        identity: life,
        marker: Marker::Restarting,
    };
    assert_eq!(torn.restart(NodeId(8)), Err(RestartRefusal::QuorumLost));
    assert_eq!(
        copies(NodeId(0), Marker::Stopping).restart(NodeId(8)),
        Err(RestartRefusal::QuorumLost)
    );
}

#[test]
fn classification_reads_the_first_working_cohort_not_an_identity_order() {
    let (_, first) = mint_pair();
    let (_, second) = mint_pair();
    let mut set = copies(first, Marker::Restarting);
    set.copies[2] = CopyState {
        identity: second,
        marker: Marker::Restarting,
    };
    set.copies[3] = CopyState {
        identity: second,
        marker: Marker::Restarting,
    };
    assert_eq!(set.classify(), Some((RestartClass::NotStopped, first)));
}
