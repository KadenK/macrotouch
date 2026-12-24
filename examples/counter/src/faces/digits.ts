import type { Color, FaceElementProps } from '@macrotouch/plugin-sdk'

const css = (color: Color) => `rgb(${color.r} ${color.g} ${color.b})`

/** The count, padded with zeros to the width the user chose. */
class CounterDigits extends HTMLElement implements FaceElementProps {
  // MacroTouch sets these, all at once at first and again on every change.
  private props: Partial<FaceElementProps> = {}
  private face: HTMLElement

  constructor() {
    super()
    const root = this.attachShadow({ mode: 'open' })
    root.innerHTML = `
      <style>
        .face { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 8px;
                container-type: size; cursor: pointer }
        .digits { font: 700 45cqmin/1 var(--font-sans); font-variant-numeric: tabular-nums }
      </style>
      <div class="face"><span class="digits"></span></div>`
    this.face = root.querySelector('.face')!
    this.addEventListener('click', () => {
      // In the editor a tap selects the macro and must not run it.
      if (this.mode === 'interact') this.dispatchEvent(new CustomEvent('trigger'))
    })
  }

  get macro() {
    return this.props.macro!
  }
  set macro(macro) {
    this.set({ macro })
  }
  get entry() {
    return this.props.entry
  }
  set entry(entry) {
    this.set({ entry })
  }
  get mode() {
    return this.props.mode ?? 'edit'
  }
  set mode(mode) {
    this.set({ mode })
  }
  get showLabel() {
    return this.props.showLabel ?? false
  }
  set showLabel(showLabel) {
    this.set({ showLabel })
  }

  private set(props: Partial<FaceElementProps>) {
    Object.assign(this.props, props)
    const { macro, entry } = this.props
    if (!macro) return
    this.face.style.color = css(macro.iconColor)
    this.face.style.background = css(macro.backgroundColor)
    const width = Number(macro.faceSettings?.width) || 1
    this.face.querySelector('.digits')!.textContent = String(entry?.value ?? 0).padStart(width, '0')
  }
}

customElements.define('counter-digits', CounterDigits)
