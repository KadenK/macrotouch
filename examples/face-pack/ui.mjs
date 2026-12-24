/** Any action's `range` reading, as a percentage that fills the cell. */
class BigNumberPercent extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
        .face { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 8px;
                container-type: size }
        .value { font: 800 60cqmin/1 var(--font-sans); font-variant-numeric: tabular-nums }
      </style>
      <div class="face"><span class="value"></span></div>`
  }

  // MacroTouch sets these as properties, again whenever they change.
  set macro(macro) {
    this._macro = macro
    this.render()
  }
  set entry(entry) {
    this._entry = entry
    this.render()
  }
  set mode(_) {}
  set showLabel(_) {}

  render() {
    if (!this._macro) return
    const face = this.shadowRoot.querySelector('.face')
    const css = ({ r, g, b }) => `rgb(${r} ${g} ${b})`
    face.style.color = css(this._macro.iconColor)
    face.style.background = css(this._macro.backgroundColor)
    // A range is a number from 0 to 1, or that with a text to show for it: { value, text }.
    const reading = this._entry?.value
    const value = typeof reading === 'number' ? reading : reading?.value
    this.shadowRoot.querySelector('.value').textContent =
      typeof value === 'number' ? String(Math.round(value * 100)) : '–'
  }
}

customElements.define('big-number-percent', BigNumberPercent)
