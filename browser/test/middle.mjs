/**
 * The middle-module batteries: one isolated wrapper per replica, driving
 * its own WASM instance, with the host obligations inside — journal
 * write-through under the host's key, the UVR_APPLY → UVR_APPLIED cascade,
 * the per-node log — and a message-passing boundary to the page (`docs/
 * decision-log.md` entries 2, 3 and 10; comment 2714's reshape). Black box
 * through the wrapper's own surface over the REAL `browser/wasm/uvr.wasm`
 * (a missing artifact is a hard failure naming `make wasm`); no protocol
 * logic is re-proved here — the assertions are of the obligations, the
 * boundary and the record set. Plain assertions: the same module runs
 * under bun and in the browser.
 */
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { nextTickDelay, stampOut } from "../web/middle.mjs";
import { loadUvr } from "../web/replica.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

/** The wrapper's pinned row set (the record-set pin: the wrapper's rows). */
const ROWS = ["tick", "deliver", "send", "apply", "refuse"];

/**
 * A Web-Storage-shaped fake: the injected journal substrate, so the
 * write-through law runs under bun with no browser in the way.
 *
 * @returns {import("../web/middle.mjs").HostStore & { entries: Map<string, string> }}
 */
function fakeStore() {
  const entries = new Map();
  return {
    entries,
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      entries.set(key, value);
    },
  };
}

/**
 * Stamps three wrappers from three fresh instances over one roster — one
 * isolated WASM instance per replica.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @param {string} [run]
 * @param {import("../web/middle.mjs").HostStore} [storage]
 * @returns {Promise<import("../web/middle.mjs").ReplicaWrapper[]>}
 */
async function stampThree(bytes, run, storage) {
  const roster = [1, 2, 3].map((index) => ({ system: index, node: index, weight: 1 }));
  /** @type {import("../web/middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  for (const id of [1, 2, 3]) {
    const runtime = await loadUvr(bytes);
    wrappers.push(stampOut({ module: runtime, own: id, roster, run, storage }));
  }
  return wrappers;
}

/**
 * The page's addressability shape: a replica object per host id.
 *
 * @param {import("../web/middle.mjs").ReplicaWrapper[]} wrappers
 * @returns {Map<string, import("../web/middle.mjs").ReplicaWrapper>}
 */
function byHost(wrappers) {
  return new Map(wrappers.map((wrapper) => [wrapper.host, wrapper]));
}

/**
 * The 32-hex text of an identity: the key form (`browser/README.md`, the
 * storage seam) and the row form.
 *
 * @param {bigint} identity
 * @returns {string}
 */
function bigintHex(identity) {
  return identity.toString(16).padStart(32, "0");
}

/**
 * A message's logical arrival at one wrapper: a PEER input stamped with
 * the decision's own time.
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
 * The SEND effects of a step, paired with the wrapper that produced them:
 * the page's wire, routed by hand exactly as the dispatcher will.
 *
 * @param {import("../web/middle.mjs").ReplicaWrapper} source
 * @param {import("../web/marshaller.mjs").CopiedEffect[]} effects
 * @returns {{ from: import("../web/middle.mjs").ReplicaWrapper, send: import("../web/marshaller.mjs").CopiedEffect }[]}
 */
function sendsOf(source, effects) {
  return effects
    .filter((effect) => effect.kind === EFFECT_KIND.SEND)
    .map((send) => ({ from: source, send }));
}

/**
 * Walks one propose through the cluster — the leader ticks and proposes,
 * sends travel the wire, acceptances come back — driving bounded rounds
 * until every wrapper has released an APPLY for the proposal. The drive
 * never hands any wrapper an APPLIED input: whatever advances the applied
 * frontier is the wrapper's own cascade.
 *
 * @param {import("../web/middle.mjs").ReplicaWrapper[]} wrappers
 * @param {number} msb
 * @param {number} lsb
 * @param {string} payload
 * @returns {Map<string, import("../web/marshaller.mjs").CopiedEffect>} each host's first APPLY, by host key
 */
function proposeWalk(wrappers, msb, lsb, payload) {
  const hosts = byHost(wrappers);
  const [leader] = wrappers;
  /** @type {Map<string, import("../web/marshaller.mjs").CopiedEffect>} */
  const applies = new Map();
  /** @type {{ from: import("../web/middle.mjs").ReplicaWrapper, send: import("../web/marshaller.mjs").CopiedEffect }[]} */
  const wire = [];
  const note = (
    /** @type {import("../web/middle.mjs").ReplicaWrapper} */ watcher,
    /** @type {import("../web/marshaller.mjs").CopiedEffect[]} */ effects,
  ) => {
    if (effects.some((effect) => effect.kind === EFFECT_KIND.APPLY) && !applies.has(watcher.host)) {
      const first = effects.find((effect) => effect.kind === EFFECT_KIND.APPLY);
      if (first !== undefined) {
        applies.set(watcher.host, first);
      }
    }
    wire.push(...sendsOf(watcher, effects));
  };
  const route = (/** @type {number} */ at) => {
    const item = wire.shift();
    if (item === undefined) {
      return false;
    }
    const target = hosts.get(bigintHex(item.send.to));
    if (target === undefined) {
      return true;
    }
    const arrival = deliver(target, at, item.from.own, item.send.message);
    assertEqual(arrival.code, 0, `an arrival steps cleanly at ${target.host}`);
    note(target, arrival.effects);
    return true;
  };

  let at = 10;
  const opened = leader.step({ kind: INPUT_KIND.TICK, tick: at });
  assertEqual(opened.code, 0, "the leader's tick opens the view");
  note(leader, opened.effects);
  at = 20;
  const proposed = leader.step({
    kind: INPUT_KIND.PROPOSE,
    tick: at,
    msb,
    lsb,
    payload: new TextEncoder().encode(payload),
  });
  assertEqual(proposed.code, 0, "the propose steps");
  note(leader, proposed.effects);

  // Bounded: wire first, then one local tick per replica per round — the
  // budget is the assertion, not a hope.
  let guard = 0;
  while (applies.size < wrappers.length && guard < 128) {
    guard += 1;
    if (route(at)) {
      continue;
    }
    for (const wrapper of wrappers) {
      at += 1;
      const ticked = wrapper.step({ kind: INPUT_KIND.TICK, tick: at });
      assertEqual(ticked.code, 0, `a drive tick steps cleanly at ${wrapper.host}`);
      note(wrapper, ticked.effects);
      if (applies.size >= wrappers.length) {
        break;
      }
    }
  }
  assertEqual(
    applies.size,
    wrappers.length,
    `every wrapper released the apply within the budget (saw ${applies.size} of ${wrappers.length})`,
  );
  return applies;
}

/**
 * Whether the packed journal is an exact length-prefixed tiling: big-endian
 * u32 length, then that many bytes, to the end, no slack.
 *
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
function journalParses(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 4 > bytes.length) {
      return false;
    }
    const length = view.getUint32(offset, false);
    if (length < 1 || offset + 4 + length > bytes.length) {
      return false;
    }
    offset += 4 + length;
  }
  return offset === bytes.length;
}

/**
 * Registers the middle-module batteries.
 *
 * @returns {void}
 */
export function registerMiddleTests() {
  test("middle.stamp-out-three-addressable-instances", async () => {
    const wrappers = await stampThree(await uvrWasmBytes());
    try {
      assertEqual(
        wrappers.map((wrapper) => wrapper.own).join(","),
        "1,2,3",
        "each wrapper reports its own identity",
      );
      assertEqual(
        wrappers.map((wrapper) => wrapper.host).join(","),
        "00000000000000000000000000000001,00000000000000000000000000000002,00000000000000000000000000000003",
        "the host keys are the 32-hex identities",
      );
      const hosts = byHost(wrappers);
      assertEqual(hosts.size, 3, "three hosts address three wrappers");
      for (const wrapper of wrappers) {
        assert(!("exports" in wrapper), "the wrapper exposes no raw exports");
        assert(!("handle" in wrapper), "the wrapper exposes no handle");
      }
      const leader = wrappers[0];
      // The observation accessors of the contract, smoke and state.
      assert(typeof leader.ballot() === "bigint", "ballot reports a bigint word");
      assert(typeof leader.primary() === "bigint", "primary reports an identity");
      assert(typeof leader.isPrimary() === "boolean", "isPrimary is a boolean");
      assert(typeof leader.status() === "number", "status reports the word");
      assertEqual(leader.isPrimary(), false, "a fresh wrapper is not yet serving");
      assertEqual(leader.log().length, 0, "a fresh wrapper logs nothing");
      assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the leader ticks");
      assertEqual(leader.isPrimary(), true, "the promotion tick makes it the serving primary");
      assert(leader.log().length > 0, "the leader's step logged");
      assertEqual(wrappers[1].log().length, 0, "the peer's log is untouched");
      assertEqual(wrappers[2].log().length, 0, "the other peer's log is untouched");
      const journal = leader.journal();
      assert(journal.length > 0, "the provisioned journal is non-empty");
      assert(journalParses(journal), "the journal is a length-prefixed tiling");
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.journal-write-through-under-the-host-key", async () => {
    const storage = fakeStore();
    const wrappers = await stampThree(await uvrWasmBytes(), "r7", storage);
    const [leader] = wrappers;
    try {
      const key = leader.journalKey();
      assertEqual(key, "uvr-sim:r7:00000000000000000000000000000001", "the host's key");
      assertEqual(storage.get(key), null, "nothing is written before a step publishes");
      assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the tick publishes");
      const written = storage.get(key);
      if (written === null) {
        throw new Error("the write-through landed under the host's key");
      }
      const decoded = new Uint8Array(written.length / 2);
      for (let index = 0; index < decoded.length; index += 1) {
        decoded[index] = Number.parseInt(written.slice(index * 2, index * 2 + 2), 16);
      }
      const journal = leader.journal();
      assertEqual(decoded.length, journal.length, "the stored journal has the journal's length");
      assertEqual(
        decoded.join(","),
        journal.join(","),
        "the stored journal is the journal, byte for byte (hex of the packed bytes)",
      );
      const before = written;
      const refused = leader.step({
        kind: INPUT_KIND.PEER,
        tick: 20,
        from: 2,
        payload: new Uint8Array([1, 2, 3]),
      });
      assertEqual(refused.code, 2, "a bad peer message is refused");
      assertEqual(storage.get(key), before, "a refusal writes nothing through");
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.apply-cascade-lands-one-propose-at-all-three", async () => {
    const wrappers = await stampThree(await uvrWasmBytes());
    try {
      const payload = "hello, cluster";
      const applies = proposeWalk(wrappers, 7, 9, payload);
      for (const wrapper of wrappers) {
        const effect = applies.get(wrapper.host);
        if (effect === undefined) {
          throw new Error(`the apply landed at ${wrapper.host}`);
        }
        assertEqual(Number(effect.slot), 3, "the proposal lands at slot 3");
        assertEqual(
          new TextDecoder().decode(effect.payload),
          payload,
          "the applied payload is the proposed bytes",
        );
        assertEqual(Number(effect.operationId.msb), 7, "the operation's high word");
        assertEqual(Number(effect.operationId.lsb), 9, "the operation's low word");
      }
      // The cascade: no wrapper was ever handed an APPLIED input, and the
      // applied frontier moved past the genesis walk anyway.
      for (const wrapper of wrappers) {
        assert(
          wrapper.progress().applied > 2n,
          `the cascade fed UVR_APPLIED back without the page (${wrapper.host})`,
        );
      }
      const leaderRows = wrappers[0].log().map((row) => row.row);
      assert(leaderRows.includes("apply"), "the leader's log carries the apply row");
      assert(leaderRows.includes("send"), "the leader's log carries send rows");
      assert(leaderRows.includes("tick"), "the leader's log carries the tick row");
      assert(leaderRows.includes("deliver"), "the leader's log carries deliver rows");
      assert(journalParses(wrappers[0].journal()), "the post-walk journal still parses");
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.named-refusal-surfaces-with-a-refuse-row", async () => {
    const storage = fakeStore();
    const wrappers = await stampThree(await uvrWasmBytes(), "r9", storage);
    const [follower] = wrappers;
    try {
      const garbage = new TextEncoder().encode("garbage-not-a-message");
      const outcome = follower.step({ kind: INPUT_KIND.PEER, tick: 5, from: 1, payload: garbage });
      assertEqual(outcome.code, 2, "a malformed peer message is refused");
      assertEqual(outcome.effects.length, 0, "a refused step releases nothing");
      const reason = follower.lastRefusal();
      if (reason === null) {
        throw new Error("the refusal is observable");
      }
      assert(
        reason.includes("did not decode"),
        `the refusal names the decode failure: ${reason}`,
      );
      const rows = follower.log();
      const last = rows[rows.length - 1];
      assertEqual(last.row, "refuse", "the refusal is logged as its own row");
      assertEqual(last.at, 5, "the row carries the decision's logical time");
      assert(
        typeof last.reason === "string" && last.reason.length > 0,
        "the row carries the reason",
      );
      assertEqual(storage.get(follower.journalKey()), null, "the refusal published nothing");
      assertEqual(follower.step({ kind: INPUT_KIND.TICK, tick: 6 }).code, 0, "the tick steps");
      assertEqual(follower.lastRefusal(), null, "a successful step clears the reason");
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.log-rows-are-the-pinned-five-and-frozen", async () => {
    const wrappers = await stampThree(await uvrWasmBytes());
    const [leader, peer] = wrappers;
    try {
      assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the leader ticks");
      assertEqual(
        peer.step({ kind: INPUT_KIND.PEER, tick: 11, from: 1, payload: new Uint8Array([9]) }).code,
        2,
        "the peer refuses the junk",
      );
      const rows = [...leader.log(), ...peer.log()];
      assert(rows.length > 0, "there are rows to judge");
      for (const row of rows) {
        assert(ROWS.includes(row.row), `the row set is the pinned five: got ${row.row}`);
        assert(Object.isFrozen(row), `the row is frozen: ${row.row}`);
        assert(Number.isFinite(row.at), "the row carries a finite logical time");
      }
      const view = leader.log();
      const before = view.length;
      view.push({ row: "tick", at: 999 });
      assertEqual(leader.log().length, before, "the returned log is a copy, not the record");
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("middle.next-tick-delay-is-one-draw-in-bounds", () => {
    assertEqual(nextTickDelay(() => 0), 75, "rng 0 draws the bottom of the band");
    assertEqual(nextTickDelay(() => 0.5), 100, "rng 0.5 draws the mean");
    assertEqual(nextTickDelay(() => 1), 125, "rng 1 draws the top of the band");
    const drawn = nextTickDelay();
    assert(drawn >= 75 && drawn <= 125, `the default draw stays in the band: ${drawn}`);
    assert(Number.isInteger(drawn), "a tick delay is a whole millisecond");
    const outOfBand = assertThrows(
      () => nextTickDelay(() => 1.5),
      "a draw outside [0, 1] is refused by name",
    );
    assert(outOfBand.includes("[0, 1]"), `the refusal states the band: ${outOfBand}`);
  });

  test("middle.free-releases-and-guards-the-freed-wrapper", async () => {
    const wrappers = await stampThree(await uvrWasmBytes());
    const [wrapper] = wrappers;
    assertEqual(wrapper.step({ kind: INPUT_KIND.TICK, tick: 10 }).code, 0, "the wrapper steps");
    wrapper.free();
    const message = assertThrows(
      () => wrapper.step({ kind: INPUT_KIND.TICK, tick: 11 }),
      "a step after free is refused by name",
    );
    assert(message.includes("freed"), `the refusal names the freed wrapper: ${message}`);
    // Freeing again is a no-op, and every other wrapper frees on every path.
    for (const stale of wrappers) {
      stale.free();
    }
  });
}
