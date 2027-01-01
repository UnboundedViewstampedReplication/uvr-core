//! The solver's C API over its exported functions, with raw buffers
//! (`docs/solver-c-abi.md`), the tests the record contract moved out of
//! `src/c-abi-solve.rs`.
#![cfg(feature = "c-abi")]

use uvr::c_abi_solve::{
    UVR_SOLVE_MALFORMED, UVR_SOLVE_NO_PLAN, UVR_SOLVE_NONE, UVR_SOLVE_OK, UVR_SOLVE_REFUSED,
    UVR_SOLVE_TOO_SMALL, uvr_fold, uvr_leader, uvr_plan, uvr_solve,
};
use uvr::configuration::Member;
use uvr::configuration::Snapshot;
use uvr::configuration::SystemOperation;
use uvr::ids::Era;
use uvr::ids::NodeId;
use uvr::ids::Slot;
use uvr::ids::View;
use uvr::solve::Intent;

use uvr::wire::{Pack, PackWriter};

fn pack<T: Pack>(bytes: &mut Vec<u8>, value: &T) {
    let needed = value.packed_len();
    let mut field = vec![0u8; needed];
    let mut writer = PackWriter::new(&mut field, needed).expect("the field is sized");
    value.pack(&mut writer);
    let written = writer.written();
    bytes.extend_from_slice(&field[..written]);
}

fn pack_u32(bytes: &mut Vec<u8>, len: usize) {
    pack(bytes, &u32::try_from(len).expect("a count fits a u32"));
}

use uvr::wire::UnpackCursor;

fn unpack<T: uvr::wire::Unpack>(cursor: &mut UnpackCursor<'_>) -> Result<T, i32> {
    T::unpack(cursor).map_err(|_| UVR_SOLVE_MALFORMED)
}

fn count_(cursor: &mut UnpackCursor<'_>, cap: u32) -> Result<usize, i32> {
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

fn operations(cursor: &mut UnpackCursor<'_>) -> Result<Vec<SystemOperation>, i32> {
    let len = count_(cursor, u32::MAX)?;
    let mut path = Vec::new();
    for _ in 0..len {
        path.push(unpack(cursor)?);
    }
    Ok(path)
}

fn finished(cursor: &UnpackCursor<'_>) -> Result<(), i32> {
    cursor.finish().map_err(|_| UVR_SOLVE_MALFORMED)
}

fn pack_operations(operations: &[SystemOperation], bytes: &mut Vec<u8>) {
    pack_u32(bytes, operations.len());
    for operation in operations {
        pack(bytes, operation);
    }
}

fn member(system: u128, node: u128, weight: u32) -> Member {
    Member {
        system: uvr::ids::HostId::new(system).expect("non-zero system"),
        node: uvr::ids::NodeId::new(node),
        weight: uvr::configuration::Weight(weight),
    }
}

/// A configuration request: era, then the members in succession order.
fn configuration(era: u32, members: &[(u128, u128, u32)]) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack(&mut bytes, &Era::new(era));
    pack_u32(&mut bytes, members.len());
    for &(system, node, weight) in members {
        pack(&mut bytes, &member(system, node, weight));
    }
    bytes
}

fn trio(fthird: u128) -> Vec<u8> {
    configuration(1, &[(9, 1, 1), (9, 2, 1), (9, fthird, 1)])
}

fn call(
    f: unsafe extern "C" fn(*const u8, usize, *mut u8, usize, *mut usize) -> i32,
    req: &[u8],
    out: &mut [u8],
) -> (i32, usize) {
    let mut out_len = usize::MAX;
    // SAFETY: the buffers are live for the call and do not overlap.
    let status = unsafe {
        f(
            req.as_ptr(),
            req.len(),
            out.as_mut_ptr(),
            out.len(),
            &mut out_len,
        )
    };
    (status, out_len)
}

fn operations_from(bytes: &[u8]) -> Vec<SystemOperation> {
    let mut cursor = UnpackCursor::new(bytes);
    let ops = operations(&mut cursor).expect("a response decodes");
    finished(&cursor).expect("a response has no trailing bytes");
    ops
}

fn fold_request(
    era: u32,
    view: u32,
    slot: u64,
    current: &[u8],
    path: &[SystemOperation],
) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack(&mut bytes, &Era::new(era));
    pack(&mut bytes, &View::new(view));
    pack(&mut bytes, &Slot(slot));
    bytes.extend_from_slice(current);
    pack_operations(path, &mut bytes);
    bytes
}

/// An intent request: the serving ballot, the configuration and one intent.
fn plan_request(era: u32, view: u32, current: &[u8], intent: &Intent) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack(&mut bytes, &Era::new(era));
    pack(&mut bytes, &View::new(view));
    bytes.extend_from_slice(current);
    pack(&mut bytes, &kind_of(intent));
    match intent {
        Intent::Add {
            system,
            node,
            weight,
        } => {
            pack(&mut bytes, system);
            pack(&mut bytes, node);
            pack(
                &mut bytes,
                &u8::try_from(*weight).expect("a weight fits a byte"),
            );
        }
        Intent::Remove(node) => pack(&mut bytes, node),
        Intent::Replace {
            system,
            node,
            replaced,
        } => {
            pack(&mut bytes, system);
            pack(&mut bytes, node);
            pack(&mut bytes, replaced);
        }
        Intent::MoveLeadership { from, to } => {
            pack(&mut bytes, from);
            pack(&mut bytes, to);
        }
    }
    bytes
}

fn kind_of(intent: &Intent) -> u8 {
    match intent {
        Intent::Add { .. } => 1,
        Intent::Remove(_) => 2,
        Intent::Replace { .. } => 3,
        Intent::MoveLeadership { .. } => 4,
    }
}

#[test]
fn the_planner_protocol_raises_a_held_member_s_weight_by_one_nomination_laden_plan() {
    let request = plan_request(
        3,
        1,
        &configuration(3, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]),
        &Intent::Add {
            system: uvr::ids::HostId::new(9).expect("non-zero"),
            node: NodeId::new(2),
            weight: 2,
        },
    );
    let mut out = [0u8; 256];
    let (status, len) = call(uvr_plan, &request, &mut out);
    assert_eq!(status, UVR_SOLVE_OK);
    let plan = operations_from(&out[..len]);
    assert_eq!(plan.len(), 2, "one increment and its nomination");
    assert!(matches!(plan[0], SystemOperation::Increment(_)));
}

#[test]
fn the_planner_protocol_adds_a_node_and_keeps_the_leader() {
    let request = plan_request(
        3,
        1,
        &configuration(3, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]),
        &Intent::Add {
            system: uvr::ids::HostId::new(11).expect("non-zero"),
            node: NodeId::new(4),
            weight: 0,
        },
    );
    let mut out = [0u8; 1024];
    let (status, len) = call(uvr_plan, &request, &mut out);
    assert_eq!(status, UVR_SOLVE_OK);
    let plan = operations_from(&out[..len]);
    assert!(plan.len() >= 2, "a join and its nomination, at least");
    let fold = fold_request(
        3,
        1,
        10,
        &configuration(3, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]),
        &plan,
    );
    let mut steps = [0u8; 4096];
    assert_eq!(
        call(uvr_fold, &fold, &mut steps).0,
        UVR_SOLVE_OK,
        "the plan folds"
    );
}

#[test]
fn the_planner_protocol_moves_the_leadership_by_one_nomination() {
    let request = plan_request(
        1,
        1,
        &configuration(1, &[(9, 1, 1), (9, 2, 1), (9, 3, 1), (9, 4, 1), (9, 5, 1)]),
        &Intent::MoveLeadership {
            from: NodeId::new(2),
            to: NodeId::new(4),
        },
    );
    let mut out = [0u8; 256];
    let (status, len) = call(uvr_plan, &request, &mut out);
    assert_eq!(status, UVR_SOLVE_OK);
    let plan = operations_from(&out[..len]);
    assert_eq!(plan.len(), 1, "one nomination, no membership change");
    assert!(matches!(plan[0], SystemOperation::Nominate { .. }));
}

#[test]
fn the_planner_protocol_refuses_a_fifth_kind_and_a_short_intent() {
    let current = configuration(3, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]);
    let mut fifth = Vec::new();
    pack(&mut fifth, &Era::new(3));
    pack(&mut fifth, &View::new(1));
    fifth.extend_from_slice(&current);
    fifth.extend_from_slice(&[5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    let mut out = [0u8; 256];
    assert_eq!(call(uvr_plan, &fifth, &mut out).0, UVR_SOLVE_MALFORMED);
    let mut short = Vec::new();
    pack(&mut short, &Era::new(3));
    pack(&mut short, &View::new(1));
    short.extend_from_slice(&current);
    short.push(1);
    assert_eq!(call(uvr_plan, &short, &mut out).0, UVR_SOLVE_MALFORMED);
}

#[test]
fn the_planner_returns_a_path_the_reducer_folds() {
    let mut request = trio(3);
    request.extend(trio(4));
    let mut out = [0u8; 1024];
    let (status, len) = call(uvr_solve, &request, &mut out);
    assert_eq!(status, UVR_SOLVE_OK);
    let path = operations_from(&out[..len]);
    assert!(!path.is_empty());

    let fold = fold_request(1, 1, 2, &trio(3), &path);
    let mut steps = [0u8; 4096];
    let (status, len) = call(uvr_fold, &fold, &mut steps);
    assert_eq!(status, UVR_SOLVE_OK, "the planner's own path must fold");
    let mut cursor = UnpackCursor::new(&steps[..len]);
    let count = count_(&mut cursor, u32::MAX).expect("a step count");
    assert_eq!(count, path.len());
    // The fold is the path's establishing schedule: one slot per path
    // operation, the next era at each slot, and no nomination or view jump.
    let mut base = Snapshot {
        era: Era::new(1),
        order: vec![member(9, 1, 1), member(9, 2, 1), member(9, 3, 1)],
    }
    .inflate()
    .expect("the current configuration is valid");
    let view = View::new(1);
    for (index, op) in path.iter().enumerate() {
        let slot: Slot = unpack(&mut cursor).expect("a slot");
        let era: Era = unpack(&mut cursor).expect("an era");
        let reported: View = unpack(&mut cursor).expect("a view");
        let ops = operations(&mut cursor).expect("a slot's operations");
        assert_eq!(slot, Slot(3 + index as u64));
        assert_eq!(era, Era::new(2 + index as u32));
        assert_eq!(ops, vec![op.clone()]);
        assert_eq!(reported, view);
        base = base.apply(op, slot).expect("the step applies");
    }
    finished(&cursor).expect("no trailing bytes");
}

#[test]
fn an_impossible_target_is_no_plan_not_an_error() {
    let mut request = trio(3);
    request.extend(configuration(0, &[]));
    let mut out = [0u8; 64];
    let (status, len) = call(uvr_solve, &request, &mut out);
    assert_eq!(status, UVR_SOLVE_NO_PLAN);
    assert_eq!(len, 0);
}

#[test]
fn a_short_buffer_reports_the_size_needed() {
    let mut request = trio(3);
    request.extend(trio(4));
    let (status, needed) = call(uvr_solve, &request, &mut []);
    assert_eq!(status, UVR_SOLVE_TOO_SMALL);
    assert!(needed > 0);
    let mut out = vec![0u8; needed - 1];
    assert_eq!(call(uvr_solve, &request, &mut out).0, UVR_SOLVE_TOO_SMALL);
    let mut out = vec![0u8; needed];
    let (status, written) = call(uvr_solve, &request, &mut out);
    assert_eq!((status, written), (UVR_SOLVE_OK, needed));
}

#[test]
fn malformed_requests_are_refused_by_status() {
    let mut out = [0u8; 256];
    let full = trio(3).len() * 2;
    let truncated = &trio(3)[..trio(3).len() - 1];
    assert_eq!(call(uvr_solve, truncated, &mut out).0, UVR_SOLVE_MALFORMED);

    let mut trailing = trio(3);
    trailing.extend(trio(4));
    trailing.push(0);
    assert_eq!(trailing.len(), full + 1);
    assert_eq!(call(uvr_solve, &trailing, &mut out).0, UVR_SOLVE_MALFORMED);

    // A weight the fold cannot produce.
    let overweight = configuration(1, &[(9, 1, 1), (9, 2, 1), (9, 3, 3)]);
    let mut request = trio(3);
    request.extend(overweight);
    assert_eq!(call(uvr_solve, &request, &mut out).0, UVR_SOLVE_MALFORMED);

    // A null request with a length.
    let mut out_len = 0usize;
    let status = unsafe { uvr_solve(std::ptr::null(), 1, std::ptr::null_mut(), 0, &mut out_len) };
    assert_eq!(status, UVR_SOLVE_MALFORMED);
    assert_eq!(out_len, 0);

    // A null output-length pointer.
    let mut request = trio(3);
    request.extend(trio(4));
    let status = unsafe {
        uvr_solve(
            request.as_ptr(),
            request.len(),
            out.as_mut_ptr(),
            out.len(),
            std::ptr::null_mut(),
        )
    };
    assert_eq!(status, UVR_SOLVE_OK);
}

#[test]
fn the_reducer_refuses_an_illegal_operation() {
    let absent = SystemOperation::Increment(uvr::ids::NodeId::new(42));
    let fold = fold_request(1, 1, 2, &trio(3), &[absent]);
    let mut out = [0u8; 256];
    let (status, len) = call(uvr_fold, &fold, &mut out);
    assert_eq!(status, UVR_SOLVE_REFUSED);
    assert_eq!(len, 0);
}

#[test]
fn the_reducer_refuses_non_unit_weights_in_genesis_init() {
    let init = SystemOperation::Init {
        order: vec![member(9, 1, 2), member(9, 2, 1), member(9, 3, 1)],
    };
    let fold = fold_request(
        0,
        0,
        0,
        &configuration(0, &[]),
        &[SystemOperation::Void, init],
    );
    let mut out = [0u8; 256];
    let (status, len) = call(uvr_fold, &fold, &mut out);
    assert_eq!(status, UVR_SOLVE_REFUSED);
    assert_eq!(len, 0);
}

/// A leader request: the configuration, then the view of the ballot.
fn leader_request(current: &[u8], view: u32) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(current);
    pack(&mut bytes, &View::new(view));
    bytes
}

/// The 16 bytes an identity crosses as.
fn identity(node: u128) -> Vec<u8> {
    let mut bytes = Vec::new();
    pack(&mut bytes, &NodeId::new(node));
    assert_eq!(bytes.len(), 16, "an identity is 16 bytes");
    bytes
}

#[test]
fn the_leader_query_answers_the_view_by_arithmetic() {
    let config = configuration(1, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]);
    let mut out = [0u8; 16];
    for (view, node) in [(0, 1), (1, 2), (2, 3), (3, 1), (4, 2)] {
        let request = leader_request(&config, view);
        let (status, len) = call(uvr_leader, &request, &mut out);
        assert_eq!((status, len), (UVR_SOLVE_OK, 16), "view {view}");
        assert_eq!(&out[..len], identity(node), "view {view}");
    }
    // Two identical requests give identical answers: the arithmetic is the
    // request's own property and nothing else exists for it to depend on.
    let request = leader_request(&config, 4);
    let mut first = [0u8; 16];
    let mut second = [0u8; 16];
    assert_eq!(call(uvr_leader, &request, &mut first), (UVR_SOLVE_OK, 16));
    assert_eq!(call(uvr_leader, &request, &mut second), (UVR_SOLVE_OK, 16));
    assert_eq!(first, second);
}

#[test]
fn the_leader_query_skips_a_learner() {
    // A weight-zero learner keeps its succession position and is never a
    // voter: view 0 skips it and selects the first positive-weight member.
    let config = configuration(1, &[(9, 1, 0), (9, 2, 1), (9, 3, 1)]);
    let mut out = [0u8; 16];
    for (view, node) in [(0, 2), (1, 3), (2, 2)] {
        let request = leader_request(&config, view);
        let (status, len) = call(uvr_leader, &request, &mut out);
        assert_eq!((status, len), (UVR_SOLVE_OK, 16), "view {view}");
        assert_eq!(&out[..len], identity(node), "view {view}");
    }
}

#[test]
fn the_void_configuration_answers_no_leader() {
    // Era zero's empty membership is the one admitted configuration that
    // names no voter: well-formed, not an error, and out_len 0.
    let request = leader_request(&configuration(0, &[]), 7);
    let mut out = [0u8; 16];
    let (status, len) = call(uvr_leader, &request, &mut out);
    assert_eq!(status, UVR_SOLVE_NONE);
    assert_eq!(len, 0);
}

#[test]
fn a_short_leader_buffer_reports_the_size_needed() {
    let request = leader_request(&configuration(1, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]), 1);
    let (status, needed) = call(uvr_leader, &request, &mut []);
    assert_eq!(status, UVR_SOLVE_TOO_SMALL);
    assert_eq!(needed, 16);
    let mut out = vec![0u8; needed - 1];
    assert_eq!(call(uvr_leader, &request, &mut out).0, UVR_SOLVE_TOO_SMALL);
    let mut out = vec![0u8; needed];
    let (status, written) = call(uvr_leader, &request, &mut out);
    assert_eq!((status, written), (UVR_SOLVE_OK, needed));
    assert_eq!(&out[..written], identity(2));
}

#[test]
fn malformed_leader_requests_are_refused_by_status() {
    let config = configuration(1, &[(9, 1, 1), (9, 2, 1), (9, 3, 1)]);
    let mut out = [0u8; 16];
    let full = leader_request(&config, 1);

    // The view truncated by one byte.
    assert_eq!(
        call(uvr_leader, &full[..full.len() - 1], &mut out).0,
        UVR_SOLVE_MALFORMED
    );

    // A byte after the view.
    let mut trailing = full.clone();
    trailing.push(0);
    assert_eq!(call(uvr_leader, &trailing, &mut out).0, UVR_SOLVE_MALFORMED);

    // A configuration outside the fold's invariants: a weight above the
    // domain the fold keeps.
    let overweight = leader_request(&configuration(1, &[(9, 1, 1), (9, 2, 1), (9, 3, 3)]), 1);
    assert_eq!(
        call(uvr_leader, &overweight, &mut out).0,
        UVR_SOLVE_MALFORMED
    );

    // A void era carrying members.
    let void_with_members = leader_request(&configuration(0, &[(9, 1, 1)]), 0);
    assert_eq!(
        call(uvr_leader, &void_with_members, &mut out).0,
        UVR_SOLVE_MALFORMED
    );

    // A null request with a length.
    let mut out_len = 0usize;
    let status = unsafe { uvr_leader(std::ptr::null(), 1, std::ptr::null_mut(), 0, &mut out_len) };
    assert_eq!(status, UVR_SOLVE_MALFORMED);
    assert_eq!(out_len, 0);

    // A zero-length request is malformed, null pointer or not.
    let status = unsafe {
        uvr_leader(
            std::ptr::null(),
            0,
            out.as_mut_ptr(),
            out.len(),
            &mut out_len,
        )
    };
    assert_eq!(status, UVR_SOLVE_MALFORMED);
    assert_eq!(call(uvr_leader, &[], &mut out).0, UVR_SOLVE_MALFORMED);

    // A null out_len is accepted.
    let status = unsafe {
        uvr_leader(
            full.as_ptr(),
            full.len(),
            out.as_mut_ptr(),
            out.len(),
            std::ptr::null_mut(),
        )
    };
    assert_eq!(status, UVR_SOLVE_OK);
}
