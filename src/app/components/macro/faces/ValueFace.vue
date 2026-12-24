<template>
  <div
    class="value-face"
    :style="{ backgroundColor: colorToHex(colors.backgroundColor), color: colorToHex(colors.iconColor) }"
    @click="mode === 'interact' && emit('trigger')"
  >
    <Icon v-if="placeholderIcon" :name="placeholderIcon" class="placeholder-icon" />
    <span v-else :class="['value', { 'value--idle': mode === 'interact' && isIdle(entry) }]" :style="{ fontSize }">
      {{ text }}
    </span>
    <FaceLabel v-if="showLabel" :name="macro.name" />
  </div>
</template>

<script lang="ts" setup>
import FaceLabel from './FaceLabel.vue'
import { normalizeIconValue } from '~/composables/useIconData'
import { colorToHex } from '~~/packages/shared/types'
import { isIdle, textFaceSetting, type MacroDisplayEmits, type MacroDisplayProps } from '~/composables/useMacroFace'

/**
 * The live value itself, filling the cell: a counter, a clock, a sensor
 * reading. A tap runs the macro. The editor shows the action's `preview`
 * reading, or else the macro's icon, faded.
 */
const props = defineProps<MacroDisplayProps>()
const emit = defineEmits<MacroDisplayEmits>()

const settings = computed(() => textFaceSetting(props.macro))
const colors = computed(() => ({
  iconColor: props.macro.iconColor,
  backgroundColor: props.macro.backgroundColor,
  ...(props.mode === 'interact' ? props.entry?.appearance : undefined),
}))
const value = computed(() => props.entry?.value)
/**
 * The editor, for an action with no `preview` reading: the macro's icon, faded,
 * rather than a dash that reads as broken.
 */
const placeholderIcon = computed(() =>
  props.mode === 'edit' && (value.value === undefined || value.value === null)
    ? props.macro.icon.source === 'LIBRARY'
      ? normalizeIconValue(props.macro.icon.value) || 'ic:baseline-text-fields'
      : 'ic:baseline-text-fields'
    : '',
)
const text = computed(() => {
  const v = value.value
  return `${settings.value.prefix}${v === undefined || v === null ? '–' : String(v)}${settings.value.suffix}`
})
/** With `auto`, as large as fits on one line. Text too long even for the smallest size ends in an ellipsis. */
const fontSize = computed(() => {
  const fixed = { small: '18cqmin', medium: '30cqmin', large: '45cqmin' } as const
  if (settings.value.size !== 'auto') return fixed[settings.value.size]
  // Bold digits are up to 0.6 as wide as they are high, so this leaves a little room at the sides.
  const byWidth = Math.round(170 / (text.value.length || 1))
  // Not the 45 of `large`: at that height, "16%" touches both edges of a square cell.
  return `clamp(11cqmin, ${byWidth}cqw, max(11cqmin, 40cqh))`
})
</script>

<style scoped lang="postcss">
.value-face {
  position: relative;
  container-type: size;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  overflow: hidden;
}

/* No reading on a remote: the dash, faded, like every face's idle placeholder. */
.value--idle {
  opacity: 0.4;
}

.placeholder-icon {
  width: 50%;
  height: 50%;
  opacity: 0.45;
}

.value {
  /* Otherwise the flex container lets it be as wide as its text, and it is cut off without an ellipsis. */
  min-width: 0;
  max-width: 100%;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
</style>
