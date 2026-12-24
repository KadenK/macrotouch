import type { ActionStateReading } from './actionState'
import type { ActionOption, ColorLevel } from './plugin'

/** The standard controls an action setting can use. */
export enum ActionType {
  Filepath = 'filepath',
  String = 'string',
  Enum = 'enum',
  ExecutablePath = 'executablePath',
  KeyCombo = 'keyCombo',
  Number = 'number',
  Boolean = 'boolean',
  /** A {@link Color}, `{ r, g, b, a }`. */
  Color = 'color',
  /** A list of steps the user builds, run with `ctx.runSteps(key)`. */
  Steps = 'steps',
  /** Multi-Step's own "Button Shows" control. Of no use to other actions. */
  StepState = 'stepState',
}

interface ActionSettingBase {
  /** Saved as `parameters[key]`, and the slot name a custom layout places it with. */
  key: string
  /** Help text shown under the control. */
  hint?: string
  /** The value a new macro starts with, any JSON. */
  default?: unknown
  /** The choices, for an `enum` (or an `element` that wants some). */
  options?: (string | ActionOption)[]
  /**
   * The plugin lists the options at runtime (Home Assistant entities, Discord
   * channels). The editor asks with `list-options`; `options` is then only a fallback.
   */
  dynamicOptions?: boolean
}

/** An action setting edited with one of the app's controls. */
export interface StandardActionSetting extends ActionSettingBase {
  label: string
  type: ActionType | `${ActionType}`
  /**
   * `enum` only: the icon a new macro starts with for each option, e.g.
   * `{ Lock: 'ic:baseline-lock' }`, ahead of the action's own `icon`. A live
   * state's `defaultIcon` or `defaultIcons` come first.
   */
  optionIcons?: Record<string, string>
  /** `string` only: a box for several lines, such as a script. */
  multiline?: boolean
  /** `multiline` only: fixed text shown at the top of the box, e.g. the variables a script is given. Not part of the value. */
  prefix?: string
  /** `number` only. */
  min?: number
  max?: number
  step?: number
}

/**
 * An action setting edited with the plugin's own control: a custom element from
 * its `ui.mjs`. It gets `value`, `parameters` (every setting's value) and
 * `options` as properties, and dispatches `change` with the new value, the same
 * way a plugin's face setting does.
 */
export interface PluginActionSetting extends ActionSettingBase {
  label?: string
  element: string
}

/** One thing the user sets for an action. Its value can be any JSON. */
export type ActionSetting = StandardActionSetting | PluginActionSetting

/**
 * How the macro editor arranges an action's settings and the macro's face.
 * - `two-column`: the settings on the left, the face on the right.
 * - `sidebar`: the same with wide settings and a narrow face.
 * - `single`: one column, the settings above the face.
 * - `{ element }`: a custom element from the plugin's `ui.mjs`, which places
 *   them with `<slot name="<setting key>">` and `<slot name="face">`.
 */
export type StandardActionLayout = 'two-column' | 'sidebar' | 'single'
export type ActionLayout = StandardActionLayout | { element: string }
export const STANDARD_ACTION_LAYOUTS: readonly StandardActionLayout[] = ['two-column', 'sidebar', 'single']

/** The slot the face goes in, so no setting can use it as its key. */
export const FACE_SLOT = 'face'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What HTML allows in a custom element's tag after its first letter. */
const ELEMENT_CHARS =
  '-.0-9_a-z\\u{B7}\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{37D}\\u{37F}-\\u{1FFF}\\u{200C}-\\u{200D}\\u{203F}-\\u{2040}' +
  '\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}'
const ELEMENT_NAME = new RegExp(`^[a-z][${ELEMENT_CHARS}]*-[${ELEMENT_CHARS}]*$`, 'u')

/** A custom element's tag, as a plugin names it. */
export const isElementName = (value: unknown): value is string => typeof value === 'string' && ELEMENT_NAME.test(value)

/** Checks an action setting's shape (it comes from plugin code). */
export function isActionSetting(value: unknown): value is ActionSetting {
  if (!isObject(value) || typeof value.key !== 'string' || !value.key || value.key === FACE_SLOT) return false
  if (value.element !== undefined) return isElementName(value.element)
  return typeof value.label === 'string' && (Object.values(ActionType) as unknown[]).includes(value.type)
}

/** Checks an action layout's shape (it comes from plugin code). */
export function isActionLayout(value: unknown): value is ActionLayout {
  return (
    (STANDARD_ACTION_LAYOUTS as readonly unknown[]).includes(value) || (isObject(value) && isElementName(value.element))
  )
}

/** The value of one of an enum's options. */
export const optionValue = (option: string | ActionOption): string =>
  typeof option === 'string' ? option : option.value

/** The value a setting starts with. An enum starts on its first option, since that is what its dropdown shows. */
function defaultSettingValue(setting: ActionSetting): unknown {
  if (setting.default !== undefined) return setting.default
  if ('element' in setting) return undefined
  switch (setting.type) {
    case ActionType.Enum:
      return setting.options?.[0] === undefined ? '' : optionValue(setting.options[0])
    case ActionType.Number:
      return setting.min ?? 0
    case ActionType.Boolean:
      return false
    case ActionType.Color:
      return { r: 255, g: 255, b: 255, a: 1 }
    case ActionType.Steps:
      return []
    case ActionType.StepState:
      return 'icon'
    default:
      return ''
  }
}

/** Whether a value carried over from another action's setting of the same name suits this one. */
function suits(setting: ActionSetting, value: unknown): boolean {
  if ('element' in setting) return false
  switch (setting.type) {
    case ActionType.Enum:
      return typeof value === 'string' && (!setting.options || setting.options.map(optionValue).includes(value))
    case ActionType.Number:
      return typeof value === 'number'
    case ActionType.Boolean:
      return typeof value === 'boolean'
    case ActionType.Color:
      return isObject(value) && typeof value.r === 'number'
    case ActionType.Steps:
      return Array.isArray(value)
    case ActionType.StepState:
      return false
    default:
      return typeof value === 'string'
  }
}

/** The parameters for a newly chosen action, keeping what still fits from the one before (`previous`). */
export function startingParameters(
  settings: readonly ActionSetting[],
  previous: Record<string, unknown> = {},
): Record<string, unknown> {
  return Object.fromEntries(
    settings.map((setting) => {
      const value = previous[setting.key]
      return [setting.key, suits(setting, value) && value !== '' ? value : defaultSettingValue(setting)]
    }),
  )
}

/** Saved parameters, with a default for each setting they lack (one the plugin added since). */
export function withDefaultParameters(
  settings: readonly ActionSetting[],
  parameters: Record<string, unknown> = {},
): Record<string, unknown> {
  const missing = settings.filter((setting) => parameters[setting.key] === undefined)
  return { ...parameters, ...Object.fromEntries(missing.map((s) => [s.key, defaultSettingValue(s)])) }
}

/**
 * The shape of a live reading: a contract between the action that reports it
 * and the faces that can draw it (`accepts` on a face).
 *
 * The standard kinds are a vocabulary shared across plugins, each with a
 * standard face:
 * - `toggle`: a boolean, drawn as a button whose look follows the value.
 * - `range`: a number from 0 to 1, drawn as a slider or a meter; or
 *   `{ value, text }`, that number with a short text to show in place of the
 *   percentage, e.g. `{ value: 0.53, text: '15.9 GB' }` ({@link RangeReading}).
 * - `text`: a string, drawn as a button that can show it.
 * - `media`: a `MediaInfo` (or `null`), drawn as a now-playing view:
 *   cover art, track title and artist.
 *
 * Anything else is a plugin's own kind, namespaced `<namespace>/<name>` (e.g.
 * `weather/forecast`), carrying any JSON. Faces that accept it draw it; the
 * namespace need not be the plugin's id, so plugins can share a kind.
 */
export type StandardStateKind = 'toggle' | 'range' | 'text' | 'media'
export type ActionStateKind = StandardStateKind | `${string}/${string}`
export const STANDARD_STATE_KINDS: readonly StandardStateKind[] = ['toggle', 'range', 'text', 'media']

/** A plugin's own kind: lowercase words, numbers and dashes, `<namespace>/<name>`. */
const CUSTOM_KIND_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Whether a kind (from a plugin, so untrusted) is standard or a well-formed namespaced one. */
export function isStateKind(value: unknown): value is ActionStateKind {
  return (
    typeof value === 'string' &&
    ((STANDARD_STATE_KINDS as readonly string[]).includes(value) || CUSTOM_KIND_RE.test(value))
  )
}

/** How a slider face is drawn: a bar along the cell, or an arc open at the bottom. */
export type SliderLayout = 'horizontal' | 'vertical' | 'circular'

/**
 * What an action can report live, as data so it can travel in a catalog.
 *
 * An action may offer several states for the same parameters, one per kind,
 * e.g. a CPU reading as a `range` (for a meter) and as `text` (for a value).
 * Each has its own getter, since a remote has no catalog to convert one into
 * the other. The first is the default; the user picks another by picking a
 * face that draws its kind, and the macro saves that kind (`Macro.stateKind`).
 */
export interface ActionStateInfo {
  kind: ActionStateKind
  /**
   * The parameter values this state applies to, e.g. `{ control: 'Mute' }`.
   * Left out, it applies whatever the parameters.
   */
  when?: Record<string, string>
  /**
   * The face a macro showing this state starts with, ahead of the action's
   * own `face`: a standard one (`meter`), this plugin's, or another plugin's by
   * full id. Needed when one action offers several kinds, since one face rarely
   * draws them all.
   */
  face?: string
  /** Names for each value, shown in the editor, e.g. `{ true: 'Muted', false: 'Unmuted' }`. */
  valueLabels?: Record<string, string>
  /** Icons a new macro starts with for each value, e.g. `{ true: 'ic:baseline-volume-off' }`. */
  defaultIcons?: Record<string, string>
  /**
   * `range` only: the layout this action suits, ahead of the size-based
   * default. The user can still pick another.
   */
  defaultLayout?: SliderLayout
  /**
   * The icon a new macro starts with: a library icon (`ic:baseline-volume-up`),
   * or `{ text }` for a few letters in its place (`{ text: 'CPU' }`, at most
   * 5 characters, `ICON_TEXT_MAX`).
   */
  defaultIcon?: string | { text: string }
  /**
   * The reading can't be set from a remote, e.g. a CPU meter rather than a
   * volume slider. Faces that send a value back (`FaceDescriptor.setsValue`,
   * such as the slider) are not offered for it.
   */
  readOnly?: boolean
  /**
   * `range` only: readings come as `{ value, text }`, so faces that draw a
   * range write the text in place of the percentage, unless the user picks
   * the percentage.
   */
  readingText?: boolean
  /**
   * `range` only: the color levels a new macro starts with, e.g. yellow from
   * 75% and red from 90% for a load meter. The user can change or clear them.
   */
  defaultLevels?: ColorLevel[]
  /**
   * A made-up reading the editor draws the macro with, since it has no live
   * one, e.g. `'42%'` for a CPU meter. Left out, the face draws its own
   * placeholder (the value face shows the macro's icon, faded).
   */
  preview?: ActionStateReading
}

/** A `range` reading: 0 to 1, optionally with a short text to show in place of the percentage. */
export type RangeReading = number | { value: number; text: string }

/** The 0-to-1 value of a `range` reading, clamped, or null when it is not one. */
export function rangeValue(reading: unknown): number | null {
  const value = typeof reading === 'number' ? reading : (reading as { value?: unknown } | null)?.value
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null
}

/** The text of a `range` reading that carries one. */
export function rangeText(reading: unknown): string | undefined {
  const text = typeof reading === 'object' && reading !== null ? (reading as { text?: unknown }).text : undefined
  return typeof text === 'string' && text ? text : undefined
}

/** Every state that applies to an action run with `parameters`, in the action's order (the first is the default). */
export function findActionStates<T extends ActionStateInfo>(
  states: T[] | undefined,
  parameters: Record<string, unknown> | undefined,
): T[] {
  return (
    states?.filter((state) =>
      Object.entries(state.when ?? {}).every(([key, value]) => String(parameters?.[key] ?? '') === value),
    ) ?? []
  )
}

/**
 * The state that applies to an action run with `parameters`: the one of
 * `kind` when given and offered, else the default.
 */
export function findActionState<T extends ActionStateInfo>(
  states: T[] | undefined,
  parameters: Record<string, unknown> | undefined,
  kind?: ActionStateKind,
): T | undefined {
  const matching = findActionStates(states, parameters)
  return (kind ? matching.find((state) => state.kind === kind) : undefined) ?? matching[0]
}
