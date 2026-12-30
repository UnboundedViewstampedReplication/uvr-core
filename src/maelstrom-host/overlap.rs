//! The era boundary's collector: the runtime-overlap kernel driven through
//! its specified C API (`docs/runtime-overlap-c-abi.md`).
//!
//! This module is the kernel's *host* in the sense of that document's table:
//! it keeps the boundary and the runtime bytes between calls, derives the
//! boundary from the committed configuration at the solicitation, decides
//! which evidence to offer and whether to cast or withhold, and asks the
//! kernel — and only the kernel — to admit, refuse, cast, abort and certify.
//! It holds no quorum arithmetic, no evidence counting and no selection rule
//! of its own: every verdict it reports is a `uvr_overlap_*` status.
//!
//! Values cross as the documented wire layouts (the same bytes
//! `scripts/overlap_driver.py` packs), and node identities are interned to
//! the non-negative scalars the boundary's identity list carries.
//!
//! Who names what (`docs/architecture.md` Q3): the Planner names the view the
//! transition enters, in the nomination its plan carries. This host derives
//! the boundary from the committed configuration and the plan's target, and
//! selects no view of its own; when the kernel refuses the boundary, the
//! refusal is reported and never repaired by choosing another target.

use std::collections::HashMap;

use crate::c_abi_overlap::{
    uvr_overlap_abort, uvr_overlap_acceptance, uvr_overlap_cast, uvr_overlap_install,
    uvr_overlap_open, uvr_overlap_promise, uvr_overlap_ready,
};
use crate::configuration::Member;
use crate::ids::{Ballot, NodeId, Slot};
use crate::journal::Payload;
use crate::wire::{Pack, PackWriter, Unpack, UnpackCursor};

/// `UVR_OVERLAP_OK`: the call succeeded, and for an admission the evidence
/// joined the set.
pub(super) const OK: i32 = 0;

/// `UVR_OVERLAP_KIND_PROMISE`, the planned phase-one evidence kind.
const KIND_PROMISE: u8 = 1;

/// `UVR_OVERLAP_KIND_ACCEPTANCE`, the phase-two evidence kind.
const KIND_ACCEPTANCE: u8 = 2;

/// `UVR_OVERLAP_TOO_SMALL`: the response needs a bigger buffer, and the
/// length the call reported is the size needed.
const TOO_SMALL: i32 = -3;

/// `UVR_OVERLAP_REFUSED`: the call refused and changed nothing.
const REFUSED: i32 = -1;

/// `UVR_OVERLAP_MALFORMED`: the bytes are not a well-formed encoding, and
/// nothing is evaluated. The host applies it to a kernel response exactly as
/// the kernel's shim applies it to a request.
const MALFORMED: i32 = -2;

/// The kernel's named outcome for a status, for the operator's diagnostics.
/// Every refusal the `maelstrom-lin-kv` host can meet is named in `include/uvr.h`.
pub(super) fn status_name(status: i32) -> &'static str {
    match status {
        0 => "UVR_OVERLAP_OK",
        1 => "UVR_OVERLAP_UNCHANGED_UNKNOWN_SENDER",
        2 => "UVR_OVERLAP_UNCHANGED_STALE_TARGET",
        3 => "UVR_OVERLAP_UNCHANGED_DUPLICATE",
        4 => "UVR_OVERLAP_UNCHANGED_NONMEMBER",
        5 => "UVR_OVERLAP_UNCHANGED_LEADER",
        6 => "UVR_OVERLAP_UNCHANGED_KIND",
        7 => "UVR_OVERLAP_UNCHANGED_STATE",
        8 => "UVR_OVERLAP_UNCHANGED_REPORT",
        9 => "UVR_OVERLAP_UNCHANGED_SLOT",
        -1 => "UVR_OVERLAP_REFUSED",
        -2 => "UVR_OVERLAP_MALFORMED",
        -3 => "UVR_OVERLAP_TOO_SMALL",
        _ => "UVR_OVERLAP_PANICKED",
    }
}

/// One call of the specified C API: bytes in, caller-owned bytes out.
type Entry = unsafe extern "C" fn(*const u8, usize, *mut u8, usize, *mut usize) -> i32;

/// Runs one entry against its request, growing the response buffer to the
/// size the call reports (`UVR_OVERLAP_TOO_SMALL` carries the size needed).
fn exchange(entry: Entry, request: &[u8]) -> Result<Vec<u8>, i32> {
    let mut needed = 0usize;
    let status = unsafe {
        entry(
            request.as_ptr(),
            request.len(),
            std::ptr::null_mut(),
            0,
            &mut needed,
        )
    };
    if status != TOO_SMALL {
        return if status == OK {
            Ok(Vec::new())
        } else {
            Err(status)
        };
    }
    let mut out = vec![0u8; needed];
    let mut written = 0usize;
    let status = unsafe {
        entry(
            request.as_ptr(),
            request.len(),
            out.as_mut_ptr(),
            out.len(),
            &mut written,
        )
    };
    if status != OK {
        return Err(status);
    }
    out.truncate(written);
    Ok(out)
}

/// A `u32` count and the non-negative numbers it counts, big-endian.
fn numbers(items: &[u64]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(4 + 8 * items.len());
    bytes.extend_from_slice(
        &u32::try_from(items.len())
            .expect("a kernel list fits a u32")
            .to_be_bytes(),
    );
    for item in items {
        bytes.extend_from_slice(&item.to_be_bytes());
    }
    bytes
}

/// A `u32` count and the flags it counts.
fn flags(items: &[bool]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(4 + items.len());
    bytes.extend_from_slice(
        &u32::try_from(items.len())
            .expect("a kernel list fits a u32")
            .to_be_bytes(),
    );
    bytes.extend(items.iter().map(|flag| u8::from(*flag)));
    bytes
}

/// Reads a `u32` count and the flags it counts: the acceptor set the kernel
/// answers with, exactly the list [`flags`] packs. A response that is not
/// that encoding is refused as a whole; no partial read is mapped.
fn read_flags(bytes: &[u8]) -> Option<Vec<bool>> {
    let mut cursor = UnpackCursor::new(bytes);
    let count = u32::unpack(&mut cursor).ok()? as usize;
    if count > cursor.remaining() {
        return None;
    }
    let mut items = Vec::with_capacity(count);
    for _ in 0..count {
        items.push(bool::unpack(&mut cursor).ok()?);
    }
    cursor.finish().ok()?;
    Some(items)
}

/// One wire scalar, appended.
fn push<T: Pack>(bytes: &mut Vec<u8>, value: &T) {
    let needed = value.packed_len();
    let mut field = vec![0u8; needed];
    let mut writer = PackWriter::new(&mut field, needed).expect("the field is sized by packed_len");
    value.pack(&mut writer);
    let written = writer.written();
    bytes.extend_from_slice(&field[..written]);
}

/// The frozen surface of one era boundary, exactly as
/// `docs/runtime-overlap-c-abi.md` lays it out, plus the facts the host needs
/// to offer evidence and certify the resumption.
pub(super) struct Boundary {
    /// The boundary bytes every open/ready/cast call carries.
    bytes: Vec<u8>,
    /// The ordered identities the sender indexes are positions into.
    nodes: Vec<NodeId>,
    /// The position of each identity in [`Self::nodes`].
    index: HashMap<NodeId, u32>,
    /// The phase-two commit witness of the boundary (`active_q`).
    active_q: Vec<bool>,
    /// The ballot the transition targets.
    target: Ballot,
    /// The first retained suffix slot, the chosen `k`.
    suffix_boundary: u64,
}

impl Boundary {
    /// Builds the boundary bytes from the committed configuration's two
    /// eras, the recorded pivot witness and the target ballot. The order is
    /// the successor era's, with any retired identity appended at zero
    /// successor weight: primary selection walks positive weights, so the
    /// successor's succession order is preserved exactly.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn derive(
        old: &[Member],
        new: &[Member],
        active_q: &[NodeId],
        prospective_q_prime: &[NodeId],
        leader: NodeId,
        old_ballot: Ballot,
        target: Ballot,
        suffix_boundary: Slot,
    ) -> Option<Boundary> {
        let mut nodes: Vec<NodeId> = new.iter().map(|member| member.node).collect();
        for member in old {
            if !nodes.contains(&member.node) {
                nodes.push(member.node);
            }
        }
        let mut index: HashMap<NodeId, u32> = HashMap::new();
        for (position, node) in nodes.iter().enumerate() {
            index.insert(*node, u32::try_from(position).ok()?);
        }
        let weight = |members: &[Member], node: &NodeId| -> u64 {
            members
                .iter()
                .find(|member| member.node == *node)
                .map(|member| u64::from(member.weight.0))
                .unwrap_or(0)
        };
        let mask = |witness: &[NodeId]| -> Vec<bool> {
            nodes.iter().map(|node| witness.contains(node)).collect()
        };
        let active_q_mask = mask(active_q);
        let prospective_mask = mask(prospective_q_prime);
        let mut bytes = Vec::new();
        bytes.extend(numbers(
            &nodes
                .iter()
                .map(|node| u64::from(index[node]) + 1)
                .collect::<Vec<_>>(),
        ));
        bytes.extend(numbers(
            &nodes
                .iter()
                .map(|node| weight(old, node))
                .collect::<Vec<_>>(),
        ));
        bytes.extend(numbers(
            &nodes
                .iter()
                .map(|node| weight(new, node))
                .collect::<Vec<_>>(),
        ));
        bytes.extend(flags(&active_q_mask));
        bytes.extend(flags(&prospective_mask));
        push(&mut bytes, &index.get(&leader).copied()?);
        // The boundary's tail: five bare scalars, not lists.
        for scalar in [
            u64::from(old_ballot.era().get()),
            u64::from(old_ballot.view().get()),
            u64::from(target.era().get()),
            u64::from(target.view().get()),
            suffix_boundary.0,
        ] {
            bytes.extend_from_slice(&scalar.to_be_bytes());
        }
        Some(Boundary {
            bytes,
            nodes,
            index,
            active_q: active_q_mask,
            target,
            suffix_boundary: suffix_boundary.0,
        })
    }

    /// The position an identity occupies in the boundary, or the
    /// out-of-range sentinel whose refusal the kernel names
    /// (`UVR_OVERLAP_UNCHANGED_UNKNOWN_SENDER`).
    fn sender(&self, node: NodeId) -> u32 {
        self.index.get(&node).copied().unwrap_or(u32::MAX)
    }

    /// Whether a reported ballot lies below the target, as the report's
    /// validity claim and the kernel's own bounds require.
    fn below_target(&self, retained: Ballot) -> bool {
        retained.era().get() < self.target.era().get()
            || (retained.era().get() == self.target.era().get()
                && retained.view().get() < self.target.view().get())
    }
}

/// The outcome of settling the transition at the announcement.
pub(super) enum Settle {
    /// The cast ran and every announced value holds the certificate.
    Certified,
    /// The announcement carries a value the certificate refuses; it is
    /// withheld and the attempt ends without installing it.
    Withheld,
    /// The kernel refused the cast itself; nothing advances and the
    /// announcement is withheld.
    Refused,
}

/// One announced value: its slot, the slot's era and the interned value.
pub(super) struct Installed {
    /// The slot the value sits at.
    pub slot: Slot,
    /// The era that authorises the slot.
    pub era: u64,
    /// The interned value scalar.
    pub value: u64,
}

/// The collector state: the boundary and runtime bytes between calls, the
/// suffix reports the answers carried, and the phase-two acceptor set.
pub(super) struct Collector {
    /// The frozen boundary, or `None` before the kernel admitted one.
    boundary: Option<Boundary>,
    /// The runtime bytes the kernel returns after each call.
    runtime: Vec<u8>,
    /// The phase-two acceptor mask in boundary order.
    acceptors: Vec<bool>,
    /// The collected suffix reports: slots, ballot eras, ballot views and
    /// interned values, one row per reported entry.
    slots: Vec<u64>,
    eras: Vec<u64>,
    views: Vec<u64>,
    values: Vec<u64>,
    /// The value interner: one scalar per distinct accepted payload.
    interner: Vec<(Payload, u64)>,
    /// Whether every admitted promise carried a valid report.
    reports_valid: bool,
    /// Whether the cast has run or the attempt has ended.
    finished: bool,
}

impl Default for Collector {
    fn default() -> Collector {
        Collector::new()
    }
}

impl Collector {
    /// An empty collector: no boundary admitted yet.
    pub(super) fn new() -> Collector {
        Collector {
            boundary: None,
            runtime: Vec::new(),
            acceptors: Vec::new(),
            slots: Vec::new(),
            eras: Vec::new(),
            views: Vec::new(),
            values: Vec::new(),
            interner: Vec::new(),
            reports_valid: true,
            finished: false,
        }
    }

    /// Whether the collector holds an admitted boundary it has not yet cast
    /// or abandoned.
    pub(super) fn is_collecting(&self) -> bool {
        self.boundary.is_some() && !self.finished
    }

    /// The ballot this attempt targets.
    pub(super) fn target(&self) -> Option<Ballot> {
        self.boundary.as_ref().map(|boundary| boundary.target)
    }

    /// The first retained slot of the attempt, the chosen `k`: the entries
    /// below it are history the boundary never solicited, not announced
    /// values.
    pub(super) fn suffix_boundary(&self) -> Option<u64> {
        self.boundary
            .as_ref()
            .map(|boundary| boundary.suffix_boundary)
    }

    /// Opens the collection at the boundary. `uvr_overlap_open` is the D0
    /// admission: a surface its contracts refuse stays refused, and the host
    /// runs no non-stop transition over it.
    pub(super) fn open(&mut self, boundary: Boundary) -> bool {
        self.reset();
        let outcome = exchange(uvr_overlap_open, &boundary.bytes);
        match outcome {
            Ok(runtime) => {
                self.acceptors = vec![false; boundary.nodes.len()];
                self.boundary = Some(boundary);
                self.runtime = runtime;
                true
            }
            Err(status) => {
                host_log!("overlap", "boundary refused: {}", status_name(status));
                false
            }
        }
    }

    /// Interns one accepted payload to the non-negative scalar the report's
    /// value list carries: the same accepted bytes are the same value.
    pub(super) fn value_of(&mut self, payload: &Payload) -> u64 {
        if let Some((_, value)) = self.interner.iter().find(|(seen, _)| *seen == *payload) {
            return *value;
        }
        let value = self.interner.len() as u64 + 1;
        self.interner.push((payload.clone(), value));
        value
    }

    /// Offers one planned answer to the kernel. Only `UVR_OVERLAP_OK`
    /// counts; every named `UVR_OVERLAP_UNCHANGED_*` is reported and the set
    /// is unchanged. The answer's suffix rows join the certificate's reports
    /// exactly when the promise joins the set, and only at or after the
    /// chosen suffix boundary: earlier rows are history the resumption may
    /// not change.
    pub(super) fn offer_promise(
        &mut self,
        sender: NodeId,
        message_era: u64,
        message_view: u64,
        retained: Ballot,
        report_ok: bool,
        rows: &[(Slot, u64)],
    ) -> i32 {
        let Some(boundary) = self.boundary.as_ref() else {
            return REFUSED;
        };
        // The report's validity claim: the message's own shape holds and the
        // reported ballot is below the target. The kernel re-checks the
        // report bounds at every certificate.
        let valid = report_ok && boundary.below_target(retained);
        let sender = boundary.sender(sender);
        let mut request = self.runtime.clone();
        push(&mut request, &KIND_PROMISE);
        push(&mut request, &sender);
        push(&mut request, &message_era);
        push(&mut request, &message_view);
        push(&mut request, &valid);
        match exchange(uvr_overlap_promise, &request) {
            Ok(runtime) => {
                self.runtime = runtime;
                for (slot, value) in rows {
                    if slot.0 < boundary.suffix_boundary {
                        continue;
                    }
                    self.slots.push(slot.0);
                    self.eras.push(u64::from(retained.era().get()));
                    self.views.push(u64::from(retained.view().get()));
                    self.values.push(*value);
                }
                OK
            }
            Err(status) => {
                self.reports_valid = self.reports_valid && valid;
                status
            }
        }
    }

    /// Offers one phase-two acceptance to the kernel's acceptor set. The set
    /// counts the one slot and ballot the message names, so the kernel's
    /// `UVR_OVERLAP_UNCHANGED_SLOT` and `UVR_OVERLAP_UNCHANGED_STALE_TARGET`
    /// name the rest, and the set itself is the kernel's.
    pub(super) fn offer_acceptance(
        &mut self,
        sender: NodeId,
        message_slot: u64,
        message_era: u64,
        message_view: u64,
    ) -> i32 {
        let Some(boundary) = self.boundary.as_ref() else {
            return REFUSED;
        };
        let mut request = flags(&self.acceptors);
        request.extend(flags(&boundary.active_q));
        request.extend_from_slice(&message_slot.to_be_bytes());
        request.extend_from_slice(&message_era.to_be_bytes());
        request.extend_from_slice(&message_view.to_be_bytes());
        push(&mut request, &KIND_ACCEPTANCE);
        push(&mut request, &boundary.sender(sender));
        push(&mut request, &message_slot);
        push(&mut request, &message_era);
        push(&mut request, &message_view);
        push(&mut request, &true);
        match exchange(uvr_overlap_acceptance, &request) {
            Ok(response) => match read_flags(&response) {
                Some(acceptors) => {
                    self.acceptors = acceptors;
                    OK
                }
                None => MALFORMED,
            },
            Err(status) => status,
        }
    }

    /// Abandons the collection without advancing anything: the volatile
    /// evidence clears and the ordinary path carries the era.
    pub(super) fn abandon(&mut self, why: &str) {
        if !self.is_collecting() {
            return;
        }
        match exchange(uvr_overlap_abort, &self.runtime) {
            Ok(runtime) => {
                self.runtime = runtime;
                host_log!("overlap", "abort: {why}");
            }
            Err(status) => host_log!("overlap", "abort refused: {}", status_name(status)),
        }
        self.finished = true;
    }

    /// Settles the transition at the announcement: readiness over the live
    /// guards, the one atomic cast, then the proved selection certificate on
    /// every announced value. The self-promise advances inside the cast and
    /// nowhere else.
    pub(super) fn settle(
        &mut self,
        pipeline_frontier: Slot,
        superseding_fence: bool,
        announced: &[Installed],
    ) -> Settle {
        let Some(boundary) = self.boundary.as_ref() else {
            return Settle::Refused;
        };
        let mut request = boundary.bytes.clone();
        request.extend(self.runtime.clone());
        request.extend(flags(&self.acceptors));
        push(&mut request, &true); // the successor era is committed and known
        push(&mut request, &self.reports_valid);
        push(&mut request, &pipeline_frontier.0);
        push(&mut request, &superseding_fence);
        let ready = matches!(exchange(uvr_overlap_ready, &request), Ok(verdict) if verdict.first() == Some(&1));
        if !ready {
            self.abandon("the cast is not ready");
            return Settle::Refused;
        }
        match exchange(uvr_overlap_cast, &request) {
            Ok(runtime) => self.runtime = runtime,
            Err(status) => {
                host_log!("overlap", "cast refused: {}", status_name(status));
                self.abandon("the cast was refused");
                return Settle::Refused;
            }
        }
        self.finished = true;
        host_log!("overlap", "cast: casting vote and self-promise advanced");
        for value in announced {
            let mut install = self.runtime.clone();
            install.extend(numbers(&self.slots));
            install.extend(numbers(&self.eras));
            install.extend(numbers(&self.views));
            install.extend(numbers(&self.values));
            install.extend_from_slice(&value.slot.0.to_be_bytes());
            install.extend_from_slice(&value.era.to_be_bytes());
            install.extend_from_slice(&value.value.to_be_bytes());
            let permitted = matches!(exchange(uvr_overlap_install, &install), Ok(verdict) if verdict.first() == Some(&1));
            if !permitted {
                host_log!("overlap", "install refused slot {}", value.slot.0);
                host_log!("overlap", "resumption withheld: uncertified install");
                return Settle::Withheld;
            }
            host_log!("overlap", "install certified slot {}", value.slot.0);
        }
        Settle::Certified
    }

    /// Clears every trace of a previous attempt.
    fn reset(&mut self) {
        self.boundary = None;
        self.runtime = Vec::new();
        self.acceptors = Vec::new();
        self.slots = Vec::new();
        self.eras = Vec::new();
        self.views = Vec::new();
        self.values = Vec::new();
        self.interner = Vec::new();
        self.reports_valid = true;
        self.finished = false;
    }
}
