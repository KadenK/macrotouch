import { randomUUID } from 'node:crypto'
import type { PluginSecrets } from '../../packages/shared/protocol/plugins'
import type { ActionResult, ListOptions, ProtocolError, RunAction, TestPlugin } from '../../packages/shared/protocol'
import type { ActionStateReading, ActionStateValue } from '../../packages/shared/types/actionState'
import type { ActionStateKind } from '../../packages/shared/types/action'
import type { ActionTarget } from '../../packages/shared/types/steps'
import { isRunnable } from '../../packages/shared/types/plugin'
import type { ActionServerRegistry, NodeSocket } from './action-server-registry'

/** How a request to an action server ended. */
export type Outcome<T = unknown> = { ok: true; value?: T } | { ok: false; error: ProtocolError }

/** What an action being run belongs to, so the steps in its own settings can be found again (`run-steps`). */
export interface RunOwner {
  macroId: string
  parameters?: Record<string, unknown>
}

type Pending = {
  node: NodeSocket
  /** Who asked. Absent for the master's own requests, which outlive any one device. */
  client?: NodeSocket
  owner?: RunOwner
  timer: ReturnType<typeof setTimeout>
  settle: (outcome: Outcome) => void
}

const failed = (code: ProtocolError['code'], message: string, details?: unknown): Outcome<never> => ({
  ok: false,
  error: { code, message, ...(details === undefined ? {} : { details }) },
})

const unanswered = failed('action-failed', 'The action server did not answer')

/** Sends requests to action servers and matches up their answers. */
export class ActionRouter {
  private pending = new Map<string, Pending>()

  constructor(private readonly nodes: ActionServerRegistry) {}

  /** Run an action on the computer it names (the local one if none). Never rejects. */
  async run(
    target: ActionTarget,
    options: { value?: ActionStateValue; client?: NodeSocket; owner?: RunOwner } = {},
  ): Promise<Outcome> {
    const node = this.nodes.find(target.nodeId)
    if (!node) return failed('node-offline', 'No action server is connected')
    const group = node.catalog.groups.find((item) => item.actions.some((action) => action.actionId === target.actionId))
    const action = group?.actions.find((item) => item.actionId === target.actionId)
    if (!group || !action)
      return failed('unknown-action', `Action ${target.actionId} is not available on that computer`)
    const availability = !isRunnable(group.availability) ? group.availability : action.availability
    if (availability && !isRunnable(availability) && !['not-ready', 'not-configured'].includes(availability.status))
      return failed(
        availability.status === 'unsupported-platform' ? 'unsupported-platform' : 'action-unavailable',
        availability.message ?? 'Action is unavailable',
        availability,
      )
    const message: Omit<RunAction, 'requestId'> = {
      type: 'run-action',
      actionId: action.actionId,
      parameters: target.parameters,
      ...(options.value === undefined ? {} : { value: options.value }),
    }
    return this.request(node.socket, message, options)
  }

  /** Read an action's live state once, whether or not anyone is watching it. Never rejects. */
  async readState(target: ActionTarget, kind?: ActionStateKind): Promise<Outcome<ActionStateReading>> {
    const node = this.nodes.find(target.nodeId)
    if (!node) return failed('node-offline', 'No action server is connected')
    return (await this.request(node.socket, {
      type: 'read-state',
      actionId: target.actionId,
      parameters: target.parameters,
      kind,
    })) as Outcome<ActionStateReading>
  }

  /** Send an editor's request to the node it names (or the local one), and its `action-result` back. */
  async forward(message: ListOptions | TestPlugin, client: NodeSocket): Promise<void> {
    const node = this.nodes.find(message.nodeId)
    const outcome = node
      ? await this.request(node.socket, message, { client })
      : failed('node-offline', 'Action server is offline')
    this.reply(client, message.requestId, outcome)
  }

  /** Resolves to whether the node has these secrets now. */
  async sendSecrets(node: NodeSocket, message: PluginSecrets): Promise<boolean> {
    const outcome = await this.request(node, message)
    // Action servers up to 0.0.9 save them without answering.
    return outcome.ok || (outcome === unanswered && node.readyState === 1)
  }

  /** Answer a client's request. */
  reply(client: NodeSocket, requestId: string, outcome: Outcome): void {
    const message: ActionResult = { type: 'action-result', requestId, ...outcome }
    if (client.readyState === 1) client.send(JSON.stringify(message))
  }

  result(node: NodeSocket, { requestId, type: _type, ...outcome }: ActionResult): void {
    if (this.pending.get(requestId)?.node === node) this.settle(requestId, outcome)
  }

  /** What a run still going on `node` belongs to. Undefined for any other node, or once it has ended. */
  runOwner(node: NodeSocket, runId: string): RunOwner | undefined {
    const pending = this.pending.get(runId)
    return pending?.node === node ? pending.owner : undefined
  }

  disconnect(socket: NodeSocket): void {
    for (const [id, pending] of this.pending)
      if (pending.client === socket || pending.node === socket)
        this.settle(id, failed('node-offline', 'Action server disconnected'))
  }

  private request(
    node: NodeSocket,
    message: object,
    { client, owner }: { client?: NodeSocket; owner?: RunOwner } = {},
  ): Promise<Outcome> {
    let clientCount = 0
    let nodeCount = 0
    for (const pending of this.pending.values()) {
      if (client && pending.client === client) clientCount++
      if (pending.node === node) nodeCount++
    }
    if (clientCount >= 32 || nodeCount >= 128)
      return Promise.resolve(failed('action-failed', 'Too many requests in flight'))
    return new Promise((settle) => {
      const requestId = randomUUID()
      const timer = setTimeout(() => this.settle(requestId, unanswered), 60_000)
      timer.unref()
      this.pending.set(requestId, { node, client, owner, timer, settle })
      node.send(JSON.stringify({ ...message, requestId }))
    })
  }

  private settle(requestId: string, outcome: Outcome): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(requestId)
    pending.settle(outcome)
  }
}
