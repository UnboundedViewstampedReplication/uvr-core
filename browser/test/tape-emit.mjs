/**
 * The host-obligation emitter battery: each seam emits its tape fact with
 * the right stamp (the full `sent`/`arrive` flight window, the era and
 * view AT the apply moment, `next_due` from the re-arm draw), the follower
 * PROPOSE refusal appears as `refuse`, `msg_send` and `msg_drop` are
 * exclusive fates per message id, `commit` accompanies an equal
 * `frontier`, and the emission order within dispatches agrees with B1's
 * one documented draw order — one seeded stream feeding BOTH draw sites
 * (the network's delay and the chain's re-arm), checked draw-for-draw
 * against an oracle. Every emitted fact is validated against the B0
 * `tape-event` schema (with a filler `seq`: the collector stamps emission
 * order, decision-log 21). No sink, no change: the baseline gate keeps
 * every old row. Plain assertions: the same module runs under bun and in
 * the browser.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { assembleCluster } from "../web/main.mjs";
import { INPUT_KIND } from "../web/marshaller.mjs";
import { nextTickDelay } from "../web/middle.mjs";
import { createRunClock } from "../web/run-clock.mjs";
import { validateTapeEvent } from "../web/validators.mjs";
import { DEFAULT_SEED, createStream } from "../web/tape/rng.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, test } from "./harness.mjs";
import { runToQuiescence } from "./pump.mjs";
import { pageStorage } from "./wrapper-driver.mjs";

/**
 * One emitted tape fact: the schema's `_type`, the fact's logical `at`
 * and the fact fields in schema order — no `seq`, which the collector
 * stamps in emission order.
 *
 * @typedef {{ _type: string, at: number } & Record<string, unknown>} TapeFact
 */

/**
 * Assembles a cluster with an event sink, collecting every emission.
 *
 * @param {string} runId the run's distinct id inside the storage keys
 * @returns {Promise<{ assembly: import("../web/main.mjs").Assembly, events: TapeFact[] }>}
 */
async function assembleWithSink(runId) {
  const bytes = await uvrWasmBytes();
  /** @type {TapeFact[]} */
  const events = [];
  const assembly = await assembleCluster({
    bytes,
    storage: pageStorage(),
    runId,
    onEvent: (event) => {
      events.push(event);
    },
  });
  return { assembly, events };
}

/**
 * Primes the chains and drives the assembly's client broadcast to
 * quiescence: three tick rounds lead the genesis primary's promotion (the
 * chains' prime law), then the spontaneous client at 40 and the pump's
 * pop-one drain.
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

/**
 * Asserts an emitted fact validates against the B0 tape-event schema,
 * with a filler `seq` standing in for the collector's emission counter.
 *
 * @param {TapeFact} event the emitted fact
 * @param {string} label what emitted it
 * @returns {void}
 */
function assertValid(event, label) {
  const errors = validateTapeEvent({ seq: 0, ...event });
  assert(
    errors.length === 0,
    `${label}: the fact validates against the schema: ${JSON.stringify(errors)}`,
  );
}

/**
 * Asserts every collected fact validates.
 *
 * @param {TapeFact[]} events the collected emissions
 * @param {string} label the test's label
 * @returns {void}
 */
function assertAllValid(events, label) {
  for (const event of events) {
    assertValid(event, label);
  }
}

/**
 * The facts of one `_type`, in emission order.
 *
 * @param {TapeFact[]} events the collected emissions
 * @param {string} type the `_type` to filter
 * @returns {TapeFact[]} the matching facts
 */
function ofType(events, type) {
  return events.filter((event) => event._type === type);
}

/**
 * Registers the emitter batteries.
 *
 * @returns {void}
 */
export function registerTapeEmitTests() {
  test("tape-emit.client-emits-its-operation-id-at-the-dispatch", async () => {
    const { assembly, events } = await assembleWithSink("emit-client");
    try {
      assembly.handle({ kind: "client", at: 40, verb: "write" });
      const clients = ofType(events, "client");
      assertEqual(clients.length, 1, "exactly one client fact per dispatch");
      const fact = clients[0];
      if (fact === undefined) {
        return;
      }
      assert(events[0] === fact, "the client fact leads the dispatch's emissions");
      assertEqual(String(fact.msb), "1", "the operation id's high word is the client's identity");
      assertEqual(String(fact.lsb), "1", "the operation id's low word is the first sequence");
      assertEqual(String(fact.verb), "write", "the verb travels");
      assertEqual(Number(fact.at), 40, "the fact carries the dispatch's logical time");
      assertEqual(
        Object.keys(fact).join(","),
        "_type,at,msb,lsb,verb",
        "literal keys in the schema's field order",
      );
      assertAllValid(events, "client dispatch");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.log-write-stamps-the-view-at-the-moment-and-the-op-id", async () => {
    const { assembly, events } = await assembleWithSink("emit-logwrite");
    try {
      broadcastToQuiescence(assembly);
      const writes = ofType(events, "log_write");
      assert(writes.length >= 1, `a slot entered an applied log: ${String(writes.length)}`);
      const fact = writes[0];
      if (fact === undefined) {
        return;
      }
      const wrapper = assembly.wrappers.find((entry) => entry.host === String(fact.host));
      assert(wrapper !== undefined, "the emitting host is one of the cluster's wrappers");
      if (wrapper === undefined) {
        return;
      }
      const snapshot = wrapper.progress();
      assert(Number(fact.slot) >= 1, `the applied slot is at least 1: ${String(fact.slot)}`);
      assertEqual(
        Number(fact.era),
        snapshot.era,
        "the stamped era is the wrapper's era at the apply moment",
      );
      assertEqual(
        Number(fact.view),
        snapshot.view,
        "the stamped view is the wrapper's view at the apply moment",
      );
      assertEqual(String(fact.msb), "1", "the operation id's high word travels");
      assertEqual(String(fact.lsb), "1", "the operation id's low word travels");
      assertEqual(
        Object.keys(fact).join(","),
        "_type,at,host,slot,era,view,msb,lsb",
        "literal keys in the schema's field order",
      );
      assertAllValid(events, "log_write stamp");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.journal-write-counts-the-landed-bytes", async () => {
    const { assembly, events } = await assembleWithSink("emit-journal");
    try {
      broadcastToQuiescence(assembly);
      const writes = ofType(events, "journal_write");
      assertEqual(writes.length >= 3, true, "every wrapper's barrier landed a write");
      /** @type {Set<string>} */
      const hosts = new Set(writes.map((fact) => String(fact.host)));
      assertEqual(hosts.size, 3, "all three wrappers wrote through");
      for (const wrapper of assembly.wrappers) {
        const mine = writes.filter((fact) => String(fact.host) === wrapper.host);
        const last = mine[mine.length - 1];
        if (last === undefined) {
          continue;
        }
        assert(
          typeof last.bytes === "number" && Number(last.bytes) > 0,
          `the write counts positive bytes: ${String(last.bytes)}`,
        );
        assertEqual(
          Number(last.bytes),
          wrapper.journal().length,
          `the last write's byte count is the wrapper's packed journal length (${wrapper.host})`,
        );
        assertEqual(
          Object.keys(last).join(","),
          "_type,at,host,bytes",
          "literal keys in the schema's field order",
        );
      }
      assertAllValid(events, "journal_write");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.refuse-emits-the-followers-proposal-refusal", async () => {
    const { assembly, events } = await assembleWithSink("emit-refuse");
    try {
      broadcastToQuiescence(assembly);
      const refuses = ofType(events, "refuse");
      assert(refuses.length >= 2, `both followers refused the PROPOSE: ${String(refuses.length)}`);
      const primary = assembly.wrappers[0];
      const followerRefusal = refuses.find(
        (fact) =>
          String(fact.host) !== (primary === undefined ? "" : primary.host) &&
          Number(fact.input) === INPUT_KIND.PROPOSE,
      );
      assert(
        followerRefusal !== undefined,
        "a follower's PROPOSE refusal appears as a refuse fact",
      );
      if (followerRefusal !== undefined) {
        assert(
          String(followerRefusal.reason).length > 0,
          `the refusal names its reason: ${String(followerRefusal.reason)}`,
        );
        assertEqual(
          Object.keys(followerRefusal).join(","),
          "_type,at,host,input,reason",
          "literal keys in the schema's field order",
        );
      }
      assertAllValid(events, "refuse");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.msg-recv-carries-its-outcome-and-shares-the-send-id", async () => {
    const { assembly, events } = await assembleWithSink("emit-recv");
    try {
      broadcastToQuiescence(assembly);
      const sends = ofType(events, "msg_send");
      const receives = ofType(events, "msg_recv");
      assert(sends.length >= 2, `the broadcast rode at least two sends: ${String(sends.length)}`);
      assert(receives.length >= 1, `messages landed: ${String(receives.length)}`);
      const sendIds = new Set(sends.map((fact) => Number(fact.id)));
      assertEqual(sendIds.size, sends.length, "the send ids are monotone and distinct");
      for (const fact of receives) {
        assert(
          sendIds.has(Number(fact.id)),
          `the receive shares the id its send was given: ${String(fact.id)}`,
        );
        const outcome = String(fact.outcome);
        assert(
          outcome === "ignored" || outcome === "answered",
          `the outcome is one of the two words: ${outcome}`,
        );
      }
      const answered = receives.filter((fact) => String(fact.outcome) === "answered");
      const ignored = receives.filter((fact) => String(fact.outcome) === "ignored");
      assert(answered.length >= 1, "a message that released effects is answered");
      assert(ignored.length >= 1, "a message that released none is ignored");
      const first = receives[0];
      if (first !== undefined) {
        assertEqual(
          Object.keys(first).join(","),
          "_type,at,id,from,to,outcome",
          "literal keys in the schema's field order",
        );
      }
      assertAllValid(events, "msg_recv");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.msg-send-and-msg-drop-are-exclusive-fates-per-id", async () => {
    const { assembly, events } = await assembleWithSink("emit-fates");
    try {
      const [first, second] = assembly.wrappers;
      if (first === undefined || second === undefined) {
        throw new Error("the cluster has its first two wrappers");
      }
      assembly.network.cut(first.own, second.own);
      broadcastToQuiescence(assembly);
      const sends = ofType(events, "msg_send");
      const drops = ofType(events, "msg_drop");
      assert(drops.length >= 1, `a crossing send dropped at emission: ${String(drops.length)}`);
      assertEqual(
        assembly.network.dropped,
        drops.length,
        "the network's drop counter and the emitted drops agree",
      );
      const sendIds = new Set(sends.map((fact) => Number(fact.id)));
      for (const fact of drops) {
        assert(
          !sendIds.has(Number(fact.id)),
          `a dropped id never also sends: ${String(fact.id)}`,
        );
        assertEqual(
          Object.keys(fact).join(","),
          "_type,at,id,from,to,bytes",
          "a drop carries no flight window, keys in schema order",
        );
      }
      const dropIds = new Set(drops.map((fact) => Number(fact.id)));
      assertEqual(dropIds.size, drops.length, "the drop ids are monotone and distinct");
      let overlap = 0;
      for (const id of sendIds) {
        if (dropIds.has(id)) {
          overlap += 1;
        }
      }
      assertEqual(overlap, 0, "send and drop never share an id: one fate per message");
      for (const fact of sends) {
        assertEqual(
          Object.keys(fact).join(","),
          "_type,at,id,from,to,sent,arrive,bytes",
          "the window keys in schema order",
        );
        assertEqual(Number(fact.sent), Number(fact.at), "sent is the emission time");
        assert(Number(fact.arrive) >= Number(fact.sent), "arrive is at or after sent");
      }
      assertAllValid(events, "fates");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.commit-accompanies-an-equal-frontier", async () => {
    const { assembly, events } = await assembleWithSink("emit-commit");
    try {
      broadcastToQuiescence(assembly);
      const commits = ofType(events, "commit");
      const frontiers = ofType(events, "frontier");
      assert(commits.length >= 1, `the operation committed: ${String(commits.length)}`);
      assert(frontiers.length >= 1, `progress changed: ${String(frontiers.length)}`);
      for (const fact of commits) {
        const index = events.indexOf(fact);
        const accompanying = events[index + 1];
        assert(
          accompanying !== undefined &&
            accompanying._type === "frontier" &&
            String(accompanying.host) === String(fact.host) &&
            String(accompanying.committed) === String(fact.committed),
          "a commit is immediately accompanied by a frontier whose committed equals it",
        );
      }
      const frontier = frontiers[0];
      if (frontier !== undefined) {
        assertEqual(
          Object.keys(frontier).join(","),
          "_type,at,host,era,view,retained_era,retained_view,status,faulted,is_primary,primary,accepted,committed,applied,checkpoint,revision",
          "literal keys in the schema's field order",
        );
        assertEqual(typeof frontier.faulted, "boolean", "faulted is a boolean word");
        assertEqual(typeof frontier.is_primary, "boolean", "is_primary is a boolean word");
        assert(
          /^\d+$/.test(String(frontier.committed)),
          `committed is a decimal string: ${String(frontier.committed)}`,
        );
        assert(
          /^[0-9a-f]{32}$/.test(String(frontier.primary)),
          `primary is 32-hex: ${String(frontier.primary)}`,
        );
      }
      assertAllValid(events, "commit and frontier");
    } finally {
      assembly.free();
    }
  });

  test("tape-emit.one-stream-feeds-both-draw-sites-and-the-emit-order-matches-the-draw-order", async () => {
    const bytes = await uvrWasmBytes();
    /** @type {TapeFact[]} */
    const events = [];
    const stream = createStream(DEFAULT_SEED);
    const oracle = createStream(DEFAULT_SEED);
    const collect = (/** @type {TapeFact} */ event) => {
      events.push(event);
    };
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
      runId: "emit-order",
      rng: stream.draw,
      onEvent: collect,
    });
    try {
      const run = createRunClock({
        assembly,
        clock,
        rng: stream.draw,
        onEvent: collect,
        onFault: (fault) => {
          throw fault;
        },
        onChange: () => {},
      });
      for (let step = 0; step < 80; step += 1) {
        run.step();
      }
      let remoteSends = 0;
      let ticks = 0;
      for (const fact of events) {
        if (fact._type === "msg_send") {
          assertEqual(Number(fact.sent), Number(fact.at), "sent is the emission time");
          if (String(fact.from) === String(fact.to)) {
            assertEqual(
              Number(fact.arrive),
              Number(fact.sent),
              "a self-send is routed locally: sent equals arrive and draws nothing",
            );
            continue;
          }
          remoteSends += 1;
          const draw = oracle.draw();
          const delay = Math.max(
            1,
            Math.round(
              SIM_CONFIG.latencyBaseMs + (draw * 2 - 1) * SIM_CONFIG.latencyJitterMs,
            ),
          );
          assertEqual(
            Number(fact.arrive),
            Number(fact.at) + delay,
            `remote send ${remoteSends}: arrive is at plus the oracle's ${remoteSends}th delay draw`,
          );
        } else if (fact._type === "msg_drop") {
          assertEqual(
            Object.keys(fact).includes("sent"),
            false,
            "a drop never drew a delay: no window, no draw",
          );
        } else if (fact._type === "tick") {
          ticks += 1;
          const draw = oracle.draw();
          const due = Number(fact.at) + nextTickDelay(() => draw);
          assertEqual(
            Number(fact.next_due),
            due,
            `tick ${ticks}: next_due is at plus the oracle's re-arm draw`,
          );
        }
      }
      assert(remoteSends >= 2, `remote sends rode the injected stream: ${String(remoteSends)}`);
      assert(ticks >= 5, `tick chains re-armed through the injected stream: ${String(ticks)}`);
      assertEqual(
        ofType(events, "msg_recv").length >= 1,
        true,
        "messages landed while one stream fed both sites",
      );
      // Position law: the engine, the oracle and a fresh stream all sit at
      // exactly one draw per remote send and per tick re-arm — the client
      // chain, the prime, self-sends and drops drew NOTHING, and the emit
      // order consumed the stream in exactly the documented order.
      const position = remoteSends + ticks;
      const fresh = createStream(DEFAULT_SEED);
      for (let index = 0; index < position; index += 1) {
        fresh.draw();
      }
      const engineNext = stream.draw();
      const freshNext = fresh.draw();
      assertEqual(engineNext, freshNext, "the engine's stream consumed exactly one draw per remote send and tick re-arm");
      assertEqual(oracle.draw(), freshNext, "the oracle sat at the same position throughout");
      assertAllValid(events, "the driven run");
      run.stop();
    } finally {
      assembly.free();
    }
  });
}
