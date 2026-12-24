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
import type { ActionAppearance, ActionStateReading, ActionStateValue, MediaInfo } from '../shared/types/actionState'
import type { ActionOption, Availability, PluginActionManifest, PluginManifest, PluginOS } from '../shared/types/plugin'
import type { PowerBehaviorInfo, PowerState } from '../shared/types/power'
import type { PluginTestResult } from '../shared/protocol/plugins'

export type {
  ActionLayout,
  ActionSetting,
  ActionOption,
  ActionStateInfo,
  ActionStateValue,
  ActionStateReading,
  ActionAppearance,
  MediaInfo,
  Availability,
  PluginManifest,
  PluginOS,
  PluginTestResult,
  PowerBehaviorInfo,
  PowerState,
}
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
   * Run the steps in one of this action's settings of type `steps`, by its key.
   * MacroTouch runs them, on whichever computers they name. Resolves when they
   * have all finished; rejects when one fails. A long run outlives the action's
   * own 30 seconds, so return without waiting if that is fine.
   */
  runSteps(key: string): Promise<void>
}

/** What it returns is the step's output in a Multi-Step macro. */
export type ActionHandler = (parameters: Parameters, ctx: ActionContext) => unknown | Promise<unknown>

/** A code-side check: same result shape as the manifest's templated checks. */
export type CodeCheck = (ctx: PluginContext, parameters?: Parameters) => Availability | Promise<Availability>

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
