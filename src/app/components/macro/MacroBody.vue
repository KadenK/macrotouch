<template>
  <div v-if="customLayout" :key="action!.actionId" class="macro-body-custom">
    <PluginElement ref="host" :tag="customLayout" :properties="{ parameters: modelValue }" class="layout">
      <!-- Ordinary children: the layout's own <slot name="…"> decide where each one shows. -->
      <div v-for="setting in placed" :key="setting.key" v-bind="{ slot: setting.key }">
        <ActionSettingControl
          :setting="setting"
          :model-value="modelValue[setting.key]"
          :parameters="modelValue"
          :action-id="action!.actionId"
          :node-id="nodeId"
          @update:model-value="update(setting.key, $event)"
        />
      </div>
      <div v-if="$slots.face && !unplaced.has(FACE_SLOT)" v-bind="{ slot: FACE_SLOT }" class="edit-column">
        <slot name="face" />
      </div>
    </PluginElement>
    <!-- Whatever the layout has no slot for, so a setting is never out of reach. -->
    <div v-if="leftOver.length || ($slots.face && unplaced.has(FACE_SLOT))" class="edit-column">
      <ActionSettingControl
        v-for="setting in leftOver"
        :key="setting.key"
        :setting="setting"
        :model-value="modelValue[setting.key]"
        :parameters="modelValue"
        :action-id="action!.actionId"
        :node-id="nodeId"
        @update:model-value="update(setting.key, $event)"
      />
      <slot v-if="unplaced.has(FACE_SLOT)" name="face" />
    </div>
  </div>

  <div v-else :class="['macro-body', `macro-body--${standardLayout}`]">
    <section v-if="settings.length" class="edit-column">
      <ActionSettingControl
        v-for="setting in settings"
        :key="`${action!.actionId}:${setting.key}`"
        :setting="setting"
        :model-value="modelValue[setting.key]"
        :parameters="modelValue"
        :action-id="action!.actionId"
        :node-id="nodeId"
        @update:model-value="update(setting.key, $event)"
      />
    </section>
    <section v-if="$slots.face" class="edit-column face">
      <slot name="face" />
    </section>
  </div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, ref, useSlots, watch } from 'vue'
import { FACE_SLOT, type StandardActionLayout } from '~~/packages/shared/types/action'
import type { ActionDescriptor } from '~~/packages/shared/types/node'
import ActionSettingControl from './settings/ActionSettingControl.vue'
import PluginElement from './PluginElement.vue'

/**
 * An action's settings, arranged by the action's layout, with the macro's face
 * in the `face` slot. The whole body of the macro editor, and, without a face,
 * of each action in a list of steps.
 */
const props = defineProps<{
  action?: ActionDescriptor
  /** The settings' values, by key. */
  modelValue: Record<string, unknown>
  /** The computer the action runs on. Absent: the local one. */
  nodeId?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, unknown>] }>()
const slots = useSlots()

/**
 * Edits still on their way back as `modelValue`. Two controls can change in one
 * tick (each picking its first option), and the second must not undo the first.
 */
let latest = props.modelValue
watch(
  () => props.modelValue,
  (value) => (latest = value),
  { flush: 'sync' },
)
function update(key: string, value: unknown) {
  latest = { ...latest, [key]: value }
  emit('update:modelValue', latest)
}

const settings = computed(() => props.action?.settings ?? [])
const customLayout = computed(() => {
  const layout = props.action?.layout
  return typeof layout === 'object' ? layout.element : undefined
})
const standardLayout = computed<StandardActionLayout>(() => {
  const layout = props.action?.layout
  // Nothing to put beside it.
  if (!settings.value.length || !slots.face) return 'single'
  return typeof layout === 'string' ? layout : 'two-column'
})

/** What the custom layout has no slot for. Everything is placed until its element is up and says otherwise. */
const unplaced = ref(new Set<string>())
const placed = computed(() => settings.value.filter((setting) => !unplaced.value.has(setting.key)))
const leftOver = computed(() => settings.value.filter((setting) => unplaced.value.has(setting.key)))

const host = ref<InstanceType<typeof PluginElement>>()
/** A layout may draw its slots only for some values, so they are looked up again whenever it redraws. */
const observer = import.meta.client ? new MutationObserver(findSlots) : undefined
function findSlots() {
  // Without a shadow root there are no slots, and children show where they are.
  const root = host.value?.element?.shadowRoot
  const names = root && new Set([...root.querySelectorAll('slot')].map((slot) => slot.name))
  const missing = names
    ? [...settings.value.map((setting) => setting.key), FACE_SLOT].filter((name) => !names.has(name))
    : []
  if (missing.length !== unplaced.value.size || missing.some((name) => !unplaced.value.has(name)))
    unplaced.value = new Set(missing)
}
watch(
  [customLayout, settings],
  async ([tag]) => {
    observer?.disconnect()
    unplaced.value = new Set()
    if (!tag) return
    await customElements.whenDefined(tag)
    await nextTick()
    const root = customLayout.value === tag ? host.value?.element?.shadowRoot : undefined
    if (root) observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['name'] })
    findSlots()
  },
  { immediate: true },
)
onBeforeUnmount(() => observer?.disconnect())
</script>

<style scoped>
.macro-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.5rem 2rem;
}

.macro-body--two-column {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.macro-body--sidebar {
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
}

@media (max-width: 640px) {
  .macro-body {
    grid-template-columns: minmax(0, 1fr);
  }
}

/*
 * The face's parts take places of their own: the macro and its colors beside
 * the action's settings, and the rest across the full width below.
 */
@media (min-width: 641px) {
  .macro-body--two-column {
    row-gap: 1rem;
  }
  .macro-body--two-column > .face,
  .macro-body--two-column > .face :deep(.face-block) {
    display: contents;
  }
  .macro-body--two-column > .face :deep(.face-sections) {
    grid-column: 1 / -1;
  }
}

.macro-body-custom {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.layout {
  height: auto;
}
</style>
