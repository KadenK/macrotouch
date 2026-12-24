import type { ActionServerHello } from '../../packages/shared/protocol'
import type { ActionCatalog, NodeId, NodeInfo } from '../../packages/shared/types/node'
import { isSelectable } from '../../packages/shared/types/plugin'
import { findActionState } from '../../packages/shared/types/action'
import { AUTOMATION_GROUP } from './step-runner'

export type NodeSocket = {
  readyState: number
  send(data: string): void
}

type Entry = { info: NodeInfo; catalog: ActionCatalog }

export class ActionServerRegistry {
  private nodes = new Map<NodeSocket, Entry>()
  private listeners: Array<() => void> = []

  /** Called after a node registers or is removed. */
  onChange(listener: () => void): void {
    this.listeners.push(listener)
  }

  register(socket: NodeSocket, hello: ActionServerHello): void {
    this.nodes.set(socket, {
      info: {
        nodeId: this.nodes.get(socket)?.info.nodeId ?? hello.nodeId,
        label: hello.label,
        platform: hello.platform,
        local: hello.local === true,
      },
      catalog: hello.catalog,
    })
    this.notify()
  }

  remove(socket: NodeSocket): void {
    if (this.nodes.delete(socket)) this.notify()
  }

  getLocal(): { socket: NodeSocket; info: NodeInfo; catalog: ActionCatalog } | undefined {
    for (const [socket, { info, catalog }] of this.newestFirst()) {
      if (socket.readyState === 1 && info.local) return { socket, info, catalog }
    }
    return undefined
  }

  getById(id: string): { socket: NodeSocket; info: NodeInfo; catalog: ActionCatalog } | undefined {
    for (const [socket, { info, catalog }] of this.newestFirst()) {
      if (socket.readyState === 1 && info.nodeId === id) return { socket, info, catalog }
    }
    return undefined
  }

  /** The node a target names, or the local one when it names none. */
  find(id: string | undefined) {
    return id === undefined ? this.getLocal() : this.getById(id)
  }

  infos(): NodeInfo[] {
    return [...new Map([...this.nodes.values()].map(({ info }) => [info.nodeId, info])).values()]
  }

  /** True while any node is registered. */
  hasAny(): boolean {
    return this.nodes.size > 0
  }

  sockets(): NodeSocket[] {
    return [...this.nodes.keys()]
  }

  /** The first connected node that can report state for `actionId` run with `parameters`. */
  findStateful(actionId: string, parameters?: Record<string, unknown>, nodeId?: string): NodeSocket | undefined {
    const target = this.find(nodeId)
    for (const [socket, { catalog }] of this.nodes) {
      if (socket !== target?.socket || socket.readyState !== 1) continue
      const found = catalog.groups.some(
        (group) =>
          isSelectable(group.availability) &&
          group.actions.some(
            (action) =>
              isSelectable(action.availability) &&
              action.actionId === actionId &&
              !!findActionState(action.states, parameters),
          ),
      )
      if (found) return socket
    }
    return undefined
  }

  /** One catalog per connected node, each with the actions the master runs itself at the end. */
  catalogs(): Record<NodeId, ActionCatalog> {
    const catalogs: Record<NodeId, ActionCatalog> = {}
    for (const { info, catalog } of this.nodes.values())
      catalogs[info.nodeId] = { groups: [...catalog.groups, AUTOMATION_GROUP] }
    return catalogs
  }

  /** A node that reconnects is here twice until its dead connection is noticed, and only the new one works. */
  private newestFirst(): [NodeSocket, Entry][] {
    return [...this.nodes].reverse()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}
