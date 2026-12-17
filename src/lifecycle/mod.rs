//! The `tbio-lifecycle` example of the boot fence: the contract, the word,
//! and the least implementation of both.
//!
//! This module carries the boot-fence example, re-homed out of the lock
//! service (whose machinery lives in the sibling `lunet-locks` crate):
//!
//! - [`FenceWord`]: the fence's status word, the one value the single
//!   file carries;
//! - [`BootFence`]: the contract — write the status word, one forced
//!   write; read it back at boot; trust the disk;
//! - the [`Disk`] seam and [`FileBootFence`]: the least environment that
//!   satisfies the contract, one plain file over the seam.
//!
//! The pattern is the TigerBeetle spaced-write/quorum-read-back one per
//! the README: the redundant superblock writes with quorum reads that
//! answer "did we do a clean shutdown?" are the industrial host's
//! superblock mounted behind [`BootFence`], and this module's plain file
//! is the least stand-in for it. An industrial host mounts its own
//! superblock behind the trait and changes nothing above it.
//!
//! The module is pure of policy and carries no dependency: no socket, no
//! clock read, no codec. Every byte of disk access lives behind the
//! [`Disk`] seam at the host.

use std::io;

pub mod disk;
pub mod fence;

pub use disk::{Disk, DiskFile, StdDisk, std_disk};
pub use fence::FileBootFence;

/// The fence's status word, the one value the single file carries.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum FenceWord {
    /// The halt has begun; the flush is unproven under it.
    Stopping,
    /// The flush was forced over the halt; the clean word. Only a stop
    /// that completed its flush writes it, so only a stop can make a
    /// boot clean.
    Flushed,
}

impl FenceWord {
    /// The word as the file carries it: one word, one line.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            FenceWord::Stopping => "stopping",
            FenceWord::Flushed => "flushed",
        }
    }

    /// The word a line reads as, or none for anything the fence did not
    /// write.
    #[must_use]
    pub fn of_str(word: &str) -> Option<Self> {
        match word {
            "stopping" => Some(FenceWord::Stopping),
            "flushed" => Some(FenceWord::Flushed),
            _ => None,
        }
    }
}

/// The boot fence's contract: write the status word, one forced write;
/// read it back at boot; trust the disk.
///
/// `write` takes `&mut self` because a write is a transition of the
/// fence's own state; `read` takes `&self` because reading is the boot's
/// verdict and must never mutate the fence.
pub trait BootFence: Send + Sync {
    /// One forced write of `word`: staged temp file, fsync, rename,
    /// parent fsync. The fence is one small file and the write is one
    /// transition; there is nothing to batch and nothing to amortise.
    ///
    /// # Errors
    ///
    /// The disk refused. A stop that cannot advance its fence word is a
    /// failed stop; the caller surfaces the error. A boot never writes
    /// the fence.
    fn write(&mut self, word: FenceWord) -> io::Result<()>;

    /// The word at boot, or `None` when no fence was ever written (the
    /// first life). A file the fence did not write reads as
    /// [`FenceWord::Stopping`], the unproven word: the fence classifies
    /// the past conservatively and never invents the clean word.
    ///
    /// The clean word is the stop's to write and never the boot's. A boot
    /// that reads [`FenceWord::Flushed`] refuses to reincarnate on it.
    /// Every boot is read-only: the word vouches for a flush the boot did
    /// not perform, and writing an unproven word cannot buy a clean
    /// verdict. Only the controlled stop writes the fence.
    ///
    /// # Errors
    ///
    /// The read itself failed; only a disk error is an `Err`. Content
    /// problems are classifications, never errors.
    fn read(&self) -> io::Result<Option<FenceWord>>;
}
