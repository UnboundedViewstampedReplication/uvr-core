# The browser cluster emulation

An educational, standalone browser emulation of a small UVR cluster. It is not
Maelstrom and not a test harness: it is a page that runs the real sans-I/O core
as WebAssembly and emulates clocks and a fictional network around it, so the
protocol can be watched working.

中文版：[README.zh-CN.md](README.zh-CN.md)

## The boundary

The boundary is the C ABI seam (`include/uvr.h`; `docs/uvr-durability-model.md`
§12). The host — plain `.mjs` modules in the page — owns time, transport,
storage and naming. The core never sleeps, never sets a timer and never touches
storage.

Every struct the boundary crosses is described by the 25-word ABI layout record
(`uvr_abi_layout`, `UVR_ABI_LAYOUT_WORDS` in `include/uvr.h`). The host holds
its own frozen layout constants and checks the module's record word for word
before it will run; a mismatch names the first disagreeing word and stops the
page. The seam's allocator (`uvr_alloc`) and its free (`uvr_free`) own host
buffers, each buffer freed with the length it was allocated with; a buffer the
seam returns is freed with the seam's own free function.

## The emulation

One global queue of events ordered by `(due, seq)`.

- A timeout is an event. Each replica's local clock ticks at a randomised
  duration; the loop enqueues that replica's tick at that drawn duration —
  one draw, mean ± jitter.
- A message is an event carrying fictional-network latency plus jitter.

The main loop peeks the head of the queue, sleeps the wallclock difference with
`setTimeout`, then drains every due event in order. Each drained event steps
its replica, and the sends the replica emits re-enter the queue. A partition
drops the sends that cross it.

That machinery is `web/scheduler.mjs`: `createEventQueue` owns the `(due,
seq)` order and `createScheduler` paces the loop against an injected clock —
`setTimeout` wrappers in the page, a fake under test — with pause, resume and
speed changes rebasing sim time without loss. `web/config.mjs` exports the
single frozen `SIM_CONFIG`: tick mean and jitter, the primary timeout, the
three-node cluster size, the network's latency and jitter, and the run
namespace; every module that drives the emulation reads those constants, and
the freeze means nothing can rewrite them under the running page.

The transport itself is `web/network.mjs`, the fictional network — mechanics
only: one-way latency, jitter and partition bookkeeping. `createNetwork({
rng, config })` draws each delivery delay as `latencyBaseMs` plus uniform
jitter in `±latencyJitterMs`, floored at 1 ms, from an injected seeded `rng`,
so a run's latencies replay draw for draw. Partitions are bookkeeping over
unordered pairs: `cut(a, b)` equals `cut(b, a)`, `heal(a, b)` restores that
pair, `healAll()` clears them all, and `deliverable(from, to)` is false
exactly when {from, to} is cut — a replica sending to itself never reaches
the network, because the host routes it locally. A crossing send dropped at
emission is booked against the `dropped` counter and surfaced as a frozen
`drop` row by `dropRow(from, to)` for the page log. The simulated logical
latency and jitter stay — no real latency or loss ever enters — and the
layer stays mechanics-only: bookkeeping, never an adversarial rig (no chaos,
no long-haul stress); hold-and-release and duplication are future knobs,
neither built.

## Replicas

The compiled module bytes are fetched once. Each replica is one stamped-out
WebAssembly instance with its own linear memory, so replicas share nothing but
the emulated network. The host sets the host identity and the address book (the
roster) at provision.

Each stamped instance sits behind its own wrapper — the middle module,
`web/middle.mjs` — one isolated object per host id driving its own WASM
instance. The host obligations live inside it: every published step writes
the packed journal through to `localStorage` under
`uvr-sim:<run>:<host>` before its effects are released — by cadence: the
wrapper's first eight writes land unconditionally (the fresh-wrapper
era: first persistence, poison overwrite), and from then on a write lands
only when the packed journal's bytes diverge from the stored copy. A skip
is not a lag: it means storage already holds the live journal exactly, so
no effect ever releases unpersisted and stored ≡ live holds after every
barrier, while a blindly-fast run stops hammering the seam with
identical bytes; each `UVR_APPLY` it sees feeds `UVR_APPLIED` back without
the page ever hearing, and its per-node log records the five row kinds the
flight recorder reads. The page touches only the message-passing
boundary: `step(input)` in — each input stamped with the decision's own
logical time, because the core never arms timers — effects and a named
refusal out, plus the observation accessors.

## The storage seam

Journal records are written to `localStorage` under `uvr-sim:<run>:<host>`.

The flight recorder persists per-node rows behind the same boundary: JTD
records under `uvr-sim:<run>:<host>:row:<n>`, journal checkpoints under
`uvr-sim:<run>:<host>:<seq>`, each parsed, validated and structurally frozen
on read — and the read path fails closed on the first bad record, naming it
and its error pairs. Its persistence policy at blindly-fast speed is a
bounded ring per node: every append evicts the oldest records until the node
is back inside its record-count and byte bounds, so a 10,000-event run holds
a fixed footprint — neither the storage quota nor the write cost grows with
run length — while the newest records, the ones the analysis view reads,
always stand.

The cadence's skip trusts the wrapper's own last written copy: an
externally erased key stays stale until the next real divergence writes
it — nothing in the page writes that bare key mid-run.

The honesty note, stated plainly: the core runs `Stability::Volatile`. The
journal is an observation of a volatile core, not a durability mechanism. The
C ABI seam has provision but no resume or reincarnate, so a restart is a
first-life provision, not a dirty reopen.

## The pages

The progressive concept prototypes are served by the same `make -C browser
serve` command. Open `ui-concept/versions.html` for the review page, then use
the numbered links to compare the three visual treatments directly:

- `ui-concept/versions.html?v=2` — Orbit
- `ui-concept/versions.html?v=3` — Night watch
- `ui-concept/versions.html?v=4` — Signal lanes

`lin-kv.html` is the page to open and run: a three-node cluster actually
running, as one page with a view switcher (`docs/decision-log.md` entry 6) —
four views over the same run. The page's boot composes the mechanics in
`web/main.mjs` (the assembly and the verdict) with the demo's stagecraft:
the clock chains in `web/run-clock.mjs` and the view wiring in
`web/boot-view.mjs`:

- **run** — run, pause, step and the slow speeds (0.1×, 0.25×, 0.5×, 1×,
  4×) beside the cluster's current state: three plain circles on a ring,
  the leader as the double ring, and event dots for what just happened
  (the vocabulary `ui-concept/index.html` reads from: nodes are plain
  circles, the leader is the double ring).
- **cluster** — the three replicas: identity, role (leader or follower,
  stated in words, never colour alone) and their committed and applied
  frontiers.
- **logs** — the flight recorder: each node's rows newest first, read
  through the storage seam's fail-closed `readAll`, so a bad row is
  reported by its name instead of rendered.
- **analysis** — the four-way verdict, derived from the queue, the
  outstanding client operations and the replicas' frontiers: while the
  queue holds records it is `still running`; a drained queue with an
  operation outstanding, or with frontiers that disagree, is `locked up —
  a bug` (the progress law, decision-log entry 5); a drained queue whose
  frontiers agree past zero is `converged`; drained, agreed and at zero is
  `committed nothing`.

The demonstration loads quiet (`docs/decision-log.md` entry 7's
revision): the cluster is provisioned and the four views are readable,
but nothing dispatches until the operator presses run — boot never
auto-starts. The run view offers three consumption modes of the one
queue: a launch (run), a hold (pause), and event-by-event stepping — one
step activation dispatches exactly the queue's `(due, seq)` head,
re-anchors the held clock at that record's own logical time, and
emphasises what it touched: the node on the ring, its frontier row, the
row it wrote in the logs (static markers under `prefers-reduced-motion`).
The slow speeds (0.1× and 0.25×) drive the same queue where each
event is perceivable by eye — the message travel, the landing, the apply.
All of this pacing lives in the view's consumption of the queue: the core
loop stays blindly fast, and the logical times, the `(due, seq)` order and
every protocol timing are exactly what the operator's pace did not touch.
The spontaneous client rate is scheduled in sim time, so it scales with
the pace — at 0.1× the gentle rate is one message every five real
seconds.

Client messages arise spontaneously at a gentle rate and broadcast to
every replica: only the leader answers with effects — the followers record
the refusal — and the operation completes on the first apply carrying its
operation id. The page is light-DOM Web Components over namespaced
`sim:command` CustomEvents whose plain-JSON detail is validated before
dispatch and again before handling. Its accessibility posture is WCAG 2.2
AA: one `h1`, landmarks, a skip link, visible focus, 24px targets (44px
primary), status never by colour alone, polite live regions, reduced-motion
and forced-colours support, reflow at 320px. A battery pins the page's
structure against this specification and fails when they drift.

`unittests.html` is the in-browser diagnostic battery page: the same battery
modules the command line runs. The page renders one junit-style table of the
fixed scenarios — the columns suite, case, pass/fail and time, one row per
scenario — and a print stylesheet, so the whole table prints cleanly from
Chrome's print dialog.

## Contracts

RFC 8927 JTD is the contract at every trust boundary. The two boundary
schemas live in `schemas/`: `sim-event.jtd.json` pins the flight-recorder
record set as a closed `kind`-discriminated union — `tick`, `deliver`,
`send`, `apply` (carrying the operation id for client correlation), `refuse`,
`client`, `fault` and `drop` — and `journal-record.jtd.json` pins the
persisted journal checkpoint (`{host, seq, applied_slot, saved_at,
journal_b64}`), whose `applied_slot` is the state-sync accounting a paused
run reports. The schemas compile through the pinned `jtd-codegen`
`release/0.4.0` into `generated/*.mjs` (committed: `scripts/init.sh` fetches
the generator into the gitignored `.bin/`, and `scripts/codegen.sh`
regenerates when it is present and verifies the committed modules when it is
not — a missing or malformed committed validator is a hard error), and
`web/validators.mjs` re-exports each under one name: `validateSimEvent`,
`validateJournalRecord`. Values are parsed, validated and structurally
frozen after validation: nothing crosses from unknown into application
state unchecked.

## Tooling

The browser runs the exact `.mjs` files in the tree: zero runtime dependencies,
no bundler and no transpilation.

- `bun` and `bunx` are the only package-manager and runner commands.
- TypeScript is the one pinned npm-derived development tool, quarantined under
  `browser/` and never reaching the page: the `typescript` package plus its
  own `@typescript/<platform>` compiler binary and nothing else. It is the
  JSDoc type checker, run with `--noEmit`: there are no `.ts` files, no
  `.d.ts` files, no emit and no transpile. It is pinned to an exact version in
  `package.json` and installed with `bun install --no-save`, so the pin is the
  lock and the set it brings is the checker and its platform binary.
- `jtd-codegen` is a pinned standalone binary fetched by a committed script
  into `browser/.bin/`. The directory is generated tooling and is never
  committed.

Every `.mjs` file is JSDoc-typed and gated by `bunx tsc --noEmit`.

## Checking

At the repository root, `make wasm` builds `browser/wasm/uvr.wasm`, the
wasm32-unknown-unknown cdylib the pages fetch. It is generated output and is
never committed.

In `browser/`:

- `make check` runs the contract codegen step first — regenerating the JTD
  validators from `schemas/` when the pinned generator is present in
  `.bin/`, verifying the committed ones when it is not — then the battery
  modules under bun, then `bunx tsc --noEmit`.
- `make serve` serves the pages at `http://localhost:8271`.

The battery modules run in both runners — under bun on the command line and in
the browser through `unittests.html` — and both load the real
`browser/wasm/uvr.wasm`. A missing artifact is a hard failure naming `make
wasm`.

## Browser baseline

Current evergreen Chrome, Edge, Firefox and Safari. Native ES modules, top-level
`await`, `WebAssembly`, `fetch`, `localStorage` and `AbortController` are the
floor. No legacy transpilation layer sits in the architecture.
