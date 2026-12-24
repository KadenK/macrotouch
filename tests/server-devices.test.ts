import assert from 'node:assert/strict'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { PROTOCOL_VERSION } from '../packages/shared/protocol/version'
import { createMacroScreen } from '../packages/shared/types'
import { pluginFiles, tempDir } from './helpers/plugins'
import { Client, startServer } from './helpers/server'

const color = { r: 0, g: 0, b: 0 }

/** A 1x1 image, as the editor uploads and crops it. Returns the icon to save on a macro and where it is served. */
async function uploadImage(base: string, cookie: string, color: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path fill="${color}" d="M0 0h1v1H0z"/></svg>`
  const headers = { cookie, 'content-type': 'image/svg+xml' }
  const { id } = await (await fetch(`${base}/api/macro-image`, { method: 'POST', headers, body: svg })).json()
  const look = { span: { rows: 1, columns: 1 }, crop: { x: 0.5, y: 0.5, zoom: 1 } }
  const baked = await fetch(`${base}/api/macro-image/${id}/bake`, {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify(look),
  })
  const { rev, ext } = await baked.json()
  return {
    icon: { source: 'IMAGE', value: id, image: { ...look, mode: 'fill', rev, ext } },
    url: `${base}/macro-images/baked/${id}-${rev}.${ext}`,
  }
}

test('a remote learns how its macros look, not what they do, and nothing of other screens', async (t) => {
  const server = await startServer(t)
  const cookie = await server.claim()
  const { client: editor } = await server.editor(cookie)
  await editor.waitFor('catalog', (message) => JSON.stringify(message).includes('core-system/shellCommand'))
  const paired = await server.pairRemote(editor)
  const images = [await uploadImage(server.base, cookie, 'red'), await uploadImage(server.base, cookie, 'blue')]
  const file = path.join(server.data, 'ran.txt')
  const steps = [{ id: 's', kind: 'action', actionId: 'core-system/openUrl', parameters: { url: 'private-step' } }]
  const macros = [
    { id: 'shown', actionId: 'core-system/shellCommand', parameters: { command: `echo private-command > "${file}"` } },
    { id: 'stat', actionId: 'core-system/systemStats', stateKind: 'range', parameters: { stat: 'Memory' } },
    {
      id: 'steps',
      actionId: 'core-automation/multiStep',
      stateKind: 'range',
      parameters: { shows: 'progress', steps },
    },
    { id: 'other', actionId: 'core-keyboard/typeText', parameters: { text: 'private-text' } },
  ].map((macro) => ({ ...macro, name: macro.id, icon: images[macro.id === 'other' ? 1 : 0]!.icon }))
  const screens = ['Home', 'Private'].map((name) =>
    createMacroScreen(name, { rows: 1, columns: 3 }, color, color, color),
  )
  for (const screen of screens) editor.send({ type: 'upsert-screen', screen })
  macros.forEach((macro, i) =>
    editor.send({
      type: 'upsert-macro',
      macro,
      placement: { screenId: screens[Math.floor(i / 3)]!.id, position: { row: 0, column: i % 3 } },
    }),
  )
  await editor.waitFor('last macro', (message) => message.type === 'state-patch' && message.macros?.other)
  editor.send({ type: 'update-device', id: paired.id, settings: { allowedScreenIds: [screens[0]!.id] } })
  await editor.waitFor('limited device', (message) => JSON.stringify(message).includes('"allowedScreenIds"'))

  const remote = await Client.open(server.wsUrl, { cookie: paired.cookie })
  remote.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, role: 'remote', screenId: screens[0]!.id })
  const { state } = await remote.waitFor('snapshot', (message) => message.type === 'snapshot')
  assert.deepEqual(Object.keys(state.macros).sort(), ['shown', 'stat', 'steps'])

  // Its readings still find their macros.
  const reading = (id: string) =>
    remote.waitFor(`reading of ${id}`, (message) =>
      Object.values((message.states ?? message.actionState ?? {}) as { key: string }[]).some(
        (entry) => entry.key === state.macros[id].stateKey,
      ),
    )
  await reading('stat')
  await reading('steps')

  // A change of what a macro does, not of how it looks, still runs.
  editor.send({ type: 'upsert-macro', macro: { ...macros[0], name: 'Renamed' } })
  await remote.waitFor('patch', (message) => message.macros?.shown?.name === 'Renamed')
  const { ok } = await remote.request({ type: 'macro-trigger', macroId: 'shown' })
  assert.equal(ok, true)
  assert.match(await readFile(file, 'utf8'), /private-command/)
  assert.doesNotMatch(JSON.stringify(remote.messages), /private|"parameters"|Memory/)

  const load = async (url: string, cookie: string) => (await fetch(url, { headers: { cookie } })).status
  assert.equal(await load(images[0]!.url, paired.cookie), 200)
  assert.equal(await load(images[1]!.url, paired.cookie), 404, 'on a screen it may not see')
  assert.equal(await load(images[1]!.url, cookie), 200)
  assert.equal(await load(images[0]!.url, ''), 401)
})

test('secrets set while a computer is offline reach it when it is back', async (t) => {
  const server = await startServer(t)
  const cookie = await server.claim()
  const { client } = await server.editor(cookie)
  const folder = await tempDir(t)
  const seen = (what: string, text: string) =>
    client.waitFor(what, (message) => message.type === 'catalogs' && JSON.stringify(message.catalogs).includes(text))
  await seen('local catalog', 'core-system')
  client.send({ type: 'create-enrollment-token', label: 'Laptop' })
  const { token } = await client.waitFor('token', (message) => message.type === 'enrollment-token')
  const laptop = await server.actionServer(folder, token)
  await client.waitFor('second computer', (message) => message.nodes?.length === 2)

  // Its files copied to a third computer, except for what it proves itself with.
  const copy = await tempDir(t)
  await writeFile(path.join(copy, 'node-id'), await readFile(path.join(folder, 'node-id')))
  client.messages.length = 0
  client.send({ type: 'create-enrollment-token' })
  const second = await client.waitFor('token', (message) => message.type === 'enrollment-token')
  const refused = await (await server.actionServer(copy, second.token)).ended
  assert.equal(refused.code, 78)
  assert.match(refused.log, /"Laptop" is already paired with this id/)

  await laptop.stop()
  const files = pluginFiles(
    { id: 'hello', settings: [{ key: 'token', label: 'Token', type: 'string', secret: true }] },
    { 'server.mjs': 'export default { actions: [] }' },
  )
  assert.equal((await client.request({ type: 'install-plugin', files })).ok, true)
  await seen('plugin', '"hello"')
  client.send({ type: 'plugin-secrets', pluginId: 'hello', nodeId: 'all', values: { token: 'old', gone: 'x' } })
  client.send({ type: 'plugin-secrets', pluginId: 'hello', nodeId: 'all', values: { token: 'new', gone: null } })
  const waiting = path.join(server.data, 'pending-secrets.json')
  const eventually = async (what: string, check: () => Promise<boolean>) => {
    for (const end = Date.now() + 10_000; !(await check()); await sleep(50))
      if (Date.now() > end) assert.fail(`${what}\n${server.output()}`)
  }
  const secretsIn = (root: string) =>
    readFile(path.join(root, 'plugin-secrets', 'hello.json'), 'utf8').then(JSON.parse, () => undefined)
  await eventually('this computer has it', async () => (await secretsIn(server.data))?.token === 'new')
  // It has them a moment before the master hears so.
  await eventually('only the other is waited for', async () => {
    return Object.keys(JSON.parse(await readFile(waiting, 'utf8'))).length === 1
  })
  const saved = await readFile(waiting, 'utf8')
  assert.deepEqual(Object.values(JSON.parse(saved)), [{ hello: { token: 'new', gone: null } }], 'only for the other')
  if (process.platform !== 'win32') assert.equal((await stat(waiting)).mode & 0o777, 0o600)

  await server.restart(async () => {})
  // It can't save them the first time, as with a full disk, so they go on waiting.
  await writeFile(path.join(folder, 'plugin-secrets'), '')
  const unable = await server.actionServer(folder)
  await eventually('a failed save', async () => unable.log().includes('Plugin update failed'))
  await unable.stop()
  assert.equal(await readFile(waiting, 'utf8'), saved)
  await rm(path.join(folder, 'plugin-secrets'))
  await server.actionServer(folder)
  await eventually('the other has it', async () => (await secretsIn(folder))?.token === 'new')
  assert.deepEqual(await secretsIn(folder), { token: 'new' })
  await eventually('nothing is left on the master', async () => !(await stat(waiting).catch(() => undefined)))
})

test('quitting ends a command that is still running', async (t) => {
  const server = await startServer(t)
  const { client } = await server.editor(await server.claim())
  await client.waitFor('catalog', (message) => JSON.stringify(message).includes('core-system/shellCommand'))
  const [started, done] = [path.join(server.data, 'started.txt'), path.join(server.data, 'done.txt')]
  const write = (file: string) => `require('fs').writeFileSync(${JSON.stringify(file).replaceAll('"', "'")}, '')`
  const command = `"${process.execPath}" -e "${write(started)}; setTimeout(() => ${write(done)}, 3000)"`
  const screen = createMacroScreen('Home', { rows: 1, columns: 1 }, color, color, color)
  client.send({ type: 'upsert-screen', screen })
  client.send({
    type: 'upsert-macro',
    macro: { id: 'm', actionId: 'core-system/shellCommand', parameters: { command } },
    placement: { screenId: screen.id, position: { row: 0, column: 0 } },
  })
  client.send({ type: 'macro-trigger', requestId: 'run', macroId: 'm' })
  const exists = (file: string) => stat(file).then(Boolean, () => false)
  for (const end = Date.now() + 10_000; !(await exists(started)); await sleep(50))
    if (Date.now() > end) assert.fail(server.output())
  client.send({ type: 'quit' })
  await server.stopped()
  await sleep(3500)
  assert.equal(await exists(done), false)
})
