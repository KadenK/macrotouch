import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'
import net from 'node:net'

/**
 * Writes the two kinds of certificate the master needs: its own certificate
 * authority, and a server certificate signed by it. Node makes the keys and the
 * signatures but can't write a certificate, so the DER encoding is done here.
 */

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts)
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body])
  const hex = body.length.toString(16)
  const size = Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex')
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length]), size, body])
}
const sequence = (...parts: Buffer[]) => der(0x30, ...parts)
const octets = (data: Buffer) => der(0x04, data)
const bits = (data: Buffer, unused = 0) => der(0x03, Buffer.from([unused]), data)
const TRUE = der(0x01, Buffer.from([0xff]))

const oid = (dotted: string) => {
  const [first, second, ...rest] = dotted.split('.').map(Number) as [number, number, ...number[]]
  const bytes = [first * 40 + second]
  for (const value of rest) {
    const groups = [value & 0x7f]
    for (let left = value >>> 7; left; left >>>= 7) groups.unshift((left & 0x7f) | 0x80)
    bytes.push(...groups)
  }
  return der(0x06, Buffer.from(bytes))
}

/** UTCTime up to 2049 and GeneralizedTime after it, as RFC 5280 asks. */
const time = (date: Date) => {
  const text = date.toISOString().replace(/[-:T]|\.\d+/g, '')
  return date.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(text.slice(2))) : der(0x18, Buffer.from(text))
}

const commonName = (name: string) => sequence(der(0x31, sequence(oid('2.5.4.3'), der(0x0c, Buffer.from(name)))))

const extension = (id: string, critical: boolean, value: Buffer) =>
  sequence(oid(id), ...(critical ? [TRUE] : []), octets(value))

const keyId = (publicKey: Buffer) => createHash('sha1').update(publicKey).digest()

export function ipBytes(ip: string): Buffer {
  if (net.isIPv4(ip)) return Buffer.from(ip.split('.').map(Number))
  const [head = '', tail] = ip.split('::')
  const groups = (part: string) => (part ? part.split(':') : [])
  const start = groups(head)
  const end = groups(tail ?? '')
  const zeros = Array<string>(8 - start.length - end.length).fill('0')
  return Buffer.from([...start, ...zeros, ...end].map((group) => group.padStart(4, '0')).join(''), 'hex')
}

const dnsName = (name: string) => der(0x82, Buffer.from(name))

const ECDSA_SHA256 = sequence(oid('1.2.840.10045.4.3.2'))

type Validity = { notBefore: Date; notAfter: Date }

function certificate(
  subject: string,
  issuer: string,
  { notBefore, notAfter }: Validity,
  publicKey: Buffer,
  extensions: Buffer[],
  signingKey: string,
): string {
  // Positive, and long enough never to repeat.
  const serial = randomBytes(16)
  serial[0] = (serial[0]! & 0x7f) | 0x40
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))), // X.509 v3
    der(0x02, serial),
    ECDSA_SHA256,
    commonName(issuer),
    sequence(time(notBefore), time(notAfter)),
    commonName(subject),
    publicKey,
    der(0xa3, sequence(...extensions)),
  )
  const signature = sign('sha256', body, createPrivateKey(signingKey))
  const lines = sequence(body, ECDSA_SHA256, bits(signature))
    .toString('base64')
    .match(/.{1,64}/g)!
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`
}

const spki = (privateKey: string) => createPublicKey(privateKey).export({ type: 'spki', format: 'der' })

/** `permitted` limits what the authority can vouch for: DNS names (and names under them) and `address/mask` ranges. */
export function authorityCertificate(
  name: string,
  key: string,
  validity: Validity,
  permitted: { dns: string[]; ip: string[] },
): string {
  const publicKey = spki(key)
  const range = (value: string) => {
    const [address, prefix] = value.split('/') as [string, string]
    const bytes = ipBytes(address)
    const mask = Buffer.from(bytes.map((_, i) => 0xff & (0xff00 >> Math.min(8, Math.max(0, Number(prefix) - i * 8)))))
    return der(0x87, bytes, mask)
  }
  const names = [...permitted.dns.map(dnsName), ...permitted.ip.map(range)]
  return certificate(
    name,
    name,
    validity,
    publicKey,
    [
      extension('2.5.29.19', true, sequence(TRUE, der(0x02, Buffer.from([0])))), // a CA, for server certificates only
      extension('2.5.29.15', true, bits(Buffer.from([0x04]), 2)), // keyCertSign
      extension('2.5.29.14', false, octets(keyId(publicKey))),
      extension('2.5.29.30', true, sequence(der(0xa0, ...names.map((item) => sequence(item))))),
    ],
    key,
  )
}

export function serverCertificate(
  name: string,
  key: string,
  validity: Validity,
  names: string[],
  authority: { name: string; key: string },
): string {
  const publicKey = spki(key)
  const altNames = names.map((item) => (net.isIP(item) ? der(0x87, ipBytes(item)) : dnsName(item)))
  return certificate(
    name,
    authority.name,
    validity,
    publicKey,
    [
      extension('2.5.29.19', true, sequence()), // not a CA
      extension('2.5.29.15', true, bits(Buffer.from([0x80]), 7)), // digitalSignature
      extension('2.5.29.37', false, sequence(oid('1.3.6.1.5.5.7.3.1'))), // serverAuth
      extension('2.5.29.17', false, sequence(...altNames)),
      extension('2.5.29.14', false, octets(keyId(publicKey))),
      extension('2.5.29.35', false, sequence(der(0x80, keyId(spki(authority.key))))),
    ],
    authority.key,
  )
}
