#!/usr/bin/env node
// Starts the server inside an unpacked electron-builder app the way src/electron/main.cjs
// does, and checks that it comes up. Catches packages missing a native module or a file.
// Usage: node scripts/smoke-test-package.mjs <path to the packaged executable>
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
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
for (const file of [exe, entry]) {
  if (!existsSync(file)) {
    console.error(`Not found: ${file}`)
    process.exit(1)
  }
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

const checks = {
  'server responds': () => responds('/api/health'),
  'web app is served': () => responds('/'),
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
