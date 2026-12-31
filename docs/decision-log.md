# Decision log

The operator's rulings of 2026-12-31, garbage-collected to the OPERATIVE set.
Entries later pivoted away are REVERSED: kept as markers — summarised, full
text redacted — never silently deleted, because commits made at those points
in the timeline relate to them. Entry numbers are stable; external records
cite them.

## The rulings

1. **Purpose.** The browser demonstration is educational content: a micro
   operator console showing the protocol as advertised — strong consistency,
   crash-stop reincarnation, leader failover — where the student's questions
   are answered by action.
2. **The replica shape ("the middle").** A modular wrapper, not middleware:
   an isolated instantiated `.mjs` per replica drives its own WASM instance
   and performs the host obligations — localStorage and host calls — into it.
   The page sees a replica with a clear message-passing boundary; structured
   programming, no web-slop layers, zero external frameworks and
   dependencies.
3. **The time model.** The core never arms a timer. A timeout is a decision
   with a logical time, exactly as a sent message carries one; both enter the
   one global sorted event queue.
4. **Consumption modes.** A wallclock-paced busy-poll (about 1ms, carrying a
   second or two of IO slack) drives a page live; a fast run with nested
   bounds (a no-progress stall threshold inside a hard event cap) generates
   history — tape slabs under entries 20-23 — consumed as playback at the
   pace a human can follow.
5. **The progress law.** The demo path is non-adversarial. Progress means
   enough nodes up and reachable, making forward progress. Client messages
   arise spontaneously (broadcast; only the leader responds). The event queue
   draining empty with work outstanding is reported "locked up — a bug". No
   thousand-point assertion suites.
6. **Views.** Views live inside `lin-kv.html` — run, cluster, logs, analysis
   — one page, several views. `uvrscope.html` is the rendering page
   (entry 15). The two pages of the definition of done stand.
7. **Speed and human comprehension.** The core loop stays unpaced and blindly
   fast: tiny in-memory messages, no REAL latency or loss; the fictional
   network keeps simulated logical latency and delay variation. But the
   demonstration must be COMPREHENSIBLE TO A HUMAN ON LOAD, like the Raft
   animations: no auto-start, event-by-event stepping, and a perceivable
   pace. Pacing lives in the view's consumption of the same queue (launch,
   step, slow drive, tape playback), never in the protocol's timings.

   > REVERSED at this point in the timeline (2026-12-31): the original entry
   > 7 — "blindly fast; pauses and animation arrive later" — with the
   > auto-starting page it produced. The operator's first run jittered
   > unreadably with no run button pressed. Commits made under it stand (the
   > engine was never the problem; only the presentation): `5fb6398` and the
   > module work through `81e563a`. The separate "clarification of entry 7"
   > (no real latency or loss; the simulated network stays) and "revision of
   > entry 7" (human comprehension on load) are MERGED into the entry above;
   > later records citing "entry 7's revision" mean this text.

8. **Fault affordances.** Kill, isolate or cleanly shut down a node;
   power-cycle the cluster. Deliberately invoked by the operator, never noise
   in the baseline; target state beyond the minimum demonstration.
9. **Demonstrable laws.** Crash-stop reincarnation and leader failover must
   be demonstrable and tested. Host obligations: the static compliance
   signals (`docs/uvr-host-compliance.md`, `docs/uvr-io-obligations.md`,
   `docs/uvr-host-notes.md`) are mirrored where they matter into the HTML
   batteries, without emulating everything.
10. **The flight recorder.** Per-node localStorage journals record what each
    replica did; a paused run reports how much state synchronisation a
    restarting node performed.
11. **The adversarial rig.** Kills, partitions and long-haul stress belong to
    the Maelstrom and exhaustive lanes and are never duplicated in the
    browser harness.
12. **Build order.** Walk before run: the minimum demonstration first, built
    up toward the target state in `browser/DEMO.md`.

13. > REVERSED — the graft rehearsal: take a cut of the real machinery into
    > the visual prototype's page, as a rehearsal before folding it into
    > `lin-kv.html`'s view switcher. Superseded by the UVRScope lift-and-shift
    > (entry 15) and the tape (entries 20-23), which perform the integration
    > directly over new pages. Commits made under it relate: the port plan
    > recorded at `df6b76d`.

14. **The journal keyspace becomes incarnation-aware.** The reload
    observations proved the keyspace era-blind: a reloaded boot overwrites the
    dead era's checkpoint under the same run key. The crash-stop
    reincarnation work (glossary F0137/F0170) makes the keyspace carry the
    incarnation, and the state-sync accounting lands with it so "how much
    state did the restart fetch" is answerable per era.
15. **The UVRScope port.** RaftScope's SVG rendering
    (<https://github.com/ongardie/raftscope>, ISC) is ported over our own
    WASM replicas as new files (`browser/web/uvrscope/`,
    `browser/uvrscope.html`): the rendering slice only — no jQuery, Bootstrap
    or plugins (entry 2's law). (Its first shim shape — a live observer of the
    assembly — is superseded by entries 21-23: the front end consumes the
    tape.)

    > REVERSED in part at this point in the timeline (2026-12-31, the total
    > pivot, entry 24): the ADDITIVE LAW — `lin-kv.html` and `unittests.html`
    > kept byte-identical with every existing row green. The old live-demo
    > stack is REMOVED from the tree rather than maintained (history keeps
    > it); the test rig and the core stand. Commits made under it relate: the
    > whole demonstration build `643f45b`..`0239f93`.

16. > REVERSED — a JS packed-journal decoder first, so log cells carry
    > per-entry view numbers. The packed entry stamps ERA, not view, and the
    > tape resolves the question at emission (entry 23): facts are stamped
    > where they happen — no decoder, no Rust change. Ticket 1627 was raised
    > and superseded under this entry; commits relate: `df6b76d`.

17. **Rendering scope.** The tick-lead arc IS drawn (the draining timeout
    ring, its window spoken in words). Click-to-inspect is deferred to a
    later light-DOM detail-panel ticket (1635).

    > REVERSED in part at this point in the timeline (by entry 23):
    > forward-only playback without rewind or scrub. A tape is replayable —
    > scrub and roll back are free. Commits relate: `8bd6638`.

18. **Hybrid visuals.** RaftScope's layout and scene structure with the demo's
    colour discipline; status is never carried by colour alone.
19. **Port licence.** ISC; the Stanford notice is carried VERBATIM in every
    derived file and in `browser/web/uvrscope/LICENSE.raftscope`; attribution
    is exact and never invented.
20. **The deterministic universe.** One seeded PRNG draws everything random —
    the nodes' timeout ticks and the message delays (variation stays; only
    its draw source is pinned). The seed is an arbitrary string, hashed and
    XOR-folded into the PRNG seed. No `Math.random` anywhere in the run: the
    same seed and topology produce a byte-identical tape.
21. **The tape.** The simulation runs headless at full speed and everything
    that happens becomes a typed tape event with its logical time: messages
    sent, received (ignored or answered), ticks, journal writes, frontier
    updates, applies, commits, memberships. The host-obligation seams emit
    the events where the facts happen; the tape consumer never sees inside a
    replica or the journal. Runs are generated in slabs of logical time (one
    slab covers a full round: election and selection).
22. **The contract is the tape.** Every event crosses as RFC 8927 JTD —
    `_type` discriminators, barrel validators, parse, validate,
    structuralFreeze, fail closed and name — and the contract applies at EVERY
    seam where things pass between components (queue to tape, tape to player,
    player to renderer, and every component-to-component event), not only the
    outer boundary. The backend is true to type at emission; the UI holds a
    closed `_type` to renderer dictionary. A message receive is ONE `msg_recv`
    event with `outcome: ignored | answered`; the Worker's `postMessage`
    frames are the same contract, validated both directions.
23. **The front end only renders the tape.** A pure function of (tape,
    playhead): play, step, speed, scrub and roll back within the buffered
    slabs, a time slider over the slab, and a seed element. Near the buffer's
    end it asks the backend for the next slab; regeneration happens only on a
    seed or topology change. The lane split: backend and frontend are
    separate build lanes over this one contract, with one test agent covering
    both.
24. **The total pivot: removal over maintenance.** The committed live-demo
    page stack is prior art — "ladders to learning... they've outlived their
    purposes." It is git-REMOVED after a clean commit (history preserves it):
    NO backwards compatibility, NO additive maintenance, the right
    architecture only. The core (sans-IO WASM, the middle wrappers, the
    scheduler and queue, the fictional network, the store) and the test rig
    (`unittests.html`, the batteries) stand as the tape programme's
    foundation. Slab generation runs in a Web Worker from day one (JTD frames
    over `postMessage`, entry 22); the render loop never blocks.
25. **The seed and the PRNG.** The PRNG is backend-world: the Worker driving
    slab generation owns the seed and the stream — available wherever draws
    happen through an `.mjs` seam outside the sans-IO core, never
    `Math.random` or `crypto.getRandomValues`. The ALGORITHM IS THE
    IMPLEMENTER'S CALL (do not be prescriptive): any cheap, high-quality
    fixed-seed generator that draws bit-identically across engines — a Rust
    crate compiled into the WASM is permitted. The page carries the seed;
    reloading sets the Worker's seed; editing the seed RE-INITIALISES the
    world at t=0 (entry 20's restart; no fork). A fixed DEFAULT seed starts
    every run and every test; a seed-specific battery exists only for a
    seed-bound bug.
26. **Slab and buffer are parameters.** Defaults: slab = 10 000 logical ms
    (the first slab renders the first ten seconds); the buffer starts with
    one generated plus one preloaded (twenty seconds); the refill threshold
    is 80% of the buffered window; the worst case is two slabs. All are
    tunable. Do not over-engineer the refill — a scrub-to-end that refills is
    accepted — and MEASURE how long a slab takes to generate during testing.

27. **One mathematical architecture, interchangeable algorithm expressions.**
    The abstract capabilities are **solver**, **fold** and **pivot**. In the
    current concrete expression they are the **Planner**, **Reducer** and
    **runtime-overlap kernel**. The Planner checks its candidate plans with
    the Reducer; at a committed reconfiguration upcall the host invokes the
    Reducer; during execution the leader invokes the overlap kernel to perform
    the pivot. These names describe roles in the mathematics and this
    expression, not an application architecture. The C ABI is an embedding
    seam for these algorithmic capabilities, not a requirement to expose host
    obligations as algorithm APIs. Rust is the current preferred expression;
    Zig, Java, Rattle or later languages may provide interchangeable
    expressions without porting the host.

28. **Harnesses make host boundaries visible.** The Python Maelstrom
    experiment is a lightweight host and FFI harness. Python owns its
    application and host obligations and selects the core implementation;
    Rust or Zig supplies the algorithmic implementation behind the shared C
    ABI. The browser is a separate host arrangement: JavaScript and WebAssembly
    demonstrate the algorithm inside browser-provided host machinery. The
    separate TigerBeetle-derived boot-fence example demonstrates heavier host
    obligations and is not part of either lightweight host. No harness host
    becomes part of the solver/fold/pivot mathematics merely because it is
    written in the language used by one implementation.

29. **Testing follows the onion across languages.** Every implementation
    retains its own native proofs, exhaustive finite-domain checks and
    property tests; C ABI parity does not replace evidence about a language's
    internals. A Python black-box harness compares the implementations over
    the shared C ABI domain. The Maelstrom host then exercises each selected
    implementation in the slow randomized system harness. Browser checks
    cover the separate JavaScript/WebAssembly host. Per-call C ABI operations
    are stateless: pivot runtime bytes are returned and carried by the host
    between calls, making the pivot a sequence of explicit state transitions.

    > Implementation state at the ruling: the Rust implementation, native
    > language test suites and Zig native suite exist. Zig has not yet
    > exported the complete planner/reducer/pivot C ABI, and Python does not
    > yet select a Zig core for the Maelstrom host. The ruling describes the
    > target architecture; it does not record those unfinished seams as done.
