<template>
  <div class="form-group">
    <span :id="labelId" class="form-label">Style</span>
    <div class="looks" role="radiogroup" :aria-labelledby="labelId">
      <button
        v-for="look in looks"
        :key="look.key"
        type="button"
        role="radio"
        :aria-checked="look.selected"
        :class="['look', { 'look--selected': look.selected }]"
        @click="emit('pick', look.faceId, look.styleId)"
      >
        <Icon v-if="look.icon" :name="look.icon" size="1.5rem" />
        {{ look.label }}
      </button>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, useId } from 'vue'
import { currentStyle, faceLooks, type MacroFace } from '~/composables/useMacroFace'
import { stateForFace } from '~~/packages/shared/types/plugin'
import type { ActionStateInfo, Macro } from '~~/packages/shared/types'

/**
 * Chooses how a macro looks: every face that can draw its action, in each of
 * the styles the face has. Shows only what each one is; the picture of the
 * macro beside its icon and colors shows the result.
 */
const props = defineProps<{
  /** The faces to choose from. */
  faces: MacroFace[]
  /** The one the macro is drawn with. */
  face: MacroFace
  /** Every live state the action offers. */
  states: ActionStateInfo[]
  /** The macro as edited so far. */
  macro: Macro
}>()
const emit = defineEmits<{ pick: [faceId: string, styleId: string | undefined] }>()
const labelId = useId()

/** The looks for the action's default state first, then in the faces' order. */
const looks = computed(() => {
  const current = currentStyle(props.face, props.macro, stateForFace(props.face, props.states))
  const isDefault = (face: MacroFace) => Number(stateForFace(face, props.states) === props.states[0])
  return faceLooks(props.faces, props.face.id)
    .sort((a, b) => isDefault(b.face) - isDefault(a.face))
    .map(({ face, style }) => ({
      key: `${face.id}:${style?.id ?? ''}`,
      faceId: face.id,
      styleId: style?.id,
      label: style?.label ?? face.label,
      icon: style ? style.icon : face.icon,
      selected: face.id === props.face.id && (!style || style.id === current),
    }))
})
</script>

<style scoped lang="postcss">
.looks {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.look {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  box-sizing: border-box;
  min-width: 4.5rem;
  padding: 0.5rem;
  border: var(--border-width) solid var(--color-input-border);
  border-radius: var(--radius-sm);
  background: none;
  color: var(--color-text-subtle);
  font-size: var(--text-xs);
  cursor: pointer;

  &:hover {
    background: var(--color-hover);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}

.look--selected {
  border-color: var(--color-primary);
  background: var(--color-primary-50);
  color: var(--color-text-strong);
}
</style>
