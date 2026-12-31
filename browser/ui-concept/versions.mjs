import { SCENARIOS, expandScript } from "./scenarios.mjs";
import { formatLead, pointAlong, ringDrainFraction, travelFraction } from "./motion.mjs";

/** @typedef {import("./scenarios.mjs").ScriptStep} Step */
/** @typedef {import("./scenarios.mjs").QueuedStep} QueuedStep */
/** @typedef {{x: number, y: number}} Point */

/**
 * @template {Element} T
 * @param {string} selector
 * @param {{ new(): T }} type
 */
function element(selector, type) {
  const match = document.querySelector(selector);
  if (!(match instanceof type)) throw new Error(`Missing cluster control: ${selector}`);
  return match;
}

const params = new URLSearchParams(location.search);
const version = params.get("v") ?? "2";
const layouts = new Map([
  ["2", { "@": [14, 49], A: [58, 20], B: [35, 73], C: [81, 73] }],
  ["3", { "@": [13, 49], A: [41, 49], B: [80, 21], C: [80, 76] }],
  ["4", { "@": [13, 49], A: [42, 49], B: [67, 49], C: [88, 49] }],
]);
const activeVersion = layouts.has(version) ? version : "2";
const layout = layouts.get(activeVersion);
if (!layout) throw new Error("Missing cluster layout");
document.documentElement.dataset.version = activeVersion;

const hosts = /** @type {const} */ (["A", "B", "C"]);
const stations = hosts.map(host => ({
  host,
  endpoint: element(`[data-host="${host}"]`, HTMLElement),
  button: element(`[data-host="${host}"] button`, HTMLButtonElement),
  role: element(`[data-host="${host}"] .role`, HTMLElement),
}));
const client = element(".client", HTMLElement);
const stage = element(".stage", HTMLElement);
const canvas = element("canvas", HTMLCanvasElement);
const context = canvas.getContext("2d");
if (!context) throw new Error("The cluster needs a 2D canvas");

const phase = element("#phase", HTMLElement);
const hint = element("#hint", HTMLElement);
const commit = element("#commit", HTMLElement);
const controls = element("#advanced", HTMLDetailsElement);
const scenario = element("#scenario", HTMLSelectElement);
const speed = element("#speed", HTMLSelectElement);
const scrub = element("#scrub", HTMLInputElement);
const play = element("#play", HTMLButtonElement);
const time = element("#time", HTMLOutputElement);
const note = element("#note", HTMLElement);
const ledgers = element("#ledgers", HTMLElement);
const next = element("#queue", HTMLElement);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

/** @param {HTMLElement} endpoint @param {number[]} position */
function place(endpoint, [x, y]) {
  endpoint.style.left = `${x}%`;
  endpoint.style.top = `${y}%`;
}

place(client, layout["@"]);
for (const { host, endpoint } of stations) place(endpoint, layout[host]);

/** @type {Step[]} */
const heartbeats = [120, 1080, 2320].flatMap(sent => ["B", "C"].map((to, index) => ({
  kind: "msg", due: sent, sent, arrive: sent + 130 + 25 * index,
  from: "A", to, label: "Heartbeat",
})));

let scenarioId = "normal";
/** @type {QueuedStep[]} */
let queue = [];
let span = 0;
let now = 0;
let playing = false;
let previousFrame = performance.now();
let inspectionKey = "";

/** @param {string} asked @param {number} start @param {boolean} autoplay @param {boolean} swapFollowers */
function load(asked, start, autoplay, swapFollowers = false) {
  scenarioId = Object.hasOwn(SCENARIOS, asked) ? asked : "normal";
  let steps = SCENARIOS[scenarioId];
  if (scenarioId === "normal") steps = [...steps, ...heartbeats];
  if (swapFollowers) {
    /** @param {string} label */
    const swap = label => label.replace(/\b[BC]\b/g, letter => letter === "B" ? "C" : "B");
    steps = steps.map(step => ({
      ...step,
      host: step.host && swap(step.host),
      from: step.from && swap(step.from),
      to: step.to && swap(step.to),
      text: step.text && swap(step.text),
    }));
  }
  queue = expandScript(steps);
  span = Math.max(...queue.map(step => Math.max(step.due, step.arrive ?? 0)));
  now = Math.min(span, Math.max(0, start));
  playing = autoplay;
  previousFrame = performance.now();
  scenario.value = scenarioId;
  scrub.max = String(span);
  inspectionKey = "";
  render();
}

/** @param {string} value @param {number} width @param {number} height @returns {Point} */
function position(value, width, height) {
  const [x, y] = layout?.[/** @type {keyof typeof layout} */ (value)] ?? [0, 0];
  return { x: x * width / 100, y: y * height / 100 };
}

/** @param {string} cssValue */
function colour(cssValue) {
  return getComputedStyle(document.documentElement).getPropertyValue(cssValue).trim();
}

const ink = {
  track: colour("--track"),
  accent: colour("--accent"),
  warn: colour("--warn"),
  muted: colour("--muted"),
  surface: colour("--surface"),
};

/** @param {CanvasRenderingContext2D} ctx @param {Point} from @param {Point} to @param {string} stroke @param {number} [width] */
function line(ctx, from, to, stroke, width = 1) {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** @param {HTMLElement} target @param {string} value */
function update(target, value) {
  if (target.textContent !== value) target.textContent = value;
}

/** @param {HTMLElement} target @param {string[]} entries */
function list(target, entries) {
  target.replaceChildren(...entries.map(text => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }));
}

/** @param {Step} step */
function describe(step) {
  switch (step.kind) {
    case "state": return `${step.host} becomes ${step.role}`;
    case "extent": return `${step.host} ledger reaches ${step.index}`;
    case "commit": return `Commit point reaches ${step.index}`;
    case "tick": return `${step.host} timer fires`;
    case "client": return `Client writes ${step.label}`;
    case "sync":
    case "msg": return `${step.from} → ${step.to} · ${step.label}`;
    default: return "Scenario caption";
  }
}

function render() {
  if (!context) return;
  /** @type {Record<string, string>} */
  const roles = {};
  /** @type {Record<string, number>} */
  const extents = {};
  let committed = 0;
  let caption = "";
  for (const step of queue) {
    if (step.due > now) break;
    if (step.kind === "state" && step.host && step.role) {
      roles[step.host] = step.role;
      if (step.role === "reincarnating") extents[step.host] = 0;
    }
    if (step.kind === "extent" && step.host) extents[step.host] = step.index ?? 0;
    if (step.kind === "commit") committed = step.index ?? 0;
    if (step.kind === "note") caption = step.text ?? "";
  }
  const leader = hosts.find(host => roles[host] === "leader");
  const canCrash = scenarioId === "normal";
  const unavailable = hosts.find(host => ["crashed", "reincarnating", "isolated"].includes(roles[host]));
  const recovering = unavailable && roles[unavailable] === "reincarnating";
  update(phase, leader ? `${leader} is leading` : "View change");
  update(commit, `Commit point · ${committed}`);
  update(hint, !leader ? "Watch the surviving replicas’ timers."
    : recovering ? `${unavailable} is fetching state.`
    : unavailable ? `${unavailable} is ${roles[unavailable]}. Watch the remaining pair.`
    : canCrash ? "A crash starts a failure replay." : "Watch the next client write.");
  update(play, playing ? "Pause" : now >= span ? "Replay" : "Play");

  for (const { host, endpoint, button, role } of stations) {
    const current = roles[host] ?? "follower";
    endpoint.className = `endpoint replica ${current}`;
    button.disabled = !canCrash;
    button.setAttribute("aria-label", `${host}, ${current}${canCrash ? ". Crash replica" : ""}`);
    update(role, current.charAt(0).toUpperCase() + current.slice(1));
  }

  const { clientWidth: width, clientHeight: height } = stage;
  const dpr = devicePixelRatio;
  const pixelsWide = Math.round(width * dpr);
  const pixelsHigh = Math.round(height * dpr);
  if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
    canvas.width = pixelsWide;
    canvas.height = pixelsHigh;
  }
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  const clientPoint = position("@", width, height);
  if (activeVersion === "2") {
    context.beginPath();
    context.ellipse(width * .58, height * .465, width * .30, height * .36, 0, 0, 2 * Math.PI);
    context.strokeStyle = ink.track;
    context.lineWidth = 1;
    context.stroke();
  } else {
    const [a, b, c] = hosts.map(host => position(host, width, height));
    line(context, a, b, ink.track);
    line(context, b, c, ink.track);
    if (activeVersion !== "4") line(context, c, a, ink.track);
  }
  if (leader) line(context, clientPoint, position(leader, width, height), ink.track);

  for (const step of queue) {
    if (step.kind === "tick" && step.host && step.arm && (controls.open || !leader)
        && roles[step.host] !== "crashed" && now >= step.due - step.arm && now < step.due) {
      const { x, y } = position(step.host, width, height);
      const remaining = 1 - ringDrainFraction(step.due - step.arm, step.due, now);
      context.beginPath();
      context.arc(x, y, 33, -Math.PI / 2, -Math.PI / 2 + remaining * 2 * Math.PI);
      context.strokeStyle = ink.warn;
      context.lineWidth = 3;
      context.lineCap = "round";
      context.stroke();
      context.font = "600 12px system-ui";
      context.textAlign = "center";
      context.fillStyle = ink.warn;
      context.fillText(formatLead(step.due, now), x, y - 41);
    }
    if (!step.to || step.arrive === undefined) continue;
    const sent = step.sent ?? step.due;
    if (now < sent || now >= step.arrive) continue;
    const from = position(step.from ?? "@", width, height);
    const to = position(step.to, width, height);
    const fraction = travelFraction(sent, step.arrive, now);
    const bypass = activeVersion === "4" && Math.abs(to.x - from.x) > width * .37;
    /** @param {number} progress */
    const along = progress => {
      const point = pointAlong(from, to, progress);
      if (bypass) point.y -= 220 * progress * (1 - progress);
      return point;
    };
    const packet = along(fraction);
    const heartbeat = step.label === "Heartbeat";
    const destinationRole = roles[step.to];
    const dropped = step.ghost || destinationRole === "crashed" || destinationRole === "isolated";
    const stroke = dropped ? ink.warn : heartbeat ? ink.muted : ink.accent;
    const tail = along(Math.max(0, fraction - .23));
    line(context, tail, packet, stroke, step.kind === "sync" ? 6 : heartbeat ? 1 : 2);
    context.fillStyle = stroke;
    context.beginPath();
    context.arc(packet.x, packet.y, heartbeat ? 3 : 5, 0, 2 * Math.PI);
    context.fill();
    if (controls.open && step.label) {
      context.font = "600 11px system-ui";
      context.textAlign = "center";
      const label = dropped ? "Dropped" : step.label;
      context.strokeStyle = ink.surface;
      context.lineWidth = 4;
      context.strokeText(label, packet.x, packet.y - 10);
      context.fillText(label, packet.x, packet.y - 10);
    }
  }

  if (controls.open) {
    scrub.value = String(Math.round(now));
    update(time, `${Math.round(now)} ms`);
    update(note, caption);
    const upcoming = queue.filter(step => step.due > now && step.kind !== "note").slice(0, 5);
    const entries = upcoming.map(step => `${formatLead(step.due, now)} · ${describe(step)}`);
    const ledgerEntries = hosts.map(host => `${host} · extent ${extents[host] ?? 0}`);
    const key = [...ledgerEntries, ...entries].join("|");
    if (key !== inspectionKey) {
      list(ledgers, ledgerEntries);
      list(next, entries.length ? entries : ["End of replay"]);
      inspectionKey = key;
    }
  }
}

for (const link of document.querySelectorAll("nav a[href^='?v=']")) {
  if (!(link instanceof HTMLAnchorElement)) continue;
  const destination = new URL(link.href);
  if (destination.searchParams.get("v") === activeVersion) {
    link.setAttribute("aria-current", "page");
  }
  for (const [key, value] of params) {
    if (key !== "v") destination.searchParams.set(key, value);
  }
  link.href = destination.href;
}
for (const { host, button } of stations) {
  button.addEventListener("click", () => {
    const isLeader = host === "A";
    load(isLeader ? "failover" : "reincarnate", isLeader ? 800 : 600, !reducedMotion.matches, host === "B");
    play.focus();
  });
}

const defaultPlay = () => !reducedMotion.matches;
element("#restart", HTMLButtonElement).addEventListener("click", () => load("normal", 0, defaultPlay()));
scenario.addEventListener("change", () => load(scenario.value, 0, defaultPlay()));
controls.addEventListener("toggle", render);
scrub.addEventListener("input", () => {
  playing = false;
  now = Number(scrub.value);
  render();
});
element("#step", HTMLButtonElement).addEventListener("click", () => {
  playing = false;
  const events = queue.flatMap(step => [step.due, step.arrive ?? step.due]);
  now = Math.min(span, ...events.filter(at => at > now));
  render();
});
play.addEventListener("click", () => {
  if (now >= span) now = 0;
  playing = !playing;
  previousFrame = performance.now();
  render();
});

load(params.get("scenario") ?? "normal", Number(params.get("t")) || 0,
  params.get("pause") !== "1" && defaultPlay());
new ResizeObserver(render).observe(stage);

/** @param {number} frame */
function animate(frame) {
  if (playing) {
    // Stretch the replay so the brief packet flights and failover are readable.
    now += Math.max(0, Math.min(frame - previousFrame, 100)) * Number(speed.value) / 2.4;
    if (now >= span) {
      if (scenarioId === "normal") now %= span;
      else {
        now = span;
        playing = false;
      }
    }
    render();
  }
  previousFrame = frame;
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
