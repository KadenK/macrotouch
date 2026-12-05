<template>
  <div
    class="value-face"
    :style="{ backgroundColor: colorToHex(colors.backgroundColor), color: colorToHex(colors.iconColor) }"
    @click="mode === 'interact' && emit('trigger')"
  >
    <span class="value" :style="{ fontSize }">{{ text }}</span>
    <FaceLabel v-if="showLabel" :name="macro.name" />
  </div>
</template>

<script lang="ts" setup>
import FaceLabel from './FaceLabel.vue'
import { colorToHex } from '~~/packages/shared/types'
import { textFaceSetting, type MacroDisplayEmits, type MacroDisplayProps } from '~/composables/useMacroFace'

/**
 * The live value itself, filling the cell: a counter, a clock, a sensor
 * reading. A tap runs the macro. The editor shows a dash in place of the value.
 */
const props = defineProps<MacroDisplayProps>()
const emit = defineEmits<MacroDisplayEmits>()

const settings = computed(() => textFaceSetting(props.macro))
const colors = computed(() => ({
  iconColor: props.macro.iconColor,
  backgroundColor: props.macro.backgroundColor,
  ...(props.mode === 'interact' ? props.entry?.appearance : undefined),
}))
const text = computed(() => {
  const value = props.mode === 'interact' ? props.entry?.value : undefined
  return `${settings.value.prefix}${value === undefined || value === null ? '–' : String(value)}${settings.value.suffix}`
})
/**
 * `auto` shrinks longer text so it still fits on one line, down to a floor.
 * Past that the value is ellipsised instead of shrinking away to nothing — a
 * track name (`core-media/nowPlaying`) is what usually reaches it.
 */
const fontSize = computed(() => {
  const fixed = { small: '18cqmin', medium: '30cqmin', large: '45cqmin' } as const
  if (settings.value.size !== 'auto') return fixed[settings.value.size]
  // The height cap sits under 45 because a short value is bound by width, not
  // height: three bold characters with a wide glyph ("16%") measure almost
  // exactly one cell across at 45cqh, which is the overflow this is meant to
  // avoid. The width term stays the one that binds for anything longer.
  return `max(11cqmin, min(40cqh, ${Math.round(170 / Math.max(text.value.length, 1))}cqw))`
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

.value {
  /* A flex item will not shrink below its own text without this, so without it
     the ellipsis never engages and a long value is cut off by the cell edge.
     No horizontal padding: nothing sets `box-sizing` globally, so padding would
     add outside `max-width` and push a value that fits into being ellipsised. */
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
