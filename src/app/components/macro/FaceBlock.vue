<template>
  <div :class="['face-block', { 'face-block--compact': compact }]">
    <!-- A picture of the macro, which the settings for its icon draw themselves, and its colors. -->
    <div class="look">
      <MacroPreview
        v-if="!hasIcon"
        :macro="macro"
        :entry="previewEntry(state)"
        :max-width="160"
        :max-height="80"
        label
      />
      <component
        :is="faceSettingComponent(setting)"
        v-for="setting in lookSettings"
        :key="`${resetKey}:${faceSettingId(setting)}`"
        v-model:base="base"
        v-model:state-appearance="stateAppearance"
        :face-settings="faceSettings"
        :macro="macro"
        :state="state"
        :setting="setting"
        :parts="face.parts"
        @update:face-settings="saveSetting(setting, $event)"
      />
    </div>
    <!-- The rest, the color levels beside the other settings where there is room. -->
    <div v-if="sections.length" class="face-sections">
      <section v-for="section in sections" :key="section.id" class="face-section">
        <FaceLookPicker
          v-if="section.id === 'display' && choice"
          :faces="faces"
          :face="face"
          :states="states"
          :macro="macro"
          @pick="pick"
        />
        <div v-if="section.settings.length" :class="['fields', { 'fields--half': sections.length > 1 }]">
          <component
            :is="faceSettingComponent(setting)"
            v-for="setting in section.settings"
            :key="`${resetKey}:${faceSettingId(setting)}`"
            v-model:base="base"
            v-model:state-appearance="stateAppearance"
            :face-settings="faceSettings"
            :macro="macro"
            :state="state"
            :setting="setting"
            :parts="face.parts"
            @update:face-settings="saveSetting(setting, $event)"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import type { ActionStateInfo, Macro } from '~~/packages/shared/types'
import type { FaceSetting } from '~~/packages/shared/types/plugin'
import {
  faceLooks,
  faceSettingId,
  previewEntry,
  type BaseFaceSettings,
  type MacroFace,
  type StateAppearance,
} from '~/composables/useMacroFace'
import FaceLookPicker from './FaceLookPicker.vue'
import MacroPreview from './MacroPreview.vue'
import IconSetting from './settings/IconSetting.vue'
import ColorSetting from './settings/ColorSetting.vue'
import StateIconSetting from './settings/StateIconSetting.vue'
import TextSetting from './settings/TextSetting.vue'
import RangeSetting from './settings/RangeSetting.vue'
import LevelsSetting from './settings/LevelsSetting.vue'
import IdleSetting from './settings/IdleSetting.vue'
import PartsSetting from './settings/PartsSetting.vue'
import PluginFaceSetting from './settings/PluginFaceSetting.vue'

/**
 * The macro's face in the editor: which one, and its face settings. One block,
 * which the action's layout places as a whole (the `face` slot), so any face
 * works with any layout.
 */
const props = defineProps<{
  /** The faces to choose from. */
  faces: MacroFace[]
  /** The one the macro is drawn with. */
  face: MacroFace
  /** Its face settings that apply, in its order. */
  settings: FaceSetting[]
  /** The live state it draws, if any. */
  state?: ActionStateInfo
  /** Every live state the action offers, for the other faces. */
  states: ActionStateInfo[]
  /** The values of the face settings, by key. */
  faceSettings?: Record<string, unknown>
  /** The macro as edited so far. */
  macro: Macro
  /** Changes when the face settings must set themselves up afresh: another action, state or face. */
  resetKey: string
}>()
const faceId = defineModel<string | undefined>('faceId')
const base = defineModel<BaseFaceSettings>('base', { required: true })
const stateAppearance = defineModel<StateAppearance | undefined>('stateAppearance')
const emit = defineEmits<{
  /** A face setting's new value, under its own key. The face's style is one, `style`. */
  setting: [key: string, value: unknown]
}>()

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
/**
 * Passes on only the setting's own value. Several settings save as they
 * open, each with the others' values from before, and must not undo each other.
 */
function saveSetting(setting: FaceSetting, values: Record<string, unknown> | undefined) {
  const key = faceSettingId(setting)
  emit('setting', key, values?.[key])
}
/** The editor component for a face setting. */
function faceSettingComponent(setting: FaceSetting) {
  return typeof setting === 'string' ? standardSettings[setting] : PluginFaceSetting
}

/** The face settings that make up the macro's look, shown together. */
const LOOK_SETTINGS: readonly FaceSetting[] = ['icon', 'colors', 'stateIcons']
const lookSettings = computed(() => props.settings.filter((setting) => LOOK_SETTINGS.includes(setting)))
const otherSettings = computed(() => props.settings.filter((setting) => !LOOK_SETTINGS.includes(setting)))
const hasIcon = computed(() => lookSettings.value.some((setting) => setting !== 'colors'))
/** Whether there is more than one way for the macro to look. */
const choice = computed(() => faceLooks(props.faces, props.face.id).length > 1)
function pick(id: string, style: string | undefined) {
  faceId.value = id
  if (style) emit('setting', 'style', style)
}

/** How it looks, then its color levels, which are a list of their own. */
const sections = computed(() =>
  [
    { id: 'display', settings: otherSettings.value.filter((setting) => setting !== 'levels') },
    { id: 'levels', settings: otherSettings.value.filter((setting) => setting === 'levels') },
  ].filter((section) => section.settings.length || (section.id === 'display' && choice.value)),
)
/** Just a few fields (Now Playing), so they go in line with the colors. */
const compact = computed(() => !choice.value && !hasIcon.value && sections.value.length <= 1)
</script>

<style scoped>
/* The two-column layout spreads these parts over its own grid (see MacroBody). */
.face-block {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

/* The macro with its colors beside it. */
.look {
  display: flex;
  align-items: center;
  align-self: start;
  gap: 1rem;
}

.face-sections {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
  gap: 1.5rem 2rem;
  align-items: start;
  margin-top: 0.5rem;
  padding-top: 1.5rem;
  border-top: var(--border-width) solid var(--color-border);
}

.face-section {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

/* As many columns as fit; a setting that needs the full width spans them itself. */
.fields,
.face-block--compact {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr));
  gap: 1rem;
  align-items: start;
}

.face-block--compact {
  grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
}

/* In half the width there are two columns, so an odd last field takes both. */
.fields--half > :last-child:nth-child(odd) {
  grid-column: 1 / -1;
}

.face-block--compact :is(.face-sections, .face-section, .fields) {
  display: contents;
}
</style>
