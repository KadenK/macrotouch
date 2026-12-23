import type { ActionStateReading } from './actionState'
import type { ColorLevel } from './plugin'

export enum ActionType {
  Filepath = 'filepath',
  String = 'string',
  Enum = 'enum',
  ExecutablePath = 'executablePath',
  KeyCombo = 'keyCombo',
}

export interface ActionField {
  key: string
  label: string
  type: ActionType
  options?: string[]
  /**
   * The plugin lists the options at runtime (Home Assistant entities, Discord
   * channels). The editor asks with `list-options`; `options` is then only a fallback.
   */
  dynamicOptions?: boolean
  /**
   * `enum` only: the icon a new macro starts with for each option, e.g.
   * `{ Lock: 'ic:baseline-lock' }`, ahead of the action's own `icon`. A live
   * state's `defaultIcon` or `defaultIcons` come first.
   */
  optionIcons?: Record<string, string>
  /** Help text shown under the field. */
  hint?: string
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
