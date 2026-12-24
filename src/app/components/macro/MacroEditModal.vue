<template>
  <Modal v-model="isOpen" :title="modalTitle" :wide="true" :hold-position="true">
    <template #bar>
      <div class="macro-bar">
        <div class="form-group">
          <label>Action</label>
          <ActionPicker v-model="selectedActionId" :groups="selectedGroups" />
        </div>
        <div class="form-group">
          <label for="macro-name">Name</label>
          <input id="macro-name" v-model="name" type="text" class="text-input" placeholder="Macro name" />
        </div>
        <!-- An action the master runs belongs to no computer. -->
        <NodeSelect v-if="!selectedAction?.onMaster" v-model="selectedNodeId" />
      </div>
      <small v-if="selectedWarning" class="action-warning">
        {{ selectedWarning.message }}<template v-if="selectedWarning.hint"> — {{ selectedWarning.hint }}</template>
      </small>
    </template>

    <MacroBody
      :key="openCount"
      v-model="actionParameters"
      class="macro-form"
      :action="selectedAction"
      :node-id="selectedNodeId || undefined"
    >
      <template #face>
        <FaceBlock
          v-model:face-id="faceChoice"
          v-model:base="baseSettings"
          v-model:state-appearance="panelStateAppearance"
          :face-settings="faceSettings"
          :faces="faceOptions"
          :face="face"
          :settings="shownSettings"
          :state="actionState"
          :states="actionStates"
          :macro="editedMacro"
          :reset-key="editorKey"
          @setting="(key, value) => (faceSettings = { ...faceSettings, [key]: value })"
        />
      </template>
    </MacroBody>

    <template #footer>
      <div class="form-actions">
        <button v-if="macro" class="delete-btn" @click="deleteMacro">Delete</button>
        <div class="button-group">
          <button class="cancel-btn" @click="closeModal">Cancel</button>
          <button class="save-btn" @click="saveMacro">Save</button>
        </div>
      </div>
    </template>
  </Modal>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useMacroStore } from '~/stores/macro'
import Modal from '~/components/ui/Modal.vue'
import type { Macro, Position } from '~~/packages/shared/types'
import { createColor } from '~~/packages/shared/types'
import { startingParameters, withDefaultParameters } from '~~/packages/shared/types/action'
import { macroStateSource, offeredStates, shownStep } from '~~/packages/shared/types/steps'
import { ICON_TEXT_MAX, IconSource, type Icon as MacroIconValue } from '~~/packages/shared/types/macro'
import { isSelectable, pickFace, stateForFace } from '~~/packages/shared/types/plugin'
import { uuid } from '~~/packages/shared/uuid'
import {
  faceSettingId,
  allFaces,
  facesFor,
  faceSettingsFor,
  useMacroFace,
  type BaseFaceSettings,
  type StateAppearance,
} from '~/composables/useMacroFace'
import ActionPicker from './ActionPicker.vue'
import FaceBlock from './FaceBlock.vue'
import MacroBody from './MacroBody.vue'
import NodeSelect from './NodeSelect.vue'

const GENERIC_ICON = 'ic:baseline-home'
const DEFAULT_ICON_COLOR = createColor(0, 0, 0)
const DEFAULT_BACKGROUND_COLOR = createColor(255, 255, 255)
/** A plain-JSON copy; a reactive store proxy cannot go through structuredClone. */
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value))

const props = defineProps<{
  modelValue: boolean
  macroId?: string | null
  screenId: string
  position: Position
  editable?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void
  (event: 'saved' | 'deleted'): void
}>()

const store = useMacroStore()

const macro = computed<Macro | undefined>(() => (props.macroId ? store.getMacro(props.macroId) : undefined))

const screen = computed(() => store.getScreen(props.screenId))

const modalTitle = computed(() => (macro.value ? 'Edit Macro' : 'Create Macro'))

const isOpen = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const selectedNodeId = ref('')
const selectedGroups = computed(() => store.actionGroupsOn(selectedNodeId.value))
const selectedActions = computed(() => selectedGroups.value.flatMap((group) => group.actions))
const selectedActionId = ref('')
const actionParameters = ref<Record<string, unknown>>({})

const selectedAction = computed(() =>
  selectedActions.value.find((action) => action.actionId === selectedActionId.value),
)
const selectedWarning = computed(() => store.actionWarning(selectedActionId.value, selectedNodeId.value))

function firstSelectableAction() {
  return (
    selectedGroups.value.flatMap((group) =>
      isSelectable(group.availability) ? group.actions.filter((action) => isSelectable(action.availability)) : [],
    )[0]?.actionId ?? ''
  )
}

/** Every state the chosen action offers with the chosen parameters, one per kind; the first is its default. */
const actionStates = computed(() => offeredStates(selectedAction.value, actionParameters.value, store.findAction))
/**
 * Whether the catalogs can say what the chosen action reports. Not when its
 * computer is offline, or that of the step a Multi-Step macro shows: the macro
 * then keeps the face and state it was saved with.
 */
const statesKnown = computed(() => {
  const step = shownStep(actionParameters.value)
  return !!selectedAction.value && (!step?.actionId || !!store.findAction(step.actionId, step.nodeId))
})
/**
 * The face the user picked, and the action it was picked for. Like
 * `appearanceOwner`, a pick only counts while that action is still chosen, and
 * only while the face can draw one of its states (parameters can change them).
 */
const chosenFace = ref<{ actionId: string; faceId: string } | undefined>()
/** Faces that can draw one of the chosen action's states: those it names first. */
const faceOptions = computed(() => (statesKnown.value ? facesFor(actionStates.value, selectedAction.value?.face) : []))
/**
 * The face the macro gets: the user's pick, else the one the action names,
 * else the default for its default state. An action missing from the catalog
 * (its node is offline) keeps the saved one.
 */
const selectedFaceId = computed(() => {
  if (statesKnown.value) {
    const chosen = chosenFace.value?.actionId === selectedActionId.value ? chosenFace.value.faceId : undefined
    return pickFace(allFaces(), actionStates.value, selectedAction.value?.face, chosen)
  }
  return selectedActionId.value === macro.value?.actionId ? macro.value?.face : undefined
})
/** The state the face draws, which picks the appearance editor and is saved as `stateKind`. */
const actionState = computed(() =>
  stateForFace(
    allFaces().find((face) => face.id === selectedFaceId.value),
    actionStates.value,
  ),
)
const effectiveKind = computed(() => (statesKnown.value ? actionState.value?.kind : macro.value?.stateKind))
const faceChoice = computed({
  get: () => selectedFaceId.value,
  set: (faceId) => {
    if (faceId) chosenFace.value = { actionId: selectedActionId.value, faceId }
  },
})
const face = computed(() => useMacroFace(selectedFaceId.value, effectiveKind.value))
const shownSettings = computed(() => faceSettingsFor(face.value, effectiveKind.value))
const faceSettings = ref<Record<string, unknown> | undefined>()

const editedMacro = computed<Macro>(() => ({
  ...(macro.value ?? { id: '' }),
  name: name.value,
  ...baseSettings.value,
  face: selectedFaceId.value,
  faceSettings: faceSettings.value,
  ...(effectiveKind.value ? { stateKind: effectiveKind.value } : {}),
}))

/** A new editor for each opening and each change of state, so it sets itself up from the macro afresh. */
const openCount = ref(0)
const editorKey = computed(() => {
  const state = actionState.value
  const which = state ? `${selectedActionId.value}:${state.kind}:${JSON.stringify(state.when ?? {})}` : 'none'
  return `${openCount.value}:${which}:${shownStep(actionParameters.value)?.id ?? ''}:${face.value.id}`
})

const name = ref('')
const baseSettings = ref<BaseFaceSettings>({
  icon: { source: IconSource.Library, value: GENERIC_ICON },
  iconColor: DEFAULT_ICON_COLOR,
  backgroundColor: DEFAULT_BACKGROUND_COLOR,
})
const stateAppearance = ref<StateAppearance | undefined>()
/**
 * The live state `stateAppearance` was made for: the action's with its parameters, or a shown step's. A panel for any
 * other choice starts from its own defaults, rather than reading another
 * state's icons (Mute's) as customisations of its own.
 */
const appearanceOwner = ref('')
const currentOwner = computed(
  () => macroStateSource({ id: '', actionId: selectedActionId.value, parameters: actionParameters.value })?.key ?? '',
)
const panelStateAppearance = computed({
  get: () => (appearanceOwner.value === currentOwner.value ? stateAppearance.value : undefined),
  set: (value) => {
    stateAppearance.value = value
    appearanceOwner.value = currentOwner.value
  },
})

/** A macro's parameters, with a default for any setting the plugin added since it was saved. */
function savedParameters(saved: Macro) {
  return withDefaultParameters(selectedAction.value?.settings ?? [], clone(saved.parameters ?? {}))
}

watch(isOpen, (open) => {
  if (!open) return
  // Only an existing macro keeps its icon; a new one takes its action's and state's default.
  if (macro.value) {
    loading = true
    void nextTick(() => (loading = false))
  }
  openCount.value++
  faceSettings.value = macro.value?.faceSettings ? clone(macro.value.faceSettings) : undefined
  chosenFace.value =
    macro.value?.actionId && macro.value.face ? { actionId: macro.value.actionId, faceId: macro.value.face } : undefined
  selectedNodeId.value = macro.value?.nodeId ?? store.localNode?.nodeId ?? ''

  if (macro.value) {
    name.value = macro.value.name
    baseSettings.value = {
      icon: { ...macro.value.icon },
      iconColor: macro.value.iconColor,
      backgroundColor: macro.value.backgroundColor,
    }
    stateAppearance.value = macro.value.stateAppearance ? clone(macro.value.stateAppearance) : undefined
    selectedActionId.value = macro.value.actionId ?? ''
    actionParameters.value = savedParameters(macro.value)
    appearanceOwner.value = currentOwner.value
  } else {
    name.value = 'New Macro'
    const firstAction = firstSelectableAction()
    // New macros start from the action's default icon and the screen's default colors.
    baseSettings.value = {
      icon: {
        source: IconSource.Library,
        value: selectedActions.value.find((action) => action.actionId === firstAction)?.icon ?? GENERIC_ICON,
      },
      iconColor: screen.value?.defaultMacroIconColor ?? DEFAULT_ICON_COLOR,
      backgroundColor: screen.value?.defaultMacroBackgroundColor ?? DEFAULT_BACKGROUND_COLOR,
    }
    stateAppearance.value = undefined
    appearanceOwner.value = ''
    selectedActionId.value = firstAction
    actionParameters.value = startingParameters(selectedAction.value?.settings ?? [])
  }
})

watch(
  () => selectedActionId.value,
  (newActionId) => {
    // Opening an existing macro, or coming back to its action, brings its own parameters.
    if (macro.value && newActionId === macro.value.actionId) {
      actionParameters.value = savedParameters(macro.value)
      return
    }
    const action = selectedActions.value.find((item) => item.actionId === newActionId)
    if (action) {
      actionParameters.value = startingParameters(action.settings, actionParameters.value)
    } else if (!newActionId) {
      actionParameters.value = {}
    }
    // An action missing from the catalog (not loaded yet, or its node is
    // offline) keeps its parameters so saving does not lose them.
  },
)

/** A default icon as the catalog gives it (a library name, or `{ text }`) as a macro icon. */
function defaultToIcon(value: string | { text: string } | undefined): MacroIconValue | undefined {
  if (!value) return undefined
  return typeof value === 'string'
    ? { source: IconSource.Library, value }
    : { source: IconSource.Text, value: value.text.slice(0, ICON_TEXT_MAX) }
}
/** Identifies a library or text icon, for telling a default apart from one the user chose. */
const iconKey = (icon: MacroIconValue | undefined) => (icon ? `${icon.source}:${icon.value}` : '')

/** The icons an action gives its options (`optionIcons`), by setting. */
const optionIcons = computed(() =>
  (selectedAction.value?.settings ?? []).flatMap((setting) =>
    'type' in setting && setting.optionIcons ? [{ key: setting.key, icons: setting.optionIcons }] : [],
  ),
)
/** The icon the action gives the chosen options, if any. */
const optionIcon = computed(() =>
  optionIcons.value.map(({ key, icons }) => icons[String(actionParameters.value[key] ?? '')]).find(Boolean),
)
/**
 * The icon a macro starts with for the chosen action, options and state: the
 * state's own (a toggle's "off" one, which `StateIconSetting` gives the macro),
 * else the option's, else the action's.
 */
const defaultIcon = computed(() => {
  const state = actionState.value
  return defaultToIcon(
    state?.defaultIcon ?? state?.defaultIcons?.false ?? optionIcon.value ?? selectedAction.value?.icon,
  )
})
/** Set while a macro is being loaded into the editor, so opening one never rewrites its saved icon. */
let loading = false
watch(
  () => iconKey(defaultIcon.value),
  (_next, previousKey) => {
    if (isOpen.value && !loading) applyDefaultIcon(previousKey, defaultIcon.value)
  },
)

/**
 * Switches the macro's icon to the new default, unless the user chose their
 * own: only the generic icon, the previous default, or one of the chosen
 * action's own defaults is replaced.
 */
function applyDefaultIcon(previousKey: string, next: MacroIconValue | undefined) {
  const icon = baseSettings.value.icon
  const defaults = new Set([
    iconKey({ source: IconSource.Library, value: GENERIC_ICON }),
    previousKey,
    iconKey(defaultToIcon(selectedAction.value?.icon)),
    ...(selectedAction.value?.states ?? []).flatMap((state) => [
      iconKey(defaultToIcon(state.defaultIcon)),
      iconKey(defaultToIcon(state.defaultIcons?.false)),
    ]),
    ...optionIcons.value.flatMap(({ icons }) => Object.values(icons).map((value) => iconKey(defaultToIcon(value)))),
  ])
  if (icon.source === IconSource.Image || !defaults.has(iconKey(icon)) || iconKey(icon) === iconKey(next)) return
  baseSettings.value = {
    ...baseSettings.value,
    icon: next ?? { source: IconSource.Library, value: GENERIC_ICON },
  }
}

// The catalog can arrive after a new-macro modal is already open.
watch(
  () => selectedGroups.value,
  () => {
    if (isOpen.value && !macro.value && !selectedActionId.value) {
      selectedActionId.value = firstSelectableAction()
    }
  },
)

function closeModal() {
  isOpen.value = false
}

function saveMacro() {
  const updatedMacro: Macro = {
    id: macro.value?.id || uuid(),
    name: name.value,
    actionId: selectedActionId.value || undefined,
    parameters: actionParameters.value,
    ...baseSettings.value,
    ...(!selectedAction.value?.onMaster && selectedNodeId.value && selectedNodeId.value !== store.localNode?.nodeId
      ? { nodeId: selectedNodeId.value }
      : {}),
    ...(selectedFaceId.value ? { face: selectedFaceId.value } : {}),
  }
  // Only values of face settings the face shows: `text`, a plugin face setting's id, or the style.
  const kept = Object.entries(faceSettings.value ?? {}).filter(([key]) =>
    key === 'style' ? face.value.styles?.length : shownSettings.value.some((setting) => faceSettingId(setting) === key),
  )
  // An action missing from the catalog (its node is offline) keeps its saved face settings.
  const keepSaved = !!selectedActionId.value && selectedActionId.value === macro.value?.actionId
  if (!statesKnown.value && keepSaved && macro.value?.faceSettings) updatedMacro.faceSettings = faceSettings.value
  else if (kept.length) updatedMacro.faceSettings = Object.fromEntries(kept)
  const appearance = statesKnown.value
    ? shownSettings.value.includes('stateIcons')
      ? panelStateAppearance.value
      : undefined
    : keepSaved
      ? macro.value?.stateAppearance
      : undefined
  const stateKind = statesKnown.value ? actionState.value?.kind : keepSaved ? macro.value?.stateKind : undefined
  if (appearance) updatedMacro.stateAppearance = appearance
  if (stateKind) updatedMacro.stateKind = stateKind

  if (macro.value) {
    store.updateMacro(updatedMacro)
  } else {
    store.addMacro(props.screenId, updatedMacro, props.position)
  }

  emit('saved')
  closeModal()
}

function deleteMacro() {
  if (!macro.value) return
  if (confirm(`Are you sure you want to delete macro "${macro.value.name}"?`)) {
    store.deleteMacro(props.screenId, props.position)
    emit('deleted')
    closeModal()
  }
}
</script>

<style scoped>
/* Action, name and computer, always in view above whatever the action puts in the body. */
.macro-bar {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 1rem 2rem;
}
.macro-bar :deep(:is(.trigger, .text-input)) {
  box-sizing: border-box;
  height: 2.5rem;
}

.action-warning {
  display: block;
  margin-top: 0.5rem;
  color: var(--color-text-subtle);
}

.macro-form {
  padding: 1.5rem;
}
</style>
