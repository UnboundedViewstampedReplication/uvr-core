//! The timeline's one time axis. Tape time is logical milliseconds and the
//! display axis is the identity map; no beat compresses or inserts time.

/// The identity warp over one tape slab.
pub struct Warp {
    /// The caller's cursor, which must equal the slab's logical start.
    pub display_from: u32,
    /// The slab's logical start.
    pub logical_from: u64,
    /// The slab's logical end.
    pub logical_to: u64,
    /// The identity-mapped block end.
    pub display_to: u32,
}

impl Warp {
    /// Builds the identity warp. A mismatched cursor is a seam error, not a
    /// reason to introduce a second time axis.
    pub fn new(logical_from: u64, logical_to: u64, display_from: u32) -> Self {
        Warp {
            display_from,
            logical_from,
            logical_to,
            display_to: logical_to as u32,
        }
    }

    /// Maps a tape instant to its identical display instant.
    pub fn w(&self, logical: u64) -> u32 {
        logical as u32
    }
}
