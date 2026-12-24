<template>
  <li class="step">
    <div class="step-header">
      <button type="button" class="step-toggle" :aria-expanded="open" @click="emit('update:open', !open)">
        <span class="step-number">{{ number }}</span>
        <Icon :name="icon" class="step-icon" />
        <span class="step-title">{{ title }}</span>
        <span v-if="summary" class="step-summary">{{ summary }}</span>
      </button>
      <IconButton
        icon="ic:baseline-arrow-upward"
        :icon-size="16"
        :size="24"
        :disabled="first"
        :aria-label="`Move step ${number} up`"
        @click="emit('move', -1)"
      />
      <IconButton
        icon="ic:baseline-arrow-downward"
        :icon-size="16"
        :size="24"
        :disabled="last"
        :aria-label="`Move step ${number} down`"
        @click="emit('move', 1)"
      />
      <IconButton
        icon="ic:baseline-close"
        :icon-size="16"
        :size="24"
        :aria-label="`Remove step ${number}`"
        @click="emit('remove')"
      />
    </div>

    <div v-if="open" class="step-body">
      <template v-if="modelValue.kind === 'action'">
        <StepTarget
          :model-value="modelValue"
          label="Action"
          @update:model-value="
            emit('update:modelValue', {
              id: modelValue.id,
              kind: 'action',
              continueOnError: modelValue.continueOnError,
              ...$event,
            })
          "
        />
        <label class="check">
          <input
            type="checkbox"
            :checked="modelValue.continueOnError"
            @change="
              emit('update:modelValue', {
                ...modelValue,
                continueOnError: ($event.target as HTMLInputElement).checked || undefined,
              })
            "
          />
          Keep going if this fails
        </label>
      </template>

      <label v-else-if="modelValue.kind === 'delay'" class="delay">
        Wait
        <input
          type="number"
          class="text-input"
          min="0"
          :max="STEP_LIMITS.delayMs / 1000"
          step="any"
          :value="modelValue.ms / 1000"
          @change="setDelay($event.target as HTMLInputElement)"
        />
        seconds
      </label>

      <template v-else>
        <StepCondition
          :model-value="modelValue.condition"
          @update:model-value="emit('update:modelValue', { ...modelValue, condition: $event })"
        />
        <div class="branch">
          <span class="branch-title">Then</span>
          <StepList
            :model-value="modelValue.then"
            :prefix="`${number}.`"
            @update:model-value="emit('update:modelValue', { ...modelValue, then: $event })"
          />
        </div>
        <div class="branch">
          <span class="branch-title">Else</span>
          <StepList
            :model-value="modelValue.else"
            :prefix="`${number}.E`"
            @update:model-value="emit('update:modelValue', { ...modelValue, else: $event })"
          />
        </div>
      </template>
    </div>
  </li>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { useMacroStore } from '~/stores/macro'
import IconButton from '~/components/ui/IconButton.vue'
import { STEP_LIMITS, type Step } from '~~/packages/shared/types/steps'
import { describeCondition, describeParameters } from '~/composables/useStepSummary'
import StepCondition from './StepCondition.vue'
import StepList from './StepList.vue'
import StepTarget from './StepTarget.vue'

/** One step in a list, folded to a line that says what it does. */
const props = defineProps<{
  modelValue: Step
  /** Its place in the list, e.g. `2`, or `3.1` inside step 3. */
  number: string
  open: boolean
  first: boolean
  last: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [value: Step]
  'update:open': [open: boolean]
  move: [by: -1 | 1]
  remove: []
}>()
const store = useMacroStore()

const action = computed(() =>
  props.modelValue.kind === 'action' ? store.findAction(props.modelValue.actionId, props.modelValue.nodeId) : undefined,
)
const icon = computed(() => {
  if (props.modelValue.kind === 'delay') return 'ic:baseline-schedule'
  if (props.modelValue.kind === 'if') return 'ic:baseline-call-split'
  return action.value?.icon ?? 'ic:baseline-bolt'
})
const title = computed(() => {
  const step = props.modelValue
  if (step.kind === 'delay') return `Wait ${step.ms / 1000} s`
  if (step.kind === 'if') return 'If'
  return action.value?.label ?? (step.actionId ? `${step.actionId} — Action unavailable` : 'Choose an action')
})
const summary = computed(() => {
  const step = props.modelValue
  if (step.kind === 'if') return describeCondition(step.condition, store.findAction)
  return step.kind === 'action' ? describeParameters(action.value, step.parameters) : ''
})

function setDelay(input: HTMLInputElement) {
  const seconds = Math.min(STEP_LIMITS.delayMs / 1000, Math.max(0, input.valueAsNumber || 0))
  input.value = String(seconds)
  if (props.modelValue.kind === 'delay')
    emit('update:modelValue', { ...props.modelValue, ms: Math.round(seconds * 1000) })
}
</script>

<style scoped>
.step {
  border: var(--border-width) solid var(--color-input-border);
  border-radius: var(--radius-sm);
}

.step-header {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding-right: 0.5rem;
}

.step-header :deep(.icon-button:disabled) {
  opacity: 0.3;
  cursor: default;
}

.step-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  padding: 0.6rem 0.75rem;
  border: none;
  background: none;
  color: var(--color-text-strong);
  font-size: 0.875rem;
  text-align: left;
  cursor: pointer;
}

.step-number {
  color: var(--color-text-subtle);
  font-variant-numeric: tabular-nums;
}

.step-icon {
  flex: none;
  width: 1.1rem;
  height: 1.1rem;
}

.step-title {
  flex: none;
  max-width: 60%;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.step-summary {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-subtle);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.step-body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 0.25rem 0.75rem 0.75rem;
}

.check,
.delay {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
}

.delay .text-input {
  width: 6rem;
}

.branch {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding-left: 0.75rem;
  border-left: 2px solid var(--color-border-strong);
}

.branch-title {
  font-weight: 600;
  font-size: 0.85rem;
  color: var(--color-text-label);
}
</style>
