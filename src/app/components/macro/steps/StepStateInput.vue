<template>
  <EnumInput :id="id" :model-value="selected" :options="options" @update:model-value="onChange" />
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { useMacroStore } from '~/stores/macro'
import { findActionStates } from '~~/packages/shared/types/action'
import { actionSteps, type StepShows } from '~~/packages/shared/types/steps'
import { describeParameters } from '~/composables/useStepSummary'
import EnumInput from '~/components/input/enumInput.vue'

/**
 * Multi-Step's "Button Shows": its icon, the run's progress, or the live state
 * of one of its steps. A step that is gone, or lost its live state, reads as the icon.
 */
const props = defineProps<{ modelValue: unknown; id: string; parameters: Record<string, unknown> }>()
const emit = defineEmits<{ 'update:modelValue': [value: StepShows] }>()
const store = useMacroStore()

const shownId = computed(() => (props.modelValue as { step?: string } | undefined)?.step)
const stepOptions = computed(() =>
  actionSteps(props.parameters.steps).flatMap(({ step, number }) => {
    const action = store.findAction(step.actionId, step.nodeId)
    // The one in use stays listed while its computer is offline.
    if (action ? !findActionStates(action.states, step.parameters).length : step.id !== shownId.value) return []
    const name = [action?.label ?? step.actionId, describeParameters(action, step.parameters)]
      .filter(Boolean)
      .join(': ')
    return [{ id: step.id, label: `Live state of step ${number} (${name})` }]
  }),
)
const selected = computed(() => {
  if (props.modelValue === 'progress') return 'progress'
  return stepOptions.value.some((option) => option.id === shownId.value) ? `step:${shownId.value}` : 'icon'
})

const options = computed(() => [
  { value: 'icon', label: 'Its icon' },
  { value: 'progress', label: 'How far the run is' },
  ...stepOptions.value.map(({ id, label }) => ({ value: `step:${id}`, label })),
])

function onChange(value: string) {
  emit('update:modelValue', value === 'icon' || value === 'progress' ? value : { step: value.slice('step:'.length) })
}
</script>
