<template>
  <RangeGauge
    ref="gauge"
    class="slider-face"
    :class="{ 'slider-face--live': interactive }"
    :macro="macro"
    :value="shown"
    :layout="layout"
    :icon-slot="setting.iconSlot"
    :value-slot="setting.valueSlot"
    :show-label="showLabel"
    :text="text"
    :fill-color="fillColor"
    role="slider"
    :aria-orientation="layout === 'vertical' ? 'vertical' : 'horizontal'"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.round(shown * 100)"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
  />
</template>

<script lang="ts" setup>
import RangeGauge from './elements/RangeGauge.vue'
import { colorToHex } from '~~/packages/shared/types'
import { rangeText, rangeValue } from '~~/packages/shared/types/action'
import { colorLevels, levelColor } from '~~/packages/shared/types/plugin'
import {
  resolveRangeLayout,
  sliderFaceSetting,
  type MacroDisplayEmits,
  type MacroDisplayProps,
} from '~/composables/useMacroFace'

/**
 * A reading from 0 to 1 the user can set: a bar or a ring ({@link RangeGauge})
 * that runs the macro with the new value as it is dragged. The editor shows a
 * sample reading. The meter face is its read-only twin.
 */
const props = defineProps<MacroDisplayProps>()
const emit = defineEmits<MacroDisplayEmits>()

const setting = computed(() => sliderFaceSetting(props.macro))
const layout = computed(() => resolveRangeLayout(setting.value, props.macro.span, 'horizontal'))
const interactive = computed(() => props.mode === 'interact')

/** Bars and ring are drawn against this; the user's value wins while dragging and briefly after. */
const SAMPLE = 0.65
const HOLD_MS = 1200
const dragging = ref(false)
const local = ref(0)
const holdUntil = ref(0)
const now = ref(Date.now())
let holdTimer: ReturnType<typeof setTimeout> | undefined

const reading = computed(() => rangeValue(props.entry?.value) ?? (props.mode === 'edit' ? SAMPLE : 0))
const shown = computed(() => (dragging.value || now.value < holdUntil.value ? local.value : reading.value))
/** The reading's own text when chosen and given, but not while dragging, when it would lag behind. */
const text = computed(() =>
  setting.value.show === 'text' && shown.value === reading.value ? rangeText(props.entry?.value) : undefined,
)
const fillColor = computed(() => {
  const color = levelColor(colorLevels(props.macro), shown.value)
  return color ? colorToHex(color) : undefined
})

const gauge = ref<InstanceType<typeof RangeGauge>>()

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
  if (!interactive.value || !gauge.value) return
  gauge.value.root?.setPointerCapture(event.pointerId)
  dragging.value = true
  local.value = gauge.value.valueAt(event)
  send(local.value)
}

function onMove(event: PointerEvent) {
  if (!dragging.value || !gauge.value) return
  local.value = gauge.value.valueAt(event)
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
</script>

<style scoped>
.slider-face {
  /* Dragging must not scroll the remote. */
  touch-action: none;
}

.slider-face--live {
  cursor: pointer;
}
</style>
