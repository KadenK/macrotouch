<template>
  <div class="color-pair">
    <span class="color">
      <ColorInput v-model="foreground" small label="Foreground color" />
      Foreground
    </span>
    <span class="color">
      <ColorInput v-model="background" small label="Background color" />
      Background
    </span>
  </div>
</template>

<script lang="ts" setup>
import ColorInput from '~/components/input/colorInput.vue'

/** A foreground and a background color, one above the other. */
const foreground = defineModel<string>('foreground', { required: true })
const background = defineModel<string>('background', { required: true })
</script>

<style scoped>
.color-pair {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.5rem;
}

.color {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--color-text-label);
  font-size: var(--text-sm);
}
</style>
