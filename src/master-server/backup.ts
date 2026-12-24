import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDefaultSettings,
  type InstalledPlugin,
  type Macro,
  type MacroScreen,
  type MacroSettings,
  type MacroState,
} from '../../packages/shared/types'
import type { PluginFiles } from '../../packages/shared/types/plugin'
import { BACKUP_FORMAT, BACKUP_VERSION, type Backup, type RestoreResult } from '../../packages/shared/types/backup'
import { errorText } from '../../packages/shared/errors'
import { ImageError, collectImageRefs, type MacroImages } from './macro-images'
import type { PluginRegistry } from './plugin-registry'
import { migrateState } from './state-file'
import { normalizeScreen } from './state-store'
import { isMacro, isScreen } from './validate'

/**
 * One file with everything the user made: screens, macros, settings, installed
 * plugins and custom images. Secrets and paired devices belong to this install
 * and stay out of it.
 */

/** The largest file a restore takes, so also the largest a backup may be. */
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024
/** How many copies made before a restore are kept. */
const KEPT_COPIES = 5

/** Something about the file, or its size, that the user has to be told. */
export class BackupError extends Error {}

export type Backups = {
  create(): Promise<Buffer>
  restore(file: Buffer): Promise<RestoreResult>
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The known settings in `value`, where they have the type they should. */
function readSettings(value: unknown): MacroSettings {
  const defaults = createDefaultSettings()
  if (!isObj(value)) return defaults
  const known = Object.entries(defaults).map(([key, fallback]) => {
    const saved = value[key]
    return [key, typeof saved === typeof fallback && isObj(saved) === isObj(fallback) ? saved : fallback]
  })
  return Object.fromEntries(known) as MacroSettings
}

export function createBackups({
  dataRoot,
  getState,
  replaceState,
  plugins,
  images,
}: {
  dataRoot: string
  getState: () => MacroState
  /** Puts a restored state in place, saves it and tells every client. */
  replaceState: (state: MacroState) => void
  plugins: PluginRegistry
  images: MacroImages
}): Backups {
  const create = async (): Promise<Buffer> => {
    const state = structuredClone(getState())
    const packages: Backup['packages'] = {}
    for (const { id, sha256 } of Object.values(state.plugins ?? {})) {
      const files = plugins.get(id, sha256)
      if (files) packages[id] = files
    }
    const { ids, bakes } = collectImageRefs(state)
    const backup: Backup = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: new Date().toISOString(),
      state,
      packages,
      images: await images.read(ids, bakes),
    }
    const file = Buffer.from(JSON.stringify(backup))
    if (file.length > MAX_BACKUP_BYTES)
      throw new BackupError('The images and plugins are too large for one backup file')
    return file
  }

  /** What is about to be replaced, in case the restore was a mistake. Returns the file's path. */
  const keepCopy = async () => {
    const folder = path.join(dataRoot, 'backups')
    await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const file = path.join(folder, `before-restore-${stamp}-${randomBytes(2).toString('hex')}.json`)
    await fs.promises.writeFile(file, await create(), { mode: 0o600 })
    const copies = (await fs.promises.readdir(folder)).filter((name) => name.startsWith('before-restore-')).sort()
    for (const name of copies.slice(0, -KEPT_COPIES)) await fs.promises.rm(path.join(folder, name), { force: true })
    return file
  }

  const parse = async (file: Buffer) => {
    let backup: Partial<Backup>
    try {
      backup = JSON.parse(file.toString('utf8'))
    } catch {
      throw new BackupError('This is not a MacroTouch backup')
    }
    if (!isObj(backup) || backup.format !== BACKUP_FORMAT || typeof backup.version !== 'number' || !isObj(backup.state))
      throw new BackupError('This is not a MacroTouch backup')
    if (backup.version > BACKUP_VERSION)
      throw new BackupError('This backup is from a newer version of MacroTouch. Update this one first.')

    const { macros, screens, settings, plugins: records } = backup.state as unknown as Record<string, unknown>
    if (!isObj(macros) || !Object.entries(macros).every(([id, macro]) => isMacro(macro) && (macro as Macro).id === id))
      throw new BackupError('The backup is damaged: a macro in it cannot be read')
    if (
      !isObj(screens) ||
      !Object.entries(screens).every(([id, screen]) => isScreen(screen) && (screen as MacroScreen).id === id)
    )
      throw new BackupError('The backup is damaged: a screen in it cannot be read')

    // Everything is checked before anything is written, so a bad file changes nothing.
    const packages = Object.entries(isObj(backup.packages) ? backup.packages : {}).map(([id, files]) => {
      try {
        if (plugins.check(files as PluginFiles).id !== id) throw new Error('Wrong plugin id')
      } catch (error) {
        throw new BackupError(`The plugin ${id} in the backup cannot be installed: ${errorText(error)}`)
      }
      const record = isObj(records) && Object.hasOwn(records, id) ? records[id] : undefined
      return {
        files: files as PluginFiles,
        record: {
          settings: isObj(record) && isObj(record.settings) ? record.settings : {},
          enabled: !isObj(record) || record.enabled !== false,
        },
      }
    })
    const files = isObj(backup.images) ? Object.entries(backup.images) : []
    const pictures: Awaited<ReturnType<MacroImages['check']>>[] = []
    for (const [name, data] of files) {
      try {
        pictures.push(await images.check(name, Buffer.from(typeof data === 'string' ? data : '', 'base64')))
      } catch (error) {
        if (error instanceof ImageError)
          throw new BackupError(`An image in the backup cannot be used: ${error.message}`)
        throw error
      }
    }
    const state = structuredClone({ macros, screens }) as unknown as MacroState
    migrateState(state)
    return { state, settings: readSettings(settings), packages, pictures }
  }

  const restore = async (file: Buffer): Promise<RestoreResult> => {
    const { state, settings, packages, pictures } = await parse(file)
    const previous = await keepCopy()
    for (const picture of pictures) await images.write(picture)

    // No waiting from here on, so nobody's edit can land in between.
    const current = getState()
    // A plugin missing from the backup stays: removing it would delete its secrets on every computer.
    const installed: Record<string, InstalledPlugin> = { ...current.plugins }
    for (const { files, record } of packages) {
      const plugin = plugins.install(files, record)
      installed[plugin.id] = plugin
    }
    replaceState({
      macros: state.macros,
      screens: Object.fromEntries(Object.entries(state.screens).map(([id, screen]) => [id, normalizeScreen(screen)])),
      // Whether devices may skip encryption is about this computer's network, not the layout.
      settings: { ...settings, allowHttp: current.settings?.allowHttp ?? false },
      plugins: installed,
    })
    return {
      screens: Object.keys(state.screens).length,
      macros: Object.keys(state.macros).length,
      plugins: packages.length,
      previous,
    }
  }

  // One at a time: two restores at once would mix.
  let last: Promise<unknown> = Promise.resolve()
  return {
    create,
    restore: (file) => {
      const run = last.then(() => restore(file))
      last = run.catch(() => {})
      return run
    },
  }
}
