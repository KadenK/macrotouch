<template>
  <Modal v-model="isOpen" :title="modalTitle" :wide="true" :hold-position="true">
    <div class="edit-form">
      <section class="edit-column">
        <div class="form-group">
          <label>Name</label>
          <input v-model="name" type="text" class="text-input" placeholder="Macro name" />
        </div>

        <NodeSelect v-model="selectedNodeId" />
        <div class="form-group">
          <label>Action</label>
          <ActionPicker v-model="selectedActionId" :groups="selectedGroups" />
          <small v-if="selectedWarning" class="action-warning">
            {{ selectedWarning.message }}<template v-if="selectedWarning.hint"> — {{ selectedWarning.hint }}</template>
          </small>
        </div>

        <ActionFields
          v-show="selectedActionFields.length > 0"
          :key="openCount"
          v-model="actionParameters"
          :action-fields="selectedActionFields"
          :node-id="selectedNodeId"
          :action-id="selectedActionId"
        />
      </section>

      <section class="edit-column">
        <!-- Every face that can draw the action's live state; shown when there is a choice. -->
        <div v-if="faceOptions.length > 1" class="form-group">
          <label for="macro-face">Face</label>
          <select id="macro-face" v-model="faceChoice" class="text-input">
            <option v-for="option in faceOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
        </div>
        <!--
          The face settings the face depends on, in the order it lists them (see composables/useMacroFace.ts),
          each in a section that folds away to a one-line summary. The icon and colors share the first, open one.
          A face with only that one section shows its settings without one.
        -->
        <template v-if="sections.length === 1">
          <component
            :is="faceSettingComponent(setting)"
            v-for="setting in sections[0]!.settings"
            :key="`${editorKey}:${faceSettingId(setting)}`"
            v-model:base="baseSettings"
            v-model:state-appearance="panelStateAppearance"
            v-model:face-settings="faceSettings"
            :macro="editedMacro"
            :state="actionState"
            :setting="setting"
            :parts="face.parts"
          />
        </template>
        <details
          v-for="section in sections.length > 1 ? sections : []"
          :key="section.id"
          class="settings-section"
          :open="openSections.has(section.id)"
          @toggle="setOpen(section.id, ($event.target as HTMLDetailsElement).open)"
        >
          <summary>
            <span class="section-title">{{ section.title }}</span>
            <span v-if="section.summary.length" class="section-summary">
              <template v-for="(part, i) in section.summary" :key="i">
                <span v-if="'color' in part" class="swatch" :style="{ background: part.color }" />
                <span v-else>{{ part.text }}</span>
              </template>
            </span>
          </summary>
          <div class="section-body">
            <component
              :is="faceSettingComponent(setting)"
              v-for="setting in section.settings"
              :key="`${editorKey}:${faceSettingId(setting)}`"
              v-model:base="baseSettings"
              v-model:state-appearance="panelStateAppearance"
              v-model:face-settings="faceSettings"
              :macro="editedMacro"
              :state="actionState"
              :setting="setting"
              :parts="face.parts"
            />
          </div>
        </details>
      </section>
    </div>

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
import { ActionType, actionStateKey, colorToHex, createColor, findActionStates } from '~~/packages/shared/types'
import { ICON_TEXT_MAX, IconSource, type Icon as MacroIconValue } from '~~/packages/shared/types/macro'
import {
  colorLevels,
  isSelectable,
  pickFace,
  shownFaceParts,
  stateForFace,
  type FaceSetting,
} from '~~/packages/shared/types/plugin'
import { uuid } from '~~/packages/shared/uuid'
import {
  faceSettingId,
  allFaces,
  facesFor,
  faceSettingsFor,
  useMacroFace,
  idleFaceSetting,
  meterFaceSetting,
  resolveRangeLayout,
  sliderFaceSetting,
  textFaceSetting,
  type BaseFaceSettings,
  type StateAppearance,
} from '~/composables/useMacroFace'
import NodeSelect from './NodeSelect.vue'
import IconSetting from './face-settings/IconSetting.vue'
import ColorSetting from './face-settings/ColorSetting.vue'
import StateIconSetting from './face-settings/StateIconSetting.vue'
import TextSetting from './face-settings/TextSetting.vue'
import RangeSetting from './face-settings/RangeSetting.vue'
import LevelsSetting from './face-settings/LevelsSetting.vue'
import IdleSetting from './face-settings/IdleSetting.vue'
import PartsSetting from './face-settings/PartsSetting.vue'
import PluginFaceSetting from './face-settings/PluginFaceSetting.vue'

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
const selectedGroups = computed(
  () => store.catalogs[selectedNodeId.value || store.localNode?.nodeId || '']?.groups ?? [],
)
const selectedActions = computed(() => selectedGroups.value.flatMap((group) => group.actions))
const selectedActionId = ref('')
const actionParameters = ref<Record<string, unknown>>({})

const selectedAction = computed(() =>
  selectedActions.value.find((action) => action.actionId === selectedActionId.value),
)
const selectedActionFields = computed(() => selectedAction.value?.actionFields ?? [])
const selectedGroup = computed(() =>
  selectedGroups.value.find((group) => group.actions.some((action) => action.actionId === selectedActionId.value)),
)
const selectedWarning = computed(() =>
  [selectedGroup.value?.availability, selectedAction.value?.availability].find(
    (availability) => availability?.status === 'not-ready' || availability?.status === 'not-configured',
  ),
)

function firstSelectableAction() {
  return (
    selectedGroups.value.flatMap((group) =>
      isSelectable(group.availability) ? group.actions.filter((action) => isSelectable(action.availability)) : [],
    )[0]?.actionId ?? ''
  )
}

/** Every state the chosen action offers with the chosen parameters, one per kind; the first is its default. */
const actionStates = computed(() => findActionStates(selectedAction.value?.states, actionParameters.value))
/**
 * The face the user picked, and the action it was picked for. Like
 * `appearanceOwner`, a pick only counts while that action is still chosen, and
 * only while the face can draw one of its states (parameters can change them).
 */
const chosenFace = ref<{ actionId: string; faceId: string } | undefined>()
/** Faces that can draw one of the chosen action's states: those it names first. */
const faceOptions = computed(() =>
  selectedAction.value ? facesFor(actionStates.value, selectedAction.value.face) : [],
)
/**
 * The face the macro gets: the user's pick, else the one the action names,
 * else the default for its default state. An action missing from the catalog
 * (its node is offline) keeps the saved one.
 */
const selectedFaceId = computed(() => {
  if (selectedAction.value) {
    const chosen = chosenFace.value?.actionId === selectedActionId.value ? chosenFace.value.faceId : undefined
    return pickFace(allFaces(), actionStates.value, selectedAction.value.face, chosen)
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
const effectiveKind = computed(() => (selectedAction.value ? actionState.value?.kind : macro.value?.stateKind))
const faceChoice = computed({
  get: () => selectedFaceId.value,
  set: (faceId) => {
    if (faceId) chosenFace.value = { actionId: selectedActionId.value, faceId }
  },
})
const standardSettings = {
  icon: IconSetting,
  colors: ColorSetting,
  stateIcons: StateIconSetting,
  text: TextSetting,
  slider: RangeSetting,
  meter: RangeSetting,
  levels: LevelsSetting,
  idle: IdleSetting,
  parts: PartsSetting,
}
/** The editor component for a face setting. */
function faceSettingComponent(setting: FaceSetting) {
  return typeof setting === 'string' ? standardSettings[setting] : PluginFaceSetting
}
const face = computed(() => useMacroFace(selectedFaceId.value, effectiveKind.value))
const shownSettings = computed(() => faceSettingsFor(face.value, effectiveKind.value))
const faceSettings = ref<Record<string, unknown> | undefined>()

/** One part of a section's summary: some text, or a color swatch. */
type SummaryPart = { text: string } | { color: string }
interface SettingsSection {
  id: string
  title: string
  settings: FaceSetting[]
  summary: SummaryPart[]
}
/** The face settings that share the first section. */
const APPEARANCE_SETTINGS: readonly FaceSetting[] = ['icon', 'colors', 'stateIcons']
/** The face settings grouped into sections: the icon and colors together, then one each. */
const sections = computed<SettingsSection[]>(() => {
  const appearance = shownSettings.value.filter((setting) => APPEARANCE_SETTINGS.includes(setting))
  return [
    ...(appearance.length
      ? [
          {
            id: 'appearance',
            title: appearance.includes('stateIcons') ? 'Icons & Colors' : 'Icon & Colors',
            settings: appearance,
            summary: [],
          },
        ]
      : []),
    ...shownSettings.value
      .filter((setting) => !APPEARANCE_SETTINGS.includes(setting))
      .map((setting) => ({
        id: faceSettingId(setting),
        title: sectionTitle(setting),
        settings: [setting],
        summary: sectionSummary(setting),
      })),
  ]
})

function sectionTitle(setting: FaceSetting): string {
  if (typeof setting !== 'string') return setting.label ?? 'Settings'
  return {
    icon: 'Icon',
    colors: 'Colors',
    stateIcons: 'Icons & Colors',
    text: 'Text',
    slider: 'Layout',
    meter: 'Layout',
    levels: 'Color Levels',
    idle: effectiveKind.value === 'media' ? 'Nothing Playing' : 'No Reading',
    parts: 'Show',
  }[setting]
}

/** What a folded section says it is set to, e.g. "Circular · icon bottom · value center". */
function sectionSummary(setting: FaceSetting): SummaryPart[] {
  const m = editedMacro.value
  const words = (...parts: (string | false | undefined)[]) => [{ text: parts.filter(Boolean).join(' · ') }]
  switch (setting) {
    case 'text': {
      const text = textFaceSetting(m)
      const size = { auto: 'Fit to cell', small: 'Small', medium: 'Medium', large: 'Large' }[text.size]
      return words(size, (text.prefix || text.suffix) && `${text.prefix}…${text.suffix}`)
    }
    case 'slider':
    case 'meter': {
      const range = (setting === 'meter' ? meterFaceSetting : sliderFaceSetting)(m)
      const layout = resolveRangeLayout(
        { ...range, ...(actionState.value?.defaultLayout ? { defaultLayout: actionState.value.defaultLayout } : {}) },
        m.span,
        setting === 'meter' ? 'circular' : 'horizontal',
      )
      const name = { horizontal: 'Horizontal', vertical: 'Vertical', circular: 'Circular' }[layout]
      if (layout !== 'circular') return words(name)
      const value = range.show === 'text' && actionState.value?.readingText ? 'reading' : 'value'
      return words(
        name,
        `icon ${range.iconSlot}`,
        range.valueSlot === 'none' ? 'no value' : `${value} ${range.valueSlot}`,
      )
    }
    case 'levels': {
      const levels = colorLevels(m)
      if (!levels.length) return [{ text: 'None' }]
      return [...levels]
        .sort((a, b) => a.at - b.at)
        .flatMap((level) => [
          { text: `${level.below ? '≤' : '≥'}${Math.round(level.at * 100)}%` },
          { color: colorToHex(level.color) },
        ])
    }
    case 'idle':
      return words(idleFaceSetting(m).mode === 'hide' ? 'Hide' : 'Show placeholder')
    case 'parts': {
      const parts = face.value.parts ?? []
      const shown = shownFaceParts(m, parts)
      return words(
        parts
          .filter((part) => shown.has(part.id))
          .map((part) => part.label)
          .join(', '),
      )
    }
    default:
      return []
  }
}

/** Which sections are unfolded: the first, for each opening, then as the user leaves them. */
const openSections = ref(new Set<string>(['appearance']))
function setOpen(id: string, open: boolean) {
  if (open === openSections.value.has(id)) return
  const next = new Set(openSections.value)
  if (open) next.add(id)
  else next.delete(id)
  openSections.value = next
}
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
  return `${openCount.value}:${which}:${face.value.id}`
})

const name = ref('')
const baseSettings = ref<BaseFaceSettings>({
  icon: { source: IconSource.Library, value: GENERIC_ICON },
  iconColor: DEFAULT_ICON_COLOR,
  backgroundColor: DEFAULT_BACKGROUND_COLOR,
})
const stateAppearance = ref<StateAppearance | undefined>()
/**
 * The action and parameters `stateAppearance` was made for. A panel for any
 * other choice starts from its own defaults, rather than reading another
 * state's icons (Mute's) as customisations of its own.
 */
const appearanceOwner = ref('')
const currentOwner = computed(() => actionStateKey(selectedActionId.value, actionParameters.value))
const panelStateAppearance = computed({
  get: () => (appearanceOwner.value === currentOwner.value ? stateAppearance.value : undefined),
  set: (value) => {
    stateAppearance.value = value
    appearanceOwner.value = currentOwner.value
  },
})

watch(isOpen, (open) => {
  if (!open) return
  openSections.value = new Set(['appearance'])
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
    appearanceOwner.value = actionStateKey(macro.value.actionId ?? '', macro.value.parameters)
    selectedActionId.value = macro.value.actionId ?? ''
    actionParameters.value = macro.value.parameters ? { ...macro.value.parameters } : {}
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
    actionParameters.value = {}
  }
})

watch(
  () => selectedActionId.value,
  (newActionId) => {
    // Opening an existing macro must not rewrite its saved parameters.
    if (macro.value && newActionId === macro.value.actionId) return
    // When action changes, reset parameter values for new action fields.
    const selectedAction = selectedActions.value.find((action) => action.actionId === newActionId)
    if (selectedAction) {
      const freshParams: Record<string, unknown> = {}
      for (const field of selectedAction.actionFields) {
        const current = actionParameters.value[field.key]
        // A dropdown shows its first option when nothing is chosen, so that is the value it starts with.
        if (field.type === ActionType.Enum && field.options?.length) {
          freshParams[field.key] = field.options.includes(current as string) ? current : field.options[0]
        } else {
          freshParams[field.key] = current ?? ''
        }
      }
      actionParameters.value = freshParams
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

/** The icon the action gives the chosen options, if any (`ActionField.optionIcons`). */
const optionIcon = computed(() =>
  selectedActionFields.value
    .map((field) => field.optionIcons?.[String(actionParameters.value[field.key] ?? '')])
    .find(Boolean),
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
    ...selectedActionFields.value.flatMap((field) =>
      Object.values(field.optionIcons ?? {}).map((value) => iconKey(defaultToIcon(value))),
    ),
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
    ...(selectedNodeId.value && selectedNodeId.value !== store.localNode?.nodeId
      ? { nodeId: selectedNodeId.value }
      : {}),
    ...(selectedFaceId.value ? { face: selectedFaceId.value } : {}),
  }
  // Only values of face settings the face shows: `text`, or a plugin face setting's id.
  const kept = Object.entries(faceSettings.value ?? {}).filter(([key]) =>
    shownSettings.value.some((setting) => faceSettingId(setting) === key),
  )
  // An action missing from the catalog (its node is offline) keeps its saved face settings.
  const keepSaved = !!selectedActionId.value && selectedActionId.value === macro.value?.actionId
  if (!selectedAction.value && keepSaved && macro.value?.faceSettings) updatedMacro.faceSettings = faceSettings.value
  else if (kept.length) updatedMacro.faceSettings = Object.fromEntries(kept)
  const appearance = selectedAction.value
    ? shownSettings.value.includes('stateIcons')
      ? panelStateAppearance.value
      : undefined
    : keepSaved
      ? macro.value?.stateAppearance
      : undefined
  const stateKind = selectedAction.value ? actionState.value?.kind : keepSaved ? macro.value?.stateKind : undefined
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
.action-warning {
  color: var(--color-text-subtle);
}

.settings-section {
  border: var(--border-width) solid var(--color-input-border);
  border-radius: var(--radius-md, 6px);
}

.settings-section > summary {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.6rem 0.75rem;
  cursor: pointer;
  list-style: none;
  user-select: none;
}

.settings-section > summary::-webkit-details-marker {
  display: none;
}

/* A chevron that turns when the section opens. */
.settings-section > summary::before {
  content: '';
  flex-shrink: 0;
  width: 0.4rem;
  height: 0.4rem;
  border-right: 2px solid var(--color-text-subtle);
  border-bottom: 2px solid var(--color-text-subtle);
  rotate: -45deg;
  transition: rotate 0.15s;
}

.settings-section[open] > summary::before {
  rotate: 45deg;
}

.section-title {
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--color-text-label);
  white-space: nowrap;
}

/* Only while folded: open, the settings say it themselves. */
.section-summary {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--color-text-subtle);
  font-size: 0.8rem;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.settings-section[open] .section-summary {
  display: none;
}

.swatch {
  flex-shrink: 0;
  width: 0.75rem;
  height: 0.75rem;
  margin-right: 0.25rem;
  border-radius: 3px;
  border: 1px solid rgb(0 0 0 / 0.2);
}

.section-body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 0 0.75rem 0.75rem;
}
</style>
