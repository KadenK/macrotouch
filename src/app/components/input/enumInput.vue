<template>
  <div class="enum-input">
    <select :id="inputId" :value="modelValue" class="text-input" @change="onChange">
      <option v-if="modelValue && !normalized.some((option) => option.value === modelValue)" :value="modelValue">
        {{ modelValue }}
      </option>
      <option v-for="option in normalized" :key="option.value" :value="option.value">
        {{ option.label || option.value }}
      </option>
    </select>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import type { ActionOption } from '~~/packages/shared/types/plugin'

const props = defineProps({
  modelValue: {
    type: String,
    default: '',
  },
  options: {
    type: Array as PropType<Array<string | ActionOption>>,
    default: () => [],
  },
  id: {
    type: String,
    default: '',
  },
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
}>()

const inputId = computed(() => props.id)
const normalized = computed(() =>
  props.options.map((option) => (typeof option === 'string' ? { value: option, label: option } : option)),
)

const onChange = (event: Event) => {
  const target = event.target as HTMLSelectElement
  emit('update:modelValue', target.value)
}
</script>

<style lang="postcss" scoped>
.text-input {
  width: 100%;
}
</style>
