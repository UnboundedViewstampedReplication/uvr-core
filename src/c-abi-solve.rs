//! The solver's C API: the Planner and the Reducer over flat byte buffers.
//!
//! `docs/solver-c-abi.md` is the specification. The abstract Solver makes a
//! solution and the fold consumes it; this concrete example exposes the two
//! as `uvr_solve` (the Planner) and `uvr_fold` (the Reducer). That split, and
//! the Planner's own use of the fold engine, are implementation details of
//! this example, not a specification of UVR.
//!
//! Every value crosses as the bytes of the normative wire codec
//! (`crate::wire`): no type of this crate is laid out for a foreign caller,
//! and no second field numbering exists. The caller owns both buffers and
//! every byte in them. The library allocates nothing that a caller later has
//! to release, keeps no state between calls, and retains no pointer.
//!
//! # Who does what
//!
//! The host states an intent and asks the Planner for a path; it never asks
//! for a view, a ballot or a nomination. The Planner computes the path and
//! places the nomination that keeps the serving leader at each boundary;
//! the Reducer reports the slot, era and view each step establishes and
//! advances nothing. The replica core commits what the plan carries and
//! selects no view. No component behind this surface selects a primary: the
//! leader of a view is `voters[view mod |voters|]` over the positive-weight
//! members in configuration order (`docs/solver-c-abi.md`, who names the
//! view; `docs/architecture.md` Q3).

#![allow(unsafe_code)]
#![allow(missing_docs)]
#![allow(clippy::missing_safety_doc)]

use std::panic::{AssertUnwindSafe, catch_unwind};

use crate::configuration::{Configuration, MAX_MEMBERS, Member, Snapshot, SystemOperation};
use crate::ids::{Era, HostId, NodeId, Slot, View};
use crate::solve::{self, Intent};
use crate::wire::{Pack, PackWriter, Unpack, UnpackCursor};

/// The call succeeded; `out_len` bytes of the response are in `out`.
pub const UVR_SOLVE_OK: i32 = 0;
/// The Planner found no legal path: `out_len` is 0. An exhaustive search makes
/// this a proof of unreachability, not a timeout.
pub const UVR_SOLVE_NO_PLAN: i32 = 1;
/// The request or the caller's pointers are not a well-formed encoding of the
/// call, or a configuration breaks an invariant the fold keeps. `out_len` is 0.
pub const UVR_SOLVE_MALFORMED: i32 = 2;
/// The Reducer refused the path: an operation is illegal where the fold meets
/// it, or a counter would overflow. `out_len` is 0.
pub const UVR_SOLVE_REFUSED: i32 = 3;
/// The response needs more than `out_cap` bytes; `out_len` holds the size it
/// needs, so the caller can retry with a larger buffer.
pub const UVR_SOLVE_TOO_SMALL: i32 = 4;
/// The call panicked. `out_len` is 0.
pub const UVR_SOLVE_PANICKED: i32 = 5;
/// The leader query's own answer: the request is well-formed and the honest
/// answer is that no leader exists, because the configuration carries no
/// voter. Not an error; `out_len` is 0.
pub const UVR_SOLVE_NONE: i32 = 6;

/// The Planner: the legal path of operations from one configuration to
/// another, or the proof that none exists.
///
/// # Safety
///
/// `req` must hold `req_len` readable bytes, or be null with `req_len` 0.
/// `out` must hold `out_cap` writable bytes, or be null with `out_cap` 0.
/// `out` and `req` must not overlap.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_solve(
    req: *const u8,
    req_len: usize,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut cursor = UnpackCursor::new(request(req, req_len, UVR_SOLVE_MALFORMED)?);
        let current = configuration(&mut cursor)?;
        let target = configuration(&mut cursor)?;
        finished(&cursor)?;
        Ok(solve::solve(&current, &target).map(|path| {
            let mut bytes = Vec::new();
            pack_operations(&path, &mut bytes);
            bytes
        }))
    }));
    deliver(
        result,
        out,
        out_cap,
        out_len,
        NO_PLAN,
        UVR_SOLVE_TOO_SMALL,
        UVR_SOLVE_PANICKED,
    )
}

/// The Planner protocol's entry (`docs/planner-protocol.md`,
/// `docs/architecture.md` Q4): the serving ballot, the current configuration
/// and one intent go in; the plan, nominations included, comes out, or
/// `UVR_SOLVE_NO_PLAN` when no legal plan exists.
///
/// # Safety
///
/// As for [`uvr_solve`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_plan(
    req: *const u8,
    req_len: usize,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut cursor = UnpackCursor::new(request(req, req_len, UVR_SOLVE_MALFORMED)?);
        let _era: Era = unpack(&mut cursor)?;
        let view: View = unpack(&mut cursor)?;
        let current = configuration(&mut cursor)?;
        let intent = intent(&mut cursor)?;
        finished(&cursor)?;
        Ok(solve::plan(&current, view, &intent).map(|plan| {
            let mut bytes = Vec::new();
            pack_operations(&plan, &mut bytes);
            bytes
        }))
    }));
    deliver(
        result,
        out,
        out_cap,
        out_len,
        NO_PLAN,
        UVR_SOLVE_TOO_SMALL,
        UVR_SOLVE_PANICKED,
    )
}

/// The Reducer: the fold of a path into slots from a starting ballot and slot,
/// computing the era and the view each slot establishes.
///
/// # Safety
///
/// As for [`uvr_solve`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_fold(
    req: *const u8,
    req_len: usize,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut cursor = UnpackCursor::new(request(req, req_len, UVR_SOLVE_MALFORMED)?);
        let era = unpack(&mut cursor)?;
        let view = unpack(&mut cursor)?;
        let slot: Slot = unpack(&mut cursor)?;
        let current = configuration(&mut cursor)?;
        let path = operations(&mut cursor)?;
        finished(&cursor)?;
        let steps = solve::fold(&path, &current, (era, view, slot));
        Ok(steps.map(|steps| {
            let mut bytes = Vec::new();
            pack_u32(&mut bytes, steps.len());
            for step in &steps {
                pack(&mut bytes, &step.slot);
                pack(&mut bytes, &step.era);
                pack(&mut bytes, &step.view);
                pack_operations(&step.ops, &mut bytes);
            }
            bytes
        }))
    }));
    deliver(
        result,
        out,
        out_cap,
        out_len,
        REFUSED,
        UVR_SOLVE_TOO_SMALL,
        UVR_SOLVE_PANICKED,
    )
}

/// The leader query: the 16-byte identity the view selects under the
/// configuration, derived by the arithmetic of `voters[view mod |voters|]`
/// over the era's positive-weight members in configuration order
/// (`docs/solver-c-abi.md`, the leader query). The request is a
/// configuration followed by the view, in 4 bytes; the configuration is
/// admitted by the fold's own invariant check, exactly as for the other
/// calls. A configuration that names no voter answers `UVR_SOLVE_NONE`. The
/// call is stateless and host-obligation-free: it resolves nothing and
/// selects nothing, and two identical requests give identical answers.
///
/// # Safety
///
/// As for [`uvr_solve`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_leader(
    req: *const u8,
    req_len: usize,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut cursor = UnpackCursor::new(request(req, req_len, UVR_SOLVE_MALFORMED)?);
        let current = configuration(&mut cursor)?;
        let view: View = unpack(&mut cursor)?;
        finished(&cursor)?;
        Ok(current.primary(view).map(|node| {
            let mut bytes = Vec::new();
            pack(&mut bytes, &node);
            bytes
        }))
    }));
    deliver(
        result,
        out,
        out_cap,
        out_len,
        NONE,
        UVR_SOLVE_TOO_SMALL,
        UVR_SOLVE_PANICKED,
    )
}

/// The work of one call: `Ok(None)` is the call's own negative answer, which
/// every entry point reports with its own status.
pub(crate) type Work = Result<Option<Vec<u8>>, i32>;

const NO_PLAN: i32 = UVR_SOLVE_NO_PLAN;
const REFUSED: i32 = UVR_SOLVE_REFUSED;
const NONE: i32 = UVR_SOLVE_NONE;

/// Reports the work in the caller's buffer and status. A success is 0 and
/// `negative` is the call's own answer; `too_small` and `panicked` are the
/// call's ABI-level statuses, so the runtime-overlap shim shares this path with
/// its own numbering.
pub(crate) fn deliver(
    result: std::thread::Result<Work>,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
    negative: i32,
    too_small: i32,
    panicked: i32,
) -> i32 {
    let (status, bytes) = match result {
        Ok(Ok(Some(bytes))) => (0, bytes),
        Ok(Ok(None)) => (negative, Vec::new()),
        Ok(Err(status)) => (status, Vec::new()),
        Err(_) => (panicked, Vec::new()),
    };
    // SAFETY: the caller guarantees `out_len` is a valid pointer or null, and
    // `out` holds `out_cap` writable bytes.
    unsafe {
        if !out_len.is_null() {
            *out_len = bytes.len();
        }
        if status != 0 {
            return status;
        }
        if bytes.is_empty() {
            return 0;
        }
        if out.is_null() || out_cap < bytes.len() {
            if !out_len.is_null() {
                *out_len = bytes.len();
            }
            return too_small;
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, bytes.len());
    }
    0
}

/// The request bytes, or the status that says the caller's pointers are wrong.
/// `malformed` is the call's own encoding status.
pub(crate) fn request(
    req: *const u8,
    req_len: usize,
    malformed: i32,
) -> Result<&'static [u8], i32> {
    if req_len == 0 {
        // A zero-length request is a well-formed empty slice, though no entry
        // point accepts one as a whole request.
        return Ok(&[]);
    }
    if req.is_null() {
        return Err(malformed);
    }
    // SAFETY: the caller guarantees `req_len` readable bytes at `req`.
    Ok(unsafe { std::slice::from_raw_parts(req, req_len) })
}

/// Reads one wire value.
fn unpack<T: Unpack>(cursor: &mut UnpackCursor<'_>) -> Result<T, i32> {
    T::unpack(cursor).map_err(|_| UVR_SOLVE_MALFORMED)
}

/// Reads a `u32` count that cannot exceed `cap` and cannot claim more items
/// than the remaining bytes could hold.
fn count(cursor: &mut UnpackCursor<'_>, cap: u32) -> Result<usize, i32> {
    let count = unpack::<u32>(cursor)?;
    if count > cap
        || usize::try_from(count)
            .ok()
            .is_none_or(|n| n > cursor.remaining())
    {
        return Err(UVR_SOLVE_MALFORMED);
    }
    Ok(count as usize)
}

/// Reads a configuration: its era, then its members in succession order. The
/// fold's own invariant check admits it or refuses it.
fn configuration(cursor: &mut UnpackCursor<'_>) -> Result<Configuration, i32> {
    let era: Era = unpack(cursor)?;
    let members = count(cursor, MAX_MEMBERS)?;
    let mut order = Vec::new();
    for _ in 0..members {
        order.push(unpack::<Member>(cursor)?);
    }
    Snapshot { era, order }
        .inflate()
        .map_err(|_| UVR_SOLVE_MALFORMED)
}

/// Reads a list of operations.
fn operations(cursor: &mut UnpackCursor<'_>) -> Result<Vec<SystemOperation>, i32> {
    let len = count(cursor, u32::MAX)?;
    let mut path = Vec::new();
    for _ in 0..len {
        path.push(unpack(cursor)?);
    }
    Ok(path)
}

/// Reads one intent: its kind byte, then the identifiers the kind names
/// (`docs/solver-c-abi.md`). There is no fifth kind.
fn intent(cursor: &mut UnpackCursor<'_>) -> Result<Intent, i32> {
    let kind: u8 = unpack(cursor)?;
    let intent = match kind {
        1 => {
            let system: HostId = unpack(cursor)?;
            let node: NodeId = unpack(cursor)?;
            let weight: u8 = unpack(cursor)?;
            Intent::Add {
                system,
                node,
                weight: u32::from(weight),
            }
        }
        2 => Intent::Remove(unpack::<NodeId>(cursor)?),
        3 => {
            let system: HostId = unpack(cursor)?;
            let node: NodeId = unpack(cursor)?;
            let replaced: NodeId = unpack(cursor)?;
            Intent::Replace {
                system,
                node,
                replaced,
            }
        }
        4 => {
            let from: NodeId = unpack(cursor)?;
            let to: NodeId = unpack(cursor)?;
            Intent::MoveLeadership { from, to }
        }
        _ => return Err(UVR_SOLVE_MALFORMED),
    };
    Ok(intent)
}

/// Refuses a request that did not consume all of its bytes.
fn finished(cursor: &UnpackCursor<'_>) -> Result<(), i32> {
    cursor.finish().map_err(|_| UVR_SOLVE_MALFORMED)
}

/// Appends a `u32` count and the operations it counts.
fn pack_operations(operations: &[SystemOperation], bytes: &mut Vec<u8>) {
    pack_u32(bytes, operations.len());
    for operation in operations {
        pack(bytes, operation);
    }
}

/// Appends a list length.
fn pack_u32(bytes: &mut Vec<u8>, len: usize) {
    pack(
        bytes,
        &u32::try_from(len).expect("a list the fold produced fits a u32"),
    );
}

/// Appends one wire value.
fn pack<T: Pack>(bytes: &mut Vec<u8>, value: &T) {
    let needed = value.packed_len();
    let mut field = vec![0u8; needed];
    let mut writer = PackWriter::new(&mut field, needed).expect("the field is sized by packed_len");
    value.pack(&mut writer);
    let written = writer.written();
    bytes.extend_from_slice(&field[..written]);
}
