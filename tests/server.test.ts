import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createMacroScreen, type MacroState } from '../packages/shared/types'
import { pluginFiles } from './helpers/plugins'
import { Client, startServer } from './helpers/server'

const color = { r: 0, g: 0, b: 0 }
const upgrade = (target: string) =>
  `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
  'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n'

/** Writes to a port as is, then `after` once there is an answer. */
async function raw(port: number, text: string, after?: Buffer) {
  const socket = net.connect(port, '127.0.0.1')
  socket.on('error', () => {})
  await once(socket, 'connect')
  socket.write(text)
  if (after) {
    await once(socket, 'data')
    socket.write(after)
  }
  await sleep(200)
  socket.destroy()
}

test('nothing a stranger sends stops the server', async (t) => {
  const server = await startServer(t)
  await raw(server.httpPort, 'GET // HTTP/1.1\r\nHost: x\r\n\r\n')
  await raw(server.httpPort, upgrade('//'))
  await raw(server.wsPort, upgrade('/'), Buffer.from([0xff, 0xff, 0xff, 0xff]))
  const big = await Client.open(server.wsUrl)
  big.socket.send('x'.repeat(9 * 1024 * 1024))
  await once(big.socket, 'close')
  const odd = await Client.open(server.wsUrl)
  for (const message of ['', 'null', '[]', '{"type":"__proto__"}', '{"type":"claim"}']) odd.socket.send(message)
  await odd.waitFor('refusal', (message) => message.type === 'error')
  assert.ok(await server.healthy(), server.output())
})

test('only its own pages and paired devices are let in', async (t) => {
  const server = await startServer(t)
  const refused = async (headers: Record<string, string>) => {
    const client = await Client.open(server.wsUrl, headers)
    client.hello('editor')
    return (await client.waitFor('refusal', (message) => message.type === 'error')).error.code
  }
  assert.equal(await refused({}), 'not-paired')
  assert.equal(await refused({ origin: 'http://example.com' }), 'bad-origin')
  assert.equal(await refused({ origin: 'http://127.0.0.1:9999' }), 'bad-origin', 'another program on this computer')
  assert.equal(await refused({ origin: server.base }), 'not-paired')
  assert.equal((await fetch(`${server.base}/api/backup`)).status, 401)

  const cookie = await server.claim()
  assert.equal((await fetch(`${server.base}/api/backup`, { headers: { cookie } })).status, 200)
  const again = await Client.open(server.wsUrl)
  again.send({ type: 'claim', code: 'AAAA-AAAA' })
  assert.equal((await again.waitFor('refusal', (message) => message.type === 'error')).error.code, 'bad-code')
})

test('edits reach other editors, are saved, and impossible ones are refused', async (t) => {
  const server = await startServer(t)
  const cookie = await server.claim()
  const [{ client: one }, { client: two }] = [await server.editor(cookie), await server.editor(cookie)]
  const screen = createMacroScreen('Home', { rows: 2, columns: 3 }, color, color, color)
  one.send({ type: 'upsert-screen', screen })
  await two.waitFor('patch', (message) => message.type === 'state-patch')

  for (const size of [
    { rows: 1.5, columns: 2 },
    { rows: 1e9, columns: 1 },
    { rows: 0, columns: 0 },
  ]) {
    one.messages.length = 0
    one.send({ type: 'upsert-screen', screen: { ...screen, size } })
    await one.waitFor('refusal', (message) => message.type === 'error')
  }

  // A macro in a column that was just added leaves no holes in the saved row.
  one.messages.length = 0
  one.send({ type: 'upsert-screen', screen: { ...screen, size: { rows: 2, columns: 5 } } })
  one.send({
    type: 'upsert-macro',
    macro: { id: 'm' },
    placement: { screenId: screen.id, position: { row: 0, column: 4 } },
  })
  const placed = await one.waitFor('placed macro', (message) => message.type === 'state-patch' && message.macros?.m)
  assert.deepEqual(placed.screens[screen.id].macroRows[0].macrosIds, ['', '', '', '', 'm'])

  const backup = await (await fetch(`${server.base}/api/backup`, { headers: { cookie } })).json()
  assert.deepEqual(Object.keys(backup.state.screens), [screen.id])
  const restore = async () =>
    (await fetch(`${server.base}/api/backup`, { method: 'POST', headers: { cookie }, body: JSON.stringify(backup) }))
      .status
  // As 0.0.9 could save it.
  backup.state.screens[screen.id].macroRows[0].macrosIds = [null, '', null, '', 'm']
  assert.equal(await restore(), 200)
  backup.state.screens[screen.id].size.rows = 1.5
  assert.equal(await restore(), 400)
  // The server answers before it has saved. Stopping it waits for that.
  let saved: MacroState | undefined
  await server.restart(async () => {
    saved = JSON.parse(await readFile(path.join(server.data, 'state.json'), 'utf8'))
  })
  assert.equal(saved?.screens[screen.id]?.size.rows, 2)
})

test('a plugin installed by an editor runs on the action server', async (t) => {
  const server = await startServer(t)
  const { client } = await server.editor(await server.claim())
  const files = pluginFiles(
    { id: 'hello' },
    {
      'server.mjs': `export default { actions: [{ id: 'greet', label: 'Greet', settings: [],
        options: { name: () => [{ value: 'ada' }] }, execute: () => {} }] }`,
    },
  )
  const installed = await client.request({ type: 'install-plugin', files })
  assert.equal(installed.ok, true, JSON.stringify(installed))
  await client.waitFor(
    'catalog',
    (message) => message.type === 'catalogs' && JSON.stringify(message).includes('hello/greet'),
  )
  const options = await client.request({ type: 'list-options', actionId: 'hello/greet', field: 'name', parameters: {} })
  assert.deepEqual(options.value, [{ value: 'ada' }])

  const refused = await client.request({ type: 'install-plugin', files: pluginFiles({ id: 'core-x' }) })
  assert.equal(refused.ok, false)
  assert.match(refused.error.message, /reserved/)
})

test('a plugin whose stored package cannot be read keeps its secrets until it is removed', async (t) => {
  const server = await startServer(t)
  const cookie = await server.claim()
  const { client } = await server.editor(cookie)
  const files = pluginFiles({ id: 'hello' }, { 'server.mjs': 'export default { actions: [] }' })
  const { value: installed } = await client.request({ type: 'install-plugin', files })
  const synced = (label: string) =>
    client.waitFor(label, (message) => message.type === 'catalogs' && JSON.stringify(message).includes('"hello"'))
  await synced('plugin in the catalog')
  client.send({ type: 'plugin-secrets', pluginId: 'hello', nodeId: 'all', values: { token: 'abc' } })
  const secrets = path.join(server.data, 'plugin-secrets', 'hello.json')
  const exists = () => readFile(secrets).then(Boolean, () => false)
  for (const end = Date.now() + 5000; !(await exists()) && Date.now() < end;) await sleep(50)
  assert.ok(await exists(), JSON.stringify(installed))

  await server.restart(() => writeFile(path.join(server.data, 'plugin-store', 'hello.json'), '{'))
  const { client: again } = await server.editor(cookie)
  // The action server is told about plugins as it registers, before it answers this.
  await again.waitFor('catalog', (message) => JSON.stringify(message).includes('core-system'))
  await again.request({ type: 'list-options', actionId: 'core-system/openUrl', field: 'url', parameters: {} })
  assert.ok(await exists(), 'kept')
  again.send({ type: 'delete-plugin', pluginId: 'hello' })
  for (const end = Date.now() + 5000; (await exists()) && Date.now() < end;) await sleep(50)
  assert.equal(await exists(), false, 'removed')
})

test('icons come from the server, one request per set', async (t) => {
  const server = await startServer(t)
  const get = (url: string) => fetch(server.base + url)
  const set = await (await get('/icons/ic.json?icons=baseline-home,baseline-no-such-icon')).json()
  assert.deepEqual(Object.keys(set.icons), ['baseline-home'])
  const names = await (await get('/icons/names.json')).json()
  assert.ok(names['simple-icons'].includes('github'))
  for (const url of ['/icons/mdi.json?icons=home', '/icons/../package.json', '/icons/%2e%2e%2fic.json'])
    assert.notEqual((await get(url)).headers.get('content-type'), 'text/javascript', url)
  assert.equal((await get('/icons/mdi.json?icons=home')).status, 404)
})

test('a second server refuses to share the data folder', async (t) => {
  const server = await startServer(t)
  const { code, output } = await server.second()
  assert.equal(code, 1)
  assert.match(output, /already running/)
  assert.ok(await server.healthy())
})

test(
  'editors are told when saving fails, and the server goes on',
  { skip: process.platform === 'win32' },
  async (t) => {
    const server = await startServer(t)
    const { client, snapshot } = await server.editor(await server.claim())
    // In the way of the temporary file, which fails as a full disk does.
    await mkdir(path.join(server.data, 'state.json.tmp'))
    client.send({ type: 'update-settings', settings: { ...snapshot.state.settings, showEditorLabels: true } })
    const status = (failing: boolean) =>
      client.waitFor('save-status', (message) => message.type === 'save-status' && message.failing === failing)
    await status(true)
    // The way is free again, so the next change says so.
    await rm(path.join(server.data, 'state.json.tmp'), { recursive: true })
    client.send({ type: 'update-settings', settings: { ...snapshot.state.settings, showEditorLabels: false } })
    await status(false)
    client.socket.close()
    assert.ok(await server.healthy())
  },
)

test('quitting saves the last edit and lets plugins finish stopping', async (t) => {
  const server = await startServer(t)
  const { client, snapshot } = await server.editor(await server.claim())
  const file = path.join(server.data, 'stopped.txt')
  const files = pluginFiles(
    { id: 'slow' },
    {
      'server.mjs': `import { writeFile } from 'node:fs/promises'
        export default { actions: [{ id: 'a', label: 'A', execute: () => {} }], activate: () => ({ dispose: async () => {
          await new Promise((resolve) => setTimeout(resolve, 300))
          await writeFile(${JSON.stringify(file)}, 'done')
        } }) }`,
    },
  )
  assert.equal((await client.request({ type: 'install-plugin', files })).ok, true)
  await client.waitFor('catalog', (message) => JSON.stringify(message).includes('slow/a'))
  client.send({ type: 'update-settings', settings: { ...snapshot.state.settings, showEditorLabels: true } })
  client.send({ type: 'quit' })
  await server.stopped()
  assert.equal(await readFile(file, 'utf8'), 'done')
  assert.equal(JSON.parse(await readFile(path.join(server.data, 'state.json'), 'utf8')).settings.showEditorLabels, true)
})

test('devices that leave while a page is being sent do not stop the server', async (t) => {
  const server = await startServer(t)
  const { port, hostname } = new URL(server.base)
  for (let round = 0; round < 20; round++) {
    const sockets = await Promise.all(
      Array.from({ length: 100 }, async () => {
        const socket = net.connect(Number(port), hostname)
        await once(socket, 'connect')
        return socket.on('error', () => {})
      }),
    )
    // The request and the goodbye arrive together, so the server is still looking up the file when they are gone.
    for (const socket of sockets) socket.write(`GET / HTTP/1.1\r\nHost: ${hostname}:${port}\r\n\r\n`)
    for (const socket of sockets) socket.destroySoon()
  }
  assert.equal((await fetch(server.base)).status, 200)
})
