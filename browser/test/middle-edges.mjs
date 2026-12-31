/**
 * The middle-module's edge contracts — batteries around the wrapper where
 * the landing suite is quiet, each pinned from a probe observation before
 * it was written (this is the observe-first coverage class: no invented
 * reds; the round's new-behaviour reds live in the ring-4 elevation). The
 * contracts:
 *
 * 1. `middle.write-through-covers-the-cascade` — the write-through's count
 *    and barrier across a multi-effect step: one persist per successful
 *    published input, one more for each apply's acknowledgement, the stored
 *    value the live journal's bytes every time, and the landing step's out
 *    order `[APPLY, send, send]` (the cascade released nothing; the
 *    siblings kept their order).
 * 2. `middle.storage-is-an-observation-channel` — junk pre-poisoned under
 *    the journal keys does not change the wrapper's behaviour, and the
 *    first successful step overwrites the poison: the substrate is an
 *    observation channel, never a state channel.
 * 3. `middle.freed-wrapper-boundary-shape` — after `free`, the record-level
 *    reads (`log`, `journalKey`) still answer and every seam-backed call
 *    refuses by name; a second `free` is silent.
 * 4. `middle.log-row-field-shapes` — the pinned rows carry exactly the
 *    fields their kind states, in JSON-safe forms (32-hex identities,
 *    decimal u64s): the shape the store keys and event details will carry.
 */
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { stampOut } from "../web/middle.mjs";
import { loadUvr } from "../web/replica.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

/**
 * Hex-encodes bytes: the wrapper's storage form of a journal, as the
 * write-through writes it.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function hexOf(bytes) {
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
}

/**
 * A recording substrate: every write recorded in order, the live entries
 * standing — so a battery can pin the write-through's count, not only its
 * final value.
 *
 * @returns {import("../web/middle.mjs").HostStore & { writes: string[], entries: Map<string, string> }}
 */
function recordingStore() {
  const entries = new Map();
  /** @type {string[]} */
  const writes = [];
  return {
    writes,
    entries,
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      writes.push(key);
      entries.set(key, value);
    },
  };
}

/**
 * Stamps `size` wrappers (identity `1..size`) over a one-weight roster of
 * exactly those identities, on the given substrate and run id.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {number} size the cluster's size
 * @param {import("../web/middle.mjs").HostStore} store the journal substrate
 * @param {string} run the run id inside the storage keys
 * @returns {Promise<import("../web/middle.mjs").ReplicaWrapper[]>}
 */
async function stamped(bytes, size, store, run) {
  const roster = [];
  for (let index = 1; index <= size; index += 1) {
    roster.push({ system: index, node: index, weight: 1 });
  }
  /** @type {import("../web/middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  for (let index = 1; index <= size; index += 1) {
    const runtime = await loadUvr(bytes);
    wrappers.push(stampOut({ module: runtime, own: index, roster, run, storage: store }));
  }
  return wrappers;
}

/**
 * Delivers one message to a wrapper at a time: a PEER input.
 *
 * @param {import("../web/middle.mjs").ReplicaWrapper} wrapper
 * @param {number} at
 * @param {number | bigint} from
 * @param {Uint8Array} message
 * @returns {{ code: number, effects: import("../web/marshaller.mjs").CopiedEffect[] }}
 */
function deliver(wrapper, at, from, message) {
  return wrapper.step({ kind: INPUT_KIND.PEER, tick: at, from, payload: message });
}

/**
 * The 32-hex text of an identity.
 *
 * @param {number | bigint} value
 * @returns {string}
 */
const hex32 = (value) => BigInt(value).toString(16).padStart(32, "0");

/**
 * Asserts the substrate holds exactly the wrapper's live journal, as hex.
 *
 * @param {import("../web/middle.mjs").HostStore} store
 * @param {import("../web/middle.mjs").ReplicaWrapper} wrapper
 * @param {string} label
 * @returns {void}
 */
function assertWrittenThrough(store, wrapper, label) {
  assertEqual(
    store.get(wrapper.journalKey()),
    hexOf(wrapper.journal()),
    `the journal is written through at ${label}`,
  );
}

/**
 * A substrate that throws at the `atCount`-th write of exactly `failKey`
 * and works otherwise — the cascade barrier's fault, injected at one
 * wrapper's write-through without disturbing the cluster's other keys.
 *
 * @param {string} failKey the key whose writes count for the fault
 * @param {number} atCount the one-based write index that throws
 * @returns {import("../web/middle.mjs").HostStore & { entries: Map<string, string> }}
 */
function failingStoreOnKey(failKey, atCount) {
  const entries = new Map();
  let seen = 0;
  return {
    entries,
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      if (key === failKey) {
        seen += 1;
        if (seen === atCount) {
          throw new Error("storage quota exceeded");
        }
      }
      entries.set(key, value);
    },
  };
}

/**
 * Registers the wrapper's edge batteries.
 *
 * @returns {void}
 */
export function registerMiddleEdgesTests() {
  test("middle.write-through-covers-the-cascade", async () => {
    const store = recordingStore();
    const wrappers = await stamped(await uvrWasmBytes(), 3, store, "edges");
    const [leader, peer2, peer3] = wrappers;
    try {
      const leaderKey = leader.journalKey();
      const written = () => store.writes.filter((key) => key === leaderKey).length;
      // The tick publishes once; the stored bytes are the live journal.
      assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the leader ticks");
      assertEqual(written(), 1, "the tick wrote through once");
      assertWrittenThrough(store, leader, "the tick");
      // The propose publishes once, its two sends still queued behind the
      // write-through.
      const proposed = leader.step({
        kind: INPUT_KIND.PROPOSE,
        tick: 20,
        msb: 7,
        lsb: 9,
        payload: new TextEncoder().encode("hello, cluster"),
      });
      assertEqual(proposed.code, 0, "the propose steps");
      assertEqual(written(), 2, "the propose wrote through once, before its effects released");
      assertWrittenThrough(store, leader, "the propose");
      assertEqual(
        proposed.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND).length,
        2,
        "the propose sent to both peers",
      );
      // Each peer's accept publishes once for itself.
      const acceptances = [];
      for (const send of proposed.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND)) {
        const target = send.to === peer2.own ? peer2 : peer3;
        const arrival = deliver(target, 25, leader.own, send.message);
        assertEqual(arrival.code, 0, `the accept steps at ${Number(target.own)}`);
        const before = store.writes.filter((key) => key === target.journalKey()).length;
        assertEqual(before, 1, `the accept wrote through once (${Number(target.own)})`);
        assertWrittenThrough(store, target, `the accept at peer ${Number(target.own)}`);
        for (const reply of arrival.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND)) {
          if (reply.to === leader.own) {
            acceptances.push({ from: target, message: reply.message });
          }
        }
      }
      assertEqual(acceptances.length, 2, "both acceptances came back");
      // The first acceptance's step lands the apply: the input's persist
      // plus the cascade's persist — two writes — and the out order is the
      // apply ahead of the re-broadcasts.
      const first = acceptances[0];
      const published = store.writes.filter((key) => key === leaderKey).length;
      const landed = deliver(leader, 30, first.from.own, first.message);
      assertEqual(landed.code, 0, "the acceptance steps on the leader");
      const kinds = landed.effects.map((effect) => effect.kind);
      assertEqual(
        kinds.join(","),
        [EFFECT_KIND.APPLY, EFFECT_KIND.SEND, EFFECT_KIND.SEND].join(","),
        "the landing step releases the apply ahead of its re-broadcasts",
      );
      assertWrittenThrough(store, leader, "the landing step");
      assertEqual(
        store.writes.filter((key) => key === leaderKey).length - published,
        2,
        "the landing step wrote through twice: the apply's persist then the acknowledgement's",
      );
      // The second acceptance's step publishes once and releases nothing.
      const second = acceptances[1];
      const settled = deliver(leader, 31, second.from.own, second.message);
      assertEqual(settled.code, 0, "the second acceptance steps");
      assertEqual(settled.effects.length, 0, "the second acceptance releases nothing");
      assertWrittenThrough(store, leader, "the settled step");
      assertEqual(
        store.writes.filter((key) => key === leaderKey).length,
        published + 3,
        "the exchange totalled the input persists and one acknowledgement per apply",
      );
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.storage-is-an-observation-channel", async () => {
    const bytes = await uvrWasmBytes();
    /** The leader's observable behaviour over its script, as one record. */
    const run = async (/** @type {boolean} */ poison) => {
      const store = recordingStore();
      const wrappers = await stamped(bytes, 3, store, poison ? "poisoned" : "clean");
      try {
        if (poison) {
          for (const wrapper of wrappers) {
            store.entries.set(wrapper.journalKey(), "dead00beef" + "00".repeat(120));
          }
        }
        const [leader] = wrappers;
        const poisoned = poison ? /** @type {string} */ (store.get(leader.journalKey())) : "";
        const opened = leader.step({ kind: INPUT_KIND.TICK, tick: 10 });
        const proposed = leader.step({
          kind: INPUT_KIND.PROPOSE,
          tick: 20,
          msb: 7,
          lsb: 9,
          payload: new TextEncoder().encode("hello, cluster"),
        });
        const peers = wrappers
          .slice(1)
          .map((wrapper) => `${wrapper.progress().accepted},${wrapper.progress().committed}`);
        return {
          tickCode: opened.code,
          tickSends: opened.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND).length,
          proposeCode: proposed.code,
          proposeSends: proposed.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND).length,
          leaderAccepted: String(leader.progress().accepted),
          peers: peers.join(" | "),
          poisoned,
        };
      } finally {
        for (const wrapper of wrappers) {
          wrapper.free();
        }
      }
    };
    const clean = await run(false);
    const poisoned = await run(true);
    assertEqual(clean.proposeCode, poisoned.proposeCode, "the propose steps the same");
    assertEqual(clean.tickSends, poisoned.tickSends, "the tick releases the same sends");
    assertEqual(clean.proposeSends, poisoned.proposeSends, "the propose releases the same sends");
    assertEqual(clean.leaderAccepted, poisoned.leaderAccepted, "the accepted frontier is the same");
    assertEqual(clean.peers, poisoned.peers, "the peers' frontiers are the same");
    assert(
      poisoned.poisoned.startsWith("dead00beef"),
      `the poison was actually under the key: ${poisoned.poisoned.slice(0, 8)}`,
    );
    assert(
      poisoned.poisoned !== undefined && clean.poisoned === "",
      "only the poisoned run carried the poison",
    );
  });

  test("middle.freed-wrapper-boundary-shape", async () => {
    const bytes = await uvrWasmBytes();
    const runtime = await loadUvr(bytes);
    const roster = [1, 2, 3].map((index) => ({ system: index, node: index, weight: 1 }));
    const wrapper = stampOut({ module: runtime, own: 1, roster, run: "freed" });
    try {
      assertEqual(wrapper.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the wrapper steps");
      const key = wrapper.journalKey();
      const rows = wrapper.log();
      wrapper.free();
      // The record-level reads survive free: the log and the key are
      // host-side record, not seam state, and both answer as before.
      assertEqual(wrapper.log().length, rows.length, "the freed log still answers, unchanged");
      assertEqual(wrapper.journalKey(), key, "the freed key still answers, unchanged");
      // Every seam-backed call is refused by name, host included.
      /** @type {[string, () => unknown][]} */
      const guarded = [
        ["step", () => wrapper.step({ kind: INPUT_KIND.TICK, tick: 20 })],
        ["journal", () => wrapper.journal()],
        ["ballot", () => wrapper.ballot()],
        ["primary", () => wrapper.primary()],
        ["isPrimary", () => wrapper.isPrimary()],
        ["status", () => wrapper.status()],
        ["progress", () => wrapper.progress()],
        ["lastRefusal", () => wrapper.lastRefusal()],
      ];
      for (const [call, attempt] of guarded) {
        const message = assertThrows(attempt, `the freed ${call} is refused`);
        assert(
          message.includes("freed") && message.includes(`${call} is refused`) && message.includes(key.slice(-32)),
          `the refusal names the wrapper, the call and the host: ${message}`,
        );
      }
      // A second free is silent.
      wrapper.free();
      assertEqual(wrapper.log().length, rows.length, "the double free changed nothing");
    } finally {
      wrapper.free();
    }
  });

  test("middle.log-row-field-shapes", async () => {
    const store = recordingStore();
    const wrappers = await stamped(await uvrWasmBytes(), 3, store, "rows");
    const [leader, peer2, peer3] = wrappers;
    try {
      assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the leader ticks");
      const proposed = leader.step({
        kind: INPUT_KIND.PROPOSE,
        tick: 20,
        msb: 7,
        lsb: 9,
        payload: new TextEncoder().encode("hello, cluster"),
      });
      assertEqual(proposed.code, 0, "the propose steps");
      // Deliver each peer its propose accept; keep peer2's acceptance, then
      // walk it back so the leader logs a deliver and an apply row.
      /** @type {Uint8Array} */
      let acceptanceBack = new Uint8Array(0);
      for (const send of proposed.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND)) {
        const target = send.to === peer2.own ? peer2 : peer3;
        const arrival = deliver(target, 25, leader.own, send.message);
        assertEqual(arrival.code, 0, `the accept steps at ${Number(target.own)}`);
        if (target === peer2) {
          const reply = arrival.effects.find(
            (effect) => effect.kind === EFFECT_KIND.SEND && effect.to === leader.own,
          );
          if (reply !== undefined) {
            acceptanceBack = reply.message;
          }
        }
      }
      const landed = deliver(leader, 30, peer2.own, acceptanceBack);
      assertEqual(landed.code, 0, "the acceptance steps on the leader");
      assertEqual(
        landed.effects.filter((effect) => effect.kind === EFFECT_KIND.APPLY).length,
        1,
        "the acceptance landed the apply",
      );
      /** The exact field set a row kind must carry, by kind. */
      /** @type {Record<string, string[]>} */
      const fields = {
        tick: ["row", "at"],
        deliver: ["row", "at", "from"],
        send: ["row", "at", "to", "bytes"],
        apply: ["row", "at", "slot", "msb", "lsb"],
      };
      const seen = { tick: 0, deliver: 0, send: 0, apply: 0, refuse: 0 };
      for (const row of leader.log()) {
        seen[row.row] += 1;
        const expected = /** @type {string[] | undefined} */ (fields[row.row]);
        if (expected === undefined) {
          assert(false, `the row kind is one of the pinned four: got ${row.row}`);
          continue;
        }
        assertEqual(
          Object.keys(row).sort().join(","),
          [...expected].sort().join(","),
          `the ${row.row} row carries exactly its kind's fields`,
        );
        assert(Number.isFinite(row.at), `the ${row.row} row carries a finite logical time`);
        if (row.row === "send") {
          assertEqual(row.to?.length, 32, `the send row's target is 32-hex: ${row.to}`);
          assert(typeof row.bytes === "number" && row.bytes > 0, `the send row carries a byte length: ${row.bytes}`);
        }
        if (row.row === "deliver") {
          assertEqual(row.from?.length, 32, `the deliver row's sender is 32-hex: ${row.from}`);
        }
        if (row.row === "apply") {
          assertEqual(row.slot, "3", `the apply row's slot is the decimal word: ${row.slot}`);
          assertEqual(row.msb, "7", `the apply row's msb is the decimal word: ${row.msb}`);
          assertEqual(row.lsb, "9", `the apply row's lsb is the decimal word: ${row.lsb}`);
        }
      }
      assert(seen.tick > 0, "the script logged a tick row");
      assert(seen.send > 0, "the script logged send rows");
      assert(seen.deliver > 0, "the script logged a deliver row");
      assert(seen.apply > 0, "the script logged an apply row");
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.store-fault-at-the-cascade-barrier", async () => {
    const bytes = await uvrWasmBytes();
    // The control: the identical script on a healthy substrate — what a
    // clean landing routes, releases and logs, as the no-re-attribution
    // discriminator.
    const control = await stamped(bytes, 3, recordingStore(), "control2");
    // The faulted run: the leader's write #4 — the cascade's
    // acknowledgement persist, the SECOND barrier site — throws. The key
    // is the wrapper's own (`uvr-sim:<run>:<host32>`), knowable before the
    // stamp, so the fault is scoped to the leader's key while the
    // cluster's other journals write through untouched.
    const faultKey = `uvr-sim:relay:${hex32(1)}`;
    const faultStore = failingStoreOnKey(faultKey, 4);
    const faulted = await stamped(bytes, 3, faultStore, "relay");
    try {
      /**
       * The common script to the held acceptances, per cluster: tick, then
       * propose, then both peers' accepts. The leader's own writes so far:
       * #1 the tick's persist, #2 the propose's persist.
       *
       * @param {import("../web/middle.mjs").ReplicaWrapper[]} clusterWrappers the cluster in identity order
       * @returns {{ from: import("../web/middle.mjs").ReplicaWrapper, message: Uint8Array }[]} the peer acceptances to the leader
       */
      const driveToAcceptances = (clusterWrappers) => {
        const [leader, peer2, peer3] = clusterWrappers;
        assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the tick publishes");
        const proposed = leader.step({
          kind: INPUT_KIND.PROPOSE,
          tick: 20,
          msb: 7,
          lsb: 9,
          payload: new TextEncoder().encode("hello"),
        });
        assertEqual(proposed.code, 0, "the propose publishes");
        const acceptances = [];
        for (const send of proposed.effects.filter((effect) => effect.kind === EFFECT_KIND.SEND)) {
          const target = send.to === peer2.own ? peer2 : peer3;
          const arrival = deliver(target, 25, leader.own, send.message);
          assertEqual(arrival.code, 0, "the accept publishes at its peer");
          for (const reply of arrival.effects.filter(
            (effect) => effect.kind === EFFECT_KIND.SEND && effect.to === leader.own,
          )) {
            acceptances.push({ from: target, message: reply.message });
          }
        }
        assertEqual(acceptances.length, 2, "both acceptances came back");
        return acceptances;
      };
      const controlLandingFrom = driveToAcceptances(control)[0];
      const controlLanding = deliver(control[0], 30, controlLandingFrom.from.own, controlLandingFrom.message);
      assertEqual(controlLanding.code, 0, "the control's landing publishes through both barriers");
      assertEqual(
        controlLanding.effects.map((effect) => effect.kind).join(","),
        `${EFFECT_KIND.APPLY},${EFFECT_KIND.SEND},${EFFECT_KIND.SEND}`,
        "the control's landing releases the apply and its re-broadcasts",
      );
      const controlLeader = control[0];
      assert(
        controlLeader.progress().applied > 2n,
        `the control's landing cascaded to the acknowledgement (${controlLeader.progress().applied})`,
      );

      // The faulted run, same script: the landing's own persist is the
      // leader's write #3 and succeeds; the acknowledgement's persist is
      // write #4 and faults — with the landing's two re-broadcasts
      // pending — so the step throws, named.
      const faultedLandingFrom = driveToAcceptances(faulted)[0];
      const faultedLeader = faulted[0];
      const beforeFault = faultedLeader.progress().committed;
      let thrown = null;
      try {
        deliver(faultedLeader, 30, faultedLandingFrom.from.own, faultedLandingFrom.message);
      } catch (error) {
        thrown = error instanceof Error ? error : new Error(String(error));
      }
      if (thrown === null) {
        throw new Error("the cascading step's barrier must throw");
      }
      assert(
        thrown.message.includes("write-through"),
        `the thrown fault names the write-through: ${thrown.message}`,
      );
      assert(thrown.message.includes(faultedLeader.host), `the thrown fault names the host: ${thrown.message}`);
      // The fault is recorded as its own refuse row at the input's logical
      // time, naming the cascaded acknowledgement.
      const faultRows = faultedLeader.log();
      const faultRow = faultRows[faultRows.length - 1];
      assertEqual(faultRow.row, "refuse", "the fault is recorded as a refuse row");
      assertEqual(faultRow.at, 30, "the row carries the faulted input's logical time");
      assertEqual(faultRow.input, INPUT_KIND.APPLIED, "the row names the cascaded input kind");
      assert(
        typeof faultRow.reason === "string" && faultRow.reason.includes("write-through"),
        `the row's reason names the write-through: ${String(faultRow.reason)}`,
      );
      assertEqual(faultedLeader.lastRefusal(), null, "the seam's own refusal channel stays clean");
      // The landing still published: the acknowledgement's raw step landed
      // before its barrier faulted — the same frontier the control reached.
      const controlFrontier = `${controlLeader.progress().accepted},${controlLeader.progress().committed},${controlLeader.progress().applied}`;
      assertEqual(
        `${faultedLeader.progress().accepted},${faultedLeader.progress().committed},${faultedLeader.progress().applied}`,
        controlFrontier,
        "the fault left the core's frontiers exactly as the control's",
      );
      const pendingSiblingsBeforeFault = faultRows.filter((row) => row.row === "send" && row.at === 30).length;
      assertEqual(
        pendingSiblingsBeforeFault,
        0,
        "the pending re-broadcasts never surfaced as rows — not even at their own step",
      );
      // Neither stranded effect ever re-attributes: both runs' next bare
      // tick releases exactly its own effects and logs exactly its own row.
      const controlNext = controlLeader.step({ kind: INPUT_KIND.TICK, tick: 40 });
      const faultedNext = faultedLeader.step({ kind: INPUT_KIND.TICK, tick: 40 });
      assertEqual(controlNext.code, 0, "the control's next tick steps");
      assertEqual(faultedNext.code, 0, "the faulted run's next tick steps");
      /**
       * The message bytes of a step's effects, in order.
       *
       * @param {import("../web/marshaller.mjs").CopiedEffect[]} effects
       * @returns {string}
       */
      const wireOf = (effects) =>
        effects.map((effect) => `${effect.kind}:${BigInt(effect.to)}:${effect.message.length}`).join("|");
      assertEqual(
        wireOf(faultedNext.effects),
        wireOf(controlNext.effects),
        "the step after the fault releases exactly its own effects — the stranded sibling never rides along",
      );
      /**
       * The JSON lines of every row at or after a logical time.
       *
       * @param {import("../web/middle.mjs").LogRow[]} rows
       * @returns {string}
       */
      const rowsAt = (rows) =>
        rows
          .filter((row) => row.at >= 40)
          .map((row) => JSON.stringify(row))
          .join("\n");
      assertEqual(
        rowsAt(faultedLeader.log()),
        rowsAt(controlLeader.log()),
        "the rows after the fault are the control's rows — nothing re-logged at the later time",
      );
      // The next successful barrier catches the store up.
      assertEqual(
        faultStore.get(faultKey),
        hexOf(faultedLeader.journal()),
        "the successful barrier after the fault writes the live journal through",
      );
    } finally {
      for (const wrapper of control) {
        wrapper.free();
      }
      for (const wrapper of faulted) {
        wrapper.free();
      }
    }
  });
}
