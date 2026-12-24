import { defineComponent, h, markRaw, shallowRef } from 'vue'
import type { Component } from 'vue'
import {
  colorLevels,
  compatibleFaces,
  faceStyle,
  resolveFace,
  type ColorLevelsSetting,
  type FaceDescriptor,
  type FacePart,
  type FaceSetting,
  type FaceStyle,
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
 * in its face block in order; the macro holds their values (`components/macro/settings/`). Standard faces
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

/** An action's made-up `preview` reading, shaped like a live one, so faces draw it the same way in the editor. */
export function previewEntry(state: Pick<ActionStateInfo, 'preview'> | undefined): ActionStateEntry | undefined {
  return state?.preview === undefined ? undefined : { key: '', nodeId: '', value: state.preview, updatedAt: 0 }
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

export type RangeSlot = 'none' | 'bottom' | 'center'

/** The styles of the slider and meter faces. */
export const RANGE_STYLES: readonly (FaceStyle & { id: SliderLayout })[] = [
  { id: 'circular', label: 'Ring', icon: 'mt:style-ring' },
  { id: 'horizontal', label: 'Bar', icon: 'mt:style-bar' },
  { id: 'vertical', label: 'Tall bar', icon: 'mt:style-tall-bar' },
]

/** What a ring or bar shows. Each style has its own. */
export interface RangeContents {
  /** Where a ring puts the macro's icon, if anywhere. A bar has it at its start, unless `none`. */
  iconSlot: RangeSlot
  /** Where a ring writes the reading, if anywhere. A bar has it at its end, unless `none`. */
  valueSlot: RangeSlot
  /** What is written: the percentage, or the reading's own text (`15.9 GB`) where the action gives one. */
  show: 'percent' | 'text'
}

/**
 * The value of the `slider` and `meter` face settings: how a 0-to-1 reading is
 * drawn by the slider face and its read-only twin, the meter face. Read it with
 * {@link rangeLook}.
 */
export interface RangeFaceSetting {
  /** What each style shows, by its id, where the user or the editor set it. */
  styles?: Partial<Record<SliderLayout, Partial<RangeContents>>>
  /** The action's own preferred layout, copied from its state when the editor saved. The remote has no catalog. */
  defaultLayout?: SliderLayout
  /** The state is read-only, so a tap can run the action without a value. Copied from it like `defaultLayout`. */
  tap?: boolean
  /** From before styles: the layout, and what its ring showed. Bars only ever showed the icon. */
  layout?: 'auto' | SliderLayout
  iconSlot?: RangeSlot
  valueSlot?: RangeSlot
  show?: 'percent' | 'text'
}

const BAR_CONTENTS = { iconSlot: 'bottom', valueSlot: 'none' } as const
/** What each style shows until the user changes it, and the style of a square cell. */
const RANGE_DEFAULTS = {
  // The ring itself is the control, so it only has the icon, in its gap.
  slider: {
    square: 'horizontal',
    circular: { iconSlot: 'bottom', valueSlot: 'none' },
    horizontal: BAR_CONTENTS,
    vertical: BAR_CONTENTS,
  },
  // Reading it is the point, so the ring has the number in its centre.
  meter: {
    square: 'circular',
    circular: { iconSlot: 'bottom', valueSlot: 'center' },
    horizontal: BAR_CONTENTS,
    vertical: BAR_CONTENTS,
  },
} as const

/**
 * How a macro's slider or meter is drawn: its style, and what that style shows.
 * The style is the user's choice, else the action's default, else by shape: a
 * wide cell is horizontal and a tall one vertical; a square one is a ring to
 * view, a bar to use. The editor passes the action's state, whose defaults may
 * not be saved on the macro yet.
 */
export function rangeLook(
  key: 'slider' | 'meter',
  macro: Pick<Macro, 'faceSettings' | 'span'>,
  state?: ActionStateInfo,
): RangeContents & { style: SliderLayout; tap: boolean } {
  const saved = (macro.faceSettings?.[key] ?? {}) as RangeFaceSetting
  const defaults = RANGE_DEFAULTS[key]
  const { rows, columns } = macro.span ?? { rows: 1, columns: 1 }
  const style =
    RANGE_STYLES.find((item) => item.id === macro.faceSettings?.style)?.id ??
    (saved.layout && saved.layout !== 'auto' ? saved.layout : undefined) ??
    state?.defaultLayout ??
    saved.defaultLayout ??
    (rows > columns ? 'vertical' : columns > rows ? 'horizontal' : defaults.square)
  const own = { ...(style === 'circular' ? saved : {}), ...saved.styles?.[style] }
  return {
    style,
    iconSlot: own.iconSlot ?? defaults[style].iconSlot,
    valueSlot: own.valueSlot ?? defaults[style].valueSlot,
    // Readings that carry text start on it in the editor, which then saves that.
    show: own.show ?? (state?.readingText ? 'text' : 'percent'),
    tap: saved.tap === true,
  }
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

export interface MacroFace extends FaceDescriptor {
  label: string
  /** Stands for the face where the user chooses one, if it has no styles. */
  icon?: string
  /** The style a macro has before the user picks one, where that isn't simply the first. */
  startingStyle?: (macro: Macro, state: ActionStateInfo | undefined) => string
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

/** The color levels to start editing from: the user's, else the action's defaults. */
export function startingLevels(macro: Macro, state: ActionStateInfo | undefined): ColorLevelsSetting {
  const saved = macro.faceSettings?.levels as Partial<ColorLevelsSetting> | undefined
  if (saved?.custom) return { levels: colorLevels(macro), custom: true }
  return { levels: state?.defaultLevels ?? colorLevels(macro) }
}

const standardFaces: MacroFace[] = [
  {
    id: 'core/icon',
    label: 'Icon',
    icon: 'ic:round-image',
    accepts: ['none', 'toggle'],
    display: IconFace,
    settings: ['icon', 'colors', 'stateIcons'],
  },
  {
    id: 'core/value',
    label: 'Text',
    icon: 'ic:round-text-fields',
    accepts: ['text'],
    display: ValueFace,
    settings: ['colors', 'text', 'idle'],
  },
  {
    id: 'core/slider',
    label: 'Slider',
    accepts: ['range'],
    setsValue: true,
    styles: RANGE_STYLES,
    startingStyle: (macro, state) => rangeLook('slider', macro, state).style,
    display: SliderFace,
    settings: ['icon', 'colors', 'slider', 'levels'],
  },
  {
    id: 'core/meter',
    label: 'Meter',
    accepts: ['range'],
    styles: RANGE_STYLES,
    startingStyle: (macro, state) => rangeLook('meter', macro, state).style,
    display: MeterFace,
    settings: ['icon', 'colors', 'meter', 'idle', 'levels'],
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

/** One look the editor offers: a face, in one of its styles if it has any. */
export interface FaceLook {
  face: MacroFace
  style?: FaceStyle
}

/**
 * Every look to choose from among some faces. A face that only displays is
 * left out beside one with the same styles that can also be used (the meter
 * beside the slider), unless it is the one in use.
 */
export function faceLooks(faces: readonly MacroFace[], currentFaceId: string): FaceLook[] {
  const isTwin = (face: MacroFace) =>
    !!face.styles && !face.setsValue && faces.some((other) => other.setsValue && other.styles === face.styles)
  return faces
    .filter((face) => face.id === currentFaceId || !isTwin(face))
    .flatMap((face): FaceLook[] => (face.styles?.length ? face.styles.map((style) => ({ face, style })) : [{ face }]))
}

/** The id of the style a macro is drawn in by a face, if the face has any. */
export function currentStyle(face: MacroFace, macro: Macro, state: ActionStateInfo | undefined): string | undefined {
  return face.startingStyle?.(macro, state) ?? faceStyle(macro, face.styles)
}

/**
 * The face settings the editor shows for a face. `stateIcons` only applies to
 * toggle actions, and then holds every icon and color, so `icon` and `colors`
 * are dropped.
 */
export function faceSettingsFor(face: MacroFace, kind?: ActionStateKind): FaceSetting[] {
  const perState = kind === 'toggle' && face.settings.includes('stateIcons')
  return face.settings.filter((setting) =>
    setting === 'stateIcons' ? perState : setting === 'icon' || setting === 'colors' ? !perState : true,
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
      ...(face.icon ? { icon: face.icon } : {}),
      ...(face.styles ? { styles: face.styles } : {}),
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
