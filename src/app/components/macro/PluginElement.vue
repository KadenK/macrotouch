<template>
  <component :is="tag" v-bind="$attrs" ref="element" class="plugin-element" @trigger="trigger" @change="change"
    ><slot
  /></component>
  <p v-if="missing" role="alert">The plugin's UI does not define {{ tag }}.</p>
</template>
<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ tag: string; properties: Record<string, unknown> }>()
const emit = defineEmits<{ trigger: [value: unknown]; change: [value: unknown] }>()
const element = ref<HTMLElement>()
defineExpose({ element })
let ready = false
function assign() {
  if (ready && element.value) Object.assign(element.value, props.properties)
}
/** It never came, which would otherwise only look empty. A face or power behavior is reported when its plugin loads. */
const missing = ref(false)
const MISSING_MS = 5000

onMounted(async () => {
  const timer = setTimeout(() => (missing.value = true), MISSING_MS)
  await customElements.whenDefined(props.tag)
  clearTimeout(timer)
  missing.value = false
  ready = true
  assign()
})
watch(() => props.properties, assign, { deep: true, flush: 'post' })
function trigger(event: Event) {
  emit('trigger', (event as CustomEvent).detail)
}
function change(event: Event) {
  emit('change', (event as CustomEvent).detail)
}
</script>
<style scoped>
.plugin-element {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
