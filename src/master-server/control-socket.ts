import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { DeviceStore, deviceInfo } from './devices'
import { PairingService } from './pairing'

export const controlPath = (root: string) =>
  process.platform === 'win32'
    ? `\\\\.\\pipe\\macrotouch-${createHash('sha1').update(root).digest('hex').slice(0, 12)}`
    : path.join(root, 'control.sock')
export function startControlSocket(root: string, devices: DeviceStore, pairing: PairingService) {
  const file = controlPath(root)
  if (process.platform !== 'win32') fs.rmSync(file, { force: true })
  const server = net.createServer((socket) => {
    let input = ''
    socket.on('data', (chunk) => {
      input += chunk.toString()
      if (!input.includes('\n')) return
      try {
        const { cmd, args = [] } = JSON.parse(input.slice(0, input.indexOf('\n')))
        let result: unknown
        if (cmd === 'devices list') result = devices.list().map((r) => deviceInfo(r))
        else if (cmd === 'devices revoke' && typeof args[0] === 'string') {
          if (!devices.revoke(args[0])) throw new Error('Device not found')
          result = 'Device revoked'
        } else if (cmd === 'enroll-token') result = pairing.mintEnrollmentToken(args[0])
        else if (cmd === 'setup-code reset') result = pairing.reopenClaim()
        else throw new Error('Unknown command')
        socket.end(JSON.stringify({ ok: true, result }) + '\n')
      } catch (e) {
        socket.end(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : 'Invalid request' }) + '\n')
      }
    })
  })
  server.listen(file, () => {
    if (process.platform !== 'win32') fs.chmodSync(file, 0o600)
  })
  return {
    close() {
      server.close()
      if (process.platform !== 'win32') fs.rmSync(file, { force: true })
    },
  }
}
