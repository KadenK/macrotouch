import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { replaceFileSync } from '../../packages/shared/replace-file'
import { readPackage } from '../../packages/shared/plugin-package'
import { canonicalPluginPayload, type InstalledPlugin, type PluginFiles } from '../../packages/shared/types/plugin'

export class PluginRegistry {
  private packages = new Map<string, { sha256: string; files: PluginFiles }>()
  private directory: string
  private current?: () => Record<string, InstalledPlugin> | undefined

  constructor(dataRoot: string) {
    this.directory = path.join(dataRoot, 'plugin-store')
    fs.mkdirSync(this.directory, { recursive: true })
    for (const name of fs.readdirSync(this.directory)) {
      if (!name.endsWith('.json')) continue
      try {
        const stored = JSON.parse(fs.readFileSync(path.join(this.directory, name), 'utf8')) as {
          sha256: string
          files: PluginFiles
        }
        const checked = this.validate(stored.files)
        if (`${checked.manifest.id}.json` === name && checked.sha256 === stored.sha256)
          this.packages.set(checked.manifest.id, stored)
      } catch (error) {
        console.warn('[plugins] Ignoring invalid stored package:', name, error)
      }
    }
  }

  private validate(files: PluginFiles) {
    const manifest = readPackage(files)
    const sha256 = createHash('sha256').update(canonicalPluginPayload(files)).digest('hex')
    return { manifest, sha256 }
  }

  /** What a package says it is. Throws when it can't be installed. */
  check(files: PluginFiles): { id: string } {
    return this.validate(files).manifest
  }

  /** Stores a package. `previous` is the state to carry over: what it replaces, or what a backup recorded. */
  install(files: PluginFiles, previous?: Pick<InstalledPlugin, 'settings' | 'enabled'>): InstalledPlugin {
    const { manifest, sha256 } = this.validate(files)
    const secretKeys = new Set(manifest.settings?.filter((field) => field.secret).map((field) => field.key))
    const settings = Object.fromEntries(
      Object.entries(previous?.settings ?? {}).filter(([key]) => !secretKeys.has(key)),
    )
    const record: InstalledPlugin = {
      id: manifest.id,
      label: manifest.label,
      version: manifest.version,
      sha256,
      enabled: previous?.enabled ?? true,
      settings,
      installedAt: Date.now(),
      ...(manifest.settings ? { settingFields: manifest.settings } : {}),
      ...(manifest.icon ? { icon: manifest.icon } : {}),
      ...(manifest.faces ? { faces: manifest.faces } : {}),
      ...(manifest.powerBehaviors ? { powerBehaviors: manifest.powerBehaviors } : {}),
      ...(manifest.ui ? { uiUrl: `/plugins/${manifest.id}/${sha256}/${manifest.ui}` } : {}),
    }
    const target = path.join(this.directory, `${manifest.id}.json`)
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temp, JSON.stringify({ sha256, files }))
      replaceFileSync(temp, target)
    } finally {
      fs.rmSync(temp, { force: true })
    }
    this.packages.set(manifest.id, { sha256, files })
    return record
  }

  setCurrentState(getPlugins: () => Record<string, InstalledPlugin> | undefined): void {
    this.current = getPlugins
  }

  get(id: string, sha256: string): PluginFiles | undefined {
    const current = this.current?.()
    if (this.current && (!current || !Object.hasOwn(current, id) || current[id]?.sha256 !== sha256)) return undefined
    const pkg = this.packages.get(id)
    return pkg?.sha256 === sha256 ? pkg.files : undefined
  }

  delete(id: string): void {
    if (!/^[a-z0-9-]+$/.test(id)) return
    fs.rmSync(path.join(this.directory, `${id}.json`), { force: true })
    this.packages.delete(id)
  }
}
