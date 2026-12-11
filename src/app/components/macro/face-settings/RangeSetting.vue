<template>
  <div class="form-group">
    <label :for="`face-${setting}-layout`">Layout</label>
    <select :id="`face-${setting}-layout`" v-model="range.layout" class="text-input">
      <option value="auto">Automatic</option>
      <option value="horizontal">Horizontal</option>
      <option value="vertical">Vertical</option>
      <option value="circular">Circular</option>
    </select>
  </div>
  <template v-if="circular">
    <div class="form-group">
      <label :for="`face-${setting}-icon`">Icon Position</label>
      <select :id="`face-${setting}-icon`" v-model="range.iconSlot" class="text-input">
        <option value="bottom">Bottom</option>
        <option value="center">Center</option>
      </select>
    </div>
    <div class="form-group">
      <label :for="`face-${setting}-value`">Value Position</label>
      <select :id="`face-${setting}-value`" v-model="range.valueSlot" class="text-input">
        <option value="none">Hidden</option>
        <option value="center">Center</option>
        <option value="bottom">Bottom</option>
      </select>
    </div>
    <div v-if="state?.readingText && range.valueSlot !== 'none'" class="form-group">
      <label :for="`face-${setting}-show`">Value Shows</label>
      <select :id="`face-${setting}-show`" v-model="range.show" class="text-input">
        <option value="percent">Percentage</option>
        <option value="text">Reading (e.g. 15.9 GB)</option>
      </select>
    </div>
  </template>
</template>

<script lang="ts" setup>
import {
  meterFaceSetting,
  resolveRangeLayout,
  sliderFaceSetting,
  type FaceSettingProps,
} from '~/composables/useMacroFace'

/**
 * The `slider` and `meter` face settings: the layout, where a ring puts the
 * icon and the reading, and (for an action whose readings carry text) whether
 * it writes the percentage or that text. Saved as `faceSettings.slider` or
 * `faceSettings.meter`, with the action's own default layout.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps & { setting: 'slider' | 'meter' }>()
const faceSettings = defineModel<Record<string, unknown> | undefined>('faceSettings')

const { layout, iconSlot, valueSlot, show } = (props.setting === 'meter' ? meterFaceSetting : sliderFaceSetting)(
  props.macro,
)
// An action whose readings carry text starts on that text, unless the user chose the percentage.
const savedShow = (faceSettings.value?.[props.setting] as { show?: unknown } | undefined)?.show
const range = reactive({
  layout,
  iconSlot,
  valueSlot,
  show: props.state?.readingText && savedShow === undefined ? ('text' as const) : show,
})
/** The ring's options apply when it would be drawn as one, `auto` on a square cell included. */
const circular = computed(
  () =>
    resolveRangeLayout(
      { ...range, ...(props.state?.defaultLayout ? { defaultLayout: props.state.defaultLayout } : {}) },
      props.macro.span,
      props.setting === 'meter' ? 'circular' : 'horizontal',
    ) === 'circular',
)
// The action's own layout is saved with it, since the remote has no catalog to ask.
watch(
  range,
  () => {
    faceSettings.value = {
      ...faceSettings.value,
      [props.setting]: {
        ...range,
        // Only saved where there is text to show, so a stat without any (CPU) never pins the choice for one with it (RAM).
        show: props.state?.readingText ? range.show : undefined,
        ...(props.state?.defaultLayout ? { defaultLayout: props.state.defaultLayout } : {}),
      },
    }
  },
  { deep: true, immediate: true },
)
</script>
