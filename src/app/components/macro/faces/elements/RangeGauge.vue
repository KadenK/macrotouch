<template>
  <div
    ref="root"
    class="range-gauge"
    :class="[`range-gauge--${layout}`, { 'range-gauge--labelled': showLabel, 'range-gauge--idle': idle }]"
    :style="{ backgroundColor: colorToHex(macro.backgroundColor), color: fg }"
  >
    <svg v-if="layout === 'circular'" class="ring" viewBox="0 0 100 100" aria-hidden="true">
      <path :d="arcPath(1)" class="track" />
      <path v-if="value > 0" :d="arcPath(value)" class="fill" :style="fillColor ? { stroke: fillColor } : undefined" />
    </svg>
    <!-- A rounded bar, like Google Home's: the fill grows from the icon's end. -->
    <div v-else ref="bar" class="bar">
      <div class="bar-fill" :style="[barFillStyle, fillColor ? { background: fillColor } : {}]" />
      <MacroIcon
        v-if="iconSlot !== 'none'"
        :icon="macro.icon"
        class="icon"
        :class="{ 'icon--with-reading': valueSlot !== 'none' }"
        :style="{ color: onFill ? colorToHex(macro.backgroundColor) : fg }"
      />
      <!-- Twice: in the foreground, and over the fill in the background color, so it stays readable across both. -->
      <template v-if="valueSlot !== 'none'">
        <div
          v-for="part in ['base', 'fill']"
          :key="part"
          class="bar-reading"
          :class="{ 'bar-reading--with-icon': iconSlot !== 'none' }"
          :style="{
            '--chars': readingText.length,
            ...(part === 'fill' ? { color: colorToHex(macro.backgroundColor), clipPath: fillClip } : {}),
          }"
          :aria-hidden="part === 'fill' || undefined"
        >
          <span>{{ readingText }}</span>
        </div>
      </template>
    </div>
    <!-- Ring only: the icon and the reading share the centre or the gap at the bottom, stacked if they meet. -->
    <template v-if="layout === 'circular'">
      <div
        v-for="slot in slots"
        :key="slot.name"
        class="slot"
        :class="[`slot--${slot.name}`, { 'slot--both': slot.icon && slot.value }]"
      >
        <MacroIcon v-if="slot.icon" :icon="macro.icon" class="icon" />
        <span v-if="slot.value" class="reading" :style="{ '--fit': readingFit }">{{ readingText }}</span>
      </div>
    </template>
    <FaceLabel v-if="showLabel" :name="macro.name" class="label" :class="{ 'label--top': layout === 'vertical' }" />
  </div>
</template>

<script lang="ts" setup>
import FaceLabel from '../FaceLabel.vue'
import MacroIcon from './MacroIcon.vue'
import { colorToHex, type Macro } from '~~/packages/shared/types'
import type { SliderLayout } from '~~/packages/shared/types/action'
import type { RangeSlot } from '~/composables/useMacroFace'

/**
 * A reading from 0 to 1 drawn as a bar (horizontal or vertical) or a ring open
 * at the bottom, with the macro's icon (or its short text) at the start of the bar, or in the
 * ring's centre or gap beside the reading as a percentage. Draws only: the
 * slider face adds dragging on top (with {@link valueAt}), the meter face uses
 * it as is.
 */
const props = defineProps<{
  macro: Pick<Macro, 'name' | 'icon' | 'iconColor' | 'backgroundColor'>
  /** 0 to 1. */
  value: number
  layout: SliderLayout
  /** Where a ring puts the icon, if anywhere. A bar has it at its start, unless `none`. */
  iconSlot: RangeSlot
  /** Where a ring writes the reading, if anywhere. A bar has it at its end, unless `none`. */
  valueSlot: RangeSlot
  showLabel: boolean
  /** Written in place of the percentage, e.g. `15.9 GB`. */
  text?: string
  /** The fill's color, in place of the foreground's, e.g. from the `levels` face setting. */
  fillColor?: string
  /** No reading: drawn empty and faded, with a dash for the value, like every face's idle placeholder. */
  idle?: boolean
}>()

const fg = computed(() => colorToHex(props.macro.iconColor))

const root = ref<HTMLElement>()
const bar = ref<HTMLElement>()
const slots = computed(() =>
  (['center', 'bottom'] as const)
    .map((name) => ({ name, icon: props.iconSlot === name, value: props.valueSlot === name }))
    .filter((slot) => slot.icon || slot.value),
)
const readingText = computed(() => (props.idle ? '–' : (props.text ?? `${Math.round(props.value * 100)}%`)))
/** The part of a bar the fill covers. */
const fillClip = computed(() => {
  const rest = `${(1 - props.value) * 100}%`
  return props.layout === 'vertical' ? `inset(${rest} 0 0 0)` : `inset(0 ${rest} 0 0)`
})

/** The icon sits on the fill once there is any, so it takes the background color to stay readable. */
const onFill = computed(() => props.value > 0.12)

/** Longer text ("15.9 GB") is drawn smaller so it stays inside the ring; "100%" is the size it is drawn at. */
const readingFit = computed(() => Math.min(1, 5.5 / Math.max(1, (props.text ?? '').length)))

const barFillStyle = computed(() =>
  props.layout === 'vertical' ? { height: `${props.value * 100}%` } : { width: `${props.value * 100}%` },
)

function clamp(value: number) {
  return Math.min(1, Math.max(0, value))
}

/** Where along the gauge a pointer is, 0 to 1. */
function valueAt(event: PointerEvent): number {
  const rect = (bar.value ?? root.value!).getBoundingClientRect()
  if (props.layout === 'horizontal') return clamp((event.clientX - rect.left) / rect.width)
  if (props.layout === 'vertical') return clamp(1 - (event.clientY - rect.top) / rect.height)
  // Ring: angle clockwise from the start of the arc, clamped to its ends across the gap.
  const dx = event.clientX - (rect.left + rect.width / 2)
  const dy = event.clientY - (rect.top + rect.height / 2)
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI // 0 = right, 90 = down
  const sweep = (((degrees - ARC_START) % 360) + 360) % 360
  if (sweep <= ARC_SWEEP) return sweep / ARC_SWEEP
  return sweep - ARC_SWEEP < (360 - ARC_SWEEP) / 2 ? 1 : 0
}

defineExpose({ valueAt, root })

// Ring geometry: a 270° arc starting at the lower left, going clockwise to the lower right.
const ARC_START = 135
const ARC_SWEEP = 270
const RADIUS = 40
function arcPath(fraction: number): string {
  const point = (degrees: number) => {
    const radians = (degrees * Math.PI) / 180
    return `${(50 + RADIUS * Math.cos(radians)).toFixed(2)} ${(50 + RADIUS * Math.sin(radians)).toFixed(2)}`
  }
  const sweep = ARC_SWEEP * fraction
  return `M ${point(ARC_START)} A ${RADIUS} ${RADIUS} 0 ${sweep > 180 ? 1 : 0} 1 ${point(ARC_START + sweep)}`
}
</script>

<style scoped lang="postcss">
.range-gauge {
  position: relative;
  container-type: size;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0.5rem;
  border-radius: 8px;
  overflow: hidden;
  user-select: none;
}

.range-gauge--idle > :not(.label) {
  opacity: 0.4;
}

/* Room for the name, which sits at the bottom (the top, for a vertical bar, whose icon is at the bottom). */
.range-gauge--horizontal.range-gauge--labelled {
  padding-bottom: 1.6rem;
}

.range-gauge--vertical.range-gauge--labelled {
  padding-top: 1.6rem;
}

.bar {
  position: relative;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, currentcolor 20%, transparent);
}

.range-gauge--horizontal .bar {
  width: 100%;
  height: min(100%, 4.5rem);
}

.range-gauge--vertical .bar {
  width: min(100%, 4.5rem);
  height: 100%;
}

.bar-fill {
  position: absolute;
  background: currentcolor;
}

.range-gauge--horizontal .bar-fill {
  inset: 0 auto 0 0;
}

.range-gauge--vertical .bar-fill {
  inset: auto 0 0 0;
}

.ring {
  position: absolute;
  inset: 0.5rem;
  width: calc(100% - 1rem);
  height: calc(100% - 1rem);
  fill: none;
  stroke-width: 9;
  stroke-linecap: round;
}

.track {
  stroke: currentcolor;
  opacity: 0.2;
}

.fill {
  stroke: currentcolor;
}

.icon {
  position: absolute;
  width: 2rem;
  height: 2rem;
  font-size: 2rem;
}

/* In the bar, at its start. */
.range-gauge--horizontal .icon {
  left: 1.1rem;
  top: 50%;
  translate: 0 -50%;
}

.range-gauge--vertical .icon {
  bottom: 1.1rem;
  left: 50%;
  translate: -50% 0;
}

/* On a bar: at the end away from the icon, or in the middle without one. */
.bar-reading {
  position: absolute;
  inset: 0;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;

  & span {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
  }
}

.range-gauge--horizontal .bar-reading {
  font-size: min(1.75rem, calc((100cqw - 2rem) / (var(--chars) * 0.62)));
}

.range-gauge--vertical .bar-reading {
  font-size: min(1.25rem, calc((min(100cqw, 4.5rem) - 0.8rem) / (var(--chars) * 0.62)));
}

.range-gauge--horizontal .bar-reading--with-icon {
  font-size: min(1.5rem, calc((100cqw - 4.6rem) / (var(--chars) * 0.62)));

  & span {
    left: auto;
    right: 1.1rem;
    translate: 0 -50%;
  }
}

.range-gauge--vertical .bar-reading--with-icon span {
  top: 1.1rem;
  translate: -50% 0;
}

/* A bar about as long as it is thick has no room for both side by side, so they stack. */
@container (max-aspect-ratio: 8 / 5) {
  .range-gauge--horizontal .icon--with-reading {
    left: 50%;
    top: 33%;
    translate: -50% -50%;
  }

  .range-gauge--horizontal .bar-reading--with-icon {
    font-size: min(1.1rem, calc((100cqw - 2.5rem) / (var(--chars) * 0.62)));

    & span {
      right: auto;
      left: 50%;
      top: 72%;
      translate: -50% -50%;
    }
  }
}

/* Ring: the icon and reading sit in the centre or in the gap at the bottom. */
.slot {
  position: absolute;
  left: 50%;
  translate: -50% -50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1cqmin;
  pointer-events: none;
}

.slot--center {
  top: 50%;
}

.slot--bottom {
  top: 76%;
}

.slot .icon {
  position: static;
  translate: none;
  width: 28cqmin;
  height: 28cqmin;
  font-size: 28cqmin;
}

.reading {
  font-size: calc(16cqmin * var(--fit, 1));
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.slot--both .icon {
  width: 22cqmin;
  height: 22cqmin;
  font-size: 22cqmin;
}

.slot--both .reading {
  font-size: calc(13cqmin * var(--fit, 1));
}

.label {
  color: currentcolor;
}

.label--top {
  top: 0;
  bottom: auto;
  padding: 0.4rem 0.5rem 0;
}
</style>
