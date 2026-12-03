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
 * The shape of a live reading, which decides the standard face a macro is drawn with.
 *
 * - `toggle`: a boolean, drawn as a button whose look follows the value.
 * - `range`: a number from 0 to 1, drawn as a slider.
 * - `text`: a string, drawn as a button that can show it.
 */
export type ActionStateKind = 'toggle' | 'range' | 'text'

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
