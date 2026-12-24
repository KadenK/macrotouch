import { useRuntimeConfig } from '#app'
import { computed, readonly, ref } from 'vue'
import { HEARTBEAT_TIMEOUT_MS, WEBSOCKET_PORT } from '~~/packages/shared/websocket'
import { PROTOCOL_VERSION } from '~~/packages/shared/protocol'
import type { ClientToMasterMessage, MasterToClientMessage, ProtocolError } from '~~/packages/shared/protocol'
import { clientInfo } from '~/composables/usePowerBehaviors'
import { REFUSALS } from '~/utils/refusals'

type MessageType = MasterToClientMessage['type']
type MessageHandler<T extends MessageType> = (message: Extract<MasterToClientMessage, { type: T }>) => void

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
 * While `reconnecting`, the page still shows what it last got. `offline` is for good: the master refused this page,
 * and trying again would not change that.
 */
export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'offline'

const isFinal = ({ code }: ProtocolError) => code in REFUSALS || code === 'unsupported-protocol-version'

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
  const status = ref<ConnectionStatus>('connecting')
  const isConnected = computed(() => status.value === 'open')
  const fatalError = ref<ProtocolError | null>(null)
  /** What to do with each message. Set once, and kept from one connection to the next. */
  const handlers: { [T in MessageType]?: MessageHandler<T> } = {}

  let stopped = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retryDelay = FIRST_RETRY_MS
  /** Failed attempts since the page loaded, until one succeeds. */
  let refusals: number | null = 0
  /** Runs out when the master has gone without closing the connection, as when its computer sleeps. */
  let silenceTimer: ReturnType<typeof setTimeout> | undefined
  let heardAt = Date.now()

  function retryLater() {
    clearTimeout(retryTimer)
    // Up to half as long again, at random, or all remotes would come back in the same moment after a restart.
    retryTimer = setTimeout(openSocket, retryDelay * (1 + Math.random() / 2))
    retryDelay = Math.min(MAX_RETRY_MS, retryDelay * 2)
  }

  /** For when something changed that may have been the reason for the failed attempts. */
  function retryNow() {
    if (stopped || fatalError.value || ws.value) return
    clearTimeout(retryTimer)
    retryDelay = FIRST_RETRY_MS
    openSocket()
  }

  function openSocket() {
    const role = roleForPath(window.location.pathname)
    if (!role || ws.value) return
    if (status.value !== 'reconnecting') status.value = 'connecting'
    const socket = new WebSocket(masterSocketUrl())
    ws.value = socket

    const closed = () => {
      clearTimeout(silenceTimer)
      ws.value = null
      // Twice, so a master that is just starting isn't taken for a refusal.
      if (refusals !== null && ++refusals >= 2) void leaveIfCertificateRefused()
      const final = stopped || !!fatalError.value
      status.value = final ? 'offline' : 'reconnecting'
      if (!final) retryLater()
    }
    const dropAfter = (ms: number) => {
      clearTimeout(silenceTimer)
      silenceTimer = setTimeout(() => {
        // Closing waits for an answer that won't come, so let go of it first.
        socket.onopen = socket.onmessage = socket.onclose = null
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
      retryDelay = FIRST_RETRY_MS
      status.value = 'open'
      // The master answers this with everything there is to know, so nothing that was missed has to be asked for.
      const hello = { type: 'hello', protocolVersion: PROTOCOL_VERSION } as const
      send(role === 'remote' ? { ...hello, role, client: clientInfo.value } : { ...hello, role })
    }

    socket.onmessage = ({ data }: MessageEvent<string>) => {
      heard()
      const message: MasterToClientMessage = JSON.parse(data)
      // The master closes the connection right after an error like this, and `closed` has to know why.
      if (message.type === 'error' && isFinal(message.error)) fatalError.value = message.error
      // A newer master may send messages this page doesn't know.
      const handler = handlers[message.type] as MessageHandler<MessageType> | undefined
      handler?.(message)
    }

    // An error is always followed by this, and the browser logs what it was.
    socket.onclose = closed
  }

  const connect = () => {
    stopped = false
    openSocket()
  }

  const disconnect = () => {
    stopped = true
    clearTimeout(retryTimer)
    ws.value?.close()
  }

  /** Returns whether it was sent: nothing is while the connection is down. */
  const send = (message: ClientToMasterMessage): boolean => {
    const open = ws.value?.readyState === WebSocket.OPEN
    if (open) ws.value!.send(JSON.stringify(message))
    return open
  }

  const on = <T extends MessageType>(type: T, handler: MessageHandler<T>) => {
    Object.assign(handlers, { [type]: handler })
  }

  // The network is back, or someone picked the phone up again: no need to wait for the next attempt.
  window.addEventListener('online', retryNow)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) retryNow()
  })

  return {
    isConnected,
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

let singleton: ReturnType<typeof createWebSocket> | undefined

/** The page's one connection to the master. It opens by itself on a page that needs it. */
export const useWebSocket = () => {
  if (!singleton) {
    singleton = createWebSocket()
    singleton.connect()
  }
  return singleton
}
