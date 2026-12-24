<template>
  <div class="form-group">
    <label for="face-idle-mode">{{ label }}</label>
    <select id="face-idle-mode" v-model="idle.mode" class="text-input">
      <option value="show">{{ media ? 'Show placeholder' : 'Show dash' }}</option>
      <option value="hide">Hide</option>
    </select>
  </div>
</template>

<script lang="ts" setup>
import { idleFaceSetting, type FaceSettingProps } from '~/composables/useMacroFace'

/**
 * The `idle` face setting: what the macro shows while its action has no
 * reading. Saved as `faceSettings.idle`. Any face can list it.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps>()
const faceSettings = defineModel<Record<string, unknown> | undefined>('faceSettings')

const media = computed(() => (props.state?.kind ?? props.macro.stateKind) === 'media')
const label = computed(() => (media.value ? 'When Nothing Is Playing' : 'If Unavailable'))
const idle = reactive(idleFaceSetting(props.macro))
watch(idle, () => (faceSettings.value = { ...faceSettings.value, idle: { ...idle } }), { deep: true })
</script>
