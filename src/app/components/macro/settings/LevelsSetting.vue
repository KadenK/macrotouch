<template>
  <div class="levels" role="group" aria-label="Change color when">
    <span class="form-label">Change Color When</span>
    <div v-if="levels.length" class="level-rows">
      <div v-for="(level, i) in levels" :key="i" class="level-row">
        <select
          class="text-input direction"
          :value="level.below ? 'below' : 'above'"
          :aria-label="`Level ${i + 1} direction`"
          @change="update(i, { below: ($event.target as HTMLSelectElement).value === 'below' })"
        >
          <option value="above">Above</option>
          <option value="below">Below</option>
        </select>
        <span class="percent">
          <input
            type="number"
            class="text-input"
            min="0"
            max="100"
            :value="Math.round(level.at * 100)"
            :aria-label="`Level ${i + 1} percentage`"
            @change="setPercent(i, ($event.target as HTMLInputElement).valueAsNumber)"
          />
          %
        </span>
        <ColorInput
          small
          :label="`Level ${i + 1} color`"
          :model-value="colorToHex(level.color)"
          @update:model-value="update(i, { color: colorFromHex($event) })"
        />
        <IconButton
          icon="ic:baseline-close"
          :icon-size="16"
          :size="24"
          :aria-label="`Remove level ${i + 1}`"
          @click="remove(i)"
        />
      </div>
    </div>
    <p v-else class="empty">It always has the foreground color.</p>
    <button type="button" class="small-btn" @click="add">Add Color</button>
  </div>
</template>

<script lang="ts" setup>
import ColorInput from '~/components/input/colorInput.vue'
import IconButton from '~/components/ui/IconButton.vue'
import { colorFromHex, colorToHex } from '~~/packages/shared/types'
import type { ColorLevel, ColorLevelsSetting } from '~~/packages/shared/types/plugin'
import { startingLevels, type FaceSettingProps } from '~/composables/useMacroFace'

/**
 * The `levels` face setting: colors a range's fill takes past set points,
 * such as yellow from 75% and red from 90%. Saved as `faceSettings.levels`.
 * Until the user changes them they are the action's `defaultLevels`, so a
 * macro switched to another stat takes that stat's.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps>()
const faceSettings = defineModel<Record<string, unknown> | undefined>('faceSettings')

const starting = startingLevels(props.macro, props.state)
const custom = ref(starting.custom === true)
// A plain-JSON copy: the catalog is a reactive store proxy, which structuredClone refuses.
const levels = ref<ColorLevel[]>(JSON.parse(JSON.stringify(starting.levels)))

function update(i: number, change: Partial<ColorLevel>) {
  levels.value = levels.value.map((level, j) => (j === i ? { ...level, ...change } : level))
}

function setPercent(i: number, percent: number) {
  if (Number.isFinite(percent)) update(i, { at: Math.min(100, Math.max(0, percent)) / 100 })
}

function remove(i: number) {
  levels.value = levels.value.filter((_, j) => j !== i)
}

function add() {
  const highest = Math.max(0.65, ...levels.value.filter((level) => !level.below).map((level) => level.at))
  levels.value = [...levels.value, { at: Math.min(1, highest + 0.1), color: colorFromHex('#e53935') }]
}

// Any change from here on is the user's.
watch(levels, () => (custom.value = true), { deep: true })
// Saved straight away, defaults included, since the remote has no catalog to find them in.
watch(
  [levels, custom],
  () => {
    faceSettings.value = {
      ...faceSettings.value,
      levels: { levels: levels.value, ...(custom.value ? { custom: true } : {}) } satisfies ColorLevelsSetting,
    }
  },
  { deep: true, immediate: true },
)
</script>

<style scoped>
.levels {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.level-rows {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.level-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.direction {
  flex: 1;
  min-width: 0;
}

.percent {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--color-text-subtle);
}

.percent input {
  width: 5.5rem;
}

.empty {
  margin: 0;
  color: var(--color-text-subtle);
  font-size: 0.85rem;
}

.small-btn {
  align-self: flex-start;
  padding: 0.5rem 0.75rem;
  background-color: var(--color-neutral);
  color: var(--color-text-strong);
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.75rem;
}
</style>
