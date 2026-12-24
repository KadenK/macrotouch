<template>
  <Modal v-model="isOpen" title="Choose an Icon" :fixed-size="true">
    <template #search>
      <div class="tabs" role="tablist" aria-label="Kind of icon">
        <button
          v-for="item in TABS"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item.id"
          :class="['tab', { 'tab--active': tab === item.id }]"
          @click="showTab(item.id)"
        >
          {{ item.label }}
        </button>
      </div>
      <IconPickerSearch
        v-if="tab === IconSource.Library"
        :result-count="filteredIcons.length"
        @search="searchQuery = $event"
      />
    </template>

    <IconPickerGrid
      v-if="tab === IconSource.Library"
      :icons="filteredIcons"
      :empty-text="loadError || (icons.length ? 'No icons found' : 'Loading…')"
      @select="choose({ source: IconSource.Library, value: $event })"
    />

    <!-- Kept while another tab shows, so a crop in progress is not lost. -->
    <div v-show="tab === IconSource.Image" class="panel">
      <ImageCropper
        v-if="imageId"
        :key="imageId"
        ref="cropper"
        :image-id="imageId"
        :initial="initialCrop"
        :default-span="macro.span"
        :background-color="colorToHex(macro.backgroundColor)"
      />
      <button type="button" class="cancel-btn" :disabled="uploading" @click="fileInput?.click()">
        {{ uploading ? 'Uploading…' : imageId ? 'Replace Image' : 'Upload Image' }}
      </button>
      <input ref="fileInput" type="file" class="file-input" :accept="ACCEPT" @change="onFile" />
      <p v-if="error" class="upload-error" role="alert">{{ error }}</p>
    </div>

    <form v-if="tab === IconSource.Text" class="panel" @submit.prevent="done">
      <MacroPreview
        :macro="{ ...macro, icon: { source: IconSource.Text, value: text } }"
        :entry="entry"
        :max-width="240"
        :max-height="128"
        label
      />
      <input
        ref="textInput"
        v-model="text"
        type="text"
        class="text-input"
        :maxlength="ICON_TEXT_MAX"
        aria-label="Icon text"
        placeholder="Text"
      />
    </form>

    <!-- A library icon is chosen by clicking it. -->
    <template v-if="tab !== IconSource.Library" #footer>
      <div class="actions">
        <button type="button" class="cancel-btn" @click="isOpen = false">Cancel</button>
        <button type="button" class="save-btn" :disabled="!canFinish" @click="done">
          {{ cropper?.busy ? 'Saving…' : 'Done' }}
        </button>
      </div>
    </template>
  </Modal>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useIconData } from '~/composables/useIconData'
import { uploadMacroImage } from '~/composables/useMacroImage'
import MacroPreview from '~/components/macro/MacroPreview.vue'
import Modal from '~/components/ui/Modal.vue'
import {
  ICON_TEXT_MAX,
  IMAGE_LIMITS,
  IconSource,
  type Icon,
  type IconImage,
  type Macro,
} from '~~/packages/shared/types/macro'
import { colorToHex, type ActionStateEntry } from '~~/packages/shared/types'
import ImageCropper from './ImageCropper.vue'

/**
 * Chooses a macro's icon: one from the library, an uploaded image cropped for
 * the macro's shape, or a few letters of text (`CPU`). Opens on the kind the
 * macro has now.
 */
const props = defineProps<{
  /** The macro the icon is for. Its shape is what a new crop starts from. */
  macro: Macro
  /** The reading to draw it with. */
  entry?: ActionStateEntry
}>()
const emit = defineEmits<{ select: [icon: Icon] }>()
const isOpen = defineModel<boolean>({ required: true })

const TABS = [
  { id: IconSource.Library, label: 'Icon' },
  { id: IconSource.Image, label: 'Image' },
  { id: IconSource.Text, label: 'Text' },
] as const
const ACCEPT = IMAGE_LIMITS.mimeTypes.join(',')

const { loadIcons, loadError, searchIcons, icons } = useIconData()
const tab = ref<IconSource>(IconSource.Library)
const searchQuery = ref('')
const filteredIcons = computed(() => (searchQuery.value.trim() ? searchIcons(searchQuery.value) : icons.value))

const text = ref('')
const textInput = ref<HTMLInputElement | null>(null)

const fileInput = ref<HTMLInputElement | null>(null)
const cropper = ref<InstanceType<typeof ImageCropper> | null>(null)
/** The image being cropped, by its id on the master, and the crop it starts from. */
const imageId = ref('')
const initialCrop = ref<IconImage | undefined>()
const uploading = ref(false)
const error = ref('')

const canFinish = computed(() =>
  tab.value === IconSource.Text ? !!text.value.trim() : !!cropper.value?.ready && !uploading.value,
)

function showTab(next: IconSource) {
  tab.value = next
  // The search box starts empty each time it shows.
  searchQuery.value = ''
  if (next === IconSource.Library && !icons.value.length) loadIcons()
  if (next === IconSource.Text) void nextTick(() => textInput.value?.focus())
}

/** Counts openings, so an upload that ends after the picker closed is dropped. */
let opening = 0
watch(isOpen, (open) => {
  opening++
  if (!open) return
  const { source, value, image } = props.macro.icon
  text.value = source === IconSource.Text ? value : ''
  imageId.value = source === IconSource.Image ? value : ''
  initialCrop.value = source === IconSource.Image ? image : undefined
  uploading.value = false
  error.value = ''
  showTab(source)
})

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const started = opening
  error.value = ''
  uploading.value = true
  try {
    const uploaded = await uploadMacroImage(file)
    if (started !== opening) return
    imageId.value = uploaded.id
    initialCrop.value = undefined
  } catch (e) {
    if (started === opening) error.value = e instanceof Error ? e.message : 'The image could not be uploaded.'
  } finally {
    if (started === opening) uploading.value = false
  }
}

function choose(icon: Icon) {
  emit('select', icon)
  isOpen.value = false
}

async function done() {
  if (!canFinish.value) return
  if (tab.value === IconSource.Text) {
    choose({ source: IconSource.Text, value: text.value.trim().slice(0, ICON_TEXT_MAX) })
    return
  }
  const started = opening
  const id = imageId.value
  const image = await cropper.value?.confirm()
  if (image && started === opening) choose({ source: IconSource.Image, value: id, image })
}
</script>

<style scoped lang="postcss">
.tabs {
  display: flex;
  gap: var(--space-2);
  padding: 0 1rem;
  border-bottom: var(--border-width) solid var(--color-border);
}

.tab {
  padding: var(--space-2) var(--space-3);
  border: none;
  background: none;
  color: var(--color-text-subtle);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  box-shadow: inset 0 -2px 0 0 transparent;

  &:hover {
    color: var(--color-text-strong);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: -2px;
  }
}

.tab--active {
  color: var(--color-text-strong);
  box-shadow: inset 0 -2px 0 0 var(--color-primary);
}

.panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 1.5rem;
}

.file-input {
  display: none;
}

.upload-error {
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--text-sm);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 1rem;
}
</style>
