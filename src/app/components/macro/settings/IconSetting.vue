<template>
  <IconInput v-model="icon" :macro="macro" :entry="previewEntry(state)" />
</template>

<script lang="ts" setup>
import IconInput from '~/components/input/iconInput.vue'
import { previewEntry, type BaseFaceSettings, type FaceSettingProps } from '~/composables/useMacroFace'

/** The `icon` face setting: the macro's one icon, on a picture of the macro. */
defineOptions({ inheritAttrs: false })
defineProps<FaceSettingProps>()
const base = defineModel<BaseFaceSettings>('base', { required: true })

const icon = computed({
  get: () => base.value.icon,
  set: (value) => (base.value = { ...base.value, icon: value }),
})
</script>
