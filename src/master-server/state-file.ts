import fs from 'fs'
import os from 'os'
import path from 'path'
import type { MacroState } from '../../packages/shared/types'
import { createDefaultSettings } from '../../packages/shared/types'

/**
 * Reads and writes the state file.
 *
 * Keep this free of Nitro and Nuxt imports: the master server runs outside both.
 */

export function resolveDataRoot(): string {
  return process.env.MACROTOUCH_DATA_DIR || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.macroTouch')
}

export function emptyState(): MacroState {
  // Settings are seeded here so a fresh state file still carries them.
  return { macros: {}, screens: {}, settings: createDefaultSettings() }
}

/** Brings a state saved by an earlier version up to date, in place. Returns whether anything changed. */
export function migrateState(state: MacroState): boolean {
  const ids: Record<string, string> = {
    keyCombo: 'core-keyboard/keyCombo',
    typeText: 'core-keyboard/typeText',
    launchApp: 'core-system/launchApp',
    shellCommand: 'core-system/shellCommand',
    sendNotification: 'core-system/sendNotification',
    multimediaControl: 'core-media/multimediaControl',
  }
  let migrated = false
  for (const macro of Object.values(state.macros ?? {})) {
    if (macro.actionId && Object.hasOwn(ids, macro.actionId)) {
      macro.actionId = ids[macro.actionId]
      migrated = true
    }
    // Now Playing reported text before it reported `media`; its macros were saved with the value face.
    if (macro.actionId === 'core-media/nowPlaying' && macro.stateKind === 'text') {
      macro.stateKind = 'media'
      if (macro.face === 'core/value') delete macro.face
      migrated = true
    }
  }
  return migrated
}

export class StateFile {
  readonly dataRoot: string
  readonly filePath: string
  private writes = Promise.resolve()

  constructor(dataRoot = resolveDataRoot()) {
    this.dataRoot = dataRoot
    this.filePath = path.join(dataRoot, 'state.json')
    try {
      fs.mkdirSync(dataRoot, { recursive: true })
    } catch (err) {
      console.error('[WebSocket] cannot create data directory', dataRoot, err)
    }
  }

  /**
   * A missing file is a fresh start. A corrupt one is logged and also starts
   * empty — it is deliberately not backed up, and the next save overwrites it.
   */
  load(): MacroState {
    try {
      const data = fs.readFileSync(this.filePath, 'utf-8')
      const parsed = JSON.parse(data) as MacroState
      if (migrateState(parsed)) this.save(parsed)
      console.log('Loaded state from file')
      return parsed
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('Error reading state file:', err)
      }
      return emptyState()
    }
  }

  /** Non-blocking. A write failure is logged and nothing else. */
  save(state: MacroState): void {
    let data: string
    try {
      data = JSON.stringify(state, null, 2)
    } catch (err) {
      console.error('Failed to stringify state:', err)
      return
    }

    this.writes = this.writes
      .then(() => fs.promises.writeFile(this.filePath, data, 'utf-8'))
      .catch((err) => {
        console.error('Failed to save state:', err)
      })
  }
}
