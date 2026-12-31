/**
 * The view switcher (`browser/README.md`, The pages): the four buttons of
 * the one page — run, cluster, logs, analysis — as a light-DOM component.
 * Clicks go out through the validated `sim:command` bus; `setActive` is
 * the page telling it which view shows, marked `aria-current` in words
 * the accessibility tree carries.
 */
import { wireCommandButtons } from "./events.mjs";

/**
 * The switcher: ordinary buttons in the light DOM, one delegated
 * listener, no shadow root.
 */
export class SimSwitcher extends HTMLElement {
  /** The active delegated listener's unsubscribe, while connected. */
  #unwire = /** @type {(() => void) | null} */ (null);

  /** Wires exactly one delegated click listener while connected. */
  connectedCallback() {
    this.#unwire?.();
    this.#unwire = wireCommandButtons(this);
  }

  /** Unsubscribes on disconnect: one listener per connection (1624). */
  disconnectedCallback() {
    this.#unwire?.();
    this.#unwire = null;
  }

  /**
   * Marks the active view's control.
   *
   * @param {string} view one of the four views
   * @returns {void}
   */
  setActive(view) {
    for (const button of this.querySelectorAll("button")) {
      if (button instanceof HTMLButtonElement) {
        if (button.value === view) {
          button.setAttribute("aria-current", "true");
        } else {
          button.removeAttribute("aria-current");
        }
      }
    }
  }
}

customElements.define("sim-switcher", SimSwitcher);
