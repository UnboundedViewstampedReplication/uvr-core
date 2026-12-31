/**
 * The timeline contract — THE SWAP (merge round): the two validators
 * are now a RE-EXPORT of the real generated barrel
 * (`validateTimelineRow` / `validateTimelineBlock` from
 * `web/validators.mjs`, generated from
 * `browser/schemas/timeline-{row,block}.jtd.json`). The local fictional
 * hand-written copy retires to `.tmp/retired-timeline-contract-local.mjs`
 * — the seam pattern's fiction gives way to the landed contract, same
 * error-pair shape, same call sites, nothing else moves.
 *
 * What stays HERE: the fixture perimeter (`readTimelineBlocks` — parse,
 * validate every envelope and every ROW through the barrel, freeze,
 * fail closed naming `timeline block N, row M`), the step law's source
 * (`factRowTimes` — non-tick instants, ascending, distinct), and the
 * closed-set constants the batteries pin (four row kinds, six draw
 * kinds, the contract word).
 *
 * v3 DELTAS (design v3, R6), LOCAL FICTIONAL COPY until the schemas
 * regenerate: the story fixture speaks `timeline/2` with `at` on the
 * DISPLAY axis, `src_at` required on put/take/move (never on tick), and
 * the envelope's FOUR coordinates (`logical_from`/`logical_to`/
 * `display_from`/`display_to` replacing `from`/`to`).
 * `readStoryTimelineBlocks` is that perimeter — at the merge its two
 * validators become barrel re-exports, same swap as before.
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
import { validateTimelineBlock, validateTimelineRow } from "../validators.mjs";

export { validateTimelineBlock, validateTimelineRow };

/** The four row kinds: the closed `_type` union (design §2). */
export const TIMELINE_ROW_TYPES = Object.freeze(["tick", "put", "take", "move"]);

/** The six draw kinds: the closed nested `put.draw` union (design §2). */
export const TIMELINE_DRAW_KINDS = Object.freeze(["server", "lead", "ball", "drop", "cell", "words"]);

/** The block envelope's contract word (design §1.2). */
export const TIMELINE_CONTRACT = "timeline/2";

/**
 * One timeline block (the landed envelope).
 *
 * @typedef {object} TimelineBlock
 * @property {string} contract
 * @property {number} index
 * @property {number} logical_from
 * @property {number} logical_to
 * @property {number} display_from
 * @property {number} display_to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {unknown[]} rows
 */

/**
 * A `put` row's nested draw state — the landed schema's transcription
 * (JTD carries no types; the schemas stay canonical).
 *
 * @typedef {{ kind: "server", node: number, label: string, role: "primary" | "follower", down: boolean, view: number, tint: number }
 *   | { kind: "lead", node: number, window: number }
 *   | { kind: "ball", from: number, to: number }
 *   | { kind: "drop", from: number, to: number }
 *   | { kind: "cell", node: number, slot: number, view: number, tint: number, committed: boolean, applied: boolean }
 *   | { kind: "words", text: string }} TimelineDraw
 */

/**
 * One row of the landed union.
 *
 * @typedef {{ _type: "tick", at: number, seq: number }
 *   | { _type: "put", at: number, seq: number, subject: string, draw: any }
 *   | { _type: "take", at: number, seq: number, subject: string }
 *   | { _type: "move", at: number, seq: number, subject: string, keys: Array<{ at: number, v: number }> }} TimelineRow
 */

/**
 * The fixture perimeter: parse a decoded timeline file into frozen
 * blocks — every envelope validated, every ROW validated through the
 * REAL barrel, fail closed naming `timeline block N, row M` (the
 * kernel law, design §1.2).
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


/**
 * One v3 (display-axis) story block.
 *
 * @typedef {object} TimelineBlockV3
 * @property {string} contract
 * @property {number} index
 * @property {number} logical_from
 * @property {number} logical_to
 * @property {number} display_from
 * @property {number} display_to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {unknown[]} rows
 */

/**
 * The block's display end across BOTH envelope generations: the v3
 * story extent, falling back to the v1 `to` for the conformance
 * corpus — what the player's buffer, slider and refill read.
 *
 * @param {{ display_to?: number, to?: number }} block
 * @returns {number}
 */
export function displayEnd(block) {
  const end = block.display_to ?? block.to;
  if (typeof end !== "number" || !Number.isFinite(end)) {
    throw new Error("displayEnd: the block carries neither display_to nor to");
  }
  return end;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isUint32V3(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4294967295;
}

/**
 * @param {Record<string, unknown>} record
 * @param {string[]} allowed
 * @param {string} base
 * @returns {Array<{ instancePath: string, schemaPath: string }>}
 */
function extrasV3(record, allowed, base) {
  /** @type {Array<{ instancePath: string, schemaPath: string }>} */
  const errors = [];
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      errors.push({ instancePath: `${base}/${key}`, schemaPath: "/additionalProperties" });
    }
  }
  return errors;
}

/**
 * The LOCAL v3 `put.draw` union (the landed nested-discriminator
 * shape, plus nothing new): six kinds, declared fields only.
 *
 * @param {unknown} draw
 * @param {string} base
 * @returns {Array<{ instancePath: string, schemaPath: string }>}
 */
function drawV3(draw, base) {
  if (typeof draw !== "object" || draw === null || Array.isArray(draw)) {
    return [{ instancePath: base, schemaPath: "/properties/draw/type" }];
  }
  const record = /** @type {Record<string, unknown>} */ (draw);
  /** @type {Array<{ instancePath: string, schemaPath: string }>} */
  const errors = [];
  const uint = (/** @type {string} */ field) => {
    if (!isUint32V3(record[field])) {
      errors.push({ instancePath: `${base}/${field}`, schemaPath: "/type" });
    }
  };
  switch (record.kind) {
    case "server": {
      errors.push(...extrasV3(record, ["kind", "node", "label", "role", "down", "view", "tint"], base));
      uint("node");
      uint("view");
      uint("tint");
      if (typeof record.label !== "string") errors.push({ instancePath: `${base}/label`, schemaPath: "/type" });
      if (record.role !== "primary" && record.role !== "follower") errors.push({ instancePath: `${base}/role`, schemaPath: "/enum" });
      if (typeof record.down !== "boolean") errors.push({ instancePath: `${base}/down`, schemaPath: "/type" });
      return errors;
    }
    case "lead": {
      errors.push(...extrasV3(record, ["kind", "node", "window"], base));
      uint("node");
      uint("window");
      return errors;
    }
    case "ball":
    case "drop": {
      errors.push(...extrasV3(record, ["kind", "from", "to"], base));
      uint("from");
      uint("to");
      return errors;
    }
    case "cell": {
      errors.push(...extrasV3(record, ["kind", "node", "slot", "view", "tint", "committed", "applied"], base));
      uint("node");
      uint("slot");
      uint("view");
      uint("tint");
      if (typeof record.committed !== "boolean") errors.push({ instancePath: `${base}/committed`, schemaPath: "/type" });
      if (typeof record.applied !== "boolean") errors.push({ instancePath: `${base}/applied`, schemaPath: "/type" });
      return errors;
    }
    case "words": {
      errors.push(...extrasV3(record, ["kind", "text"], base));
      if (typeof record.text !== "string") errors.push({ instancePath: `${base}/text`, schemaPath: "/type" });
      return errors;
    }
    default:
      return [{ instancePath: `${base}/kind`, schemaPath: "/discriminator" }];
  }
}

/**
 * Validates one v3 row: `at` is DISPLAY ms; `src_at` (uint32, the tape
 * instant) is REQUIRED on `put`/`take`/`move` and FORBIDDEN on `tick`.
 * Empty means valid — the generated barrel's shape, so the merge swap
 * is a re-export.
 *
 * @param {unknown} row
 * @returns {Array<{ instancePath: string, schemaPath: string }>}
 */
export function validateTimelineRowV3(row) {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return [{ instancePath: "", schemaPath: "/type" }];
  }
  const record = /** @type {Record<string, unknown>} */ (row);
  if (typeof record._type !== "string" || !TIMELINE_ROW_TYPES.includes(record._type)) {
    return [{ instancePath: "/_type", schemaPath: "/discriminator" }];
  }
  /** @type {Array<{ instancePath: string, schemaPath: string }>} */
  const errors = [];
  if (!isUint32V3(record.at)) errors.push({ instancePath: "/at", schemaPath: "/type" });
  if (!isUint32V3(record.seq)) errors.push({ instancePath: "/seq", schemaPath: "/type" });
  switch (record._type) {
    case "tick": {
      errors.push(...extrasV3(record, ["_type", "at", "seq"], ""));
      return errors;
    }
    case "put": {
      errors.push(...extrasV3(record, ["_type", "at", "seq", "src_at", "subject", "draw"], ""));
      if (!isUint32V3(record.src_at)) errors.push({ instancePath: "/src_at", schemaPath: "/type" });
      if (typeof record.subject !== "string") errors.push({ instancePath: "/subject", schemaPath: "/type" });
      errors.push(...drawV3(record.draw, "/draw"));
      return errors;
    }
    case "take": {
      errors.push(...extrasV3(record, ["_type", "at", "seq", "src_at", "subject"], ""));
      if (!isUint32V3(record.src_at)) errors.push({ instancePath: "/src_at", schemaPath: "/type" });
      if (typeof record.subject !== "string") errors.push({ instancePath: "/subject", schemaPath: "/type" });
      return errors;
    }
    case "move": {
      errors.push(...extrasV3(record, ["_type", "at", "seq", "src_at", "subject", "keys"], ""));
      if (!isUint32V3(record.src_at)) errors.push({ instancePath: "/src_at", schemaPath: "/type" });
      if (typeof record.subject !== "string") errors.push({ instancePath: "/subject", schemaPath: "/type" });
      if (!Array.isArray(record.keys)) {
        errors.push({ instancePath: "/keys", schemaPath: "/elements" });
        return errors;
      }
      record.keys.forEach((key, index) => {
        if (typeof key !== "object" || key === null || Array.isArray(key)) {
          errors.push({ instancePath: `/keys/${String(index)}`, schemaPath: "/elements/type" });
          return;
        }
        const pair = /** @type {Record<string, unknown>} */ (key);
        errors.push(...extrasV3(pair, ["at", "v"], `/keys/${String(index)}`));
        if (!isUint32V3(pair.at)) errors.push({ instancePath: `/keys/${String(index)}/at`, schemaPath: "/type" });
        if (typeof pair.v !== "number" || !Number.isFinite(pair.v)) {
          errors.push({ instancePath: `/keys/${String(index)}/v`, schemaPath: "/type" });
        }
      });
      return errors;
    }
    default:
      return [{ instancePath: "/_type", schemaPath: "/discriminator" }];
  }
}

/**
 * Validates one v3 envelope: `contract` is exactly `timeline/2`, the
 * FOUR coordinates (and no v1 `from`/`to`), index and seq fields, the
 * rows array — closed objects throughout.
 *
 * @param {unknown} block
 * @returns {Array<{ instancePath: string, schemaPath: string }>}
 */
export function validateTimelineBlockV3(block) {
  if (typeof block !== "object" || block === null || Array.isArray(block)) {
    return [{ instancePath: "", schemaPath: "/type" }];
  }
  const record = /** @type {Record<string, unknown>} */ (block);
  /** @type {Array<{ instancePath: string, schemaPath: string }>} */
  const errors = [];
  if (record.contract !== "timeline/2") {
    errors.push({ instancePath: "/contract", schemaPath: "/enum" });
  }
  for (const field of ["index", "logical_from", "logical_to", "display_from", "display_to", "first_seq", "last_seq"]) {
    if (!isUint32V3(record[field])) {
      errors.push({ instancePath: `/${field}`, schemaPath: "/type" });
    }
  }
  if (!Array.isArray(record.rows)) errors.push({ instancePath: "/rows", schemaPath: "/elements" });
  errors.push(...extrasV3(
    record,
    ["contract", "index", "logical_from", "logical_to", "display_from", "display_to", "first_seq", "last_seq", "rows"],
    "",
  ));
  return errors;
}

/**
 * The STORY fixture's perimeter: v3 envelopes and v3 rows, fail closed
 * naming `story block N` / `story block N, row M`, frozen — the same
 * kernel law as `readTimelineBlocks`, over the LOCAL v3 copy.
 *
 * @param {unknown} parsed the decoded file (a JSON array of blocks)
 * @returns {TimelineBlockV3[]} the validated, frozen blocks
 */
export function readStoryTimelineBlocks(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error("story fixture must be a JSON array of block envelopes");
  }
  /** @type {TimelineBlockV3[]} */
  const blocks = [];
  parsed.forEach((row, index) => {
    const blockErrors = validateTimelineBlockV3(row);
    if (blockErrors.length > 0) {
      throw new Error(`story block ${String(index)} is invalid: ${JSON.stringify(blockErrors[0])}`);
    }
    const block = /** @type {TimelineBlockV3} */ (row);
    block.rows.forEach((timelineRow, position) => {
      const rowErrors = validateTimelineRowV3(timelineRow);
      if (rowErrors.length > 0) {
        throw new Error(
          `story block ${String(index)}, row ${String(position)} is invalid: ${JSON.stringify(rowErrors[0])}`,
        );
      }
    });
    blocks.push(structuralFreeze(block));
  });
  if (blocks.length === 0) {
    throw new Error("story fixture carries no blocks");
  }
  return blocks;
}
