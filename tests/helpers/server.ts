import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import { PROTOCOL_VERSION } from '../../packages/shared/protocol/version'
import { root, tempDir } from './plugins'

type Message = { type: string; [key: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as net.AddressInfo
  server.close()
  await once(server, 'close')
  return port
}

/** A websocket that keeps what it receives, so a test can wait for a message that may be in already. */
export class Client {
  readonly messages: Message[] = []
  private constructor(readonly socket: WebSocket) {
    socket.on('message', (data) => this.messages.push(JSON.parse(String(data))))
    socket.on('error', () => {})
  }
  static async open(url: string, headers: Record<string, string> = {}) {
    const client = new Client(new WebSocket(url, { headers }))
    await once(client.socket, 'open')
    return client
  }
  send(message: object) {
    this.socket.send(JSON.stringify(message))
  }
  hello(role: string) {
    this.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, role })
  }
  /** The first message `match` accepts. */
  async waitFor(what: string, match: (message: Message) => boolean, ms = 20_000): Promise<Message> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
      const found = this.messages.find(match)
      if (found) return found
    }
    throw new Error(`No ${what}. Received: ${this.messages.map((message) => message.type).join(', ')}`)
  }
  /** Sends a request and returns its `action-result`. */
  async request(message: { type: string; [key: string]: unknown }) {
    const requestId = crypto.randomUUID()
    this.send({ ...message, requestId })
    return this.waitFor(`answer to ${message.type}`, (m) => m.type === 'action-result' && m.requestId === requestId)
  }
}

/** The real master with its action server, on free ports and with a data folder of its own. */
export async function startServer(t: TestContext) {
  const data = await tempDir()
  const staticDir = path.join(data, 'static')
  await mkdir(staticDir)
  await writeFile(path.join(staticDir, 'index.html'), '<title>MacroTouch</title>')
  const [http, ws] = [await freePort(), await freePort()]
  const start = (env = {}) =>
    spawn(process.execPath, ['--import', 'tsx', 'src/master-server/index.ts'], {
      cwd: root,
      env: {
        ...process.env,
        MACROTOUCH_DATA_DIR: data,
        MACROTOUCH_HTTP_PORT: String(http),
        WS_PORT: String(ws),
        MACROTOUCH_STATIC_DIR: staticDir,
        MACROTOUCH_ACTION_ENTRY: 'src/action-server/index.ts',
        MACROTOUCH_DEV_UI: '',
        ...env,
      },
    })
  let child: ReturnType<typeof start>
  let output = ''
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), sleep(5000, undefined, { ref: false }).then(() => child.kill('SIGKILL'))])
  }
  t.after(() => stop())

  const base = `http://127.0.0.1:${http}`
  const healthy = () =>
    fetch(`${base}/api/health`).then(
      (response) => response.ok,
      () => false,
    )
  const run = async () => {
    child = start()
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
    for (const end = Date.now() + 20_000; !(await healthy()); await sleep(50))
      if (child.exitCode !== null || Date.now() > end) throw new Error(`The server did not start:\n${output}`)
  }
  await run()

  const wsUrl = `ws://127.0.0.1:${ws}`
  return {
    data,
    base,
    wsUrl,
    httpPort: http,
    wsPort: ws,
    healthy,
    output: () => output,
    /** Stops it, does something to its files, and starts it again. */
    async restart(between: () => Promise<unknown>) {
      await stop()
      await between()
      await run()
    },
    /** Resolves once it has stopped by itself. */
    async stopped() {
      if (child.exitCode === null) await once(child, 'exit')
    },
    /** Starts another on the same data folder, on its own ports, and waits for it to give up. */
    async second() {
      const child = start({ MACROTOUCH_HTTP_PORT: String(await freePort()), WS_PORT: String(await freePort()) })
      const closed = once(child, 'close')
      t.after(() => {
        child.kill('SIGKILL')
        return closed
      })
      let output = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
      const [code] = await closed
      return { code, output }
    },
    /** Claims the install with its setup code, as the first browser does. Returns the device's cookie. */
    async claim() {
      const { setupCode } = JSON.parse(await readFile(path.join(data, 'bootstrap.json'), 'utf8'))
      const client = await Client.open(wsUrl)
      client.send({ type: 'claim', code: setupCode })
      const { ticket } = await client.waitFor('ticket', (message) => message.type === 'claimed')
      client.socket.close()
      const response = await fetch(`${base}/api/pair/complete`, { method: 'POST', body: JSON.stringify({ ticket }) })
      return response.headers.getSetCookie()[0]!.split(';')[0]!
    },
    /** Pairs another browser as a remote, as an editor's owner would. Returns its cookie. */
    async pairRemote(editor: Client) {
      const client = await Client.open(wsUrl)
      editor.send({ type: 'pair-heartbeat' })
      await editor.waitFor('pairing mode', (message) => message.type === 'pairing-mode' && message.on)
      client.send({ type: 'pair-request', role: 'remote', label: 'Phone' })
      const { requestId } = await client.waitFor('pending', (message) => message.type === 'pair-pending')
      editor.send({ type: 'pair-decision', requestId, accept: true })
      const { answer } = await editor.waitFor('challenge', (message) => message.type === 'pair-challenge')
      await client.waitFor('choices', (message) => message.type === 'pair-choices')
      client.send({ type: 'pair-answer', requestId, choice: answer })
      const { ticket } = await client.waitFor('ticket', (message) => message.type === 'pair-result')
      client.socket.close()
      const response = await fetch(`${base}/api/pair/complete`, { method: 'POST', body: JSON.stringify({ ticket }) })
      const { device } = await response.json()
      return { id: device.id as string, cookie: response.headers.getSetCookie()[0]!.split(';')[0]! }
    },
    /** Starts an action server as another computer would, with a data folder of its own. Returns how to stop it. */
    async actionServer(folder: string, enrollToken?: string) {
      const process_ = spawn(process.execPath, ['--import', 'tsx', 'src/action-server/index.ts'], {
        cwd: root,
        env: {
          ...process.env,
          MACROTOUCH_DATA_DIR: folder,
          MACROTOUCH_MASTER_URL: wsUrl,
          ...(enrollToken ? { MACROTOUCH_ENROLL_TOKEN: enrollToken } : {}),
        },
      })
      let log = ''
      for (const stream of [process_.stdout, process_.stderr]) stream.on('data', (chunk) => (log += chunk))
      const ended = once(process_, 'close').then(([code]) => ({ code: code as number | null, log }))
      t.after(() => {
        process_.kill('SIGKILL')
        return ended
      })
      return {
        ended,
        log: () => log,
        async stop() {
          process_.kill('SIGTERM')
          await ended
        },
      }
    },
    async editor(cookie: string) {
      const client = await Client.open(wsUrl, { cookie })
      client.hello('editor')
      const snapshot = await client.waitFor('snapshot', (message) => message.type === 'snapshot')
      return { client, snapshot }
    },
  }
}
