import type { ActionStateReading } from './actionState'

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
 * - `range`: a number from 0 to 1, drawn as a slider.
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

/** What an action can report live, as data so it can travel in a catalog. */
export interface ActionStateInfo {
  kind: ActionStateKind
  /**
   * The parameter values this state applies to, e.g. `{ control: 'Mute' }`.
   * Left out, it applies whatever the parameters.
   */
  when?: Record<string, string>
  /** Names for each value, shown in the editor, e.g. `{ true: 'Muted', false: 'Unmuted' }`. */
  valueLabels?: Record<string, string>
  /** Icons a new macro starts with for each value, e.g. `{ true: 'ic:baseline-volume-off' }`. */
  defaultIcons?: Record<string, string>
  /**
   * `range` only: the slider layout this action suits, ahead of the size-based
   * default. The user can still pick another.
   */
  defaultLayout?: SliderLayout
  /** `range` only: the icon a new macro starts with, e.g. `ic:baseline-volume-up`. */
  defaultIcon?: string
  /** `range` only: show the reading but don't let the user change it (a meter, not a control). */
  readOnly?: boolean
  /**
   * A made-up reading the editor draws the macro with, since it has no live
   * one, e.g. `'42%'` for a CPU meter. Left out, the face draws its own
   * placeholder (the value face shows the macro's icon, faded).
   */
  preview?: ActionStateReading
}

/** The state that applies to an action run with `parameters`, if any. */
export function findActionState<T extends ActionStateInfo>(
  states: T[] | undefined,
  parameters: Record<string, unknown> | undefined,
): T | undefined {
  return states?.find((state) =>
    Object.entries(state.when ?? {}).every(([key, value]) => String(parameters?.[key] ?? '') === value),
  )
}
