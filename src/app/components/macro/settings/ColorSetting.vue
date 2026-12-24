<template>
  <ColorPairInput v-model:foreground="foreground" v-model:background="background" />
</template>

<script lang="ts" setup>
import ColorPairInput from '~/components/input/ColorPairInput.vue'
import { colorFromHex, colorToHex } from '~~/packages/shared/types'
import type { BaseFaceSettings, FaceSettingProps } from '~/composables/useMacroFace'

/** The `colors` face setting: the icon or text color, and the background. */
defineOptions({ inheritAttrs: false })
defineProps<FaceSettingProps>()
const base = defineModel<BaseFaceSettings>('base', { required: true })

const foreground = computed({
  get: () => colorToHex(base.value.iconColor),
  set: (hex) => (base.value = { ...base.value, iconColor: colorFromHex(hex) }),
})
const background = computed({
  get: () => colorToHex(base.value.backgroundColor),
  set: (hex) => (base.value = { ...base.value, backgroundColor: colorFromHex(hex) }),
})
</script>
