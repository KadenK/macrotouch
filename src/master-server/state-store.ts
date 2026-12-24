import type { InstalledPlugin, Macro, MacroScreen, MacroState, Position, ScreenRow } from '../../packages/shared/types'
import { applyAssignments, fits, isUnitSpan, planMove, resolveLayout } from '../../packages/shared/layout'
import type { ProtocolError, StateCommand, StatePatch } from '../../packages/shared/protocol'
import { emptyState } from './state-file'

/**
 * The layout, macros, settings and plugins in use, held in memory.
 *
 * An edit arrives as a command. It is checked against what is here now, and either refused with a reason or
 * carried out, in which case the answer is a patch with everything it touched.
 */

type Command<T extends StateCommand['type']> = Extract<StateCommand, { type: T }>
type Outcome = StatePatch | ProtocolError

const refuse = (code: ProtocolError['code'], message: string): ProtocolError => ({ code, message })

export function isProtocolError(value: unknown): value is ProtocolError {
  const { code, message } = (value ?? {}) as Partial<ProtocolError>
  return typeof code === 'string' && typeof message === 'string'
}

/** The screen with one entry per column in every row, `''` for an empty cell, and at least as many rows as its size. */
export function normalizeScreen(screen: MacroScreen): MacroScreen {
  const saved: Partial<ScreenRow>[] = Array.isArray(screen.macroRows) ? screen.macroRows : []
  const macroRows = Array.from({ length: Math.max(saved.length, screen.size.rows) }, (_row, row): ScreenRow => {
    const ids = saved[row]?.macrosIds
    // Filled up to the width: a hole left by adding columns would be saved as null.
    return {
      macrosIds: Array.from(
        { length: screen.size.columns },
        (_id, column) => (Array.isArray(ids) && ids[column]) || '',
      ),
    }
  })
  return { ...screen, macroRows }
}

const idAt = (screen: MacroScreen, { row, column }: Position) => screen.macroRows[row]!.macrosIds[column]
const putAt = (screen: MacroScreen, { row, column }: Position, macroId: string) => {
  screen.macroRows[row]!.macrosIds[column] = macroId
}
const without = <T>(record: Record<string, T>, removed: ReadonlySet<string>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => !removed.has(id)))

const nothingChanged = (): StatePatch => ({ type: 'state-patch' })
const screenChanged = (screen: MacroScreen): StatePatch => ({ type: 'state-patch', screens: { [screen.id]: screen } })

export class StateStore {
  constructor(private state: MacroState = emptyState()) {}

  getState(): MacroState {
    return this.state
  }

  /** Swaps in a whole new state, from a backup. */
  replace(state: MacroState): void {
    this.state = state
  }

  applyCommand(cmd: StateCommand): Outcome {
    switch (cmd.type) {
      case 'update-plugin': {
        const plugin =
          this.state.plugins && Object.hasOwn(this.state.plugins, cmd.pluginId)
            ? this.state.plugins[cmd.pluginId]
            : undefined
        if (!plugin) return refuse('unknown-plugin', `No plugin ${cmd.pluginId}`)
        if (plugin.settingFields?.some((field) => field.secret && Object.hasOwn(cmd.settings ?? {}, field.key)))
          return refuse('invalid-message', 'Secret settings cannot be stored')
        return this.upsertPlugin({
          ...plugin,
          enabled: cmd.enabled ?? plugin.enabled,
          settings: { ...plugin.settings, ...cmd.settings },
        })
      }
      case 'delete-plugin': {
        if (!this.state.plugins || !Object.hasOwn(this.state.plugins, cmd.pluginId))
          return refuse('unknown-plugin', `No plugin ${cmd.pluginId}`)
        const { [cmd.pluginId]: _removed, ...remaining } = this.state.plugins
        this.state.plugins = remaining
        return { type: 'state-patch', plugins: { [cmd.pluginId]: null } }
      }
      case 'upsert-macro':
        return this.saveMacro(cmd)
      case 'delete-macro':
        return this.deleteMacro(cmd)
      case 'move-macro':
        return this.moveMacro(cmd)
      case 'resize-macro':
        return this.resizeMacro(cmd)
      case 'upsert-screen':
        return this.saveScreen(cmd.screen)
      case 'delete-screen':
        return this.deleteScreen(cmd.screenId)
      case 'update-settings':
        this.state.settings = { ...this.state.settings, ...cmd.settings } as MacroState['settings']
        return { type: 'state-patch', settings: cmd.settings }
    }
  }

  upsertPlugin(plugin: InstalledPlugin): StatePatch {
    this.state.plugins ??= {}
    this.state.plugins[plugin.id] = plugin
    return { type: 'state-patch', plugins: { [plugin.id]: plugin } }
  }

  /** Carries out `edit` on a screen, if there is such a screen and all of `cells` are on it. */
  private onScreen(screenId: string, cells: Position[], edit: (screen: MacroScreen) => Outcome): Outcome {
    const screen = Object.hasOwn(this.state.screens, screenId) ? this.state.screens[screenId] : undefined
    if (!screen) return refuse('unknown-screen', `There is no screen ${screenId}`)
    const { rows, columns } = screen.size
    for (const { row, column } of cells) {
      // By the size: a grid that was shrunk can still have rows below it.
      const exists = [row, column].every(Number.isInteger) && row >= 0 && column >= 0 && row < rows && column < columns
      if (!exists) return refuse('invalid-message', `Screen ${screenId} has no cell in row ${row}, column ${column}`)
    }
    return edit(screen)
  }

  private saveMacro({ macro: edited, placement }: Command<'upsert-macro'>): Outcome {
    const save = (): StatePatch => {
      // Only resize-macro changes a span, so an edit that rebuilt the macro without one can't lose it.
      const { span: _ignored, ...rest } = edited
      const span = this.state.macros[edited.id]?.span
      const macro: Macro = span ? { ...rest, span } : rest
      this.state.macros[macro.id] = macro
      return { type: 'state-patch', macros: { [macro.id]: macro } }
    }
    if (!placement) return save()

    const { screenId, position } = placement
    return this.onScreen(screenId, [position], (screen) => {
      const owner = resolveLayout(screen, this.state.macros).owner[position.row]![position.column]
      if (owner && owner !== edited.id)
        return refuse('invalid-message', `Another macro is in row ${position.row}, column ${position.column}`)
      const patch = save()
      putAt(screen, position, edited.id)
      return { ...patch, ...screenChanged(screen) }
    })
  }

  private deleteMacro({ screenId, position }: Command<'delete-macro'>): Outcome {
    return this.onScreen(screenId, [position], (screen) => {
      const macroId = idAt(screen, position)
      if (!macroId) return nothingChanged()
      putAt(screen, position, '')
      this.state.macros = without(this.state.macros, new Set([macroId]))
      return { ...screenChanged(screen), macros: { [macroId]: null } }
    })
  }

  private moveMacro({ screenId, from, to }: Command<'move-macro'>): Outcome {
    return this.onScreen(screenId, [from, to], (screen) => {
      // The macro goes if its cells are free, or swaps with the one macro in the way.
      // If it can't, nothing changes.
      const plan = idAt(screen, from) && planMove(screen, this.state.macros, from, to)
      if (!plan) return nothingChanged()
      applyAssignments(screen, plan)
      return screenChanged(screen)
    })
  }

  private resizeMacro({ screenId, position, span, anchor = position }: Command<'resize-macro'>): Outcome {
    return this.onScreen(screenId, [position, anchor], (screen) => {
      const placed = resolveLayout(screen, this.state.macros).placements.find(
        (p) => p.row === position.row && p.column === position.column,
      )
      const macro = placed && this.state.macros[placed.macroId]
      if (!macro) return refuse('unknown-macro', `No macro starts in row ${position.row}, column ${position.column}`)
      if (!fits(screen, this.state.macros, macro.id, anchor, span))
        return refuse('invalid-message', `There is no room for ${span.columns} by ${span.rows} cells there`)

      const { span: _old, ...rest } = macro
      const next: Macro = isUnitSpan(span) ? rest : { ...rest, span: { rows: span.rows, columns: span.columns } }
      this.state.macros[macro.id] = next
      const patch: StatePatch = { type: 'state-patch', macros: { [macro.id]: next } }
      if (anchor.row === position.row && anchor.column === position.column) return patch
      applyAssignments(screen, [{ macroId: macro.id, from: position, to: anchor }])
      return { ...patch, ...screenChanged(screen) }
    })
  }

  private saveScreen(edited: MacroScreen): StatePatch {
    const screen = normalizeScreen(edited)
    this.state.screens[screen.id] = screen
    return screenChanged(screen)
  }

  private deleteScreen(screenId: string): Outcome {
    return this.onScreen(screenId, [], (screen) => {
      // Deleting a screen deletes every macro placed on it.
      const placed = screen.macroRows.flatMap((row) => row.macrosIds).filter((id) => this.state.macros[id])
      this.state.macros = without(this.state.macros, new Set(placed))
      this.state.screens = without(this.state.screens, new Set([screenId]))
      const patch: StatePatch = { type: 'state-patch', screens: { [screenId]: null } }
      if (placed.length) patch.macros = Object.fromEntries(placed.map((id) => [id, null]))
      return patch
    })
  }
}
