/**
 * The flight recorder view (`browser/README.md`, The pages): each node's
 * rows newest first, as text lines — the pinned record set read through
 * the storage seam's fail-closed `readAll`. A refusal from that read is
 * rendered as a named fault line (the row named in the message), never
 * a partial list presented as whole. `emphasis` marks the newest row of
 * each node the last dispatch wrote to — the row it wrote — with the
 * same static-marker-plus-flash treatment the other views take.
 */

/** How many rows each node shows: the newest stand, the rest are counted. */
const PAGE_ROWS = 100;

/**
 * One node's slice of the recorder.
 *
 * @typedef {object} LogHost
 * @property {string} label the short name (n1, n2, n3)
 * @property {string} host the 32-hex identity
 * @property {import("../store.mjs").SimEvent[]} rows the validated rows, key order (oldest first)
 * @property {string | null} fault the fail-closed refusal, when the read refused
 */

/**
 * One row as a line of text — every field the pinned kind carries.
 *
 * @param {import("../store.mjs").SimEvent} row
 * @returns {string}
 */
function rowLine(row) {
  switch (row.kind) {
    case "tick":
      return `t=${row.at} tick`;
    case "deliver":
      return `t=${row.at} deliver from ${row.from.slice(0, 8)}`;
    case "send":
      return `t=${row.at} send to ${row.to.slice(0, 8)} (${row.bytes} B)`;
    case "apply":
      return `t=${row.at} apply slot ${row.slot} op ${row.msb}:${row.lsb}`;
    case "refuse":
      return `t=${row.at} refuse input ${row.input} — ${row.reason}`;
    case "client":
      return `t=${row.at} client ${row.verb}`;
    case "fault":
      return `t=${row.at} fault ${row.action}`;
    case "drop":
      return `t=${row.at} drop ${row.from.slice(0, 8)}→${row.to.slice(0, 8)}`;
    default:
      throw new Error(`unknown row kind: ${String(/** @type {{ kind: string }} */ (row).kind)}`);
  }
}

/**
 * The logs view; children are replaced wholesale each render.
 */
export class SimLog extends HTMLElement {
  /**
   * @param {object} state
   * @param {LogHost[]} state.hosts the three nodes, in order
   * @param {{ hosts: string[], kind: string } | null} [state.emphasis] what the last dispatch touched
   * @returns {void}
   */
  render(state) {
    const touched = new Set(state.emphasis?.hosts ?? []);
    const sections = state.hosts
      .map((entry) => {
        const head = `<h3>${entry.label} <code>${entry.host}</code></h3>`;
        if (entry.fault !== null) {
          return `<section class="node-log">${head}<p class="fault">refused: ${entry.fault}</p></section>`;
        }
        const newest = entry.rows.slice().reverse();
        const shown = newest.slice(0, PAGE_ROWS);
        const mark = touched.has(entry.host);
        const lines = shown
          .map((row, index) => `<li${mark && index === 0 ? " data-emphasis" : ""}>${rowLine(row)}</li>`)
          .join("");
        const count =
          entry.rows.length > shown.length
            ? `<p class="note">showing the newest ${shown.length} of ${entry.rows.length} rows</p>`
            : `<p class="note">${entry.rows.length} rows</p>`;
        return `<section class="node-log">${head}${count}<ol class="rows">${lines}</ol></section>`;
      })
      .join("");
    this.innerHTML = sections;
  }
}

customElements.define("sim-log", SimLog);
