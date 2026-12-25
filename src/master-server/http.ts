import { createHash } from 'crypto'
import fs from 'fs'
import type http from 'http'
import path from 'path'
import { pipeline } from 'stream'
import type { PluginRegistry } from './plugin-registry'
import { ImageError, bakedContentType, originalContentType, type MacroImages } from './macro-images'
import { BAKED_FILE_RE, IMAGE_ID_RE } from './image-ids'
import { IMAGE_LIMITS } from '../../packages/shared/types/macro'
import { isSafePluginPath } from '../../packages/shared/types/plugin'
import type { PairingService } from './pairing'
import type { DeviceRecord, DeviceStore } from './devices'
import { cookieSecret, deviceCookies, deviceInfo, validOrigin } from './devices'
import { iconData, iconNames } from './icons'
import { listAddresses } from './addresses'
import { BackupError, MAX_BACKUP_BYTES, type Backups } from './backup'
import { createDevUi } from './dev-ui'
import { createSharedPort, isEncrypted, isLoopback, requestPath, type UpgradeHandler } from './shared-port'
import type { TlsIdentity } from './tls-identity'

/**
 * Serves the built web apps and this computer's IP addresses.
 *
 * Plain Node, no framework: the master runs as its own process.
 *
 * Pages and user data are gated on the `mt_device` cookie, by the role of the
 * device record behind it, never by the request's address: `/editor/*` needs an
 * editor, `/remote` a remote or editor, and `/` sends a paired device to its
 * page. Built assets, icons and plugin code stay open.
 *
 * The port answers HTTP and HTTPS. Unless the user allows otherwise, another
 * device on plain HTTP gets only `/connect`, the page that moves it to HTTPS, so
 * nothing private crosses the network unencrypted. This computer itself may use
 * plain HTTP, as the desktop app does.
 */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
}

const IMAGE_CORS = {}

/** Headers that stop an image from ever being treated as a page, whatever it contains. */
const IMAGE_SAFETY = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
}

const sendJson = (res: http.ServerResponse, status: number, body: unknown, headers: http.OutgoingHttpHeaders = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...IMAGE_CORS, ...headers })
  res.end(JSON.stringify(body))
}

/** The body, or null once it passes `limit` (the request is then answered and cut off). */
const readBody = (req: http.IncomingMessage, res: http.ServerResponse, limit: number) =>
  new Promise<Buffer | null>((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    const tooLarge = () => {
      if (done) return
      done = true
      sendJson(res, 413, { error: 'Request body is too large' }, { Connection: 'close' })
      res.once('finish', () => req.destroy())
      resolve(null)
    }
    if (Number(req.headers['content-length']) > limit) return tooLarge()
    req.on('data', (chunk: Buffer) => {
      if (done) return
      size += chunk.length
      if (size > limit) {
        chunks.length = 0
        return tooLarge()
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!done) {
        done = true
        resolve(Buffer.concat(chunks))
      }
    })
    req.on('error', () => {
      if (!done) {
        done = true
        resolve(null)
      }
    })
  })

export function startHttpServer(
  port: number,
  staticDir: string,
  {
    devices,
    pairing,
    plugins,
    images,
    identity,
    allowHttp,
    backups,
    onUpgrade,
    maySeeImage,
  }: {
    devices: DeviceStore
    pairing: PairingService
    plugins: PluginRegistry
    images: MacroImages
    identity: TlsIdentity
    /** Whether other devices may use the app without encryption. */
    allowHttp: () => boolean
    backups: Backups
    /** Takes the websockets opened on `/ws`: a browser that accepted this port's certificate may not accept another's. */
    onUpgrade: UpgradeHandler
    /** Whether a device may load the baked image `<id>-<rev>`. */
    maySeeImage: (device: DeviceRecord, bake: string) => boolean
  },
) {
  const root = path.resolve(staticDir)
  const devUi = process.env.MACROTOUCH_DEV_UI ? createDevUi(process.env.MACROTOUCH_DEV_UI) : undefined

  /** A file that vanishes, or a reader that leaves, ends this response and nothing else. */
  const stream = (file: string, res: http.ServerResponse) => {
    // The reader left while the file was looked up. Instead of calling back, `pipeline` would throw.
    if (res.destroyed) return
    pipeline(fs.createReadStream(file), res, (error) => {
      if (error && (error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE')
        console.warn(`[HTTP] could not send ${file}:`, error.message)
    })
  }

  const sendFile = (res: http.ServerResponse, filePath: string, headOnly: boolean) => {
    const ext = path.extname(filePath).toLowerCase()
    // The build names these after their content. The rest (the page itself above all) may change with an update.
    const named = path.dirname(filePath) === path.join(root, '_nuxt')
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': named ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    if (headOnly) {
      res.end()
      return
    }
    stream(filePath, res)
  }

  const sendImage = (res: http.ServerResponse, file: string, contentType: string, cache: string, headOnly: boolean) => {
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, IMAGE_CORS).end()
        return
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': stat.size,
        'Cache-Control': cache,
        ...IMAGE_CORS,
        ...IMAGE_SAFETY,
      })
      if (headOnly) res.end()
      else stream(file, res)
    })
  }

  const handleImageRequest = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    device: DeviceRecord,
  ) => {
    const isEditor = () => device.role === 'editor'
    const method = req.method ?? 'GET'
    try {
      if (method === 'OPTIONS') {
        res.writeHead(204, IMAGE_CORS).end()
        return
      }

      if (method === 'POST') {
        const bake = /^\/api\/macro-image\/([^/]+)\/bake$/.exec(pathname)
        if (pathname !== '/api/macro-image' && !bake) {
          res.writeHead(404, IMAGE_CORS).end()
          return
        }
        if (!isEditor()) {
          console.warn(`[Images] refused ${pathname} from ${req.socket.remoteAddress ?? 'unknown'}`)
          sendJson(res, 401, { error: 'Pairing token required' })
          return
        }
        if (bake) {
          if (!IMAGE_ID_RE.test(bake[1]!)) {
            sendJson(res, 404, { error: 'No such image' })
            return
          }
          const body = await readBody(req, res, 4096)
          if (!body) return
          let options: { span?: unknown; crop?: unknown }
          try {
            options = JSON.parse(body.toString('utf8'))
          } catch {
            sendJson(res, 400, { error: 'Body must be JSON' })
            return
          }
          sendJson(res, 200, await images.bake(bake[1]!, { span: options?.span, crop: options?.crop }))
          return
        }
        const body = await readBody(req, res, IMAGE_LIMITS.maxBytes)
        if (!body) return
        sendJson(res, 200, await images.ingest(body, req.headers['content-type']))
        return
      }

      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, IMAGE_CORS).end()
        return
      }
      const headOnly = method === 'HEAD'

      // Matched on the raw path: no decoding, so nothing like `..%2f` ever reaches the file system.
      const baked = pathname.startsWith('/macro-images/baked/') && BAKED_FILE_RE.exec(pathname.slice(20))
      if (baked) {
        const [, id, rev, ext] = baked
        if (!maySeeImage(device, `${id}-${rev}`)) {
          res.writeHead(404, IMAGE_CORS).end()
          return
        }
        sendImage(
          res,
          images.bakedFile(id!, rev!, ext!),
          bakedContentType(ext!),
          'private, max-age=31536000, immutable',
          headOnly,
        )
        return
      }

      const original = pathname.startsWith('/macro-images/originals/') && pathname.slice(24)
      if (original && IMAGE_ID_RE.test(original)) {
        if (!isEditor()) {
          console.warn(`[Images] refused ${pathname} from ${req.socket.remoteAddress ?? 'unknown'}`)
          res.writeHead(401, IMAGE_CORS).end()
          return
        }
        const found = images.findOriginal(original)
        if (!found) {
          res.writeHead(404, IMAGE_CORS).end()
          return
        }
        sendImage(res, found.file, originalContentType(found.ext), 'private, max-age=60', headOnly)
        return
      }

      res.writeHead(404, IMAGE_CORS).end()
    } catch (err) {
      if (res.headersSent) return
      if (err instanceof ImageError) sendJson(res, err.status, { error: err.message })
      else {
        console.error('[Images] request failed:', err)
        sendJson(res, 500, { error: 'Internal error' })
      }
    }
  }

  const handleBackupRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      if (req.method === 'GET') {
        const backup = await backups.create()
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Length': backup.length,
          'Cache-Control': 'no-store',
        })
        res.end(backup)
        return
      }
      const body = await readBody(req, res, MAX_BACKUP_BYTES)
      if (body) sendJson(res, 200, await backups.restore(body))
    } catch (error) {
      if (res.headersSent) return
      if (error instanceof BackupError) sendJson(res, 400, { error: error.message })
      else {
        console.error('[Backup] request failed:', error)
        sendJson(res, 500, { error: 'The backup failed on the computer running MacroTouch' })
      }
    }
  }

  /** `/icons/names.json`, and `/icons/<set>.json?icons=<name>,<name>` as the Iconify API has it. */
  const handleIconRequest = async (req: http.IncomingMessage, res: http.ServerResponse, pathname: string) => {
    try {
      const prefix = /^\/icons\/([a-z0-9-]+)\.json$/.exec(pathname)?.[1]
      const names = new URL(req.url ?? '/', 'http://localhost').searchParams.get('icons')?.split(',') ?? []
      const body = prefix === 'names' ? await iconNames() : prefix && (await iconData(prefix, names))
      if (!body) return sendJson(res, 404, { error: 'not-found' })
      // An update can bring other icons, so the browser asks each time whether its copy is still good.
      const etag = `"${createHash('sha1').update(JSON.stringify(body)).digest('base64url')}"`
      const headers = { 'Cache-Control': 'no-cache', ETag: etag }
      if (req.headers['if-none-match'] === etag) res.writeHead(304, headers).end()
      else sendJson(res, 200, body, headers)
    } catch (error) {
      console.error('[HTTP] could not read the icons:', error)
      sendJson(res, 500, { error: 'Internal error' })
    }
  }

  const handle: http.RequestListener = (req, res) => {
    const pathname = requestPath(req)
    if (pathname === undefined) {
      res.writeHead(400).end()
      return
    }
    const secret = cookieSecret(req.headers.cookie)
    const device = devices.authenticate(secret)
    const isEditor = () => device?.role === 'editor'
    const isBrowser = () => device?.role === 'editor' || device?.role === 'remote'
    const secure = isEncrypted(req)
    const cookie = (value: string) =>
      deviceCookies(value, { secure, dropPlain: secure && !allowHttp() && !isLoopback(req) })
    /** This device has to move to HTTPS before it gets anything of the user's. */
    const mustEncrypt = !secure && !isLoopback(req) && !allowHttp()
    const redirect = (target: string) => {
      res.writeHead(302, { Location: target })
      res.end()
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true })
      return
    }
    // Public, and needed before a device can trust anything else from here.
    if (pathname === '/api/certificate/macrotouch.crt' && (req.method === 'GET' || req.method === 'HEAD')) {
      const certificate = identity.authority
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': certificate.length })
      res.end(req.method === 'HEAD' ? undefined : certificate)
      return
    }
    if (mustEncrypt && (pathname.startsWith('/api/') || pathname.startsWith('/macro-images/'))) {
      sendJson(res, 403, { error: 'https-required' })
      return
    }
    if (pathname === '/api/session' && req.method === 'GET') {
      sendJson(res, 200, {
        claimed: devices.hasEditor(),
        claimOpen: pairing.claimOpen,
        pairingMode: pairing.mode.on,
        device: device ? deviceInfo(device) : null,
      })
      return
    }
    if (pathname === '/api/pair/complete' && req.method === 'POST') {
      if (!validOrigin(req.headers.origin, req.headers.host, port)) {
        sendJson(res, 403, { error: 'bad-origin' })
        return
      }
      void (async () => {
        const body = await readBody(req, res, 4096)
        if (!body) return
        let ticket: unknown
        try {
          ticket = JSON.parse(body.toString()).ticket
        } catch {
          sendJson(res, 400, { error: 'invalid-message' })
          return
        }
        const result = typeof ticket === 'string' ? pairing.completeTicket(ticket) : undefined
        if (!result) {
          sendJson(res, 401, { error: 'pair-failed' })
          return
        }
        sendJson(res, 200, { device: deviceInfo(result.record) }, { 'Set-Cookie': cookie(result.secret) })
      })().catch((error) => {
        console.error('[HTTP] could not complete pairing:', error)
        if (!res.headersSent) sendJson(res, 500, { error: 'pair-failed' })
      })
      return
    }
    if (pathname === '/api/ip' && req.method === 'GET') {
      if (!isEditor()) sendJson(res, 401, { error: 'not-paired' })
      else sendJson(res, 200, listAddresses())
      return
    }
    if (pathname === '/api/connection' && req.method === 'GET') {
      if (!isEditor()) sendJson(res, 401, { error: 'not-paired' })
      else sendJson(res, 200, { fingerprint: identity.fingerprint })
      return
    }
    if (pathname === '/api/backup' && (req.method === 'GET' || req.method === 'POST')) {
      if (!validOrigin(req.headers.origin, req.headers.host, port)) sendJson(res, 403, { error: 'bad-origin' })
      else if (!isEditor()) sendJson(res, 401, { error: 'not-paired' })
      else void handleBackupRequest(req, res)
      return
    }
    if (pathname.startsWith('/api/macro-image') || pathname.startsWith('/macro-images/')) {
      if (!validOrigin(req.headers.origin, req.headers.host, port)) {
        sendJson(res, 403, { error: 'bad-origin' })
        return
      }
      if (!device || (pathname.startsWith('/macro-images/baked/') ? !isBrowser() : !isEditor())) {
        sendJson(res, 401, { error: 'not-paired' })
        return
      }
      void handleImageRequest(req, res, pathname, device)
      return
    }
    if (pathname.startsWith('/api/')) {
      if (!device) sendJson(res, 401, { error: 'not-paired' })
      else sendJson(res, 404, { error: 'not-found' })
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end()
      return
    }

    if (pathname.startsWith('/icons/')) {
      void handleIconRequest(req, res, pathname)
      return
    }

    if (pathname.startsWith('/plugins/')) {
      try {
        const parts = decodeURIComponent(pathname).split('/')
        const id = parts[2] ?? ''
        const sha = parts[3] ?? ''
        const relPath = parts.slice(4).join('/')
        const files = isSafePluginPath(relPath) ? plugins.get(id, sha) : undefined
        if (!files || !Object.hasOwn(files, relPath)) {
          res.writeHead(404).end()
          return
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(relPath).toLowerCase()] ?? 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000, immutable',
          // Lets an app served from another port (`pnpm dev`) import plugin UI modules.
          'Access-Control-Allow-Origin': '*',
        })
        res.end(req.method === 'HEAD' ? undefined : Buffer.from(files[relPath]!, 'base64'))
      } catch {
        res.writeHead(404).end()
      }
      return
    }

    const ext = path.extname(pathname).toLowerCase()
    const page = (!ext || ext === '.html') && !(devUi && pathname.startsWith('/_'))
    if (page) {
      if (mustEncrypt && pathname !== '/connect') {
        redirect(`/connect?to=${encodeURIComponent(req.url ?? '/')}`)
        return
      }
      if (device && secret && !mustEncrypt) res.setHeader('Set-Cookie', cookie(secret))
      if (pathname === '/' && isEditor()) {
        redirect('/editor')
        return
      }
      if (pathname === '/' && device?.role === 'remote') {
        redirect('/remote')
        return
      }
      if ((pathname === '/editor' || pathname.startsWith('/editor/')) && !isEditor()) {
        redirect('/')
        return
      }
      if (pathname === '/remote' && !isBrowser()) {
        redirect('/')
        return
      }
      if (
        pathname !== '/' &&
        pathname !== '/pair' &&
        pathname !== '/connect' &&
        pathname !== '/remote' &&
        pathname !== '/editor' &&
        !pathname.startsWith('/editor/')
      ) {
        redirect('/')
        return
      }
    }

    if (devUi) {
      devUi.request(req, res)
      return
    }

    let decoded: string
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      res.writeHead(400).end()
      return
    }

    const headOnly = req.method === 'HEAD'
    const candidate = path.join(root, path.normalize(decoded))
    if (candidate !== root && !candidate.startsWith(root + path.sep)) {
      res.writeHead(403).end()
      return
    }

    fs.stat(candidate, (err, stat) => {
      if (!err && stat.isFile()) {
        sendFile(res, candidate, headOnly)
        return
      }
      // Client-side routes (/editor/devices, /remote, ...) all load the app shell.
      const index = path.join(root, 'index.html')
      if (page && fs.existsSync(index)) {
        sendFile(res, index, headOnly)
        return
      }
      res.writeHead(404).end()
    })
  }

  /** Whatever goes wrong with one request must not stop the server for everyone. */
  const handleSafely: http.RequestListener = (req, res) => {
    try {
      handle(req, res)
    } catch (error) {
      console.error('[HTTP] request failed:', error)
      if (!res.headersSent) res.writeHead(500)
      res.end()
    }
  }

  const server = createSharedPort(identity, handleSafely, (req, socket, head) => {
    if (requestPath(req) === '/ws') onUpgrade(req, socket, head)
    else if (devUi) devUi.upgrade(req, socket, head)
    else socket.destroy()
  })
  server.listen(port, '0.0.0.0', () => {
    console.log(`HTTP and HTTPS server started on port ${port}, serving ${process.env.MACROTOUCH_DEV_UI || root}`)
  })

  return server
}
