import { WebSocketServer } from 'ws'
import type {
  ActionServerHello,
  MasterToClientMessage,
  ProtocolError,
  ProtocolRole,
  StepsResult,
} from '../../packages/shared/protocol'
import { PluginRegistry } from './plugin-registry'
import { PendingSecrets } from './pending-secrets'
import { allowedState, remoteEntry, remoteState } from './remote-view'
import { readNewPackage } from '../../packages/shared/plugin-package'
import { createBackups } from './backup'
import { createSharedPort, isEncrypted, isLoopback, type UpgradeHandler } from './shared-port'
import type { TlsIdentity } from './tls-identity'
import type { Macro } from '../../packages/shared/types'
import { MULTI_STEP_ACTION, macroStateSource } from '../../packages/shared/types/steps'
import { PROTOCOL_VERSION } from '../../packages/shared/protocol'
import { HEARTBEAT_MS, HTTP_PORT } from '../../packages/shared/websocket'
import { ActionStateHub } from './action-state'
import { ActionRouter } from './action-router'
import { ActionServerRegistry } from './action-server-registry'
import { PowerStates } from './power-state'
import { StepRunner } from './step-runner'
import type { PairingService } from './pairing'
import type { DeviceRecord, DeviceStore } from './devices'
import { cookieSecret, deviceInfo, validOrigin } from './devices'
import type { MacroState } from '../../packages/shared/types/state'
import { StateFile } from './state-file'
import { MacroImages, collectImageRefs } from './macro-images'
import { StateStore, isProtocolError } from './state-store'
import { isStateCommand, parseClientMessage } from './validate'
import { errorText } from '../../packages/shared/errors'

/**
 * The master's websocket, where the editors, remotes and action servers meet.
 *
 * Whoever connects says `hello` first, and gets a `snapshot` if it is a paired device. Before that it can only
 * ask to be paired. What each may send after it depends on its role.
 */

export type WebSocketConnection = {
  readyState: number
  send(data: string): void
  close(): void
  ping(): void
  terminate(): void
  on(event: 'message', listener: (message: { toString(): string }) => void): void
  on(event: 'close' | 'pong', listener: () => void): void
  on(event: 'error', listener: (error: Error) => void): void
}

type Client = {
  socket: WebSocketConnection
  role: ProtocolRole | null
  /** The screen a remote is showing, which decides the actions watched for it. */
  viewedScreenId: string | null
  /** The paired device behind this socket, set by an authenticated hello. */
  deviceId?: string
  address?: string
  userAgent: string
  remoteState?: MacroState
  allowedKey?: string
  /** Whether anything has come from it since the last heartbeat. */
  heard: boolean
}

export type GatewayOptions = {
  /** The certificate for wss. */
  identity: TlsIdentity
  /** Shared with the HTTP server and the control socket, so all three see one pairing state. */
  pairing: PairingService
  devices: DeviceStore
  plugins?: PluginRegistry
  /** Custom macro images; unused ones are deleted as the state changes. */
  images?: MacroImages
  /** The port that serves the pages, the only ones a websocket is accepted from. */
  httpPort?: number
  /** Called when an editor (usually Electron, on exit) asks the master to stop. */
  onQuit?: () => void
}

/** An editor sends whole plugin packages: 20 MiB, a third more in base64, and the message around it. */
const EDITOR_MESSAGE_BYTES = 32 * 1024 * 1024
/** Everyone else, before and after pairing: catalogs, readings with cover art, commands. */
const MESSAGE_BYTES = 8 * 1024 * 1024
/** Connections from one address that have not said who they are. A real install has a few, while devices pair. */
const MAX_UNKNOWN_CONNECTIONS = 20

export function startGateway(port: number, options: GatewayOptions) {
  const { pairing, devices } = options
  const plugins = options.plugins ?? new PluginRegistry(new StateFile().dataRoot)
  const stateFile = new StateFile(undefined, (failing) => {
    for (const { socket, role } of clients.values())
      if (role === 'editor') send(socket, { type: 'save-status', failing })
  })
  const store = new StateStore(stateFile.load())
  const images = options.images ?? new MacroImages(stateFile.dataRoot)
  // Deleting images is slow and nothing is urgent about it: at most once a minute, after a save.
  let gcTimer: NodeJS.Timeout | undefined
  const sweepImages = async () => {
    gcTimer = undefined
    // The saved state may still use what the current one doesn't.
    await stateFile.flush()
    if (stateFile.damaged || stateFile.failing) return
    const { ids, bakes } = collectImageRefs(store.getState())
    await images.gc(ids, bakes).catch((err) => console.error('[Images] cleanup failed:', err))
  }
  const scheduleImageSweep = () => {
    gcTimer ??= setTimeout(() => void sweepImages(), 60_000)
    gcTimer.unref()
  }
  void sweepImages()
  plugins.setCurrentState(() => store.getState().plugins)
  const nodes = new ActionServerRegistry()
  const router = new ActionRouter(nodes)
  const secrets = new PendingSecrets(stateFile.dataRoot)
  const steps = new StepRunner(router, (macroId) => actionState.progressChanged(macroId))

  const wss = new WebSocketServer({ noServer: true, maxPayload: MESSAGE_BYTES })
  const editorWss = new WebSocketServer({ noServer: true, maxPayload: EDITOR_MESSAGE_BYTES })
  const unknownFrom = (address: string | undefined) =>
    [...clients.values()].filter((client) => client.role === null && client.address === address).length
  const allowHttp = () => store.getState().settings?.allowHttp === true
  const handleUpgrade: UpgradeHandler = (req, socket, head) => {
    // Nothing else listens yet, and a connection reset here must not take the master down.
    socket.on('error', () => socket.destroy())
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
    if (!isEncrypted(req) && !isLoopback(req) && !allowHttp()) return refuse('403 Forbidden')
    const device = devices.authenticate(cookieSecret(req.headers.cookie))
    if (!device && !isLoopback(req) && unknownFrom(req.socket.remoteAddress) >= MAX_UNKNOWN_CONNECTIONS)
      return refuse('503 Service Unavailable')
    const target = device?.role === 'editor' ? editorWss : wss
    target.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  }

  const server = createSharedPort(options.identity, (_req, res) => void res.writeHead(426).end(), handleUpgrade)
  server.on('error', (error: { code?: string }) => {
    if (error.code !== 'EADDRINUSE') throw error
    // Without it no action server can connect, and another master may be the one that has it.
    console.error(`[WebSocket] port ${port} is already in use`)
    process.exit(1)
  })
  const listening = new Promise<void>((resolve) => server.listen(port, resolve))
  void listening.then(() => console.log(`WebSocket server started on port ${port}`))

  const clients = new Map<WebSocketConnection, Client>()
  let isShuttingDown = false

  const actionState = new ActionStateHub(
    nodes,
    () => store.getState(),
    function* viewedScreens() {
      for (const { role, viewedScreenId } of clients.values()) {
        if (role === 'remote' && viewedScreenId) yield viewedScreenId
      }
    },
    (msg) => {
      for (const client of clients.values()) {
        if (client.role !== 'remote') continue
        const visible = visibleStateKeys(client)
        const states = msg.states.filter((entry) => !visible || visible.has(entry.key))
        if (states.length) send(client.socket, { ...msg, states: states.map(remoteEntry) })
      }
    },
    (macroId, kind) => steps.progress(macroId, kind),
  )

  const send = (socket: WebSocketConnection, msg: MasterToClientMessage) => {
    if (socket.readyState === 1) socket.send(JSON.stringify(msg))
  }
  const sendToClients = (msg: MasterToClientMessage) => {
    for (const { socket, role } of clients.values()) if (role === 'editor' || role === 'remote') send(socket, msg)
  }

  const enrolledNodeIds = () => new Set(devices.list().flatMap((record) => record.nodeId ?? []))
  const power = new PowerStates(enrolledNodeIds(), () => sendToClients({ type: 'power-states', states: power.all() }))

  // A computer that sleeps, crashes or leaves the network never closes its
  // socket, which would otherwise look connected for as long as TCP allows.
  let lastBeat = Date.now()
  const heartbeat = setInterval(() => {
    const now = Date.now()
    // This computer was asleep itself, so nobody had a chance to answer.
    const overslept = now - lastBeat > 2 * HEARTBEAT_MS
    lastBeat = now
    for (const { socket, heard } of clients.values()) if (!heard && !overslept) socket.terminate()
    for (const client of clients.values()) {
      if (client.socket.readyState !== 1) continue
      client.heard = false
      client.socket.ping()
    }
    sendToClients({ type: 'heartbeat' })
  }, HEARTBEAT_MS)
  heartbeat.unref()

  const sendError = (socket: WebSocketConnection, error: ProtocolError, requestId?: string) =>
    send(socket, { type: 'error', requestId, error })

  const info = (id: string) => {
    const record = devices.get(id)
    return record
      ? deviceInfo(
          record,
          [...clients.values()].some((c) => c.deviceId === id && c.role !== null),
        )
      : undefined
  }
  const allDevices = () => devices.list().map((r) => info(r.id)!)
  const filtered = (client: Client): MacroState =>
    allowedState(store.getState(), devices.get(client.deviceId!)?.settings.allowedScreenIds)
  /**
   * The action-state keys a screen-limited remote may hear about, or undefined
   * when it may see every screen. Readings carry no macro id, but they still
   * describe actions on screens it is not allowed to see.
   */
  const visibleStateKeys = (client: Client): Set<string> | undefined => {
    if (devices.get(client.deviceId!)?.settings.allowedScreenIds == null) return undefined
    return new Set(
      Object.values(filtered(client).macros)
        .map((macro) => macroStateSource(macro)?.key)
        .filter((key) => key !== undefined),
    )
  }
  const snapshot = (client: Client) => {
    const state = client.role === 'remote' ? remoteState(filtered(client)) : store.getState()
    if (client.role === 'remote') {
      client.remoteState = structuredClone(state)
      client.allowedKey = JSON.stringify(devices.get(client.deviceId!)?.settings.allowedScreenIds ?? null)
    }
    const allState = client.role === 'remote' ? actionState.snapshot() : undefined
    const visible = client.role === 'remote' ? visibleStateKeys(client) : undefined
    const cachedState =
      allState &&
      Object.fromEntries(
        Object.values(allState)
          .filter((entry) => !visible || visible.has(entry.key))
          .map(remoteEntry)
          .map((entry) => [entry.key, entry]),
      )
    send(client.socket, {
      type: 'snapshot',
      protocolVersion: PROTOCOL_VERSION,
      state,
      device: info(client.deviceId!),
      ...(client.role === 'editor'
        ? { catalogs: nodes.catalogs(), nodes: nodes.infos(), devices: allDevices(), saveFailing: stateFile.failing }
        : {}),
      ...(cachedState ? { actionState: cachedState } : {}),
      powerStates: power.all(),
    })
  }
  const broadcast = (msg: MasterToClientMessage) => {
    for (const client of clients.values()) {
      if (client.role === 'editor') send(client.socket, msg)
      else if (client.role === 'remote' && msg.type === 'state-patch') {
        const old = client.remoteState,
          next = remoteState(filtered(client))
        const diff = <T>(before: Record<string, T>, after: Record<string, T>): Record<string, T | null> =>
          Object.fromEntries(
            [...new Set([...Object.keys(before), ...Object.keys(after)])]
              .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
              .map((key) => [key, after[key] ?? null]),
          )
        const screens = diff(old?.screens ?? {}, next.screens),
          macros = diff(old?.macros ?? {}, next.macros)
        client.remoteState = structuredClone(next)
        // An edit on a screen this remote cannot see changes nothing it has.
        if (!Object.keys(screens).length && !Object.keys(macros).length && !msg.settings && !msg.plugins) continue
        send(client.socket, {
          type: 'state-patch',
          screens,
          macros,
          ...(msg.settings ? { settings: msg.settings } : {}),
          ...(msg.plugins ? { plugins: msg.plugins } : {}),
        })
      } else if (client.role === 'remote') send(client.socket, msg)
    }
  }
  const freshEditors = (msg: MasterToClientMessage) => {
    for (const c of clients.values()) if (c.role === 'editor' && pairing.isFresh(c.socket)) send(c.socket, msg)
  }
  pairing.on('mode', (mode) => {
    for (const c of clients.values()) if (c.role === 'editor') send(c.socket, mode)
  })
  pairing.on('prompt', (p) => {
    send(p.socket, { type: 'pair-pending', requestId: p.requestId, expiresAt: p.expiresAt })
    freshEditors({
      type: 'pair-prompt',
      requestId: p.requestId,
      role: p.role,
      label: p.label,
      ip: p.ip,
      userAgent: p.userAgent,
      expiresAt: p.expiresAt,
    })
  })
  pairing.on('challenge', (p, choices) => {
    freshEditors({ type: 'pair-challenge', requestId: p.requestId, answer: p.answer })
    send(p.socket, { type: 'pair-choices', requestId: p.requestId, choices })
  })
  pairing.on('closed', (p, outcome, ticket) => {
    freshEditors({ type: 'pair-closed', requestId: p.requestId, outcome })
    if (outcome !== 'cancelled') {
      send(p.socket, {
        type: 'pair-result',
        requestId: p.requestId,
        ok: outcome === 'paired',
        ...(ticket ? { ticket } : {}),
      })
      if (outcome !== 'paired')
        sendError(p.socket, { code: outcome === 'expired' ? 'pair-expired' : 'pair-failed', message: 'Pairing failed' })
    }
  })
  devices.on('change', (id: string) => {
    for (const c of clients.values()) {
      if (c.role === 'editor') send(c.socket, { type: 'devices', devices: allDevices() })
      if (c.deviceId === id && c.role && c.role !== 'action-server') {
        const device = info(id)
        if (device) {
          send(c.socket, { type: 'device-update', device })
          if (c.role === 'remote' && c.allowedKey !== JSON.stringify(device.settings.allowedScreenIds ?? null))
            snapshot(c)
        }
      }
    }
  })
  devices.on('revoked', (id: string) => {
    const enrolled = enrolledNodeIds()
    power.retain(enrolled)
    secrets.retain(enrolled)
    for (const { id: follower, settings } of devices.list())
      if (settings.boundNodeId && !enrolled.has(settings.boundNodeId))
        devices.update(follower, { settings: { boundNodeId: null } })
    for (const c of clients.values())
      if (c.deviceId === id) {
        sendError(c.socket, { code: 'revoked', message: 'Device revoked' })
        c.socket.close()
      }
  })

  const nodePlugins = new Map<WebSocketConnection, ActionServerHello['plugins']>()
  // Track attempts only across node hellos, not broadcasts, which may overlap in flight.
  const syncProgress = new Map<
    WebSocketConnection,
    {
      sent: Set<string>
      failures: Map<string, number>
      blocked: Set<string>
    }
  >()
  /** The list of plugins was lost with the state, so its being empty doesn't mean that they were removed. */
  let pluginsLost = stateFile.damaged && !Object.keys(store.getState().plugins ?? {}).length
  const syncNode = (socket: WebSocketConnection) => {
    if (Object.keys(store.getState().plugins ?? {}).length) pluginsLost = false
    // An empty list would have the action server delete their secrets.
    if (pluginsLost) return
    const present = nodePlugins.get(socket) ?? []
    const progress = syncProgress.get(socket)!
    let bytes = 0
    let included = 0
    const desired = Object.values(store.getState().plugins ?? {})
      .filter((plugin) => plugin.enabled)
      .flatMap((plugin) => {
        const files = plugins.get(plugin.id, plugin.sha256)
        if (!files) return []
        const key = JSON.stringify([plugin.id, plugin.sha256])
        const missing = !present.some((item) => item.id === plugin.id && item.sha256 === plugin.sha256)
        const size = Object.values(files).reduce((sum, data) => sum + data.length, 0)
        const include = missing && !progress.blocked.has(key) && (included === 0 || bytes + size <= 32 * 1024 * 1024)
        if (include) {
          bytes += size
          included++
          progress.sent.add(key)
        }
        return [
          {
            id: plugin.id,
            sha256: plugin.sha256,
            settings: plugin.settings,
            ...(include ? { files } : {}),
          },
        ]
      })
    // One whose package can't be read any more doesn't run either, but isn't removed: its secrets and data stay.
    const disabled = Object.values(store.getState().plugins ?? {})
      .filter((plugin) => !plugin.enabled || !plugins.get(plugin.id, plugin.sha256))
      .map((plugin) => plugin.id)
    if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'plugin-sync', plugins: desired, disabled }))
  }
  const sendingSecrets = new Set<object>()
  /** Sends a node the secrets that wait for it, and forgets each once the node has written it down. */
  const deliverSecrets = (nodeId: string) => {
    const node = nodes.getById(nodeId)
    if (!node) return
    for (const [pluginId, values] of secrets.of(nodeId)) {
      if (sendingSecrets.has(values)) continue
      sendingSecrets.add(values)
      void router.sendSecrets(node.socket, { type: 'plugin-secrets', nodeId, pluginId, values }).then((received) => {
        sendingSecrets.delete(values)
        if (received) secrets.delivered(nodeId, pluginId, values)
        secrets.save()
      })
    }
  }
  const syncAll = () => {
    for (const socket of nodePlugins.keys()) syncNode(socket)
  }

  // An action server usually registers after the editor's snapshot, so editors
  // are told whenever the set of catalogs changes.
  nodes.onChange(() => {
    for (const { socket, role } of clients.values()) {
      if (role === 'editor')
        send(socket, {
          type: 'catalogs',
          catalogs: nodes.catalogs(),
          nodes: nodes.infos(),
        })
    }
    actionState.recompute()
  })

  const shutdown = () => {
    if (isShuttingDown) return
    isShuttingDown = true
    clearInterval(heartbeat)
    const open = [...clients.keys(), wss, editorWss, { close: () => server.stop() }]
    // One that can't be closed must not keep the others open.
    for (const connection of open)
      try {
        connection.close()
      } catch (error) {
        console.warn('[WebSocket] could not close a connection:', errorText(error))
      }
  }

  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  process.once('beforeExit', shutdown)

  wss.on('connection', (socket, req) => {
    // Without a listener, an invalid or oversized frame from anyone would stop the whole master.
    socket.on('error', (error) => console.warn('[WebSocket] connection failed:', error.message))
    if (!validOrigin(req.headers.origin, req.headers.host, options.httpPort ?? HTTP_PORT)) {
      sendError(socket, { code: 'bad-origin', message: 'Origin does not match host' })
      socket.close()
      return
    }
    const credential = devices.authenticate(cookieSecret(req.headers.cookie))
    const client: Client = {
      socket,
      role: null,
      viewedScreenId: null,
      address: req.socket.remoteAddress,
      userAgent: req.headers['user-agent'] ?? '',
      heard: true,
    }
    clients.set(socket, client)
    socket.on('pong', () => (client.heard = true))

    socket.on('message', (raw: { toString(): string }) => {
      // Too late to be saved. The editor still has it, and sends it again.
      if (isShuttingDown) return
      client.heard = true
      try {
        receive(raw.toString())
      } catch (error) {
        console.error('[WebSocket] could not handle a message:', error)
        sendError(socket, { code: 'invalid-message', message: 'The message could not be handled' })
      }
    })

    /** For someone who can't use this connection at all. */
    const turnAway = (error: ProtocolError) => {
      sendError(socket, error)
      socket.close()
    }

    const receive = (raw: string) => {
      const msg = parseClientMessage(raw)
      if (isProtocolError(msg)) {
        console.warn(`[WebSocket] ignored a message: ${msg.message}`)
        return sendError(socket, msg)
      }

      if (client.role === null && msg.type !== 'hello') {
        if (msg.type === 'claim') {
          const result = pairing.claim(msg.code, isLoopback(req) ? undefined : client.address)
          if (!result) sendError(socket, { code: 'bad-code', message: 'Invalid setup code' })
          else if ('ticket' in result) send(socket, { type: 'claimed', ticket: result.ticket })
          else {
            const seconds = Math.ceil(result.waitMs / 1000)
            const wait = seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`
            sendError(socket, { code: 'too-many-tries', message: `Too many wrong codes. Try again in ${wait}.` })
          }
          return
        }
        if (msg.type === 'pair-request') {
          const result = pairing.request(socket, msg.role, msg.label, client.address ?? '', client.userAgent)
          if (typeof result === 'string') sendError(socket, { code: result, message: result })
          return
        }
        if (msg.type === 'pair-answer') {
          if (!pairing.answer(socket, msg.requestId, msg.choice))
            sendError(socket, { code: 'pair-failed', message: 'Invalid pairing request' })
          return
        }
        if (msg.type === 'enroll') {
          const result = pairing.enroll(msg.token, msg.nodeId, msg.label)
          if (!result) sendError(socket, { code: 'pair-failed', message: 'Enrollment failed' })
          else if ('taken' in result)
            sendError(socket, { code: 'node-id-taken', message: `"${result.taken}" is already paired with this id` })
          else socket.send(JSON.stringify({ type: 'enrolled', deviceId: result.record.id, secret: result.secret }))
          return
        }
        sendError(socket, { code: 'invalid-message', message: 'Expected hello first' })
        return
      }

      if (msg.type === 'hello') {
        if (msg.protocolVersion !== PROTOCOL_VERSION) {
          const message = `This master speaks protocol ${PROTOCOL_VERSION}, not ${msg.protocolVersion}`
          console.warn(`[WebSocket] turned away ${msg.role}: ${message}`)
          return turnAway({ code: 'unsupported-protocol-version', message })
        }

        const record =
          msg.role === 'action-server' ? devices.authenticate(msg.secret) : credential && devices.get(credential.id)
        if (!record) return turnAway({ code: 'not-paired', message: 'Device is not paired' })
        if (
          (msg.role === 'editor' && record.role !== 'editor') ||
          (msg.role === 'remote' && record.role !== 'remote' && record.role !== 'editor') ||
          (msg.role === 'action-server' && (record.role !== 'action-server' || record.nodeId !== msg.nodeId))
        ) {
          sendError(socket, { code: 'wrong-role', message: 'Credential does not permit this role' })
          socket.close()
          return
        }
        client.deviceId = record.id
        if (msg.role === 'action-server') {
          client.role = 'action-server'
          devices.touch(record.id, client.address)
          let progress = syncProgress.get(socket)
          if (!progress) {
            progress = {
              sent: new Set(),
              failures: new Map(),
              blocked: new Set(),
            }
            syncProgress.set(socket, progress)
          } else {
            const desired = new Set(
              Object.values(store.getState().plugins ?? {})
                .filter((plugin) => plugin.enabled)
                .map((plugin) => JSON.stringify([plugin.id, plugin.sha256])),
            )
            const present = new Set((msg.plugins ?? []).map((plugin) => JSON.stringify([plugin.id, plugin.sha256])))
            for (const key of progress.sent) {
              if (!desired.has(key) || present.has(key)) {
                progress.failures.delete(key)
                continue
              }
              const failures = (progress.failures.get(key) ?? 0) + 1
              progress.failures.set(key, failures)
              if (failures >= 2 && !progress.blocked.has(key)) {
                progress.blocked.add(key)
                console.warn(`[plugins] Node ${msg.nodeId} did not install ${key}; suppressing retries`)
              }
            }
            for (const key of progress.blocked) if (!desired.has(key) || present.has(key)) progress.blocked.delete(key)
            for (const key of progress.failures.keys())
              if (!desired.has(key) || present.has(key)) progress.failures.delete(key)
            progress.sent.clear()
          }
          nodePlugins.set(socket, msg.plugins)
          // Only the one on this computer is the default target, whatever others say they are.
          nodes.register(socket, { ...msg, local: msg.local === true && isLoopback(req) })
          power.report(msg.nodeId, msg.powerState ?? 'active')
          syncNode(socket)
          deliverSecrets(msg.nodeId)
          return
        }

        nodePlugins.delete(socket)
        syncProgress.delete(socket)
        router.disconnect(socket)
        nodes.remove(socket)
        client.role = msg.role
        devices.touch(record.id, client.address)
        if (msg.role === 'remote' && msg.client) devices.setClient(record.id, msg.client)
        if (msg.role === 'remote' && msg.screenId && Object.hasOwn(filtered(client).screens, msg.screenId))
          client.viewedScreenId = msg.screenId

        snapshot(client)
        if (msg.role === 'editor') send(socket, pairing.mode)
        if (client.viewedScreenId) actionState.recompute()
        return
      }

      if (msg.type === 'action-result') {
        if (client.role === 'action-server') router.result(socket, msg)
        else
          sendError(socket, {
            code: 'invalid-message',
            message: 'action-result requires a node connection',
          })
        return
      }

      if (msg.type === 'action-state') {
        if (client.role === 'action-server') actionState.ingest(socket, msg.states)
        else
          sendError(socket, {
            code: 'invalid-message',
            message: 'action-state requires a node connection',
          })
        return
      }

      if (msg.type === 'power-state') {
        const nodeId = client.role === 'action-server' && devices.get(client.deviceId!)?.nodeId
        if (nodeId) power.report(nodeId, msg.state)
        else
          sendError(socket, {
            code: 'invalid-message',
            message: 'power-state requires a node connection',
          })
        return
      }

      if (msg.type === 'run-steps') {
        const owner = client.role === 'action-server' ? router.runOwner(socket, msg.runId) : undefined
        if (!owner) {
          sendError(socket, { code: 'forbidden', message: 'No such run on this node' }, msg.requestId)
          return
        }
        // The steps come from the macro the master sent out, never from the node.
        void steps.start(owner.macroId, owner.parameters?.[msg.key]).then((outcome) => {
          const result: StepsResult = { type: 'steps-result', requestId: msg.requestId, ...outcome }
          if (socket.readyState === 1) socket.send(JSON.stringify(result))
        })
        return
      }

      if (client.role === 'action-server') {
        sendError(socket, {
          code: 'invalid-message',
          message: 'node message is not supported',
        })
        return
      }

      if (msg.type === 'install-plugin') {
        if (client.role !== 'editor') {
          send(socket, {
            type: 'action-result',
            requestId: msg.requestId,
            ok: false,
            error: { code: 'forbidden', message: 'Editor required' },
          })
          return
        }
        try {
          const { id } = readNewPackage(msg.files)
          const existing = store.getState().plugins
          const plugin = plugins.install(msg.files, existing && Object.hasOwn(existing, id) ? existing[id] : undefined)
          const patch = store.upsertPlugin(plugin)
          stateFile.save(store.getState())
          broadcast(patch)
          syncAll()
          send(socket, {
            type: 'action-result',
            requestId: msg.requestId,
            ok: true,
            value: plugin,
          })
        } catch (error) {
          send(socket, {
            type: 'action-result',
            requestId: msg.requestId,
            ok: false,
            error: {
              code: 'invalid-plugin',
              message: error instanceof Error ? error.message : 'Invalid plugin',
            },
          })
        }
        return
      }
      if (msg.type === 'plugin-secrets') {
        if (client.role !== 'editor') {
          sendError(socket, {
            code: 'forbidden',
            message: 'Editor required',
          })
          return
        }
        const enrolled = enrolledNodeIds()
        if (msg.nodeId !== 'all' && !enrolled.has(msg.nodeId)) {
          sendError(socket, { code: 'node-offline', message: 'No such action server' })
          return
        }
        const targets = msg.nodeId === 'all' ? [...enrolled] : [msg.nodeId]
        for (const nodeId of targets) secrets.add(nodeId, msg.pluginId, msg.values)
        // On disk only when somebody has to wait for them.
        if (targets.some((nodeId) => !nodes.getById(nodeId))) secrets.save()
        for (const nodeId of targets) deliverSecrets(nodeId)
        return
      }
      if (msg.type === 'list-options' || msg.type === 'test-plugin') {
        if (client.role !== 'editor') {
          sendError(socket, { code: 'forbidden', message: 'Editor required' }, msg.requestId)
          return
        }
        void router.forward(msg, socket)
        return
      }

      if (msg.type === 'macro-trigger') {
        if (client.role === 'remote' && !Object.hasOwn(filtered(client).macros, msg.macroId)) {
          sendError(socket, { code: 'forbidden', message: 'Macro is outside allowed screens' }, msg.requestId)
          return
        }
        const { macros } = store.getState()
        const macro: Macro | undefined = Object.hasOwn(macros, msg.macroId) ? macros[msg.macroId] : undefined
        if (!macro) console.warn(`[WebSocket] there is no macro ${msg.macroId} to run`)
        if (!macro?.actionId) return
        const run =
          macro.actionId === MULTI_STEP_ACTION
            ? steps.press(macro)
            : router.run(macro, {
                value: msg.value,
                client: socket,
                owner: { macroId: macro.id, parameters: macro.parameters },
              })
        // Whether it worked, not what it returned: a command's output is no business of the device that ran it.
        void run.then((outcome) => router.reply(socket, msg.requestId, outcome.ok ? { ok: true } : outcome))
        return
      }

      if (msg.type === 'client-info') {
        if (client.role === 'remote') devices.setClient(client.deviceId!, msg.client)
        else sendError(socket, { code: 'invalid-message', message: 'client-info requires a remote connection' })
        return
      }

      if (msg.type === 'view-screen') {
        if (
          client.role === 'remote' &&
          msg.screenId !== null &&
          !Object.hasOwn(filtered(client).screens, msg.screenId)
        ) {
          sendError(socket, { code: 'forbidden', message: 'Screen is not allowed' })
          return
        }
        client.viewedScreenId = msg.screenId
        actionState.recompute()
        return
      }

      if (
        msg.type === 'pair-heartbeat' ||
        msg.type === 'resume-pairing' ||
        msg.type === 'pair-decision' ||
        msg.type === 'create-enrollment-token' ||
        msg.type === 'update-device' ||
        msg.type === 'revoke-device' ||
        msg.type === 'quit'
      ) {
        if (client.role !== 'editor') {
          sendError(socket, { code: 'forbidden', message: 'Editor required' })
          return
        }
        if (msg.type === 'pair-heartbeat') pairing.heartbeat(socket)
        else if (msg.type === 'resume-pairing') pairing.resume()
        else if (msg.type === 'pair-decision') pairing.decide(msg.requestId, msg.accept)
        else if (msg.type === 'create-enrollment-token')
          send(socket, { type: 'enrollment-token', ...pairing.mintEnrollmentToken(msg.label) })
        else if (msg.type === 'update-device') devices.update(msg.id, msg)
        else if (msg.type === 'revoke-device') devices.revoke(msg.id)
        else options.onQuit?.()
        return
      }

      if (isStateCommand(msg)) {
        if (client.role !== 'editor') {
          sendError(socket, { code: 'forbidden', message: 'Editor required' })
          return
        }
        const patch = store.applyCommand(msg)
        if (isProtocolError(patch)) {
          console.warn(`[WebSocket] refused ${msg.type}: ${patch.message}`)
          return sendError(socket, patch)
        }
        if (msg.type === 'delete-plugin') {
          plugins.delete(msg.pluginId)
          secrets.forgetPlugin(msg.pluginId)
        }
        stateFile.save(store.getState())
        scheduleImageSweep()
        broadcast(patch)
        if (msg.type === 'delete-plugin' || msg.type === 'update-plugin') syncAll()
        steps.prune((macroId) => !!store.getState().macros[macroId])
        // The edit may have bound, unbound or moved a stateful macro on a viewed screen.
        actionState.recompute()
      }
    }

    socket.on('close', () => {
      pairing.cancel(socket)
      pairing.dropHeartbeat(socket)
      router.disconnect(socket)
      nodePlugins.delete(socket)
      syncProgress.delete(socket)
      nodes.remove(socket)
      clients.delete(socket)
      const nodeId = client.role === 'action-server' && devices.get(client.deviceId!)?.nodeId
      // It may have reconnected before this connection was found dead.
      if (nodeId && !nodes.getById(nodeId)) power.lost(nodeId)
      if (client.deviceId) devices.touch(client.deviceId, client.address)
      if (client.role === 'remote' && client.viewedScreenId) actionState.recompute()
      console.log('WebSocket client disconnected')
    })
  })

  wss.on('close', shutdown)

  const backups = createBackups({
    dataRoot: stateFile.dataRoot,
    getState: () => store.getState(),
    replaceState: (state) => {
      store.replace(state)
      stateFile.save(state)
      scheduleImageSweep()
      syncAll()
      steps.prune((macroId) => !!state.macros[macroId])
      for (const client of clients.values()) {
        if (client.role !== 'editor' && client.role !== 'remote') continue
        if (client.viewedScreenId && !state.screens[client.viewedScreenId]) client.viewedScreenId = null
        snapshot(client)
      }
      actionState.recompute()
    },
    plugins,
    images,
  })

  /** Whether a device may load a macro's image: a remote only those on the screens it may see. */
  const maySeeImage = ({ role, settings }: DeviceRecord, bake: string) =>
    role === 'editor' ||
    (role === 'remote' && collectImageRefs(allowedState(store.getState(), settings.allowedScreenIds)).bakes.has(bake))

  return { listening, maySeeImage, store, stateFile, nodes, broadcast, shutdown, handleUpgrade, allowHttp, backups }
}
