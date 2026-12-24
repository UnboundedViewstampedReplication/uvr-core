//! Differential shadow for the proved Rattle core.
//!
//! The Maelstrom host publishes through its ordinary planner, then drives the
//! Rattle state to the same observable progress. A Rattle refusal is a failed
//! differential check, never a path around the protocol guard.

#![allow(unsafe_code)]

use std::alloc::{Layout, alloc, dealloc};

use super::Node;
use crate::ids::Slot;
use crate::journal::{Journal, JournalView, LogEntry};
use crate::replica::PlanRefusal;
use crate::wire::Pack;

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct CBallot {
    era: u32,
    view: u32,
}

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct CEntry {
    slot: u64,
    at: CBallot,
    value: u64,
}

#[repr(C)]
struct CMember {
    id: u64,
    weight: u64,
}

unsafe extern "C" {
    fn uvr_replica_size() -> usize;
    fn uvr_replica_align() -> usize;
    fn uvr_genesis(state: *mut u8);
    fn uvr_clear(state: *mut u8);
    fn uvr_prepare(
        state: *mut u8,
        input: *const u8,
        input_len: usize,
        reply: *mut u8,
        reply_len: usize,
    ) -> usize;
    fn uvr_accept(
        state: *mut u8,
        input: *const u8,
        input_len: usize,
        reply: *mut u8,
        reply_len: usize,
    ) -> usize;
    fn uvr_commit(
        state: *mut u8,
        input: *const u8,
        input_len: usize,
        members: *const CMember,
        member_count: usize,
        votes: *const u64,
        vote_count: usize,
        reply: *mut u8,
        reply_len: usize,
    ) -> usize;
    fn uvr_apply(
        state: *mut u8,
        input: *const u8,
        input_len: usize,
        reply: *mut u8,
        reply_len: usize,
    ) -> usize;
    fn uvr_transfer(
        state: *mut u8,
        source: *const CEntry,
        source_len: usize,
        reply: *mut u8,
        reply_len: usize,
    ) -> usize;
}

pub struct RattleReplica {
    state: *mut u8,
    layout: Layout,
    entries: Vec<CEntry>,
    promised: CBallot,
    committed: u64,
    applied: u64,
}

unsafe impl Send for RattleReplica {}

impl Drop for RattleReplica {
    fn drop(&mut self) {
        unsafe {
            uvr_clear(self.state);
            dealloc(self.state, self.layout);
        }
    }
}

fn value(entry: &LogEntry) -> u64 {
    let mut bytes = vec![0; entry.packed_len()];
    entry.pack_into(&mut bytes).expect("packed journal entry");
    bytes.iter().fold(0xcbf29ce484222325, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3)
    })
}

impl RattleReplica {
    pub fn new() -> Result<Self, PlanRefusal> {
        unsafe {
            let layout = Layout::from_size_align(uvr_replica_size(), uvr_replica_align())
                .map_err(|_| PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))?;
            let state = alloc(layout);
            if state.is_null() {
                return Err(PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition));
            }
            uvr_genesis(state);
            Ok(Self {
                state,
                layout,
                entries: Vec::new(),
                promised: CBallot { era: 0, view: 0 },
                committed: 0,
                applied: 0,
            })
        }
    }

    fn prepare(&mut self, era: u32, view: u32) -> Result<(), PlanRefusal> {
        if era == 0 && view == 0 {
            return Ok(());
        }
        let ballot = CBallot { era, view };
        if ballot == self.promised {
            return Ok(());
        }
        let input = [era.to_le_bytes(), view.to_le_bytes()].concat();
        let mut reply = [0u8; 1];
        let written = unsafe {
            uvr_prepare(
                self.state,
                input.as_ptr(),
                input.len(),
                reply.as_mut_ptr(),
                1,
            )
        };
        if written == 1 && reply[0] == 1 {
            self.promised = ballot;
            Ok(())
        } else {
            Err(PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))
        }
    }

    fn accept(&mut self, entry: CEntry) -> Result<(), PlanRefusal> {
        let input = [
            entry.slot.to_le_bytes().as_slice(),
            entry.at.era.to_le_bytes().as_slice(),
            entry.at.view.to_le_bytes().as_slice(),
            entry.value.to_le_bytes().as_slice(),
        ]
        .concat();
        let mut reply = [0u8; 1];
        let written = unsafe {
            uvr_accept(
                self.state,
                input.as_ptr(),
                input.len(),
                reply.as_mut_ptr(),
                1,
            )
        };
        if written == 1 && reply[0] == 1 {
            Ok(())
        } else {
            Err(PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))
        }
    }

    fn transfer(&mut self, entries: &[CEntry]) -> Result<(), PlanRefusal> {
        let mut reply = [0u8; 1];
        let written = unsafe {
            uvr_transfer(
                self.state,
                entries.as_ptr(),
                entries.len(),
                reply.as_mut_ptr(),
                1,
            )
        };
        if written == 1 && reply[0] == 1 {
            Ok(())
        } else {
            Err(PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))
        }
    }

    fn commit(&mut self, slot: u64) -> Result<(), PlanRefusal> {
        let input = slot.to_le_bytes();
        let member = CMember { id: 1, weight: 1 };
        let votes = [1u64];
        let mut reply = [0u8; 1];
        let written = unsafe {
            uvr_commit(
                self.state,
                input.as_ptr(),
                input.len(),
                &member,
                1,
                votes.as_ptr(),
                1,
                reply.as_mut_ptr(),
                1,
            )
        };
        if written == 1 && reply[0] == 1 {
            Ok(())
        } else {
            Err(PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))
        }
    }

    fn apply(&mut self, slot: u64) -> Result<(), PlanRefusal> {
        let input = slot.to_le_bytes();
        let mut reply = [0u8; 1];
        let written = unsafe {
            uvr_apply(
                self.state,
                input.as_ptr(),
                input.len(),
                reply.as_mut_ptr(),
                1,
            )
        };
        if written == 1 && reply[0] == 1 {
            Ok(())
        } else {
            Err(PlanRefusal::Faulted(crate::ids::Fault::IllegalTransition))
        }
    }

    pub fn sync(&mut self, core: &Node) -> Result<(), PlanRefusal> {
        let snapshot = core.progress().to_snapshot();
        self.prepare(snapshot.era, snapshot.view).map_err(|error| {
            eprintln!("rattle differential: prepare refused");
            error
        })?;
        let journal = core.journal();
        let view = journal.view();
        let entries = (1..=view.accepted().unwrap_or(Slot::NONE).0)
            .filter_map(|slot| view.get(Slot(slot)).cloned())
            .map(|entry| {
                let value = value(&entry);
                let at = self
                    .entries
                    .get(entry.slot.0 as usize - 1)
                    .filter(|previous| previous.value == value)
                    .map(|previous| previous.at)
                    .unwrap_or(CBallot {
                        era: snapshot.era,
                        view: snapshot.view,
                    });
                CEntry {
                    slot: entry.slot.0,
                    at,
                    value,
                }
            })
            .collect::<Vec<_>>();
        let prefix = entries.len() >= self.entries.len()
            && entries
                .iter()
                .zip(&self.entries)
                .all(|(left, right)| left.slot == right.slot && left.value == right.value);
        if prefix {
            for entry in entries.iter().skip(self.entries.len()) {
                self.accept(*entry).map_err(|error| {
                    eprintln!("rattle differential: accept refused at {}", entry.slot);
                    error
                })?;
            }
        } else {
            self.transfer(&entries).map_err(|error| {
                eprintln!("rattle differential: transfer refused");
                error
            })?;
        }
        self.entries = entries;
        while self.committed < snapshot.committed {
            self.commit(self.committed + 1).map_err(|error| {
                eprintln!(
                    "rattle differential: commit refused at {}",
                    self.committed + 1
                );
                error
            })?;
            self.committed += 1;
        }
        while self.applied < snapshot.applied {
            self.apply(self.applied + 1).map_err(|error| {
                eprintln!("rattle differential: apply refused at {}", self.applied + 1);
                error
            })?;
            self.applied += 1;
        }
        Ok(())
    }
}
