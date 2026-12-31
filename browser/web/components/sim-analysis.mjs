/**
 * The analysis view (`browser/README.md`, The pages): the four-way
 * verdict as a word (never colour alone), the facts it was derived from
 * — queue depth, outstanding client operations, speed — each replica's
 * applied frontier, and its last journal checkpoint (the state-sync
 * accounting a paused run reports). A fail-closed read that refused is
 * rendered as a named fault line per node, never silently.
 */

/**
 * One node's analysis line.
 *
 * @typedef {object} AnalysisNode
 * @property {string} label the short name (n1, n2, n3)
 * @property {string} host the 32-hex identity
 * @property {string} applied the applied frontier, decimal
 * @property {string | null} checkpoint the last checkpoint's summary, when one stands
 * @property {string | null} fault the fail-closed refusal, when the read refused
 */

/**
 * The verdict panel; children are replaced wholesale each render.
 */
export class SimAnalysis extends HTMLElement {
  /**
   * @param {object} state
   * @param {string} state.verdict the four-way verdict word
   * @param {number} state.queueSize records left in the one global queue
   * @param {number} state.outstanding client operations issued but never applied
   * @param {number} state.speed the run's speed, sim ms per real ms
   * @param {AnalysisNode[]} state.nodes the three nodes, in order
   * @returns {void}
   */
  render(state) {
    const facts =
      `<ul class="facts">` +
      `<li>queue: ${state.queueSize} records</li>` +
      `<li>outstanding client operations: ${state.outstanding}</li>` +
      `<li>speed: ${state.speed}× sim ms per real ms</li>` +
      `</ul>`;
    const body = state.nodes
      .map((node) => {
        const checkpoint =
          node.fault !== null
            ? `<span class="fault">refused: ${node.fault}</span>`
            : (node.checkpoint ?? "no checkpoint yet");
        return (
          `<tr><th scope="row">${node.label}</th>` +
          `<td><code title="${node.host}">${node.host.slice(0, 8)}…${node.host.slice(-4)}</code></td>` +
          `<td>${node.applied}</td><td>${checkpoint}</td></tr>`
        );
      })
      .join("");
    this.innerHTML =
      `<p class="verdict">verdict: <strong>${state.verdict}</strong></p>` +
      facts +
      `<div class="table-wrap"><table>` +
      `<caption>frontiers and the paused run's checkpoints</caption>` +
      `<thead><tr><th>node</th><th>identity</th><th>applied</th><th>last checkpoint</th></tr></thead>` +
      `<tbody>${body}</tbody></table></div>`;
  }
}

customElements.define("sim-analysis", SimAnalysis);
