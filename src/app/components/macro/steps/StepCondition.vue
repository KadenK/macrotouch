<template>
  <div class="condition">
    <select class="text-input" :value="modelValue.type" aria-label="What to check" @change="setType">
      <option value="state">A live state</option>
      <option value="last-result">Whether the last action worked</option>
      <option value="last-output">What the last action returned</option>
    </select>

    <template v-if="modelValue.type === 'state'">
      <StepTarget
        :model-value="modelValue"
        label="State Of"
        :filter="(candidate) => !!candidate.states?.length"
        @update:model-value="setTarget"
      />
      <p v-if="modelValue.actionId && action && !states.length" class="note">
        This action has no live state with these settings.
      </p>
      <select
        v-if="states.length > 1"
        class="text-input"
        :value="kind"
        aria-label="Which reading"
        @change="setKind(($event.target as HTMLSelectElement).value as ActionStateKind)"
      >
        <option v-for="option in states" :key="option.kind" :value="option.kind">{{ kindLabel(option.kind) }}</option>
      </select>
    </template>

    <label v-if="modelValue.type === 'last-result'" class="compare">
      It
      <select
        class="text-input"
        :value="String(modelValue.worked)"
        @change="
          emit('update:modelValue', {
            type: 'last-result',
            worked: ($event.target as HTMLSelectElement).value === 'true',
          })
        "
      >
        <option value="true">worked</option>
        <option value="false">failed</option>
      </select>
    </label>

    <div v-else-if="modelValue.type === 'last-output' || state" class="compare">
      <select
        v-if="kind === 'media' && modelValue.type === 'state'"
        class="text-input"
        :value="modelValue.field ?? 'playing'"
        aria-label="Which part"
        @change="setField(($event.target as HTMLSelectElement).value as MediaField)"
      >
        <option value="playing">Playing</option>
        <option value="title">Title</option>
        <option value="artist">Artist</option>
        <option value="album">Album</option>
      </select>
      <template v-if="yesNo">
        is
        <select
          class="text-input"
          :value="String(modelValue.value)"
          aria-label="Value"
          @change="setValue(($event.target as HTMLSelectElement).value === 'true')"
        >
          <option value="true">{{ state?.valueLabels?.true ?? (kind === 'media' ? 'yes' : 'on') }}</option>
          <option value="false">{{ state?.valueLabels?.false ?? (kind === 'media' ? 'no' : 'off') }}</option>
        </select>
      </template>
      <template v-else>
        <select
          class="text-input"
          :value="modelValue.op"
          aria-label="Comparison"
          @change="
            emit('update:modelValue', {
              ...modelValue,
              op: ($event.target as HTMLSelectElement).value as Comparison,
            })
          "
        >
          <option v-for="op in comparisons" :key="op" :value="op">{{ COMPARISON_LABELS[op] }}</option>
        </select>
        <input
          v-if="kind === 'range'"
          type="number"
          class="text-input"
          min="0"
          max="100"
          :value="modelValue.value"
          aria-label="Percentage"
          @change="setValue(($event.target as HTMLInputElement).valueAsNumber || 0)"
        />
        <input
          v-else
          type="text"
          class="text-input"
          :value="modelValue.value"
          aria-label="Value"
          @input="setValue(($event.target as HTMLInputElement).value)"
        />
        <template v-if="kind === 'range'">%</template>
      </template>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { useMacroStore } from '~/stores/macro'
import { COMPARISON_LABELS } from '~/composables/useStepSummary'
import { findActionStates, type ActionStateKind } from '~~/packages/shared/types/action'
import type { ActionTarget, Comparison, MediaField, StepCondition } from '~~/packages/shared/types/steps'
import StepTarget from './StepTarget.vue'

/** What an If step checks. */
const props = defineProps<{ modelValue: StepCondition }>()
const emit = defineEmits<{ 'update:modelValue': [value: StepCondition] }>()
const store = useMacroStore()

const action = computed(() =>
  props.modelValue.type === 'state' ? store.findAction(props.modelValue.actionId, props.modelValue.nodeId) : undefined,
)
const states = computed(() =>
  props.modelValue.type === 'state' ? findActionStates(action.value?.states, props.modelValue.parameters) : [],
)
/** The reading that is checked: the one saved while the action still offers it, else its first. */
const state = computed(() => {
  const saved = props.modelValue.type === 'state' ? props.modelValue.stateKind : undefined
  return states.value.find((item) => item.kind === saved) ?? states.value[0]
})
const kind = computed(() => state.value?.kind)
const yesNo = computed(
  () =>
    kind.value === 'toggle' ||
    (kind.value === 'media' &&
      props.modelValue.type === 'state' &&
      (props.modelValue.field ?? 'playing') === 'playing'),
)
const comparisons = computed<Comparison[]>(() =>
  kind.value === 'range' ? ['at-least', 'at-most'] : ['is', 'is-not', 'contains', 'at-least', 'at-most'],
)

const KIND_LABELS: Record<string, string> = { toggle: 'On or off', range: 'Percentage', text: 'Text', media: 'Track' }
const kindLabel = (value: string) => KIND_LABELS[value] ?? value

/** What a fresh check of a reading compares with. */
function comparisonFor(value: ActionStateKind | undefined): Pick<StepCondition & { type: 'state' }, 'op' | 'value'> {
  if (value === 'range') return { op: 'at-least', value: 50 }
  return { op: 'is', value: value === 'toggle' || value === 'media' ? true : '' }
}

function setType(event: Event) {
  const type = (event.target as HTMLSelectElement).value as StepCondition['type']
  emit(
    'update:modelValue',
    type === 'state'
      ? { type, op: 'is', value: true }
      : type === 'last-result'
        ? { type, worked: true }
        : { type, op: 'contains', value: '' },
  )
}

function setTarget(target: ActionTarget) {
  if (props.modelValue.type !== 'state') return
  const offered = findActionStates(store.findAction(target.actionId, target.nodeId)?.states, target.parameters)
  const stateKind = (offered.find((item) => item.kind === kind.value) ?? offered[0])?.kind
  // Another kind of reading needs another comparison; the same one keeps the user's.
  const keep = stateKind === kind.value && target.actionId === props.modelValue.actionId
  const { op, value, field } = props.modelValue
  emit('update:modelValue', {
    type: 'state',
    ...target,
    stateKind,
    ...(keep ? { op, value, field } : comparisonFor(stateKind)),
  })
}

function setKind(stateKind: ActionStateKind) {
  if (props.modelValue.type !== 'state') return
  const { field: _field, ...rest } = props.modelValue
  emit('update:modelValue', { ...rest, stateKind, ...comparisonFor(stateKind) })
}

function setField(field: MediaField) {
  if (props.modelValue.type === 'state')
    emit('update:modelValue', {
      ...props.modelValue,
      field,
      op: field === 'playing' ? 'is' : 'contains',
      value: field === 'playing' ? true : '',
    })
}

function setValue(value: string | number | boolean) {
  if (props.modelValue.type === 'state') emit('update:modelValue', { ...props.modelValue, value })
  else if (props.modelValue.type === 'last-output')
    emit('update:modelValue', { ...props.modelValue, value: String(value) })
}
</script>

<style scoped>
.condition {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.compare {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
}

.compare .text-input {
  min-width: 0;
}

.compare input[type='text'] {
  flex: 1;
}

.compare input[type='number'] {
  width: 5rem;
}

.note {
  margin: 0;
  color: var(--color-text-subtle);
  font-size: 0.85rem;
}
</style>
