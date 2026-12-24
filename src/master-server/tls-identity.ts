import { EventEmitter } from 'node:events'
import { X509Certificate, generateKeyPairSync, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { authorityCertificate, serverCertificate } from './x509'
import { listAddresses } from './addresses'
import { replaceFileSync } from '../../packages/shared/replace-file'

/**
 * The certificates behind HTTPS and wss.
 *
 * This install has its own certificate authority. It signs the server
 * certificate, which is replaced when it nears its end or this computer gets an
 * address it doesn't cover. A device that installs the authority therefore
 * trusts every later one too; one that doesn't shows its browser's warning.
 *
 * A device that trusts the authority would trust anything it signs, so it is
 * limited to `.local` names and private addresses: even with its key, nobody
 * can pose as a site on the internet.
 */

const DAY = 24 * 60 * 60 * 1000
const AUTHORITY_DAYS = 3650
/** iOS refuses more than 825 days. */
const SERVER_DAYS = 397
const RENEW_DAYS = 30
const REFRESH_MS = 60_000
/** Addresses this computer had before stay covered, so moving between networks doesn't bring the warning back. */
const MAX_NAMES = 40

/** Not this computer's bare name: a limit covers everything under it too, and a computer can be called `dev`. */
const LOCAL_DOMAINS = ['localhost', 'local']
const PRIVATE_RANGES = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '100.64.0.0/10', // carrier-grade NAT, also used by Tailscale
  '127.0.0.0/8',
  'fc00::/7',
  'fe80::/10',
  '::1/128',
]
const privateRanges = new net.BlockList()
for (const range of PRIVATE_RANGES) {
  const [address, prefix] = range.split('/') as [string, string]
  privateRanges.addSubnet(address, Number(prefix), net.isIPv4(address) ? 'ipv4' : 'ipv6')
}

type Stored = {
  authorityName: string
  authorityKey: string
  authorityCert: string
  serverKey: string
  serverCert: string
  names: string[]
}

const newKey = () =>
  generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey

/** An hour of slack for a device whose clock is behind. */
const validFor = (days: number) => ({
  notBefore: new Date(Date.now() - 60 * 60 * 1000),
  notAfter: new Date(Date.now() + days * DAY),
})

/** Its time hasn't come: this computer's clock was ahead when it was made. */
const isEarly = (cert: string) => Date.parse(new X509Certificate(cert).validFrom) > Date.now()

const daysLeft = (cert: string) => (Date.parse(new X509Certificate(cert).validTo) - Date.now()) / DAY

const hostName = () => {
  const name = os.hostname().split('.')[0]!.toLowerCase()
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) ? name : 'macrotouch'
}

/**
 * Without the bridges of containers and virtual machines. No other device can
 * use those, and each new one would replace the certificate.
 */
const reachableAddresses = () =>
  listAddresses()
    .filter(({ name }) => !/^(docker|br-|veth|virbr)/.test(name))
    .map(({ ip }) => ip)

export class TlsIdentity extends EventEmitter {
  private file: string
  private stored: Stored
  /** The last write failed, so the file is behind. */
  private unsaved = false

  constructor(
    dataRoot: string,
    private addresses: () => string[] = reachableAddresses,
  ) {
    super()
    this.file = path.join(dataRoot, 'tls.json')
    this.stored = this.load() ?? this.create()
    this.refresh()
    setInterval(() => this.refresh(), REFRESH_MS).unref()
  }

  /** What an HTTPS server is given: the server certificate followed by the authority's. */
  get credentials() {
    const { serverKey, serverCert, authorityCert } = this.stored
    return { key: serverKey, cert: serverCert + authorityCert }
  }

  /** The authority's certificate, for a device to install. */
  get authority(): Buffer {
    return new X509Certificate(this.stored.authorityCert).raw
  }

  /** The authority's SHA-256 fingerprint, as devices show it. */
  get fingerprint(): string {
    return new X509Certificate(this.stored.authorityCert).fingerprint256
  }

  /** Replaces the server certificate if it is ending or misses an address. Emits `change` when it did. */
  refresh(): void {
    const { stored } = this
    const wanted = this.names()
    const current = daysLeft(stored.serverCert) > RENEW_DAYS && !isEarly(stored.serverCert)
    if (current && wanted.every((name) => stored.names.includes(name))) {
      if (this.unsaved) this.trySave()
      return
    }
    const names = [...new Set([...wanted, ...stored.names])].slice(0, MAX_NAMES)
    this.stored = { ...stored, names, serverCert: this.issue(stored, names) }
    this.trySave()
    this.emit('change')
  }

  private names(): string[] {
    const addresses = this.addresses().filter((ip) => privateRanges.check(ip, net.isIPv4(ip) ? 'ipv4' : 'ipv6'))
    return ['localhost', '127.0.0.1', `${hostName()}.local`, ...addresses]
  }

  private issue(from: Pick<Stored, 'serverKey' | 'authorityName' | 'authorityKey'>, names: string[]) {
    return serverCertificate('MacroTouch', from.serverKey, validFor(SERVER_DAYS), names, {
      name: from.authorityName,
      key: from.authorityKey,
    })
  }

  private create(): Stored {
    const names = this.names()
    const keys = { authorityName: `MacroTouch on ${hostName()}`, authorityKey: newKey(), serverKey: newKey() }
    const authorityCert = authorityCertificate(keys.authorityName, keys.authorityKey, validFor(AUTHORITY_DAYS), {
      dns: LOCAL_DOMAINS,
      ip: PRIVATE_RANGES,
    })
    this.stored = { ...keys, authorityCert, names, serverCert: this.issue(keys, names) }
    this.save()
    return this.stored
  }

  private load(): Stored | undefined {
    let data: string
    try {
      data = fs.readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
    try {
      const stored = JSON.parse(data) as Stored
      const authority = new X509Certificate(stored.authorityCert)
      if (!new X509Certificate(stored.serverCert).verify(authority.publicKey)) throw new Error('Wrong signature')
      if (!Array.isArray(stored.names) || !stored.authorityName) throw new Error('Incomplete')
      if (daysLeft(stored.authorityCert) > SERVER_DAYS) return stored
      console.warn('[TLS] The certificate authority is ending. Devices that installed it need the new one.')
    } catch (error) {
      console.error('[TLS] Unreadable certificates, making new ones:', error)
      fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
    }
    return undefined
  }

  /** While running, the certificate in memory is good enough, and the next refresh tries again. */
  private trySave() {
    try {
      this.save()
      this.unsaved = false
    } catch (error) {
      if (!this.unsaved) console.error('[TLS] Could not save the certificate:', error)
      this.unsaved = true
    }
  }

  private save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const temp = `${this.file}.${randomBytes(8).toString('hex')}.tmp`
    fs.writeFileSync(temp, JSON.stringify(this.stored, null, 2), { mode: 0o600 })
    replaceFileSync(temp, this.file)
  }
}
