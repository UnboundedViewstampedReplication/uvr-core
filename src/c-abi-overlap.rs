//! The runtime-overlap kernel's C API: the leader's collector across one era
//! boundary, over flat byte buffers.
//!
//! `docs/runtime-overlap-c-abi.md` is the specification; the kernel it drives
//! is `solver_verus::overlap`, verified in the Verus lane and reached through
//! the `c-abi` feature. This shim decodes the caller's state, refuses what the
//! kernel's contracts presuppose, calls the kernel and encodes what came back.
//! It holds no decision of its own: every outcome is the kernel's.
//!
//! Every value crosses as the bytes of the normative wire codec
//! (`crate::wire`), the caller owns both buffers and every byte in them, and
//! nothing is retained between calls. The caller carries the runtime from call
//! to call; the library keeps no global state.
//!
//! # Who does what
//!
//! The host keeps the boundary and the runtime bytes and decides which
//! evidence to offer; the kernel admits, refuses, casts, aborts and
//! certifies; the Planner names the view the transition enters, in the
//! nomination its plan carries (`docs/architecture.md` Q3). Neither the host
//! nor the kernel selects that view: the kernel checks it. Its pivot law
//! requires the boundary's target view to select its leader over the
//! positive-weight voters, and `uvr_overlap_open` refuses a boundary whose
//! target view selects another node.

#![allow(unsafe_code)]
#![allow(missing_docs)]
#![allow(clippy::missing_safety_doc)]

use std::panic::{AssertUnwindSafe, catch_unwind};

use crate::c_abi_solve::{self, Work};
use crate::wire::{Pack, PackWriter, Unpack, UnpackCursor};
use solver_verus::overlap::{self as kernel, Boundary, Runtime};

pub const OK: i32 = kernel::ADMITTED;
pub const REFUSED: i32 = -1;
pub const MALFORMED: i32 = -2;
pub const TOO_SMALL: i32 = -3;
const PANICKED: i32 = -4;

/// Runs one call's work and reports it in the caller's buffer.
fn run(
    result: std::thread::Result<Work>,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> i32 {
    c_abi_solve::deliver(result, out, out_cap, out_len, REFUSED, TOO_SMALL, PANICKED)
}

macro_rules! entry {
    ($name:ident, $req:ident, $req_len:ident, $out:ident, $out_cap:ident, $out_len:ident,
     $cursor:ident => $body:block) => {
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $name(
            $req: *const u8,
            $req_len: usize,
            $out: *mut u8,
            $out_cap: usize,
            $out_len: *mut usize,
        ) -> i32 {
            let result = catch_unwind(AssertUnwindSafe(|| {
                let bytes = c_abi_solve::request($req, $req_len, MALFORMED)?;
                let mut $cursor = UnpackCursor::new(bytes);
                let answer = $body;
                finished(&$cursor)?;
                Ok(answer)
            }));
            run(result, $out, $out_cap, $out_len)
        }
    };
}

entry!(uvr_overlap_open, req, req_len, out, out_cap, out_len, cursor => {
    let boundary = boundary(&mut cursor)?;
    if !kernel::valid_surface(
        &boundary.nodes,
        &boundary.old_weights,
        &boundary.new_weights,
        &boundary.active_q,
        &boundary.prospective_q_prime,
        boundary.leader,
        boundary.old_era,
        boundary.old_view,
        boundary.new_era,
        boundary.new_view,
        boundary.suffix_boundary,
    ) {
        return Err(REFUSED);
    }
    Some(pack_runtime(&kernel::runtime(
        vec![false; boundary.nodes.len()],
        boundary.prospective_q_prime,
        boundary.leader,
        boundary.old_era,
        boundary.old_view,
        boundary.new_era,
        boundary.new_view,
        boundary.suffix_boundary,
    )))
});

entry!(uvr_overlap_promise, req, req_len, out, out_cap, out_len, cursor => {
    let mut state = runtime(&mut cursor)?;
    let kind = scalar::<u8>(&mut cursor)?;
    let sender = index(&mut cursor)?;
    let era = number(&mut cursor)?;
    let view = number(&mut cursor)?;
    let valid = scalar::<bool>(&mut cursor)?;
    let outcome = kernel::admit_promise(
        &mut state.seen_promise,
        &state.prospective_q_prime.clone(),
        state.leader,
        state.state,
        state.target_era,
        state.target_view,
        i32::from(kind),
        sender,
        era,
        view,
        valid,
    );
    if outcome != OK {
        return Err(outcome);
    }
    Some(pack_runtime(&state))
});

entry!(uvr_overlap_acceptance, req, req_len, out, out_cap, out_len, cursor => {
    let mut acceptors = flags(&mut cursor)?;
    let members = flags(&mut cursor)?;
    if acceptors.len() != members.len()
        || acceptors.iter().zip(&members).any(|(a, m)| *a && !*m)
    {
        return Err(MALFORMED);
    }
    let slot = number(&mut cursor)?;
    let ballot_era = number(&mut cursor)?;
    let ballot_view = number(&mut cursor)?;
    let kind = scalar::<u8>(&mut cursor)?;
    let sender = index(&mut cursor)?;
    let message_slot = number(&mut cursor)?;
    let message_era = number(&mut cursor)?;
    let message_view = number(&mut cursor)?;
    let valid = scalar::<bool>(&mut cursor)?;
    let outcome = kernel::admit_acceptance(
        &mut acceptors,
        &members,
        slot,
        ballot_era,
        ballot_view,
        i32::from(kind),
        sender,
        message_slot,
        message_era,
        message_view,
        valid,
    );
    if outcome != OK {
        return Err(outcome);
    }
    Some(pack_flags(&acceptors))
});

/// A cast request: the boundary, the runtime and the live guards. Readiness
/// and the cast share it, so the host asks and acts on exactly the same bytes.
struct Cast {
    boundary: Boundary,
    state: Runtime,
    acceptors: Vec<bool>,
    successor_committed: bool,
    valid_suffix_report: bool,
    pipeline_frontier: i64,
    superseding_fence: bool,
}

fn cast_request(cursor: &mut UnpackCursor<'_>) -> Result<Cast, i32> {
    let boundary = boundary(cursor)?;
    let state = runtime(cursor)?;
    let acceptors = flags(cursor)?;
    let successor_committed = scalar::<bool>(cursor)?;
    let valid_suffix_report = scalar::<bool>(cursor)?;
    let pipeline_frontier = number(cursor)?;
    let superseding_fence = scalar::<bool>(cursor)?;
    if state.prospective_q_prime.len() != boundary.nodes.len()
        || state.seen_promise.len() != acceptors.len()
        || !kernel::weights_in_range(&boundary.old_weights, &boundary.new_weights)
    {
        return Err(MALFORMED);
    }
    Ok(Cast {
        boundary,
        state,
        acceptors,
        successor_committed,
        valid_suffix_report,
        pipeline_frontier,
        superseding_fence,
    })
}

entry!(uvr_overlap_ready, req, req_len, out, out_cap, out_len, cursor => {
    let Cast {
        boundary: b,
        state: s,
        acceptors,
        successor_committed,
        valid_suffix_report,
        pipeline_frontier,
        superseding_fence,
    } = cast_request(&mut cursor)?;
    Some(vec![u8::from(kernel::ready_cast(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &s.prospective_q_prime,
        s.leader,
        b.old_era,
        b.old_view,
        s.target_era,
        s.target_view,
        s.suffix_boundary,
        &s.seen_promise,
        &acceptors,
        s.state,
        s.self_promised,
        successor_committed,
        valid_suffix_report,
        pipeline_frontier,
        superseding_fence,
    ))])
});

entry!(uvr_overlap_cast, req, req_len, out, out_cap, out_len, cursor => {
    let mut cast = cast_request(&mut cursor)?;
    if !cast.state.cast(
        &cast.boundary.nodes,
        &cast.boundary.old_weights,
        &cast.boundary.new_weights,
        &cast.boundary.active_q,
        cast.boundary.old_era,
        cast.boundary.old_view,
        &cast.acceptors,
        cast.successor_committed,
        cast.valid_suffix_report,
        cast.pipeline_frontier,
        cast.superseding_fence,
    ) {
        return Err(REFUSED);
    }
    Some(pack_runtime(&cast.state))
});

entry!(uvr_overlap_abort, req, req_len, out, out_cap, out_len, cursor => {
    let mut state = runtime(&mut cursor)?;
    if state.state != kernel::COLLECTING || state.self_promised || !state.old_proposal_open {
        return Err(REFUSED);
    }
    state.abort();
    Some(pack_runtime(&state))
});

entry!(uvr_overlap_guards, req, req_len, out, out_cap, out_len, cursor => {
    let state = runtime(&mut cursor)?;
    let ballot_era = number(&mut cursor)?;
    let ballot_view = number(&mut cursor)?;
    Some(vec![
        u8::from(state.may_emit_old_proposal()),
        u8::from(state.may_accept_at_leader(ballot_era, ballot_view)),
        u8::from(kernel::phase_one_complete(
            &state.seen_promise,
            &state.prospective_q_prime,
            state.leader,
            state.self_promised,
        )),
    ])
});

entry!(uvr_overlap_install, req, req_len, out, out_cap, out_len, cursor => {
    let state = runtime(&mut cursor)?;
    let slots = numbers(&mut cursor)?;
    let eras = numbers(&mut cursor)?;
    let views = numbers(&mut cursor)?;
    let values = numbers(&mut cursor)?;
    if slots.len() != eras.len()
        || slots.len() != views.len()
        || slots.len() != values.len()
        || slots.len() >= i32::MAX as usize
    {
        return Err(MALFORMED);
    }
    let slot = number(&mut cursor)?;
    let slot_era = number(&mut cursor)?;
    let value = number(&mut cursor)?;
    Some(vec![u8::from(kernel::may_propose_at_new_ballot(
        &state, &slots, &eras, &views, &values, slot, slot_era, value,
    ))])
});

// -- decoding --------------------------------------------------------------

/// Reads one wire scalar.
fn scalar<T: Unpack>(cursor: &mut UnpackCursor<'_>) -> Result<T, i32> {
    T::unpack(cursor).map_err(|_| MALFORMED)
}

/// Reads a non-negative integer: the kernel's `i64` values travel as `u64`.
fn number(cursor: &mut UnpackCursor<'_>) -> Result<i64, i32> {
    i64::try_from(scalar::<u64>(cursor)?).map_err(|_| MALFORMED)
}

/// Reads a sender index. Its range is the kernel's own named refusal
/// (`UNCHANGED_UNKNOWN_SENDER`), so the shim passes it through untouched.
fn index(cursor: &mut UnpackCursor<'_>) -> Result<isize, i32> {
    Ok(scalar::<u32>(cursor)? as isize)
}

/// Reads a list of flags.
fn flags(cursor: &mut UnpackCursor<'_>) -> Result<Vec<bool>, i32> {
    let mut items = Vec::new();
    for _ in 0..list(cursor, 1)? {
        items.push(scalar::<bool>(cursor)?);
    }
    Ok(items)
}

/// Reads a list of non-negative integers.
fn numbers(cursor: &mut UnpackCursor<'_>) -> Result<Vec<i64>, i32> {
    let mut items = Vec::new();
    for _ in 0..list(cursor, 8)? {
        items.push(number(cursor)?);
    }
    Ok(items)
}

/// Reads a length prefix whose items of `width` bytes each fit in what remains.
fn list(cursor: &mut UnpackCursor<'_>, width: usize) -> Result<usize, i32> {
    let len = scalar::<u32>(cursor)? as usize;
    if len > cursor.remaining() / width {
        return Err(MALFORMED);
    }
    Ok(len)
}
/// Reads a boundary and checks the shape the kernel indexes by.
fn boundary(cursor: &mut UnpackCursor<'_>) -> Result<Boundary, i32> {
    let nodes = numbers(cursor)?;
    let old_weights = numbers(cursor)?;
    let new_weights = numbers(cursor)?;
    let active_q = flags(cursor)?;
    let prospective_q_prime = flags(cursor)?;
    let leader = scalar::<u32>(cursor)? as usize;
    let old_era = number(cursor)?;
    let old_view = number(cursor)?;
    let new_era = number(cursor)?;
    let new_view = number(cursor)?;
    let suffix_boundary = number(cursor)?;
    let n = nodes.len();
    if n == 0
        || old_weights.len() != n
        || new_weights.len() != n
        || active_q.len() != n
        || prospective_q_prime.len() != n
        || leader >= n
        || n >= i32::MAX as usize
    {
        return Err(MALFORMED);
    }
    Ok(Boundary {
        nodes,
        old_weights,
        new_weights,
        active_q,
        prospective_q_prime,
        leader,
        old_era,
        old_view,
        new_era,
        new_view,
        suffix_boundary,
    })
}

/// Reads a runtime and checks the invariants its transitions presuppose.
fn runtime(cursor: &mut UnpackCursor<'_>) -> Result<Runtime, i32> {
    let seen_promise = flags(cursor)?;
    let prospective_q_prime = flags(cursor)?;
    let leader = scalar::<u32>(cursor)? as usize;
    let state = scalar::<u8>(cursor)?;
    let self_promised = scalar::<bool>(cursor)?;
    let old_proposal_open = scalar::<bool>(cursor)?;
    let current_era = number(cursor)?;
    let current_view = number(cursor)?;
    let target_era = number(cursor)?;
    let target_view = number(cursor)?;
    let suffix_boundary = number(cursor)?;
    let n = seen_promise.len();
    if n == 0
        || prospective_q_prime.len() != n
        || leader >= n
        || !matches!(state, 0..=2)
        || n >= i32::MAX as usize
        || seen_promise
            .iter()
            .zip(&prospective_q_prime)
            .enumerate()
            .any(|(i, (seen, member))| *seen && (!*member || i == leader))
    {
        return Err(MALFORMED);
    }
    Ok(Runtime {
        seen_promise,
        prospective_q_prime,
        leader,
        state: i32::from(state),
        self_promised,
        current_era,
        current_view,
        target_era,
        target_view,
        suffix_boundary,
        old_proposal_open,
    })
}

/// Refuses a request that did not consume all of its bytes.
fn finished(cursor: &UnpackCursor<'_>) -> Result<(), i32> {
    cursor.finish().map_err(|_| MALFORMED)
}

// -- encoding --------------------------------------------------------------

/// Appends a `u32` count and the items it counts, each by `put`.
fn pack_list<T>(items: &[T], put: impl Fn(&T, &mut Vec<u8>), bytes: &mut Vec<u8>) {
    pack(
        bytes,
        &u32::try_from(items.len()).expect("a list the kernel produced fits a u32"),
    );
    for item in items {
        put(item, bytes);
    }
}

/// Appends a `u32` count and the flags it counts.
fn pack_flags(flags: &[bool]) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack_list(flags, |flag, bytes| pack(bytes, flag), &mut bytes);
    bytes
}

fn pack_runtime(state: &Runtime) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack_list(
        &state.seen_promise,
        |flag, bytes| pack(bytes, flag),
        &mut bytes,
    );
    pack_list(
        &state.prospective_q_prime,
        |flag, bytes| pack(bytes, flag),
        &mut bytes,
    );
    pack(&mut bytes, &(state.leader as u32));
    pack(&mut bytes, &(state.state as u8));
    pack(&mut bytes, &state.self_promised);
    pack(&mut bytes, &state.old_proposal_open);
    for value in [
        state.current_era,
        state.current_view,
        state.target_era,
        state.target_view,
        state.suffix_boundary,
    ] {
        pack_number(&mut bytes, value);
    }
    bytes
}

fn pack_number(bytes: &mut Vec<u8>, value: i64) {
    pack(
        bytes,
        &u64::try_from(value).expect("a kernel counter is non-negative"),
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
