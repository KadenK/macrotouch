import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { root, tempDir } from './helpers/plugins'

const updaterFile = path.join(root, 'src/electron/updater.cjs')
const { createUpdater, findInstall } = createRequire(import.meta.url)(updaterFile)

const DAY_MS = 24 * 60 * 60_000
const noShell = process.platform === 'win32' && 'update.sh is for macOS and Linux'

/** Stands in for GitHub: a list of releases, each with one file. */
async function startGitHub(t: TestContext, releases: { tag: string; name?: string; body?: string; digest?: string }[]) {
  const server = http.createServer((req, res) => {
    if (req.url !== '/releases') return res.end(releases.find((r) => req.url === `/${r.tag}`)?.body)
    const { port } = server.address() as AddressInfo
    const list = releases.map(({ tag, name = 'none', body = '', digest }) => ({
      tag_name: tag,
      html_url: `https://github.com/KadenK/macrotouch/releases/tag/${tag}`,
      published_at: '2026-12-24T00:00:00Z',
      body: `Notes of ${tag}`,
      draft: false,
      prerelease: false,
      assets: [
        {
          name,
          size: body.length,
          digest: `sha256:${digest ?? createHash('sha256').update(body).digest('hex')}`,
          browser_download_url: `http://127.0.0.1:${port}/${tag}`,
        },
      ],
    }))
    res.end(JSON.stringify(list))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases`
}

const options = (folder: string, releasesUrl: string, more = {}) => ({
  version: '1.9.0',
  folder,
  releasesUrl,
  automatic: () => true,
  onChange: () => {},
  quitThen: () => {},
  ...more,
})

async function script(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, `#!/bin/sh\n${text}\n`)
  await chmod(file, 0o755)
}

async function waitForFile(file: string) {
  for (const end = Date.now() + 30_000; Date.now() < end; await sleep(50))
    if (existsSync(file)) return (await readFile(file, 'utf8')).trim()
  throw new Error(`${file} was not written`)
}

/** An app that updates itself as soon as it starts, and quits when the updater says so. */
async function runApp(dir: string, settings: object, env: Record<string, string> = {}) {
  const app = path.join(dir, 'app.cjs')
  await writeFile(
    app,
    `const { createUpdater } = require(${JSON.stringify(updaterFile)})
    const install = ${JSON.stringify(settings)}
    const updater = createUpdater({
      version: '1.9.0',
      install: { ...install, file: () => 'new' },
      masterCommand: install.masterCommand,
      folder: ${JSON.stringify(path.join(dir, 'updates'))},
      releasesUrl: install.releasesUrl,
      automatic: () => true,
      onChange() {},
      quitThen(last) { last(); process.exit() },
    })
    updater.check().then(() => updater.update()).then(() => console.log(updater.view().error))`,
  )
  const child = spawn(process.execPath, [app], {
    env: { ...process.env, ...env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}` },
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  await once(child, 'close')
  return output.trim()
}

test('an update lists every release since the running one, newest first', async (t) => {
  const url = await startGitHub(t, [
    { tag: 'v1.9.0' },
    { tag: 'v1.9.1' },
    { tag: 'v1.10.0' },
    { tag: 'v1.8.0' },
    { tag: 'v2.0.0-beta.1' },
  ])
  const { latest, notice } = await createUpdater(options(await tempDir(), url)).check()
  assert.equal(latest.version, '1.10.0')
  assert.deepEqual(
    latest.releases.map((r: { version: string; notes: string }) => [r.version, r.notes]),
    [
      ['1.10.0', 'Notes of v1.10.0'],
      ['1.9.1', 'Notes of v1.9.1'],
    ],
  )
  assert.equal(notice, true)
})

test('a check that was asked for says why it failed, and the daily one keeps quiet', async () => {
  const updater = createUpdater(options(await tempDir(), 'http://127.0.0.1:1/releases'))
  assert.equal((await updater.check()).error, '')
  assert.match((await updater.check({ asked: true })).error, /could not be reached/)
})

test('a skipped version stays quiet after a restart, and the next one does not', async (t) => {
  const folder = await tempDir()
  const releases = [{ tag: 'v1.9.1' }]
  const url = await startGitHub(t, releases)
  const updater = createUpdater(options(folder, url))
  await updater.check()
  updater.skip()
  assert.equal(updater.view().notice, false)

  const restarted = createUpdater(options(folder, url))
  assert.equal((await restarted.check()).notice, false)
  assert.equal(restarted.view().latest.version, '1.9.1', 'the settings can still show it')

  releases.push({ tag: 'v1.9.2' })
  assert.equal((await restarted.check()).notice, true)
})

test('later means tomorrow, also after a restart', async (t) => {
  const folder = await tempDir()
  const url = await startGitHub(t, [{ tag: 'v1.9.1' }])
  let time = Date.now()
  const updater = createUpdater(options(folder, url, { now: () => time }))
  await updater.check()
  updater.later()
  assert.equal(updater.view().notice, false)

  const restarted = createUpdater(options(folder, url, { now: () => time }))
  assert.equal((await restarted.check()).notice, false)
  time += DAY_MS
  assert.equal(restarted.view().notice, true)
})

test('a damaged download is refused, and the app stays as it was', async (t) => {
  const dir = await tempDir()
  const app = path.join(dir, 'MacroTouch.AppImage')
  await writeFile(app, 'old')
  const url = await startGitHub(t, [{ tag: 'v1.9.1', name: 'new', body: 'new', digest: '0'.repeat(64) }])
  let quit = false
  const install = { kind: 'appimage', app, file: () => 'new' }
  const updater = createUpdater(options(path.join(dir, 'updates'), url, { install, quitThen: () => (quit = true) }))
  await updater.check()
  await updater.update()
  assert.match(updater.view().error, /checksum/)
  assert.equal(updater.view().status, 'idle')
  assert.equal(quit, false)
  assert.equal(await readFile(app, 'utf8'), 'old')
})

test('a cancelled download is not an error', async (t) => {
  const url = await startGitHub(t, [{ tag: 'v1.9.1', name: 'new', body: 'new' }])
  const install = { kind: 'appimage', app: 'none', file: () => 'new' }
  let quit = false
  const updater = createUpdater(options(await tempDir(), url, { install, quitThen: () => (quit = true) }))
  await updater.check()
  const updating = updater.update()
  assert.equal(updater.view().status, 'downloading')
  updater.cancel()
  await updating
  assert.deepEqual([updater.view().status, updater.view().error, quit], ['idle', '', false])
})

test('an AppImage is replaced and opened, without the server an earlier run left', { skip: noShell }, async (t) => {
  const dir = await tempDir()
  const app = path.join(dir, 'My Apps', 'MacroTouch.AppImage')
  const opened = path.join(dir, 'opened')
  await script(app, 'exit 1')
  const server = path.join(dir, 'master.mjs')
  await writeFile(server, 'setInterval(() => {}, 1000)')
  const left = spawn(process.execPath, [server])
  // Has the server's command line in its own, as a search for it does.
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', `${process.execPath} ${server}`])
  t.after(() => [left, other].forEach((child) => child.kill()))
  const leftEnded = once(left, 'exit', { signal: AbortSignal.timeout(20_000) })

  const body = `#!/bin/sh\necho "new $*" >"${opened}.tmp"; mv "${opened}.tmp" "${opened}"\n`
  const releasesUrl = await startGitHub(t, [{ tag: 'v1.9.1', name: 'new', body }])
  await runApp(dir, { kind: 'appimage', app, masterCommand: `${process.execPath} ${server}`, releasesUrl })
  assert.equal(await waitForFile(opened), 'new')
  assert.equal(await readFile(app, 'utf8'), body)
  await leftEnded
  assert.equal(other.exitCode ?? other.signalCode, null)
})

for (const broken of [false, true])
  test(
    broken ? 'the old Mac app opens, and is told, when the new one is gone' : 'a Mac app is replaced and opened',
    { skip: noShell },
    async (t) => {
      const dir = await tempDir()
      const app = path.join(dir, 'Applications', 'MacroTouch.app')
      const opened = path.join(dir, 'opened')
      await mkdir(app, { recursive: true })
      await writeFile(path.join(app, 'version'), 'old')
      // Mounting is copying here. The arguments are: attach <file> -mountpoint <folder> …, and detach <folder>.
      await script(
        path.join(dir, 'bin', 'hdiutil'),
        `[ "$1" = attach ] || exit 0; mkdir -p "$4/MacroTouch.app"; cp "$2" "$4/MacroTouch.app/version"`,
      )
      await script(path.join(dir, 'bin', 'open'), `echo "$*" >"${opened}.tmp"; mv "${opened}.tmp" "${opened}"`)
      // Runs in the second step only, just before the swap.
      if (broken) await script(path.join(dir, 'bin', 'ps'), `rm -rf "${app}.new"`)

      const releasesUrl = await startGitHub(t, [{ tag: 'v1.9.1', name: 'new', body: 'new' }])
      await runApp(dir, { kind: 'mac', app, masterCommand: path.join(dir, 'server'), releasesUrl })
      assert.equal(await waitForFile(opened), broken ? `${app} --args --update-failed` : app)
      assert.equal(await readFile(path.join(app, 'version'), 'utf8'), broken ? 'old' : 'new')
      assert.deepEqual([existsSync(`${app}.new`), existsSync(`${app}.old`)], [false, false])
    },
  )

test('without the password, a package is not installed and the app goes on', { skip: noShell }, async (t) => {
  if (process.getuid?.() === 0) return t.skip('root needs no password')
  const dir = await tempDir()
  await script(path.join(dir, 'bin', 'pkexec'), 'echo "Request dismissed" >&2; exit 126')
  const releasesUrl = await startGitHub(t, [{ tag: 'v1.9.1', name: 'new', body: 'new' }])
  const error = await runApp(dir, {
    kind: 'deb',
    app: path.join(dir, 'app'),
    masterCommand: path.join(dir, 'server'),
    releasesUrl,
  })
  assert.match(error, /needs your password/)
})

test('an install is replaced by the file of its own kind', async () => {
  const dir = await tempDir()
  const file = (name: string) => writeFile(path.join(dir, name), '')
  const found = (from: object) => {
    const install = findInstall({ arch: 'x64', env: { PATH: dir }, execPath: path.join(dir, 'macrotouch'), ...from })
    return install && [install.kind, install.file('1.2.3')]
  }

  assert.equal(found({ platform: 'win32' }), undefined, 'not put there by the installer')
  await file('Uninstall MacroTouch.exe')
  assert.deepEqual(found({ platform: 'win32' }), ['windows', 'MacroTouch-Setup.exe'])

  const execPath = path.join(dir, 'MacroTouch.app', 'Contents', 'MacOS', 'MacroTouch')
  assert.deepEqual(found({ platform: 'darwin', execPath }), ['mac', 'MacroTouch-1.2.3.dmg'])
  assert.deepEqual(found({ platform: 'darwin', execPath, arch: 'arm64' }), ['mac', 'MacroTouch-1.2.3-arm64.dmg'])

  // An AppImage on a system with packages is still an AppImage.
  for (const name of ['pkexec', 'dnf', 'apt-get']) await file(name)
  const APPIMAGE = path.join(dir, 'MacroTouch.AppImage')
  assert.deepEqual(found({ platform: 'linux', env: { PATH: dir, APPIMAGE } }), [
    'appimage',
    'MacroTouch-1.2.3.AppImage',
  ])
  assert.equal(found({ platform: 'linux', resourcesPath: dir }), undefined, 'not from a package')
  for (const [kind, name] of [
    ['deb', 'macrotouch_1.2.3_amd64.deb'],
    ['rpm', 'macrotouch-1.2.3.x86_64.rpm'],
  ]) {
    await writeFile(path.join(dir, 'package-type'), kind!)
    assert.deepEqual(found({ platform: 'linux', resourcesPath: dir }), [kind, name])
  }
  assert.equal(found({ platform: 'linux', resourcesPath: dir, env: {} }), undefined, 'nothing to install it with')
})
