<template>
  <div class="filepath-input">
    <div class="input-wrapper">
      <input
        :id="inputId"
        type="text"
        :value="modelValue"
        class="text-input"
        placeholder="Paste a file or folder path"
        @input="onInput"
      />
      <template v-if="desktopApp">
        <button type="button" class="browse-button" @click="browse('file')">File</button>
        <button type="button" class="browse-button" @click="browse('folder')">Folder</button>
      </template>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'

const props = defineProps({
  modelValue: {
    type: String,
    default: '',
  },
  id: {
    type: String,
    default: '',
  },
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
}>()

const inputId = computed(() => props.id)

// Only the desktop app can tell where a file is. A browser gives its name and contents.
const desktopApp = window.electronAPI

const updateValue = (value: string) => {
  emit('update:modelValue', value)
}

const onInput = (event: Event) => {
  const target = event.target as HTMLInputElement
  updateValue(target.value)
}

const browse = async (kind: 'file' | 'folder') => {
  const chosen = await desktopApp?.selectPath(kind)
  if (chosen) updateValue(chosen)
}
</script>

<style lang="postcss" scoped>
.filepath-input {
  width: 100%;
}

.input-wrapper {
  display: flex;
  gap: 0.5rem;
  width: 100%;
}

.text-input {
  flex: 1;
  min-width: 0;
}

.browse-button {
  flex-shrink: 0;
  padding: 0.5rem 0.9rem;
  border: var(--border-width, 1px) solid var(--v-border-color, #ccc);
  border-radius: 4px;
  background: var(--v-btn-background, #f7f7f7);
  cursor: pointer;
}

.browse-button:hover {
  background: var(--v-btn-background-hover, #ececec);
}
</style>
