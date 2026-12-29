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

const OK: i32 = kernel::ADMITTED;
const REFUSED: i32 = -1;
const MALFORMED: i32 = -2;
const TOO_SMALL: i32 = -3;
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

#[cfg(test)]
mod tests {
    use super::*;

    /// The Java example boundary of `solver-verus/tests/uvr_overlap_test.rs`.
    fn boundary_bytes() -> Vec<u8> {
        let mut bytes = Vec::new();
        let list = |bytes: &mut Vec<u8>, items: &[i64]| {
            pack(bytes, &(items.len() as u32));
            for item in items {
                pack_number(bytes, *item);
            }
        };
        list(&mut bytes, &[10, 20, 30]);
        list(&mut bytes, &[1, 1, 1]);
        list(&mut bytes, &[0, 1, 2]);
        pack_flags_into(&[true, false, true], &mut bytes);
        pack_flags_into(&[false, true, true], &mut bytes);
        pack(&mut bytes, &2u32);
        for value in [4, 0, 5, 1, 7] {
            pack_number(&mut bytes, value);
        }
        bytes
    }

    fn pack_flags_into(flags: &[bool], bytes: &mut Vec<u8>) {
        pack(bytes, &(flags.len() as u32));
        for flag in flags {
            pack(bytes, flag);
        }
    }

    fn promise(state: &[u8], kind: u8, sender: u32, era: i64, view: i64, valid: bool) -> Vec<u8> {
        let mut bytes = state.to_vec();
        pack(&mut bytes, &kind);
        pack(&mut bytes, &sender);
        pack_number(&mut bytes, era);
        pack_number(&mut bytes, view);
        pack(&mut bytes, &valid);
        bytes
    }

    fn call(
        f: unsafe extern "C" fn(*const u8, usize, *mut u8, usize, *mut usize) -> i32,
        req: &[u8],
    ) -> (i32, Vec<u8>) {
        let mut len = usize::MAX;
        // SAFETY: the buffers are live for the call and do not overlap.
        let status = unsafe { f(req.as_ptr(), req.len(), std::ptr::null_mut(), 0, &mut len) };
        if status != TOO_SMALL {
            return (status, Vec::new());
        }
        let mut out = vec![0u8; len];
        // SAFETY: `out` holds the size the call asked for.
        let status = unsafe {
            f(
                req.as_ptr(),
                req.len(),
                out.as_mut_ptr(),
                out.len(),
                &mut len,
            )
        };
        assert_eq!(status, OK);
        out.truncate(len);
        (status, out)
    }

    fn boolean(answer: &[u8]) -> bool {
        assert_eq!(answer.len(), 1);
        answer[0] == 1
    }

    fn cast_request(state: &[u8]) -> Vec<u8> {
        let mut bytes = boundary_bytes();
        bytes.extend_from_slice(state);
        pack_flags_into(&[false; 3], &mut bytes);
        pack(&mut bytes, &true);
        pack(&mut bytes, &true);
        pack_number(&mut bytes, 7);
        pack(&mut bytes, &false);
        bytes
    }

    /// Drives the whole Java example and hands back the cast runtime.
    fn cast_runtime() -> Vec<u8> {
        let (status, state) = call(uvr_overlap_open, &boundary_bytes());
        assert_eq!(status, OK);
        assert_eq!(state.len(), 61);
        let (status, state) = call(uvr_overlap_promise, &promise(&state, 1, 1, 5, 1, true));
        assert_eq!(status, OK);
        assert_eq!(state[4 + 1], 1, "the promise from node 20 is recorded");
        assert!(boolean(&call(uvr_overlap_ready, &cast_request(&state)).1));
        let (status, state) = call(uvr_overlap_cast, &cast_request(&state));
        assert_eq!(status, OK);
        state
    }

    #[test]
    fn the_java_example_collects_casts_and_installs() {
        let state = cast_runtime();
        let mut cursor = UnpackCursor::new(&state);
        let state = runtime(&mut cursor).expect("the response decodes");
        finished(&cursor).expect("no trailing bytes");
        assert_eq!(state.state, kernel::CAST);
        assert!(state.self_promised);
        assert!(!state.old_proposal_open);
        assert_eq!((state.current_era, state.current_view), (5, 1));

        let guards = |era: i64, view: i64| -> Vec<u8> {
            let mut bytes = pack_runtime(&state);
            pack_number(&mut bytes, era);
            pack_number(&mut bytes, view);
            call(uvr_overlap_guards, &bytes).1
        };
        assert_eq!(guards(4, 0), vec![0, 0, 1]);
        assert_eq!(guards(5, 1), vec![0, 1, 1]);
        assert_eq!(guards(6, 0), vec![0, 1, 1]);

        let reports = |value: i64, slot_era: i64| {
            let mut bytes = pack_runtime(&state);
            for list in [[7, 7, 8], [3, 4, 4], [0, 0, 1], [100, 200, 300]] {
                pack(&mut bytes, &3u32);
                for item in list {
                    pack_number(&mut bytes, item);
                }
            }
            pack_number(&mut bytes, 7);
            pack_number(&mut bytes, slot_era);
            pack_number(&mut bytes, value);
            bytes
        };
        assert!(boolean(&call(uvr_overlap_install, &reports(200, 5)).1));
        assert!(!boolean(&call(uvr_overlap_install, &reports(100, 5)).1));
        assert!(!boolean(&call(uvr_overlap_install, &reports(200, 4)).1));
    }

    #[test]
    fn every_named_refusal_leaves_the_evidence_unchanged() {
        let (status, empty) = call(uvr_overlap_open, &boundary_bytes());
        assert_eq!(status, OK);
        let (status, state) = call(uvr_overlap_promise, &promise(&empty, 1, 1, 5, 1, true));
        assert_eq!(status, OK);
        let cases: [(u8, u32, i64, bool, i32); 6] = [
            (1, 1, 5, true, 3),
            (1, 9, 5, true, 1),
            (1, 0, 5, true, 4),
            (1, 2, 5, true, 5),
            (1, 1, 4, true, 2),
            (2, 0, 5, true, 6),
        ];
        for (kind, sender, era, valid, expected) in cases {
            let (status, out) = call(
                uvr_overlap_promise,
                &promise(&state, kind, sender, era, 1, valid),
            );
            assert_eq!((status, out.len()), (expected, 0), "case {kind}/{sender}");
        }
        // The report is examined only after duplicate and membership, so the
        // control offers it from a runtime that holds no promise from the sender.
        let (status, out) = call(uvr_overlap_promise, &promise(&empty, 1, 1, 5, 1, false));
        assert_eq!((status, out.len()), (kernel::UNCHANGED_REPORT, 0));
        let (status, out) = call(
            uvr_overlap_promise,
            &promise(&cast_runtime(), 1, 0, 5, 1, true),
        );
        assert_eq!((status, out.len()), (kernel::UNCHANGED_STATE, 0));

        let acceptance = |acceptors: &[bool],
                          members: &[bool],
                          kind: u8,
                          sender: u32,
                          slot: i64,
                          era: i64,
                          valid: bool|
         -> (i32, Vec<u8>) {
            let mut bytes = Vec::new();
            pack_flags_into(acceptors, &mut bytes);
            pack_flags_into(members, &mut bytes);
            for value in [7, 4, 0] {
                pack_number(&mut bytes, value);
            }
            pack(&mut bytes, &kind);
            pack(&mut bytes, &sender);
            for value in [slot, era, 0] {
                pack_number(&mut bytes, value);
            }
            pack(&mut bytes, &valid);
            call(uvr_overlap_acceptance, &bytes)
        };
        let members = [true, true, true];
        let (status, out) = acceptance(&[false; 3], &members, 2, 2, 7, 4, true);
        assert_eq!(status, OK);
        assert_eq!(out, vec![0, 0, 0, 3, 0, 0, 1]);
        let acceptors = [false, false, true];
        let cases: [(u8, u32, i64, i64, bool, i32); 6] = [
            (2, 2, 7, 4, true, 3),
            (2, 9, 7, 4, true, 1),
            (2, 0, 7, 5, true, 2),
            (2, 0, 8, 4, true, 9),
            (1, 0, 7, 4, true, 6),
            (2, 0, 7, 4, false, 8),
        ];
        for (kind, sender, slot, era, valid, expected) in cases {
            assert_eq!(
                acceptance(&acceptors, &members, kind, sender, slot, era, valid).0,
                expected
            );
        }
        assert_eq!(
            acceptance(&[false; 3], &[false, true, true], 2, 0, 7, 4, true).0,
            4
        );
    }

    #[test]
    fn unready_casts_repeated_casts_and_late_aborts_are_refused() {
        let (status, empty) = call(uvr_overlap_open, &boundary_bytes());
        assert_eq!(status, OK);
        assert!(!boolean(&call(uvr_overlap_ready, &cast_request(&empty)).1));
        assert_eq!(
            call(uvr_overlap_cast, &cast_request(&empty)),
            (REFUSED, vec![])
        );

        let cast = cast_runtime();
        assert_eq!(
            call(uvr_overlap_cast, &cast_request(&cast)),
            (REFUSED, vec![])
        );
        assert_eq!(call(uvr_overlap_abort, &cast), (REFUSED, vec![]));

        let (status, aborted) = call(uvr_overlap_abort, &empty);
        assert_eq!(status, OK);
        let mut cursor = UnpackCursor::new(&aborted);
        let aborted = runtime(&mut cursor).expect("the response decodes");
        assert_eq!(aborted.state, kernel::ABORTED);
        assert!(aborted.seen_promise.iter().all(|seen| !seen));
        assert!(!aborted.self_promised);
        assert_eq!((aborted.current_era, aborted.current_view), (4, 0));
        assert_eq!(
            call(uvr_overlap_abort, &aborted_bytes(&aborted)),
            (REFUSED, vec![])
        );
    }

    #[test]
    fn an_invalid_boundary_is_refused() {
        // The second node repeats the first: the identities are not distinct.
        let mut duplicate = boundary_bytes();
        let twin = duplicate[4..12].to_vec();
        duplicate[12..20].copy_from_slice(&twin);
        assert_eq!(call(uvr_overlap_open, &duplicate), (REFUSED, vec![]));
        // Three lists of three integers end at 84; the active witness's flags
        // follow its count. One vote of three is no majority.
        let mut no_majority = boundary_bytes();
        no_majority[88..91].copy_from_slice(&[1, 0, 0]);
        assert_eq!(call(uvr_overlap_open, &no_majority), (REFUSED, vec![]));
    }

    fn aborted_bytes(state: &Runtime) -> Vec<u8> {
        pack_runtime(state)
    }

    #[test]
    fn malformed_requests_are_refused_by_status() {
        let (status, state) = call(uvr_overlap_open, &boundary_bytes());
        assert_eq!(status, OK);
        let full = &boundary_bytes();
        assert_eq!(call(uvr_overlap_open, &full[..full.len() - 1]).0, MALFORMED);
        let mut trailing = boundary_bytes();
        trailing.push(0);
        assert_eq!(call(uvr_overlap_open, &trailing).0, MALFORMED);
        let mut outside = state.clone();
        outside[4] = 1; // the first flag: node 10 promised, and it is outside q'.
        assert_eq!(
            call(uvr_overlap_promise, &promise(&outside, 1, 1, 5, 1, true)).0,
            MALFORMED
        );
        let mut unknown_state = state.clone();
        unknown_state[18] = 9;
        assert_eq!(call(uvr_overlap_abort, &unknown_state).0, MALFORMED);
        let mut overlap = state.clone();
        overlap.extend_from_slice(&state);
        assert_eq!(call(uvr_overlap_abort, &overlap).0, MALFORMED);
        let mut short = boundary_bytes();
        short.extend_from_slice(&state);
        assert_eq!(call(uvr_overlap_cast, &short).0, MALFORMED);

        let mut len = usize::MAX;
        let status =
            unsafe { uvr_overlap_open(std::ptr::null(), 1, std::ptr::null_mut(), 0, &mut len) };
        assert_eq!((status, len), (MALFORMED, 0));
        let status = unsafe {
            uvr_overlap_open(
                full.as_ptr(),
                full.len(),
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
            )
        };
        assert_eq!(status, TOO_SMALL);
        let mut out = [0u8; 8];
        let status =
            unsafe { uvr_overlap_open(full.as_ptr(), full.len(), out.as_mut_ptr(), 8, &mut len) };
        assert_eq!(status, TOO_SMALL);
        assert_eq!(len, state.len());
    }
}
