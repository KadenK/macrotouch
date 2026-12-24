import { redactSecrets } from './redact'
import os from 'node:os'
import path from 'node:path'
import type { TLSSocket } from 'node:tls'
import { X509Certificate } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import WebSocket from 'ws'
import { getPlatform } from '../../packages/shared/platform'
import {
  PROTOCOL_VERSION,
  type ActionStateMessage,
  type ActionResult,
  type ActionServerHello,
  type PowerStateReport,
  type ReadState,
  type RunAction,
  type RunSteps,
  type StepsResult,
  type WatchActions,
} from '../../packages/shared/protocol'
import type { ActionStateEntry, ReportedPowerState } from '../../packages/shared/types'
import { HEARTBEAT_TIMEOUT_MS } from '../../packages/shared/websocket'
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
type Credential = {
  deviceId: string
  secret: string
  /** The certificate authority of the master it enrolled with, when that was given. */
  fingerprint?: string
}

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
      return {
        deviceId: value.deviceId,
        secret: value.secret,
        ...('fingerprint' in value && typeof value.fingerprint === 'string' ? { fingerprint: value.fingerprint } : {}),
      }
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
    rmSync(temp, { force: true })
  }
}

const flag = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const bareFingerprint = (value: string) => value.replace(/[^0-9a-f]/gi, '').toLowerCase()

/** Whether the master at the other end holds a certificate signed by the authority with this fingerprint. */
function isPinnedMaster(socket: TLSSocket, fingerprint: string): boolean {
  const peer = socket.getPeerCertificate(true)
  if (!peer?.raw || !peer.issuerCertificate?.raw) return false
  const authority = new X509Certificate(peer.issuerCertificate.raw)
  return (
    bareFingerprint(authority.fingerprint256) === bareFingerprint(fingerprint) &&
    new X509Certificate(peer.raw).verify(authority.publicKey)
  )
}

export type MasterLinkHandlers = {
  onRun: (msg: RunAction) => void
  onWatch: (msg: WatchActions) => void
  onRead: (msg: ReadState) => void
  /** This computer's power state, for `hello`. */
  powerState: () => ReportedPowerState
}

export type MasterLink = {
  sendState: (states: ActionStateEntry[]) => void
  /** Resolves once the master has it, or after a second without an answer. */
  sendPowerState: (state: ReportedPowerState) => Promise<void>
  resendHello: () => void
  sendResult: (result: ActionResult) => void
  /** Have the master run the steps in a setting of the action run `runId`. Rejects when they fail. */
  runSteps: (runId: string, key: string) => Promise<void>
  close: () => void
}

const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 10_000
const POWER_STATE_TIMEOUT_MS = 1000

/**
 * Connect this Action Server to the master, forward its requests, and report
 * state back. Reconnects by itself: a computer that slept comes back to a
 * connection the master has given up on.
 */
export function connectToMaster(
  url: string,
  host: PluginHost,
  { onRun, onWatch, onRead, powerState }: MasterLinkHandlers,
): MasterLink {
  let socket: WebSocket
  let closing = false
  let retryDelay = FIRST_RETRY_MS
  let retryTimer: NodeJS.Timeout | undefined
  let credential = readCredential()
  const token = flag('--enroll') || process.env.MACROTOUCH_ENROLL_TOKEN
  const fingerprint = flag('--fingerprint') || credential?.fingerprint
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
      powerState: powerState(),
    }
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(hello))
  }
  const onOpen = () => {
    retryDelay = FIRST_RETRY_MS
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
  }

  let queue = Promise.resolve()
  /** Steps the master is running for an action here. */
  const stepRuns = new Map<string, (result: StepsResult) => void>()
  const onMessage = (data: WebSocket.RawData) => {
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
      credential = { deviceId: enrolled.deviceId, secret: enrolled.secret, ...(fingerprint ? { fingerprint } : {}) }
      saveCredential(credential)
      enrolling = false
      resendHello()
    } else if (message.type === 'error') {
      const error = (message as { error?: { code?: string; message?: string } }).error
      if (error?.code === 'not-paired' || error?.code === 'revoked' || error?.code === 'wrong-role') {
        try {
          // Unless another process on this computer has enrolled since and saved its own.
          if (readCredential()?.secret === credential?.secret) rmSync(credentialFile, { force: true })
        } catch (err) {
          console.error('Failed to delete action server credential', err)
        }
        console.error(`Action server credential rejected: ${error.code}. Enroll again.`)
        process.exit(78)
      }
      if (error?.code === 'node-id-taken') {
        console.error(
          `Not enrolled: ${error.message}. If that is this computer, remove it under Devices in the editor and run this again. ` +
            `If this computer's files were copied from it, delete ${path.join(resolveDataRoot(), 'node-id')} and run this again.`,
        )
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
      const from = socket
      queue = queue
        .then(async () => {
          if (received.type === 'plugin-sync') return host.sync(received.plugins, received.disabled)
          if (received.nodeId !== nodeId && received.nodeId !== 'all') return
          let saved = false
          // The master keeps them until it hears that they are saved.
          const answer = () => {
            const outcome = saved
              ? ({ ok: true } as const)
              : ({ ok: false, error: { code: 'plugin-error', message: 'Could not save the secrets' } } as const)
            if (received.requestId && from.readyState === WebSocket.OPEN)
              from.send(JSON.stringify({ type: 'action-result', requestId: received.requestId, ...outcome }))
          }
          try {
            await host.updateSecrets(received.pluginId, received.values, () => {
              saved = true
              answer()
            })
          } finally {
            if (!saved) answer()
          }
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
  }

  const connect = () => {
    // The master signs its own certificate, so it is checked against the fingerprint instead of public authorities.
    const pinned = url.startsWith('wss:') ? fingerprint : undefined
    const current = new WebSocket(url, {
      maxPayload: 64 * 1024 * 1024,
      ...(pinned ? { rejectUnauthorized: false } : {}),
    })
    socket = current
    // Before `open`, so nothing has been sent yet.
    current.on('upgrade', (response) => {
      if (!pinned || isPinnedMaster(response.socket as TLSSocket, pinned)) return
      console.error(`The master at ${url} does not have the certificate this action server was enrolled with`)
      current.terminate()
    })
    let oversized = false
    // The master pings; when that stops, it or the network is gone.
    let silence: NodeJS.Timeout | undefined
    const heard = () => {
      clearTimeout(silence)
      silence = setTimeout(() => current.terminate(), HEARTBEAT_TIMEOUT_MS)
    }
    heard()
    current.on('open', onOpen)
    current.on('message', onMessage)
    for (const event of ['open', 'message', 'ping']) current.on(event, heard)

    current.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
        oversized = true
        console.error('Master sent a WebSocket frame exceeding the 64 MiB limit; connection closed')
        return
      }
      console.error('Master connection error', err.message)
    })
    current.on('close', () => {
      clearTimeout(silence)
      if (closing) return
      // The master forgets what it asked for with the connection, and asks again on the next one.
      onWatch({ type: 'watch-actions', actions: [] })
      for (const [requestId, settle] of stepRuns)
        settle({
          type: 'steps-result',
          requestId,
          ok: false,
          error: { code: 'action-failed', message: 'Lost the connection to the master' },
        })
      stepRuns.clear()
      // It would only send the same frame again.
      if (oversized) return
      console.log(`Master connection closed, reconnecting in ${retryDelay / 1000}s`)
      retryTimer = setTimeout(connect, retryDelay)
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS)
    })
  }
  connect()

  const sendState = (states: ActionStateEntry[]) => {
    if (socket.readyState !== WebSocket.OPEN) return
    const message: ActionStateMessage = { type: 'action-state', states }
    socket.send(JSON.stringify(message))
  }

  const sendPowerState = (state: ReportedPowerState) =>
    new Promise<void>((resolve) => {
      const current = socket
      if (current.readyState !== WebSocket.OPEN) return resolve()
      const done = () => {
        clearTimeout(timer)
        current.off('pong', done)
        resolve()
      }
      const timer = setTimeout(done, POWER_STATE_TIMEOUT_MS)
      const message: PowerStateReport = { type: 'power-state', state }
      current.send(JSON.stringify(message))
      // Answered in order, so the pong means the message has arrived.
      current.once('pong', done)
      current.ping()
    })

  return {
    sendState,
    sendPowerState,
    resendHello,
    sendResult: (result) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(result))
    },
    runSteps: (runId, key) =>
      new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(new Error('Not connected to the master'))
        const message: RunSteps = { type: 'run-steps', requestId: uuid(), runId, key }
        stepRuns.set(message.requestId, (result) => (result.ok ? resolve() : reject(new Error(result.error.message))))
        socket.send(JSON.stringify(message))
      }),
    close: () => {
      closing = true
      clearTimeout(retryTimer)
      socket.close()
    },
  }
}
