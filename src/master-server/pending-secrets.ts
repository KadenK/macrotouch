import fs from 'node:fs'
import path from 'node:path'
import { replaceFileSync } from '../../packages/shared/replace-file'

type Values = Record<string, string | null>

/**
 * Plugin secrets on their way to an action server. One that is offline gets them when it connects, so they wait
 * here until it has them, in a file only this user can read. The master keeps no others.
 */
export class PendingSecrets {
  private readonly file: string
  /** By node id, then plugin id. A change makes a new object, so {@link delivered} can tell what was sent. */
  private readonly nodes = new Map<string, Map<string, Values>>()

  constructor(dataRoot: string) {
    this.file = path.join(dataRoot, 'pending-secrets.json')
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, Record<string, Values>>
      for (const [nodeId, plugins] of Object.entries(saved)) this.nodes.set(nodeId, new Map(Object.entries(plugins)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        console.error('[plugins] Could not read the secrets waiting for offline computers:', error)
    }
  }

  add(nodeId: string, pluginId: string, values: Values): void {
    const plugins = this.nodes.get(nodeId) ?? new Map<string, Values>()
    plugins.set(pluginId, { ...plugins.get(pluginId), ...values })
    this.nodes.set(nodeId, plugins)
  }

  /** What a node still has to get. */
  of(nodeId: string): [pluginId: string, values: Values][] {
    return [...(this.nodes.get(nodeId) ?? [])]
  }

  /** The node has these. Anything set since they were sent stays. */
  delivered(nodeId: string, pluginId: string, values: Values): void {
    const plugins = this.nodes.get(nodeId)
    if (plugins?.get(pluginId) !== values) return
    plugins.delete(pluginId)
    if (!plugins.size) this.nodes.delete(nodeId)
  }

  forgetPlugin(pluginId: string): void {
    for (const [nodeId, plugins] of this.nodes) if (plugins.delete(pluginId) && !plugins.size) this.nodes.delete(nodeId)
    this.save()
  }

  /** Keeps only the nodes that are still paired. */
  retain(nodeIds: Set<string>): void {
    for (const nodeId of this.nodes.keys()) if (!nodeIds.has(nodeId)) this.nodes.delete(nodeId)
    this.save()
  }

  /** Writes what is waiting, or removes the file when nothing is. */
  save(): void {
    try {
      if (!this.nodes.size) return fs.rmSync(this.file, { force: true })
      const temp = `${this.file}.tmp`
      const saved = Object.fromEntries([...this.nodes].map(([id, plugins]) => [id, Object.fromEntries(plugins)]))
      fs.rmSync(temp, { force: true })
      fs.writeFileSync(temp, JSON.stringify(saved), { mode: 0o600 })
      replaceFileSync(temp, this.file)
    } catch (error) {
      console.error('[plugins] Could not save the secrets waiting for offline computers:', error)
    }
  }
}
