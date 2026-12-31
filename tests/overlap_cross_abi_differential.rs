//! Cross-implementation differential: the same nine-step Java-example
//! choreography through this crate's C ABI, printed as `status answer` lines
//! in the Zig ABI driver's format. `make check-abi-parity` runs this and the
//! Zig driver over the same steps and diffs the two outputs; this file's
//! lines are the Rust half of that comparison.
#![cfg(feature = "c-abi")]

use uvr::c_abi_overlap::{
    uvr_overlap_abort, uvr_overlap_acceptance, uvr_overlap_cast, uvr_overlap_guards,
    uvr_overlap_install, uvr_overlap_open, uvr_overlap_promise, uvr_overlap_ready,
};
use uvr::wire::{Pack, PackWriter};

fn pack<T: Pack>(bytes: &mut Vec<u8>, value: &T) {
    let needed = value.packed_len();
    let mut field = vec![0u8; needed];
    let mut writer = PackWriter::new(&mut field, needed).expect("field is sized");
    value.pack(&mut writer);
    let written = writer.written();
    bytes.extend_from_slice(&field[..written]);
}

fn pack_number(bytes: &mut Vec<u8>, value: i64) {
    pack(bytes, &u64::try_from(value).unwrap());
}

fn pack_flags_into(flags: &[bool], bytes: &mut Vec<u8>) {
    pack(bytes, &(flags.len() as u32));
    for flag in flags {
        pack(bytes, flag);
    }
}

fn call(
    f: unsafe extern "C" fn(*const u8, usize, *mut u8, usize, *mut usize) -> i32,
    req: &[u8],
) -> (i32, Vec<u8>) {
    let mut len = usize::MAX;
    let status = unsafe { f(req.as_ptr(), req.len(), std::ptr::null_mut(), 0, &mut len) };
    if status != uvr::c_abi_overlap::TOO_SMALL {
        return (status, Vec::new());
    }
    let mut out = vec![0u8; len];
    let status = unsafe {
        f(
            req.as_ptr(),
            req.len(),
            out.as_mut_ptr(),
            out.len(),
            &mut len,
        )
    };
    assert_eq!(status, uvr::c_abi_overlap::OK);
    out.truncate(len);
    (status, out)
}

fn boundary_bytes() -> Vec<u8> {
    let numbers = |bytes: &mut Vec<u8>, items: &[i64]| {
        pack(bytes, &(items.len() as u32));
        for item in items {
            pack_number(bytes, *item);
        }
    };
    let mut bytes = Vec::new();
    numbers(&mut bytes, &[10, 20, 30]);
    numbers(&mut bytes, &[1, 1, 1]);
    numbers(&mut bytes, &[0, 1, 2]);
    pack_flags_into(&[true, false, true], &mut bytes);
    pack_flags_into(&[false, true, true], &mut bytes);
    pack(&mut bytes, &2u32);
    for value in [4, 0, 5, 1, 7] {
        pack_number(&mut bytes, value);
    }
    bytes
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

fn promise(state: &[u8], kind: u8, sender: u32, era: i64, view: i64, valid: bool) -> Vec<u8> {
    let mut bytes = state.to_vec();
    pack(&mut bytes, &kind);
    pack(&mut bytes, &sender);
    pack_number(&mut bytes, era);
    pack_number(&mut bytes, view);
    pack(&mut bytes, &valid);
    bytes
}

fn line(bytes: &mut String, status: i32, answer: &[u8]) {
    bytes.push_str(&format!("{:x} ", status as u32));
    for b in answer {
        bytes.push_str(&format!("{b:02x}"));
    }
    bytes.push('\n');
}

/// The Rust half of `make check-abi-parity`: writes the choreography's nine
/// lines to the file given as the runner's only argument, or, with no
/// argument, asserts them against the committed Zig half.
#[test]
fn the_java_example_choreography_matches_the_zig_abi() {
    let mut lines = String::new();
    let (status, state) = call(uvr_overlap_open, &boundary_bytes());
    line(&mut lines, status, &state);

    let promise_req = promise(&state, 1, 1, 5, 1, true);
    let (status, promised) = call(uvr_overlap_promise, &promise_req);
    line(&mut lines, status, &promised);

    let (status, refused) = call(uvr_overlap_promise, &promise(&promised, 1, 1, 5, 1, true));
    line(&mut lines, status, &refused);

    let cast_req = cast_request(&promised);
    let (status, ready) = call(uvr_overlap_ready, &cast_req);
    line(&mut lines, status, &ready);
    let (status, casted) = call(uvr_overlap_cast, &cast_req);
    line(&mut lines, status, &casted);

    let mut guards_req = casted.clone();
    pack_number(&mut guards_req, 5);
    pack_number(&mut guards_req, 1);
    let (status, guards) = call(uvr_overlap_guards, &guards_req);
    line(&mut lines, status, &guards);

    let (status, aborted) = call(uvr_overlap_abort, &casted);
    line(&mut lines, status, &aborted);

    let mut install_req = casted.clone();
    let numbers = |bytes: &mut Vec<u8>, items: &[i64]| {
        pack(bytes, &(items.len() as u32));
        for item in items {
            pack_number(bytes, *item);
        }
    };
    numbers(&mut install_req, &[7, 7, 8]);
    numbers(&mut install_req, &[3, 4, 4]);
    numbers(&mut install_req, &[0, 0, 1]);
    numbers(&mut install_req, &[100, 200, 300]);
    pack_number(&mut install_req, 7);
    pack_number(&mut install_req, 5);
    pack_number(&mut install_req, 200);
    let (status, install) = call(uvr_overlap_install, &install_req);
    line(&mut lines, status, &install);

    let mut accept_req = Vec::new();
    pack_flags_into(&[false, false, false], &mut accept_req);
    pack_flags_into(&[true, true, true], &mut accept_req);
    pack_number(&mut accept_req, 7);
    pack_number(&mut accept_req, 4);
    pack_number(&mut accept_req, 0);
    pack(&mut accept_req, &2u8);
    pack(&mut accept_req, &2u32);
    pack_number(&mut accept_req, 7);
    pack_number(&mut accept_req, 4);
    pack_number(&mut accept_req, 0);
    pack(&mut accept_req, &true);
    let (status, accepted) = call(uvr_overlap_acceptance, &accept_req);
    line(&mut lines, status, &accepted);

    let path = std::env::var("ZIG_ABI_DIFFERENTIAL").unwrap_or_default();
    if path.is_empty() {
        // Golden comparison: the committed Zig driver's half.
        let golden = std::fs::read_to_string("tests/compliance/zig-abi-golden.txt")
            .expect("the committed Zig ABI golden");
        assert_eq!(golden, lines);
    } else {
        std::fs::write(&path, &lines).expect("write the differential half");
    }
}
