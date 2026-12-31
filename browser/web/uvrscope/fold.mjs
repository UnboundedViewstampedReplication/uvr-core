/**
 * The fold: the front end renders the tape as a pure function of
 * (tape, playhead) (decision-log entries 21–23). Every fact is applied
 * where it happens — a `frontier` sets role and extents, a `tick`
 * arms the lead arc, a `log_write` stamps a cell — and the derived
 * scene is frozen before it leaves. Scrub and roll back are replay: the
 * same inputs give byte-identical scenes, always.
 *
 * Carried under the RaftScope port's ISC carriage law (decision-log
 * entry 19), <https://github.com/ongardie/raftscope>: this file's fold
 * is ours, the scene it feeds is the ported rendering set's.
 *
 * Copyright (c) 2014 Stanford University
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR(S) DISCLAIM ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL AUTHORS BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * No DOM here, and no backend machinery: the boundary law in
 * `test/uvrscope-fold.mjs` scans this module's imports.
 */
import { structuralFreeze } from "../structural-freeze.mjs";
import { clamp } from "./geometry.mjs";

/**
 * The closed set of tape event variants: the B0 schema's twelve,
 * nothing more and nothing less.
 *
 * @type {readonly string[]}
 */
export const TAPE_EVENT_TYPES = Object.freeze([
  "membership",
  "tick",
  "client",
  "msg_send",
  "msg_drop",
  "msg_recv",
  "log_write",
  "journal_write",
  "frontier",
  "commit",
  "refuse",
  "fault",
]);

/**
 * How long a drop stays in view: the contract stamps no arrival for a
 * dropped send, so the glyph is held for one timeout window after the
 * cut — FICTIONAL EXTENSION (not in the B0 schemas), named here and in
 * the merge report.
 */
export const DROP_GLYPH_HOLD_MS = 2500;

/**
 * The twelve event variants as JSDoc types — this file's copy of the
 * B0 schema's discriminator union (JTD carries no types; these restate
 * it field for field). SYNC LAW: the B0 schemas are canonical; this
 * JSDoc is a transcription — a schema change re-syncs it.
 *
 * @typedef {{ _type: "membership", at: number, seq: number, members: Array<{ system: string, node: string, weight: number }> }} MembershipEvent
 * @typedef {{ _type: "tick", at: number, seq: number, host: string, next_due: number }} TickEvent
 * @typedef {{ _type: "client", at: number, seq: number, msb: string, lsb: string, verb: string }} ClientEvent
 * @typedef {{ _type: "msg_send", at: number, seq: number, id: number, from: string, to: string, sent: number, arrive: number, bytes: number }} MsgSendEvent
 * @typedef {{ _type: "msg_drop", at: number, seq: number, id: number, from: string, to: string, bytes: number }} MsgDropEvent
 * @typedef {{ _type: "msg_recv", at: number, seq: number, id: number, from: string, to: string, outcome: "ignored" | "answered" }} MsgRecvEvent
 * @typedef {{ _type: "log_write", at: number, seq: number, host: string, slot: number, era: number, view: number, msb: string, lsb: string }} LogWriteEvent
 * @typedef {{ _type: "journal_write", at: number, seq: number, host: string, bytes: number }} JournalWriteEvent
 * @typedef {{ _type: "frontier", at: number, seq: number, host: string, era: number, view: number, retained_era: number, retained_view: number, status: number, faulted: boolean, is_primary: boolean, primary: string, accepted: string, committed: string, applied: string, checkpoint: string, revision: string }} FrontierEvent
 * @typedef {{ _type: "commit", at: number, seq: number, host: string, view: number, committed: string }} CommitEvent
 * @typedef {{ _type: "refuse", at: number, seq: number, host: string, input: number, reason: string }} RefuseEvent
 * @typedef {{ _type: "fault", at: number, seq: number, host: string, action: string }} FaultEvent
 */

/**
 * The exhaustive dictionary: every one of the twelve variants owns a
 * case. A handlers object missing a case is a COMPILE error (proved
 * with `@ts-expect-error` in the battery) and a runtime refusal that
 * names the miss.
 *
 * @typedef {object} TapeEventHandlers
 * @property {(event: MembershipEvent) => unknown} membership
 * @property {(event: TickEvent) => unknown} tick
 * @property {(event: ClientEvent) => unknown} client
 * @property {(event: MsgSendEvent) => unknown} msg_send
 * @property {(event: MsgDropEvent) => unknown} msg_drop
 * @property {(event: MsgRecvEvent) => unknown} msg_recv
 * @property {(event: LogWriteEvent) => unknown} log_write
 * @property {(event: JournalWriteEvent) => unknown} journal_write
 * @property {(event: FrontierEvent) => unknown} frontier
 * @property {(event: CommitEvent) => unknown} commit
 * @property {(event: RefuseEvent) => unknown} refuse
 * @property {(event: FaultEvent) => unknown} fault
 */

/**
 * One stamped tape event, as the generator types it.
 *
 * @typedef {import("../tape/generator.mjs").TapeEvent} TapeEvent
 */

/**
 * Calls one case by name, refusing loudly when a dictionary (built
 * without the type checker's help) misses it.
 *
 * @param {string} name the variant's tag
 * @param {unknown} handler the dictionary's case
 * @param {TapeEvent} event the event being folded
 * @returns {unknown} the case's result
 */
function runCase(name, handler, event) {
  if (typeof handler !== "function") {
    throw new Error(`the tape event dictionary misses the ${name} case: ${JSON.stringify(event._type)}`);
  }
  const apply = /** @type {(event: TapeEvent) => unknown} */ (handler);
  return apply(event);
}

/**
 * The exhaustive dispatch: a switch over the closed set, a throwing
 * default, and each event narrowed into its typed handler's case.
 *
 * @param {TapeEvent} event one stamped tape event
 * @param {TapeEventHandlers} handlers the exhaustive dictionary
 * @returns {unknown} the selected case's result
 */
export function dispatchTapeEvent(event, handlers) {
  switch (event._type) {
    case "membership":
      return runCase("membership", handlers.membership, event);
    case "tick":
      return runCase("tick", handlers.tick, event);
    case "client":
      return runCase("client", handlers.client, event);
    case "msg_send":
      return runCase("msg_send", handlers.msg_send, event);
    case "msg_drop":
      return runCase("msg_drop", handlers.msg_drop, event);
    case "msg_recv":
      return runCase("msg_recv", handlers.msg_recv, event);
    case "log_write":
      return runCase("log_write", handlers.log_write, event);
    case "journal_write":
      return runCase("journal_write", handlers.journal_write, event);
    case "frontier":
      return runCase("frontier", handlers.frontier, event);
    case "commit":
      return runCase("commit", handlers.commit, event);
    case "refuse":
      return runCase("refuse", handlers.refuse, event);
    case "fault":
      return runCase("fault", handlers.fault, event);
    default:
      throw new Error(`unknown tape event _type: ${JSON.stringify(event._type)}`);
  }
}

/**
 * One server's log cell in the window: the stamped view (the cell's
 * text), its era, and where the commit and apply frontiers put it.
 *
 * @typedef {object} SceneCell
 * @property {number} slot
 * @property {number} view
 * @property {number} era
 * @property {boolean} committed solid stroke (the ported dasharray law)
 * @property {boolean} applied carries the applied caret
 */

/**
 * One server's slice of the scene — every field derived from tape
 * facts stamped at or before the playhead.
 *
 * @typedef {object} SceneServer
 * @property {number} index zero-based roster position
 * @property {string} node the 32-hex identity
 * @property {string} label the label law: `n1`..`nN`
 * @property {"primary" | "follower"} role
 * @property {boolean} down the process is faulted (frontier or fault fact)
 * @property {number} era
 * @property {number} view
 * @property {string} primary the 32-hex primary this server reports
 * @property {number} accepted the parsed frontier extent
 * @property {number} committed the commit point
 * @property {number} applied the applied extent
 * @property {number} checkpoint
 * @property {{ writes: number, bytes: number }} journal the journal_write ledger
 * @property {{ nextDue: number, leadMs: number, fraction: number } | null} tick the armed tick lead
 * @property {{ at: number, input: number, reason: string } | null} refusal the last refusal, named
 * @property {{ at: number, action: string } | null} fault the last fault, named
 * @property {{ at: number, view: number, committed: number } | null} lastCommit
 * @property {SceneCell[]} cells the labelled window's stamped cells
 */

/**
 * The derived scene: JSON-safe, frozen, a pure function of
 * (tape, playhead).
 *
 * @typedef {object} Scene
 * @property {number} playheadMs
 * @property {{ from: number, to: number }} window the buffered slab windows
 * @property {{ firstSlot: number, lastSlot: number }} logWindow the grid's shared slot window
 * @property {number} tickWindowMs the timeout window the arc drains over
 * @property {Array<{ system: string, node: string, weight: number }>} roster
 * @property {SceneServer[]} servers
 * @property {Array<{ id: number, from: string, to: string, sent: number, arrive: number, fraction: number }>} flights in the air at the playhead
 * @property {Array<{ id: number, from: string, to: string, at: number }>} drops inside the hold window
 * @property {{ at: number, msb: string, lsb: string, verb: string } | null} lastClient
 * @property {number} clientCount
 * @property {{ ignored: number, answered: number }} recv
 */

/**
 * The mutable per-server accumulator the handlers write into; folded
 * into a frozen SceneServer at the end.
 *
 * @typedef {object} MutableServer
 * @property {number} index
 * @property {string} node
 * @property {"primary" | "follower"} role
 * @property {boolean} down
 * @property {number} era
 * @property {number} view
 * @property {string} primary
 * @property {number} accepted
 * @property {number} committed
 * @property {number} applied
 * @property {number} checkpoint
 * @property {{ writes: number, bytes: number }} journal
 * @property {{ nextDue: number, at: number } | null} tick
 * @property {{ at: number, input: number, reason: string } | null} refusal
 * @property {{ at: number, action: string } | null} fault
 * @property {{ at: number, view: number, committed: number } | null} lastCommit
 * @property {Map<number, { slot: number, era: number, view: number }>} slots
 */

/** The window's cell count: the ported grid is ten wide. */
const CELL_WINDOW = 10;

/**
 * Parses a frontier's decimal-string extent into a number, failing
 * closed and naming the field when the string is not a uint-sized
 * decimal.
 *
 * @param {string} value
 * @param {string} field
 * @param {string} host
 * @returns {number}
 */
function parseExtent(value, field, host) {
  if (!/^\d+$/.test(value)) {
    throw new Error(`fold: frontier ${field} on ${host} is not a decimal string: ${JSON.stringify(value)}`);
  }
  return Number(BigInt(value));
}

/**
 * Folds a tape (an array of validated slab envelopes, in buffer order)
 * up to `playheadMs` into the derived scene. Every event with
 * `at <= playheadMs` is applied through the exhaustive dictionary, in
 * the tape's own order; nothing else is read, and nothing is mutated.
 *
 * @param {ReadonlyArray<import("../tape/generator.mjs").TapeSlab>} tape the buffered slabs
 * @param {number} playheadMs the playhead's logical ms, >= 0
 * @returns {Scene} the frozen scene
 */
export function fold(tape, playheadMs) {
  if (!Array.isArray(tape) || tape.length === 0) {
    throw new Error("fold: the tape carries no slabs");
  }
  if (typeof playheadMs !== "number" || !Number.isFinite(playheadMs) || playheadMs < 0) {
    throw new Error(`fold: the playhead must be a finite number of at least 0, got ${String(playheadMs)}`);
  }
  const firstSlab = tape[0];
  if (firstSlab === undefined) {
    throw new Error("fold: the tape carries no slabs");
  }
  const config = firstSlab.config;
  const tickWindowMs = config.primary_timeout_ticks * config.tick_mean_ms;
  let windowFrom = Number.POSITIVE_INFINITY;
  let windowTo = Number.NEGATIVE_INFINITY;
  for (const slab of tape) {
    if (slab.from < windowFrom) {
      windowFrom = slab.from;
    }
    if (slab.to > windowTo) {
      windowTo = slab.to;
    }
  }

  /** @type {Array<{ system: string, node: string, weight: number }> | null} */
  let roster = null;
  /** @type {Map<string, MutableServer>} */
  const servers = new Map();
  /** @type {Array<{ id: number, from: string, to: string, sent: number, arrive: number }>} */
  const flights = [];
  /** @type {Array<{ id: number, from: string, to: string, at: number }>} */
  const drops = [];
  /** @type {{ at: number, msb: string, lsb: string, verb: string } | null} */
  let lastClient = null;
  let clientCount = 0;
  const recv = { ignored: 0, answered: 0 };

  /**
   * The roster's server, by node: a fact naming a host outside the
   * latest membership fails closed and names the host.
   *
   * @param {string} node
   * @param {string} what
   * @returns {MutableServer}
   */
  const serverFor = (node, what) => {
    const existing = servers.get(node);
    if (existing !== undefined) {
      return existing;
    }
    const position = roster === null ? -1 : roster.findIndex((member) => member.node === node);
    if (position < 0) {
      throw new Error(`fold: ${what} names host ${node}, who is not in the roster`);
    }
    /** @type {MutableServer} */
    const created = {
      index: position,
      node,
      role: "follower",
      down: false,
      era: 0,
      view: 0,
      primary: "",
      accepted: 0,
      committed: 0,
      applied: 0,
      checkpoint: 0,
      journal: { writes: 0, bytes: 0 },
      tick: null,
      refusal: null,
      fault: null,
      lastCommit: null,
      slots: new Map(),
    };
    servers.set(node, created);
    return created;
  };

  /** The exhaustive dictionary: twelve cases, one per variant. */
  /** @type {TapeEventHandlers} */
  const handlers = {
    membership: (event) => {
      roster = event.members.map((member) => ({ ...member }));
    },
    tick: (event) => {
      const server = serverFor(event.host, "a tick");
      server.tick = { nextDue: event.next_due, at: event.at };
    },
    client: (event) => {
      lastClient = { at: event.at, msb: event.msb, lsb: event.lsb, verb: event.verb };
      clientCount += 1;
    },
    msg_send: (event) => {
      if (event.sent !== event.arrive) {
        flights.push({ id: event.id, from: event.from, to: event.to, sent: event.sent, arrive: event.arrive });
      }
    },
    msg_drop: (event) => {
      drops.push({ id: event.id, from: event.from, to: event.to, at: event.at });
    },
    msg_recv: (event) => {
      if (event.outcome === "answered") {
        recv.answered += 1;
      } else {
        recv.ignored += 1;
      }
      for (let index = flights.length - 1; index >= 0; index -= 1) {
        const flight = flights[index];
        if (flight !== undefined && flight.id === event.id && flight.arrive <= event.at) {
          flights.splice(index, 1);
        }
      }
    },
    log_write: (event) => {
      const server = serverFor(event.host, "a log write");
      server.slots.set(event.slot, { slot: event.slot, era: event.era, view: event.view });
    },
    journal_write: (event) => {
      const server = serverFor(event.host, "a journal write");
      server.journal.writes += 1;
      server.journal.bytes += event.bytes;
    },
    frontier: (event) => {
      const server = serverFor(event.host, "a frontier");
      server.role = event.is_primary ? "primary" : "follower";
      server.down = event.faulted;
      server.era = event.era;
      server.view = event.view;
      server.primary = event.primary;
      server.accepted = parseExtent(event.accepted, "accepted", event.host);
      server.committed = parseExtent(event.committed, "committed", event.host);
      server.applied = parseExtent(event.applied, "applied", event.host);
      server.checkpoint = parseExtent(event.checkpoint, "checkpoint", event.host);
    },
    commit: (event) => {
      const server = serverFor(event.host, "a commit");
      server.lastCommit = { at: event.at, view: event.view, committed: parseExtent(event.committed, "committed", event.host) };
    },
    refuse: (event) => {
      const server = serverFor(event.host, "a refusal");
      server.refusal = { at: event.at, input: event.input, reason: event.reason };
    },
    fault: (event) => {
      const server = serverFor(event.host, "a fault");
      server.fault = { at: event.at, action: event.action };
      server.down = true;
    },
  };

  for (const slab of tape) {
    for (const event of slab.events) {
      if (event.at > playheadMs) {
        continue;
      }
      dispatchTapeEvent(event, handlers);
    }
  }

  /** @type {Array<{ system: string, node: string, weight: number }>} */
  let resolved;
  if (roster !== null) {
    resolved = roster;
  } else {
    const topology = firstSlab.topology.members;
    if (topology.length === 0) {
      throw new Error("fold: the tape carries no membership and no topology");
    }
    /** @type {Array<{ system: string, node: string, weight: number }>} */
    const copied = [];
    for (const member of topology) {
      copied.push({ system: member.system, node: member.node, weight: member.weight });
    }
    resolved = copied;
  }
  if (resolved.length === 0) {
    throw new Error("fold: the roster is empty");
  }

  // The grid's shared window: anchored on the furthest extent so every
  // replica's columns line up and the index row reads one truth.
  let maxExtent = 0;
  for (const state of servers.values()) {
    for (const slot of state.slots.keys()) {
      if (slot > maxExtent) {
        maxExtent = slot;
      }
    }
  }
  const windowFirstSlot = maxExtent > CELL_WINDOW ? maxExtent - CELL_WINDOW + 1 : 1;
  const windowLastSlot = windowFirstSlot + CELL_WINDOW - 1;

  /** @type {SceneServer[]} */
  const sceneServers = resolved.map((member, index) => {
    const state = servers.get(member.node) ?? {
      index,
      node: member.node,
      role: /** @type {"primary" | "follower"} */ ("follower"),
      down: false,
      era: 0,
      view: 0,
      primary: "",
      accepted: 0,
      committed: 0,
      applied: 0,
      checkpoint: 0,
      journal: { writes: 0, bytes: 0 },
      tick: null,
      refusal: null,
      fault: null,
      lastCommit: null,
      slots: new Map(),
    };
    const slots = [...state.slots.keys()].sort((left, right) => left - right);
    /** @type {SceneCell[]} */
    const cells = slots
      .filter((slot) => slot >= windowFirstSlot && slot <= windowLastSlot)
      .map((slot) => {
        const stamped = state.slots.get(slot);
        return {
          slot,
          view: stamped?.view ?? 0,
          era: stamped?.era ?? 0,
          committed: slot <= state.committed,
          applied: slot <= state.applied,
        };
      });
    return structuralFreeze({
      index,
      node: member.node,
      label: `n${String(index + 1)}`,
      role: state.role,
      down: state.down,
      era: state.era,
      view: state.view,
      primary: state.primary,
      accepted: state.accepted,
      committed: state.committed,
      applied: state.applied,
      checkpoint: state.checkpoint,
      journal: { ...state.journal },
      tick:
        state.tick === null
          ? null
          : {
              nextDue: state.tick.nextDue,
              leadMs: state.tick.nextDue - playheadMs,
              fraction: clamp((state.tick.nextDue - playheadMs) / tickWindowMs, 0, 1),
            },
      refusal: state.refusal === null ? null : { ...state.refusal },
      fault: state.fault === null ? null : { ...state.fault },
      lastCommit: state.lastCommit === null ? null : { ...state.lastCommit },
      cells,
    });
  });

  /** @type {Scene} */
  const scene = {
    playheadMs,
    window: { from: windowFrom === Number.POSITIVE_INFINITY ? 0 : windowFrom, to: windowTo === Number.NEGATIVE_INFINITY ? 0 : windowTo },
    logWindow: { firstSlot: windowFirstSlot, lastSlot: windowLastSlot },
    tickWindowMs,
    roster: resolved,
    servers: sceneServers,
    flights: flights
      .filter((flight) => flight.sent <= playheadMs && playheadMs < flight.arrive)
      .map((flight) => ({
        ...flight,
        fraction: (playheadMs - flight.sent) / (flight.arrive - flight.sent),
      })),
    drops: drops.filter((drop) => drop.at <= playheadMs && playheadMs - drop.at <= Math.min(DROP_GLYPH_HOLD_MS, tickWindowMs)),
    lastClient,
    clientCount,
    recv: { ...recv },
  };
  return structuralFreeze(scene);
}
