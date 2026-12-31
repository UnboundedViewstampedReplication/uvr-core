/**
 * The status line (`browser/README.md`, The pages): the run's state as a
 * polite live region — assembled, running or paused, the sim time, the
 * queue depth, the four-way verdict, and the last named fault when one
 * stands. One line of text: never colour alone.
 */

/**
 * The live region the page renders into (`aria-live="polite"`, carried
 * by the page's markup).
 */
export class SimStatus extends HTMLElement {
  /**
   * @param {object} state
   * @param {string} state.text the whole status line
   * @returns {void}
   */
  render(state) {
    this.textContent = state.text;
  }
}

customElements.define("sim-status", SimStatus);
