<template>
  <div class="step-list">
    <p v-if="!modelValue.length" class="empty">{{ prefix ? 'Nothing happens.' : 'No steps yet.' }}</p>
    <ol v-else class="steps">
      <StepCard
        v-for="(step, index) in modelValue"
        :key="step.id"
        :model-value="step"
        :number="`${prefix}${index + 1}`"
        :open="opened.has(step.id)"
        :first="index === 0"
        :last="index === modelValue.length - 1"
        @update:model-value="replace(index, $event)"
        @update:open="setOpen(step.id, $event)"
        @move="move(index, $event)"
        @remove="
          emit(
            'update:modelValue',
            modelValue.filter((_, i) => i !== index),
          )
        "
      />
    </ol>
    <div class="add-row">
      <button type="button" class="add-btn" @click="add('action')">Add Action</button>
      <button type="button" class="add-btn" @click="add('delay')">Add Delay</button>
      <button v-if="depth < STEP_LIMITS.depth" type="button" class="add-btn" @click="add('if')">Add If</button>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue'
import { STEP_LIMITS, type Step } from '~~/packages/shared/types/steps'
import { uuid } from '~~/packages/shared/uuid'
import StepCard from './StepCard.vue'

/**
 * The control for a `steps` setting: actions, delays and If / Else branches, in
 * the order they run. A branch holds a list of its own.
 */
const props = withDefaults(
  defineProps<{
    modelValue: Step[]
    /** The number of the step this list is a branch of, e.g. `3.`. */
    prefix?: string
  }>(),
  { prefix: '' },
)
const emit = defineEmits<{ 'update:modelValue': [value: Step[]] }>()

const depth = computed(() => props.prefix.split('.').length - 1)
/** Saved steps start folded, so a long list opens as an outline. */
const opened = ref(new Set<string>())
function setOpen(id: string, open: boolean) {
  const next = new Set(opened.value)
  if (open) next.add(id)
  else next.delete(id)
  opened.value = next
}

function add(kind: Step['kind']) {
  const id = uuid()
  const step: Step =
    kind === 'action'
      ? { id, kind }
      : kind === 'delay'
        ? { id, kind, ms: 1000 }
        : { id, kind, condition: { type: 'last-result', worked: true }, then: [], else: [] }
  setOpen(id, true)
  emit('update:modelValue', [...props.modelValue, step])
}

function replace(index: number, step: Step) {
  emit(
    'update:modelValue',
    props.modelValue.map((current, i) => (i === index ? step : current)),
  )
}

function move(index: number, by: -1 | 1) {
  const next = [...props.modelValue]
  const [step] = next.splice(index, 1)
  next.splice(index + by, 0, step!)
  emit('update:modelValue', next)
}
</script>

<style scoped>
.step-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.steps {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.empty {
  margin: 0;
  color: var(--color-text-subtle);
  font-size: 0.85rem;
}

.add-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.add-btn {
  padding: 0.5rem 0.75rem;
  background-color: var(--color-neutral);
  color: var(--color-text-strong);
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.75rem;
}
</style>
