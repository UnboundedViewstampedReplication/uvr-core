//! The Maelstrom bench host's state file: the durable evidence a restart
//! reopens under (`docs/uvr-protocols.md`, the reincarnation chapter §2).
//!
//! It persists one node's durable state in one file: two alternating
//! checksummed header slots carrying the four boot-fence marker copies,
//! genesis roster and progress record, followed by an append-only journal
//! region framed with the core's own wire codec. Commits append and fsync
//! journal entries before writing and fsyncing the inactive header slot
//! (`docs/uvr-durability-model.md` §7 and §12; `docs/uvr-io-obligations.md`,
//! the boot-gate chapter §2 and §3).
//!
//! The file format is bench-internal (format 5) with no cross-version
//! compatibility. View-change installs replace only the uncommitted tail
//! above the committed frontier (`docs/uvr-durability-model.md` §9.1 and
//! §9.2); a torn slot falls back to the other slot, and malformed storage is
//! a named refusal (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
//! The bench never reclaims the journal (`docs/architecture.md` S1).
//!
//! See `paper/paper.tex` for the protocol and `docs/uvr-durability-model.md`
//! §4 for the logical journal contract.

use std::fs::File;
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use crate::ids::NodeId;
use crate::ids::{Ballot, Era, Fault, Slot, View};
use crate::journal::{JournalView, LogEntry};
use crate::lifecycle::{Marker, SuperblockCopies};
use crate::progress::Status;
use crate::replica::PersistedProgress;
use crate::wire::{Pack, Unpack};

/// File magic, as a big-endian word. A slot not opening with it is not
/// a committed header.
const MAGIC: u32 = u32::from_be_bytes(*b"UVRS");
/// Format byte. Bench-internal: an unknown format is a refusal,
/// not a compatibility surface.
const FORMAT: u32 = 5;

/// Marker words, stated as a table so reordering this source cannot
/// renumber the file (`docs/uvr-io-obligations.md`, the boot-gate chapter
/// §2 and §3). The four states follow [`crate::lifecycle::Marker`]'s
/// declaration order.
const MARKER_STOPPING: u8 = 0;
const MARKER_STOPPED: u8 = 1;
const MARKER_RESUMING: u8 = 2;
const MARKER_JOINING: u8 = 3;

/// Fault-word table, same discipline. `0` is "no fault"; the variants are
/// numbered in [`crate::ids::Fault`] declaration order
/// (`docs/uvr-durability-model.md` §5).
const FAULT_NONE: u8 = 0;

/// The fixed roster area inside a slot: a `u32` count then each name as a
/// `u32`-prefixed opaque. A roster whose framed size does not fit is refused
/// at creation (`docs/uvr-durability-model.md` §8.7.2;
/// `docs/uvr-io-obligations.md`, the boot-gate chapter §5).
const ROSTER_AREA: usize = 4096;

// Slot field offsets, stated once so encode and decode cannot drift.
const AT_SEQ: usize = 8;
const AT_COPIES: usize = AT_SEQ + 8;
const AT_ROSTER: usize = AT_COPIES + 4 * 17;
const AT_CURRENT: usize = AT_ROSTER + ROSTER_AREA;
const AT_RETAINED: usize = AT_CURRENT + 8;
const AT_STATUS: usize = AT_RETAINED + 8;
const AT_ACCEPTED: usize = AT_STATUS + 4;
const AT_COMMITTED: usize = AT_ACCEPTED + 8;
const AT_APPLIED: usize = AT_COMMITTED + 8;
const AT_CHECKPOINT: usize = AT_APPLIED + 8;
const AT_REVISION: usize = AT_CHECKPOINT + 8;
const AT_FAULT: usize = AT_REVISION + 8;
const AT_BASE: usize = AT_FAULT + 1;
const AT_COUNT: usize = AT_BASE + 8;
const AT_BYTES: usize = AT_COUNT + 8;
const AT_CHECKSUM: usize = AT_BYTES + 8;
/// One header slot's exact size.
const HEADER_SIZE: usize = AT_CHECKSUM + 8;
/// Where the journal region starts: past both slots.
const ENTRIES_BASE: u64 = 2 * HEADER_SIZE as u64;

/// One node's persistence home: the state file path and, once armed, the
/// open file plus the durable mirror (`docs/uvr-io-obligations.md`, the
/// boot-gate chapter §2 and §3; `docs/uvr-durability-model.md` §7).
pub struct Store {
    path: PathBuf,
    /// The armed mirror: `None` until a successful `load` (reopen) or
    /// `create` (first life) (`docs/uvr-io-obligations.md`, the boot-gate
    /// chapter §2).
    log: Option<LogFile>,
}

/// The open state file and the in-memory mirror of its committed content
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2).
struct LogFile {
    /// Opened read-write without append mode: commits seek to the inactive
    /// slot and the journal cursor (`docs/uvr-durability-model.md` §7).
    file: File,
    /// Which slot the last commit landed in.
    side: Side,
    /// The active slot's sequence number: one per commit, monotone.
    seq: u64,
    /// The genesis roster, fixed at creation; every commit re-records it and
    /// a reopen refuses a different roster (`docs/uvr-durability-model.md`
    /// §8.7.2; `docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    roster: Vec<String>,
    /// The first durable entry's slot: the retained window's base. The bench
    /// never reclaims it (`docs/architecture.md` S1;
    /// `docs/uvr-durability-model.md` §4).
    base: Slot,
    /// Per durable entry, oldest first: byte offset from the journal region
    /// base, framed length and digest (`docs/uvr-durability-model.md` §4).
    entries: Vec<DurableEntry>,
    /// The active slot's `entries_bytes`: where the next append writes.
    bytes: u64,
}

/// One durable entry's mirror record.
struct DurableEntry {
    offset: u64,
    len: u32,
    digest: u64,
}

/// The alternating header slots.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Side {
    A,
    B,
}

impl Side {
    /// The slot's byte offset in the file.
    fn at(self) -> u64 {
        match self {
            Side::A => 0,
            Side::B => HEADER_SIZE as u64,
        }
    }

    /// The other slot.
    fn flip(self) -> Side {
        match self {
            Side::A => Side::B,
            Side::B => Side::A,
        }
    }
}

impl Store {
    /// The per-node file path under `dir`, keyed by the node's Maelstrom id.
    ///
    /// # Errors
    ///
    /// The directory could not be created or the persistence home is
    /// unusable; the node must not claim durability it cannot deliver
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3;
    /// `docs/uvr-durability-model.md` §7).
    pub fn open(dir: &Path, node: &str) -> io::Result<Store> {
        std::fs::create_dir_all(dir)?;
        Ok(Store {
            path: dir.join(format!("{node}.uvr-state")),
            log: None,
        })
    }

    /// Whether a life has armed the mirror: `load` returned a state or
    /// `create` built the first one. Volatile mode never arms it
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3;
    /// `docs/uvr-durability-model.md` §7).
    pub fn armed(&self) -> bool {
        self.log.is_some()
    }

    /// Reads the node's state file: the valid slot with the higher sequence
    /// number, then its counted entry prefix, and arms the mirror for later
    /// commits (`docs/uvr-io-obligations.md`, the boot-gate chapter §2);
    /// decode failures are a named refusal (`docs/uvr-io-obligations.md`,
    /// the boot-gate chapter §3).
    ///
    /// # Errors
    ///
    /// `StoreError::Absent` when there is no file (first life);
    /// `StoreError::Corrupt` for every other reason.
    pub fn load(&mut self) -> Result<NodeState, StoreError> {
        let bytes = match std::fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Err(StoreError::Absent);
            }
            Err(error) => return Err(StoreError::Corrupt(format!("unreadable: {error}"))),
        };
        if bytes.len() < 2 * HEADER_SIZE {
            return Err(StoreError::Corrupt(
                "the file is shorter than its header pair".into(),
            ));
        }
        let slot_a = SlotBytes::decode(&bytes[..HEADER_SIZE]);
        let slot_b = SlotBytes::decode(&bytes[HEADER_SIZE..2 * HEADER_SIZE]);
        let (slot, side) = match (slot_a, slot_b) {
            (Some(a), Some(b)) => {
                if a.seq >= b.seq {
                    (a, Side::A)
                } else {
                    (b, Side::B)
                }
            }
            (Some(a), None) => (a, Side::A),
            (None, Some(b)) => (b, Side::B),
            (None, None) => {
                return Err(StoreError::Corrupt("no slot vouches for itself".into()));
            }
        };
        let end = ENTRIES_BASE
            .checked_add(slot.bytes)
            .ok_or_else(|| StoreError::Corrupt("the journal region's length overflows".into()))?;
        let end = usize::try_from(end)
            .ok()
            .filter(|end| *end <= bytes.len())
            .ok_or_else(|| {
                StoreError::Corrupt("the journal region is short of the header's count".into())
            })?;
        let (entries, mirror) =
            decode_entries(&bytes[ENTRIES_BASE as usize..end], slot.count, slot.base)
                .map_err(StoreError::Corrupt)?;
        let file = File::options()
            .read(true)
            .write(true)
            .open(&self.path)
            .map_err(|error| StoreError::Corrupt(format!("cannot open for append: {error}")))?;
        self.log = Some(LogFile {
            file,
            side,
            seq: slot.seq,
            roster: slot.roster.clone(),
            base: slot.base,
            entries: mirror,
            bytes: slot.bytes,
        });
        Ok(NodeState {
            copies: slot.copies,
            roster: slot.roster,
            progress: slot.progress,
            entries,
        })
    }

    /// The first life: builds the whole file, slot A at sequence 1, slot B
    /// zeroed, through a temp file, fsync, atomic rename and directory fsync
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3;
    /// `docs/uvr-durability-model.md` §7), then arms the mirror.
    ///
    /// # Errors
    ///
    /// A named refusal or storage failure; a failed temp write or rename
    /// leaves no file, so durable evidence never names an unreached state.
    pub fn create(&mut self, state: &NodeState) -> Result<(), String> {
        if self.log.is_some() {
            return Err("create on an armed store".into());
        }
        let Some(base) = state.entries.first().map(|entry| entry.slot) else {
            return Err("the first life holds no genesis to persist".into());
        };
        let mut region = Vec::new();
        let mut mirror = Vec::new();
        let mut offset = 0u64;
        for entry in &state.entries {
            let framed = frame(entry)?;
            let digest = digest_of(entry)?;
            mirror.push(DurableEntry {
                offset,
                len: u32::try_from(framed.len()).map_err(|_| "an entry cannot frame")?,
                digest,
            });
            offset += framed.len() as u64;
            region.extend_from_slice(&framed);
        }
        let slot = SlotBytes {
            seq: 1,
            copies: state.copies,
            roster: state.roster.clone(),
            progress: state.progress,
            base,
            count: state.entries.len() as u64,
            bytes: offset,
        };
        let mut file_bytes = vec![0u8; 2 * HEADER_SIZE + region.len()];
        slot.encode(&mut file_bytes[..HEADER_SIZE])?;
        file_bytes[ENTRIES_BASE as usize..].copy_from_slice(&region);
        let temp = self.path.with_extension("uvr-tmp");
        {
            let mut file = File::create(&temp)
                .map_err(|error| format!("the temp state file is unwritable: {error}"))?;
            file.write_all(&file_bytes)
                .and_then(|_| file.sync_all())
                .map_err(|error| format!("the temp state file is unwritable: {error}"))?;
        }
        std::fs::rename(&temp, &self.path)
            .map_err(|error| format!("the state file cannot land: {error}"))?;
        if let Some(parent) = self.path.parent() {
            File::open(parent)
                .and_then(|dir| dir.sync_all())
                .map_err(|error| format!("the state dir cannot fsync: {error}"))?;
        }
        let file = File::options()
            .read(true)
            .write(true)
            .open(&self.path)
            .map_err(|error| format!("the state file cannot reopen: {error}"))?;
        self.log = Some(LogFile {
            file,
            side: Side::A,
            seq: 1,
            roster: state.roster.clone(),
            base,
            entries: mirror,
            bytes: offset,
        });
        Ok(())
    }

    /// Writes one published transition through: new journal entries append
    /// and fsync first, then the inactive header slot commits counts,
    /// progress and marker copies and fsyncs
    /// (`docs/uvr-durability-model.md` §7; `docs/uvr-io-obligations.md`, the
    /// boot-gate chapter §3). The caller routes effects only after this.
    ///
    /// Committed slots are never recompared; the uncommitted tail
    /// `(committed, frontier]` is digest-walked, the lowest mismatch
    /// truncates the durable region, and entries from there append
    /// (`docs/uvr-durability-model.md` §9.1 and §9.2).
    ///
    /// # Errors
    ///
    /// A named refusal or storage failure: the caller's determinate stop.
    pub fn commit(
        &mut self,
        copies: SuperblockCopies,
        progress: PersistedProgress,
        journal: &impl JournalView,
    ) -> Result<(), String> {
        let log = self.log.as_mut().ok_or("commit on an unarmed store")?;
        let frontier = journal
            .accepted()
            .ok_or("the journal holds nothing durable")?;
        let (base, _) = journal.retained();
        if base != log.base {
            return Err(format!(
                "the retained window moved: slot {base:?} is not the durable base {:?}",
                log.base
            ));
        }
        if log.entries.is_empty() {
            return Err("the durable mirror is empty".into());
        }
        let mirror_frontier = Slot(log.base.0 + log.entries.len() as u64 - 1);
        // The standing prefix: the lowest mismatch in the uncommitted tail,
        // else the whole matching tail (`docs/uvr-durability-model.md` §9.2).
        let hi = Slot(std::cmp::min(mirror_frontier.0, frontier.0));
        let mut stand = hi;
        let mut slot = hi.0;
        while slot > progress.committed.0 && slot > log.base.0 {
            let entry = journal
                .get(Slot(slot))
                .ok_or_else(|| format!("the journal no longer holds the durable slot {slot}"))?;
            let index = (slot - log.base.0) as usize;
            if digest_of(entry)? != log.entries[index].digest {
                stand = Slot(slot - 1);
            }
            slot -= 1;
        }
        if stand.0 + 1 < log.base.0 {
            return Err(format!(
                "the standing prefix {stand:?} is below the durable base {:?}",
                log.base
            ));
        }
        // The standing prefix's byte end: where the append writes
        // (`docs/uvr-durability-model.md` §9.2).
        log.entries.truncate((stand.0 - log.base.0 + 1) as usize);
        let write_at = log
            .entries
            .last()
            .map(|entry| entry.offset + entry.len as u64)
            .unwrap_or(0);
        let mut cursor = write_at;
        let mut region = Vec::new();
        for number in (stand.0 + 1)..=frontier.0 {
            let entry = journal
                .get(Slot(number))
                .ok_or_else(|| format!("the journal no longer holds the durable slot {number}"))?;
            let framed = frame(entry)?;
            let digest = digest_of(entry)?;
            log.entries.push(DurableEntry {
                offset: cursor,
                len: u32::try_from(framed.len()).map_err(|_| "an entry cannot frame")?,
                digest,
            });
            cursor += framed.len() as u64;
            region.extend_from_slice(&framed);
        }
        // The barrier: entries are durable before the slot that counts them,
        // and the slot is durable before the caller routes anything; nothing
        // to append still commits the header because the progress record
        // moved (`docs/uvr-durability-model.md` §7;
        // `docs/uvr-io-obligations.md`, the boot-gate chapter §3).
        if !region.is_empty() {
            log.file
                .seek(SeekFrom::Start(ENTRIES_BASE + write_at))
                .and_then(|_| log.file.write_all(&region))
                .and_then(|_| log.file.sync_all())
                .map_err(|error| format!("the journal region cannot sync: {error}"))?;
        }
        let side = log.side.flip();
        let slot_bytes = SlotBytes {
            seq: log.seq + 1,
            copies,
            roster: log.roster.clone(),
            progress,
            base: log.base,
            count: log.entries.len() as u64,
            bytes: cursor,
        };
        let mut buf = [0u8; HEADER_SIZE];
        slot_bytes.encode(&mut buf)?;
        log.file
            .seek(SeekFrom::Start(side.at()))
            .and_then(|_| log.file.write_all(&buf))
            .and_then(|_| log.file.sync_all())
            .map_err(|error| format!("the header slot cannot commit: {error}"))?;
        log.side = side;
        log.seq += 1;
        log.bytes = cursor;
        Ok(())
    }

    /// The clean stop's drain (the host flushes WALs and grids strictly
    /// between the [`crate::lifecycle::Marker::Stopping`] and
    /// [`crate::lifecycle::Marker::Stopped`] writes). This store's WAL is
    /// the journal region and its grid is the header slot, one file, and
    /// every commit already fsyncs both, so the drain is the file's own
    /// fsync: the flush that lets a [`crate::lifecycle::Marker::Stopped`]
    /// copy vouch for the state under it.
    ///
    /// # Errors
    ///
    /// The file cannot be flushed, the stop cannot prove its drain, so
    /// the caller must not write [`crate::lifecycle::Marker::Stopped`]
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    pub fn drain(&mut self) -> Result<(), String> {
        let log = self.log.as_mut().ok_or("drain on an unarmed store")?;
        log.file
            .sync_all()
            .map_err(|error| format!("the state file cannot drain: {error}"))
    }
}

/// Why the reopen decision could not read the durable evidence
/// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3).
#[derive(Debug)]
pub enum StoreError {
    /// No state file: a first life. The host provisions
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2).
    Absent,
    /// The file is not a self-consistent record: a crash artifact, bit rot or
    /// an unreadable path. The core's reopen refusal path, never a panic
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    Corrupt(String),
}

/// What a node's state file holds: everything reopen needs plus the restart
/// model (`docs/uvr-io-obligations.md`, the boot-gate chapter §2). `create`
/// takes it whole; steady state commits deltas.
pub struct NodeState {
    /// The four-superblock copies: restart classification and incarnation
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2).
    pub copies: SuperblockCopies,
    /// The sorted genesis roster folded by
    /// [`crate::configuration::SystemOperation::Init`]; the file's roster
    /// must equal the init's (`docs/uvr-durability-model.md` §8.7.2;
    /// `docs/uvr-io-obligations.md`, the boot-gate chapter §5).
    pub roster: Vec<String>,
    /// The persisted progress record (`docs/uvr-durability-model.md` §5),
    /// evidence about the past.
    pub progress: PersistedProgress,
    /// The journal's retained history, contiguous, first slot first
    /// (`docs/uvr-durability-model.md` §4).
    pub entries: Vec<LogEntry>,
}

impl NodeState {
    /// Snapshots the live node's durable state for the first life. The
    /// retained window is whole by construction; the bench never reclaims
    /// (`docs/architecture.md` S1; `docs/uvr-durability-model.md` §4), so a
    /// short copy is a host defect and is reported rather than written
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3).
    ///
    /// # Errors
    ///
    /// The retained window is not physically whole; the persist is refused.
    pub fn snapshot(
        copies: SuperblockCopies,
        roster: Vec<String>,
        progress: PersistedProgress,
        journal_view: &impl JournalView,
    ) -> Result<NodeState, String> {
        let mut entries = Vec::new();
        let outcome = match journal_view.accepted() {
            Some(frontier) => {
                let (base, _) = journal_view.retained();
                journal_view.copy_out(base, frontier, &mut entries)
            }
            None => crate::journal::RangeOutcome::Complete,
        };
        match outcome {
            crate::journal::RangeOutcome::Complete => {}
            other => return Err(format!("the retained window is not whole: {other:?}")),
        }
        Ok(NodeState {
            copies,
            roster,
            progress,
            entries,
        })
    }
}

/// One decoded header slot. Every field is fixed-size; the checksum
/// covers the bytes before it.
struct SlotBytes {
    seq: u64,
    copies: SuperblockCopies,
    roster: Vec<String>,
    progress: PersistedProgress,
    base: Slot,
    count: u64,
    bytes: u64,
}

impl SlotBytes {
    /// Writes the slot fields, then the checksum over them
    /// (`docs/uvr-durability-model.md` §7; `docs/uvr-io-obligations.md`, the
    /// boot-gate chapter §2).
    fn encode(&self, buf: &mut [u8]) -> Result<(), String> {
        let framed = 4 + self.roster.iter().map(|name| 4 + name.len()).sum::<usize>();
        if framed > ROSTER_AREA {
            return Err(format!(
                "the roster's framed size {framed} exceeds the slot's fixed area {ROSTER_AREA}"
            ));
        }
        buf.fill(0);
        put_u32(buf, 0, MAGIC);
        put_u32(buf, 4, FORMAT);
        put_u64(buf, AT_SEQ, self.seq);
        for (index, copy) in self.copies.copies.iter().enumerate() {
            buf[AT_COPIES + index * 17..AT_COPIES + index * 17 + 16]
                .copy_from_slice(&copy.identity.0.to_be_bytes());
            buf[AT_COPIES + index * 17 + 16] = match copy.marker {
                Marker::Stopping => MARKER_STOPPING,
                Marker::Stopped => MARKER_STOPPED,
                Marker::Resuming => MARKER_RESUMING,
                Marker::Joining => MARKER_JOINING,
            };
        }
        put_u32(buf, AT_ROSTER, self.roster.len() as u32);
        let mut at = AT_ROSTER + 4;
        for name in &self.roster {
            let len = u32::try_from(name.len()).map_err(|_| "a roster name cannot frame")?;
            put_u32(buf, at, len);
            buf[at + 4..at + 4 + name.len()].copy_from_slice(name.as_bytes());
            at += 4 + name.len();
        }
        put_u32(buf, AT_CURRENT, self.progress.current.era().get());
        put_u32(buf, AT_CURRENT + 4, self.progress.current.view().get());
        put_u32(buf, AT_RETAINED, self.progress.retained.era().get());
        put_u32(buf, AT_RETAINED + 4, self.progress.retained.view().get());
        put_u32(buf, AT_STATUS, self.progress.status.to_word());
        put_u64(buf, AT_ACCEPTED, self.progress.accepted.0);
        put_u64(buf, AT_COMMITTED, self.progress.committed.0);
        put_u64(buf, AT_APPLIED, self.progress.applied.0);
        put_u64(buf, AT_CHECKPOINT, self.progress.checkpoint.0);
        put_u64(buf, AT_REVISION, self.progress.revision);
        buf[AT_FAULT] = match self.progress.fault {
            None => FAULT_NONE,
            Some(fault) => fault_word(fault),
        };
        put_u64(buf, AT_BASE, self.base.0);
        put_u64(buf, AT_COUNT, self.count);
        put_u64(buf, AT_BYTES, self.bytes);
        put_u64(buf, AT_CHECKSUM, fnv1a(&buf[..AT_CHECKSUM]));
        Ok(())
    }

    /// Reads one slot. `None` is an uncommitted or torn slot, not an error:
    /// the other slot may vouch for the file
    /// (`docs/uvr-io-obligations.md`, the boot-gate chapter §3).
    fn decode(buf: &[u8]) -> Option<SlotBytes> {
        if get_u32(buf, 0) != MAGIC || get_u32(buf, 4) != FORMAT {
            return None;
        }
        if get_u64(buf, AT_CHECKSUM) != fnv1a(&buf[..AT_CHECKSUM]) {
            return None;
        }
        let mut copies = Vec::new();
        for index in 0..4 {
            let mut raw = [0u8; 16];
            raw.copy_from_slice(&buf[AT_COPIES + index * 17..AT_COPIES + index * 17 + 16]);
            let identity = NodeId(u128::from_be_bytes(raw));
            let marker = match buf[AT_COPIES + index * 17 + 16] {
                MARKER_STOPPING => Marker::Stopping,
                MARKER_STOPPED => Marker::Stopped,
                MARKER_RESUMING => Marker::Resuming,
                MARKER_JOINING => Marker::Joining,
                _ => return None,
            };
            copies.push(crate::lifecycle::CopyState { identity, marker });
        }
        let [a, b, d, e] = copies.try_into().expect("four copies were read");
        let count = get_u32(buf, AT_ROSTER) as usize;
        let mut roster = Vec::new();
        let mut at = AT_ROSTER + 4;
        for _ in 0..count {
            let len = get_u32(buf, at) as usize;
            at = at.checked_add(4)?.checked_add(len)?;
            if at > AT_ROSTER + ROSTER_AREA {
                return None;
            }
            let name = String::from_utf8(buf[at - len..at].to_vec()).ok()?;
            roster.push(name_checked(&name, &roster)?);
        }
        let status = Status::from_word(get_u32(buf, AT_STATUS))?;
        let fault = match buf[AT_FAULT] {
            FAULT_NONE => None,
            word => Some(fault_from_word(word)?),
        };
        Some(SlotBytes {
            seq: get_u64(buf, AT_SEQ),
            copies: SuperblockCopies {
                copies: [a, b, d, e],
            },
            roster,
            progress: PersistedProgress {
                current: Ballot::from_parts(
                    Era::new(get_u32(buf, AT_CURRENT)),
                    View::new(get_u32(buf, AT_CURRENT + 4)),
                ),
                retained: Ballot::from_parts(
                    Era::new(get_u32(buf, AT_RETAINED)),
                    View::new(get_u32(buf, AT_RETAINED + 4)),
                ),
                status,
                accepted: Slot(get_u64(buf, AT_ACCEPTED)),
                committed: Slot(get_u64(buf, AT_COMMITTED)),
                applied: Slot(get_u64(buf, AT_APPLIED)),
                checkpoint: Slot(get_u64(buf, AT_CHECKPOINT)),
                revision: get_u64(buf, AT_REVISION),
                fault,
            },
            base: Slot(get_u64(buf, AT_BASE)),
            count: get_u64(buf, AT_COUNT),
            bytes: get_u64(buf, AT_BYTES),
        })
    }
}

/// Decodes the journal region: `count` frames must consume the region
/// exactly, sit contiguous from `base`, and decode through the core's own
/// codec (`docs/uvr-durability-model.md` §4). Returns entries and mirror.
fn decode_entries(
    region: &[u8],
    count: u64,
    base: Slot,
) -> Result<(Vec<LogEntry>, Vec<DurableEntry>), String> {
    let mut entries = Vec::new();
    let mut mirror = Vec::new();
    let mut at = 0usize;
    for number in 0..count {
        if at + 4 > region.len() {
            return Err(format!("the journal region is short at entry {number}"));
        }
        let len = u32::from_be_bytes(region[at..at + 4].try_into().expect("four bytes")) as usize;
        at += 4;
        if at.checked_add(len).is_none_or(|end| end > region.len()) {
            return Err(format!("the journal region is short at entry {number}"));
        }
        let entry = LogEntry::unpack_from(&region[at..at + len])
            .map_err(|error| format!("journal entry {number} does not decode: {error:?}"))?;
        if entry.slot.0 != base.0 + number {
            return Err(format!(
                "journal entry {number} sits at slot {}, not the contiguous {}",
                entry.slot.0,
                base.0 + number
            ));
        }
        mirror.push(DurableEntry {
            offset: (at - 4) as u64,
            len: (len + 4) as u32,
            digest: fnv1a(&region[at..at + len]),
        });
        at += len;
        entries.push(entry);
    }
    if at != region.len() {
        return Err("the journal region holds bytes beyond the counted entries".into());
    }
    Ok((entries, mirror))
}

/// One entry's frame: a `u32` length, then the packed body.
fn frame(entry: &LogEntry) -> Result<Vec<u8>, String> {
    let len = u32::try_from(entry.packed_len()).map_err(|_| "an entry cannot frame")?;
    let mut framed = vec![0u8; 4 + entry.packed_len()];
    framed[..4].copy_from_slice(&len.to_be_bytes());
    entry
        .pack_into(&mut framed[4..])
        .map_err(|error| format!("the entry does not pack: {error:?}"))?;
    Ok(framed)
}

/// The digest of an entry's packed body: the mirror's comparison key.
fn digest_of(entry: &LogEntry) -> Result<u64, String> {
    let mut body = vec![0u8; entry.packed_len()];
    entry
        .pack_into(&mut body)
        .map_err(|error| format!("the entry does not pack: {error:?}"))?;
    Ok(fnv1a(&body))
}

/// FNV-1a, 64-bit: a checksum small enough to state in this file, with
/// no dependency to add for the sake of one.
fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn put_u32(buf: &mut [u8], at: usize, value: u32) {
    buf[at..at + 4].copy_from_slice(&value.to_be_bytes());
}

fn put_u64(buf: &mut [u8], at: usize, value: u64) {
    buf[at..at + 8].copy_from_slice(&value.to_be_bytes());
}

fn get_u32(buf: &[u8], at: usize) -> u32 {
    u32::from_be_bytes(buf[at..at + 4].try_into().expect("four bytes"))
}

fn get_u64(buf: &[u8], at: usize) -> u64 {
    u64::from_be_bytes(buf[at..at + 8].try_into().expect("eight bytes"))
}

/// The fault-word table's inverse (`docs/uvr-durability-model.md` §5). A
/// word outside the table is a refusal.
fn fault_from_word(word: u8) -> Option<Fault> {
    match word {
        1 => Some(Fault::IllegalTransition),
        2 => Some(Fault::IndeterminatePersistence),
        3 => Some(Fault::QuorumObligation),
        4 => Some(Fault::ProgressJournalDivergence),
        5 => Some(Fault::HostDeclared),
        _ => None,
    }
}

/// The fault-word table's forward direction, stated as a `match` in one
/// place (`docs/uvr-durability-model.md` §5).
fn fault_word(fault: Fault) -> u8 {
    match fault {
        Fault::IllegalTransition => 1,
        Fault::IndeterminatePersistence => 2,
        Fault::QuorumObligation => 3,
        Fault::ProgressJournalDivergence => 4,
        Fault::HostDeclared => 5,
    }
}

/// A roster name must be printable ASCII (a Maelstrom id) and distinct; the
/// genesis order is a set, and a duplicate would fold an illegal
/// configuration at reopen (`docs/uvr-durability-model.md` §8.7.2;
/// `docs/architecture.md` Q1).
fn name_checked(name: &str, seen: &[String]) -> Option<String> {
    if name.is_empty()
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b' ')
    {
        return None;
    }
    if seen.iter().any(|other| other == name) {
        return None;
    }
    Some(name.to_string())
}
