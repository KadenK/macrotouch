import { findActionStates, rangeValue, type ActionStateInfo, type ActionStateKind } from './action'
import { actionStateKey, isMediaInfo, type ActionStateKey, type ActionStateReading } from './actionState'
import type { Macro } from './macro'
import type { ActionDescriptor, NodeId } from './node'

/**
 * Steps: a list of actions, delays and If / Else branches, run in order.
 *
 * The value of an action setting of type `steps`. The master runs them, so each
 * can name its own computer and a delay can outlast a single action's time limit.
 */
export type Step = ActionStep | DelayStep | IfStep

/** An action somewhere: which one, on which computer, with which settings. */
export interface ActionTarget {
  actionId?: string
  /** Absent: the local action server, as for a macro. */
  nodeId?: NodeId
  parameters?: Record<string, unknown>
}

export interface ActionStep extends ActionTarget {
  id: string
  kind: 'action'
  /** Carry on if it fails. Otherwise the run stops there. */
  continueOnError?: boolean
}

export interface DelayStep {
  id: string
  kind: 'delay'
  ms: number
}

export interface IfStep {
  id: string
  kind: 'if'
  condition: StepCondition
  then: Step[]
  else: Step[]
}

export type StepCondition =
  /** The live state of any action that reports one, whatever the macro itself shows. */
  | (ActionTarget & {
      type: 'state'
      /** Which of the action's states, for one that offers several. */
      stateKind?: ActionStateKind
      /** `media` only: which part of the reading. */
      field?: MediaField
      op: Comparison
      value: string | number | boolean
    })
  /** Whether the last action that ran before this step worked. */
  | { type: 'last-result'; worked: boolean }
  /** What the last action that ran before this step returned. */
  | { type: 'last-output'; op: Comparison; value: string }

export type Comparison = 'is' | 'is-not' | 'contains' | 'at-least' | 'at-most'
export type MediaField = 'playing' | 'title' | 'artist' | 'album'
const COMPARISONS: readonly unknown[] = ['is', 'is-not', 'contains', 'at-least', 'at-most']

/** Far beyond any real macro; they only stop a malformed one from running away. */
export const STEP_LIMITS = { count: 500, depth: 10, delayMs: 24 * 60 * 60 * 1000 } as const

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTarget = (value: Record<string, unknown>): boolean =>
  (value.actionId === undefined || typeof value.actionId === 'string') &&
  (value.nodeId === undefined || typeof value.nodeId === 'string') &&
  (value.parameters === undefined || isObject(value.parameters))

function isCondition(value: unknown): value is StepCondition {
  if (!isObject(value)) return false
  if (value.type === 'last-result') return typeof value.worked === 'boolean'
  if (!COMPARISONS.includes(value.op) || !['string', 'number', 'boolean'].includes(typeof value.value)) return false
  return value.type === 'last-output' || (value.type === 'state' && isTarget(value))
}

/** Checks saved steps before they run: nothing else has looked inside them. */
export function isSteps(value: unknown): value is Step[] {
  let count = 0
  const valid = (steps: unknown, depth: number): boolean =>
    Array.isArray(steps) &&
    depth <= STEP_LIMITS.depth &&
    steps.every((step: unknown) => {
      if (++count > STEP_LIMITS.count || !isObject(step) || typeof step.id !== 'string') return false
      if (step.kind === 'action') return isTarget(step)
      if (step.kind === 'delay') return typeof step.ms === 'number' && step.ms >= 0 && step.ms <= STEP_LIMITS.delayMs
      return (
        step.kind === 'if' && isCondition(step.condition) && valid(step.then, depth + 1) && valid(step.else, depth + 1)
      )
    })
  return valid(value, 0)
}

/** Every action step with its number as the editor shows it (`2`, or `3.1` inside step 3), branches included. */
export function actionSteps(steps: unknown, prefix = ''): { step: ActionStep; number: string }[] {
  if (!isSteps(steps)) return []
  return steps.flatMap((step, i) => {
    const number = `${prefix}${i + 1}`
    if (step.kind === 'action') return [{ step, number }]
    if (step.kind !== 'if') return []
    return [...actionSteps(step.then, `${number}.`), ...actionSteps(step.else, `${number}.E`)]
  })
}

/** A reading, or the part of it a condition looks at, as something to compare. `null`: nothing to compare. */
export function comparableReading(
  kind: ActionStateKind | undefined,
  reading: ActionStateReading | undefined,
  field: MediaField = 'playing',
): string | number | boolean | null {
  if (kind === 'media') {
    // No player at all is a real answer, not a missing one: nothing is playing.
    const media = isMediaInfo(reading) ? reading : undefined
    return field === 'playing' ? (media?.playing ?? false) : (media?.[field] ?? '')
  }
  if (kind === 'range') {
    const value = rangeValue(reading)
    return value === null ? null : Math.round(value * 100)
  }
  return comparable(reading)
}

/** Any JSON as something to compare: text, numbers and booleans as they are, the rest as its JSON. */
export function comparable(value: unknown): string | number | boolean | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return JSON.stringify(value)
}

/**
 * Whether `left` compares to `right` as asked. Text ignores case and the space
 * around it; `at-least` and `at-most` read the number each starts with, so
 * `42%` is 42. Nothing to compare matches nothing.
 */
export function compare(
  left: string | number | boolean | null,
  op: Comparison,
  right: string | number | boolean,
): boolean {
  if (left === null) return false
  if (op === 'at-least' || op === 'at-most') {
    const [a, b] = [Number.parseFloat(String(left)), Number.parseFloat(String(right))]
    return op === 'at-least' ? a >= b : a <= b
  }
  const [a, b] = [left, right].map((value) => String(value).trim().toLowerCase()) as [string, string]
  if (op === 'contains') return a.includes(b)
  return op === 'is' ? a === b : a !== b
}

/** The built-in Multi-Step action. The master offers it on every computer and runs it itself. */
export const AUTOMATION_GROUP_ID = 'core-automation'
export const MULTI_STEP_ACTION = `${AUTOMATION_GROUP_ID}/multiStep`

/** What a Multi-Step macro's button shows: only its icon, how far the run is, or one step's live state. */
export type StepShows = 'icon' | 'progress' | { step: string }

/** What pressing a Multi-Step macro does while it is already running. */
export type WhileRunning = 'ignore' | 'restart' | 'stop'

/** The step whose live state a Multi-Step macro shows, if it shows one that is still there. */
export function shownStep(parameters: Record<string, unknown> | undefined): ActionStep | undefined {
  const shows = parameters?.shows
  if (!isObject(shows)) return undefined
  return actionSteps(parameters?.steps).find(({ step }) => step.id === shows.step)?.step
}

/** Where a macro's live state comes from, and the key its readings travel under. */
export type MacroStateSource = { key: ActionStateKey; kind?: ActionStateKind } & (
  | { from: 'action'; actionId: string; parameters?: Record<string, unknown>; nodeId?: NodeId }
  /** The run itself, reported by the master. */
  | { from: 'progress'; macroId: string }
)

/**
 * The live state a macro shows: its action's, or for Multi-Step whatever its
 * button is set to show. The master uses it to decide what to watch and a
 * remote to find the reading, so both must go through here.
 */
export function macroStateSource(
  macro: Pick<Macro, 'id' | 'actionId' | 'parameters' | 'nodeId' | 'stateKind'>,
): MacroStateSource | undefined {
  const kind = macro.stateKind
  if (!macro.actionId) return undefined
  if (macro.actionId === MULTI_STEP_ACTION && macro.parameters?.shows === 'progress')
    return { key: `run:${macro.id}#${kind ?? 'range'}`, kind: kind ?? 'range', from: 'progress', macroId: macro.id }
  const target: ActionTarget | undefined = macro.actionId === MULTI_STEP_ACTION ? shownStep(macro.parameters) : macro
  if (!target?.actionId) return undefined
  const { actionId, parameters, nodeId } = target
  return { key: actionStateKey(actionId, parameters, nodeId, kind), kind, from: 'action', actionId, parameters, nodeId }
}

/**
 * The live states an action offers with these parameters, one per kind. A
 * Multi-Step macro showing one of its steps offers that step's, read-only:
 * pressing the button runs the steps, it doesn't set a value.
 */
export function offeredStates(
  action: ActionDescriptor | undefined,
  parameters: Record<string, unknown> | undefined,
  findAction: (actionId: string, nodeId: string | undefined) => ActionDescriptor | undefined,
): ActionStateInfo[] {
  if (action?.actionId !== MULTI_STEP_ACTION) return findActionStates(action?.states, parameters)
  const step = shownStep(parameters)
  if (!step?.actionId) return findActionStates(action.states, parameters)
  const shown = findAction(step.actionId, step.nodeId)
  return findActionStates(shown?.states, step.parameters).map(({ when: _when, ...state }) => ({
    ...state,
    ...((state.face ?? shown?.face) ? { face: state.face ?? shown?.face } : {}),
    readOnly: true,
  }))
}
