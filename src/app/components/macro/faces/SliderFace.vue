<template>
  <div
    ref="root"
    class="slider-face"
    :class="[`slider-face--${layout}`, { 'slider-face--live': interactive, 'slider-face--labelled': showLabel }]"
    :style="{ backgroundColor: colorToHex(macro.backgroundColor), color: fg }"
    role="slider"
    :aria-orientation="layout === 'vertical' ? 'vertical' : 'horizontal'"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.round(shown * 100)"
    :aria-readonly="!interactive"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
  >
    <svg v-if="layout === 'circular'" class="ring" viewBox="0 0 100 100" aria-hidden="true">
      <path :d="arcPath(1)" class="track" />
      <path v-if="shown > 0" :d="arcPath(shown)" class="fill" />
    </svg>
    <!-- A rounded bar, like Google Home's: the fill grows from the icon's end. -->
    <div v-else ref="bar" class="bar">
      <div class="bar-fill" :style="barFillStyle" />
      <component :is="iconEl" v-bind="iconAttrs" :style="{ color: onFill ? colorToHex(macro.backgroundColor) : fg }" />
    </div>
    <!-- Ring only: the icon and the reading share the centre or the gap at the bottom, stacked if they meet. -->
    <template v-if="layout === 'circular'">
      <div
        v-for="slot in slots"
        :key="slot.name"
        class="slot"
        :class="[`slot--${slot.name}`, { 'slot--both': slot.icon && slot.value }]"
      >
        <component :is="iconEl" v-if="slot.icon" v-bind="iconAttrs" />
        <span v-if="slot.value" class="reading">{{ Math.round(shown * 100) }}%</span>
      </div>
    </template>
    <FaceLabel v-if="showLabel" :name="macro.name" class="label" :class="{ 'label--top': layout === 'vertical' }" />
  </div>
</template>

<script lang="ts" setup>
import FaceLabel from './FaceLabel.vue'
import { macroImageSrc } from '~/composables/useMacroImage'
import { normalizeIconValue } from '~/composables/useIconData'
import { colorToHex } from '~~/packages/shared/types'
import {
  resolveSliderLayout,
  sliderFaceSetting,
  type MacroDisplayEmits,
  type MacroDisplayProps,
} from '~/composables/useMacroFace'

/**
 * A reading from 0 to 1 drawn as a bar (horizontal or vertical) or a ring open
 * at the bottom, with the macro's icon at the start of the bar or in the ring's
 * gap. Dragging it runs the macro with the new value, unless it is display
 * only. The editor shows a sample reading.
 */
const props = defineProps<MacroDisplayProps>()
const emit = defineEmits<MacroDisplayEmits>()

const setting = computed(() => sliderFaceSetting(props.macro))
const layout = computed(() => resolveSliderLayout(setting.value, props.macro.span))
const interactive = computed(() => props.mode === 'interact' && !setting.value.readOnly)
const fg = computed(() => colorToHex(props.macro.iconColor))
const imageSrc = computed(() => macroImageSrc(props.macro.icon))
/** The macro's icon, as an image or a library icon, with the same class either way. */
const iconEl = computed(() => (imageSrc.value ? 'img' : resolveComponent('Icon')))
const iconAttrs = computed(() =>
  imageSrc.value
    ? { src: imageSrc.value, class: 'icon icon--image', draggable: false, alt: '' }
    : {
        name: props.macro.icon.source === 'LIBRARY' ? normalizeIconValue(props.macro.icon.value) : '',
        class: 'icon',
      },
)

/** Bars and ring are drawn against this; the user's value wins while dragging and briefly after. */
const SAMPLE = 0.65
const HOLD_MS = 1200
const dragging = ref(false)
const local = ref(0)
const holdUntil = ref(0)
const now = ref(Date.now())
let holdTimer: ReturnType<typeof setTimeout> | undefined

const reading = computed(() => {
  if (props.mode === 'edit') return SAMPLE
  const value = props.entry?.value
  return typeof value === 'number' ? clamp(value) : 0
})
const shown = computed(() => (dragging.value || now.value < holdUntil.value ? local.value : reading.value))

function clamp(value: number) {
  return Math.min(1, Math.max(0, value))
}

const root = ref<HTMLElement>()
const bar = ref<HTMLElement>()
const slots = computed(() =>
  (['center', 'bottom'] as const)
    .map((name) => ({
      name,
      icon: setting.value.iconSlot === name,
      value: setting.value.valueSlot === name,
    }))
    .filter((slot) => slot.icon || slot.value),
)
/** The icon sits on the fill once there is any, so it takes the background color to stay readable. */
const onFill = computed(() => shown.value > 0.12)

/** Where along the control a pointer is, 0 to 1. */
function valueAt(event: PointerEvent): number {
  const rect = (bar.value ?? root.value!).getBoundingClientRect()
  if (layout.value === 'horizontal') return clamp((event.clientX - rect.left) / rect.width)
  if (layout.value === 'vertical') return clamp(1 - (event.clientY - rect.top) / rect.height)
  // Ring: angle clockwise from the start of the arc, clamped to its ends across the gap.
  const dx = event.clientX - (rect.left + rect.width / 2)
  const dy = event.clientY - (rect.top + rect.height / 2)
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI // 0 = right, 90 = down
  const sweep = (((degrees - ARC_START) % 360) + 360) % 360
  if (sweep <= ARC_SWEEP) return sweep / ARC_SWEEP
  return sweep - ARC_SWEEP < (360 - ARC_SWEEP) / 2 ? 1 : 0
}

let lastSent = 0
let pending: ReturnType<typeof setTimeout> | undefined
const SEND_EVERY_MS = 80

/** Run the macro with the value, at most every {@link SEND_EVERY_MS} while dragging; `final` always sends. */
function send(value: number, final = false) {
  clearTimeout(pending)
  const wait = lastSent + SEND_EVERY_MS - Date.now()
  if (final || wait <= 0) {
    lastSent = Date.now()
    emit('trigger', value)
  } else {
    pending = setTimeout(() => send(value), wait)
  }
}

function onDown(event: PointerEvent) {
  if (!interactive.value) return
  root.value!.setPointerCapture(event.pointerId)
  dragging.value = true
  local.value = valueAt(event)
  send(local.value)
}

function onMove(event: PointerEvent) {
  if (!dragging.value) return
  local.value = valueAt(event)
  send(local.value)
}

function onUp() {
  if (!dragging.value) return
  dragging.value = false
  send(local.value, true)
  // Keep showing the dragged value until the reading catches up.
  now.value = Date.now()
  holdUntil.value = now.value + HOLD_MS
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => (now.value = Date.now()), HOLD_MS + 20)
}

onBeforeUnmount(() => {
  clearTimeout(pending)
  clearTimeout(holdTimer)
})

const barFillStyle = computed(() =>
  layout.value === 'vertical' ? { height: `${shown.value * 100}%` } : { width: `${shown.value * 100}%` },
)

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
.slider-face {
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
  /* Dragging must not scroll the remote. */
  touch-action: none;
}

.slider-face--live {
  cursor: pointer;
}

/* Room for the name, which sits at the bottom (the top, for a vertical bar, whose icon is at the bottom). */
.slider-face--horizontal.slider-face--labelled {
  padding-bottom: 1.6rem;
}

.slider-face--vertical.slider-face--labelled {
  padding-top: 1.6rem;
}

.bar {
  position: relative;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, currentcolor 20%, transparent);
}

.slider-face--horizontal .bar {
  width: 100%;
  height: min(100%, 4.5rem);
}

.slider-face--vertical .bar {
  width: min(100%, 4.5rem);
  height: 100%;
}

.bar-fill {
  position: absolute;
  background: currentcolor;
}

.slider-face--horizontal .bar-fill {
  inset: 0 auto 0 0;
}

.slider-face--vertical .bar-fill {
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

.icon--image {
  object-fit: contain;
  pointer-events: none;
  -webkit-user-drag: none;
}

/* In the bar, at its start. */
.slider-face--horizontal .icon {
  left: 1.1rem;
  top: 50%;
  translate: 0 -50%;
}

.slider-face--vertical .icon {
  bottom: 1.1rem;
  left: 50%;
  translate: -50% 0;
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
  font-size: 16cqmin;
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
  font-size: 13cqmin;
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
