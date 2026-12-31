# Decision log

The operator's rulings, recorded as given. Entries are dated evidence, not
narrative: each records a decision and its scope.

## 2026-12-31 — clarification of entry 7

"No latency, no loss" means NO REAL latency and no real loss: the messages
are tiny and in memory. The fictional network keeps its simulated logical
latency and jitter — a message or a timeout enters the global sorted queue
with a future logical delivery time ("this is going to happen in 300
milliseconds" is the operator's own example). The network step's scope is
unchanged.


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
