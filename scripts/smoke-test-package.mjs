#!/usr/bin/env node
// Starts the server inside an unpacked electron-builder app the way src/electron/main.cjs
// does, and checks that it comes up. Catches packages missing a native module or a file.
// Usage: node scripts/smoke-test-package.mjs <path to the packaged executable>
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const TIMEOUT_MS = 60_000
const HTTP_PORT = 14321
const WS_PORT = 14322
const BASE_URL = `http://127.0.0.1:${HTTP_PORT}`

if (!process.argv[2]) {
  console.error('Usage: node scripts/smoke-test-package.mjs <path to the packaged executable>')
  process.exit(1)
}
const exe = path.resolve(process.argv[2])
const resources = path.join(path.dirname(exe), ...(process.platform === 'darwin' ? ['..', 'Resources'] : ['resources']))
const appRoot = path.join(resources, 'app')
const entry = path.join(appRoot, '.out', 'master', 'index.mjs')
for (const file of [exe, entry, ...['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((name) => path.join(appRoot, name))]) {
  if (!existsSync(file)) {
    console.error(`Not found: ${file}`)
    process.exit(1)
  }
}

// With a broken signature, macOS calls a downloaded app damaged and offers no way to open it.
if (process.platform === 'darwin') {
  const bundle = path.resolve(path.dirname(exe), '..', '..')
  const { status, stderr } = spawnSync('codesign', ['--verify', '--deep', '--strict', bundle], { encoding: 'utf8' })
  if (status !== 0) {
    console.error(`FAILED: signature is valid: ${stderr}`)
    process.exit(1)
  }
  console.log('ok: signature is valid')
}

const dataDir = mkdtempSync(path.join(os.tmpdir(), 'macrotouch-smoke-'))
let output = ''
let exited
const server = spawn(exe, [entry], {
  cwd: appRoot,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    MACROTOUCH_STATIC_DIR: path.join(appRoot, '.out', 'output', 'public'),
    MACROTOUCH_DATA_DIR: dataDir,
    MACROTOUCH_HTTP_PORT: String(HTTP_PORT),
    WS_PORT: String(WS_PORT),
  },
})
for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => (output += chunk))
server.on('error', (error) => (exited = `could not start: ${error.message}`))
server.on('exit', (code, signal) => (exited ??= `exited early (${signal ?? code})`))

async function responds(route) {
  try {
    return (await fetch(BASE_URL + route, { signal: AbortSignal.timeout(2000) })).status === 200
  } catch {
    return false
  }
}

/** The certificate is the install's own, so only that it is served matters here. */
const respondsSecurely = () =>
  new Promise((resolve) => {
    const options = {
      host: '127.0.0.1',
      port: HTTP_PORT,
      path: '/api/health',
      rejectUnauthorized: false,
      timeout: 2000,
    }
    const request = https.get(options, (response) => {
      response.resume()
      resolve(response.statusCode === 200)
    })
    request.on('timeout', () => request.destroy())
    request.on('error', () => resolve(false))
  })

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** Uses the setup code to pair as the editor, and returns the cookie. */
async function pair() {
  const code = /setup code: (\S+)/.exec(output)?.[1]
  if (!code) return
  const ticket = await new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${WS_PORT}`)
    const done = (value) => {
      clearTimeout(timer)
      socket.close()
      resolve(value)
    }
    const timer = setTimeout(done, 2000)
    socket.onopen = () => socket.send(JSON.stringify({ type: 'claim', code }))
    socket.onerror = () => done()
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.type === 'claimed') done(message.ticket)
    }
  })
  if (!ticket) return
  const response = await fetch(`${BASE_URL}/api/pair/complete`, {
    method: 'POST',
    headers: { origin: BASE_URL, 'content-type': 'application/json' },
    body: JSON.stringify({ ticket }),
  })
  return response.headers.get('set-cookie')?.split(';')[0]
}

/** Runs the image library, which can load and still crash the server when used. */
let cookie
async function acceptsImage() {
  try {
    cookie ??= await pair()
    if (!cookie) return false
    const response = await fetch(`${BASE_URL}/api/macro-image`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'image/png' },
      body: Buffer.from(PNG, 'base64'),
      signal: AbortSignal.timeout(5000),
    })
    return response.status === 200
  } catch {
    return false
  }
}

const checks = {
  'server responds': () => responds('/api/health'),
  'web app is served': () => responds('/'),
  'icons are served': () => responds('/icons/ic.json?icons=baseline-home'),
  'server responds over HTTPS': respondsSecurely,
  'custom image is accepted': acceptsImage,
  // Written once the master has enrolled it.
  'action server connects': () => existsSync(path.join(dataDir, 'action-server.json')),
}

let failure
const deadline = Date.now() + TIMEOUT_MS
for (const [name, check] of Object.entries(checks)) {
  while (!exited && !(await check()) && Date.now() < deadline) await sleep(200)
  if (exited || !(await check())) {
    failure = `${name}: ${exited ? `server ${exited}` : 'timed out'}`
    break
  }
  console.log(`ok: ${name}`)
}

if (!exited) {
  const stopped = new Promise((resolve) => server.once('exit', resolve))
  // Windows has no SIGTERM handling, so take the action server down with it.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'])
  else server.kill('SIGTERM')
  await Promise.race([stopped, sleep(5000)])
}
try {
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
} catch {
  // Left in the temp folder.
}

if (failure) {
  console.error(`FAILED: ${failure}\n--- server output ---\n${output}`)
  process.exit(1)
}
process.exit(0)
