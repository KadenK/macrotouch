/**
 * MacroTouch plugin SDK: the code-side contract between a plugin's `server.mjs`
 * and the action server that loads it. Guide: `docs/plugin-system.md`.
 *
 * Plugins only touch the OS through what they import themselves or what `ctx`
 * gives them, so the host can later move each plugin into its own process
 * without changing plugin code.
 *
 * Built-in plugins in `packages/plugins/core-*` import this by path. A third-party
 * plugin installs `@macrotouch/plugin-sdk` from npm and bundles it (it is types plus a few small helpers).
 */
import type { OSPlatform } from '../shared/platform'
import type { ActionLayout, ActionSetting, ActionStateInfo } from '../shared/types/action'
import type { ActionAppearance, ActionStateReading } from '../shared/types/actionState'
import type { Macro } from '../shared/types/macro'
import type { ActionOption, Availability, PluginActionManifest, PluginOS } from '../shared/types/plugin'
import type { PowerState } from '../shared/types/power'
import type { PluginTestResult } from '../shared/protocol/plugins'

export type { OSPlatform, PluginTestResult }
/** Actions: their settings, layouts and live state. */
export type {
  ActionLayout,
  ActionSetting,
  ActionStateInfo,
  ActionStateKind,
  PluginActionSetting,
  SliderLayout,
  StandardActionSetting,
} from '../shared/types/action'
export type {
  ActionAppearance,
  ActionStateEntry,
  ActionStateReading,
  ActionStateValue,
  JsonValue,
  MediaInfo,
} from '../shared/types/actionState'
export type { Color } from '../shared/types/common'
export type { Icon, Macro } from '../shared/types/macro'
export type { Step } from '../shared/types/steps'
/** The manifest, in `package.json`. */
export type {
  ActionOption,
  Availability,
  AvailabilityStatus,
  CheckRef,
  CheckSpec,
  FaceAccepts,
  FaceSetting,
  PerOS,
  PluginActionManifest,
  PluginFaceManifest,
  PluginFaceSetting,
  PluginManifest,
  PluginOS,
  PluginPowerBehaviorManifest,
  PluginSettingField,
  StandardFaceSetting,
} from '../shared/types/plugin'
export type { AwayState, PowerBehaviorInfo, PowerState } from '../shared/types/power'
export { ActionType } from '../shared/types/action'
/** For a face's `ui.mjs`: which of its declared parts a macro shows (the `parts` face setting). */
export { shownFaceParts, type FacePart } from '../shared/types/plugin'
/** For a face's `ui.mjs`: which of its declared styles a macro is drawn in. */
export { faceStyle, type FaceStyle } from '../shared/types/plugin'
/** For a face's `ui.mjs` that draws a range: its value and text, and the color its `levels` face setting gives it. */
export { rangeValue, rangeText, type RangeReading } from '../shared/types/action'
export { colorLevels, levelColor, type ColorLevel } from '../shared/types/plugin'

export type Parameters = Record<string, unknown> | undefined

/** What the host gives a plugin. One per plugin, created before `activate`. */
export interface PluginContext {
  pluginId: string
  platform: OSPlatform
  /** Non-secret settings, system-wide (from the master). Updated in place when they change. */
  settings: Record<string, unknown>
  /** Secrets from this action server's 0600 file. Updated in place when they change. */
  secrets: Record<string, string>
  /** A folder the plugin may keep files in. */
  dataDir: string
  log: Pick<Console, 'log' | 'warn' | 'error'>
  /** Run a shell command; resolves with stdout, rejects on a non-zero exit. */
  exec(command: string): Promise<string>
  /** Run a program without a shell; resolves with stdout, rejects on failure (ENOENT included). */
  spawn(command: string, args: string[]): Promise<string>
}

/** What a running action gets: the plugin's context, plus what only makes sense during a run. */
export interface ActionContext extends PluginContext {
  /**
   * Aborted when the action's 30 seconds are up, or MacroTouch quits. What `exec` and `spawn` started is killed then, but your own
   * code goes on, so pass this to `fetch` and the like, or check `signal.aborted` in a loop.
   */
  signal: AbortSignal
  /**
   * Run the steps in one of this action's settings of type `steps`, by its key.
   * MacroTouch runs them, on whichever computers they name. Resolves when they
   * have all finished; rejects when one fails. Call it while `execute` is
   * running. Waiting for it counts toward the action's 30 seconds, but the steps
   * don't: they go on after the action has returned or run out of time.
   */
  runSteps(key: string): Promise<void>
}

/** What it returns is the step's output in a Multi-Step macro. */
export type ActionHandler = (parameters: Parameters, ctx: ActionContext) => unknown | Promise<unknown>

/** A code-side check: same result shape as the manifest's templated checks. */
export type CodeCheck = (ctx: PluginContext) => Availability | Promise<Availability>

/** Live state, polled with `get` or pushed with `subscribe` (at least one). */
export interface PluginActionState extends ActionStateInfo {
  get?(parameters: Parameters, ctx: PluginContext): ActionStateReading | Promise<ActionStateReading>
  /** Call `emit` on every change; return a function that stops. */
  subscribe?(
    parameters: Parameters,
    emit: (value: ActionStateReading, appearance?: ActionAppearance) => void,
    ctx: PluginContext,
  ): () => void
}

export interface PluginAction extends PluginActionManifest {
  /** Short id; the full id is `<pluginId>/<id>`. */
  id: string
  label: string
  /** What the user sets for each macro, in order. Their values arrive as `parameters`. */
  settings?: ActionSetting[]
  /** How the macro editor arranges the settings and the face. Left out: two columns. */
  layout?: ActionLayout
  /** Runs on every supported OS. Give this or `impl`. */
  execute?: ActionHandler
  /** Per-OS code; an OS with no entry is unsupported. */
  impl?: Partial<Record<PluginOS, ActionHandler>>
  states?: PluginActionState[]
  /** Escape hatch for compatibility the manifest's checks can't express. */
  check?: CodeCheck
  /** Escape hatch for readiness the manifest's checks can't express. */
  isReady?: CodeCheck
  /** Runtime options for settings marked `dynamicOptions`, by setting key. */
  options?: Record<string, (parameters: Parameters, ctx: PluginContext) => ActionOption[] | Promise<ActionOption[]>>
}

export interface PluginActivation {
  dispose?(): void | Promise<void>
}

/** The default export of a plugin's server entry. */
export interface PluginModule {
  actions: PluginAction[]
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- activate may return nothing
  activate?(ctx: PluginContext): void | PluginActivation | Promise<void | PluginActivation>
  /** Plugin-wide code check. */
  check?: CodeCheck
  isReady?: CodeCheck
  /**
   * Called after `ctx.settings` or `ctx.secrets` change. Without it, the host
   * disposes the plugin's activation and calls `activate` again.
   */
  onSettingsChanged?(ctx: PluginContext): void | Promise<void>
  /**
   * A connection test the user can run from Settings → Plugins ("Test
   * connection"). Check the real thing now, without caching, and say what's
   * wrong in words: "Home Assistant rejected the access token", not "failed".
   * Readiness is rechecked afterwards.
   */
  test?(ctx: PluginContext): PluginTestResult | Promise<PluginTestResult>
}

export const definePlugin = (plugin: PluginModule): PluginModule => plugin
export const defineAction = (action: PluginAction): PluginAction => action

export const ok = (): Availability => ({ status: 'available' })
export const notReady = (message: string, hint?: string): Availability => ({ status: 'not-ready', message, hint })
export const missing = (message: string, hint?: string): Availability => ({
  status: 'missing-dependency',
  message,
  hint,
})

// --- What MacroTouch sets on the custom elements in `ui.mjs`, as properties, again whenever they change. ---

/** On a face. It dispatches `trigger` (`detail`: an {@link ActionStateValue}, or nothing) to run the action. */
export interface FaceElementProps {
  /** Without the action's settings, which a remote doesn't get. */
  macro: Omit<Macro, 'parameters' | 'stateKey'>
  /** The latest live reading. In the editor, the state's `preview`; absent when there is none. */
  entry?: { value: ActionStateReading; appearance?: ActionAppearance }
  /** `edit` in the editor, where a tap must not run anything. */
  mode: 'interact' | 'edit'
  /** Whether to draw the macro's name. */
  showLabel: boolean
}

/** On your own control for a face setting. It dispatches `change` (`detail`: the new value, any JSON). */
export interface FaceSettingElementProps {
  macro: Macro
  /** The live state the face draws, if the action has one. */
  state?: ActionStateInfo
  /** What it saved before. */
  value?: unknown
}

/** On your own control for an action setting. It dispatches `change` (`detail`: the new value, any JSON). */
export interface ActionSettingElementProps {
  value?: unknown
  /** Every setting's value, by key. */
  parameters: Record<string, unknown>
  /** The setting's `options`, or those from the action's `options` when it is `dynamicOptions`. */
  options: (string | ActionOption)[]
}

/** On your own layout. */
export interface LayoutElementProps {
  parameters: Record<string, unknown>
}

/** On a power behavior, just after it is connected. */
export interface PowerBehaviorElementProps {
  state: PowerState
  /** Undefined for the first state since the page loaded or began following the computer. */
  prevState?: PowerState
  settings: Record<string, unknown>
}
