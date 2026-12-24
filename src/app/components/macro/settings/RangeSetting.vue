<template>
  <div class="form-group">
    <label :for="`face-${setting}-contents`">{{ circular ? 'In the Ring' : 'On the Bar' }}</label>
    <select :id="`face-${setting}-contents`" v-model="contents" class="text-input">
      <option v-for="option in options" :key="option.id" :value="option.id">{{ option.label }}</option>
    </select>
  </div>
  <div v-if="state?.readingText && look.valueSlot !== 'none'" class="form-group">
    <label :for="`face-${setting}-show`">Number As</label>
    <select :id="`face-${setting}-show`" v-model="show" class="text-input">
      <option value="percent">Percent{{ example(percentExample) }}</option>
      <option value="text">Amount{{ example(rangeText(state.preview)) }}</option>
    </select>
  </div>
</template>

<script lang="ts" setup>
import { rangeText, rangeValue } from '~~/packages/shared/types/action'
import {
  rangeLook,
  type FaceSettingProps,
  type RangeContents,
  type RangeFaceSetting,
  type RangeSlot,
} from '~/composables/useMacroFace'

/**
 * The `slider` and `meter` face settings: what the ring or bar shows, and (for
 * an action whose readings carry text) whether it writes the percentage or that
 * text. Each style keeps its own, under `faceSettings.slider.styles` or
 * `faceSettings.meter.styles`.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps & { setting: 'slider' | 'meter' }>()
const faceSettings = defineModel<Record<string, unknown> | undefined>('faceSettings')

const look = computed(() => rangeLook(props.setting, { ...props.macro, faceSettings: faceSettings.value }, props.state))
const circular = computed(() => look.value.style === 'circular')

interface Contents {
  id: string
  label: string
  valueSlot: RangeSlot
  iconSlot: RangeSlot
}
const BAR: Contents[] = [
  { id: 'both', label: 'Icon and number', valueSlot: 'center', iconSlot: 'bottom' },
  { id: 'number', label: 'Number only', valueSlot: 'center', iconSlot: 'none' },
  { id: 'icon', label: 'Icon only', valueSlot: 'none', iconSlot: 'bottom' },
]
const RING: Contents[] = [
  { id: 'number-icon', label: 'Number, icon below', valueSlot: 'center', iconSlot: 'bottom' },
  { id: 'icon-number', label: 'Icon, number below', valueSlot: 'bottom', iconSlot: 'center' },
  { id: 'number', label: 'Number only', valueSlot: 'center', iconSlot: 'none' },
  { id: 'icon', label: 'Icon only', valueSlot: 'none', iconSlot: 'center' },
  { id: 'icon-below', label: 'Icon only, below', valueSlot: 'none', iconSlot: 'bottom' },
]
/** Arrangements a macro may have from before, offered only to the one that has it. */
const OLDER_RING: Contents[] = [
  { id: 'center', label: 'Both in the middle', valueSlot: 'center', iconSlot: 'center' },
  { id: 'bottom', label: 'Both below', valueSlot: 'bottom', iconSlot: 'bottom' },
  { id: 'number-below', label: 'Number below', valueSlot: 'bottom', iconSlot: 'none' },
]
const isCurrent = (item: Contents) =>
  circular.value
    ? item.valueSlot === look.value.valueSlot && item.iconSlot === look.value.iconSlot
    : // On a bar only whether each shows matters.
      (item.valueSlot === 'none') === (look.value.valueSlot === 'none') &&
      (item.iconSlot === 'none') === (look.value.iconSlot === 'none')
const options = computed(() => (circular.value ? [...RING, ...OLDER_RING.filter(isCurrent)] : BAR))
const contents = computed({
  get: () => options.value.find(isCurrent)?.id,
  set: (id) => {
    const chosen = options.value.find((item) => item.id === id)
    if (chosen) save({ valueSlot: chosen.valueSlot, iconSlot: chosen.iconSlot })
  },
})

const show = computed({ get: () => look.value.show, set: (value) => save({ show: value }) })

const example = (text: string | undefined) => (text ? ` (${text})` : '')
const percentExample = computed(() => {
  const value = rangeValue(props.state?.preview)
  return value === undefined || value === null ? undefined : `${Math.round(value * 100)}%`
})

/** Saves what the current style shows, with what a remote needs from the action's state, as it has no catalog. */
function save(change: Partial<RangeContents> = {}) {
  const { style, iconSlot, valueSlot, show } = look.value
  const {
    defaultLayout: _layout,
    tap: _tap,
    ...saved
  } = (faceSettings.value?.[props.setting] ?? {}) as RangeFaceSetting
  // `show` only where there is text to show, so a stat without any (CPU) never pins the choice for one with it (RAM).
  const contents = { iconSlot, valueSlot, ...(props.state?.readingText ? { show } : {}), ...change }
  faceSettings.value = {
    ...faceSettings.value,
    [props.setting]: {
      ...saved,
      ...(props.state?.defaultLayout ? { defaultLayout: props.state.defaultLayout } : {}),
      ...(props.state?.readOnly ? { tap: true } : {}),
      styles: { ...saved.styles, [style]: contents },
    } satisfies RangeFaceSetting,
  }
}
watch(
  () => look.value.style,
  () => save(),
  { immediate: true },
)
</script>
