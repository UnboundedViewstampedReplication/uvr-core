//! Sans-I/O Viewstamped Replication Revisited (VRR-2012).
//!
//! `uvr-core` is a library with a C ABI, not a framework. It never tells the host what
//! to do. The whole of it is one total function,
//!
//! ```text
//! tick + message + state -> state + list(messages)
//! ```
//!
//! and nothing in this crate reads a clock, opens a socket, touches a file, or spawns a
//! thread. The host owns time, transport, storage, packetization, threading and naming.
//! `docs/architecture.md` records what is closed for modification, what is open for
//! extension, and the rulings each module below is judged against. The normative
//! specification is `docs/uvr-durability-model.md`, and every
//! section reference in this crate is to that document.
//!
//! # The modules
//!
//! `ids` (identity newtypes, the durable pair, [`crate::ids::Ballot`], the [`crate::ids::Fault`]
//! taxonomy), `wire` (the normative binary codec), `configuration` (era, membership,
//! weights, the reconfiguration fold), `journal` (the four logical journal
//! capabilities), `progress` (the [`crate::progress::Progress`] record), `observe` (seqlock observation),
//! `invariant` (the closed transition-legality checker), `quorum` (the strategy and the
//! closed intersection gate), `message` (the protocol bodies), `effects` (the host
//! effect vocabulary), `backoff` (the recommended randomized-timeout schedule, as
//! pure arithmetic for the host), `lifecycle` (the boot gate and the typestate
//! marker driver) and `replica` (the plan/publish/confirm pipeline and the
//! lifecycle) carry contract tests. `replica` is split into `normal` (§4
//! [`crate::wire::Tag::Prepare`]/[`crate::wire::Tag::PrepareOk`]/[`crate::wire::Tag::Commit`]), `view_change` (§9),
//! `transfer` (state transfer, §13.1 step 5), `reincarnation` (§10, §6.1) and
//! `reconfiguration` (§8.7.1–§8.7.8).

// `deny`, not `forbid`: `observe` publishes a POD snapshot through a seqlock and the
// future `ffi` module crosses the C ABI. Each will carry one scoped
// `#[allow(unsafe_code)]` with a doc comment naming the invariant that makes it sound
// (decision B1). `forbid` would make those exceptions unexpressible and push the
// unsafety into a separate crate, where it is harder to audit rather than easier.
#![deny(unsafe_code)]
// Every public item states its intent and the property it must hold, so the intent
// outlives the code that currently implements it.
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
// over the [`crate::tbio_lifecycle::Disk`] seam. Gated off every default
// build. Unlike the layered `#[path]` modules above, the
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
// frontiers and the ballots).
#[cfg(feature = "c-abi")]
#[path = "c-abi-seam.rs"]
pub mod c_abi;
#[path = "ingress-policy.rs"]
pub mod ingress;
#[path = "invariant-check.rs"]
pub mod invariant;
#[path = "journal-seam.rs"]
pub mod journal;
#[path = "lifecycle-seam.rs"]
pub mod lifecycle;
#[cfg(feature = "maelstrom")]
#[path = "maelstrom-host/mod.rs"]
#[allow(unsafe_code)]
pub mod maelstrom_host;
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
#[path = "timeout-policy.rs"]
pub mod timeout;
#[path = "wire-codec.rs"]
pub mod wire;

/// Compile-time trace logging of the protocol's internal state at the top and
/// the bottom of processing (the `trace` feature). When the feature is off
/// the macro expands to nothing: the statements it guards are removed from
/// the build entirely, zero production overhead. This is the observability
/// affordance for a downstream host tracing its own problems against the
/// core: every step boundary, planner branch, fold step, and refusal is
/// named at the point it happens.
///
/// Run the suite with tracing on:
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
