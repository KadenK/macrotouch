<template>
  <button type="button" class="icon-input" :aria-label="label" :title="label" @click="isPickerOpen = true">
    <MacroPreview :macro="shown" :entry="entry" :max-width="maxWidth" :max-height="maxHeight" label />
    <span class="badge"><Icon name="ic:baseline-edit" /></span>
  </button>

  <IconPickerModal v-model="isPickerOpen" :macro="shown" :entry="entry" @select="icon = $event" />
</template>

<script lang="ts" setup>
import IconPickerModal from '~/components/iconPicker/IconPickerModal.vue'
import MacroPreview from '~/components/macro/MacroPreview.vue'
import type { ActionStateEntry, Macro } from '~~/packages/shared/types'
import type { Icon as MacroIconValue } from '~~/packages/shared/types/macro'

/** A macro's icon, shown on the macro itself. Clicking it opens the picker for a library icon, an image or text. */
const props = withDefaults(
  defineProps<{
    /** The macro as it looks now. */
    macro: Macro
    /** The reading to draw it with. */
    entry?: ActionStateEntry
    label?: string
    /** The most room the picture may take, in px. */
    maxWidth?: number
    maxHeight?: number
  }>(),
  { entry: undefined, label: 'Change icon', maxWidth: 160, maxHeight: 80 },
)
const icon = defineModel<MacroIconValue>({ required: true })
const isPickerOpen = ref(false)
const shown = computed<Macro>(() => ({ ...props.macro, icon: icon.value }))
</script>

<style scoped lang="postcss">
.icon-input {
  position: relative;
  flex-shrink: 0;
  align-self: flex-start;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: none;
  cursor: pointer;

  &:hover {
    box-shadow: 0 0 0 1px var(--color-primary);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}

/* Says the picture is a button, whatever it shows. */
.badge {
  position: absolute;
  right: -6px;
  bottom: -6px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  border: var(--border-width) solid var(--color-input-border);
  border-radius: 50%;
  background: var(--color-surface);
  color: var(--color-text-subtle);
  font-size: 12px;
}
</style>
