<template>
  <div class="form-group">
    <component
      :is="labelsControl ? 'label' : 'span'"
      v-if="setting.label"
      :for="labelsControl ? id : undefined"
      class="setting-label"
    >
      {{ setting.label }}
    </component>
    <PluginElement
      v-if="'element' in setting"
      :tag="setting.element"
      :properties="{ value: modelValue, parameters, options }"
      class="plugin-control"
      @change="emit('update:modelValue', $event)"
    />
    <StepList
      v-else-if="setting.type === ActionType.Steps"
      :model-value="Array.isArray(modelValue) ? modelValue : []"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <StepStateInput
      v-else-if="setting.type === ActionType.StepState"
      :id="id"
      :model-value="modelValue"
      :parameters="parameters"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <ToggleSwitch
      v-else-if="setting.type === ActionType.Boolean"
      :id="id"
      :model-value="modelValue === true"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <input
      v-else-if="setting.type === ActionType.Number"
      :id="id"
      type="number"
      class="text-input"
      :value="modelValue"
      :min="setting.min"
      :max="setting.max"
      :step="setting.step ?? 'any'"
      @change="setNumber($event.target as HTMLInputElement)"
    />
    <ColorInput
      v-else-if="setting.type === ActionType.Color"
      :model-value="colorToHex((modelValue as Color | undefined) ?? createColor(255, 255, 255))"
      :label="setting.label"
      @update:model-value="emit('update:modelValue', colorFromHex($event))"
    />
    <div v-else-if="setting.type === ActionType.String && setting.multiline" class="text-input multiline">
      <div v-if="setting.prefix" :id="`${id}-prefix`" class="prefix">{{ setting.prefix }}</div>
      <textarea
        :id="id"
        rows="4"
        spellcheck="false"
        :aria-describedby="setting.prefix ? `${id}-prefix` : undefined"
        :value="String(modelValue ?? '')"
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
      ></textarea>
    </div>
    <component
      :is="textControls[setting.type] ?? StringInput"
      v-else
      :id="id"
      :model-value="String(modelValue ?? '')"
      :options="setting.type === ActionType.Enum ? options : undefined"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <small v-if="setting.hint" class="setting-note">{{ setting.hint }}</small>
    <div v-if="setting.dynamicOptions" class="options-row">
      <button type="button" class="link-btn" @click="loadOptions">Refresh</button>
      <small v-if="loading" class="setting-note">Loading options…</small>
      <small v-else-if="error" class="setting-note">{{ error }}</small>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref, useId, watch, type Component } from 'vue'
import { useMacroStore } from '~/stores/macro'
import { errorText } from '~~/packages/shared/errors'
import { ActionType, type ActionSetting } from '~~/packages/shared/types/action'
import { colorFromHex, colorToHex, createColor, type Color } from '~~/packages/shared/types/common'
import type { ActionOption } from '~~/packages/shared/types/plugin'
import ColorInput from '~/components/input/colorInput.vue'
import EnumInput from '~/components/input/enumInput.vue'
import ExecutablePathInput from '~/components/input/executablePathInput.vue'
import FilepathInput from '~/components/input/filepathInput.vue'
import KeyComboInput from '~/components/input/keyComboInput.vue'
import StringInput from '~/components/input/stringInput.vue'
import ToggleSwitch from '~/components/ui/ToggleSwitch.vue'
import PluginElement from '../PluginElement.vue'
import StepList from '../steps/StepList.vue'
import StepStateInput from '../steps/StepStateInput.vue'

/**
 * One action setting: its label, the control for it (one of the app's, or a
 * custom element from the action's plugin) and its options when the plugin
 * supplies them. The value can be any JSON.
 */
const props = defineProps<{
  setting: ActionSetting
  modelValue: unknown
  /** Every setting's value, for a control that depends on another. */
  parameters: Record<string, unknown>
  actionId: string
  /** Absent: the local action server. */
  nodeId?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: unknown] }>()

const store = useMacroStore()
const id = useId()

/** The controls whose value is text. */
const textControls: Partial<Record<string, Component>> = {
  [ActionType.String]: StringInput,
  [ActionType.Filepath]: FilepathInput,
  [ActionType.ExecutablePath]: ExecutablePathInput,
  [ActionType.Enum]: EnumInput,
  [ActionType.KeyCombo]: KeyComboInput,
}

/** Whether the label can point at a single input, rather than a control with several or none of its own. */
const labelsControl = computed(
  () =>
    !('element' in props.setting) && !([ActionType.Steps, ActionType.Color] as string[]).includes(props.setting.type),
)

function setNumber(input: HTMLInputElement) {
  if (Number.isFinite(input.valueAsNumber)) emit('update:modelValue', input.valueAsNumber)
  else input.value = String(props.modelValue ?? '')
}

const loaded = ref<ActionOption[]>()
const loading = ref(false)
const error = ref('')
const options = computed(() => loaded.value ?? props.setting.options ?? [])

/** Only the latest request counts: an answer for another computer or action comes too late. */
let request = 0
async function loadOptions() {
  const current = ++request
  loading.value = true
  error.value = ''
  try {
    const result = await store.listOptions(props.nodeId, props.actionId, props.setting.key, { ...props.parameters })
    if (current !== request) return
    loaded.value = result
    // A dropdown shows its first option when nothing is chosen, so that is the value it starts with.
    if (!('element' in props.setting) && !props.modelValue && result[0]) emit('update:modelValue', result[0].value)
  } catch (cause) {
    if (current === request) error.value = errorText(cause)
  } finally {
    if (current === request) loading.value = false
  }
}
watch(
  () => [props.nodeId, props.actionId, props.setting.key, props.setting.dynamicOptions],
  () => {
    loaded.value = undefined
    if (props.setting.dynamicOptions) void loadOptions()
  },
  { immediate: true },
)
</script>

<style scoped>
.setting-label {
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--color-text-label);
}

.setting-note {
  color: var(--color-text-subtle);
}

.options-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.link-btn {
  padding: 0;
  border: none;
  background: none;
  color: var(--color-text-subtle);
  font-size: 0.8rem;
  text-decoration: underline;
  cursor: pointer;
}

/* One box, whose prefix can't be edited. */
.multiline {
  width: 100%;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  line-height: 1.5;
}

.multiline:focus-within {
  border-color: #3b82f6;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
}

.multiline textarea {
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: none;
  color: inherit;
  font: inherit;
  resize: vertical;
}

.prefix {
  color: var(--color-text-subtle);
  white-space: pre-wrap;
  cursor: default;
  user-select: none;
}

/* Its content decides its height; only a face fills its cell. */
.plugin-control {
  height: auto;
}
</style>
