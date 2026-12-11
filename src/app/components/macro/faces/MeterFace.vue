<template>
  <RangeGauge
    :macro="macro"
    :value="reading"
    :layout="layout"
    :icon-slot="setting.iconSlot"
    :value-slot="setting.valueSlot"
    :show-label="showLabel"
    :idle="idle"
    :text="text"
    :fill-color="fillColor"
    role="meter"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="idle ? undefined : Math.round(reading * 100)"
  />
</template>

<script lang="ts" setup>
import RangeGauge from './elements/RangeGauge.vue'
import { colorToHex } from '~~/packages/shared/types'
import { rangeText, rangeValue } from '~~/packages/shared/types/action'
import { colorLevels, levelColor } from '~~/packages/shared/types/plugin'
import { isIdle, meterFaceSetting, resolveRangeLayout, type MacroDisplayProps } from '~/composables/useMacroFace'

/**
 * A reading from 0 to 1 to look at, not set, such as CPU load: a ring (or a
 * bar) with the macro's icon and the reading as a percentage. Display only: a
 * tap does nothing, since running a settable action (volume) without a value
 * would fail. The editor shows the action's `preview` reading, else a sample.
 * The slider face is its settable twin.
 */
const props = defineProps<MacroDisplayProps>()

const setting = computed(() => meterFaceSetting(props.macro))
const layout = computed(() => resolveRangeLayout(setting.value, props.macro.span, 'circular'))

const SAMPLE = 0.65
const idle = computed(() => props.mode === 'interact' && isIdle(props.entry))
const reading = computed(() => rangeValue(props.entry?.value) ?? (props.mode === 'edit' ? SAMPLE : 0))
/** The reading's own text (`15.9 GB`) when the user chose it and the action gives one; else the percentage. */
const text = computed(() => (setting.value.show === 'text' ? rangeText(props.entry?.value) : undefined))
/** The fill's color from the `levels` face setting, past a level. */
const fillColor = computed(() => {
  const color = levelColor(colorLevels(props.macro), reading.value)
  return color && !idle.value ? colorToHex(color) : undefined
})
</script>
