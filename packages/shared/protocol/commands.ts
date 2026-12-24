import type { Macro, MacroSpan } from '../types/macro'
import type { MacroScreen, Position } from '../types/screen'
import type { MacroSettings } from '../types/state'

/**
 * What an editor sends for each change the user makes. The master answers all pages with a `state-patch`, or this one
 * with an `error`.
 */

/** The cell for a macro. */
export interface MacroPlacement {
  screenId: string
  position: Position
}

/** Save a macro. A new one comes with the cell to put it in. */
export interface UpsertMacroCommand {
  type: 'upsert-macro'
  macro: Macro
  placement?: MacroPlacement
}

/** Delete the macro in a cell. */
export interface DeleteMacroCommand {
  type: 'delete-macro'
  screenId: string
  position: Position
}

/** Move a macro to another cell of its screen, or swap it with the one there. */
export interface MoveMacroCommand {
  type: 'move-macro'
  screenId: string
  from: Position
  to: Position
}

/**
 * Resize the macro whose top-left cell is `position`, to cover `span` cells.
 * `anchor` is its new top-left cell when a top or left edge moved; it defaults to `position`.
 */
export interface ResizeMacroCommand {
  type: 'resize-macro'
  screenId: string
  position: Position
  span: MacroSpan
  anchor?: Position
}

/** Save a screen, new or not. */
export interface UpsertScreenCommand {
  type: 'upsert-screen'
  screen: MacroScreen
}

/** Delete a screen together with its macros. */
export interface DeleteScreenCommand {
  type: 'delete-screen'
  screenId: string
}

/** Change the settings that are in it, and only those. */
export interface UpdateSettingsCommand {
  type: 'update-settings'
  settings: Partial<MacroSettings>
}

/**
 * Enable or disable an installed plugin, or change its non-secret settings.
 * Fields left out keep their value; `settings` keys are merged.
 */
export interface UpdatePluginCommand {
  type: 'update-plugin'
  pluginId: string
  enabled?: boolean
  settings?: Record<string, unknown>
}

/** Uninstall a plugin from the master and every action server. */
export interface DeletePluginCommand {
  type: 'delete-plugin'
  pluginId: string
}

export type StateCommand =
  | UpsertMacroCommand
  | DeleteMacroCommand
  | MoveMacroCommand
  | ResizeMacroCommand
  | UpsertScreenCommand
  | DeleteScreenCommand
  | UpdateSettingsCommand
  | UpdatePluginCommand
  | DeletePluginCommand
