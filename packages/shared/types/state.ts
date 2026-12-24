import type { Color } from './common'
import type { Macro } from './macro'
import type { MacroScreen } from './screen'
import type { InstalledPlugin } from './plugin'

export interface MacroSettings {
  defaultScreenBgColor: Color
  defaultScreenSize: { rows: number; columns: number }
  /** Default macro colors given to every newly created screen. */
  defaultMacroIconColor: Color
  defaultMacroBackgroundColor: Color
  swipeToChangeScreens: boolean
  hideBlankButtons: boolean
  /** Vibrate phone on button press. */
  buttonHaptics: boolean
  attemptFullscreen: boolean
  /** Show macro names under the buttons in the editor. */
  showEditorLabels: boolean
  /** Show macro names under the buttons on the remote. */
  showRemoteLabels: boolean
  /** Let other devices use the app without encryption, for those that can't open the HTTPS page. */
  allowHttp: boolean
}

export function createDefaultSettings(): MacroSettings {
  return {
    defaultScreenBgColor: { r: 240, g: 240, b: 240 },
    defaultScreenSize: { rows: 3, columns: 5 },
    defaultMacroIconColor: { r: 0, g: 0, b: 0 },
    defaultMacroBackgroundColor: { r: 255, g: 255, b: 255 },
    swipeToChangeScreens: true,
    hideBlankButtons: true,
    buttonHaptics: true,
    attemptFullscreen: true,
    showEditorLabels: false,
    showRemoteLabels: false,
    allowHttp: false,
  }
}

export interface MacroState {
  macros: Record<string, Macro>
  screens: Record<string, MacroScreen>
  settings?: MacroSettings
  /** Installed (non-built-in) plugins, by id. The master is the source of truth. */
  plugins?: Record<string, InstalledPlugin>
}
