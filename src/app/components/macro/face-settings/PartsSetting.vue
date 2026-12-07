<template>
  <fieldset v-if="parts?.length" class="form-group parts">
    <legend>Show</legend>
    <label v-for="part in parts" :key="part.id" class="check">
      <input
        type="checkbox"
        :checked="shown.has(part.id)"
        :disabled="shown.size === 1 && shown.has(part.id)"
        @change="toggle(part.id, ($event.target as HTMLInputElement).checked)"
      />
      {{ part.label }}
    </label>
  </fieldset>
</template>

<script lang="ts" setup>
import { shownFaceParts } from '~~/packages/shared/types/plugin'
import type { FaceSettingProps } from '~/composables/useMacroFace'

/**
 * The `parts` face setting: a checkbox per part the face declares, all on by
 * default. The last one left on can't be turned off, so the face never ends up
 * empty. Saved as `faceSettings.parts`, with `false` for each part left out.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps>()
const faceSettings = defineModel<Record<string, unknown> | undefined>('faceSettings')

const shown = ref(shownFaceParts(props.macro, props.parts ?? []))

function toggle(id: string, on: boolean) {
  const next = new Set(shown.value)
  if (on) next.add(id)
  else next.delete(id)
  shown.value = next
  const off = Object.fromEntries(
    (props.parts ?? []).filter((part) => !next.has(part.id)).map((part) => [part.id, false]),
  )
  faceSettings.value = { ...faceSettings.value, parts: off }
}
</script>

<style scoped lang="postcss">
.parts {
  border: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.parts legend {
  padding: 0;
  margin-bottom: var(--space-2);
}

.check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
