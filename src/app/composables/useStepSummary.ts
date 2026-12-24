import { ActionType, optionValue } from '~~/packages/shared/types/action'
import type { ActionDescriptor } from '~~/packages/shared/types/node'
import type { Comparison, StepCondition } from '~~/packages/shared/types/steps'

/** Steps in words, for the line each folds to. */

export const COMPARISON_LABELS: Record<Comparison, string> = {
  is: 'is',
  'is-not': 'is not',
  contains: 'contains',
  'at-least': 'is at least',
  'at-most': 'is at most',
}

/** An action's text and dropdown values, e.g. `Mute` or `notify-send hi`. The rest don't read as text. */
export function describeParameters(
  action: ActionDescriptor | undefined,
  parameters: Record<string, unknown> | undefined,
): string {
  return (action?.settings ?? [])
    .map((setting) => {
      const value = parameters?.[setting.key]
      if ('element' in setting || typeof value !== 'string') return ''
      if (setting.type !== ActionType.Enum) return value
      const option = setting.options?.find((item) => optionValue(item) === value)
      return typeof option === 'object' ? (option.label ?? value) : value
    })
    .filter(Boolean)
    .join(', ')
}

export function describeCondition(
  condition: StepCondition,
  findAction: (actionId: string | undefined, nodeId?: string) => ActionDescriptor | undefined,
): string {
  if (condition.type === 'last-result') return `the last action ${condition.worked ? 'worked' : 'failed'}`
  if (condition.type === 'last-output')
    return `the last action returned something that ${COMPARISON_LABELS[condition.op]} “${condition.value}”`
  const action = findAction(condition.actionId, condition.nodeId)
  if (!action) return condition.actionId ?? ''
  const name = describeParameters(action, condition.parameters) || action.label
  const state = action.states?.find((item) => item.kind === condition.stateKind)
  const label = typeof condition.value === 'boolean' ? state?.valueLabels?.[String(condition.value)] : undefined
  const value =
    label ??
    (typeof condition.value === 'boolean'
      ? condition.stateKind === 'media'
        ? condition.value
          ? 'playing'
          : 'not playing'
        : condition.value
          ? 'on'
          : 'off'
      : condition.stateKind === 'range'
        ? `${condition.value}%`
        : `“${condition.value}”`)
  return `${name} ${COMPARISON_LABELS[condition.op]} ${value}`
}
