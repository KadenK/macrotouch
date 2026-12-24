import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { DeviceStore } from './devices'
import { deviceInfo } from './devices'
import type { PairingService } from './pairing'

export const controlPath = (root: string) =>
  process.platform === 'win32'
    ? `\\\\.\\pipe\\macrotouch-${createHash('sha1').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 12)}`
    : path.join(root, 'control.sock')

const answers = (file: string) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect(file)
    const done = (answer: boolean) => {
      socket.destroy()
      resolve(answer)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.setTimeout(1000, () => done(false))
  })

const listen = (server: net.Server, file: string) =>
  new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
    server.once('error', resolve)
    server.listen(file, () => {
      server.off('error', resolve)
      resolve(undefined)
    })
  })

/**
 * Opens the socket for the commands, which also keeps the data folder to one master: call it before opening any
 * file there. Resolves to undefined when another master has it. One that is just stopping gets a moment.
 */
export async function startControlSocket(root: string) {
  const file = controlPath(root)
  const unix = process.platform !== 'win32'
  let commands: { devices: DeviceStore; pairing: PairingService } | undefined
  const server = net.createServer((socket) => {
    socket.on('error', () => socket.destroy())
    let input = ''
    socket.on('data', (chunk) => {
      input += chunk.toString()
      if (!input.includes('\n')) return
      try {
        if (!commands) throw new Error('MacroTouch is still starting')
        const { devices, pairing } = commands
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

  let error: NodeJS.ErrnoException | undefined
  for (let tries = 0; (error = await listen(server, file))?.code === 'EADDRINUSE'; tries++) {
    if (tries === 10) return undefined
    if (await answers(file)) await sleep(300)
    // Left by a master that crashed.
    else if (unix) fs.rmSync(file, { force: true })
  }
  // Such as a path too long for a socket. Going without the commands is no reason not to start.
  if (error) console.error('[CLI] The commands are not available:', error.message)
  else if (unix) {
    fs.chmodSync(file, 0o600)
    const own = fs.statSync(file).ino
    // Another master starting at the same moment may have taken this socket for a crashed one's.
    await sleep(100)
    if (fs.statSync(file, { throwIfNoEntry: false })?.ino !== own) {
      // Not closed: that would delete the other's.
      server.unref()
      return undefined
    }
  }
  server.on('error', (error) => console.error('[CLI]', error.message))
  return {
    serve(devices: DeviceStore, pairing: PairingService) {
      commands = { devices, pairing }
    },
    /** Lets another master have the data folder. */
    close() {
      server.close()
    },
  }
}
