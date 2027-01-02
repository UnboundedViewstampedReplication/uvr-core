/**
 * Page-level playback: the public boot path through the real custom element,
 * with a manually pumped browser clock at each fixed speed.
 */
import { test, assert, assertEqual } from "./harness.mjs";
import {
  bootRefusalStatus,
  exhaustedStatus,
  refillFailureStatus,
  showBootRefusal,
} from "../web/uvrscope/page.mjs";
import { installPageErrorCapture, withPageErrors } from "./page-errors.mjs";
import { createFixtureTransport } from "../web/uvrscope/transport.mjs";
import { createTimelineTransform } from "../web/uvrscope/transform-seam.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";

/**
 * The thirteen-attribute default declaration, exactly as
 * `uvrscope.html` carries it (UX.md's author-facing declaration). A
 * test host without it is a malformed page and refuses to boot — which
 * is itself the D1/D13 contract.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const PLAYBACK_DECLARATION = Object.freeze({
  "data-playback-display-ms-per-wall-second": "10",
  "data-playback-frames-per-second": "60",
  "data-playback-frame-gap-rebase-ms": "500",
  "data-display-fact-hold-ms": "0",
  "data-message-min-motion-ms": "250",
  "data-message-motion-scale-percent": "100",
  "data-message-tail-hold-ms": "100",
  "data-message-gap-ms": "0",
  "data-message-easing": "linear",
  "data-heartbeat-interval-ms": "50",
  "data-election-timeout-unit-ms": "100",
  "data-election-alarm-min-ms": "100",
  "data-election-alarm-max-ms": "200",
});

/**
 * Declares the default playback attributes on a test host element.
 *
 * @param {import("../web/uvrscope/player.mjs").UvrscopePlayer} host
 * @returns {import("../web/uvrscope/player.mjs").UvrscopePlayer} the same host
 */
function declarePlayback(host) {
  for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) {
    host.setAttribute(name, value);
  }
  return host;
}

/** Registers the page battery. */
export function registerUvrscopePageTests() {
  test("uvrscope.page.named-refill-and-boot-failures-are-visible", () => {
    assertEqual(refillFailureStatus(new Error("offline")), "refill failed: offline", "refill failure names the reason");
    assertEqual(exhaustedStatus(8_000), "tape exhausted at display 8.000 s", "exhaustion names the logical playhead");
    assertEqual(bootRefusalStatus("broken tape"), "failed to boot: broken tape", "boot refusal names the reason");
  });

  test("uvrscope.page.browser-page-errors-become-red-rows", () => {
    const target = new EventTarget();
    /** @type {string[]} */
    const errors = [];
    const uninstall = installPageErrorCapture(target, (message) => errors.push(message));
    const errorEvent = new Event("error");
    Object.assign(errorEvent, { error: new Error("boom"), message: "boom" });
    target.dispatchEvent(errorEvent);
    const rejectionEvent = new Event("unhandledrejection");
    Object.assign(rejectionEvent, { reason: "later" });
    target.dispatchEvent(rejectionEvent);
    uninstall();
    assertEqual(errors.join(","), "boom,later", "both browser error channels are captured");
    const summary = withPageErrors(
      { results: [{ name: "page.ok", ok: true, error: "", timeMs: 1 }], passed: 1, failed: 0 },
      errors,
    );
    assertEqual(summary.failed, 2, "page errors increase the failure count");
    assertEqual(summary.results[1]?.ok, false, "a page error is a failing row");
    assert(summary.results[1]?.name.startsWith("page-error: ") === true, "the failing row names the page error");
    assertEqual(summary.passed, 1, "captured errors never erase real passes");
  });

  if (typeof document === "undefined") {
    return;
  }

  test("uvrscope.page.refill-grows-time-controls-without-stale-values", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-refill-controls-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = declarePlayback(new UvrscopePlayer());
    host.id = "player";
    doc.body.appendChild(host);
    const slabs = await loadFixtureSlabs();
    const transform = await createTimelineTransform();
    const transport = createFixtureTransport({ slabs: slabs.slice(0, 2) });
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "refill-controls", transport, transform });
      const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
      const output = /** @type {HTMLOutputElement | null} */ (host.querySelector(".time-output"));
      assert(slider !== null && output !== null, "the Time controls exist");
      if (slider === null || output === null) return;
      slider.value = "8000";
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      assertEqual(slider.max, "20000", "the grown buffer updates the Time maximum");
      assertEqual(slider.value, "8000", "the refill preserves the exact playhead");
      assert(output.value.includes("20.000 s"), `the Time output names the grown buffer: ${output.value}`);
      assertEqual(host.player?.state().bufferMs, 20000, "the player owns the grown buffer");
      assertEqual(host.player?.state().videoMs, 8000, "the refill does not move the video clock");
    } finally {
      page?.stop();
      host.remove();
    }
  });

  test("uvrscope.page.refill-failure-and-exhaustion-are-visible", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const slabs = await loadFixtureSlabs();
    const transform = await createTimelineTransform();
    for (const mode of /** @type {const} */ (["failure", "exhaustion"])) {
      const doc = document.implementation.createHTMLDocument(`uvrscope-${mode}-test`);
      doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
      const host = declarePlayback(new UvrscopePlayer());
      host.id = "player";
      doc.body.appendChild(host);
      const transport = mode === "failure"
        ? /** @type {import("../web/uvrscope/transport.mjs").TapeTransport} */ (/** @type {unknown} */ ({
          send: async (/** @type {{ _type: string }} */ request) => {
            if (request._type === "tape_open") return slabs[0];
            throw new Error("offline");
          },
          close: () => undefined,
        }))
        : createFixtureTransport({ slabs: slabs.slice(0, 1) });
      /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
      let page;
      // W4: the deliberate `offline` stimulus logs through the page's
      // own console channel. Intercept it for this window so the
      // printed evidence's console stays clean, then ASSERT the log
      // instead — any other console.error during the window fails the
      // test by name, so genuine page errors are surfaced, never hidden.
      /** @type {string[]} */
      const logged = [];
      const originalError = console.error;
      console.error = (...args) => {
        logged.push(args.map((arg) => (arg instanceof Error ? `Error: ${arg.message}` : String(arg))).join(" "));
      };
      try {
        page = await bootUvrscope(doc, { pipeline: "fixture", seed: `${mode}-test`, transport, transform });
        const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
        assert(slider !== null, "the Time slider exists");
        if (slider === null) return;
        slider.value = "8000";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        const status = doc.querySelector("#status");
        assert(status !== null, "the visible status exists");
        if (status === null) return;
        assert(
          status.textContent.startsWith(mode === "failure" ? "refill failed: offline" : "tape exhausted at display 8.000 s"),
          `${mode} is visible in the live status: ${status.textContent}`,
        );
      } finally {
        console.error = originalError;
        page?.stop();
        host.remove();
      }
      if (mode === "failure") {
        for (const line of logged) {
          assert(
            line.includes("refill rejected") && line.includes("offline"),
            `only the deliberate stimulus may log during its window, got: ${line}`,
          );
        }
        assert(
          logged.some((line) => line.includes("refill rejected")),
          "the page still logs the rejected refill — asserted here instead of printed",
        );
      }
    }
  });

  test("uvrscope.page.seed-reset-is-paused-at-zero-without-auto-restart", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-seed-reset-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = declarePlayback(new UvrscopePlayer());
    host.id = "player";
    doc.body.appendChild(host);
    const slabs = await loadFixtureSlabs();
    const transform = await createTimelineTransform();
    const transport = createFixtureTransport({ slabs: slabs.slice(0, 2) });
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "seed-reset", transport, transform });
      const toggle = /** @type {HTMLButtonElement | null} */ (host.querySelector('button[data-action="toggle"]'));
      const seedInput = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="seed"]'));
      const applySeed = /** @type {HTMLButtonElement | null} */ (host.querySelector('button[data-action="apply-seed"]'));
      const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
      assert(toggle !== null && seedInput !== null && applySeed !== null && slider !== null, "the seed controls exist");
      if (toggle === null || seedInput === null || applySeed === null || slider === null) return;
      toggle.click();
      seedInput.value = "fresh-seed";
      applySeed.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assertEqual(host.player?.state().phase, "paused", "Apply seed remains paused");
      assertEqual(host.player?.state().videoMs, 0, "Apply seed resets to video zero");
      assertEqual(slider.value, "0", "the Time control resets to zero");
      assertEqual(toggle.textContent, "Play", "the toggle never shows an automatic restart");
      assertEqual(page.videoMs(), 0, "the page handle agrees with the reset video time");
    } finally {
      page?.stop();
      host.remove();
    }
  });

}
