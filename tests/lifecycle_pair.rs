//! The marker store preserves an opaque 128-bit identity exactly, refuses a
//! zero or malformed identity, and never derives a replacement from it.

use std::fs;
use std::path::PathBuf;

mod harness;

use harness::{TmpGate, mint_pair};
use uvr::ids::NodeId;
use uvr::lifecycle::{
    BootOutcome, CopyState, LifecycleStore, Marker, RestartClass, RestartDecision, RestartRefusal,
    SuperblockCopies, boot,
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

#[derive(Debug)]
struct CountingStore {
    copies: Option<SuperblockCopies>,
    commits: usize,
    fail_read: bool,
}

impl LifecycleStore for CountingStore {
    type Error = ();

    fn read_copies(&mut self) -> Result<Option<SuperblockCopies>, Self::Error> {
        if self.fail_read {
            return Err(());
        }
        Ok(self.copies)
    }

    fn commit(&mut self, _copies: &SuperblockCopies) -> Result<(), Self::Error> {
        self.commits += 1;
        Ok(())
    }

    fn drain(&mut self) -> Result<(), Self::Error> {
        Ok(())
    }
}

#[test]
fn first_clean_and_crashed_boot_each_perform_zero_commits() {
    let store = CountingStore {
        copies: None,
        commits: 0,
        fail_read: false,
    };
    let session = match boot(store).expect("first boot classifies blank markers") {
        BootOutcome::First(first) => first.start(NodeId(91)),
        _ => panic!("blank markers classify first"),
    };
    assert_eq!(session.store().commits, 0, "first boot performs no commit");

    let store = CountingStore {
        copies: Some(copies(NodeId(17), Marker::Stopped)),
        commits: 0,
        fail_read: false,
    };
    let (session, vouched) = match boot(store).expect("clean boot classifies stopped markers") {
        BootOutcome::Clean(clean) => clean.start(),
        _ => panic!("stopped markers classify clean"),
    };
    assert_eq!(session.store().commits, 0, "clean boot performs no commit");
    assert_eq!(
        vouched.identity(),
        NodeId(17),
        "the saved identity continues"
    );

    let store = CountingStore {
        copies: Some(copies(NodeId(17), Marker::Resuming)),
        commits: 0,
        fail_read: false,
    };
    match boot(store).expect("crashed boot classifies running markers") {
        BootOutcome::Crashed(crashed) => {
            let (session, pair) = crashed
                .start(NodeId(91))
                .expect("the host supplies a fresh identity");
            assert_eq!(
                session.store().commits,
                0,
                "crashed boot performs no commit"
            );
            assert_eq!(pair.old, NodeId(17));
            assert_eq!(pair.new, NodeId(91));
        }
        _ => panic!("running markers classify crashed"),
    }
}

#[test]
fn a_failed_marker_read_still_refuses_boot() {
    let store = CountingStore {
        copies: None,
        commits: 0,
        fail_read: true,
    };
    let error = match boot(store) {
        Err((store, error)) => (store, error),
        Ok(_) => panic!("a failed read must refuse boot"),
    };
    assert_eq!(error.1, uvr::lifecycle::BootError::Store(()));
    assert_eq!(error.0.commits, 0, "a refused read performs no commit");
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
    assert!(
        raw.starts_with("gate\n"),
        "the format stamp remains: {raw:?}"
    );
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
    fs::write(dir.join("copy0"), "gate\n0\nStopped\n").expect("write");
    let refusal = gate.read_copies().expect_err("zero is no identity");
    assert!(refusal.to_string().contains("corrupt"), "{refusal}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn unrecognised_marker_refuses() {
    let dir = gate_dir("old");
    let mut gate = TmpGate::open(dir.clone()).expect("the gate opens");
    fs::write(dir.join("copy0"), "123\nStopped\n").expect("write");
    let refusal = gate
        .read_copies()
        .expect_err("an unrecognised stamp refuses");
    assert!(refusal.to_string().contains("unrecognised"), "{refusal}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn clean_stop_continues_and_each_dirty_boot_uses_a_host_supplied_identity() {
    let (_, life) = mint_pair();
    let (_, first) = mint_pair();
    let (_, second) = mint_pair();
    assert_ne!(life, first, "the first replacement is fresh");
    assert_ne!(first, second, "the second replacement is fresh");
    let mut marker_set = copies(life, Marker::Joining);
    marker_set = marker_set.begin_stop();
    marker_set = marker_set.finish_stop();
    let (decision, unchanged) = marker_set.restart(first).expect("clean restart");
    assert_eq!(decision, RestartDecision::Continue { identity: life });
    assert_eq!(unchanged, marker_set, "clean boot writes no marker");
    let crashed = copies(life, Marker::Resuming);
    let (decision, unchanged) = crashed.restart(first).expect("first dirty boot");
    assert_eq!(
        decision,
        RestartDecision::Bump {
            old: life,
            new: first
        }
    );
    assert_eq!(unchanged, crashed, "dirty boot writes no marker");
    let crashed = copies(first, Marker::Resuming);
    let (decision, unchanged) = crashed.restart(second).expect("second dirty boot");
    assert_eq!(
        decision,
        RestartDecision::Bump {
            old: first,
            new: second
        }
    );
    assert_eq!(unchanged, crashed, "dirty boot writes no marker");
    let stopped = unchanged.finish_stop();
    let (decision, continued) = stopped.restart(second).expect("clean restart");
    assert_eq!(decision, RestartDecision::Continue { identity: first });
    assert_eq!(continued, stopped, "clean boot writes no marker");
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
        marker: Marker::Resuming,
    };
    assert_eq!(torn.restart(NodeId(8)), Err(RestartRefusal::QuorumLost));
    assert_eq!(
        copies(NodeId(0), Marker::Stopping).restart(NodeId(8)),
        Err(RestartRefusal::QuorumLost)
    );
}

#[test]
fn classification_reads_the_highest_identity_working_cohort() {
    let (_, first) = mint_pair();
    let (_, second) = mint_pair();
    let (low, high) = if first < second {
        (first, second)
    } else {
        (second, first)
    };
    let mut set = copies(low, Marker::Resuming);
    set.copies[2] = CopyState {
        identity: high,
        marker: Marker::Resuming,
    };
    set.copies[3] = CopyState {
        identity: high,
        marker: Marker::Resuming,
    };
    assert_eq!(set.classify(), Some((RestartClass::NotStopped, high)));
}
