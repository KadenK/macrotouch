<template>
  <div
    class="macro-container"
    :class="{
      'macro-container--hidden': isHiddenBlank,
      'macro-container--dragging': isDragging,
      'macro-container--resizing': resizing,
    }"
    :draggable="mode === 'edit' && !!macro && !resizing"
    @dragstart="isDragging = true"
    @dragend="isDragging = false"
  >
    <button v-if="mode === 'edit'" :type="'button'" class="macro edit" @click="openEditor">
      <component :is="display" v-if="macro" v-bind="displayProps" />
      <div v-else class="macro-display placeholder">
        <span class="placeholder-icon">+</span>
      </div>
    </button>

    <div v-else class="macro interact">
      <!-- The `idle` face setting's hide: only the macro's background while there is no reading. -->
      <div
        v-if="macro && idleHidden"
        class="macro-display idle-tile"
        :style="{ backgroundColor: colorToHex(macro.backgroundColor) }"
      />
      <component :is="display" v-else-if="macro" v-bind="displayProps" @trigger="handleTrigger" />
      <div v-else class="macro-display placeholder">
        <!-- keep empty for non-edit mode -->
      </div>
    </div>

    <!--
      Editor only. A border shows where the macro ends even when it matches the
      background; the handle resizes it. Siblings of the button, so grabbing the
      handle never opens the editor.
    -->
    <template v-if="mode === 'edit' && macro">
      <div class="resize-frame" />
      <!-- Above the resize handles, so hovering it shows why the macro can't run. -->
      <span v-if="missingAction" class="missing-badge" role="img" :aria-label="missingAction" tabindex="0"
        >!<span class="missing-tooltip" role="tooltip">{{ missingAction }}</span></span
      >
      <div
        v-for="zone in zones"
        :key="zone.name"
        :class="['resize-zone', `resize-zone--${zone.name}`]"
        draggable="false"
        @mousedown.prevent.stop
        @pointerdown.prevent.stop="emit('resize-start', $event, zone.edges)"
      />
    </template>

    <MacroEditModal
      v-if="mode === 'edit' && screenId && position"
      v-model="isModalOpen"
      :macro-id="macroId"
      :screen-id="screenId"
      :position="position"
      @saved="emit('update')"
      @deleted="emit('update')"
    />
  </div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue'
import type { Edges } from '~~/packages/shared/layout'
import { useMacroStore } from '~/stores/macro'
import MacroEditModal from './MacroEditModal.vue'
import { idleFaceSetting, isIdle, useMacroFace, type MacroDisplayProps } from '~/composables/useMacroFace'
import {
  colorToHex,
  findActionState,
  type ActionStateEntry,
  type ActionStateValue,
  type Macro,
  type Position,
} from '~~/packages/shared/types'

/**
 * One grid cell: an empty slot, or a macro drawn by its face
 * (see `composables/useMacroFace.ts`). In the editor a click opens
 * the macro's settings; on the remote the face decides when
 * it runs.
 */
const {
  mode,
  macroId = '',
  screenId = '',
  position = { row: 0, column: 0 },
  resizing = false,
} = defineProps<{
  mode: 'interact' | 'edit'
  macroId?: string
  screenId?: string
  position?: Position
  /** This macro is being resized, which keeps its handle showing. */
  resizing?: boolean
}>()

const emit = defineEmits<{
  (e: 'update'): void
  (e: 'resize-start', event: PointerEvent, edges: Edges): void
}>()

const zones: { name: string; edges: Edges }[] = [
  { name: 'top', edges: { top: true } },
  { name: 'bottom', edges: { bottom: true } },
  { name: 'left', edges: { left: true } },
  { name: 'right', edges: { right: true } },
  { name: 'top-left', edges: { top: true, left: true } },
  { name: 'top-right', edges: { top: true, right: true } },
  { name: 'bottom-left', edges: { bottom: true, left: true } },
  { name: 'bottom-right', edges: { bottom: true, right: true } },
]

const store = useMacroStore()

const macro = computed<Macro | undefined>(() => (macroId ? store.getMacro(macroId) : undefined))

// On the remote client, a blank cell can be hidden so the screen background shows through.
// visibility (not v-if) keeps the cell's grid slot so other buttons stay in place.
const isHiddenBlank = computed(() => mode === 'interact' && !macro.value && store.settings.hideBlankButtons)

const face = computed(() => useMacroFace(macro.value?.face, macro.value?.stateKind))
const display = computed(() => face.value.display)

/** Remote only: the face lists the `idle` setting, it is set to hide, and the action has no reading. */
const idleHidden = computed(() => {
  const m = macro.value
  if (mode !== 'interact' || !m || !face.value.settings.includes('idle')) return false
  return idleFaceSetting(m).mode === 'hide' && isIdle(store.getActionState(m))
})

/** Editor only: the action's made-up `preview` reading, shaped like a live one, so faces draw it the same way. */
const previewEntry = computed<ActionStateEntry | undefined>(() => {
  const m = macro.value
  if (mode !== 'edit' || !m?.actionId) return undefined
  const nodeId = m.nodeId ?? store.localNode?.nodeId
  const action = nodeId
    ? store.catalogs[nodeId]?.groups.flatMap((group) => group.actions).find((item) => item.actionId === m.actionId)
    : undefined
  const preview = findActionState(action?.states, m.parameters, m.stateKind)?.preview
  return preview === undefined || !nodeId ? undefined : { key: '', nodeId, value: preview, updatedAt: 0 }
})

const displayProps = computed<MacroDisplayProps | undefined>(() => {
  const m = macro.value
  if (!m) return undefined
  return {
    macro: m,
    mode,
    entry: mode === 'interact' ? store.getActionState(m) : previewEntry.value,
    // Labels follow the editor/remote setting.
    showLabel: mode === 'edit' ? store.settings.showEditorLabels : store.settings.showRemoteLabels,
  }
})

/**
 * Editor only: why the macro can't run, when its action server is connected but
 * no longer has its action (the plugin was uninstalled or disabled). The macro
 * keeps its action and settings, so reinstalling the plugin brings it back.
 * An offline action server shows nothing here; its catalog is simply unknown.
 */
const missingAction = computed(() => {
  const m = macro.value
  if (mode !== 'edit' || !m?.actionId) return ''
  const nodeId = m.nodeId ?? store.localNode?.nodeId
  const catalog = nodeId ? store.catalogs[nodeId] : undefined
  if (!catalog || catalog.groups.some((group) => group.actions.some((action) => action.actionId === m.actionId)))
    return ''
  const pluginId = m.actionId.split('/')[0]
  const plugin = pluginId ? store.plugins[pluginId] : undefined
  const node = store.nodes.find((item) => item.nodeId === nodeId)
  const where = store.nodes.length > 1 && node ? ` on ${node.local ? 'this computer' : node.label}` : ''
  return plugin && !plugin.enabled
    ? `${plugin.label} is disabled, so this macro can't run`
    : `The plugin for this macro isn't installed${where}, so it can't run`
})

const isModalOpen = ref(false)

// Moving is handled by the screen, which knows the grid. This only dims the macro being carried.
const isDragging = ref(false)

function openEditor() {
  isModalOpen.value = true
}

function handleTrigger(value?: ActionStateValue) {
  if (mode !== 'interact' || !macroId || !store.getMacro(macroId)) return
  // No-op where unsupported (iOS).
  if (store.settings.buttonHaptics) navigator.vibrate?.(10)
  store.triggerMacro(macroId, value)
}
</script>

<style scoped lang="postcss">
.macro-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  position: relative;
}

.missing-badge {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 4;
  display: grid;
  place-items: center;
  width: 1.25rem;
  height: 1.25rem;
  border-radius: 50%;
  background: var(--color-danger);
  color: #fff;
  font-size: 0.8rem;
  font-weight: 700;
  line-height: 1;
  cursor: help;
  box-shadow: 0 0 0 2px var(--color-surface);
}

/* Shown at once on hover or keyboard focus, below the badge and inside the cell's width. */
.missing-tooltip {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: max-content;
  max-width: 14rem;
  padding: 0.4rem 0.6rem;
  border-radius: 6px;
  background: var(--color-surface);
  color: var(--color-text-strong);
  box-shadow: 0 4px 12px rgb(0 0 0 / 0.35);
  border: 1px solid var(--color-border);
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.3;
  text-align: left;
  white-space: normal;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 0.1s ease;
}

.missing-badge:hover .missing-tooltip,
.missing-badge:focus-visible .missing-tooltip {
  opacity: 1;
  visibility: visible;
}

.macro-container--dragging {
  opacity: 0.4;
}

.macro-container--hidden {
  visibility: hidden;
  pointer-events: none;
}

.macro {
  position: relative;
  overflow: hidden;
  padding: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;

  &.interact {
    cursor: pointer;

    &:active {
      opacity: 0.8;
    }
  }

  &.edit {
    border: none;
    background-color: var(--color-cell);
    cursor: pointer;
    transition: background-color 0.1s ease;

    &:disabled {
      cursor: not-allowed;
      opacity: 0.6;
    }

    &:hover {
      background-color: var(--color-cell-hover);
    }
  }
}

.idle-tile {
  width: 100%;
  height: 100%;
  border-radius: 8px;
}

.macro-display.placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  min-width: 50px;
  background-color: var(--color-cell);

  .placeholder-icon {
    font-size: 3rem;
    font-weight: 700;
    color: #3b82f6;
  }
}

/* A faint constant border, so the macro's edge shows even when it matches the background; stronger on hover. */
.resize-frame {
  position: absolute;
  inset: 0;
  border-radius: 8px;
  pointer-events: none;
  box-shadow: inset 0 0 0 1px rgb(128 128 128 / 0.18);
  transition: box-shadow 0.1s ease;
}

/* Invisible grab zones on every edge and corner; only the bottom-right one draws a grip. */
.resize-zone {
  position: absolute;
  z-index: 3;
  touch-action: none;
}

.resize-zone--top,
.resize-zone--bottom {
  left: 10px;
  right: 10px;
  height: 8px;
  cursor: ns-resize;
}

.resize-zone--left,
.resize-zone--right {
  top: 10px;
  bottom: 10px;
  width: 8px;
  cursor: ew-resize;
}

.resize-zone--top {
  top: 0;
}

.resize-zone--bottom {
  bottom: 0;
}

.resize-zone--left {
  left: 0;
}

.resize-zone--right {
  right: 0;
}

.resize-zone--top-left,
.resize-zone--top-right,
.resize-zone--bottom-left,
.resize-zone--bottom-right {
  width: 20px;
  height: 20px;
  cursor: nwse-resize;
  /* Three diagonal strokes, set in from the corner. */
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 11 11' fill='none' stroke='%23808080' stroke-opacity='0.7' stroke-width='1.2' stroke-linecap='round'%3E%3Cpath d='M8 1L1 8M9 3L3 9M10 5L5 10'/%3E%3C/svg%3E")
    right 4px bottom 4px / 11px 11px no-repeat;
  opacity: 0;
  transition: opacity 0.1s ease;
}

.resize-zone--top-left {
  top: 0;
  left: 0;
}

.resize-zone--top-right {
  top: 0;
  right: 0;
  cursor: nesw-resize;
}

.resize-zone--bottom-left {
  bottom: 0;
  left: 0;
  cursor: nesw-resize;
}

.resize-zone--bottom-right {
  right: 0;
  bottom: 0;
}

.macro-container:hover:not(.macro-container--dragging) .resize-frame,
.macro-container--resizing .resize-frame {
  box-shadow: inset 0 0 0 1px rgb(128 128 128 / 0.55);
}

.macro-container:hover:not(.macro-container--dragging) .resize-zone--bottom-right,
.macro-container--resizing .resize-zone--bottom-right {
  opacity: 1;
}
</style>
