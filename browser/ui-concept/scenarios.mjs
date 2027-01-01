/**
 * The concept's teaching scripts, stated as the same data structure the
 * demonstration runs on: a global queue of events ordered by `(due, seq)`.
 * A script is a list of steps with relative logical times, in any authoring
 * order; `expandScript` normalises it into the sorted queue `(due, seq)`,
 * where `seq` is the step's insertion position — the demo's own queue law,
 * which is why ties resolve by insertion order.
 *
 * The vocabulary of steps:
 * - `state`  — a replica's role: leader | follower | candidate | crashed |
 *   reincarnating | isolated.
 * - `extent` — how far a replica's own ledger extends (its log distance).
 * - `tick`   — a timeout: an event with a due time; the ring drains from
 *   `due - arm` to `due`.
 * - `msg`    — a message from one host to another with logical sent and
 *   arrive times; `ghost: true` marks one nobody receives.
 * - `sync`   — the state-synchronisation stream a reincarnating replica
 *   fetches; drawn thick, with its accounting label.
 * - `client` — a client event leaving the client (host `@`) toward a
 *   replica, with its own arrive time.
 * - `commit` — the commit point moves to a ledger index.
 * - `note`   — the watching caption under the title.
 *
 * Hosts are letters ("A", "B", "C"); the client is "@".
 */

/**
 * One scripted event with its logical due time. The `kind` picks the
 * meaning; the remaining fields depend on the kind, so every payload field
 * is optional in the type and required by its kind in the script's prose.
 *
 * @typedef {object} ScriptStep
 * @property {string} kind one of the STEP_KINDS vocabulary
 * @property {number} due the logical time, ms
 * @property {string} [host] a replica letter ("A", "B", "C")
 * @property {string} [role] leader | follower | candidate | crashed |
 *   reincarnating | isolated
 * @property {number} [index] a ledger index (extent, commit)
 * @property {number} [arm] the tick ring's drain length, ms before due
 * @property {string} [from] sender host, or "@" for the client
 * @property {string} [to] recipient host, or "@" for the client
 * @property {string} [label] the arrow's or the stream's label
 * @property {number} [sent] a message's logical send time, ms
 * @property {number} [arrive] a message's logical arrive time, ms
 * @property {boolean} [ghost] true when nobody receives the message
 * @property {string} [text] a note's caption
 */

/**
 * A step as it sits in the expanded queue: the authored step plus its
 * insertion `seq`, which `(due, seq)` ordering requires.
 *
 * @typedef {ScriptStep & { seq: number }} QueuedStep
 */

/**
 * The kinds `expandScript` accepts. Restated by the scenario battery; a
 * kind added to one and not the other fails that battery loudly.
 *
 * @type {string[]}
 */
const STEP_KINDS = ["state", "extent", "tick", "msg", "sync", "client", "commit", "note"];

/**
 * A validated, sorted copy of `steps`: each step carries its insertion
 * `seq`, ordered by `(due, seq)`. The input is not mutated.
 *
 * @param {ScriptStep[]} steps
 * @returns {QueuedStep[]}
 * @throws {Error} on an unknown kind, a non-finite or negative due, or a
 *   non-object step.
 */
export function expandScript(steps) {
  return steps
    .map((step, seq) => {
      if (step === null || typeof step !== "object") {
        throw new Error(`expandScript: step ${seq} is not an object`);
      }
      if (!STEP_KINDS.includes(step.kind)) {
        throw new Error(`expandScript: step ${seq} has an unknown kind (${String(step.kind)})`);
      }
      if (!Number.isFinite(step.due) || step.due < 0) {
        throw new Error(`expandScript: step ${seq} has a non-finite or negative due (${String(step.due)})`);
      }
      return { ...step, seq };
    })
    .sort((left, right) => (left.due - right.due) || (left.seq - right.seq));
}

/**
 * The script's span: the last due in the queue, zero for an empty script.
 * The page uses it to bound playback and to scale the scrubber.
 *
 * @param {ScriptStep[]} steps
 * @returns {number}
 */
export function scriptSpan(steps) {
  let span = 0;
  for (const step of steps) {
    if (!Number.isFinite(step.due) || step.due < 0) {
      throw new Error(`scriptSpan: step has a non-finite or negative due (${String(step.due)})`);
    }
    if (step.due > span) {
      span = step.due;
    }
  }
  return span;
}

/**
 * The baseline every script opens from: three nodes, leader A, the ledger
 * at index 2, both followers caught up to the commit point.
 *
 * @param {string} intro the watching caption
 * @returns {ScriptStep[]}
 */
function baseline(intro) {
  return [
    { due: 0, kind: "state", host: "A", role: "leader" },
    { due: 0, kind: "state", host: "B", role: "follower" },
    { due: 0, kind: "state", host: "C", role: "follower" },
    { due: 0, kind: "extent", host: "A", index: 2 },
    { due: 0, kind: "extent", host: "B", index: 2 },
    { due: 0, kind: "extent", host: "C", index: 2 },
    { due: 0, kind: "commit", index: 2 },
    { due: 0, kind: "note", text: intro },
  ];
}

/**
 * The five canned scenarios, one protocol fact each. Times are logical
 * milliseconds from the run's start.
 *
 * @type {Record<string, ScriptStep[]>}
 */
export const SCENARIOS = {
  // (a) Normal operation: one client event makes the full walk — client,
  // leader, quorum, commit point, reply — twice, so the rhythm reads.
  normal: [
    ...baseline("watch: one client event makes the full walk — client, quorum, commit point, reply"),
    { due: 100, kind: "tick", host: "A", arm: 400 },
    { due: 250, kind: "tick", host: "B", arm: 400 },
    { due: 400, kind: "tick", host: "C", arm: 400 },
    { due: 500, kind: "client", label: "x := 1", arrive: 700, to: "A" },
    { due: 700, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 700, arrive: 900 },
    { due: 700, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 700, arrive: 940 },
    { due: 900, kind: "extent", host: "B", index: 3 },
    { due: 940, kind: "extent", host: "C", index: 3 },
    { due: 960, kind: "commit", index: 3 },
    { due: 1300, kind: "msg", from: "A", to: "@", label: "ok", sent: 1300, arrive: 1500 },
    { due: 1700, kind: "client", label: "x := 2", arrive: 1900, to: "A" },
    { due: 1900, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 1900, arrive: 2100 },
    { due: 1900, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 1900, arrive: 2140 },
    { due: 2100, kind: "extent", host: "B", index: 4 },
    { due: 2140, kind: "extent", host: "C", index: 4 },
    { due: 2160, kind: "commit", index: 4 },
    { due: 2500, kind: "msg", from: "A", to: "@", label: "ok", sent: 2500, arrive: 2700 },
  ],

  // (b) Leader failover: the leader dies; the survivors' tick rings drain;
  // the first tick's owner stands and the client follows it. The teaching
  // fact: failover is driven by timeouts — decisions at logical times —
  // not by messages.
  failover: [
    ...baseline("watch: A dies at 800 — the survivors' tick rings drain, and B's view wins"),
    { due: 250, kind: "tick", host: "A", arm: 500 },
    { due: 350, kind: "tick", host: "B", arm: 150 },
    { due: 500, kind: "tick", host: "C", arm: 150 },
    { due: 800, kind: "state", host: "A", role: "crashed" },
    { due: 900, kind: "note", text: "A is dead. The survivors keep ticking: a tick fires when its ring empties." },
    { due: 1400, kind: "tick", host: "B", arm: 400 },
    { due: 1440, kind: "tick", host: "C", arm: 400 },
    { due: 1450, kind: "state", host: "B", role: "leader" },
    { due: 1460, kind: "note", text: "B's tick fired first — B stands for the new view and the client follows it." },
    { due: 2000, kind: "client", label: "x := 3", arrive: 2200, to: "B" },
    { due: 2200, kind: "msg", from: "B", to: "A", label: "ledger +1", sent: 2200, arrive: 2400 },
    { due: 2200, kind: "msg", from: "B", to: "C", label: "ledger +1", sent: 2200, arrive: 2440 },
    { due: 2400, kind: "extent", host: "A", index: 5 },
    { due: 2440, kind: "extent", host: "C", index: 5 },
    { due: 2480, kind: "commit", index: 5 },
    { due: 2800, kind: "msg", from: "B", to: "@", label: "ok", sent: 2800, arrive: 3000 },
  ],

  // (c) Crash-stop reincarnation: a follower dies mid-walk; the pair keeps
  // committing; the same circle returns empty and fetches state before it
  // serves again. The teaching fact: the world does not wait.
  reincarnate: [
    ...baseline("watch: C dies mid-walk at 600 — the pair keeps committing; C returns empty and fetches"),
    { due: 300, kind: "tick", host: "A", arm: 300 },
    { due: 600, kind: "state", host: "C", role: "crashed" },
    { due: 700, kind: "client", label: "x := 4", arrive: 900, to: "A" },
    { due: 900, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 900, arrive: 1100 },
    { due: 920, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 920, arrive: 1120, ghost: true },
    { due: 1000, kind: "note", text: "C is dead. Sends to C are dropped; nobody waits for C." },
    { due: 1100, kind: "extent", host: "B", index: 3 },
    { due: 1140, kind: "commit", index: 3 },
    { due: 1700, kind: "client", label: "x := 5", arrive: 1900, to: "A" },
    { due: 1900, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 1900, arrive: 2100 },
    { due: 2100, kind: "extent", host: "B", index: 4 },
    { due: 2140, kind: "commit", index: 4 },
    { due: 2400, kind: "state", host: "C", role: "reincarnating" },
    { due: 2420, kind: "note", text: "C restarts at 2400: the same circle, an empty ledger — fetch state first." },
    { due: 2450, kind: "sync", from: "A", to: "C", label: "128 KiB · 2 records", sent: 2450, arrive: 3250 },
    { due: 3250, kind: "extent", host: "C", index: 4 },
    { due: 3270, kind: "state", host: "C", role: "follower" },
    { due: 3290, kind: "note", text: "Reincarnated: C fetched state, then serves again." },
    { due: 3600, kind: "client", label: "x := 6", arrive: 3800, to: "A" },
    { due: 3800, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 3800, arrive: 4000 },
    { due: 3800, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 3800, arrive: 4040 },
    { due: 4000, kind: "extent", host: "B", index: 5 },
    { due: 4040, kind: "extent", host: "C", index: 5 },
    { due: 4080, kind: "commit", index: 5 },
  ],

  // (d) Isolate: a boxed node can neither send nor receive; the majority
  // carries on. The teaching fact: availability is a majority property;
  // reachability, not existence, is what the box takes away.
  isolate: [
    ...baseline("watch: C is boxed at 600 — the pair A,B keeps committing; C can neither send nor receive"),
    { due: 300, kind: "tick", host: "A", arm: 300 },
    { due: 600, kind: "state", host: "C", role: "isolated" },
    { due: 800, kind: "client", label: "x := 7", arrive: 1000, to: "A" },
    { due: 1000, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 1000, arrive: 1200 },
    { due: 1020, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 1020, arrive: 1220, ghost: true },
    { due: 1300, kind: "note", text: "The pair commits; sends crossing the box are dropped." },
    { due: 1200, kind: "extent", host: "B", index: 3 },
    { due: 1240, kind: "commit", index: 3 },
    { due: 1600, kind: "client", label: "x := 8", arrive: 1800, to: "A" },
    { due: 1800, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 1800, arrive: 2000 },
    { due: 2000, kind: "extent", host: "B", index: 4 },
    { due: 2040, kind: "commit", index: 4 },
    { due: 2300, kind: "note", text: "The box comes off at 2600 — C heals by fetching the state it missed." },
    { due: 2600, kind: "state", host: "C", role: "follower" },
    { due: 2650, kind: "sync", from: "A", to: "C", label: "48 KiB · 2 records", sent: 2650, arrive: 3050 },
    { due: 3050, kind: "extent", host: "C", index: 4 },
    { due: 3080, kind: "note", text: "Healed: the same majority rule that carried the pair now carries C's catch-up." },
    { due: 3400, kind: "client", label: "x := 9", arrive: 3600, to: "A" },
    { due: 3600, kind: "msg", from: "A", to: "B", label: "ledger +1", sent: 3600, arrive: 3800 },
    { due: 3600, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 3600, arrive: 3840 },
    { due: 3800, kind: "extent", host: "B", index: 5 },
    { due: 3840, kind: "extent", host: "C", index: 5 },
    { due: 3880, kind: "commit", index: 5 },
  ],

  // (e) State sync after a restart: the accounting. The commit point
  // marches on while C is down; when C returns, the sync stream's label is
  // the flight recorder's number — the exact cost of reincarnation.
  accounting: [
    ...baseline("watch: C crashes at 400 holding 4 records; the run commits eight more; the sync arrow carries the exact cost"),
    { due: 400, kind: "state", host: "C", role: "crashed" },
    { due: 450, kind: "msg", from: "A", to: "C", label: "ledger +1", sent: 450, arrive: 650, ghost: true },
    { due: 600, kind: "commit", index: 5 },
    { due: 1000, kind: "commit", index: 6 },
    { due: 1400, kind: "commit", index: 7 },
    { due: 1800, kind: "commit", index: 8 },
    { due: 2200, kind: "commit", index: 9 },
    { due: 2600, kind: "commit", index: 10 },
    { due: 3000, kind: "commit", index: 11 },
    { due: 3400, kind: "commit", index: 12 },
    { due: 3600, kind: "note", text: "C restarts at 4000. Its flight-recorder number: commit − extent = 12 − 4 = 8 records." },
    { due: 4000, kind: "state", host: "C", role: "reincarnating" },
    { due: 4050, kind: "sync", from: "A", to: "C", label: "8 records · 96 KiB", sent: 4050, arrive: 5200 },
    { due: 5200, kind: "extent", host: "C", index: 12 },
    { due: 5220, kind: "state", host: "C", role: "follower" },
    { due: 5240, kind: "note", text: "Eight records fetched, none replayed twice — the accounting closes exactly." },
  ],
};
