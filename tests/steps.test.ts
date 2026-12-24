import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Macro } from '../packages/shared/types/macro'
import type { Step } from '../packages/shared/types/steps'
import type { ActionRouter, Outcome } from '../src/master-server/action-router'
import { StepRunner } from '../src/master-server/step-runner'

const failed = (message: string): Outcome => ({ ok: false, error: { code: 'action-failed', message } })

/** A runner whose actions answer with what `answers` has for their id, and otherwise work. */
function runner(
  answers: Record<string, Outcome | Promise<Outcome>> = {},
  reading: Outcome = { ok: true, value: true },
) {
  const ran: string[] = []
  const router = {
    run: async ({ actionId }: { actionId: string }) => {
      ran.push(actionId)
      return answers[actionId] ?? { ok: true }
    },
    readState: async () => reading,
  } as unknown as ActionRouter
  return { ran, steps: new StepRunner(router, () => {}) }
}
const action = (actionId: string, extra: object = {}) => ({ id: actionId, kind: 'action', actionId, ...extra }) as Step
const when = (condition: object, then: Step[], otherwise: Step[] = []) =>
  ({ id: 'if', kind: 'if', condition, then, else: otherwise }) as Step

test('steps run in order, and a failure ends the run unless told otherwise', async () => {
  const { ran, steps } = runner({ bad: failed('No such app') })
  assert.deepEqual(await steps.start('m', [action('a'), action('bad', { continueOnError: true }), action('b')]), {
    ok: true,
  })
  assert.deepEqual(ran, ['a', 'bad', 'b'])
  const outcome = await steps.start('m', [action('a'), action('bad'), action('c')])
  assert.deepEqual(outcome, failed('Step 2: No such app'))
  assert.deepEqual(ran.slice(3), ['a', 'bad'])
})

test('an If picks its branch from the last result, the last output or a live state', async () => {
  const last = (worked: boolean) => ({ type: 'last-result', worked })
  const { ran, steps } = runner({ bad: failed('x'), out: { ok: true, value: 'on' } })
  await steps.start('m', [action('bad', { continueOnError: true }), when(last(true), [action('yes')], [action('no')])])
  assert.deepEqual(ran, ['bad', 'no'])
  const output = { type: 'last-output', op: 'is', value: 'on' }
  await steps.start('m', [action('out'), when(output, [action('yes')], [action('no')])])
  assert.deepEqual(ran.slice(2), ['out', 'yes'])

  const state = { type: 'state', actionId: 'mute', stateKind: 'toggle', op: 'is', value: true }
  const unreadable = runner({}, failed('It is offline'))
  assert.deepEqual(await unreadable.steps.start('m', [when(state, [action('yes')])]), failed('Step 1: It is offline'))
  assert.deepEqual(unreadable.ran, [])
})

test('a second press is ignored, stops the run or starts it again', async () => {
  const macro = (whileRunning: string) =>
    ({
      id: 'm',
      parameters: { whileRunning, steps: [action('a'), { id: 'd', kind: 'delay', ms: 60_000 }, action('b')] },
    }) as unknown as Macro
  const { ran, steps } = runner()
  const first = steps.press(macro('ignore'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(steps.progress('m', 'toggle'), true)
  assert.deepEqual(await steps.press(macro('ignore')), { ok: true })
  assert.deepEqual(ran, ['a'])
  const again = steps.press(macro('restart'))
  assert.deepEqual(await first, { ok: true })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(ran, ['a', 'a'])
  await steps.press(macro('stop'))
  await again
  assert.equal(steps.progress('m', 'toggle'), false)
  assert.deepEqual(ran, ['a', 'a'])
})
