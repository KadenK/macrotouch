<template>
  <!-- Drawn at a button's size and scaled down, so everything on it keeps its proportions. -->
  <span class="macro-preview" :style="{ width: `${size.width * scale}px`, height: `${size.height * scale}px` }">
    <span
      class="stage"
      :style="{ width: `${size.width}px`, height: `${size.height}px`, transform: `scale(${scale})` }"
      inert
    >
      <component
        :is="face.display"
        :macro="macro"
        mode="edit"
        :entry="entry"
        :show-label="label && store.settings.showRemoteLabels"
      />
    </span>
  </span>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { useMacroStore } from '~/stores/macro'
import { useMacroFace } from '~/composables/useMacroFace'
import type { ActionStateEntry, Macro } from '~~/packages/shared/types'

/**
 * A small picture of a macro as its button looks: drawn by its own face, a
 * plugin's included, square, wide or tall as it is. For showing a macro, or one that is
 * still being edited, anywhere in the editor.
 */
const props = withDefaults(
  defineProps<{
    macro: Macro
    /** The reading to draw it with, usually `previewEntry(state)`. */
    entry?: ActionStateEntry
    /** The most room it may take, in px. */
    maxWidth: number
    maxHeight: number
    /** Draw the macro's name where devices would. */
    label?: boolean
  }>(),
  { entry: undefined, label: false },
)
const store = useMacroStore()

/** About a grid cell on a device. */
const CELL = 120
const face = computed(() => useMacroFace(props.macro.face, props.macro.stateKind))
/** How tall or wide it may get. Past this a long button's true shape would leave its icon too small to see. */
const TALLEST = 2 / 3
const WIDEST = 2
/** One cell along the shorter side however large the macro is, so its icon and text stay readable when scaled. */
const size = computed(() => {
  const { rows, columns } = props.macro.span ?? { rows: 1, columns: 1 }
  const ratio = Math.min(WIDEST, Math.max(TALLEST, columns / rows))
  return { width: CELL * Math.max(1, ratio), height: CELL * Math.max(1, 1 / ratio) }
})
const scale = computed(() => Math.min(props.maxWidth / size.value.width, props.maxHeight / size.value.height))
</script>

<style scoped>
.macro-preview {
  display: block;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 8px;
  /* Shows where it ends when its background matches the page. */
  box-shadow: 0 0 0 1px var(--color-input-border);
}

.stage {
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: 0 0;
  pointer-events: none;
}
</style>
