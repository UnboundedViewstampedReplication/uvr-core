/**
 * The timeline contract, LOCAL FICTIONAL COPY (the transport-mock
 * pattern again): a hand-written validator for the two DRAFT schemas
 * `browser/schemas/timeline-row.jtd.json` and
 * `timeline-block.jtd.json` exactly as design v2 §1.2 states them —
 * FOUR row kinds (`tick`, `put`, `take`, `move`), the NESTED `put.draw`
 * discriminator over SIX draw kinds (`server`, `lead`, `ball`, `drop`,
 * `cell`, `words`), and the block envelope with `contract: "timeline/1"`.
 *
 * SWAP AT THE MERGE: when the generated barrel lands
 * (`validateTimelineRow` / `validateTimelineBlock` from
 * `web/validators.mjs`), this module's two validators become re-exports
 * and every call site is already written against their shape
 * (`errors[]` with instance/schema pairs, empty means valid). Nothing
 * else moves. RFC 8927's semantics are honoured here as they would be
 * generated: closed objects, declared properties only, the empty form
 * never used as an object schema.
 *
 * Carried under the RaftScope port's ISC carriage law (decision-log
 * entry 19), <https://github.com/ongardie/raftscope>: this file sits in
 * the ported set's directory and the set carries the notice whole.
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
 */
import { structuralFreeze } from "../structural-freeze.mjs";

/** The four row kinds: the closed `_type` union (design §2). */
export const TIMELINE_ROW_TYPES = Object.freeze(["tick", "put", "take", "move"]);

/** The six draw kinds: the closed nested `put.draw` union (design §2). */
export const TIMELINE_DRAW_KINDS = Object.freeze(["server", "lead", "ball", "drop", "cell", "words"]);

/** The block envelope's contract word (design §1.2). */
export const TIMELINE_CONTRACT = "timeline/1";

/**
 * One validation error, in the generated barrel's pair shape.
 *
 * @typedef {{ instancePath: string, schemaPath: string }} ValidationError
 */

/**
 * One timeline block (the draft envelope).
 *
 * @typedef {object} TimelineBlock
 * @property {string} contract
 * @property {number} index
 * @property {number} from
 * @property {number} to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {unknown[]} rows
 */

/**
 * A `put` row's nested draw state.
 *
 * @typedef {{ kind: "server", node: number, label: string, role: "primary" | "follower", down: boolean, view: number, tint: number }
 *   | { kind: "lead", node: number, window: number }
 *   | { kind: "ball", from: number, to: number }
 *   | { kind: "drop", from: number, to: number }
 *   | { kind: "cell", node: number, slot: number, view: number, tint: number, committed: boolean, applied: boolean }
 *   | { kind: "words", text: string }} TimelineDraw
 */

/**
 * One row of the draft union.
 *
 * @typedef {{ _type: "tick", at: number, seq: number }
 *   | { _type: "put", at: number, seq: number, subject: string, draw: TimelineDraw }
 *   | { _type: "take", at: number, seq: number, subject: string }
 *   | { _type: "move", at: number, seq: number, subject: string, keys: Array<{ at: number, v: number }> }} TimelineRow
 */

/**
 * @param {string} instancePath
 * @param {string} schemaPath
 * @returns {ValidationError}
 */
function err(instancePath, schemaPath) {
  return { instancePath, schemaPath };
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isUint32(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isFloat64(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * @param {Record<string, unknown>} record
 * @param {string[]} allowed
 * @param {string} base
 * @returns {ValidationError[]}
 */
function rejectExtras(record, allowed, base) {
  /** @type {ValidationError[]} */
  const errors = [];
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      errors.push(err(`${base}/${key}`, "/additionalProperties"));
    }
  }
  return errors;
}

/**
 * Validates the nested `put.draw` union: the discriminator `kind`, its
 * declared fields, nothing else (design §1.2).
 *
 * @param {unknown} draw
 * @param {string} base
 * @returns {ValidationError[]}
 */
function validateDraw(draw, base) {
  if (typeof draw !== "object" || draw === null || Array.isArray(draw)) {
    return [err(base, "/properties/draw/type")];
  }
  const record = /** @type {Record<string, unknown>} */ (draw);
  const kind = record.kind;
  /** @type {ValidationError[]} */
  const errors = [];
  switch (kind) {
    case "server": {
      errors.push(...rejectExtras(record, ["kind", "node", "label", "role", "down", "view", "tint"], base));
      if (!isUint32(record.node)) errors.push(err(`${base}/node`, "/properties/node/type"));
      if (typeof record.label !== "string") errors.push(err(`${base}/label`, "/properties/label/type"));
      if (record.role !== "primary" && record.role !== "follower") {
        errors.push(err(`${base}/role`, "/properties/role/enum"));
      }
      if (typeof record.down !== "boolean") errors.push(err(`${base}/down`, "/properties/down/type"));
      if (!isUint32(record.view)) errors.push(err(`${base}/view`, "/properties/view/type"));
      if (!isUint32(record.tint)) errors.push(err(`${base}/tint`, "/properties/tint/type"));
      return errors;
    }
    case "lead": {
      errors.push(...rejectExtras(record, ["kind", "node", "window"], base));
      if (!isUint32(record.node)) errors.push(err(`${base}/node`, "/properties/node/type"));
      if (!isUint32(record.window)) errors.push(err(`${base}/window`, "/properties/window/type"));
      return errors;
    }
    case "ball":
    case "drop": {
      errors.push(...rejectExtras(record, ["kind", "from", "to"], base));
      if (!isUint32(record.from)) errors.push(err(`${base}/from`, "/properties/from/type"));
      if (!isUint32(record.to)) errors.push(err(`${base}/to`, "/properties/to/type"));
      return errors;
    }
    case "cell": {
      errors.push(...rejectExtras(record, ["kind", "node", "slot", "view", "tint", "committed", "applied"], base));
      if (!isUint32(record.node)) errors.push(err(`${base}/node`, "/properties/node/type"));
      if (!isUint32(record.slot)) errors.push(err(`${base}/slot`, "/properties/slot/type"));
      if (!isUint32(record.view)) errors.push(err(`${base}/view`, "/properties/view/type"));
      if (!isUint32(record.tint)) errors.push(err(`${base}/tint`, "/properties/tint/type"));
      if (typeof record.committed !== "boolean") errors.push(err(`${base}/committed`, "/properties/committed/type"));
      if (typeof record.applied !== "boolean") errors.push(err(`${base}/applied`, "/properties/applied/type"));
      return errors;
    }
    case "words": {
      errors.push(...rejectExtras(record, ["kind", "text"], base));
      if (typeof record.text !== "string") errors.push(err(`${base}/text`, "/properties/text/type"));
      return errors;
    }
    default:
      return [err(`${base}/kind`, "/discriminator/kind")];
  }
}

/**
 * Validates one timeline row against the draft union (design §1.2).
 * Returns every error; an empty array means valid — the generated
 * barrel's shape, so the merge swap is a re-export.
 *
 * @param {unknown} row
 * @returns {ValidationError[]}
 */
export function validateTimelineRow(row) {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return [err("", "/type")];
  }
  const record = /** @type {Record<string, unknown>} */ (row);
  const type = record._type;
  if (typeof type !== "string" || !TIMELINE_ROW_TYPES.includes(type)) {
    return [err("/_type", "/discriminator")];
  }
  /** @type {ValidationError[]} */
  const errors = [];
  if (!isUint32(record.at)) errors.push(err("/at", "/properties/at/type"));
  if (!isUint32(record.seq)) errors.push(err("/seq", "/properties/seq/type"));
  switch (type) {
    case "tick": {
      // I4: a tick carries ONLY its instant — closed, no effect rides.
      errors.push(...rejectExtras(record, ["_type", "at", "seq"], ""));
      return errors;
    }
    case "put": {
      errors.push(...rejectExtras(record, ["_type", "at", "seq", "subject", "draw"], ""));
      if (typeof record.subject !== "string") errors.push(err("/subject", "/properties/subject/type"));
      errors.push(...validateDraw(record.draw, "/draw"));
      return errors;
    }
    case "take": {
      errors.push(...rejectExtras(record, ["_type", "at", "seq", "subject"], ""));
      if (typeof record.subject !== "string") errors.push(err("/subject", "/properties/subject/type"));
      return errors;
    }
    case "move": {
      errors.push(...rejectExtras(record, ["_type", "at", "seq", "subject", "keys"], ""));
      if (typeof record.subject !== "string") errors.push(err("/subject", "/properties/subject/type"));
      if (!Array.isArray(record.keys)) {
        errors.push(err("/keys", "/properties/keys/elements/type"));
        return errors;
      }
      record.keys.forEach((key, index) => {
        if (typeof key !== "object" || key === null || Array.isArray(key)) {
          errors.push(err(`/keys/${String(index)}`, "/elements/type"));
          return;
        }
        const pair = /** @type {Record<string, unknown>} */ (key);
        errors.push(...rejectExtras(pair, ["at", "v"], `/keys/${String(index)}`));
        if (!isUint32(pair.at)) errors.push(err(`/keys/${String(index)}/at`, "/elements/properties/at/type"));
        if (!isFloat64(pair.v)) errors.push(err(`/keys/${String(index)}/v`, "/elements/properties/v/type"));
      });
      return errors;
    }
    default:
      return [err("/_type", "/discriminator")];
  }
}

/**
 * Validates one block envelope's STRUCTURE (design §1.2). The rows are
 * an untyped element array here — the composition law is that each row
 * is validated by `validateTimelineRow`, which `readTimelineBlocks`
 * does per row, naming block and row (the tape fixture's perimeter
 * shape, kernel law).
 *
 * @param {unknown} block
 * @returns {ValidationError[]}
 */
export function validateTimelineBlock(block) {
  if (typeof block !== "object" || block === null || Array.isArray(block)) {
    return [err("", "/type")];
  }
  const record = /** @type {Record<string, unknown>} */ (block);
  /** @type {ValidationError[]} */
  const errors = [];
  if (typeof record.contract !== "string") errors.push(err("/contract", "/properties/contract/type"));
  if (!isUint32(record.index)) errors.push(err("/index", "/properties/index/type"));
  if (!isUint32(record.from)) errors.push(err("/from", "/properties/from/type"));
  if (!isUint32(record.to)) errors.push(err("/to", "/properties/to/type"));
  if (!isUint32(record.first_seq)) errors.push(err("/first_seq", "/properties/first_seq/type"));
  if (!isUint32(record.last_seq)) errors.push(err("/last_seq", "/properties/last_seq/type"));
  if (!Array.isArray(record.rows)) errors.push(err("/rows", "/properties/rows/elements/type"));
  errors.push(...rejectExtras(record, ["contract", "index", "from", "to", "first_seq", "last_seq", "rows"], ""));
  return errors;
}

/**
 * The fixture perimeter: parse a decoded timeline file into frozen
 * blocks — every envelope validated, every ROW validated, fail closed
 * naming `timeline block N, row M` (the kernel law, design §1.2).
 *
 * @param {unknown} parsed the decoded file (a JSON array of blocks)
 * @returns {TimelineBlock[]} the validated, frozen blocks
 */
export function readTimelineBlocks(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error("timeline fixture must be a JSON array of block envelopes");
  }
  /** @type {TimelineBlock[]} */
  const blocks = [];
  parsed.forEach((row, index) => {
    const blockErrors = validateTimelineBlock(row);
    if (blockErrors.length > 0) {
      throw new Error(`timeline block ${String(index)} is invalid: ${JSON.stringify(blockErrors[0])}`);
    }
    const block = /** @type {TimelineBlock} */ (row);
    block.rows.forEach((timelineRow, position) => {
      const rowErrors = validateTimelineRow(timelineRow);
      if (rowErrors.length > 0) {
        throw new Error(
          `timeline block ${String(index)}, row ${String(position)} is invalid: ${JSON.stringify(rowErrors[0])}`,
        );
      }
    });
    blocks.push(structuralFreeze(block));
  });
  if (blocks.length === 0) {
    throw new Error("timeline fixture carries no blocks");
  }
  return blocks;
}

/**
 * The FACT-row instants of a block list: every row's `at` whose kind
 * is NOT `tick`, de-duplicated and ascending — what the player's step
 * walks (design §5: `tick` rows are never stepped to).
 *
 * @param {Array<{ rows: unknown[] }>} blocks
 * @returns {number[]} the fact instants, ascending and distinct
 */
export function factRowTimes(blocks) {
  /** @type {Set<number>} */
  const times = new Set();
  for (const block of blocks) {
    for (const row of block.rows) {
      const typed = /** @type {{ _type: string, at: number }} */ (row);
      if (typed._type !== "tick") {
        times.add(typed.at);
      }
    }
  }
  return [...times].sort((left, right) => left - right);
}
