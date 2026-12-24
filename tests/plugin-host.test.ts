import assert from 'node:assert/strict'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { PluginSyncEntry } from '../packages/shared/protocol/plugins'
import type { PluginFiles } from '../packages/shared/types/plugin'
import { StateMonitor } from '../src/action-server/monitor'
import { PluginHost } from '../src/action-server/plugin-host'
import { run } from '../src/action-server/runner'
import { hashOf, pluginFiles, tempDir } from './helpers/plugins'

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  )

async function startHost(t: TestContext, dataRoot: string) {
  const host = new PluginHost(dataRoot)
  await host.load()
  t.after(() => host.dispose())
  return host
}
const entry = (id: string, files: PluginFiles, settings = {}): PluginSyncEntry => ({
  id,
  sha256: hashOf(files),
  files,
  settings,
})
const group = (host: PluginHost, id: string) => host.groups().find((plugin) => plugin.manifest.id === id)
const runAction = (host: PluginHost, id: string, parameters = {}) => run(host, id, parameters, async () => {})
const module = (body: string) => ({ 'server.mjs': `export default { ${body} }` })

/** What plugins under test did, since they run in this process. */
const events: string[] = ((globalThis as Record<string, unknown>).testEvents = [])

test('installs, runs, disables and removes a plugin', async (t) => {
  const data = await tempDir(t)
  const host = await startHost(t, data)
  const files = pluginFiles(
    { id: 'hello' },
    module(`actions: [{ id: 'greet', label: 'Greet', execute: (p) => 'Hi ' + p.name }]`),
  )
  await host.sync([entry('hello', files)])
  assert.equal(group(host, 'hello')?.availability.status, 'available')
  assert.deepEqual(await runAction(host, 'hello/greet', { name: 'Ada' }), { ok: true, value: 'Hi Ada' })

  await host.updateSecrets('hello', { token: 'secret' })
  const secrets = path.join(data, 'plugin-secrets/hello.json')
  await host.sync([], ['hello'])
  assert.equal(group(host, 'hello'), undefined)
  assert.ok(await exists(secrets), 'a disabled plugin keeps its secrets')
  await host.sync([])
  assert.ok(!(await exists(secrets)), 'a removed one does not')
})

test('a plugin with only a UI is installed, with no actions', async (t) => {
  const host = await startHost(t, await tempDir(t))
  const face = { id: 'dial', label: 'Dial', element: 'pack-dial', accepts: ['range'] }
  const files = pluginFiles({ id: 'pack', ui: 'ui.mjs', faces: [face] }, { 'ui.mjs': '' })
  await host.sync([entry('pack', files)])
  assert.equal(group(host, 'pack')?.availability.status, 'available')
  assert.deepEqual(await host.installed(), [{ id: 'pack', sha256: hashOf(files) }])
})

test("a plugin copied into the data folder is not the master's to remove", async (t) => {
  const data = await tempDir(t)
  const folder = path.join(data, 'plugins/folder-name')
  await mkdir(path.join(data, 'plugin-secrets'), { recursive: true })
  await mkdir(path.join(data, 'plugin-data/copied'), { recursive: true })
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(data, 'plugin-secrets/copied.json'), '{"token":"secret"}')
  const files = pluginFiles(
    { id: 'copied' },
    module(`actions: [{ id: 'a', label: 'A', execute: (p, ctx) => ctx.secrets.token }]`),
  )
  for (const [name, content] of Object.entries(files))
    await writeFile(path.join(folder, name), Buffer.from(content, 'base64'))

  const host = await startHost(t, data)
  await host.sync([])
  assert.deepEqual(await runAction(host, 'copied/a'), { ok: true, value: 'secret' })
  assert.equal(await readFile(path.join(data, 'plugin-secrets/copied.json'), 'utf8'), '{"token":"secret"}')
  assert.ok(await exists(path.join(data, 'plugin-data/copied')))
})

test('a plugin starts once, with its settings, and is told only of later changes', async (t) => {
  events.length = 0
  const host = await startHost(t, await tempDir(t))
  const log = (what: string) => `globalThis.testEvents.push(${what})`
  const files = pluginFiles(
    { id: 'life' },
    module(`actions: [], test: () => ({ ok: true, message: 'Fine' }),
      async activate(ctx) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        ${log("'start ' + ctx.settings.url")}
        return { dispose() { ${log("'stop'")} } }
      },
      label: 'changed ',
      onSettingsChanged(ctx) { ${log('this.label + ctx.settings.url')} }`),
  )
  await Promise.all([host.sync([entry('life', files, { url: 'a' })]), host.recheck(), host.recheck()])
  await Promise.all([host.test('life'), host.test('life')])
  assert.deepEqual(events, ['start a'])
  await host.sync([entry('life', files, { url: 'b' })])
  assert.deepEqual(events, ['start a', 'changed b'])
  await host.sync([])
  assert.deepEqual(events, ['start a', 'changed b', 'stop'])
})

test('says what is wrong with a plugin that cannot load', async (t) => {
  const host = await startHost(t, await tempDir(t))
  const message = async (manifest: object, files: Record<string, string>) => {
    await host.sync([entry('broken', pluginFiles({ id: 'broken', ...manifest }, files))])
    return group(host, 'broken')?.availability
  }
  const twice = `actions: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }]`
  assert.match((await message({}, module(twice)))?.message ?? '', /Two actions have the id a/)
  assert.match((await message({}, { 'server.mjs': 'export default {}' }))?.message ?? '', /actions array/)
  // The dependency explains the failed import.
  const check = { type: 'command', name: 'no-such-program-xyz', message: 'Xyz is not installed', hint: 'Install it' }
  const missing = await message({ requires: [check] }, { 'server.mjs': `import 'no-such-package-xyz'` })
  assert.deepEqual(missing, { status: 'missing-dependency', message: 'Xyz is not installed', hint: 'Install it' })
})

test('results that are not JSON, errors and secrets do not leave the action server', async (t) => {
  const host = await startHost(t, await tempDir(t))
  const files = pluginFiles(
    { id: 'odd' },
    module(`actions: [
      { id: 'bigint', label: 'A', execute: () => 1n },
      { id: 'cycle', label: 'B', execute: () => { const a = {}; a.a = a; return a } },
      { id: 'throws', label: 'C', execute: (p, ctx) => { throw new Error('Refused ' + ctx.secrets.token) } },
      { id: 'signal', label: 'D', execute: (p, ctx) => ctx.signal instanceof AbortSignal && !ctx.signal.aborted },
    ]`),
  )
  await host.sync([entry('odd', files)])
  await host.updateSecrets('odd', { token: 'hunter2-hunter2' })
  assert.deepEqual(await runAction(host, 'odd/bigint'), { ok: true })
  assert.deepEqual(await runAction(host, 'odd/cycle'), { ok: true })
  assert.deepEqual(await runAction(host, 'odd/signal'), { ok: true, value: true })
  const failed = await runAction(host, 'odd/throws')
  assert.ok(!failed.ok && failed.error.message.startsWith('Refused'))
  assert.ok(!JSON.stringify(failed).includes('hunter2'))
})

test('a subscription that was stopped, or reports nonsense, does not leave a wrong reading', async (t) => {
  const host = await startHost(t, await tempDir(t))
  const files = pluginFiles(
    { id: 'push' },
    module(`actions: [{ id: 'a', label: 'A', execute() {}, states: [{ kind: 'text',
      subscribe: (p, emit) => { globalThis.testEmit = emit; return () => {} } }] }]`),
  )
  await host.sync([entry('push', files)])
  const values: unknown[] = []
  const monitor = new StateMonitor(host, 'node', (states) => values.push(...states.map((state) => state.value)))
  t.after(() => monitor.stop())
  monitor.setWatched([{ key: 'k', actionId: 'push/a' }])
  const emit = (globalThis as unknown as { testEmit: (value: unknown) => void }).testEmit
  emit('one')
  emit(1n)
  assert.deepEqual(values, ['one', null])
  monitor.setWatched([])
  monitor.setWatched([{ key: 'k', actionId: 'push/a' }])
  emit('late')
  assert.deepEqual(values, ['one', null])
})

test('what is wrong with an action is said, and the manifest cannot replace its code', async (t) => {
  const host = await startHost(t, await tempDir(t))
  const files = pluginFiles(
    { id: 'odd', actions: { run: { group: 'Mine', execute: 'nonsense', id: 'other' } } },
    module(`actions: [
      { id: 'run', label: 'Run', execute: () => 'ran', states: [{ kind: 'toggle' }, { kind: 'text', get: () => 'x' }] },
      { id: 'empty', label: 'Empty' },
    ]`),
  )
  await host.sync([entry('odd', files)])
  assert.deepEqual(await runAction(host, 'odd/run'), { ok: true, value: 'ran' })
  const [run, empty] = group(host, 'odd')!.actions
  assert.equal(run!.action.group, 'Mine')
  assert.deepEqual(
    run!.action.states?.map((state) => state.kind),
    ['text'],
  )
  assert.equal(empty!.availability.status, 'plugin-error')
  assert.match(empty!.availability.message!, /execute or impl/)
})
