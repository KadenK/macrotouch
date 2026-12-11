import type { Color } from './common'
import type { Icon } from './macro'
import type { NodeId } from './node'
import type { ActionStateKind } from './action'

/**
 * Live action state.
 *
 * An Action Server reports typed values (`true`, `0.4`), never visuals. A macro
 * decides how each value looks through {@link Macro.stateAppearance}; an
 * action only supplies {@link ActionAppearance} for visuals it owns outright,
 * such as album art.
 */

/** The current reading of a stateful action, e.g. the system volume. Also what a face may send back on a trigger. */
export type ActionStateValue = boolean | number | string | null

/**
 * A `media` reading: the track a player has loaded. Reported paused too, so a
 * now-playing view can keep showing it; `null` in its place means no player.
 *
 * Kept to what changes per track or play state (no position), since a reading
 * is resent whenever it differs.
 */
export interface MediaInfo {
  title: string
  artist?: string
  album?: string
  /**
   * Cover art a remote can load as-is: an `https:` URL, or a `data:` URL for
   * art the player keeps in a local file.
   */
  artwork?: string
  playing: boolean
}

/** Any JSON value. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * Any reading an action can report: JSON, whose shape its state's `kind`
 * names (a boolean for `toggle`, a {@link MediaInfo} for `media`, anything for
 * a plugin's own kind). Readings only travel out to remotes; what a remote
 * sends back on a trigger stays an {@link ActionStateValue}.
 */
export type ActionStateReading = JsonValue | MediaInfo

/** Whether a reading is a {@link MediaInfo}. */
export function isMediaInfo(value: unknown): value is MediaInfo {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as MediaInfo).title === 'string' &&
    typeof (value as MediaInfo).playing === 'boolean'
  )
}

/** Per-reading overrides for how a macro cell should be drawn. */
export interface ActionAppearance {
  label?: string
  icon?: Icon
  iconColor?: Color
  backgroundColor?: Color
}

/**
 * Identifies one watched action: an `actionId` plus the parameters and kind it
 * was watched with, since the same action watched with different parameters, or
 * read as a different kind, is two separate readings. Built only by {@link actionStateKey}, which the master and
 * the controller share so a controller can find the reading for a macro.
 */
export type ActionStateKey = string

/**
 * The key for an action watched with some parameters.
 *
 * Parameter order is ignored, and no parameters equals an empty object, so two
 * macros bound to the same action share one reading.
 */
export function actionStateKey(
  actionId: string,
  parameters?: Record<string, unknown>,
  /** `Macro.nodeId`. Absent (the local node) keeps the key unchanged, so the same action on two nodes is two readings. */
  nodeId?: string,
  /** `Macro.stateKind`: which of the action's states is read, for an action that offers several. */
  kind?: string,
): ActionStateKey {
  const entries = Object.entries(parameters ?? {})
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const key = `${entries.length ? `${actionId}:${JSON.stringify(entries)}` : actionId}${kind ? `#${kind}` : ''}`
  return nodeId ? `${nodeId}@${key}` : key
}

/** One action the master has asked a node to report on. */
export interface WatchedAction {
  key: ActionStateKey
  actionId: string
  parameters?: Record<string, unknown>
  /** Which of the action's states to read (`Macro.stateKind`). Absent: its default. */
  kind?: ActionStateKind
}

/** One reading reported by a node. */
export interface ActionStateEntry {
  key: ActionStateKey
  nodeId: NodeId
  value: ActionStateReading
  appearance?: ActionAppearance
  /** Epoch milliseconds, taken on the node that produced the reading. */
  updatedAt: number
}
