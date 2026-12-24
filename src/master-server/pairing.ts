import { EventEmitter } from 'node:events'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PairableRole } from '../../packages/shared/types/device'
import type { PairOutcome } from '../../packages/shared/protocol'
import type { DeviceStore } from './devices'

const REQUEST_TTL = Number(process.env.MACROTOUCH_PAIR_REQUEST_TTL_MS ?? 60000)
const HEARTBEAT_TTL = Number(process.env.MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS ?? 20000)
const CAP = Number(process.env.MACROTOUCH_PAIRING_CAP_MS ?? 600000)
const TICKET_TTL = Number(process.env.MACROTOUCH_TICKET_TTL_MS ?? 60000)
const ENROLL_TTL = Number(process.env.MACROTOUCH_ENROLL_TTL_MS ?? 900000)
/** Wrong setup codes a device may enter before it has to wait: this long, then twice as long after each one more. */
const FREE_TRIES = 5
const FIRST_WAIT_MS = 30_000
const MAX_WAIT_MS = 15 * 60_000
/** A device that has not guessed for this long starts over. */
const FORGET_TRIES_MS = 60 * 60_000
const token = (bytes = 24) => randomBytes(bytes).toString('base64url')
type Socket = object
type Pending = {
  requestId: string
  role: PairableRole
  label: string
  ip: string
  userAgent: string
  socket: Socket
  expiresAt: number
  timer: NodeJS.Timeout
  answer?: number
}
export class PairingService extends EventEmitter {
  private code?: string
  /** Wrong codes by the address they came from, so one device's guesses don't keep another out. */
  private wrongCodes = new Map<string, { count: number; at: number; waitUntil: number }>()
  private bootstrap: string
  private tickets = new Map<string, { role: PairableRole; name: string; expiresAt: number; claim?: string }>()
  private enrollments = new Map<string, { label?: string; local: boolean; expiresAt: number }>()
  private heartbeats = new Map<Socket, number>()
  private windowEnd?: number
  private capped = false
  private timer?: NodeJS.Timeout
  private pending?: Pending
  constructor(
    private devices: DeviceStore,
    dataRoot: string,
  ) {
    super()
    fs.mkdirSync(dataRoot, { recursive: true })
    this.bootstrap = path.join(dataRoot, 'bootstrap.json')
    if (!devices.hasEditor()) this.reopenClaim()
    else fs.rmSync(this.bootstrap, { force: true })
    devices.on('revoked', () => {
      if (!devices.hasEditor() && !this.claimOpen) this.reopenClaim()
    })
  }
  get claimOpen() {
    return this.code !== undefined
  }
  reopenClaim() {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    const raw = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('')
    this.code = `${raw.slice(0, 4)}-${raw.slice(4)}`
    this.wrongCodes.clear()
    fs.writeFileSync(this.bootstrap, JSON.stringify({ setupCode: this.code, createdAt: new Date().toISOString() }), {
      mode: 0o600,
    })
    fs.chmodSync(this.bootstrap, 0o600)
    console.log(`\n=== MacroTouch setup code: ${this.code} ===\n`)
    return this.code
  }
  /**
   * Trades the setup code for a ticket, or says how long to wait after too many wrong ones. `from` is the address
   * of another device; this computer itself, which can read the code from its file, never waits.
   */
  claim(code: string, from?: string): { ticket: string } | { waitMs: number } | undefined {
    if (!this.code) return undefined
    const now = Date.now()
    const waitMs = ((from && this.wrongCodes.get(from)?.waitUntil) || 0) - now
    if (waitMs > 0) return { waitMs }
    const digest = (value: string) => createHash('sha256').update(value.replaceAll('-', '').toUpperCase()).digest()
    if (!timingSafeEqual(digest(code), digest(this.code))) {
      return from ? this.wrongCode(from, now) : undefined
    }
    // The code is burned only when its ticket is completed: if the cookie never
    // lands (a failed or abandoned POST), the same code still works.
    if (from) this.wrongCodes.delete(from)
    return { ticket: this.ticket('editor', 'Editor', this.code) }
  }
  private wrongCode(from: string, now: number) {
    for (const [address, { at }] of this.wrongCodes) if (now - at > FORGET_TRIES_MS) this.wrongCodes.delete(address)
    const count = (this.wrongCodes.get(from)?.count ?? 0) + 1
    const waitMs = count < FREE_TRIES ? 0 : Math.min(FIRST_WAIT_MS * 2 ** (count - FREE_TRIES), MAX_WAIT_MS)
    this.wrongCodes.set(from, { count, at: now, waitUntil: now + waitMs })
    return waitMs ? { waitMs } : undefined
  }
  /** Unused tickets and tokens would otherwise pile up until restart. */
  private prune() {
    const now = Date.now()
    for (const map of [this.tickets, this.enrollments])
      for (const [key, entry] of map) if (entry.expiresAt <= now) map.delete(key)
  }
  private ticket(role: PairableRole, name: string, claim?: string) {
    this.prune()
    const value = token()
    this.tickets.set(value, { role, name, expiresAt: Date.now() + TICKET_TTL, claim })
    return value
  }
  completeTicket(value: string) {
    const entry = this.tickets.get(value)
    this.tickets.delete(value)
    if (!entry || entry.expiresAt <= Date.now()) return undefined
    if (entry.claim !== undefined) {
      // The first claim ticket completed burns the code, which makes any other
      // ticket for it stale; so does a CLI reset to a new code.
      if (entry.claim !== this.code) return undefined
      this.code = undefined
      fs.rmSync(this.bootstrap, { force: true })
    }
    return this.devices.create(entry.role, entry.name)
  }
  /** `local` is for the action server the master starts itself. */
  mintEnrollmentToken(label?: string, local = false) {
    this.prune()
    const value = token()
    const expiresAt = Date.now() + ENROLL_TTL
    this.enrollments.set(value, { label, local, expiresAt })
    return { token: value, expiresAt }
  }
  enroll(value: string, nodeId: string, label: string) {
    const entry = this.enrollments.get(value)
    if (!entry || entry.expiresAt <= Date.now()) return undefined
    const existing = this.devices.list().find((device) => device.nodeId === nodeId)
    // Macros name their computer by this id, so a second one with it would run them instead. The token stays good.
    if (existing && !entry.local) return { taken: existing.name }
    this.enrollments.delete(value)
    // This computer's own, which lost its credential.
    if (existing) return this.devices.renewSecret(existing.id)
    return this.devices.create('action-server', entry.label || label, { nodeId })
  }
  get mode() {
    this.refresh()
    return {
      type: 'pairing-mode' as const,
      on: !!this.windowEnd,
      ...(this.windowEnd ? { expiresAt: this.windowEnd } : {}),
      capped: this.capped,
    }
  }
  private refresh() {
    const now = Date.now(),
      before = !!this.windowEnd
    if (this.windowEnd && now >= this.windowEnd) {
      this.windowEnd = undefined
      this.capped = true
    } else if (this.windowEnd && ![...this.heartbeats.values()].some((t) => now - t < HEARTBEAT_TTL))
      this.windowEnd = undefined
    if (!this.windowEnd && !this.capped && [...this.heartbeats.values()].some((t) => now - t < HEARTBEAT_TTL))
      this.windowEnd = now + CAP
    clearTimeout(this.timer)
    if (this.windowEnd) {
      const next = Math.min(this.windowEnd, Math.max(...this.heartbeats.values()) + HEARTBEAT_TTL)
      this.timer = setTimeout(() => this.refresh(), Math.max(1, next - now))
      this.timer.unref()
    }
    if (before !== !!this.windowEnd || (before && this.capped)) this.emit('mode', this.mode)
  }
  heartbeat(socket: Socket) {
    this.heartbeats.set(socket, Date.now())
    this.refresh()
  }
  dropHeartbeat(socket: Socket) {
    this.heartbeats.delete(socket)
    this.refresh()
  }
  isFresh(socket: Socket) {
    return Date.now() - (this.heartbeats.get(socket) ?? 0) < HEARTBEAT_TTL
  }
  resume() {
    const wasCapped = this.capped
    this.capped = false
    this.refresh()
    if (wasCapped && !this.windowEnd) this.emit('mode', this.mode)
  }
  request(socket: Socket, role: PairableRole, label: string, ip: string, userAgent: string) {
    if (!this.mode.on) return 'pairing-closed' as const
    if (this.pending) return 'pairing-busy' as const
    const requestId = token(12),
      expiresAt = Date.now() + REQUEST_TTL
    const timer = setTimeout(() => this.end('expired'), REQUEST_TTL)
    timer.unref()
    this.pending = { socket, role, label, ip, userAgent, requestId, expiresAt, timer }
    this.emit('prompt', this.pending)
    return this.pending
  }
  decide(requestId: string, accept: boolean) {
    const p = this.pending
    if (!p || p.requestId !== requestId || p.answer !== undefined) return
    if (p.expiresAt <= Date.now()) {
      this.end('expired')
      return
    }
    if (!accept) {
      this.end('rejected')
      return
    }
    const choices = new Set<number>()
    while (choices.size < 5) choices.add(randomInt(10, 100))
    const values = [...choices]
    p.answer = values[0]!
    for (let i = values.length - 1; i > 0; i--) {
      const j = randomInt(i + 1)
      ;[values[i], values[j]] = [values[j]!, values[i]!]
    }
    this.emit('challenge', p, values)
  }
  answer(socket: Socket, requestId: string, choice: number) {
    const p = this.pending
    if (!p || p.socket !== socket || p.requestId !== requestId || p.answer === undefined) return false
    if (p.expiresAt <= Date.now()) {
      this.end('expired')
      return true
    }
    if (choice === p.answer) this.end('paired', this.ticket(p.role, p.label))
    else this.end('failed')
    return true
  }
  cancel(socket: Socket) {
    if (this.pending?.socket === socket) this.end('cancelled')
  }
  private end(outcome: PairOutcome, ticket?: string) {
    const p = this.pending
    if (!p) return
    clearTimeout(p.timer)
    this.pending = undefined
    this.emit('closed', p, outcome, ticket)
  }
}
