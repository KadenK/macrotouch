import { useRuntimeConfig } from '#app'
import { HEARTBEAT_TIMEOUT_MS, WEBSOCKET_PORT } from '~~/packages/shared/websocket'
import { PROTOCOL_VERSION } from '~~/packages/shared/protocol'
import type {
  ActionResult,
  ActionStateMessage,
  CatalogsMessage,
  ClientToMasterMessage,
  DevicesMessage,
  DeviceUpdate,
  EnrollmentToken,
  MasterToClientMessage,
  PairChallenge,
  PairClosed,
  PairingMode,
  PairPrompt,
  PowerStatesMessage,
  ProtocolError,
  ProtocolErrorCode,
  Snapshot,
  StatePatch,
} from '~~/packages/shared/protocol'
import { clientInfo } from '~/composables/usePowerBehaviors'

type WebSocketHandlers = {
  snapshot?: (snapshot: Snapshot) => void
  patch?: (patch: StatePatch) => void
  catalogs?: (catalogs: CatalogsMessage) => void
  actionState?: (states: ActionStateMessage['states']) => void
  actionResult?: (result: ActionResult) => void
  devices?: (message: DevicesMessage) => void
  deviceUpdate?: (message: DeviceUpdate) => void
  powerStates?: (message: PowerStatesMessage) => void
  pairingMode?: (message: PairingMode) => void
  pairPrompt?: (message: PairPrompt) => void
  pairChallenge?: (message: PairChallenge) => void
  pairClosed?: (message: PairClosed) => void
  enrollmentToken?: (message: EnrollmentToken) => void
  error?: (error: ProtocolError) => void
  open?: () => void
  close?: () => void
  socketError?: (error: Event) => void
}

/** `/remote` is the touch runtime and `/editor*` is the editor. Other pages (claim, pair) have no session to open. */
export const roleForPath = (pathname: string): 'remote' | 'editor' | null => {
  if (pathname === '/remote' || pathname === '/remote/') return 'remote'
  if (pathname === '/editor' || pathname.startsWith('/editor/')) return 'editor'
  return null
}

/**
 * The master's websocket: the page's own host. The device cookie rides along.
 *
 * On HTTPS it is on the page's own port too, since a browser may tie the
 * certificate the user accepted to that port.
 */
export const masterSocketUrl = (): string => {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const { masterHost, websocketPort } = useRuntimeConfig().public
  if (protocol === 'wss:' && !masterHost) return `wss://${window.location.host}/ws`
  const host = masterHost || window.location.hostname
  return `${protocol}//${host}:${websocketPort || WEBSOCKET_PORT}`
}

/**
 * Connection state as the UI needs to see it.
 *
 * `reconnecting` means the last known layout is still on screen but may be
 * stale. `offline` is terminal: the master refused this client, so retrying
 * would not help and the UI should say why.
 */
export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'offline'

/**
 * Refusals, as opposed to a dropped wire. These stop the retry loop.
 *
 * A device that is unpaired or was revoked has to stop and show the pairing
 * screen rather than hammer the master. Every other code is recoverable and
 * leaves the connection alone.
 */
const FATAL_CODES = new Set<ProtocolErrorCode>([
  'unsupported-protocol-version',
  'not-paired',
  'revoked',
  'bad-origin',
  'wrong-role',
])

/**
 * Call when a websocket closed without ever opening. Some browsers, Safari on
 * iPhone among them, load a page whose certificate the user accepted but refuse
 * websockets to it. When the page is reachable and only the socket is not, this
 * goes to the page that explains how to install the certificate.
 */
export const leaveIfCertificateRefused = async () => {
  if (window.location.protocol !== 'https:') return
  const reachable = await fetch('/api/health', { cache: 'no-store' }).then(
    (response) => response.ok,
    () => false,
  )
  if (!reachable) return
  const { pathname, search } = window.location
  window.location.replace(`/connect?to=${encodeURIComponent(pathname + search)}`)
}

const FIRST_RETRY_MS = 500
/** Short, so a remote is back soon after the computer it follows wakes. */
const MAX_RETRY_MS = 5000
/** A computer that is asleep never answers, and the browser would wait for minutes. */
const CONNECT_TIMEOUT_MS = 8000

const createWebSocket = () => {
  const ws = ref<WebSocket | null>(null)
  const isConnected = ref(false)
  const status = ref<ConnectionStatus>('connecting')
  const fatalError = ref<ProtocolError | null>(null)
  const handlers = reactive<WebSocketHandlers>({})

  // Handlers are registered once by the sync plugin and outlive any single
  // socket, so reconnecting is just a new socket plus another `hello`.
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryDelay = FIRST_RETRY_MS
  let stopped = false
  /** Failed attempts since the page loaded, until one succeeds. */
  let refusals: number | null = 0
  /** Runs out when the master has gone without closing the connection, as when its computer sleeps. */
  let silenceTimer: ReturnType<typeof setTimeout> | null = null
  let heardAt = Date.now()

  function clearRetry() {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  function scheduleRetry() {
    if (stopped || fatalError.value || retryTimer !== null) return
    status.value = 'reconnecting'
    // Jitter so a roomful of clients does not retry in lockstep after a restart.
    const delay = retryDelay + Math.random() * retryDelay * 0.5
    retryTimer = setTimeout(() => {
      retryTimer = null
      openSocket()
    }, delay)
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS)
  }

  /** Skip the remaining backoff — the reason we were offline just went away. */
  function retryNow() {
    if (stopped || fatalError.value || ws.value) return
    clearRetry()
    retryDelay = FIRST_RETRY_MS
    openSocket()
  }

  function openSocket() {
    if (ws.value) return

    const role = roleForPath(window.location.pathname)
    if (!role) return

    if (status.value !== 'reconnecting') status.value = 'connecting'

    const socket = new WebSocket(masterSocketUrl())
    ws.value = socket

    const closed = () => {
      if (silenceTimer !== null) clearTimeout(silenceTimer)
      isConnected.value = false
      ws.value = null
      handlers.close?.()
      // Twice, so a master that is just starting isn't taken for a refusal.
      if (refusals !== null && ++refusals >= 2) void leaveIfCertificateRefused()
      if (fatalError.value) status.value = 'offline'
      else if (stopped) status.value = 'offline'
      else scheduleRetry()
      console.log('WebSocket disconnected')
    }
    const dropAfter = (ms: number) => {
      if (silenceTimer !== null) clearTimeout(silenceTimer)
      silenceTimer = setTimeout(() => {
        // Closing waits for an answer that won't come, so let go of it first.
        socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
        socket.close()
        closed()
      }, ms)
    }
    const heard = () => {
      heardAt = Date.now()
      dropAfter(HEARTBEAT_TIMEOUT_MS)
    }
    dropAfter(CONNECT_TIMEOUT_MS)

    socket.onopen = () => {
      heard()
      refusals = null
      isConnected.value = true
      status.value = 'open'
      retryDelay = FIRST_RETRY_MS
      // hello first, always. The master answers with a snapshot, and the store
      // applies that wholesale — so replaying it here is what resyncs a client
      // that has been away.
      const hello = { type: 'hello', protocolVersion: PROTOCOL_VERSION } as const
      send(role === 'remote' ? { ...hello, role, client: clientInfo.value } : { ...hello, role })
      handlers.open?.()
      console.log('WebSocket connected')
    }

    socket.onmessage = (event: MessageEvent) => {
      heard()
      let data: MasterToClientMessage | undefined
      try {
        data = JSON.parse(event.data)
      } catch {
        console.warn('Received invalid websocket message')
        return
      }

      if (!data || typeof data !== 'object' || !('type' in data)) return

      switch (data.type) {
        case 'snapshot':
          handlers.snapshot?.(data)
          break
        case 'state-patch':
          handlers.patch?.(data)
          break
        case 'catalogs':
          handlers.catalogs?.(data)
          break
        case 'devices':
          handlers.devices?.(data)
          break
        case 'device-update':
          handlers.deviceUpdate?.(data)
          break
        case 'power-states':
          handlers.powerStates?.(data)
          break
        case 'pairing-mode':
          handlers.pairingMode?.(data)
          break
        case 'pair-prompt':
          handlers.pairPrompt?.(data)
          break
        case 'pair-challenge':
          handlers.pairChallenge?.(data)
          break
        case 'pair-closed':
          handlers.pairClosed?.(data)
          break
        case 'enrollment-token':
          handlers.enrollmentToken?.(data)
          break
        case 'error':
          // The master closes the socket straight after a fatal error, so record
          // it before `onclose` decides whether to come back.
          if (FATAL_CODES.has(data.error.code)) {
            fatalError.value = data.error
            status.value = 'offline'
            clearRetry()
          }
          handlers.error?.(data.error)
          break
        case 'action-state':
          handlers.actionState?.(data.states)
          break
        case 'action-result':
          handlers.actionResult?.(data)
          break
      }
    }

    socket.onclose = closed

    socket.onerror = (error: Event) => {
      handlers.socketError?.(error)
      console.error('WebSocket error:', error)
    }
  }

  const connect = () => {
    stopped = false
    openSocket()
  }

  const disconnect = () => {
    stopped = true
    clearRetry()
    ws.value?.close()
  }

  const send = (data: ClientToMasterMessage) => {
    if (ws.value && ws.value.readyState === 1) {
      ws.value.send(JSON.stringify(data))
    }
  }

  const on = <T extends keyof WebSocketHandlers>(event: T, handler: NonNullable<WebSocketHandlers[T]>) => {
    handlers[event] = handler
  }

  if (typeof window !== 'undefined') {
    // A phone that was asleep or off the network comes back to a dead socket.
    // Both of these mean the backoff is now pointless, so collapse it.
    window.addEventListener('online', retryNow)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') retryNow()
    })
  }

  return {
    isConnected: readonly(isConnected),
    status: readonly(status),
    fatalError: readonly(fatalError),
    /** When anything last came from the master, in epoch ms. */
    lastHeardAt: () => heardAt,
    connect,
    disconnect,
    send,
    on,
  }
}

let singleton: ReturnType<typeof createWebSocket> | null = null

export const useWebSocket = () => {
  if (!singleton) {
    singleton = createWebSocket()
    if (typeof window !== 'undefined' && roleForPath(window.location.pathname)) {
      singleton.connect()
    }
  }
  return singleton
}
