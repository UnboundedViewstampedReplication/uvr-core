# The browser build and test runbook

The standing process for building and testing the browser cluster emulation.
Four lanes, one discipline: the red/green loop, the Chrome harness loop, the
gates, and the record-keeping that makes every claim checkable.

## Lanes and ownership

- **mimo-flash, the builder.** Owns the product: the Rust seams, the wasm
  artifact, the `web/` modules and the pages. Builds every behaviour red then
  green and keeps the build lanes green.
- **glm-flash, the test-rig owner and end-to-end engineer.** Owns the test
  rig (`browser/test/`, `browser/unittests.html`) and the browser end-to-end
  loop. Works with vision: screenshots are evidence. May change product code
  where that makes behaviour testable.
- **pro, the strategic reserve.** Reviews, refactors and simplifies; runs the
  readability pass before any feature is called finished; takes over
  blockers and lane conflicts. Pro claims none of the lanes' files.

A file belongs to the lane that owns it; a change to another lane's file goes
through its owner or the orchestrator. The orchestrator owns the
before-commit gate and the commit itself.

## The red/green loop

Every behaviour lands the same way.

1. Write the failing scenario first: one named row in the fixed scenario set,
   a `.mjs` battery that runs in both runners.
2. Run it and keep the red result: it fails, and the failure names the
   reason. A scenario that cannot fail for a stated reason is not a scenario.
3. Make the minimum production change that turns it green. Cause and fix
   language is earned only by having run both the red and the green.
4. Re-run green: the scenario, its battery, and the gates below.

A reproduction that passes with no production change is recorded `resolved
unreproducible`, and no fix is made. A scaffolding test that an exhaustive
battery later duplicates is pruned: the pruning is deliberate, named in a
GitHub issue, and never silent.

## The Chrome harness loop

The battery modules run in two runners over the same files: `bun
test/run.mjs` on the command line and `browser/unittests.html` in Chrome.

1. `make wasm` at the repository root, then `make -C browser serve`.
2. Open `http://localhost:8271/unittests.html` with DevTools: the served URL
   for `browser/unittests.html` under `make -C browser serve`. A reused server
   means `Errno 48` is harmless. The page renders the whole fixed scenario set
   as one JUnit-style table — suite, case, pass/fail, time, one row per
   scenario — and the table prints from Chrome as the suite's record.
3. Open `browser/uvrscope.html`: the demonstration of the definition of done,
   tape to renderer — the cluster runs on the canvas (nodes as dots, events as
   flashes) with its controls. The cluster is three replicas:
   `SIM_CONFIG.replicaCount = 3` is the definition of a run, not a tuning knob.
4. Screenshots are the end-to-end evidence: the rendered table, and the
   canvas at the moment each fixed scenario's outcome is visible. The
   end-to-end engineer reads the screenshots as a user would.

The in-browser loop is never a substitute for the gates: the page proves the
served module graph, the gates prove the tree.

## The gates

- `make wasm` — builds `browser/wasm/uvr.wasm` and
  `browser/wasm/uvr-timeline.wasm`, the generated artifacts the pages fetch.
  They are never committed.
- `make -C browser check` — installs the pinned TypeScript development tool,
  runs the contract codegen/verify and syntax passes, the batteries under bun,
  then `bunx tsc --noEmit`. Every `.mjs` is JSDoc-typed and checked here; the
  browser runs the exact files in the tree.
- `cargo test --features wasm` — the wasm32 export and memory-marshalling
  contract tests, plus the whole Rust suite. This checks the browser's Rust
  WASM integration; it is not the modular Planner/Reducer/pivot C ABI parity
  lane. Scope a run to the touched test binary first, then take one full run.
- The pre-push hook — the fast lane every branch push runs: fmt, clippy,
  the `serde` and `c-abi` test lanes. Activate once
  with `git config core.hooksPath .githooks`. None of it is a Maelstrom
  run: only a nemesis run under `maelstrom/` is.
- Before any commit: `cargo fmt -- --check` and `cargo clippy --all-targets
  --features wasm -- -D warnings`, with `RUSTFLAGS` and `RUSTDOCFLAGS`
  exported to `-D warnings`. Warnings are errors everywhere; a proof that
  passes with a warning is no proof.

## Tee and timeout discipline

Every command runs under an explicit `timeout`, and its output is teed to
`.tmp/clobber_<lane>_<NN>.txt` with the number advancing per tee — one file,
one writer, never another lane's band. The tee'd file is the record: read it
from disk instead of tailing a live stream, and grep it on error instead of
re-running the command. No `head`, `tail`, or filter sits between the command
and its tee.

## Compaction cadence

A lane's context is compacted every two major interactions. Never compact
before or during a small follow-on fix: the fix is cheap now and expensive
after the context that carries it is gone. Compaction is planned into the
work between features, never into the middle of one.

## Commits

Commit little and often. Every green gate boundary is a commit point: a
change that is good enough to trust is good enough to commit, and a long-lived
uncommitted tree is unreviewable. Commits describe the change as delivered,
carry no internal tracking identifiers, and land through the orchestrator's
before-commit gate.
