/**
 * The run controls (`browser/README.md`, The pages): run, pause, step and
 * the five speeds as ordinary buttons in the light DOM. Clicks go out
 * through the validated `sim:command` bus; `render` keeps the speed
 * buttons' `aria-pressed` in step with the run — state in the
 * accessibility tree, never colour alone.
 */
import { wireCommandButtons } from "./events.mjs";

/**
 * The controls: one delegated listener over the page's static buttons.
 */
export class SimControls extends HTMLElement {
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
   * @param {object} state
   * @param {number} state.speed the run's current speed
   * @returns {void}
   */
  render(state) {
    for (const button of this.querySelectorAll('[data-command="speed"]')) {
      if (button instanceof HTMLButtonElement) {
        button.setAttribute("aria-pressed", String(Number(button.value) === state.speed));
      }
    }
  }
}

customElements.define("sim-controls", SimControls);
