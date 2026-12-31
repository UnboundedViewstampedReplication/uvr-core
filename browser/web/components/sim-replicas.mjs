/**
 * The cluster table (`browser/README.md`, The pages): the CLUSTER view —
 * the three replicas with identity, role in words (leader or follower,
 * never colour alone) and their committed and applied frontiers. Plain
 * table markup in the light DOM, inside the page's reflow wrapper.
 * `emphasis` marks the rows the last dispatch touched: an accent
 * outline as the static marker, plus a short flash where motion is
 * welcome (the page's reduced-motion rule keeps the marker, drops the
 * flash).
 */

/**
 * One replica's row as the page renders it.
 *
 * @typedef {object} ReplicaRow
 * @property {string} label the short name (n1, n2, n3)
 * @property {string} host the 32-hex identity
 * @property {"leader" | "follower"} role the role, in words
 * @property {string} committed the committed frontier, decimal
 * @property {string} applied the applied frontier, decimal
 */

/**
 * The frontier table; children are replaced wholesale each render.
 */
export class SimReplicas extends HTMLElement {
  /**
   * @param {object} state
   * @param {ReplicaRow[]} state.rows the three replicas, in order
   * @param {{ hosts: string[], kind: string } | null} [state.emphasis] what the last dispatch touched
   * @returns {void}
   */
  render(state) {
    const touched = new Set(state.emphasis?.hosts ?? []);
    const body = state.rows
      .map(
        (row) =>
          `<tr${touched.has(row.host) ? " data-emphasis" : ""}><th scope="row">${row.label}</th>` +
          `<td><code title="${row.host}">${row.host.slice(0, 8)}…${row.host.slice(-4)}</code></td>` +
          `<td>${row.role}</td><td>${row.committed}</td><td>${row.applied}</td></tr>`,
      )
      .join("");
    this.innerHTML =
      `<div class="table-wrap"><table>` +
      `<caption>the three replicas and their frontiers</caption>` +
      `<thead><tr><th>node</th><th>identity</th><th>role</th><th>committed</th><th>applied</th></tr></thead>` +
      `<tbody>${body}</tbody></table></div>`;
  }
}

customElements.define("sim-replicas", SimReplicas);
