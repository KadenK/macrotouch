'use strict'

// Finds, downloads and installs new versions of the desktop app from its releases on GitHub. It doesn't need Electron,
// so the tests can run it: main.cjs gives it what it needs, and shows the result.

const { spawn } = require('child_process')
const { createHash } = require('crypto')
const fs = require('fs')
const path = require('path')
const { Readable, Transform } = require('stream')
const { pipeline } = require('stream/promises')

const RELEASES_URL = 'https://api.github.com/repos/KadenK/macrotouch/releases?per_page=30'
const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

/** `[1, 2, 3]` for `v1.2.3`, or undefined for anything else, such as a test version. */
const parseVersion = (text) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text)?.slice(1).map(Number)

function compareVersions(a, b) {
  const [left, right] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i]
  return 0
}

/** The releases after `version`, newest first, from what GitHub lists. */
function newerReleases(releases, version) {
  if (!Array.isArray(releases)) throw new Error('GitHub sent something unexpected. Try again later.')
  return releases
    .filter((r) => !r.draft && !r.prerelease && parseVersion(r.tag_name) && compareVersions(r.tag_name, version) > 0)
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))
}

function writable(folder) {
  try {
    fs.accessSync(folder, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * How this copy of the app was installed: which of a release's files replaces it (`file`), and where it is (`app`).
 * Undefined when it can't replace itself, and the person has to download the new version.
 */
function findInstall({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  execPath = process.execPath,
  resourcesPath = process.resourcesPath,
} = {}) {
  const has = (command) =>
    (env.PATH ?? '').split(path.delimiter).some((folder) => folder && fs.existsSync(path.join(folder, command)))

  if (platform === 'win32') {
    // Only there when the installer put it there.
    if (!fs.existsSync(path.join(path.dirname(execPath), 'Uninstall MacroTouch.exe'))) return undefined
    return { kind: 'windows', app: execPath, file: () => 'MacroTouch-Setup.exe' }
  }

  if (platform === 'darwin') {
    // <app>/Contents/MacOS/MacroTouch. One opened from the disk image, or that macOS runs from a copy because it was
    // never moved out of Downloads, is in a folder that can't be written to.
    const app = path.resolve(execPath, '..', '..', '..')
    if (!app.endsWith('.app') || !writable(path.dirname(app))) return undefined
    return { kind: 'mac', app, file: (version) => `MacroTouch-${version}${arch === 'arm64' ? '-arm64' : ''}.dmg` }
  }

  if (env.APPIMAGE) {
    if (!writable(path.dirname(env.APPIMAGE))) return undefined
    return { kind: 'appimage', app: env.APPIMAGE, file: (version) => `MacroTouch-${version}.AppImage` }
  }

  // Written by electron-builder. A system that is an image, such as Silverblue, can't simply install a package.
  const typeFile = path.join(resourcesPath ?? '', 'package-type')
  const kind = fs.existsSync(typeFile) ? fs.readFileSync(typeFile, 'utf8').trim() : ''
  if (!has('pkexec') || fs.existsSync('/run/ostree-booted')) return undefined
  if (kind === 'deb' && has('apt-get'))
    return { kind, app: execPath, file: (version) => `macrotouch_${version}_amd64.deb` }
  if (kind === 'rpm' && (has('dnf') || has('zypper')))
    return { kind, app: execPath, file: (version) => `macrotouch-${version}.x86_64.rpm` }
  return undefined
}

/**
 * @param version The version that is running.
 * @param install From `findInstall`.
 * @param masterCommand The command line this app starts its master server with.
 * @param folder Where to keep the download and what was skipped. Nothing else may use it.
 * @param automatic Whether to check without being asked.
 * @param onChange Gets the new `view()`.
 * @param quitThen Quits the app, and calls the function it is given at the very end of that.
 */
function createUpdater({
  version,
  install,
  masterCommand,
  folder,
  automatic,
  onChange,
  quitThen,
  fetch = globalThis.fetch,
  releasesUrl = RELEASES_URL,
  now = Date.now,
}) {
  const choicesFile = path.join(folder, 'choices.json')
  const downloads = path.join(folder, 'download')
  /** @type {{ skipped?: string, later?: { version: string, until: number } }} */
  let choices = {}
  try {
    choices = JSON.parse(fs.readFileSync(choicesFile, 'utf8')) ?? {}
  } catch {
    // Nothing was skipped yet.
  }

  /** Newer releases, newest first, as GitHub describes them. */
  let releases = []
  let status = 'idle'
  let progress = 0
  let error = ''
  let checkedAt = 0
  let checking
  let download
  let timer

  /** What the pages get. */
  function view() {
    const [latest] = releases
    const latestVersion = latest?.tag_name.replace(/^v/, '')
    const { skipped, later } = choices
    const unwanted = skipped === latestVersion || (later?.version === latestVersion && now() < later?.until)
    return {
      current: version,
      status,
      progress,
      error,
      checkedAt,
      canInstall: !!install,
      latest: latest && {
        version: latestVersion,
        url: latest.html_url,
        releases: releases.map((r) => ({
          version: r.tag_name.replace(/^v/, ''),
          date: r.published_at,
          notes: r.body ?? '',
          url: r.html_url,
        })),
      },
      notice: !!latest && !unwanted,
    }
  }

  function set(patch) {
    ;({ status = status, progress = progress, error = error } = patch)
    onChange(view())
  }

  function choose(patch) {
    choices = { ...choices, ...patch }
    try {
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(choicesFile, JSON.stringify(choices, null, 2))
    } catch (err) {
      console.error('Failed to save the choice about an update:', err)
    }
    onChange(view())
  }

  async function lookForReleases() {
    const response = await fetch(releasesUrl, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MacroTouch' },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => {
      throw new Error('GitHub could not be reached.')
    })
    if (!response.ok) throw new Error(`GitHub answered with an error (${response.status}). Try again later.`)
    releases = newerReleases(await response.json(), version)
    checkedAt = now()
  }

  /** `asked`: a person wants to know, so say it when it fails. */
  async function check({ asked = false } = {}) {
    if (status !== 'idle') return view()
    if (asked) set({ error: '' })
    checking ??= lookForReleases().finally(() => (checking = undefined))
    try {
      await checking
    } catch (err) {
      console.error('Could not check for updates:', err.message)
      if (asked) set({ error: err.message })
    }
    onChange(view())
    return view()
  }

  /** Downloads the release's file for this install, and returns where it is. */
  async function fetchFile(release, signal) {
    const name = install.file(release.tag_name.replace(/^v/, ''))
    const asset = release.assets?.find((a) => a.name === name)
    const expected = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1]
    if (!expected) throw new Error('This release has no file for this computer.')

    fs.rmSync(downloads, { recursive: true, force: true })
    fs.mkdirSync(downloads, { recursive: true })
    const file = path.join(downloads, name)
    const hash = createHash('sha256')
    let received = 0
    const measure = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk)
        received += chunk.length
        const percent = Math.min(100, Math.floor((received / asset.size) * 100))
        if (percent !== progress) set({ progress: percent })
        done(null, chunk)
      },
    })
    try {
      const response = await fetch(asset.browser_download_url, { signal, headers: { 'User-Agent': 'MacroTouch' } })
      if (!response.ok) throw new Error(`GitHub answered with an error (${response.status})`)
      await pipeline(Readable.fromWeb(response.body), measure, fs.createWriteStream(file), { signal })
    } catch (err) {
      throw new Error(`The download didn't finish: ${err.message}`, { cause: err })
    }
    signal.throwIfAborted()
    if (hash.digest('hex') !== expected) throw new Error('The download is damaged: its checksum is wrong.')
    return file
  }

  /** A copy outside the app, which is about to be replaced. */
  function copyScript() {
    const script = path.join(downloads, 'update.sh')
    fs.copyFileSync(path.join(__dirname, 'update.sh'), script)
    return script
  }

  /** Runs the first step of update.sh. What it says last is why it failed. */
  const runInstall = (script, file) =>
    new Promise((resolve, reject) => {
      const child = spawn('/bin/sh', [script, 'install', install.kind, file, install.app], {
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      let output = ''
      child.stderr.on('data', (chunk) => (output += chunk))
      child.on('error', reject)
      child.on('close', (code) => {
        if (code === 0) return resolve()
        console.error('update.sh failed:', output)
        reject(new Error(output.trim().split('\n').at(-1) || 'The update could not be installed.'))
      })
    })

  /** Starts a program that goes on when this app has quit. */
  function startDetached(command, args, env) {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', cwd: path.dirname(folder), env })
    child.on('error', (err) => console.error('Could not finish the update:', err))
    child.unref()
  }

  /** Downloads and installs the newest release, and restarts the app with it. */
  async function update() {
    const [release] = releases
    if (status !== 'idle' || !release || !install) return
    download = new AbortController()
    set({ status: 'downloading', progress: 0, error: '' })
    try {
      const file = await fetchFile(release, download.signal)
      set({ status: 'installing' })
      if (install.kind === 'windows') {
        set({ status: 'restarting' })
        // The installer closes what is left of the app, replaces it, and opens it again. It takes half a minute, so it
        // isn't silent (`/S`): its window shows that something is happening.
        quitThen(() => startDetached(file, ['--updated', '--force-run'], process.env))
      } else {
        const script = copyScript()
        await runInstall(script, file)
        set({ status: 'restarting' })
        const args = [script, 'restart', install.kind, install.app, String(process.pid)]
        quitThen(() => startDetached('/bin/sh', args, { ...process.env, MACROTOUCH_MASTER_COMMAND: masterCommand }))
      }
    } catch (err) {
      const cancelled = download.signal.aborted
      if (!cancelled) console.error('The update failed:', err)
      fs.rmSync(downloads, { recursive: true, force: true })
      set({ status: 'idle', error: cancelled ? '' : err.message })
    }
  }

  const latestVersion = () => view().latest?.version

  return {
    view,
    check,
    update,
    /** Stops a download. What comes after it can't be stopped halfway. */
    cancel() {
      if (status === 'downloading') download.abort()
    },
    /** No notice for this version again. The next one has its own. */
    skip() {
      const version = latestVersion()
      if (version) choose({ skipped: version })
    },
    /** No notice until tomorrow. */
    later() {
      const version = latestVersion()
      if (version) choose({ later: { version, until: now() + DAY_MS } })
    },
    /** Says that the last update didn't work, after the restart. */
    reportFailure() {
      set({ error: 'The new version could not be put in place. This is still the old one.' })
    },
    start() {
      try {
        fs.rmSync(downloads, { recursive: true, force: true })
      } catch (err) {
        // On Windows, the installer that opened this app may still be closing. The next start deletes it.
        console.error('Could not delete the last update:', err.message)
      }
      const tick = () => {
        // Hourly instead of daily, as a sleeping computer holds up a timer, and one without a network tries again.
        if (automatic() && now() - checkedAt >= DAY_MS) check()
        // "Later" may be over.
        else onChange(view())
      }
      timer = setInterval(tick, HOUR_MS)
      timer.unref()
      tick()
    },
    stop() {
      clearInterval(timer)
    },
  }
}

module.exports = { createUpdater, findInstall, newerReleases }
