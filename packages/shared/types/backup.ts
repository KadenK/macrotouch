import type { MacroState } from './state'
import type { PluginFiles } from './plugin'

export const BACKUP_FORMAT = 'macrotouch-backup'
export const BACKUP_VERSION = 1

/** A backup file: JSON with everything the user made. Secrets and paired devices are never in it. */
export interface Backup {
  format: typeof BACKUP_FORMAT
  version: number
  createdAt: string
  state: MacroState
  /** The package of each installed plugin, by plugin id. */
  packages: Record<string, PluginFiles>
  /** The custom images macros use, by path (`originals/<file>`, `baked/<file>`), in base64. */
  images: Record<string, string>
}

/** What a restore put in place. */
export interface RestoreResult {
  screens: number
  macros: number
  plugins: number
  /** The file on the master's computer that holds what was there before. */
  previous: string
}
