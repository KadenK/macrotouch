<template>
  <!-- On click rather than on touch, so the tap that shows the screen is over before a macro is under it. -->
  <div v-if="!shown" class="blank" @click="show"></div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

/** Covers the page in black. A tap uncovers it until it has been left alone for a while. */
const SHOW_MS = 30_000

const shown = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

function show() {
  shown.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (shown.value = false), SHOW_MS)
}
const onTouch = () => {
  if (shown.value) show()
}

onMounted(() => document.addEventListener('pointerdown', onTouch, { capture: true }))
onBeforeUnmount(() => {
  clearTimeout(timer)
  document.removeEventListener('pointerdown', onTouch, { capture: true })
})
</script>

<style scoped>
.blank {
  position: absolute;
  inset: 0;
  background: #000;
  cursor: none;
  pointer-events: auto;
}
</style>
