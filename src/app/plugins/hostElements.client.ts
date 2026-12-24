import { errorText } from '~~/packages/shared/errors'
import type { InstalledPlugin } from '~~/packages/shared/types/plugin'
import { iconToHTML, iconToSVG } from '@iconify/utils'
import { getIcon, loadIcon } from '@iconify/vue'
import { colorToHex, type Macro } from '~~/packages/shared/types'
import { useMacroStore } from '~/stores/macro'
import { setPluginFaces } from '~/composables/useMacroFace'
import { setPluginPowerBehaviors } from '~/composables/usePowerBehaviors'
import { macroImageSrc } from '~/composables/useMacroImage'
import { normalizeIconValue } from '~/composables/useIconData'

const customIcons = import.meta.glob('~/assets/icons/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>
class HostIcon extends HTMLElement {
  static observedAttributes = ['name']
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
  }
  get name() {
    return this.getAttribute('name') ?? ''
  }
  set name(value: string) {
    this.setAttribute('name', value ?? '')
  }
  connectedCallback() {
    this.render()
  }
  attributeChangedCallback() {
    this.render()
  }
  render() {
    const wanted = this.name
    const name = wanted && normalizeIconValue(wanted)
    if (name.startsWith('mt:')) {
      this.draw(Object.entries(customIcons).find(([path]) => path.endsWith(`/${name.slice(3)}.svg`))?.[1])
      return
    }
    const icon = name ? getIcon(name) : null
    const svg = icon ? iconToSVG(icon, {}) : undefined
    this.draw(svg && iconToHTML(svg.body, svg.attributes))
    if (name && icon === undefined)
      loadIcon(name).then(
        () => this.name === wanted && this.render(),
        () => console.warn(`[plugins] no icon named ${name}`),
      )
  }
  private draw(svg = '') {
    this.shadowRoot!.innerHTML = `<style>:host{display:inline-block;width:1em;height:1em}svg{width:100%;height:100%;display:block}</style>${svg}`
  }
}
class HostMacroFace extends HTMLElement {
  private current?: Macro
  private labels = false
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
  }
  get macro() {
    return this.current
  }
  set macro(value: Macro | undefined) {
    this.current = value
    this.render()
  }
  get showLabel() {
    return this.labels
  }
  set showLabel(value: boolean) {
    this.labels = value
    this.render()
  }
  connectedCallback() {
    this.render()
  }
  render() {
    const root = this.shadowRoot!
    root.innerHTML =
      '<style>:host{display:block;width:100%;height:100%;position:relative}.face{overflow:hidden;position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;border-radius:8px}mt-icon{width:75%;height:75%;min-width:50px;aspect-ratio:1}.label{position:absolute;right:0;bottom:0;left:0;padding:0 .5rem .4rem;font-size:.75rem;line-height:1.2;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style>'
    if (!this.current) return
    const face = document.createElement('div')
    face.className = 'face'
    face.style.backgroundColor = colorToHex(this.current.backgroundColor)
    face.style.color = colorToHex(this.current.iconColor)
    const icon = document.createElement('mt-icon')
    icon.setAttribute('name', this.current.icon.source === 'LIBRARY' ? this.current.icon.value : '')
    const imageSrc = macroImageSrc(this.current.icon)
    if (imageSrc) {
      const img = document.createElement('img')
      img.src = imageSrc
      img.draggable = false
      const fill = this.current.icon.image?.mode === 'fill'
      img.style.cssText = fill
        ? 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none'
        : 'width:75%;height:75%;object-fit:contain;border-radius:8px;pointer-events:none'
      face.append(img)
    } else if (this.current.icon.source === 'TEXT') {
      const text = document.createElement('span')
      text.textContent = this.current.icon.value
      text.style.cssText = 'font-size:25cqmin;font-weight:800;line-height:1;white-space:nowrap'
      face.style.containerType = 'size'
      face.append(text)
    } else face.append(icon)
    root.append(face)
    if (this.labels) {
      const label = document.createElement('span')
      label.className = 'label'
      label.style.color = colorToHex(this.current.iconColor)
      label.textContent = this.current.name
      root.append(label)
    }
  }
}

/** The custom elements a plugin's manifest promises its `ui.mjs` defines. */
const declaredElements = ({ faces = [], powerBehaviors = [] }: InstalledPlugin) => [
  ...faces.map((face) => face.element),
  ...faces
    .flatMap((face) => face.settings ?? [])
    .flatMap((setting) => (typeof setting === 'object' ? setting.element : [])),
  ...powerBehaviors.map((behavior) => behavior.element),
]

export default defineNuxtPlugin(() => {
  if (!customElements.get('mt-icon')) customElements.define('mt-icon', HostIcon)
  if (!customElements.get('mt-macro-face')) customElements.define('mt-macro-face', HostMacroFace)
  const store = useMacroStore()
  const imports = new Map<string, Promise<boolean>>()
  /** Shown under the plugin in the editor's settings, and as a message on a remote. */
  const report = (plugin: InstalledPlugin, message: string) => {
    console.error(`[plugins] ${plugin.id}: ${message}`)
    store.pluginUiErrors = { ...store.pluginUiErrors, [plugin.id]: message }
    store.reportActionError(`${plugin.label}: ${message}`)
  }
  let generation = 0
  /** The `uiUrl` imported for each plugin id. */
  const loadedUrl = new Map<string, string>()
  watch(
    () => store.plugins,
    async (plugins) => {
      const current = ++generation
      const eligible = Object.values(plugins).filter((p) => p.enabled && p.uiUrl)
      // A custom element tag can't be redefined, so new code for an
      // already-loaded plugin only takes effect after a reload.
      if (eligible.some((p) => loadedUrl.has(p.id) && loadedUrl.get(p.id) !== p.uiUrl)) {
        window.location.reload()
        return
      }
      for (const p of eligible) loadedUrl.set(p.id, p.uiUrl!)
      const loaded = await Promise.all(
        eligible.map(async (plugin) => {
          // The master serves plugin files from the page's own origin.
          const url = new URL(plugin.uiUrl!, window.location.origin).href
          if (!imports.has(url))
            imports.set(
              url,
              import(/* @vite-ignore */ url)
                .then(() => {
                  const missing = declaredElements(plugin).filter((tag) => !customElements.get(tag))
                  if (missing.length) report(plugin, `Its UI does not define ${missing.join(', ')}`)
                  return true
                })
                .catch((error) => {
                  report(plugin, `Its UI failed to load: ${errorText(error)}`)
                  return false
                }),
            )
          return (await imports.get(url)) ? plugin : undefined
        }),
      )
      if (current !== generation) return
      const ready = loaded.filter((p) => p !== undefined)
      setPluginFaces(ready)
      setPluginPowerBehaviors(ready)
    },
    { deep: true, immediate: true },
  )
})
