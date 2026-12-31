/**
 * The host-obligation emitter edge battery (the outer ring over
 * `browser/test/tape-emit.mjs`): the run path draws NOTHING ambient (a
 * throwing `Math.random` sentinel over a whole broadcast run) and drops
 * consume zero draws (a counting sentinel stream over a cut run); the
 * fate ids start at one and stay strictly consecutive in emission order,
 * each id one fate and one receive; frontier facts never repeat per host
 * and commits never regress, with the broadcast scenario's per-host counts
 * pinned; tick chains continue at their own drawn due under the clock; a
 * transient substrate fault emits the named `refuse`, no `journal_write`
 * for the failed barrier, and the run recovers; no emission ever stamps
 * `seq` and the dormant variants stay silent; and two same-seed runs emit
 * byte-identical fact streams. Every row was written observe-first against
 * the landed emitters (the probe `probe-tape-emit-edges*.mjs` runs
 * preceded these pins); coverage pins of landed behaviour, honestly
 * dispositioned — no new behaviour authored, so no row claims RED-first.
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { assembleCluster } from "../web/main.mjs";
import { DEFAULT_SEED, createStream } from "../web/tape/rng.mjs";
import { createRunClock } from "../web/run-clock.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { runToQuiescence } from "./pump.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * One emitted tape fact: the schema's `_type`, the fact's logical `at`
 * and the fact fields in schema order — no `seq`, which the collector
 * stamps in emission order.
 *
 * @typedef {{ _type: string, at: number } & Record<string, unknown>} TapeFact
 */

/**
 * Assembles a cluster with an event sink and an optional draw.
 *
 * @param {string} runId the run's distinct id inside the storage keys
 * @param {(() => number) | undefined} [rng] the draw, or the absent default
 * @returns {Promise<{ assembly: import("../web/main.mjs").Assembly, events: TapeFact[] }>}
 */
async function assembleWithSink(runId, rng) {
  const bytes = await uvrWasmBytes();
  /** @type {TapeFact[]} */
  const events = [];
  const assembly = await assembleCluster({
    bytes,
    storage: pageStorage(),
    runId,
    rng: rng === undefined ? undefined : rng,
    onEvent: (event) => {
      events.push(event);
    },
  });
  return { assembly, events };
}

/**
 * Drives the standard broadcast scenario through the raw pump: three
 * priming tick rounds, the spontaneous client at 40, pop-one drain.
 *
 * @param {import("../web/main.mjs").Assembly} assembly
 * @returns {void}
 */
function broadcastToQuiescence(assembly) {
  const { queue, wrappers } = assembly;
  for (let round = 1; round <= 3; round += 1) {
    for (const wrapper of wrappers) {
      const due = round * 10;
      queue.schedule({ kind: "tick", at: due, wrapper }, due);
    }
  }
  queue.schedule({ kind: "client", at: 40, verb: "write" }, 40);
  runToQuiescence({
    queue,
    handle: (event) => {
      assembly.handle(event);
    },
  });
}

/** The facts of one `_type`, in emission order.
 *
 * @param {TapeFact[]} events the collected emissions
 * @param {string} type the `_type` to filter
 * @returns {TapeFact[]} the matching facts
 */
const ofType = (events, type) => events.filter((event) => event._type === type);

/**
 * Registers the emitter edge batteries.
 *
 * @returns {void}
 */
export function registerTapeEmitEdgesTests() {
  test("tape-emit-edges.the-run-path-never-draws-ambient-and-drops-draw-nothing", async () => {
    // The ambient default's unreachability, proven by construction: for the
    // whole broadcast run Math.random is a sentinel that throws if the
    // engine ever reaches for it. Any ambient draw fails the row.
    const bytes = await uvrWasmBytes();
    const realRandom = Math.random;
    let sentinelCalls = 0;
    Math.random = () => {
      sentinelCalls += 1;
      throw new Error("AMBIENT DRAW REFUSED");
    };
    /** @type {TapeFact[]} */
    let events = [];
    try {
      const assembly = await assembleCluster({
        bytes,
        storage: pageStorage(),
        runId: "emit-no-ambient",
        onEvent: (event) => {
          events.push(event);
        },
      });
      try {
        broadcastToQuiescence(assembly);
      } finally {
        assembly.free();
      }
    } finally {
      Math.random = realRandom;
    }
    assert(events.length > 0, `the sentinelled run still emitted: ${String(events.length)}`);
    assertEqual(sentinelCalls, 0, "no ambient draw happened during the run path");
    // Drops draw nothing: a counting sentinel over a run whose crossing
    // sends are ALL cut — every send is a drop, and the stream position
    // never moves.
    let draws = 0;
    const mirror = createStream(DEFAULT_SEED);
    const counted = () => {
      draws += 1;
      return mirror.draw();
    };
    const { assembly, events: dropEvents } = await assembleWithSink("emit-drop-count", counted);
    try {
      const [first, ...rest] = assembly.wrappers;
      assert(first !== undefined, "the cluster has a first wrapper");
      if (first !== undefined) {
        for (const wrapper of rest) assembly.network.cut(first.own, wrapper.own);
      }
      broadcastToQuiescence(assembly);
    } finally {
      assembly.free();
    }
    const drops = ofType(dropEvents, "msg_drop");
    const sends = ofType(dropEvents, "msg_send");
    assert(drops.length >= 2, `the cut run dropped crossing sends: ${String(drops.length)}`);
    assert(sends.length >= 0 && sends.every((/** @type {TapeFact} */ fact) => Number(fact.arrive) >= Number(fact.sent)), "every send that exists still carries its window");
    assertEqual(draws, 0, `the counting sentinel consumed ${String(draws)} draws: drops (and their absence of the window) drew nothing`);
  });

  test("tape-emit-edges.fate-ids-start-at-one-and-are-strictly-consecutive-in-emission", async () => {
    const { assembly, events } = await assembleWithSink("emit-id-law");
    try {
      broadcastToQuiescence(assembly);
      const fates = events.filter((event) => event._type === "msg_send" || event._type === "msg_drop");
      assert(fates.length >= 2, `at least two message fates: ${String(fates.length)}`);
      const ids = fates.map((fact) => Number(fact.id));
      assertEqual(ids[0], 1, "the first fate id is one");
      for (let index = 1; index < ids.length; index += 1) {
        assertEqual(ids[index], ids[index - 1] === undefined ? 0 : ids[index - 1] + 1, `the fate id at emission ${String(index)} is consecutive`);
      }
      // One id, one receive, in the no-cut run: every send lands exactly
      // once and no receive shares another's id.
      const sends = ofType(events, "msg_send");
      const receives = ofType(events, "msg_recv");
      assertEqual(receives.length, sends.length, `one receive per landed send (${String(receives.length)} vs ${String(sends.length)})`);
      const receiveIds = new Set(receives.map((/** @type {TapeFact} */ fact) => Number(fact.id)));
      assertEqual(receiveIds.size, receives.length, "the receive ids are distinct");
      for (const fact of receives) {
        assert(ids.includes(Number(fact.id)), `the receive's id is one of the fates': ${String(fact.id)}`);
      }
      // No fate carries a drop's bare shape or a send's window across the
      // two variants (the landed battery pinned the shapes per variant;
      // here the EXCLUSIVE fate law is pinned by the id stream itself).
      for (const fact of fates) {
        assert(!Object.keys(fact).includes("seq"), "no fate carries a seq");
      }
    } finally {
      assembly.free();
    }
  });

  test("tape-emit-edges.frontier-facts-never-repeat-and-commits-never-regress", async () => {
    const { assembly, events } = await assembleWithSink("emit-frontier-law");
    try {
      broadcastToQuiescence(assembly);
      const perHost = new Map();
      for (const fact of ofType(events, "frontier")) {
        const list = perHost.get(String(fact.host)) ?? [];
        list.push(fact);
        perHost.set(String(fact.host), list);
      }
      assert(perHost.size === 3, "all three hosts emitted frontiers");
      /** @type {string[]} */
      const counts = [];
      for (const [host, list] of perHost) {
        for (let index = 1; index < list.length; index += 1) {
          const previous = list[index - 1];
          const current = list[index];
          assert(previous !== undefined && current !== undefined, "the frontier facts exist");
          assert(
            previous !== undefined && current !== undefined && JSON.stringify(previous) !== JSON.stringify(current),
            `host ${host}: the frontier facts never repeat (on change only)`,
          );
        }
        counts.push(`${host.slice(-4)}=${String(list.length)}`);
      }
      // The commits: strictly advancing, immediately accompanied.
      const lastCommitted = new Map();
      let commits = 0;
      for (let index = 0; index < events.length; index += 1) {
        const fact = events[index];
        if (fact === undefined || fact._type !== "commit") continue;
        commits += 1;
        const host = String(fact.host);
        const value = Number(fact.committed);
        const previous = lastCommitted.get(host);
        assert(previous === undefined || value > previous, `host ${host}: the commit advances (${String(previous)} -> ${String(value)})`);
        lastCommitted.set(host, value);
        const next = events[index + 1];
        assert(
          next !== undefined && next._type === "frontier" && String(next.host) === host && String(next.committed) === String(fact.committed),
          `host ${host}: the commit is immediately accompanied by its equal frontier`,
        );
      }
      assertEqual(commits, 3, "the broadcast scenario emits one commit per host");
      // The scenario's per-host frontier counts, pinned from the probe:
      // six frontier facts per host, exactly one commit-accompanied.
      for (const [, list] of perHost) {
        assertEqual(list.length, 6, "the broadcast scenario emits six frontier facts per host");
        const first = list[0];
        assert(first !== undefined && first.is_primary !== undefined, "the frontier facts carry the role word");
      }
    } finally {
      assembly.free();
    }
  });

  test("tape-emit-edges.tick-chains-continue-at-their-own-drawn-due", async () => {
    const bytes = await uvrWasmBytes();
    /** @type {TapeFact[]} */
    const events = [];
    const stream = createStream(DEFAULT_SEED);
    let warped = 0;
    const clock = {
      now: () => warped,
      sleep: () => 1,
      cancel: () => {},
      warp: (/** @type {number} */ delta) => {
        warped += delta;
      },
    };
    const assembly = await assembleCluster({
      bytes,
      storage: pageStorage(),
      runId: "emit-chain",
      rng: stream.draw,
      onEvent: (event) => {
        events.push(event);
      },
    });
    try {
      const run = createRunClock({
        assembly,
        clock,
        rng: stream.draw,
        onEvent: (event) => {
          events.push(event);
        },
        onFault: (fault) => {
          throw fault;
        },
        onChange: () => {},
      });
      for (let step = 0; step < 200; step += 1) run.step();
      run.stop();
    } finally {
      assembly.free();
    }
    const byHost = new Map();
    for (const fact of ofType(events, "tick")) {
      const list = byHost.get(String(fact.host)) ?? [];
      list.push(fact);
      byHost.set(String(fact.host), list);
    }
    assertEqual(byHost.size, 3, "all three hosts re-armed under the clock");
    let pairs = 0;
    for (const [, list] of byHost) {
      for (let index = 1; index < list.length; index += 1) {
        const previous = list[index - 1];
        const current = list[index];
        assert(previous !== undefined && current !== undefined, "the tick facts exist");
        pairs += 1;
        assert(previous !== undefined && current !== undefined && Number(current.at) === Number(previous.next_due), `host ${String(current.host)}: the tick at ${String(current.at)} continues its chain's drawn due ${String(previous.next_due)}`);
        assert(previous !== undefined && Number(previous.next_due) > Number(previous.at), `host ${String(current.host)}: the drawn due is strictly after ${String(previous.at)}`);
      }
    }
    assert(pairs >= 100, `the 200-step clock drove a real chain: ${String(pairs)} continuity pairs`);
    // The emitted tick facts also never carry a seq (the collector's law).
    for (const fact of ofType(events, "tick")) {
      assert(!Object.keys(fact).includes("seq"), "the tick fact carries no seq");
    }
  });

  test("tape-emit-edges.barrier-fault-emits-refuse-and-no-journal-write-then-recovers", async () => {
    // A transient substrate fault: the proxy passes setItem through except
    // on the SECOND call, which is named and refused. The landed law: a
    // failed barrier emits `refuse` in the fact stream, emits NO
    // `journal_write` for the failed barrier, names the cause upward, and
    // the run continues (later write-throughs land their fact again).
    const substrate = pageStorage();
    /** @type {string[]} */
    const calls = [];
    let journalCalls = 0;
    let rowCalls = 0;
    /** @type {import("../web/store.mjs").HostStorage} */
    const faulted = {
      get length() {
        return substrate.length;
      },
      key: (/** @type {number} */ index) => substrate.key(index),
      getItem: (/** @type {string} */ key) => substrate.getItem(key),
      setItem: (/** @type {string} */ key, /** @type {string} */ value) => {
        if (key.includes(":row:")) {
          rowCalls += 1;
          return substrate.setItem(key, value);
        }
        journalCalls += 1;
        calls.push(`${String(journalCalls)}:${key.slice(-8)}`);
        if (journalCalls === 2) {
          throw new Error("PROBE FAULT: the substrate refused");
        }
        substrate.setItem(key, value);
      },
      removeItem: (/** @type {string} */ key) => substrate.removeItem(key),
    };
    const bytes = await uvrWasmBytes();
    /** @type {any[]} */
    const faultEvents = [];
    /** @type {string[]} */
    const caught = [];
    const faultedAssembly = await assembleCluster({
      bytes,
      storage: faulted,
      runId: "emit-barrier-fault",
      onEvent: (event) => {
        faultEvents.push(event);
      },
    });
    try {
      const { queue } = faultedAssembly;
      for (let round = 1; round <= 2; round += 1) {
        for (const wrapper of faultedAssembly.wrappers) {
          queue.schedule({ kind: "tick", at: round * 10, wrapper }, round * 10);
        }
      }
      runToQuiescence({
        queue,
        handle: (event) => {
          try {
            faultedAssembly.handle(event);
          } catch (cause) {
            caught.push(cause instanceof Error ? cause.message : String(cause));
          }
        },
      });
    } finally {
      faultedAssembly.free();
    }
    const refuses = ofType(faultEvents, "refuse");
    assert(refuses.length >= 1, `the faulted barrier emitted a refusal: ${String(refuses.length)}`);
    const barrierRefusal = refuses[0];
    assert(barrierRefusal !== undefined && String(barrierRefusal.reason).includes("PROBE FAULT: the substrate refused"), `the refusal carries the barrier's named cause: ${barrierRefusal === undefined ? "none" : JSON.stringify(barrierRefusal)}`);
    assert(
      barrierRefusal !== undefined && String(barrierRefusal.reason).startsWith("the journal write-through failed:"),
      "the refusal names the journal write-through as its site",
    );
    const writes = ofType(faultEvents, "journal_write");
    const sameHost = String(barrierRefusal === undefined ? "" : barrierRefusal.host);
    const faultedAt = barrierRefusal === undefined ? -1 : Number(barrierRefusal.at);
    const writtenAfterFault = writes.length;
    assert(writtenAfterFault >= 4, `the surviving barriers (and the recovered ones) still land their write-throughs: ${String(writtenAfterFault)}`);
    assert(calls.length === 8, `the journal channel's full call record (the fault at two, the recovery from four): ${calls.join(",")}`);
    // The failed barrier emitted no journal_write of its own: no write at
    // the faulted (host, at) while the refusal stands for it.
    for (const fact of writes) {
      if (String(fact.host) === sameHost && Number(fact.at) === faultedAt) {
        throw new Error(`the failed barrier emitted a journal_write after all: ${String(faultedAt)} ${JSON.stringify(fact)}`);
      }
    }
    // Recovery: the faulted host writes through again at a later time.
    let recovered = 0;
    for (const fact of writes) {
      if (String(fact.host) === sameHost && Number(fact.at) > faultedAt) recovered += 1;
    }
    assert(recovered >= 1, `the faulted host's barrier writes again after the refusal (${String(recovered)} later write-throughs)`);
    assert(caught.length >= 1, `the dispatcher's error was named upward: ${String(caught.length)}`);
    assert(caught.some((message) => message.includes("journal write-through failed")), `the thrown cause is the barrier's own refusal: ${caught.slice(0, 2).join(" || ")}`);
    assert(caught.some((message) => message.includes("PROBE FAULT: the substrate refused")), "the thrown cause carries the substrate's own words");
  });

  test("tape-emit-edges.emission-never-stamps-seq-and-dormant-variants-stay-silent", async () => {
    const acrossRuns = [];
    const { assembly, events } = await assembleWithSink("emit-dormant", undefined);
    try {
      broadcastToQuiescence(assembly);
      acrossRuns.push(...events);
    } finally {
      assembly.free();
    }
    const clockBytes = await uvrWasmBytes();
    /** @type {TapeFact[]} */
    const clockEvents = [];
    const stream = createStream(DEFAULT_SEED);
    let warped = 0;
    const clock = {
      now: () => warped,
      sleep: () => 1,
      cancel: () => {},
      warp: (/** @type {number} */ delta) => {
        warped += delta;
      },
    };
    const clockAssembly = await assembleCluster({
      bytes: clockBytes,
      storage: pageStorage(),
      runId: "emit-dormant-clock",
      rng: stream.draw,
      onEvent: (event) => {
        clockEvents.push(event);
      },
    });
    try {
      const run = createRunClock({
        assembly: clockAssembly,
        clock,
        rng: stream.draw,
        onEvent: (event) => {
          clockEvents.push(event);
        },
        onFault: (fault) => {
          throw fault;
        },
        onChange: () => {},
      });
      for (let step = 0; step < 60; step += 1) run.step();
      run.stop();
    } finally {
      clockAssembly.free();
    }
    acrossRuns.push(...clockEvents);
    for (const fact of acrossRuns) {
      assert(!Object.keys(fact).includes("seq"), `no emission carries a seq: ${JSON.stringify(fact)}`);
      assert(fact._type !== "membership" && fact._type !== "fault", `the dormant variants stay silent at B2: ${fact._type}`);
    }
    assert(acrossRuns.length >= 20, `both driven scenarios collected: ${String(acrossRuns.length)}`);
  });

  test("tape-emit-edges.twin-runs-emit-byte-identically", async () => {
    const first = await assembleWithSink("twin-a", createStream(DEFAULT_SEED).draw);
    let wireFirst = "";
    let wireSecond = "";
    try {
      const second = await assembleWithSink("twin-b", createStream(DEFAULT_SEED).draw);
      try {
        broadcastToQuiescence(first.assembly);
        broadcastToQuiescence(second.assembly);
        wireFirst = JSON.stringify(first.events);
        wireSecond = JSON.stringify(second.events);
      } finally {
        second.assembly.free();
      }
    } finally {
      first.assembly.free();
    }
    assert(wireFirst.length > 0, "the first twin emitted");
    assertEqual(wireFirst, wireSecond, "two same-seed runs emit identical fact streams, byte for byte");
    // The same-seed determinism needs the same seed, not the same runs:
    // the run ids differ (distinct storage keys), the bytes do not.
    for (const fact of first.events) {
      assert(!Object.keys(fact).includes("run_id"), "no fact embeds its run's id (B0's law at emission)");
    }
  });
}
