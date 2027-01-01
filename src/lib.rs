//! Sans-I/O Viewstamped Replication Revisited (VRR-2012).
//!
//! `uvr-core` is a library with a C ABI (`docs/uvr-durability-model.md`
//! §12), not a framework. It never tells the host what to do. The whole of
//! it is one total function:
//!
//! ```text
//! tick + message + state -> state + list(messages)
//! ```
//!
//! Nothing in this crate reads a clock, opens a socket, touches a file or
//! spawns a thread. The host owns time, transport, storage, packetization,
//! threading and naming (`docs/uvr-io-obligations.md`, the termination
//! chapter). `docs/architecture.md` records the closed/open rulings and
//! `docs/uvr-durability-model.md` is the normative specification; section
//! references use that document's numbering.
//!
//! Modules: `ids`, `wire`, `configuration`, `journal`, `progress`, `observe`,
//! `invariant`, `quorum`, `message`, `effects`, `backoff`, `lifecycle`,
//! `replica`, `ingress`, `plan`, `solve`, `timeout`, `conformance`, plus
//! `tbio_lifecycle` under its feature; the C ABI seam
//! is `c_abi` (`src/c-abi-seam.rs`) and the WASM host seam is `wasm_seam`
//! (`src/wasm-seam.rs`), gated `wasm`. `replica` splits into `normal` (§4),
//! `view_change` (§9), `transfer` (§4, §10), `reincarnation`
//! (§10, §6.1) and `reconfiguration` (§8.7.1–§8.7.8)
//! (`docs/uvr-durability-model.md`).

// `deny`, not `forbid`: `observe` publishes a POD snapshot through a seqlock
// and `c_abi` crosses the C ABI. Each carries a scoped
// `#[allow(unsafe_code)]` with a doc comment naming the invariant that makes
// it sound (`docs/architecture.md` B1). `forbid` would make those exceptions
// unexpressible and push the unsafety into a separate crate, harder to audit.
#![deny(unsafe_code)]
// Every public item states its intent and the property it must hold, so the
// intent outlives the code that currently implements it.
#![deny(missing_docs)]

// The README's Rust code blocks are doctests: `cargo test --doc` compiles and
// runs them. `#[cfg(doctest)]` keeps this module out of every non-doctest build
// (including normal `cargo test`), and the inner `#![doc = include_str!]` makes
// rustdoc extract the fenced blocks as tests without bloating the crate's
// published API docs. This is the only place README code is exercised, so the
// README stays illustrative and a single source of truth stays compiling.
#[cfg(doctest)]
mod readme_doctests {
    #![doc = include_str!("../README.md")]
}

// The file names carry the architectural layer (`-model` for the pure
// vocabulary, `-check` for the laws over it, `-policy` for pure arithmetic
// advice, `-codec` for the wire, `-seam` for the host joints, `-facet` for a
// read-side view, `-fold` for the shared reduce-left law). Rust module
// identifiers cannot contain a hyphen, so each module keeps its unhyphenated
// name and points at its layered file with `#[path]`: the `ls` broadcasts the
// layer, and every use site and the public API keep their existing spelling.
#[path = "backoff-policy.rs"]
pub mod backoff;
#[path = "configuration-model.rs"]
pub mod configuration;
pub mod conformance;

// The tbio-lifecycle boot-fence example: the boot fence's contract
// ([`crate::tbio_lifecycle::BootFence`], with its
// [`crate::tbio_lifecycle::FenceWord`]), the least implementation of both
// over the [`crate::tbio_lifecycle::Disk`] seam
// (`docs/uvr-io-obligations.md`, the boot-gate chapter §2 and §3). Gated off
// every default build. Unlike the layered `#[path]` modules above, the
// example is a folder module under `src/lifecycle/` because it carries more
// than one file (the contract, the fence, the disk seam).
#[cfg(feature = "tbio-lifecycle")]
#[path = "lifecycle/mod.rs"]
pub mod tbio_lifecycle;

#[path = "effects-model.rs"]
pub mod effects;
#[path = "ids-model.rs"]
pub mod ids;
// The ingress ruling: the slot and ballot discipline every content message
// passes, and the [`crate::ingress::Admitted`] capability its handlers
// require (`-policy`: the decision table is pure arithmetic over the
// frontiers and the ballots; `docs/uvr-durability-model.md` §1.2 and §1.3;
// `docs/uvr-protocols.md`, the ingress-guard drop ratchet chapter).
#[cfg(feature = "c-abi")]
#[path = "c-abi-seam.rs"]
pub mod c_abi;
// The solver's C API: the Planner and the Reducer over flat byte buffers
// (`docs/solver-c-abi.md`). Same feature and same ownership law as the replica
// seam above, minus the state: nothing is retained between calls.
#[cfg(feature = "c-abi")]
#[path = "c-abi-solve.rs"]
pub mod c_abi_solve;
// The runtime-overlap kernel's C API (`docs/runtime-overlap-c-abi.md`): the
// same shape and ownership law again, over the state the caller carries.
#[cfg(feature = "c-abi")]
#[path = "c-abi-overlap.rs"]
pub mod c_abi_overlap;
#[path = "ingress-policy.rs"]
pub mod ingress;
#[path = "invariant-check.rs"]
pub mod invariant;
#[path = "journal-seam.rs"]
pub mod journal;
#[path = "lifecycle-seam.rs"]
pub mod lifecycle;
#[path = "message-model.rs"]
pub mod message;
#[path = "observe-facet.rs"]
pub mod observe;
#[path = "plan-model.rs"]
pub mod plan;
#[path = "progress-model.rs"]
pub mod progress;
#[path = "quorum-check.rs"]
pub mod quorum;
#[path = "reconfiguration-fold.rs"]
pub mod reconfiguration;
pub mod replica;
pub mod solve;
// The adapter between the production reconfiguration fold and the Verus-proved
// reducer (`-adapter`: a pure two-direction mapping over an identity table).
// Same feature and dependency as the overlap seam above: nothing follows
// from the feature beyond the `solver-verus` path crate.
#[cfg(feature = "c-abi")]
#[path = "solve-adapter.rs"]
pub mod solve_adapter;
#[path = "timeout-policy.rs"]
pub mod timeout;
// Host memory and the ABI layout probe: the buffer convention and the one
// layout record every C ABI host marshals the structs through
// (`include/uvr.h`, "Host memory and layout"). Gated `c-abi`, which `wasm`
// implies, so the browser host (`browser/`) and a native host share the same
// three functions: the header declares them unconditionally, and a build that
// withholds them leaves the header's own layout check uncallable.
#[cfg(feature = "c-abi")]
#[path = "wasm-seam.rs"]
pub mod wasm_seam;
#[path = "wire-codec.rs"]
pub mod wire;

/// Compile-time trace logging of protocol state at step boundaries (the
/// `trace` feature). When off, the macro expands to nothing with zero
/// production overhead. Every step boundary, planner branch, fold step and
/// refusal is named at the point it happens.
///
/// Run the suite with tracing on (`docs/testing.md`):
///
/// ```text
/// cargo test --features trace -- --nocapture
/// ```
#[macro_export]
macro_rules! trace {
    ($($arg:tt)*) => {
        #[cfg(feature = "trace")]
        eprintln!($($arg)*);
    };
}
