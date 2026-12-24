import fs from 'fs'
import path from 'path'
import type { MacroState } from '../../packages/shared/types'
import { createDefaultSettings } from '../../packages/shared/types'
import { replaceFile } from '../../packages/shared/replace-file'
import { resolveDataRoot } from '../action-server/data-root'

/**
 * `state.json` in the data folder, which keeps the state between starts.
 *
 * Keep this free of Nitro and Nuxt imports: the master server runs outside both.
 */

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
  /** The saved state could not be read, so files it may refer to must not be cleaned up. */
  damaged = false
  /** The last write failed, so what is on disk is older than what is in use. */
  failing = false

  constructor(
    dataRoot = resolveDataRoot(),
    /** Called when writing starts to fail, and when it works again. */
    private readonly onFailing: (failing: boolean) => void = () => {},
  ) {
    this.dataRoot = dataRoot
    this.filePath = path.join(dataRoot, 'state.json')
    try {
      fs.mkdirSync(dataRoot, { recursive: true })
    } catch (err) {
      console.error('[WebSocket] cannot create data directory', dataRoot, err)
    }
  }

  /**
   * The state in a file, brought up to date, or undefined when there is no file. Throws when it cannot be read.
   * `text` is the file as it was, and `migrated` says whether the state differs from it.
   */
  private read(file: string): { state: MacroState; text: string; migrated: boolean } | undefined {
    let data: string
    try {
      data = fs.readFileSync(file, 'utf-8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw err
    }
    const state = JSON.parse(data) as MacroState
    if (!state || typeof state !== 'object' || !state.macros || !state.screens) throw new Error('Not a saved state')
    return { state, text: data, migrated: migrateState(state) }
  }

  /**
   * A missing file is a fresh start. One that cannot be read is moved aside, and
   * the copy kept at the last start (`state.json.bak`) takes its place.
   */
  load(): MacroState {
    const copy = `${this.filePath}.bak`
    let saved: ReturnType<StateFile['read']>
    try {
      saved = this.read(this.filePath)
    } catch (err) {
      console.error(`${this.filePath} cannot be read:`, err)
      return this.recover(copy)
    }
    if (!saved) return emptyState()
    this.keepCopy(copy, saved.text)
    if (saved.migrated) this.save(saved.state)
    console.log(`Using the state in ${this.filePath}`)
    return saved.state
  }

  private recover(copy: string): MacroState {
    this.damaged = true
    try {
      const aside = `${this.filePath}.corrupt-${Date.now()}`
      fs.renameSync(this.filePath, aside)
      console.error(`The unreadable state file was kept as ${aside}`)
    } catch (err) {
      console.error('Could not move the unreadable state file aside:', err)
    }
    try {
      const saved = this.read(copy)
      if (saved) {
        console.error('Restored the state from the last start')
        this.save(saved.state)
        return saved.state
      }
    } catch (err) {
      console.error('The copy from the last start cannot be read either:', err)
    }
    return emptyState()
  }

  /** Replaces the copy, whole or not at all. Going without a new one is no reason not to start. */
  private keepCopy(copy: string, text: string): void {
    try {
      fs.writeFileSync(`${copy}.tmp`, text, { encoding: 'utf-8', mode: 0o600 })
      fs.renameSync(`${copy}.tmp`, copy)
    } catch (err) {
      console.error('Could not keep a copy of the state:', err)
    }
  }

  /** Non-blocking, and whole or not at all. */
  save(state: MacroState): void {
    // Turned into text right away: the next edit may come before this one is written.
    const text = new Promise<string>((resolve) => resolve(JSON.stringify(state, null, 2)))
    this.writes = Promise.all([text, this.writes])
      .then(async ([data]) => {
        const temp = `${this.filePath}.tmp`
        // Only for this user: macros can hold typed text and commands.
        await fs.promises.writeFile(temp, data, { encoding: 'utf-8', mode: 0o600 })
        await replaceFile(temp, this.filePath)
        this.setFailing(false)
      })
      .catch((err) => {
        console.error('Failed to save state:', err)
        this.setFailing(true)
      })
  }

  private setFailing(failing: boolean): void {
    if (this.failing === failing) return
    this.failing = failing
    this.onFailing(failing)
  }

  /** Resolves once nothing is left to write, whether that worked or not (`failing`). */
  async flush(): Promise<void> {
    for (let writes; writes !== this.writes;) {
      writes = this.writes
      await writes
    }
  }
}
