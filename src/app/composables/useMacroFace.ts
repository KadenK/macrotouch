import { defineComponent, h, markRaw, shallowRef } from 'vue'
import type { Component } from 'vue'
import {
  compatibleFaces,
  resolveFace,
  type FaceDescriptor,
  type FacePart,
  type FaceSetting,
  type FaceTarget,
  type InstalledPlugin,
} from '~~/packages/shared/types/plugin'
import type {
  ActionAppearance,
  ActionStateEntry,
  ActionStateInfo,
  ActionStateKind,
  ActionStateValue,
  Color,
  Icon,
  Macro,
} from '~~/packages/shared/types'
import type { SliderLayout } from '~~/packages/shared/types/action'
import IconFace from '~/components/macro/faces/IconFace.vue'
import MediaFace from '~/components/macro/faces/MediaFace.vue'
import SliderFace from '~/components/macro/faces/SliderFace.vue'
import MeterFace from '~/components/macro/faces/MeterFace.vue'
import ValueFace from '~/components/macro/faces/ValueFace.vue'
import PluginElement from '~/components/macro/PluginElement.vue'

/** For plugin faces: the URL to draw when `macro.icon` is a custom image (undefined otherwise). */
export { macroImageSrc } from '~/composables/useMacroImage'

/**
 * Faces.
 *
 * A macro is a button on a screen with a chosen action and a configured face.
 * Its face is the visible part, drawn in its cell on the editor grid and on the
 * remote. The action (or its state) names the face it starts with
 * (`ActionDescriptor.face`, `ActionStateInfo.face`), else the default for its
 * live state; the user can pick any face that can draw one of the states it
 * offers (`accepts`), a plugin's included. The face picks the state, so the
 * editor saves both on the macro (`Macro.face`, `Macro.stateKind`), since the
 * remote has no catalog.
 *
 * Each face lists the face settings it depends on, which the macro editor shows
 * on its right side in order; the macro holds their values (`components/macro/face-settings/`). Standard faces
 * live in `components/macro/faces/`; plugin faces are custom elements from the
 * plugin's `ui.mjs`.
 */

/** The face settings every macro has: one icon and two colors. */
export interface BaseFaceSettings {
  icon: Icon
  iconColor: Color
  backgroundColor: Color
}

export interface MacroDisplayProps {
  macro: Macro
  mode: 'interact' | 'edit'
  /**
   * On the remote, the latest live reading for the macro's action. In the
   * editor, the action's made-up `preview` reading if it gives one; without it,
   * a face draws its own placeholder.
   */
  entry?: ActionStateEntry
  /** Whether to draw the macro's name. */
  showLabel: boolean
}

export type MacroDisplayEmits = {
  /** The user acted on the macro on the remote. `value` is for faces that set one, such as a plugin's dial. */
  trigger: [value?: ActionStateValue]
}

/** Icon and colors per live value, keyed by `String(value)`. Saved as `Macro.stateAppearance`. */
export type StateAppearance = Record<string, ActionAppearance>

/**
 * What every face setting component gets. Each one edits its part of the macro
 * through `v-model:base`, `v-model:state-appearance` or `v-model:face-settings`,
 * and is mounted fresh for each opening, action and state, so it may read them
 * once to set up its form.
 */
export interface FaceSettingProps {
  /** The action's live state for the chosen parameters. Absent when it reports none. */
  state?: ActionStateInfo
  /** The macro as edited so far. */
  macro: Macro
  /** The face's parts, for the `parts` face setting. */
  parts?: FacePart[]
}

/** The value of the `text` face setting, used by the value face. */
export interface TextFaceSetting {
  size: 'auto' | 'small' | 'medium' | 'large'
  prefix: string
  suffix: string
}
export function textFaceSetting(macro: Pick<Macro, 'faceSettings'>): TextFaceSetting {
  const saved = (macro.faceSettings?.text ?? {}) as Partial<TextFaceSetting>
  return { size: saved.size ?? 'auto', prefix: saved.prefix ?? '', suffix: saved.suffix ?? '' }
}

/**
 * The value of the `slider` and `meter` face settings: how a 0-to-1 reading is
 * drawn by the slider face and its read-only twin, the meter face.
 */
export interface RangeFaceSetting {
  /** `auto` picks by size, see {@link resolveRangeLayout}. */
  layout: 'auto' | SliderLayout
  /** Circular only: where the macro's icon goes. */
  iconSlot: 'bottom' | 'center'
  /** Circular only: where the reading is written, if anywhere. */
  valueSlot: 'none' | 'bottom' | 'center'
  /** What is written: the percentage, or the reading's own text (`15.9 GB`) where the action gives one. */
  show: 'percent' | 'text'
  /** The action's own preferred layout, copied from its state when the editor saved. The remote has no catalog. */
  defaultLayout?: SliderLayout
}

function rangeFaceSetting(
  saved: Partial<RangeFaceSetting>,
  defaults: Pick<RangeFaceSetting, 'iconSlot' | 'valueSlot'>,
): RangeFaceSetting {
  return {
    layout: saved.layout ?? 'auto',
    show: saved.show === 'text' ? 'text' : 'percent',
    iconSlot: saved.iconSlot ?? defaults.iconSlot,
    valueSlot: saved.valueSlot ?? defaults.valueSlot,
    ...(saved.defaultLayout ? { defaultLayout: saved.defaultLayout } : {}),
  }
}

/** The slider's: the icon in the ring's gap and no written value, since the ring itself is the control. */
export function sliderFaceSetting(macro: Pick<Macro, 'faceSettings'>): RangeFaceSetting {
  return rangeFaceSetting((macro.faceSettings?.slider ?? {}) as Partial<RangeFaceSetting>, {
    iconSlot: 'bottom',
    valueSlot: 'none',
  })
}

/** The meter's: the icon in the ring's gap and the reading in its centre, since reading it is the point. */
export function meterFaceSetting(macro: Pick<Macro, 'faceSettings'>): RangeFaceSetting {
  return rangeFaceSetting((macro.faceSettings?.meter ?? {}) as Partial<RangeFaceSetting>, {
    iconSlot: 'bottom',
    valueSlot: 'center',
  })
}

/**
 * The value of the `idle` face setting: what a macro shows on a remote while its
 * action has no reading (`null`, or none yet), such as nothing playing.
 *
 * `show` leaves it to the face, which draws its placeholder faded. `hide` draws
 * only the macro's background, for any face that lists `idle` (see `MacroCell`).
 */
export interface IdleFaceSetting {
  mode: 'show' | 'hide'
}
export function idleFaceSetting(macro: Pick<Macro, 'faceSettings'>): IdleFaceSetting {
  const saved = (macro.faceSettings?.idle ?? {}) as Partial<IdleFaceSetting>
  return { mode: saved.mode === 'hide' ? 'hide' : 'show' }
}

/** Whether a reading counts as idle: none yet, or `null`. */
export function isIdle(entry: ActionStateEntry | undefined): boolean {
  return entry?.value === undefined || entry.value === null
}

/**
 * The layout a slider or meter is drawn with: the user's choice, else the
 * action's default, else by shape. A wide cell is horizontal and a tall one
 * vertical; a square one is `square` (a ring to view, a bar to use).
 */
export function resolveRangeLayout(
  setting: RangeFaceSetting,
  span: { rows: number; columns: number } | undefined,
  square: SliderLayout,
): SliderLayout {
  if (setting.layout !== 'auto') return setting.layout
  if (setting.defaultLayout) return setting.defaultLayout
  const { rows, columns } = span ?? { rows: 1, columns: 1 }
  if (rows > columns) return 'vertical'
  if (columns > rows) return 'horizontal'
  return square
}

export interface MacroFace extends FaceDescriptor {
  label: string
  display: Component
  settings: FaceSetting[]
  /** What the `parts` face setting offers to leave out. */
  parts?: FacePart[]
}

/** The now-playing face's parts, each of which the user can leave out. */
export const MEDIA_FACE_PARTS: FacePart[] = [
  { id: 'artwork', label: 'Cover art' },
  { id: 'title', label: 'Title' },
  { id: 'artist', label: 'Artist' },
]

const standardFaces: MacroFace[] = [
  {
    id: 'core/icon',
    label: 'Icon',
    accepts: ['none', 'toggle'],
    display: IconFace,
    settings: ['icon', 'colors', 'stateIcons'],
  },
  { id: 'core/value', label: 'Value', accepts: ['text'], display: ValueFace, settings: ['colors', 'text', 'idle'] },
  {
    id: 'core/slider',
    label: 'Slider',
    accepts: ['range'],
    setsValue: true,
    display: SliderFace,
    settings: ['icon', 'colors', 'slider', 'levels'],
  },
  {
    id: 'core/meter',
    label: 'Meter',
    accepts: ['range'],
    display: MeterFace,
    settings: ['icon', 'colors', 'meter', 'levels', 'idle'],
  },
  {
    id: 'core/media',
    label: 'Now Playing',
    accepts: ['media'],
    display: MediaFace,
    settings: ['colors', 'parts', 'idle'],
    parts: MEDIA_FACE_PARTS,
  },
]
const pluginFaces = shallowRef<MacroFace[]>([])

/** Every face this app has: the standard ones, then those of plugins whose `ui.mjs` has loaded. */
export function allFaces(): MacroFace[] {
  return [...standardFaces, ...pluginFaces.value]
}

/**
 * The face to draw a macro with: the one named, once loaded, otherwise the
 * default for its live state ({@link resolveFace}).
 */
export function useMacroFace(faceId: string | undefined, kind?: ActionStateKind): MacroFace {
  const faces = allFaces()
  const id = resolveFace(faces, faceId, kind)
  return faces.find((face) => face.id === id) ?? standardFaces[0]!
}

/**
 * The faces the editor offers for an action, given the states it offers for
 * its parameters: those they name and the one it names first, then every other
 * that can draw one of them.
 */
export function facesFor(targets: readonly FaceTarget[], namedFaceId?: string): MacroFace[] {
  return compatibleFaces(allFaces(), targets, namedFaceId)
}

/**
 * The face settings the editor shows for a face. `stateIcons` only applies to
 * toggle actions, and then supplies the icons itself, so `icon` is dropped.
 */
export function faceSettingsFor(face: MacroFace, kind?: ActionStateKind): FaceSetting[] {
  const perState = kind === 'toggle' && face.settings.includes('stateIcons')
  return face.settings.filter((setting) =>
    setting === 'stateIcons' ? perState : setting === 'icon' ? !perState : true,
  )
}

/** The key a face setting's value is saved under in `Macro.faceSettings`. */
export function faceSettingId(setting: FaceSetting): string {
  return typeof setting === 'string' ? setting : setting.id
}

/** Register the faces of plugins whose `ui.mjs` has loaded. */
export function setPluginFaces(plugins: InstalledPlugin[]) {
  pluginFaces.value = plugins.flatMap((plugin) =>
    (plugin.faces ?? []).map((face) => ({
      id: `${plugin.id}/${face.id}`,
      // With the plugin's name, so two plugins' "Now Playing" faces can be told apart in the picker.
      label: `${face.label} (${plugin.label})`,
      settings: face.settings ?? ['colors'],
      ...(face.parts ? { parts: face.parts } : {}),
      ...(face.accepts ? { accepts: face.accepts } : {}),
      // The plugin's custom element, given the same props as the standard faces.
      display: markRaw(
        defineComponent({
          props: ['macro', 'entry', 'mode', 'showLabel'],
          emits: ['trigger'],
          setup(props, { emit }) {
            return () =>
              h(PluginElement, {
                tag: face.element,
                properties: { ...props },
                onTrigger: (value: unknown) => emit('trigger', value as ActionStateValue | undefined),
              })
          },
        }),
      ),
    })),
  )
}
