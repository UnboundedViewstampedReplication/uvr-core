/**
 * @typedef {object} Study
 * @property {string} label
 * @property {string} title
 * @property {string} description
 * @property {string} paper
 * @property {string} ink
 * @property {string} line
 * @property {string} accent
 * @property {string} fault
 * @property {string} scene
 */

/** @type {Record<"field" | "instrument" | "atlas", Study>} */
const studies = {
  field: { label: "01 / FIELD NOTES", title: "A quiet view of agreement", description: "A warm, editorial treatment that puts the cluster first.", paper: "#f8f7f0", ink: "#253d32", line: "#d7e2d7", accent: "#207657", fault: "#ad4a37", scene: "#edf3ea" },
  instrument: { label: "02 / INSTRUMENT", title: "A cluster under observation", description: "A high-contrast instrument panel for following motion and state.", paper: "#101d29", ink: "#edf6f5", line: "#304b58", accent: "#61d8c0", fault: "#ff9c7e", scene: "#172d3a" },
  atlas: { label: "03 / ATLAS", title: "The shape of a replicated system", description: "A crisp diagram with a restrained, technical palette.", paper: "#f5f7fc", ink: "#243252", line: "#d3dced", accent: "#395dca", fault: "#b44856", scene: "#ffffff" },
};
const key = new URLSearchParams(location.search).get("study") || "field";
const selected = /** @type {"field" | "instrument" | "atlas"} */ (key);
const study = studies[selected] || studies.field;
const label = document.querySelector("#label");
const title = document.querySelector("#title");
const description = document.querySelector("#description");
if (!(label instanceof HTMLElement) || !(title instanceof HTMLElement) || !(description instanceof HTMLElement)) {
  throw new Error("studies page is missing its label, title or description");
}
label.textContent = study.label;
title.textContent = study.title;
description.textContent = study.description;
document.querySelectorAll("nav a").forEach(link => {
  if (link instanceof HTMLAnchorElement && new URL(link.href).searchParams.get("study") === key) link.setAttribute("aria-current", "page");
});
const frame = document.querySelector("iframe");
const detail = document.querySelector("#detail");
if (!(frame instanceof HTMLIFrameElement) || !(detail instanceof HTMLButtonElement)) {
  throw new Error("studies page is missing its replay frame or detail button");
}
let showingLogs = false;
function applyStyle() {
  const doc = frame?.contentDocument;
  if (!doc) return;
  let style = doc.querySelector("style#study-style");
  if (!style) { style = doc.createElement("style"); style.id = "study-style"; doc.head.append(style); }
  style.textContent = `
    :root { --paper:${study.paper}; --surface:${study.scene}; --ink:${study.ink}; --muted:${study.ink}; --line:${study.line}; --track:${study.line}; --accent:${study.accent}; --fault:${study.fault}; color-scheme:${key === "instrument" ? "dark" : "light"}; }
    body { padding: 0 12px 16px; background: var(--paper); color:var(--ink); }
    .page-header,.page-footer,#scene-heading,#controls-heading { display:none; }
    main { max-width:none; }
    .scene { background:var(--surface); border:0; border-radius:8px; }
    svg .logs { display:${showingLogs ? "inline" : "none"}; }
    svg #ring { fill: ${key === "instrument" ? "#203d49" : study.line}; }
    .status-line { margin: .6rem 0; font-size:.8rem; }
    button,input,select { accent-color:var(--accent); }
  `;
}
frame.addEventListener("load", applyStyle);
detail.addEventListener("click", () => {
  showingLogs = !showingLogs;
  detail.setAttribute("aria-pressed", String(showingLogs));
  detail.textContent = showingLogs ? "Hide replica logs" : "Show replica logs";
  applyStyle();
});
