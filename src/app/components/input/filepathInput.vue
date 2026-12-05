<template>
  <div class="filepath-input">
    <div class="input-wrapper">
      <input
        :id="inputId"
        type="text"
        :value="modelValue"
        class="input-field"
        placeholder="Paste a file or folder path"
        @input="onInput"
      />
      <template v-if="canBrowse">
        <button type="button" class="browse-button" @click="browse('file')">File</button>
        <button type="button" class="browse-button" @click="browse('folder')">Folder</button>
      </template>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue'

type PathKind = 'file' | 'folder'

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

// Browsers only give file names.
const canBrowse = ref(false)

const electronAPI = () =>
  (window as any).electronAPI as { selectPath?: (kind: PathKind) => Promise<string | null> } | undefined

onMounted(() => {
  canBrowse.value = typeof electronAPI()?.selectPath === 'function'
})

const updateValue = (value: string) => {
  emit('update:modelValue', value)
}

const onInput = (event: Event) => {
  const target = event.target as HTMLInputElement
  updateValue(target.value)
}

const browse = async (kind: PathKind) => {
  try {
    const selected = await electronAPI()?.selectPath?.(kind)
    if (selected) updateValue(selected)
  } catch (err) {
    console.warn('FilepathInput: selectPath failed', err)
  }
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

.input-field {
  flex: 1;
  padding: 0.5rem;
  border: var(--border-width, 1px) solid var(--v-border-color, #ccc);
  border-radius: 4px;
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
