<template>
  <div class="form-group">
    <label for="face-slider-layout">Slider Layout</label>
    <select id="face-slider-layout" v-model="slider.layout" class="text-input">
      <option value="auto">Automatic</option>
      <option value="horizontal">Horizontal</option>
      <option value="vertical">Vertical</option>
      <option value="circular">Circular</option>
    </select>
  </div>
  <template v-if="slider.layout !== 'horizontal' && slider.layout !== 'vertical'">
    <div class="form-group">
      <label for="face-slider-icon">Circular Icon</label>
      <select id="face-slider-icon" v-model="slider.iconSlot" class="text-input">
        <option value="bottom">Bottom</option>
        <option value="center">Center</option>
      </select>
    </div>
    <div class="form-group">
      <label for="face-slider-value">Circular Value</label>
      <select id="face-slider-value" v-model="slider.valueSlot" class="text-input">
        <option value="none">Hidden</option>
        <option value="center">Center</option>
        <option value="bottom">Bottom</option>
      </select>
    </div>
  </template>
</template>

<script lang="ts" setup>
import { IconSource } from '~~/packages/shared/types'
import { sliderFaceSetting, type BaseFaceSettings, type FaceSettingProps } from '~/composables/useMacroFace'

/** The `slider` face setting: the layout. Saved as `faceSettings.slider`, with what the action says about itself. */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps>()
const faceSettings = defineModel<Record<string, unknown> | undefined>('faceSettings')
const base = defineModel<BaseFaceSettings>('base', { required: true })

// A macro newly pointed at this action starts with its icon (the editor mounts this fresh for each change of state).
if (props.state?.defaultIcon && props.macro.stateKind !== 'range' && base.value.icon.source === IconSource.Library)
  base.value = { ...base.value, icon: { source: IconSource.Library, value: props.state.defaultIcon } }

const { layout, iconSlot, valueSlot } = sliderFaceSetting(props.macro)
const slider = reactive({ layout, iconSlot, valueSlot })
// The action's own layout and mode are saved with it, since the remote has no catalog to ask.
watch(
  slider,
  () => {
    faceSettings.value = {
      ...faceSettings.value,
      slider: {
        layout: slider.layout,
        iconSlot: slider.iconSlot,
        valueSlot: slider.valueSlot,
        ...(props.state?.defaultLayout ? { defaultLayout: props.state.defaultLayout } : {}),
        ...(props.state?.readOnly ? { readOnly: true } : {}),
      },
    }
  },
  { deep: true, immediate: true },
)
</script>
