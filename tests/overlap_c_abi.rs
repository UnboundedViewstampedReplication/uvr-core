//! The runtime-overlap kernel's C API over its exported functions, with
//! raw buffers (`docs/runtime-overlap-c-abi.md`), the tests the record
//! contract moved out of `src/c-abi-overlap.rs`.
#![cfg(feature = "c-abi")]

use uvr::c_abi_overlap::{
    MALFORMED, OK, REFUSED, TOO_SMALL, uvr_overlap_abort, uvr_overlap_acceptance, uvr_overlap_cast,
    uvr_overlap_guards, uvr_overlap_install, uvr_overlap_open, uvr_overlap_promise,
    uvr_overlap_ready,
};
use uvr::wire::{Pack, PackWriter};

fn pack<T: Pack>(bytes: &mut Vec<u8>, value: &T) {
    let needed = value.packed_len();
    let mut field = vec![0u8; needed];
    let mut writer = PackWriter::new(&mut field, needed).expect("the field is sized");
    value.pack(&mut writer);
    let written = writer.written();
    bytes.extend_from_slice(&field[..written]);
}

fn pack_number(bytes: &mut Vec<u8>, value: i64) {
    pack(
        bytes,
        &u64::try_from(value).expect("a kernel value is non-negative"),
    );
}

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

/// The runtime's decoded fields, exactly the wire layout's own
/// (`docs/runtime-overlap-c-abi.md`): the two flags lists, the leader, the
/// state byte, the two booleans, and the five bare counters.
struct RuntimeFixture {
    seen_promise: Vec<bool>,
    witness: Vec<bool>,
    leader: u32,
    state: u8,
    self_promised: bool,
    old_proposal_open: bool,
    current_era: i64,
    current_view: i64,
    target_era: i64,
    target_view: i64,
}

/// Decodes one runtime response.
fn decode_runtime(bytes: &[u8]) -> Result<RuntimeFixture, uvr::wire::UnpackError> {
    use uvr::wire::{Unpack, UnpackCursor};
    let mut cursor = UnpackCursor::new(bytes);
    let flags = |cursor: &mut UnpackCursor<'_>| -> Result<Vec<bool>, uvr::wire::UnpackError> {
        let len = u32::unpack(cursor)?;
        (0..len).map(|_| bool::unpack(cursor)).collect()
    };
    let seen_promise = flags(&mut cursor)?;
    let witness = flags(&mut cursor)?;
    let leader = u32::unpack(&mut cursor)?;
    let state = u8::unpack(&mut cursor)?;
    let self_promised = bool::unpack(&mut cursor)?;
    let old_proposal_open = bool::unpack(&mut cursor)?;
    let number = |cursor: &mut UnpackCursor<'_>| -> Result<i64, uvr::wire::UnpackError> {
        Ok(i64::try_from(u64::unpack(cursor)?).expect("non-negative"))
    };
    let current_era = number(&mut cursor)?;
    let current_view = number(&mut cursor)?;
    let target_era = number(&mut cursor)?;
    let target_view = number(&mut cursor)?;
    let _boundary = number(&mut cursor)?;
    Ok(RuntimeFixture {
        seen_promise,
        witness,
        leader,
        state,
        self_promised,
        old_proposal_open,
        current_era,
        current_view,
        target_era,
        target_view,
    })
}

/// Encodes one runtime back: the shim's own response shape, rebuilt from
/// the fixture for the guards call.
fn encode_runtime(state: &RuntimeFixture) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack(&mut bytes, &(state.seen_promise.len() as u32));
    for flag in &state.seen_promise {
        pack(&mut bytes, flag);
    }
    // The kernel returns the runtime's own witness list beside the promises.
    pack(&mut bytes, &(state.witness.len() as u32));
    for flag in &state.witness {
        pack(&mut bytes, flag);
    }
    pack(&mut bytes, &state.leader);
    pack(&mut bytes, &state.state);
    pack(&mut bytes, &state.self_promised);
    pack(&mut bytes, &state.old_proposal_open);
    for value in [
        state.current_era,
        state.current_view,
        state.target_era,
        state.target_view,
        7,
    ] {
        pack_number(&mut bytes, value);
    }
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
    let state = decode_runtime(&state).expect("the response decodes");
    assert_eq!(state.state, 1, "the kernel's own CAST state");
    assert!(state.self_promised);
    assert!(!state.old_proposal_open);
    assert_eq!((state.current_era, state.current_view), (5, 1));

    let guards = |era: i64, view: i64| -> Vec<u8> {
        let mut bytes = encode_runtime(&state);
        pack_number(&mut bytes, era);
        pack_number(&mut bytes, view);
        call(uvr_overlap_guards, &bytes).1
    };
    assert_eq!(guards(4, 0), vec![0, 0, 1]);
    assert_eq!(guards(5, 1), vec![0, 1, 1]);
    assert_eq!(guards(6, 0), vec![0, 1, 1]);

    let reports = |value: i64, slot_era: i64| {
        let mut bytes = encode_runtime(&state);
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
    assert_eq!((status, out.len()), (8, 0));
    let (status, out) = call(
        uvr_overlap_promise,
        &promise(&cast_runtime(), 1, 0, 5, 1, true),
    );
    assert_eq!((status, out.len()), (7, 0));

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
    let aborted = decode_runtime(&aborted).expect("the response decodes");
    assert_eq!(aborted.state, 2);
    assert!(aborted.seen_promise.iter().all(|seen| !seen));
    assert!(!aborted.self_promised);
    assert_eq!((aborted.current_era, aborted.current_view), (4, 0));
    assert_eq!(
        call(uvr_overlap_abort, &encode_runtime(&aborted)),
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
