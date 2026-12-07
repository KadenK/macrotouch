import { EventEmitter } from 'node:events'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PairableRole } from '../../packages/shared/types/device'
import type { PairOutcome } from '../../packages/shared/protocol'
import { DeviceStore } from './devices'

const REQUEST_TTL = Number(process.env.MACROTOUCH_PAIR_REQUEST_TTL_MS ?? 60000)
const HEARTBEAT_TTL = Number(process.env.MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS ?? 20000)
const CAP = Number(process.env.MACROTOUCH_PAIRING_CAP_MS ?? 600000)
const TICKET_TTL = Number(process.env.MACROTOUCH_TICKET_TTL_MS ?? 60000)
const ENROLL_TTL = Number(process.env.MACROTOUCH_ENROLL_TTL_MS ?? 900000)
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
  private attempts = 0
  private bootstrap: string
  private tickets = new Map<string, { role: PairableRole; name: string; expiresAt: number; claim?: string }>()
  private enrollments = new Map<string, { label?: string; expiresAt: number }>()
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
    this.attempts = 0
    fs.writeFileSync(this.bootstrap, JSON.stringify({ setupCode: this.code, createdAt: new Date().toISOString() }), {
      mode: 0o600,
    })
    fs.chmodSync(this.bootstrap, 0o600)
    console.log(`\n=== MacroTouch setup code: ${this.code} ===\n`)
    return this.code
  }
  claim(code: string) {
    if (!this.code) return undefined
    const digest = (value: string) => createHash('sha256').update(value.replaceAll('-', '').toUpperCase()).digest()
    if (!timingSafeEqual(digest(code), digest(this.code))) {
      if (++this.attempts >= 5) this.reopenClaim()
      return undefined
    }
    // The code is burned only when its ticket is completed: if the cookie never
    // lands (a failed or abandoned POST), the same code still works.
    this.attempts = 0
    return this.ticket('editor', 'Editor', this.code)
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
  mintEnrollmentToken(label?: string) {
    this.prune()
    const value = token()
    const expiresAt = Date.now() + ENROLL_TTL
    this.enrollments.set(value, { label, expiresAt })
    return { token: value, expiresAt }
  }
  enroll(value: string, nodeId: string, label: string) {
    const entry = this.enrollments.get(value)
    this.enrollments.delete(value)
    return entry && entry.expiresAt > Date.now()
      ? this.devices.create('action-server', entry.label || label, { nodeId })
      : undefined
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
