/**
 * The provenance battery: the RaftScope ISC carriage law (decision-log
 * entry 19, plan section 1). The licence copy is byte-for-byte the
 * upstream `LICENSE`, every derived file carries the verbatim notice
 * in its header, and no copyright holder is ever invented.
 *
 * Derived set: every file under `browser/web/uvrscope/`, plus
 * `browser/uvrscope.html` and `browser/uvrscope.css`.
 */
import { test, assert, assertEqual } from "./harness.mjs";

/**
 * The verbatim notice, exactly as RaftScope's LICENSE carries it. The
 * provenance line lives ABOVE this block and outside it, never merged
 * into it.
 *
 * @type {readonly string[]}
 */
export const NOTICE_LINES = Object.freeze([
  "Copyright (c) 2014 Stanford University",
  "",
  "Permission to use, copy, modify, and distribute this software for any",
  "purpose with or without fee is hereby granted, provided that the above",
  "copyright notice and this permission notice appear in all copies.",
  "",
  "THE SOFTWARE IS PROVIDED \"AS IS\" AND THE AUTHOR(S) DISCLAIM ALL WARRANTIES",
  "WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF",
  "MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL AUTHORS BE LIABLE FOR",
  "ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES",
  "WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN",
  "ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF",
  "OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.",
]);

/** The upstream licence file's exact length in bytes (734). */
const LICENCE_BYTE_LENGTH = 734;

/** The upstream licence file's exact SHA-256, hex. */
const LICENCE_SHA256 = "eb3561074272c6dc1e502951fddd4c31fa29ea82bb24dc31e9ab52a82b7deced";

/**
 * The derived set: every file the carriage law covers, relative to
 * `browser/test/`.
 *
 * @type {readonly string[]}
 */
const DERIVED_FILES = Object.freeze([
  "../web/uvrscope/LICENSE.raftscope",
  "../web/uvrscope/geometry.mjs",
  "../web/uvrscope/renderer.mjs",
  "../web/uvrscope/player.mjs",
  "../web/uvrscope/transport.mjs",
  "../web/uvrscope/page.mjs",
  "../web/uvrscope/timeline-contract.mjs",
  "../web/uvrscope/transform-seam.mjs",
  "../uvrscope.html",
  "../uvrscope.css",
]);

/**
 * Fetches a shipped file's text through the URL the battery names.
 *
 * @param {string} relative the path relative to this module
 * @returns {Promise<string>}
 */
async function fetchText(relative) {
  const response = await fetch(new URL(relative, import.meta.url));
  assert(response.ok, `missing derived file ${relative} (HTTP ${String(response.status)})`);
  return response.text();
}

/**
 * Strips one line's comment syntax so the notice line can be compared
 * as plain text: a JS/CSS block-comment star, a `//`, or HTML-comment
 * plainness all normalise to the same string.
 *
 * @param {string} line
 * @returns {string}
 */
function normalise(line) {
  return line.trim().replace(/^(?:\*|\/\/)\s?/, "");
}

/**
 * The first notice line the file does not carry, or null when it
 * carries every one in order-agnostic membership.
 *
 * @param {string} text
 * @returns {string | null}
 */
function missingNoticeLine(text) {
  const lines = text.split("\n").map(normalise);
  for (const notice of NOTICE_LINES) {
    if (!lines.includes(notice)) {
      return notice;
    }
  }
  return null;
}

/**
 * Registers this battery's tests with the shared harness.
 *
 * @returns {void}
 */
export function registerUvrscopeProvenanceTests() {
  test("uvrscope-provenance.licence-copy-is-the-upstream-notice-byte-for-byte", async () => {
    const text = await fetchText("../web/uvrscope/LICENSE.raftscope");
    const bytes = new TextEncoder().encode(text);
    assertEqual(bytes.length, LICENCE_BYTE_LENGTH, "the licence copy is the upstream byte length");
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    assertEqual(hex, LICENCE_SHA256, "the licence copy is the upstream SHA-256");
  });

  test("uvrscope-provenance.derived-files-carry-the-verbatim-notice", async () => {
    for (const file of DERIVED_FILES) {
      const text = await fetchText(file);
      const missing = missingNoticeLine(text);
      assert(
        missing === null,
        `${file} does not carry the verbatim notice: first missing line ${JSON.stringify(missing)}`,
      );
    }
  });

  test("uvrscope-provenance.no-invented-attribution-anywhere-in-the-derived-set", async () => {
    for (const file of DERIVED_FILES) {
      const text = await fetchText(file);
      for (const raw of text.split("\n")) {
        const line = normalise(raw);
        if (line.startsWith("Copyright")) {
          assertEqual(
            line,
            "Copyright (c) 2014 Stanford University",
            `${file} names a copyright holder beyond the upstream notice`,
          );
        }
      }
    }
  });

}
