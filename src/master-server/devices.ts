import { EventEmitter } from 'node:events'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DeviceInfo, DeviceRole, DeviceSettings } from '../../packages/shared/types/device'
import type { ClientInfo } from '../../packages/shared/types/power'
import { replaceFileSync } from '../../packages/shared/replace-file'

export type DeviceRecord = Omit<DeviceInfo, 'online'> & { secretHash: string }
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex')
export class DeviceStore extends EventEmitter {
  private records = new Map<string, DeviceRecord>()
  private hashes = new Map<string, DeviceRecord>()
  private file: string
  constructor(dataRoot: string) {
    super()
    fs.mkdirSync(dataRoot, { recursive: true })
    this.file = path.join(dataRoot, 'devices.json')
    // Removing devices.json reopens claiming as lockout recovery.
    if (!fs.existsSync(this.file)) return
    try {
      const records: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (!Array.isArray(records)) throw new Error('Expected an array')
      for (const record of records) {
        if (
          !record ||
          typeof record.id !== 'string' ||
          !['editor', 'remote', 'action-server'].includes(record.role) ||
          typeof record.name !== 'string' ||
          !/^[a-f0-9]{64}$/.test(record.secretHash) ||
          typeof record.createdAt !== 'string' ||
          !record.settings ||
          typeof record.settings !== 'object' ||
          Array.isArray(record.settings) ||
          this.records.has(record.id) ||
          this.hashes.has(record.secretHash)
        )
          throw new Error('Invalid device record')
        this.records.set(record.id, record)
        this.hashes.set(record.secretHash, record)
      }
    } catch (error) {
      console.error('[Devices] Corrupt device file:', error)
      fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
      this.records.clear()
      this.hashes.clear()
    }
  }
  private save(id: string) {
    const temp = `${this.file}.${randomBytes(8).toString('hex')}.tmp`
    fs.writeFileSync(temp, JSON.stringify(this.list(), null, 2), { mode: 0o600 })
    replaceFileSync(temp, this.file)
    this.emit('change', id)
  }
  create(role: DeviceRole, name: string, extra: { nodeId?: string } = {}) {
    const secret = randomBytes(32).toString('base64url')
    const record: DeviceRecord = {
      id: randomBytes(12).toString('base64url'),
      role,
      name,
      secretHash: hash(secret),
      createdAt: new Date().toISOString(),
      ...extra,
      settings: {},
    }
    this.records.set(record.id, record)
    this.hashes.set(record.secretHash, record)
    this.save(record.id)
    return { record, secret }
  }
  /** A new secret for a device that lost its own. The old one stops working. */
  renewSecret(id: string) {
    const record = this.get(id)
    if (!record) return undefined
    const secret = randomBytes(32).toString('base64url')
    this.hashes.delete(record.secretHash)
    record.secretHash = hash(secret)
    this.hashes.set(record.secretHash, record)
    this.save(id)
    return { record, secret }
  }
  authenticate(secret: string | undefined): DeviceRecord | undefined {
    if (!secret) return undefined
    const digest = hash(secret),
      record = this.hashes.get(digest)
    return record && timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(record.secretHash, 'hex'))
      ? record
      : undefined
  }
  get(id: string) {
    return this.records.get(id)
  }
  list() {
    return [...this.records.values()]
  }
  hasEditor() {
    return this.list().some((r) => r.role === 'editor')
  }
  update(id: string, update: { name?: string; settings?: Partial<DeviceSettings> }) {
    const record = this.get(id)
    if (!record) return undefined
    if (update.name !== undefined) record.name = update.name
    if (update.settings)
      for (const [key, value] of Object.entries(update.settings)) {
        if (value === null) Reflect.deleteProperty(record.settings, key)
        else (record.settings as Record<string, unknown>)[key] = value
      }
    this.save(id)
    return record
  }
  /** What the client on this device says it is and can do. Said on every connection, so saved only when it changes. */
  setClient(id: string, client: ClientInfo) {
    const record = this.get(id)
    if (!record || JSON.stringify(record.client) === JSON.stringify(client)) return
    record.client = client
    this.save(id)
  }
  revoke(id: string) {
    const record = this.get(id)
    if (!record) return false
    this.records.delete(id)
    this.hashes.delete(record.secretHash)
    this.save(id)
    this.emit('revoked', id)
    return true
  }
  touch(id: string, address?: string) {
    const record = this.get(id)
    if (!record) return
    record.lastSeenAt = new Date().toISOString()
    if (address) record.lastAddress = address
    try {
      this.save(id)
    } catch (error) {
      // Only when it was last seen is lost.
      console.error('[Devices] Could not save the devices:', error)
    }
  }
}
export function deviceInfo(record: DeviceRecord, online = false): DeviceInfo {
  const { secretHash: _secretHash, ...info } = record
  return { ...info, online }
}
/** Holds a device's secret on plain HTTP: the desktop app on this computer, or a device allowed to skip encryption. */
const PLAIN_COOKIE = 'mt_device'
/** Holds it on HTTPS. A second name, since a browser won't let plain HTTP replace a `Secure` cookie. */
const SECURE_COOKIE = '__Host-mt_device'

export function cookieSecret(cookie?: string) {
  const cookies = new Map(cookie?.split(';').map((pair) => pair.trim().split(/=(.*)/s) as [string, string]))
  return cookies.get(SECURE_COOKIE) || cookies.get(PLAIN_COOKIE)
}
/** `Set-Cookie` values that keep `secret`. With `dropPlain`, a copy left from before HTTPS stops being sent in the clear. */
export function deviceCookies(secret: string, { secure, dropPlain }: { secure: boolean; dropPlain: boolean }) {
  const common = 'Path=/; HttpOnly; SameSite=Lax'
  if (!secure) return [`${PLAIN_COOKIE}=${secret}; ${common}; Max-Age=34560000`]
  return [
    `${SECURE_COOKIE}=${secret}; ${common}; Max-Age=34560000; Secure`,
    ...(dropPlain ? [`${PLAIN_COOKIE}=; ${common}; Max-Age=0`] : []),
  ]
}
/**
 * Whether a request came from this app's own pages. Browsers send cookies to every port of a host, so a page
 * of another program on this computer (another port) is refused too. The websocket's own port is not the
 * pages' port, so theirs, `httpPort`, is allowed besides the one asked for.
 */
export function validOrigin(origin: string | undefined, host: string | undefined, httpPort: number) {
  if (!origin) return true
  try {
    const from = new URL(origin)
    // Read with the page's own scheme, so a default port left out on one side still matches.
    const to = new URL(`${from.protocol}//${host}`)
    const port = (url: URL) => url.port || (url.protocol === 'https:' ? '443' : '80')
    return !!host && from.hostname === to.hostname && [port(to), String(httpPort)].includes(port(from))
  } catch {
    return false
  }
}
