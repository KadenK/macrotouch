import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { readPackage } from '../packages/shared/plugin-package'
import { PROTOCOL_VERSION } from '../packages/shared/protocol/version'
import { PluginHost } from '../src/action-server/plugin-host'
import { run } from '../src/action-server/runner'
import { buildExample, hashOf, readPacked, root, tempDir } from './helpers/plugins'

const sdkCli = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', path.join(root, 'packages/plugin-sdk/cli.ts'), ...args], {
    cwd: root,
    encoding: 'utf8',
  })

/** Packs an example with the SDK's command and installs the result. */
async function install(t: TestContext, name: string) {
  const folder = await buildExample(t, name)
  const packed = path.join(await tempDir(t), 'packed.mtplugin.json')
  const { status, stderr } = sdkCli('pack', folder, packed)
  assert.equal(status, 0, stderr)
  const files = await readPacked(packed)
  const { id } = readPackage(files)
  const host = new PluginHost(await tempDir(t))
  await host.load()
  t.after(() => host.dispose())
  await host.sync([{ id, sha256: hashOf(files), files, settings: { goal: 10 } }])
  const plugin = host.groups().find(({ manifest }) => manifest.id === id)
  assert.equal(plugin?.availability.status, 'available', plugin?.availability.message)
  return { host, folder }
}

test('the counter example counts', async (t) => {
  const { host } = await install(t, 'counter')
  assert.deepEqual(await run(host, 'counter/count', { step: 3 }, async () => {}), { ok: true, value: 3 })
  assert.deepEqual(await host.test('counter'), { ok: true, message: '3 of 10' })
})

test('the face pack example installs, though it has no server code', async (t) => {
  await install(t, 'face-pack')
})

test('every element an example declares is defined by its UI', async (t) => {
  for (const name of ['counter', 'face-pack']) {
    const folder = await buildExample(t, name)
    const manifest = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8')).macrotouch
    const ui = await readFile(path.join(folder, manifest.ui), 'utf8')
    for (const face of manifest.faces) assert.match(ui, new RegExp(`customElements\\.define\\(["']${face.element}["']`))
  }
})

test('the packer refuses what MacroTouch would refuse', async (t) => {
  const { status, stderr } = sdkCli('check', await tempDir(t))
  assert.equal(status, 1)
  assert.match(stderr, /empty/)
})

/** Every `AGENTS.md`, the instructions for AI agents. */
async function agentFiles() {
  const found: string[] = []
  const walk = async (folder: string) => {
    for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
        await walk(path.posix.join(folder, entry.name))
      else if (entry.name === 'AGENTS.md') found.push(path.posix.join(folder, entry.name))
    }
  }
  await walk('')
  return found
}

test('the instructions for AI agents name files and commands that exist', async () => {
  const wrong: string[] = []
  const files = await agentFiles()
  assert.ok(files.length > 1)
  const scriptsOf = async (folder: string): Promise<object> =>
    JSON.parse(await readFile(path.join(root, folder, 'package.json'), 'utf8').catch(() => '{}')).scripts ?? {}
  // Made by a build, so not there in a fresh checkout.
  const generated = ['.out/', 'dist/', 'server.mjs', 'ui.mjs']
  for (const file of files) {
    const text = await readFile(path.join(root, file), 'utf8')
    const folder = path.dirname(file)
    const scripts = { ...(await scriptsOf('')), ...(await scriptsOf(folder)) }
    for (const [command, script] of text.matchAll(/\bpnpm (?:run )?([a-z]+(?::[a-z]+)*)/g))
      if (script !== 'exec' && !Object.hasOwn(scripts, script!) && text.includes(`\`${command}`))
        wrong.push(`${file}: ${command}`)
    for (const [, name] of text.matchAll(/`([\w./-]+(?:\/|\.(?:ts|vue|md|mjs|cjs|css|json)))`/g))
      if (
        !generated.includes(name!) &&
        !existsSync(path.join(root, name!)) &&
        !existsSync(path.join(root, folder, name!))
      )
        wrong.push(`${file}: ${name}`)
  }
  assert.deepEqual(wrong, [])
})

test('the desktop app speaks the protocol version of the master', async () => {
  const main = await readFile(path.join(root, 'src/electron/main.cjs'), 'utf8')
  const versions = [...main.matchAll(/protocolVersion: (\d+)/g)].map(([, version]) => Number(version))
  assert.deepEqual(versions, [PROTOCOL_VERSION])
})

test('links between the documents lead somewhere', async () => {
  const files = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'examples/README.md', ...(await agentFiles())]
  for (const name of await readdir(path.join(root, 'docs'))) if (name.endsWith('.md')) files.push(`docs/${name}`)
  const read = (file: string) => readFile(path.join(root, file), 'utf8')
  /** The anchors GitHub makes from the headings, plus those written out. */
  const anchors = async (file: string) => {
    const text = (await read(file)).replace(/^```[\s\S]*?^```/gm, '')
    const headings = [...text.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
      heading!
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .trim()
        .replace(/\s/g, '-'),
    )
    return new Set([...headings, ...[...text.matchAll(/<a id="([^"]+)"/g)].map(([, id]) => id!)])
  }
  const broken: string[] = []
  for (const file of files)
    for (const [, target] of (await read(file)).matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/g)) {
      const [name, anchor] = target!.split('#')
      const linked = name ? path.join(path.dirname(file), name) : file
      try {
        if (anchor && !(await anchors(linked)).has(anchor)) broken.push(`${file}: ${target}`)
        else if (!anchor && !(await readdir(path.join(root, path.dirname(linked)))).includes(path.basename(linked)))
          broken.push(`${file}: ${target}`)
      } catch {
        broken.push(`${file}: ${target}`)
      }
    }
  assert.deepEqual(broken, [])
})
