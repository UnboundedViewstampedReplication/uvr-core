//! The host's single logging discipline, stated once and used everywhere
//! the process prints: one stderr line per event, the node's Maelstrom
//! name leading every line, and a fixed lane prefix naming the seam the
//! event belongs to.
//!
//! The line grammar is `<node> <lane>: <event>` — for example
//! `n0 overlap: promise admitted n1`. The lane is the event's fixed
//! prefix vocabulary:
//!
//! - `uvr-init` — the node's own boot, identity, lifecycle and persistence;
//! - `wire` — the transport: decode, attribution and routing faults, and
//!   (behind the trace switch) the per-message chatter;
//! - `core` — the core refused an input the host offered it, the core's
//!   named refusal carried in the event text;
//! - `plan` — the Planner's queue of establishing operations;
//! - `membership` — the membership verbs and their answers;
//! - `overlap` — the runtime-overlap kernel's verdicts, every refusal
//!   named (`docs/runtime-overlap-c-abi.md`);
//! - `address book` — the operator's roster file, transport never
//!   membership (`src/maelstrom-host/address_book.rs`).
//!
//! Levels are used honestly by lane rather than by token: the
//! transition lanes are info-grade, a refused or withheld verdict is
//! warn-grade, and nothing below warn is hidden behind a flag — every
//! line of the default band prints unconditionally on the node's stderr.
//!
//! # The trace switch, and why the trace band is file-bound
//!
//! This application is a stdout/stderr application, and both channels
//! are spoken for: stdout is the Maelstrom wire, stderr is the node log
//! the harness captures and displays, where crashes, refusals and
//! violations must appear clearly and never drown in volume. The default
//! band above belongs on stderr — it is small, and Maelstrom's capture
//! and the tests' needles read it. The per-message trace band does not:
//! it is voluminous — a busy node writes megabytes over a Maelstrom run
//! — and the disk available where the node runs cannot be assumed,
//! cloud or otherwise, so it is **off by default**: a little
//! unfortunate, but simply a consequence of this application's special
//! nature. When it is on it writes to a file and never to stdout or
//! stderr, not one line. The channels belong to the application's
//! protocol, not to logging, so process logging is bound to a file by
//! nature, not by preference — the file-binding and the default-off are
//! both the application's shape, not taste.
//!
//! The switch is `MAELSTROM_UVR_TRACE`, and it names the trace file's
//! path — the same shape of ruling as `MAELSTROM_UVR_STATE_DIR`. Unset or
//! empty (the default) writes nothing anywhere; a non-empty path turns
//! the band on, appending every peer message the node receives, every
//! effect it routes, and the retransmission summary to that file, in the
//! same grammar, one line per event. The file is opened for append, so a
//! restart continues the same trace and every line carries the node's
//! name. There is no default location: the volatile node touches no
//! file, so an operator who wants the trace owns the disk it names. A
//! path the file cannot be opened at refuses the start; a write that
//! fails mid-run (the disk filled) prints one default-band line and
//! stops the band — silence would be a lie about where the logs went.
//! Turning the band on is the first thing to try when a Maelstrom run
//! misbehaves: run the `maelstrom-lin-kv` node locally with the switch
//! on and read the trace before theorising. The switch is read once, at
//! startup ([`start`]).
//!
//! The core's own trace is a different, compile-time thing: the crate's
//! `trace` feature (`src/lib.rs`, the `trace!` macro) expands to nothing
//! unless the binary was built with `--features trace`, so a runtime
//! switch cannot reach it without a rebuild. The host's switch above is
//! the runtime trace; the core's compile-time band stays a developer
//! option, at its gate in `src/lib.rs` and `Cargo.toml`.
//!
//! The node's name is process-global: the harness initialises each
//! process exactly once, so [`start`] is a `OnceLock` pair set at `init`,
//! and a line printed before that honestly says `-` (the
//! undecodable-line paths, which cannot know whose line they failed to
//! decode).

use std::fmt;
use std::io::Write;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

/// The Maelstrom node name this process was initialised as.
static NODE: OnceLock<String> = OnceLock::new();

/// The trace band's sink: the file `MAELSTROM_UVR_TRACE` names, opened
/// for append once at startup. `None` is the off default: the band
/// writes nothing anywhere.
static TRACE: OnceLock<Option<std::fs::File>> = OnceLock::new();

/// Latched when a trace write fails mid-run: the band stops rather than
/// flooding stderr, and the one default-band line it printed on the way
/// out is the whole story.
static TRACE_STOPPED: AtomicBool = AtomicBool::new(false);

/// `MAELSTROM_UVR_TRACE`, the trace band's switch: it names the trace
/// file's path. Unset or empty (the default) keeps the band off; any
/// non-empty path turns the band on, appending to that file. Read once,
/// at startup ([`start`]).
const TRACE_SWITCH: &str = "MAELSTROM_UVR_TRACE";

/// Starts the logging discipline: names the node whose process this is
/// and, when the switch names one, opens the trace file. The first
/// `init` holds — a second one would mean a harness bug, not a new node.
/// Errors when the switch names a path the trace file cannot be opened
/// at; the caller refuses to start on that error, so a missing or
/// unwritable trace file is one clean stderr line and a non-zero exit.
pub(super) fn start(node: &str) -> Result<(), String> {
    let _ = NODE.set(node.to_owned());
    let trace = match std::env::var_os(TRACE_SWITCH) {
        Some(path) if !path.is_empty() => Some(
            std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
                .map_err(|reason| {
                    format!(
                        "the trace file {} cannot be opened for writing: {reason}",
                        path.display()
                    )
                })?,
        ),
        _ => None,
    };
    let _ = TRACE.set(trace);
    Ok(())
}

/// Writes one default-band diagnostic line to stderr: the node's name,
/// the lane's fixed prefix, then the event. One event per line, British
/// English.
pub(super) fn emit(lane: &str, event: fmt::Arguments) {
    eprintln!(
        "{} {}: {}",
        NODE.get().map(String::as_str).unwrap_or("-"),
        lane,
        event
    );
}

/// Writes one trace-band line to the trace file, never to stdout or
/// stderr: the same grammar, the `wire` lane, one line per event. The
/// band is off until the switch names a file, and a write that fails
/// mid-run stops the band after one default-band line on stderr.
///
/// Note: this band cannot use standard output or standard error. This
/// application is unusual — stdout is the Maelstrom wire, and stderr is
/// the node log Maelstrom captures, where crashes, refusals and
/// violations must appear clearly and never drown in volume. The
/// channels belong to the application's protocol, not to logging, so
/// process logging is bound to a file by nature, not by preference. And
/// because the disk available where the node runs cannot be assumed —
/// cloud or otherwise — the trace cannot be on by default: a little
/// unfortunate, but simply a consequence of this application's special
/// nature. The file-binding and the default-off are both the
/// application's shape, not taste.
pub(super) fn trace(event: fmt::Arguments) {
    if TRACE_STOPPED.load(Ordering::Relaxed) {
        return;
    }
    let Some(mut file) = TRACE.get().and_then(Option::as_ref) else {
        return;
    };
    let line = format!(
        "{} wire: {}\n",
        NODE.get().map(String::as_str).unwrap_or("-"),
        event
    );
    if let Err(reason) = file.write_all(line.as_bytes()) {
        TRACE_STOPPED.store(true, Ordering::Relaxed);
        emit(
            "wire",
            format_args!("the trace file failed: {reason}; the trace band stops"),
        );
    }
}

/// One diagnostic line of the default band through the host's single
/// logging discipline (`src/maelstrom-host/logging.rs`): the node's
/// name, the lane's fixed prefix, then the event text. One event per
/// line.
macro_rules! host_log {
    ($lane:literal, $($arg:tt)*) => {
        $crate::maelstrom_host::logging::emit($lane, format_args!($($arg)*))
    };
}

/// One diagnostic line of the trace band: the same grammar as
/// [`host_log!`], written to the trace file `MAELSTROM_UVR_TRACE` names
/// — never to stdout or stderr — and only when the switch names one. The
/// trace band is the `wire` lane's per-message chatter — every peer
/// message the node receives, every effect it routes, the retransmission
/// summary — which is why the lane is fixed here and the band is off by
/// default.
macro_rules! host_trace {
    ($($arg:tt)*) => {
        $crate::maelstrom_host::logging::trace(format_args!($($arg)*))
    };
}
