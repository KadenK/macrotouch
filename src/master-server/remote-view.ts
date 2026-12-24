import { createHmac, randomBytes } from 'node:crypto'
import type { ActionStateEntry, ActionStateKey, Macro, MacroState } from '../../packages/shared/types'
import { macroStateSource } from '../../packages/shared/types/steps'

/**
 * What a remote gets to know: how its macros look and where their readings are, not what they do. Commands,
 * typed text and steps stay with the master, which runs them from the macro's id.
 */

/** New at every start, as is everything a remote has: it gets a snapshot when it connects again. */
const secret = randomBytes(32)

/** Stands in for a reading's key, which spells out the action's settings. */
export const remoteKey = (key: ActionStateKey): ActionStateKey =>
  createHmac('sha256', secret).update(key).digest('base64url')

export const remoteEntry = (entry: ActionStateEntry): ActionStateEntry => ({ ...entry, key: remoteKey(entry.key) })

function remoteMacro({ parameters, ...macro }: Macro): Macro {
  const source = macroStateSource({ ...macro, parameters })
  return source ? { ...macro, stateKey: remoteKey(source.key) } : macro
}

/** The state without the screens a remote may not see (`allowed`; null or undefined: it may see all). */
export function allowedState(state: MacroState, allowed: string[] | null | undefined): MacroState {
  if (allowed == null) return state
  const screens = Object.fromEntries(Object.entries(state.screens).filter(([id]) => allowed.includes(id)))
  const ids = new Set(Object.values(screens).flatMap((s) => s.macroRows.flatMap((r) => r.macrosIds)))
  return { ...state, screens, macros: Object.fromEntries(Object.entries(state.macros).filter(([id]) => ids.has(id))) }
}

export const remoteState = (state: MacroState): MacroState => ({
  ...state,
  macros: Object.fromEntries(Object.entries(state.macros).map(([id, macro]) => [id, remoteMacro(macro)])),
})
