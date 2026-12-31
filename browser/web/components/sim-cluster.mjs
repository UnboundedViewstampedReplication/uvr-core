/**
 * The cluster ring (`browser/README.md`, The pages): the RUN view's
 * stage — three plain circles on a ring, the leader as the double ring,
 * roles stated in words, and an event pip for each recent dispatch on a
 * node (the dots drained from the assembly's activity buffer each
 * render). The vocabulary is `ui-concept/index.html`'s: nodes are plain
 * circles; the leader is the double ring. `emphasis` marks the nodes the
 * last dispatch touched — an accent stroke as the static marker plus a
 * short flash under `prefers-reduced-motion: no-preference` (the page's
 * reduced-motion rule removes the flash and the marker stands). The SVG
 * carries a text summary for `role="img"`, last event included.
 */

/** The three node positions on the ring, by node index. */
const POSITIONS = Object.freeze([
  { x: 160, y: 52 },
  { x: 62, y: 168 },
  { x: 258, y: 168 },
]);

/**
 * One node as the page draws it.
 *
 * @typedef {object} ClusterNode
 * @property {string} label the short name (n1, n2, n3)
 * @property {string} host the 32-hex identity
 * @property {boolean} leader whether this node currently serves as primary
 * @property {string} applied the applied frontier, decimal
 */

/**
 * The ring: children are replaced wholesale each render — light DOM,
 * innerHTML, no framework.
 */
export class SimCluster extends HTMLElement {
  /**
   * @param {object} state
   * @param {ClusterNode[]} state.nodes the three nodes, in order
   * @param {{ host: string, kind: string }[]} state.activity the dispatches since the last render
   * @param {{ hosts: string[], kind: string } | null} [state.emphasis] what the last dispatch touched
   * @returns {void}
   */
  render(state) {
    /** @type {Map<string, string[]>} the recent activity kinds, by host */
    const byHost = new Map();
    for (const event of state.activity) {
      const list = byHost.get(event.host);
      if (list === undefined) {
        byHost.set(event.host, [event.kind]);
      } else {
        list.push(event.kind);
      }
    }
    const touched = new Set(state.emphasis?.hosts ?? []);
    let shapes = "";
    let summary = "";
    state.nodes.forEach((node, index) => {
      const at = POSITIONS[index] ?? { x: 160, y: 100 };
      const role = node.leader ? "leader" : "follower";
      summary += `${node.label} ${role}, applied ${node.applied}; `;
      shapes +=
        `<g class="node"${touched.has(node.host) ? " data-emphasis" : ""}>` +
        `<circle cx="${at.x}" cy="${at.y}" r="26" fill="none" stroke="currentColor" stroke-width="${node.leader ? 2.4 : 1.4}"/>` +
        (node.leader
          ? `<circle cx="${at.x}" cy="${at.y}" r="15" fill="none" stroke="currentColor" stroke-width="1.2"/>`
          : "") +
        `<title>${node.label} — ${role}, applied ${node.applied}, ${node.host}</title>` +
        `</g>` +
        `<text x="${at.x}" y="${at.y + 44}" text-anchor="middle" font-size="12">${node.label} ${role}</text>`;
      const pips = (byHost.get(node.host) ?? []).slice(-4);
      pips.forEach((kind, pip) => {
        shapes +=
          `<circle class="pip" cx="${at.x - (pips.length - 1) * 5 + pip * 10}" cy="${at.y - 38}" r="3" fill="currentColor">` +
          `<title>${node.label}: ${kind}</title></circle>`;
      });
    });
    const labels = state.nodes
      .filter((node) => touched.has(node.host))
      .map((node) => node.label)
      .join(", ");
    this.innerHTML =
      `<svg viewBox="0 0 320 230" role="img" aria-label="the cluster: ${summary}` +
      (state.emphasis !== null && state.emphasis !== undefined && labels !== ""
        ? `last event: ${state.emphasis.kind} at ${labels}; `
        : "") +
      `">` +
      shapes +
      `</svg>`;
  }
}

customElements.define("sim-cluster", SimCluster);
