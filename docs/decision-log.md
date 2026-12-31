# Decision log

The operator's rulings, recorded as given. Entries are dated evidence, not
narrative: each records a decision and its scope.

## 2026-12-31 — the browser demonstration

1. **Purpose.** The browser demonstration is educational content: a micro
   operator console showing the protocol as advertised — strong consistency,
   crash-stop reincarnation, leader failover — where the student's questions
   are answered by action.
2. **The replica shape ("the middle").** A modular wrapper, not middleware:
   an isolated instantiated `.mjs` per replica drives its own WASM instance;
   the wrapper performs the host obligations — localStorage and host calls —
   into the WASM, and the page sees a replica with a clear message-passing
   boundary. Structured programming; no web-slop layers; zero external
   frameworks and dependencies (the vanilla-pod-js law).
3. **The time model.** The core never arms a timer. A timeout is a decision
   with a logical time, exactly as a sent message carries one; both enter the
   one global sorted event queue.
4. **Consumption modes.** A wallclock-paced busy-poll (about 1ms, carrying a
   second or two of IO slack) for the browser, and a fast run with nested
   bounds: a no-progress stall threshold inside a hard event cap.
5. **The progress law.** The demo path is non-adversarial. Progress means
   enough nodes up and reachable, making forward progress. Client messages
   arise spontaneously (broadcast; only the leader responds, or the C ABI is
   queried for leader and log state). The event queue draining empty with
   work outstanding is reported "locked up — a bug". No thousand-point
   assertion suites.
6. **Views.** Views live inside `lin-kv.html` — run, cluster, logs, analysis
   — one page, several views. The two pages of the definition of done stand.
7. **Speed.** Blindly fast: tiny in-memory messages, no latency, no loss.
   Pauses and animation arrive later, purely to slow the show for human eyes.
8. **Fault affordances.** Right-click a node to kill it, isolate it, or shut
   it down cleanly; a power-cycle control for the cluster. Deliberately
   invoked by the operator, never noise in the baseline.
9. **Demonstrable laws.** Crash-stop reincarnation and leader failover must
   be demonstrable and tested. Host obligations: the static (non-stress)
   compliance tests — signals such as reload-configuration and dump-state —
   are mirrored where they matter into the HTML batteries, without emulating
   everything (`docs/uvr-host-compliance.md`, `docs/uvr-io-obligations.md`,
   `docs/uvr-host-notes.md`).
10. **The flight recorder.** Per-node localStorage logs record what each
    replica did; a paused run reports how much state synchronisation a
    restarting node performed.
11. **The adversarial rig.** Kills, partitions and long-haul stress belong to
    the Maelstrom and exhaustive lanes and are never duplicated in the
    browser harness.
12. **Build order.** Walk before run: the minimum demonstration first, built
    up toward the target state in `browser/DEMO.md`.

## 2026-12-31 — clarification of entry 7

"No latency, no loss" means NO REAL latency and no real loss: the messages
are tiny and in memory. The fictional network keeps its simulated logical
latency and jitter — a message or a timeout enters the global sorted queue
with a future logical delivery time ("this is going to happen in 300
milliseconds" is the operator's own example). The network step's scope is
unchanged.

## 2026-12-31 — revision of entry 7 (operator)

The demonstration must be COMPREHENSIBLE TO A HUMAN ON LOAD, like the Raft
animations. Human pacing is pulled forward from the target state and is
required now: the page does NOT auto-start (the operator presses run),
event-by-event stepping exists, and the visible pace slows each event to
perceivable motion. The speed doctrine's substance is unchanged — the core
loop stays unpaced and blindly fast; pacing lives in the view's consumption
(launches, steps and slow-motion drives of the same queue), never in the
protocol's timings.

## 2026-12-31 — the graft rehearsal and the incarnation keyspace

13. **The graft rehearsal (integration path).** Once the demonstration runs
    and the visual work settles, take a CUT of the real machinery (scheduler,
    replica wrapper, fictional network) into the visual prototype's page to
    see it working against live events — the rehearsal before it folds into
    `lin-kv.html`'s view switcher. Until then the visual surface belongs to
    the operator's own tooling.
14. **The journal keyspace becomes incarnation-aware.** The reload
    observations proved the keyspace era-blind: a reloaded boot overwrites the
    dead era's checkpoint under the same run key. The crash-stop
    reincarnation work (glossary F0137/F0170) makes the keyspace carry the
    incarnation, and the state-sync accounting lands with it so "how much
    state did the restart fetch" is answerable per era.

## 2026-12-31 — the UVRScope port (operator)

15. **The UVRScope port (entry 13 grown into a lift-and-shift).** RaftScope's
    SVG rendering (<https://github.com/ongardie/raftscope>, ISC) is ported over
    our own WASM replicas as an adaptor/shim in NEW files
    (`browser/web/uvrscope/`, `browser/uvrscope.html`): the rendering slice
    only — no jQuery, Bootstrap or plugins (entry 2's zero-dependency law).
    ADDITIVE LAW: `browser/lin-kv.html` and `browser/unittests.html` stay
    byte-identical and every existing battery row stays green.
16. **A journal decoder lands first.** Log cells carry per-entry view numbers:
    a pure JS decoder over the packed journal (the Rust encode path is the
    source of truth) lands BEFORE the rendering slices (the operator's ruling
    on the plan's question 1).
17. **Scope rulings on the plan.** The tick-lead arc IS drawn (the draining
    timeout ring, its window spoken in words); click-to-inspect is deferred to
    a later light-DOM detail-panel ticket; playback is forward-only with pause
    and step — no rewind or scrub, `state.js` is not ported.
18. **Hybrid visuals.** RaftScope's layout and scene structure with the demo's
    colour discipline; status is never carried by colour alone.
19. **Port licence.** ISC; the Stanford notice is carried VERBATIM in every
    derived file and in `browser/web/uvrscope/LICENSE.raftscope`; attribution
    is exact and never invented.

## 2026-12-31 — the tape: the front-end/back-end contract (operator)

20. **The deterministic universe.** One seeded PRNG draws everything random —
    the nodes' timeout ticks and the message delays (variation stays; only its
    draw source is pinned). The seed is an arbitrary string, hashed and
    XOR-folded into the PRNG seed. No `Math.random` anywhere in the run: same
    seed and topology produce a byte-identical tape.
21. **The tape.** The simulation runs headless at full speed and everything
    that happens becomes a typed tape event with its logical time: messages
    sent, received (ignored or answered), ticks, journal writes, frontier
    updates, applies, commits, memberships. The host-obligation seams emit the
    events where the facts happen; the tape consumer never sees inside a
    replica or the journal. Runs are generated in slabs of logical time (one
    slab covers a full round: election and selection).
22. **The contract is the tape.** Every event crosses as RFC 8927 JTD —
    `_type` discriminators, barrel validators, parse, validate,
    structuralFreeze, fail closed and name — for the tape, localStorage and
    anything loaded. The UI holds a closed `_type` -> renderer dictionary.
23. **The front end only renders the tape.** A pure function of (tape,
    playhead): play, step, speed, scrub and roll back within the buffered
    slabs, a time slider over the slab, and a seed element. Near the buffer's
    end it asks the backend for the next slab; regeneration happens only on a
    seed or topology change. This REVISES entry 17 (rewind and scrub return,
    free as tape replay) and RESOLVES entry 16 (per-entry facts, view
    included, are stamped at emission — no packed-journal decoder, no Rust
    change). The lane split: backend and frontend are separate build lanes
    over this one contract, with one test agent covering both.
