import { redactSecrets } from './redact'
import os from 'node:os'
import path from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import WebSocket from 'ws'
import { getPlatform } from '../../packages/shared/platform'
import {
  PROTOCOL_VERSION,
  type ActionStateMessage,
  type ActionResult,
  type ActionServerHello,
  type ReadState,
  type RunAction,
  type RunSteps,
  type StepsResult,
  type WatchActions,
} from '../../packages/shared/protocol'
import type { ActionStateEntry } from '../../packages/shared/types'
import { uuid } from '../../packages/shared/uuid'
import { toCatalog } from './catalog'
import type { PluginHost } from './plugin-host'
import { resolveDataRoot } from './data-root'
import type { ListOptions, PluginSecrets, PluginSync, TestPlugin } from '../../packages/shared/protocol/plugins'
import { errorText } from '../../packages/shared/errors'
import { withTimeout } from './timeout'

function getNodeId(): string {
  if (process.env.MACROTOUCH_NODE_ID) return process.env.MACROTOUCH_NODE_ID
  const root = resolveDataRoot()
  mkdirSync(root, { recursive: true })
  const file = path.join(root, 'node-id')
  try {
    writeFileSync(file, uuid(), { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return readFileSync(file, 'utf8').trim()
}
export const nodeId = getNodeId()

const credentialFile = path.join(resolveDataRoot(), 'action-server.json')
type Credential = { deviceId: string; secret: string }

function readCredential(): Credential | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(credentialFile, 'utf8'))
    if (
      value &&
      typeof value === 'object' &&
      'deviceId' in value &&
      'secret' in value &&
      typeof value.deviceId === 'string' &&
      typeof value.secret === 'string' &&
      value.secret
    )
      return { deviceId: value.deviceId, secret: value.secret }
  } catch {
    // A missing or unreadable credential requires enrollment.
  }
  return undefined
}

function saveCredential(credential: Credential) {
  mkdirSync(path.dirname(credentialFile), { recursive: true })
  const temp = `${credentialFile}.${process.pid}.${uuid()}.tmp`
  try {
    writeFileSync(temp, JSON.stringify(credential), { mode: 0o600, flag: 'wx' })
    renameSync(temp, credentialFile)
  } finally {
    try {
      unlinkSync(temp)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
}

export type MasterLinkHandlers = {
  onRun: (msg: RunAction) => void
  onWatch: (msg: WatchActions) => void
  onRead: (msg: ReadState) => void
}

export type MasterLink = {
  sendState: (states: ActionStateEntry[]) => void
  resendHello: () => void
  sendResult: (result: ActionResult) => void
  /** Have the master run the steps in a setting of the action run `runId`. Rejects when they fail. */
  runSteps: (runId: string, key: string) => Promise<void>
  close: () => void
}

/** Connect this Action Server to the master, forward its requests, and report state back. */
export function connectToMaster(
  url: string,
  host: PluginHost,
  { onRun, onWatch, onRead }: MasterLinkHandlers,
): MasterLink {
  const socket = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 })
  let credential = readCredential()
  const enrollIndex = process.argv.indexOf('--enroll')
  const token = (enrollIndex >= 0 ? process.argv[enrollIndex + 1] : undefined) || process.env.MACROTOUCH_ENROLL_TOKEN
  let enrolling = false

  const resendHello = () => {
    void sendHello()
  }
  const sendHello = async () => {
    if (socket.readyState !== WebSocket.OPEN || !credential) return
    const hello: ActionServerHello = {
      type: 'hello',
      protocolVersion: PROTOCOL_VERSION,
      role: 'action-server',
      secret: credential.secret,
      nodeId,
      label: os.hostname(),
      platform: getPlatform(),
      catalog: toCatalog(host),
      plugins: await host.installed(),
      local: process.env.MACROTOUCH_LOCAL_NODE === '1',
    }
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(hello))
  }
  socket.on('open', () => {
    if (credential) resendHello()
    else if (token) {
      enrolling = true
      socket.send(JSON.stringify({ type: 'enroll', token, nodeId, label: os.hostname() }))
    } else {
      console.error(
        'Not enrolled. Ask an editor for an enrollment token (Devices → Add action server) and start with --enroll <token> or MACROTOUCH_ENROLL_TOKEN.',
      )
      process.exit(78)
    }
  })

  let queue = Promise.resolve()
  /** Steps the master is running for an action here. A lost connection ends the process, so none can be left over. */
  const stepRuns = new Map<string, (result: StepsResult) => void>()
  socket.on('message', (data) => {
    let message: unknown
    try {
      message = JSON.parse(data.toString())
    } catch (err) {
      console.error('Failed to parse master message', err)
      return
    }

    if (!message || typeof message !== 'object' || !('type' in message)) return
    if (message.type === 'enrolled' && enrolling) {
      const enrolled = message as { deviceId?: unknown; secret?: unknown }
      if (typeof enrolled.deviceId !== 'string' || typeof enrolled.secret !== 'string' || !enrolled.secret) return
      credential = { deviceId: enrolled.deviceId, secret: enrolled.secret }
      saveCredential(credential)
      enrolling = false
      resendHello()
    } else if (message.type === 'error') {
      const error = (message as { error?: { code?: string } }).error
      if (error?.code === 'not-paired' || error?.code === 'revoked' || error?.code === 'wrong-role') {
        try {
          unlinkSync(credentialFile)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
            console.error('Failed to delete action server credential', err)
        }
        console.error(`Action server credential rejected: ${error.code}. Enroll again.`)
        process.exit(78)
      }
      if (error?.code === 'pair-failed' && enrolling) {
        console.error('enrollment token was used or expired')
        process.exit(78)
      }
      console.error('Master error', error)
    } else if (message.type === 'run-action') onRun(message as RunAction)
    else if (message.type === 'watch-actions') onWatch(message as WatchActions)
    else if (message.type === 'read-state') onRead(message as ReadState)
    else if (message.type === 'steps-result') {
      const result = message as StepsResult
      stepRuns.get(result.requestId)?.(result)
      stepRuns.delete(result.requestId)
    } else if (message.type === 'plugin-sync' || message.type === 'plugin-secrets') {
      const received = message as PluginSync | PluginSecrets
      queue = queue
        .then(async () => {
          if (received.type === 'plugin-sync') await host.sync(received.plugins, received.disabled)
          else if (received.nodeId === nodeId || received.nodeId === 'all')
            await host.updateSecrets(received.pluginId, received.values)
        })
        .catch(() => console.warn('Plugin update failed'))
    } else if (message.type === 'test-plugin') {
      const request = message as TestPlugin
      void queue.then(async () => {
        const value = await host.test(request.pluginId)
        const result: ActionResult = {
          type: 'action-result',
          requestId: request.requestId,
          ok: true,
          value,
        }
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(result))
      })
    } else if (message.type === 'list-options') {
      const request = message as ListOptions
      void queue.then(async () => {
        const item = host.get(request.actionId)
        let result: ActionResult
        if (!item)
          result = {
            type: 'action-result',
            requestId: request.requestId,
            ok: false,
            error: { code: 'unknown-action', message: 'Unknown action' },
          }
        else
          try {
            const options = item.action.options?.[request.field]
            const value: unknown = options
              ? await withTimeout(() => options(request.parameters, item.ctx), 10000, 'Options timed out')
              : []
            if (
              !Array.isArray(value) ||
              !value.every(
                (v: unknown) =>
                  v !== null &&
                  typeof v === 'object' &&
                  typeof (v as { value?: unknown }).value === 'string' &&
                  ((v as { label?: unknown }).label === undefined ||
                    typeof (v as { label?: unknown }).label === 'string'),
              )
            )
              throw new Error('Invalid options')
            result = {
              type: 'action-result',
              requestId: request.requestId,
              ok: true,
              value,
            }
          } catch (error) {
            result = {
              type: 'action-result',
              requestId: request.requestId,
              ok: false,
              error: {
                code: 'plugin-error',
                message: redactSecrets(errorText(error), item.ctx.secrets),
              },
            }
          }
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(result))
      })
    }
  })

  let oversized = false
  socket.on('close', () => {
    if (oversized) return
    console.log('Master connection closed')
    process.exit(0)
  })

  socket.on('error', (err) => {
    if ((err as NodeJS.ErrnoException).code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
      oversized = true
      console.error('Master sent a WebSocket frame exceeding the 64 MiB limit; connection closed')
      return
    }
    console.error('Master connection error', err)
    process.exit(0)
  })

  const sendState = (states: ActionStateEntry[]) => {
    if (socket.readyState !== WebSocket.OPEN) return
    const message: ActionStateMessage = { type: 'action-state', states }
    socket.send(JSON.stringify(message))
  }

  return {
    sendState,
    resendHello,
    sendResult: (result) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(result))
    },
    runSteps: (runId, key) =>
      new Promise((resolve, reject) => {
        const message: RunSteps = { type: 'run-steps', requestId: uuid(), runId, key }
        stepRuns.set(message.requestId, (result) => (result.ok ? resolve() : reject(new Error(result.error.message))))
        socket.send(JSON.stringify(message))
      }),
    close: () => socket.close(),
  }
}
