import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import type { TlsIdentity } from './tls-identity'

/** The first byte of every TLS connection. No HTTP request starts with it. */
const TLS_HANDSHAKE = 0x16
/** Browsers open connections ahead of need, so a silent one is normal for a while. */
const SILENCE_MS = 60_000

/** The path a request asks for, or undefined when its URL cannot be read, such as `//`. */
export const requestPath = (req: http.IncomingMessage) => {
  try {
    return new URL(req.url ?? '/', 'http://localhost').pathname
  } catch {
    return undefined
  }
}

export type UpgradeHandler = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void

/**
 * One port that answers both HTTP and HTTPS (and ws and wss), told apart by the
 * first byte. An `http://` address can then lead to the `https://` one, and the
 * handlers decide what plain HTTP may do.
 */
export function createSharedPort(identity: TlsIdentity, onRequest: http.RequestListener, onUpgrade: UpgradeHandler) {
  const plain = http.createServer(onRequest)
  const secure = https.createServer(identity.credentials, onRequest)
  for (const server of [plain, secure]) server.on('upgrade', onUpgrade)
  const renew = () => secure.setSecureContext(identity.credentials)
  identity.on('change', renew)

  const undecided = new Set<net.Socket>()
  const server = net.createServer({ allowHalfOpen: true, noDelay: true }, (socket) => {
    undecided.add(socket)
    const drop = () => socket.destroy()
    socket.setTimeout(SILENCE_MS, drop)
    socket.once('error', drop)
    socket.once('end', drop)
    socket.once('close', () => undecided.delete(socket))
    socket.once('data', (first: Buffer) => {
      undecided.delete(socket)
      socket.setTimeout(0)
      socket.off('timeout', drop)
      socket.off('error', drop)
      socket.off('end', drop)
      socket.pause()
      socket.unshift(first)
      const target = first[0] === TLS_HANDSHAKE ? secure : plain
      target.emit('connection', socket)
      process.nextTick(() => socket.resume())
    })
  })

  return Object.assign(server, {
    /** Stops listening and drops every HTTP connection. Open websockets are left to whoever took them over. */
    stop() {
      identity.off('change', renew)
      server.close()
      for (const target of [plain, secure]) target.closeAllConnections()
      for (const socket of undecided) socket.destroy()
    },
  })
}

const peerAddress = (req: http.IncomingMessage) => req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? ''
const isLoopbackAddress = (address: string) => address === '::1' || address.startsWith('127.')

/** Reverse proxies on other computers, by address. One on this computer needs no mention. */
const trustedProxies = new Set(
  (process.env.MACROTOUCH_TRUSTED_PROXIES ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean),
)

/**
 * Encrypted all the way here, or up to a reverse proxy in front. Anyone can send the header, so it only
 * counts from a proxy that is known.
 */
export const isEncrypted = (req: http.IncomingMessage) => {
  if ('encrypted' in req.socket) return true
  const peer = peerAddress(req)
  return req.headers['x-forwarded-proto'] === 'https' && (isLoopbackAddress(peer) || trustedProxies.has(peer))
}

/** From this computer itself, so it never crosses the network. What a proxy here passes on did. */
export const isLoopback = (req: http.IncomingMessage) =>
  isLoopbackAddress(peerAddress(req)) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-proto']
