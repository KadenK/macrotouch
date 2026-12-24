/** The face's own setting: how many digits it shows at least. Saved as `macro.faceSettings.width`. */
class CounterWidth extends HTMLElement {
  private input: HTMLInputElement

  constructor() {
    super()
    const root = this.attachShadow({ mode: 'open' })
    root.innerHTML = '<input type="number" min="1" max="6" aria-label="Digits shown">'
    this.input = root.querySelector('input')!
    this.input.addEventListener('input', () =>
      this.dispatchEvent(new CustomEvent('change', { detail: Number(this.input.value) || 1 })),
    )
  }

  set value(value: unknown) {
    this.input.value = String(value ?? 1)
  }
}

customElements.define('counter-width', CounterWidth)
