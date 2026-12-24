import type { ActionStateEntry, ActionStateValue, WatchedAction } from '../types/actionState'
import type { ActionStateKind } from '../types/action'
import type { ProtocolError } from './errors'

/** Made up by whoever asks, and repeated in the answer. */
export type RequestId = string

/** Remote or editor to master: someone pressed a macro. What that runs, and where, is for the master to look up. */
export interface MacroTrigger {
  type: 'macro-trigger'
  requestId: RequestId
  macroId: string
  /** Where a slider was set to. */
  value?: ActionStateValue
}

/** Master to node: run an action. For a macro that was pressed, or one of its steps. */
export interface RunAction {
  type: 'run-action'
  requestId: RequestId
  actionId: string
  parameters?: Record<string, unknown>
  /**
   * The value a continuous control (slider) was set to, from `macro-trigger`.
   * The action server passes it to the handler as `parameters.value`.
   */
  value?: ActionStateValue
}

/**
 * Master to node: read this action's live state once, for an If step.
 *
 * Unlike {@link WatchActions}, nothing is watched afterwards. Answered with
 * `action-result`, whose `value` is the reading (`null` when there is none).
 */
export interface ReadState {
  type: 'read-state'
  requestId: RequestId
  actionId: string
  parameters?: Record<string, unknown>
  kind?: ActionStateKind
}

/**
 * Node to master: run the steps in a setting of an action that is running now
 * (`ctx.runSteps`).
 *
 * Names the run and the setting rather than carrying the steps, so a node can
 * only start what the user saved on that macro. Answered with
 * {@link StepsResult} when they finish.
 */
export interface RunSteps {
  type: 'run-steps'
  requestId: RequestId
  /** The `requestId` of the `run-action` this is part of. */
  runId: RequestId
  /** The key of the action's `steps` setting. */
  key: string
}

/** Master to node: how the steps of a {@link RunSteps} ended. */
export type StepsResult = { type: 'steps-result'; requestId: RequestId } & (
  { ok: true } | { ok: false; error: ProtocolError }
)

/**
 * How a request went: from the node to the master, and on to the page that asked. When the node can't be reached,
 * the master answers in its place, so whoever asked always hears back.
 */
export type ActionResult = {
  type: 'action-result'
  requestId: RequestId
} & ({ ok: true; value?: unknown } | { ok: false; error: ProtocolError })

/**
 * Remote or editor to master: the screen it shows now, so that the master knows which readings it needs. Sent again
 * on every new connection.
 */
export interface ViewScreen {
  type: 'view-screen'
  /** `null`: none. */
  screenId: string | null
}

/** Master to node: the actions to report readings of from now on, in place of those in the last such list. */
export interface WatchActions {
  type: 'watch-actions'
  actions: WatchedAction[]
}

/**
 * Readings that are new or have changed: from a node to the master, and on to the remotes, each of which only gets
 * those on screens it may show.
 */
export interface ActionStateMessage {
  type: 'action-state'
  states: ActionStateEntry[]
}
