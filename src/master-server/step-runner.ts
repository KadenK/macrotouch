import type { ActionStateReading } from '../../packages/shared/types/actionState'
import type { ActionStateKind } from '../../packages/shared/types/action'
import type { ActionGroup } from '../../packages/shared/types/node'
import type { Macro } from '../../packages/shared/types/macro'
import {
  AUTOMATION_GROUP_ID,
  MULTI_STEP_ACTION,
  comparable,
  comparableReading,
  compare,
  isSteps,
  type Step,
  type StepCondition,
  type WhileRunning,
} from '../../packages/shared/types/steps'
import { ActionType } from '../../packages/shared/types/action'
import type { ActionRouter, Outcome } from './action-router'

/**
 * The Multi-Step action as editors see it, added to every computer's catalog.
 *
 * The master runs it rather than an action server, so its steps can reach
 * several computers and wait longer than one action may take.
 */
export const AUTOMATION_GROUP: ActionGroup = {
  id: AUTOMATION_GROUP_ID,
  label: 'Automation',
  icon: 'ic:baseline-account-tree',
  builtin: true,
  actions: [
    {
      actionId: MULTI_STEP_ACTION,
      label: 'Multi-Step',
      description: 'Run several actions in order, with delays and conditions.',
      icon: 'ic:baseline-playlist-play',
      onMaster: true,
      layout: 'sidebar',
      settings: [
        { key: 'steps', label: 'Steps', type: ActionType.Steps },
        { key: 'shows', label: 'Button Shows', type: ActionType.StepState },
        {
          key: 'whileRunning',
          label: 'Pressed While Running',
          type: ActionType.Enum,
          options: [
            { value: 'ignore', label: 'Ignore the press' },
            { value: 'restart', label: 'Start again' },
            { value: 'stop', label: 'Stop' },
          ],
        },
      ],
      // The run's progress, for a button set to show it. Read-only, so a tap still runs the steps.
      states: [
        {
          when: { shows: 'progress' },
          kind: 'range',
          readOnly: true,
          readingText: true,
          preview: { value: 0.4, text: '2/5' },
        },
        { when: { shows: 'progress' }, kind: 'text', preview: '2/5' },
        {
          when: { shows: 'progress' },
          kind: 'toggle',
          valueLabels: { true: 'Running', false: 'Not Running' },
          defaultIcons: { true: 'ic:baseline-hourglass-top', false: 'ic:baseline-playlist-play' },
        },
      ],
    },
  ],
}

type Run = {
  controller: AbortController
  /** Resolves when the run is stopped, so it ends at once instead of finishing the wait it is in. */
  aborted: Promise<void>
  step: number
  total: number
  /** How the last action that ran went. */
  last?: Outcome
}

/** A failed step, named for the user: `Step 3.1: Steam is not running`. */
class StepError extends Error {}

/** Runs lists of steps, at most one run at a time per macro. */
export class StepRunner {
  /** By macro id. */
  private runs = new Map<string, Run>()

  constructor(
    private readonly router: ActionRouter,
    /** Called whenever a macro's {@link progress} changes. */
    private readonly onProgress: (macroId: string) => void,
  ) {}

  /** Press a Multi-Step macro. Resolves when its run ends, or at once when the press doesn't start one. */
  async press(macro: Macro): Promise<Outcome> {
    const running = this.runs.get(macro.id)
    if (running) {
      const whileRunning = macro.parameters?.whileRunning as WhileRunning | undefined
      if (whileRunning !== 'restart' && whileRunning !== 'stop') return { ok: true }
      this.stop(macro.id)
      if (whileRunning === 'stop') return { ok: true }
    }
    return this.start(macro.id, macro.parameters?.steps)
  }

  /** Run steps for a macro that isn't already running any. */
  async start(macroId: string, steps: unknown): Promise<Outcome> {
    const fail = (message: string): Outcome => ({ ok: false, error: { code: 'action-failed', message } })
    if (!isSteps(steps)) return fail('The steps are not valid')
    if (this.runs.has(macroId)) return fail('The steps are already running')
    if (!steps.length) return fail('There are no steps yet')
    const controller = new AbortController()
    const aborted = new Promise<void>((resolve) =>
      controller.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
    const run: Run = { controller, aborted, step: 0, total: steps.length }
    this.runs.set(macroId, run)
    try {
      await this.runList(run, steps, '', (index) => {
        run.step = index + 1
        this.onProgress(macroId)
      })
      return { ok: true }
    } catch (error) {
      if (!(error instanceof StepError)) console.error('[steps] Run failed:', error)
      return fail(error instanceof Error ? error.message : String(error))
    } finally {
      // A restart has already put a new run in its place.
      if (this.runs.get(macroId) === run) {
        this.runs.delete(macroId)
        this.onProgress(macroId)
      }
    }
  }

  /** Stop a macro's run before its next step. An action already sent to a computer finishes there. */
  stop(macroId: string): void {
    const run = this.runs.get(macroId)
    if (!run) return
    this.runs.delete(macroId)
    run.controller.abort()
    this.onProgress(macroId)
  }

  /** Stop the runs of macros that no longer exist. */
  prune(exists: (macroId: string) => boolean): void {
    for (const macroId of [...this.runs.keys()]) if (!exists(macroId)) this.stop(macroId)
  }

  /** How far a macro's run is, as a reading of the kind its button shows. */
  progress(macroId: string, kind: ActionStateKind | undefined): ActionStateReading {
    const run = this.runs.get(macroId)
    if (kind === 'toggle') return !!run
    const text = run ? `${run.step}/${run.total}` : 'Ready'
    return kind === 'text' ? text : { value: run ? run.step / run.total : 0, text }
  }

  private async runList(run: Run, steps: Step[], prefix: string, onStep?: (index: number) => void): Promise<void> {
    const { signal } = run.controller
    for (const [index, step] of steps.entries()) {
      if (signal.aborted) return
      onStep?.(index)
      const number = `${prefix}${index + 1}`
      if (step.kind === 'delay') {
        await this.wait(run, step.ms)
      } else if (step.kind === 'if') {
        const matches = await this.check(run, step.condition, number)
        if (signal.aborted) return
        await this.runList(run, matches ? step.then : step.else, `${number}.${matches ? '' : 'E'}`)
      } else {
        const outcome = step.actionId
          ? await Promise.race([this.router.run(step), run.aborted])
          : ({ ok: false, error: { code: 'unknown-action', message: 'No action is chosen' } } satisfies Outcome)
        if (signal.aborted || !outcome) return
        run.last = outcome
        if (!outcome.ok && !step.continueOnError) throw new StepError(`Step ${number}: ${outcome.error.message}`)
      }
    }
  }

  private async wait(run: Run, ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([new Promise<void>((resolve) => (timer = setTimeout(resolve, ms))), run.aborted])
    clearTimeout(timer)
  }

  /** Whether an If step's condition holds. A state that can't be read fails the step rather than picking a branch. */
  private async check(run: Run, condition: StepCondition, number: string): Promise<boolean> {
    if (condition.type === 'last-result') return !!run.last && run.last.ok === condition.worked
    if (condition.type === 'last-output')
      return compare(run.last?.ok ? comparable(run.last.value ?? '') : null, condition.op, condition.value)
    if (!condition.actionId) throw new StepError(`Step ${number}: No action is chosen to check`)
    const reading = await Promise.race([this.router.readState(condition, condition.stateKind), run.aborted])
    if (!reading) return false
    if (!reading.ok) throw new StepError(`Step ${number}: ${reading.error.message}`)
    return compare(
      comparableReading(condition.stateKind, reading.value, condition.field),
      condition.op,
      condition.value,
    )
  }
}
