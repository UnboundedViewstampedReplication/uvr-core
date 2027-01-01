//! Host memory and the ABI layout probe, for every build of the C ABI.
//!
//! A host cannot know the compiler's struct layout, so this seam publishes
//! the layout record `uvr_abi_layout` computes from `std::mem::size_of` and
//! `std::mem::offset_of!` — one source of truth — and the host checks its own
//! frozen constants against that record before it will run
//! (`include/uvr.h`, "Host memory and layout"; `docs/uvr-durability-model.md`
//! §12). The browser emulation (`browser/`) is one such host: it runs this
//! crate as a WebAssembly module and marshals the C ABI of [`crate::c_abi`]
//! from JavaScript. A native host reaches the same three functions from
//! `cargo build --features c-abi`, the build `include/uvr.h` documents, so
//! the two hosts hold one record and cannot disagree about it.
//!
//! The allocation convention is exactly `crate::c_abi`'s buffer convention:
//! a buffer is `len` bytes of alignment 1, freed with the same length it was
//! allocated with, so a buffer releases identically whichever seam produced
//! it. A buffer a seam returns is released with that seam's own free
//! function.
//!
//! # Soundness
//!
//! `#![allow(unsafe_code)]` is scoped to this module, following the `c_abi`
//! pattern. The invariant that makes each export sound is the C ABI's own
//! borrow law: `uvr_alloc` returns a freshly boxed slice of `len` zeroed
//! bytes and nothing else refers to it; `uvr_free` is its null-safe inverse
//! and may be called exactly once per buffer with the matching length;
//! `uvr_abi_layout` writes into a caller buffer only when `count` covers the
//! record, and copies plain integers. No pointer outlives its call, no Rust
//! reference is formed from a pointer without its length, and no callback
//! crosses the boundary.

#![allow(unsafe_code)]

use std::mem::{offset_of, size_of};

use crate::c_abi::{CBytes, CEffect, CId, CInput, CMember, COperationId};

/// The ABI layout record's word count: one version word, then the sizes and
/// field offsets of the C ABI structs in `include/uvr.h` order.
const LAYOUT_WORDS: usize = 25;

/// Allocates `len` zeroed bytes of host memory and returns them as one
/// buffer (`include/uvr.h`, "Host memory and layout"). The buffer is
/// `len` bytes of alignment 1 and is released with [`uvr_free`] and the same
/// length. A zero length allocates an empty buffer, which is still released
/// with [`uvr_free`].
///
/// # Safety
///
/// The allocation is a freshly boxed slice of `len` zeroed bytes and nothing
/// else refers to it: the caller alone may read and write exactly those
/// `len` bytes, and must release the buffer with [`uvr_free`] and the same
/// length, exactly once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_alloc(len: usize) -> *mut u8 {
    let boxed = vec![0u8; len].into_boxed_slice();
    Box::into_raw(boxed).cast()
}

/// Releases a buffer [`uvr_alloc`] produced, with the length it was
/// allocated with. Null-safe: a null `data` is a no-op whatever `len` says.
/// A buffer a seam returned is released with that seam's own free function,
/// never with this one.
///
/// # Safety
///
/// `data` must be a buffer [`uvr_alloc`] produced — or null, which upholds
/// no obligation — and the call must happen exactly once per buffer, with
/// the matching `len`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_free(data: *mut u8, len: usize) {
    if data.is_null() {
        return;
    }
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(data, len)) });
}

/// Writes the ABI layout record into `out` and returns its word count
/// (`include/uvr.h`, "Host memory and layout"). When `count` is below the
/// record's word count, nothing is written and the return value is the count
/// needed — the TOO_SMALL convention of `docs/solver-c-abi.md`. A null `out`
/// writes nothing. Words in order: version (1), sizeof uvr_id, sizeof
/// uvr_operation_id, sizeof uvr_bytes, offsetof uvr_bytes.data, offsetof
/// uvr_bytes.len, sizeof uvr_member, offsetof uvr_member.system, offsetof
/// uvr_member.node, offsetof uvr_member.weight, sizeof uvr_input, offsetof
/// uvr_input.kind, offsetof uvr_input.tick, offsetof uvr_input.from,
/// offsetof uvr_input.operation_id, offsetof uvr_input.payload, offsetof
/// uvr_input.slot, offsetof uvr_input.ballot, sizeof uvr_effect, offsetof
/// uvr_effect.kind, offsetof uvr_effect.to, offsetof uvr_effect.message,
/// offsetof uvr_effect.slot, offsetof uvr_effect.operation_id, offsetof
/// uvr_effect.payload.
///
/// # Safety
///
/// The call writes plain integers into the caller buffer only when `count`
/// covers the record: `out` must then be valid for `UVR_ABI_LAYOUT_WORDS`
/// writes of `u32`. A null `out` or a short `count` writes nothing and
/// upholds no obligation.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn uvr_abi_layout(out: *mut u32, count: usize) -> usize {
    let words: [u32; LAYOUT_WORDS] = [
        1,
        size_of::<CId>() as u32,
        size_of::<COperationId>() as u32,
        size_of::<CBytes>() as u32,
        offset_of!(CBytes, data) as u32,
        offset_of!(CBytes, len) as u32,
        size_of::<CMember>() as u32,
        offset_of!(CMember, system) as u32,
        offset_of!(CMember, node) as u32,
        offset_of!(CMember, weight) as u32,
        size_of::<CInput>() as u32,
        offset_of!(CInput, kind) as u32,
        offset_of!(CInput, tick) as u32,
        offset_of!(CInput, from) as u32,
        offset_of!(CInput, operation_id) as u32,
        offset_of!(CInput, payload) as u32,
        offset_of!(CInput, slot) as u32,
        offset_of!(CInput, ballot) as u32,
        size_of::<CEffect>() as u32,
        offset_of!(CEffect, kind) as u32,
        offset_of!(CEffect, to) as u32,
        offset_of!(CEffect, message) as u32,
        offset_of!(CEffect, slot) as u32,
        offset_of!(CEffect, operation_id) as u32,
        offset_of!(CEffect, payload) as u32,
    ];
    if count < LAYOUT_WORDS || out.is_null() {
        return LAYOUT_WORDS;
    }
    unsafe { std::ptr::copy_nonoverlapping(words.as_ptr(), out, LAYOUT_WORDS) };
    LAYOUT_WORDS
}
