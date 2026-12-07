#!/usr/bin/env node
/**
 * Protocol harness for the MacroTouch wire format and its per-device auth.
 *
 * Covers the behavior that no browser can reach: handshake ordering, version
 * mismatch, error replies, patch deltas, tombstones, the SY-06 concurrent
 * edit, and everything about who may connect and what they may do: claiming
 * the install, pairing, enrollment, revocation, remote limits and the HTTP
 * gates. Speaks the protocol directly over `ws`, which the app already
 * depends on, so there is nothing extra to install.
 *
 * Nothing here is trusted because of its address. The harness claims the
 * install with the setup code in `<MACROTOUCH_DATA_DIR>/bootstrap.json`, then
 * pairs a remote and enrolls action servers the same way a real client does.
 * So the data directory must be a fresh one that no editor has claimed yet,
 * and it must be the one the master under test is using.
 *
 * Run it in one step. This builds nothing: it starts `.out/master/index.mjs`
 * itself on ports 14321/14322 with a fresh temp data directory and short
 * timings, runs the suite, then stops it:
 *
 *   pnpm build:master && pnpm build:action
 *   node scripts/protocol-check.mjs --spawn
 *
 * Or start a master by hand and point the harness at it. Give both the same
 * data directory, and the same timing variables (see `pairing.ts`) so the
 * expiry checks know how long to wait; without short timings they skip:
 *
 *   export MACROTOUCH_DATA_DIR=$(mktemp -d)
 *   export MACROTOUCH_PAIR_REQUEST_TTL_MS=2000 MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS=1500
 *   export MACROTOUCH_PAIRING_CAP_MS=5000 MACROTOUCH_TICKET_TTL_MS=3000 MACROTOUCH_ENROLL_TTL_MS=8000
 *   pnpm build:master && pnpm build:action
 *   WS_PORT=14322 MACROTOUCH_HTTP_PORT=14321 node .out/master/index.mjs &
 *   node scripts/protocol-check.mjs
 *
 * The page checks need something to serve. Point `MACROTOUCH_STATIC_DIR` (on
 * both) at a directory with an `index.html` and a `_nuxt/*.js`, or they skip.
 * `--spawn` makes one itself.
 *
 * Never point this at your own data directory: it claims the install, pairs
 * and revokes devices, and resets the setup code.
 *
 * Exits non-zero if any check fails.
 */

import { WebSocket } from 'ws'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn, execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import sharp from 'sharp'

const SPAWN = process.argv.includes('--spawn')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MASTER_BUNDLE = path.join(REPO, '.out', 'master', 'index.mjs')

const WS_URL = process.env.WS_URL ?? 'ws://127.0.0.1:14322'
const HTTP_URL = process.env.HTTP_URL ?? 'http://127.0.0.1:14321'
const PROTOCOL_VERSION = 3
const TIMEOUT = 2000

/** Short timings for `--spawn`, and what the harness assumes the master under test uses. */
const SPAWN_TIMINGS = {
  MACROTOUCH_PAIR_REQUEST_TTL_MS: '2000',
  MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS: '1500',
  MACROTOUCH_PAIRING_CAP_MS: '5000',
  MACROTOUCH_TICKET_TTL_MS: '3000',
  MACROTOUCH_ENROLL_TTL_MS: '8000',
}
if (SPAWN) Object.assign(process.env, SPAWN_TIMINGS)
/** Same names and defaults as `pairing.ts`. The expiry checks wait this long, so long ones skip. */
const timing = (name, fallback) => Number(process.env[name] ?? fallback)
const REQUEST_TTL = timing('MACROTOUCH_PAIR_REQUEST_TTL_MS', 60000)
const HEARTBEAT_TTL = timing('MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS', 20000)
const CAP = timing('MACROTOUCH_PAIRING_CAP_MS', 600000)
const TICKET_TTL = timing('MACROTOUCH_TICKET_TTL_MS', 60000)
const ENROLL_TTL = timing('MACROTOUCH_ENROLL_TTL_MS', 900000)
const SHORT = 10000

/** The master `--spawn` started, and the temp directory holding its data and static files. */
let master = null
let spawnRoot = null

if (SPAWN) {
  spawnRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-protocol-'))
  const staticDir = path.join(spawnRoot, 'static')
  fs.mkdirSync(path.join(staticDir, '_nuxt'), { recursive: true })
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>MacroTouch</title>')
  fs.writeFileSync(path.join(staticDir, '_nuxt', 'probe.js'), 'export default 1')
  process.env.MACROTOUCH_DATA_DIR = path.join(spawnRoot, 'd')
  process.env.MACROTOUCH_STATIC_DIR = staticDir
}

/**
 * The harness cannot ask the server where it writes, so it will not guess.
 * It reads the setup code and the state file from here, so it has to be the
 * directory the server under test is using.
 */
const DATA_DIR = process.env.MACROTOUCH_DATA_DIR ?? null
if (!DATA_DIR) {
  console.error('MACROTOUCH_DATA_DIR is not set.')
  console.error('Set it to the fresh data directory the master under test is using (it holds bootstrap.json),')
  console.error('or run with --spawn to let the harness start a master of its own.')
  process.exit(2)
}
const STATE_FILE = path.join(DATA_DIR, 'state.json')
const BOOTSTRAP_FILE = path.join(DATA_DIR, 'bootstrap.json')
const DEVICES_FILE = path.join(DATA_DIR, 'devices.json')
const STATIC_DIR = process.env.MACROTOUCH_STATIC_DIR ?? null

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const portFree = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.destroy()
      resolve(false)
    })
    socket.on('error', () => resolve(true))
  })

/** Starts the built master on the harness's ports and waits until both servers are listening. */
async function spawnMaster() {
  if (!fs.existsSync(MASTER_BUNDLE)) {
    console.error(`${MASTER_BUNDLE} is missing. Run \`pnpm build:master && pnpm build:action\` first.`)
    process.exit(2)
  }
  const wsPort = new URL(WS_URL).port
  const httpPort = new URL(HTTP_URL).port
  for (const port of [wsPort, httpPort]) {
    // The gateway only warns when its port is taken, so a stray server would be tested by mistake.
    if (!(await portFree(Number(port)))) {
      console.error(`Something is already listening on ${port}. Stop it first; --spawn needs the port to itself.`)
      process.exit(2)
    }
  }
  let log = ''
  master = spawn(process.execPath, [MASTER_BUNDLE], {
    cwd: REPO,
    env: { ...process.env, WS_PORT: wsPort, MACROTOUCH_HTTP_PORT: httpPort },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const note = (chunk) => {
    log = (log + chunk).slice(-4000)
  }
  master.stdout.on('data', note)
  master.stderr.on('data', note)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`master did not start:\n${log}`)), 15000)
    const poll = setInterval(() => {
      if (log.includes('WebSocket server started') && log.includes('HTTP server started')) {
        clearTimeout(timer)
        clearInterval(poll)
        resolve()
      }
    }, 50)
    master.once('exit', (code) => {
      clearTimeout(timer)
      clearInterval(poll)
      reject(new Error(`master exited with ${code}:\n${log}`))
    })
  })
}

/** Stops the master `--spawn` started, and its temp directory. Safe to call twice. */
async function stopMaster() {
  const child = master
  master = null
  if (child && child.exitCode === null) {
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    await exited
    clearTimeout(timer)
  }
  if (spawnRoot) fs.rmSync(spawnRoot, { recursive: true, force: true })
  spawnRoot = null
}

// A master left running would hold the ports for the next run.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    master?.kill('SIGTERM')
    process.exit(130)
  })
}
process.on('exit', () => master?.kill('SIGTERM'))

/* ------------------------------------------------------------------ client */

/**
 * One connection, with a message buffer. `next()` resolves from the buffer if
 * the message already arrived, otherwise waits for it — so a check never races
 * the server.
 */
function open(url = WS_URL, options = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options)
    const buffered = []
    const waiters = []
    let closed = false
    let onClose

    const closePromise = new Promise((res) => {
      onClose = res
    })

    const client = {
      ws,
      get closed() {
        return closed
      },
      send: (msg) => ws.send(JSON.stringify(msg)),
      raw: (text) => ws.send(text),
      close: () => ws.close(),

      /** First message matching `predicate`, from the buffer or the wire. */
      next(predicate = () => true, ms = TIMEOUT) {
        const i = buffered.findIndex(predicate)
        if (i !== -1) return Promise.resolve(buffered.splice(i, 1)[0])

        return new Promise((res, rej) => {
          const waiter = { predicate, res }
          waiter.timer = setTimeout(() => {
            const at = waiters.indexOf(waiter)
            if (at !== -1) waiters.splice(at, 1)
            rej(new Error(`timed out after ${ms}ms waiting for a message`))
          }, ms)
          waiters.push(waiter)
        })
      },

      /** Everything received during `ms`. Used to assert silence. */
      async quiet(ms = 300) {
        await new Promise((res) => setTimeout(res, ms))
        return buffered.slice()
      },

      waitClose(ms = TIMEOUT) {
        if (closed) return Promise.resolve()
        return Promise.race([
          closePromise,
          new Promise((_, rej) => setTimeout(() => rej(new Error('socket did not close')), ms)),
        ])
      },
    }

    ws.on('message', (data) => {
      let msg
      try {
        msg = JSON.parse(data.toString())
      } catch {
        msg = { type: '<non-json>', raw: data.toString() }
      }
      const i = waiters.findIndex((w) => w.predicate(msg))
      if (i === -1) {
        buffered.push(msg)
        return
      }
      const waiter = waiters.splice(i, 1)[0]
      clearTimeout(waiter.timer)
      waiter.res(msg)
    })

    ws.on('close', () => {
      closed = true
      onClose()
    })
    ws.on('open', () => resolve(client))
    ws.on('error', (err) => reject(err))
  })
}

const sockets = []
async function connect(url = WS_URL, options = {}) {
  const c = await open(url, options)
  sockets.push(c)
  return c
}

/**
 * The `Cookie` header value for each browser credential the suite holds.
 * `editor` is the claimed install's first editor, `remote` a paired remote.
 */
const cookies = { editor: null, remote: null }

/** A connection with `cookie` on its upgrade, and the first answer to its hello: a snapshot or an error. */
async function tryHello(cookie, role, { headers = {}, ...hello } = {}) {
  const c = await connect(WS_URL, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } })
  c.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, role, ...hello })
  const first = await c.next((m) => m.type === 'snapshot' || m.type === 'error')
  return { c, first }
}

/** A connection that has completed the handshake, plus the snapshot it got. */
async function connected(role = 'editor', cookie = cookies[role]) {
  const { c, first } = await tryHello(cookie, role)
  if (first.type !== 'snapshot') throw new Error(`hello as ${role} was refused: ${first.error.code}`)
  return { c, snapshot: first }
}

/* ----------------------------------------------------------------- harness */

const results = []
let group = ''

function section(name) {
  group = name
  console.log(`\n${name}`)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function skip(name, why) {
  results.push({ group, name, ok: true, skipped: true })
  console.log(`  skip  ${name}`)
  console.log(`        ${why}`)
}

async function check(name, fn) {
  try {
    await fn()
    results.push({ group, name, ok: true })
    console.log(`  ok    ${name}`)
  } catch (err) {
    results.push({ group, name, ok: false, error: err.message })
    console.log(`  FAIL  ${name}`)
    console.log(`        ${err.message}`)
  }
}

/* ---------------------------------------------------------------- fixtures */

const uid = (label) => `${label}-${Math.random().toString(36).slice(2, 10)}`

const makeMacro = (name = 'Harness Macro', id = uid('macro')) => ({
  id,
  name,
  icon: { source: 'LIBRARY', value: 'ic:baseline-home' },
  iconColor: { r: 0, g: 0, b: 0 },
  backgroundColor: { r: 255, g: 255, b: 255 },
})

const makeScreen = (rows = 2, columns = 3, id = uid('screen')) => ({
  id,
  name: 'Harness Screen',
  size: { rows, columns },
  backgroundColor: { r: 240, g: 240, b: 240 },
  macroRows: Array.from({ length: rows }, () => ({ macrosIds: Array(columns).fill('') })),
})

const isPatch = (m) => m.type === 'state-patch'
const isError = (m) => m.type === 'error'

/* ------------------------------------------------------------- auth helpers */

const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const errorCode = (m) => (m.type === 'error' ? m.error.code : m.type)

/**
 * Writes a `devices.json` an isolated fixture can load. Those fixtures run one
 * half of the master with no HTTP server to pair through, so their credentials
 * are put on disk instead. The master stores only the hash, as it does for a
 * real pairing.
 */
function seedDevices(dir, wanted) {
  const made = {}
  const records = Object.entries(wanted).map(([key, { role, nodeId }]) => {
    const secret = randomBytes(24).toString('base64url')
    made[key] = { secret, cookie: `mt_device=${secret}`, nodeId }
    return {
      id: `seed-${key}`,
      role,
      name: key,
      secretHash: sha256(secret),
      createdAt: new Date().toISOString(),
      ...(nodeId ? { nodeId } : {}),
      settings: {},
    }
  })
  fs.writeFileSync(path.join(dir, 'devices.json'), JSON.stringify(records), { mode: 0o600 })
  return made
}

/** One plain HTTP request that follows no redirects, so a 302 can be read. */
const get = (p, { cookie, headers = {}, method = 'GET', body, base = HTTP_URL } = {}) =>
  fetch(`${base}${p}`, { method, body, redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...headers } })

const session = async (cookie) => (await get('/api/session', { cookie })).json()

/** Polls until `fn` is truthy. Used where another socket's effect has to land before the next step. */
async function waitFor(fn, message, ms = 3000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(40)
  }
  throw new Error(message)
}

/** Posts a ticket to `/api/pair/complete`. `cookie` is the `Cookie` header value it sets, if any. */
async function completeTicket(ticket, { headers = {} } = {}) {
  const res = await fetch(`${HTTP_URL}/api/pair/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ ticket }),
  })
  const setCookie = res.headers.getSetCookie()[0] ?? null
  const body = await res.json().catch(() => null)
  return { status: res.status, setCookie, cookie: setCookie?.split(';')[0] ?? null, device: body?.device, body }
}

/**
 * Turns pairing mode on from `editor`. `pairing-mode` is only announced when
 * the mode changes, so the session endpoint is the way to know it is on for
 * every socket, not just this one.
 */
async function openPairing(editor) {
  editor.send({ type: 'resume-pairing' })
  editor.send({ type: 'pair-heartbeat' })
  await waitFor(async () => (await session()).pairingMode, 'pairing mode did not turn on')
}

/** Closes the sockets and waits for pairing mode to lapse, so the next check starts with a fresh window. */
async function closePairing(...closing) {
  for (const c of closing) {
    c.close()
    await c.waitClose().catch(() => {})
  }
  await waitFor(async () => !(await session()).pairingMode, 'pairing mode stayed on after the editor left')
}

/** An editor with pairing mode on, and a requester with no credential that has asked to pair. */
async function requestPairing(role, label, editorCookie = cookies.editor) {
  const { c: editor } = await connected('editor', editorCookie)
  const requester = await connect()
  try {
    await openPairing(editor)
    requester.send({ type: 'pair-request', role, label })
    const pending = await requester.next((m) => m.type === 'pair-pending' || isError(m))
    assert(pending.type === 'pair-pending', `pair-request was refused with ${errorCode(pending)}`)
    const prompt = await editor.next((m) => m.type === 'pair-prompt' && m.requestId === pending.requestId)
    return { editor, requester, pending, prompt }
  } catch (err) {
    // A failed setup must not leave a heartbeat or a pending request behind for the next check.
    await closePairing(editor, requester).catch(() => {})
    throw err
  }
}

/** The editor confirms, so the requester has its five numbers and the editor the right one. */
async function confirmPairing({ editor, requester, prompt }) {
  editor.send({ type: 'pair-decision', requestId: prompt.requestId, accept: true })
  const challenge = await editor.next((m) => m.type === 'pair-challenge' && m.requestId === prompt.requestId)
  const choices = await requester.next((m) => m.type === 'pair-choices' && m.requestId === prompt.requestId)
  return { answer: challenge.answer, choices: choices.choices }
}

/** The real pairing flow end to end, through to a cookie that works. */
async function pairDevice(role, label = `Harness ${role}`) {
  const flow = await requestPairing(role, label)
  try {
    const { answer, choices } = await confirmPairing(flow)
    assert(choices.length === 5 && choices.includes(answer), 'the answer is not among the five choices')
    flow.requester.send({ type: 'pair-answer', requestId: flow.prompt.requestId, choice: answer })
    const result = await flow.requester.next((m) => m.type === 'pair-result')
    assert(result.ok && result.ticket, 'the right number did not produce a ticket')
    const done = await completeTicket(result.ticket)
    assert(done.status === 200 && done.cookie, `completing the ticket returned ${done.status}`)
    return { cookie: done.cookie, device: done.device, setCookie: done.setCookie }
  } finally {
    await closePairing(flow.editor, flow.requester)
  }
}

/** An editor mints a one-time enrollment token. */
async function mintToken(label, editorCookie = cookies.editor) {
  const { c: editor } = await connected('editor', editorCookie)
  editor.send({ type: 'create-enrollment-token', ...(label ? { label } : {}) })
  const token = await editor.next((m) => m.type === 'enrollment-token')
  editor.close()
  return token
}

/** Trades a token for a secret on a socket with no credential. Answers `enrolled` or an error. */
async function enroll(token, nodeId, label = 'Harness action server') {
  const c = await connect()
  c.send({ type: 'enroll', token, nodeId, label })
  const answer = await c.next((m) => m.type === 'enrolled' || isError(m))
  c.close()
  return answer
}

/** A fresh action-server credential, bound to `nodeId`. */
async function enrollNode(nodeId = uid('node'), label = 'Harness action server') {
  const token = await mintToken(label)
  const answer = await enroll(token.token, nodeId, label)
  assert(answer.type === 'enrolled', `enrolling failed with ${errorCode(answer)}`)
  return { nodeId, label, secret: answer.secret, deviceId: answer.deviceId }
}

const nodeHello = (cred, extra = {}) => ({
  type: 'hello',
  protocolVersion: PROTOCOL_VERSION,
  role: 'action-server',
  secret: cred.secret,
  nodeId: cred.nodeId,
  label: cred.label,
  platform: 'linux',
  catalog: { groups: [] },
  ...extra,
})

/** An enrolled action server that has said hello. `hello` is kept so a check can send it again. */
async function startNode(extra = {}) {
  const cred = await enrollNode(extra.nodeId, extra.label)
  const c = await connect()
  const hello = nodeHello(cred, extra)
  c.send(hello)
  return { c, cred, hello }
}

/** Puts `macro` on a screen of its own. A remote reaches only macros that sit on a screen it may see. */
async function placeMacro(editor, macro) {
  const screen = makeScreen(1, 1)
  editor.send({ type: 'upsert-screen', screen })
  await editor.next((m) => isPatch(m) && m.screens?.[screen.id])
  editor.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
  await editor.next((m) => isPatch(m) && m.macros?.[macro.id])
  return screen
}

/** Runs the master's CLI against `dir`, never against whatever data directory the shell defaults to. */
function cli(args, dir = DATA_DIR) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [MASTER_BUNDLE, 'cli', ...args],
      { env: { ...process.env, MACROTOUCH_DATA_DIR: dir }, timeout: 15000 },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }),
    )
  })
}

/** The raw `devices.json` text, which must never hold a secret. */
const readDevicesFile = () => (fs.existsSync(DEVICES_FILE) ? fs.readFileSync(DEVICES_FILE, 'utf-8') : '')
const secretOf = (cookie) => cookie.slice('mt_device='.length)

/* ------------------------------------------------------------------- suite */

async function main() {
  console.log(`protocol-check → ${WS_URL}${SPAWN ? ' (spawned)' : ''}`)
  console.log(`data dir       → ${DATA_DIR}`)

  if (SPAWN) await spawnMaster()

  // Taken before anything is claimed or sent, so the ST-02 check below sees the
  // master's own defaults rather than anything a command wrote.
  const startedFresh = !fs.existsSync(STATE_FILE)
  console.log(`fresh data dir → ${startedFresh ? 'yes' : 'no, ST-02 will be skipped'}`)
  if (!fs.existsSync(BOOTSTRAP_FILE)) {
    throw new Error(
      `${BOOTSTRAP_FILE} does not exist. The install there is already claimed, or this is not the data directory ` +
        'the master is using. Use a fresh one.',
    )
  }

  /** What the claim and the first pairing produce, for the checks that follow. */
  const ctx = {}

  /* -- claiming the install ----------------------------------------------- */
  section('Claiming the install')

  const readSetupCode = () => JSON.parse(fs.readFileSync(BOOTSTRAP_FILE, 'utf-8')).setupCode
  let setupCode = readSetupCode()

  await check('before the claim the session is open, and bootstrap.json holds a private setup code', async () => {
    const s = await session()
    assert(s.claimed === false && s.claimOpen === true && s.device === null, `unexpected session ${JSON.stringify(s)}`)
    assert(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/.test(setupCode), `setup code "${setupCode}" has the wrong shape`)
    if (process.platform !== 'win32') {
      assert((fs.statSync(BOOTSTRAP_FILE).mode & 0o777) === 0o600, 'bootstrap.json is not mode 0600')
    }
  })

  await check('a wrong setup code is refused with bad-code', async () => {
    const c = await connect()
    c.send({ type: 'claim', code: 'AAAA-AAAA' })
    const msg = await c.next(isError)
    assert(msg.error.code === 'bad-code', `expected bad-code, got ${msg.error.code}`)
    assert((await session()).claimed === false, 'a wrong code claimed the install')
  })

  await check('five wrong codes mint a new one, and the old one stops working', async () => {
    const before = readSetupCode()
    const c = await connect()
    for (let i = 0; i < 5; i++) {
      c.send({ type: 'claim', code: 'ZZZZ-ZZZZ' })
      assert((await c.next(isError)).error.code === 'bad-code', 'a wrong code was not refused')
    }
    setupCode = readSetupCode()
    assert(setupCode !== before, 'the setup code did not change after five wrong tries')
    c.send({ type: 'claim', code: before })
    assert((await c.next(isError)).error.code === 'bad-code', 'the retired code still works')
  })

  await check('the right code, lower case and without its dash, claims the install', async () => {
    const c = await connect()
    c.send({ type: 'claim', code: setupCode.replace('-', '').toLowerCase() })
    const claimed = await c.next((m) => m.type === 'claimed' || isError(m))
    assert(claimed.type === 'claimed' && claimed.ticket, `claim answered with ${errorCode(claimed)}`)
    const done = await completeTicket(claimed.ticket)
    assert(done.status === 200 && done.cookie, `completing the claim returned ${done.status}`)
    assert(done.device?.role === 'editor', `the claimer is a ${done.device?.role}, not an editor`)
    cookies.editor = done.cookie
    ctx.editorDevice = done.device
    ctx.firstSetCookie = done.setCookie
  })
  if (!cookies.editor) return report()

  await check('a remote is paired through the real flow', async () => {
    const paired = await pairDevice('remote', 'Harness remote')
    assert(paired.device.role === 'remote', `paired as ${paired.device.role}`)
    cookies.remote = paired.cookie
    ctx.remoteDevice = paired.device
  })
  if (!cookies.remote) return report()

  // The first look at state, before any command of this run could change it.
  const { snapshot: firstSnapshot } = await connected()

  /* -- handshake ---------------------------------------------------------- */
  section('Handshake')

  await check('no snapshot is sent before hello, even to a client with a valid cookie', async () => {
    const c = await connect(WS_URL, { headers: { Cookie: cookies.editor } })
    const seen = await c.quiet(400)
    assert(seen.length === 0, `expected silence, got ${JSON.stringify(seen)}`)
  })

  await check('a command before hello is rejected', async () => {
    const c = await connect()
    c.send({ type: 'upsert-macro', macro: makeMacro() })
    const msg = await c.next(isError)
    assert(msg.error.code === 'invalid-message', `expected invalid-message, got ${msg.error.code}`)
    assert(/hello/i.test(msg.error.message), `expected the message to name hello, got "${msg.error.message}"`)
  })

  await check('hello is answered with a snapshot carrying state', async () => {
    const { snapshot } = await connected('editor')
    assert(snapshot.protocolVersion === PROTOCOL_VERSION, `wrong protocolVersion: ${snapshot.protocolVersion}`)
    assert(snapshot.state && typeof snapshot.state === 'object', 'snapshot has no state')
    assert('macros' in snapshot.state && 'screens' in snapshot.state, 'state is missing macros/screens')
  })

  await check('editor snapshots carry catalogs; remote snapshots carry action state', async () => {
    const editor = await connected('editor')
    assert(
      editor.snapshot.catalogs && typeof editor.snapshot.catalogs === 'object',
      'editor snapshot should include catalogs (empty when no node is connected)',
    )
    assert(!('actionState' in editor.snapshot), 'an editor snapshot should not include actionState')
    const remote = await connected('remote')
    assert(!('catalogs' in remote.snapshot), 'remote snapshot should not include catalogs')
    // Present (possibly empty) once an action server is connected to produce readings.
    const { actionState } = remote.snapshot
    assert(actionState === undefined || typeof actionState === 'object', 'remote actionState should be an object')
  })

  await check('editors are sent catalogs when a node registers and disconnects', async () => {
    const { c: editor } = await connected('editor')
    const nodeId = uid('node')
    const { c: node } = await startNode({
      nodeId,
      label: 'Harness catalog node',
      catalog: { groups: [{ id: 'g', label: 'G', actions: [{ actionId: 'x', label: 'X', actionFields: [] }] }] },
    })
    const added = await editor.next((m) => m.type === 'catalogs' && nodeId in m.catalogs)
    assert(added.catalogs[nodeId].groups[0].actions[0].actionId === 'x', 'catalog content was not forwarded')
    node.close()
    await editor.next((m) => m.type === 'catalogs' && !(nodeId in m.catalogs))
  })

  await check('a remote may announce the screen it is viewing', async () => {
    const { first } = await tryHello(cookies.remote, 'remote', { screenId: 'screen-1' })
    assert(first.type === 'snapshot', 'remote hello was not answered with a snapshot')
  })

  await check('a version mismatch is refused and the socket closed', async () => {
    const c = await connect(WS_URL, { headers: { Cookie: cookies.editor } })
    c.send({ type: 'hello', protocolVersion: 99, role: 'editor' })
    const msg = await c.next(isError)
    assert(
      msg.error.code === 'unsupported-protocol-version',
      `expected unsupported-protocol-version, got ${msg.error.code}`,
    )
    await c.waitClose()
  })

  await check('an enrolled action server hello receives plugin sync', async () => {
    const { c } = await startNode({ label: 'Harness fake node' })
    const sync = await c.next((m) => m.type === 'plugin-sync')
    assert(Array.isArray(sync.plugins), 'missing desired plugin set')
    assert(!c.closed, 'the node connection was closed')
  })

  section('Plugin distribution')
  await check('install, sync, serve, update, reject secrets, and delete', async () => {
    const { c: editor } = await connected()
    const { c: node } = await startNode({ nodeId: uid('plugin-node'), label: 'Plugin node', plugins: [] })
    await node.next((m) => m.type === 'plugin-sync')
    const id = uid('test-plugin')
    const encode = (value) => Buffer.from(value).toString('base64')
    const files = {
      'package.json': encode(
        JSON.stringify({
          name: id,
          version: '1.0.0',
          macrotouch: {
            id,
            label: 'Test',
            apiVersion: 1,
            ui: 'ui.mjs',
            settings: [{ key: 'token', label: 'Token', type: 'string', secret: true }],
          },
        }),
      ),
      'server.mjs': encode('export default {}'),
      'ui.mjs': encode('export const test = true'),
    }
    const sha = createHash('sha256')
      .update(
        JSON.stringify(
          Object.keys(files)
            .sort()
            .map((key) => [key, files[key]]),
        ),
      )
      .digest('hex')
    editor.send({ type: 'install-plugin', requestId: id, files })
    const patch = await editor.next((m) => m.type === 'state-patch' && m.plugins?.[id])
    const result = await editor.next((m) => m.type === 'action-result' && m.requestId === id)
    assert(
      result.ok && result.value.sha256 === sha && patch.plugins[id].sha256 === sha,
      'install result or hash incorrect',
    )
    const sync = await node.next((m) => m.type === 'plugin-sync' && m.plugins.some((p) => p.id === id))
    assert(sync.plugins.find((p) => p.id === id).files['ui.mjs'] === files['ui.mjs'], 'sync omitted files')
    const response = await fetch(`${HTTP_URL}/plugins/${id}/${sha}/ui.mjs`)
    assert(response.status === 200 && (await response.text()) === 'export const test = true', 'UI file not served')
    assert(
      response.headers.get('content-type').startsWith('text/javascript') &&
        response.headers.get('cache-control') === 'public, max-age=31536000, immutable',
      'wrong asset headers',
    )
    // Plugin UI is open to everyone, and the one place CORS stays so `pnpm dev` can import it.
    assert(response.headers.get('access-control-allow-origin') === '*', 'plugin assets lost their CORS header')
    assert((await fetch(`${HTTP_URL}/plugins/${id}/${'0'.repeat(64)}/ui.mjs`)).status === 404, 'wrong sha served')
    editor.send({ type: 'update-plugin', pluginId: id, settings: { host: 'example' } })
    assert(
      (await editor.next((m) => m.type === 'state-patch' && m.plugins?.[id]?.settings.host)).plugins[id].settings
        .host === 'example',
      'settings not patched',
    )
    editor.send({ type: 'update-plugin', pluginId: id, settings: { token: 'private' } })
    assert((await editor.next(isError)).error.code === 'invalid-message', 'secret was accepted')
    editor.send({ type: 'delete-plugin', pluginId: id })
    await editor.next((m) => m.type === 'state-patch' && m.plugins?.[id] === null)
    assert((await fetch(`${HTTP_URL}/plugins/${id}/${sha}/ui.mjs`)).status === 404, 'deleted plugin served')
    node.close()
  })
  await check('invalid plugin paths and reserved ids are rejected', async () => {
    const { c } = await connected()
    const encode = (value) => Buffer.from(value).toString('base64')
    for (const [id, extra] of [
      ['test-bad', { '../x': '' }],
      ['core-x', {}],
    ]) {
      const files = {
        'package.json': encode(
          JSON.stringify({ name: id, version: '1', macrotouch: { id, label: id, apiVersion: 1 } }),
        ),
        'server.mjs': '',
        ...extra,
      }
      c.send({ type: 'install-plugin', requestId: id, files })
      const result = await c.next((m) => m.type === 'action-result' && m.requestId === id)
      assert(!result.ok && result.error.code === 'invalid-plugin', 'invalid plugin accepted')
    }
  })
  await check('shared file validation rejects case collisions and reserved markers without a patch', async () => {
    const { c } = await connected()
    const encode = (value) => Buffer.from(value).toString('base64')
    for (const extra of [{ 'a.js': '', 'A.js': '' }, { '.sha256': '' }]) {
      const id = uid('invalid-files')
      const files = {
        'package.json': encode(
          JSON.stringify({ name: id, version: '1', macrotouch: { id, label: id, apiVersion: 1 } }),
        ),
        'server.mjs': '',
        ...extra,
      }
      c.send({ type: 'install-plugin', requestId: id, files })
      const result = await c.next((m) => m.type === 'action-result' && m.requestId === id)
      assert(!result.ok && result.error.code === 'invalid-plugin', 'invalid files accepted')
      assert(
        !(await c.quiet()).some((m) => m.type === 'state-patch' && m.plugins?.[id]),
        'invalid install patched state',
      )
    }
  })
  await check('failed sync attempts are suppressed until the package changes', async () => {
    const { c: editor } = await connected()
    const { c: node, hello } = await startNode({ nodeId: uid('sync-node'), label: 'Sync', plugins: [] })
    await node.next((m) => m.type === 'plugin-sync')
    const id = uid('sync-plugin')
    const encode = (v) => Buffer.from(v).toString('base64')
    const files = {
      'package.json': encode(JSON.stringify({ name: id, version: '1', macrotouch: { id, label: id, apiVersion: 1 } })),
      'server.mjs': '',
    }
    editor.send({ type: 'install-plugin', requestId: id, files })
    await editor.next((m) => m.type === 'action-result' && m.requestId === id)
    assert(
      (await node.next((m) => m.type === 'plugin-sync')).plugins.find((p) => p.id === id).files,
      'first attempt missing',
    )
    node.send(hello)
    assert((await node.next((m) => m.type === 'plugin-sync')).plugins.find((p) => p.id === id).files, 'retry missing')
    node.send(hello)
    assert(
      !(await node.next((m) => m.type === 'plugin-sync')).plugins.find((p) => p.id === id).files,
      'failed package resent',
    )
    files['server.mjs'] = encode('export default {}')
    editor.send({ type: 'install-plugin', requestId: `${id}-update`, files })
    await editor.next((m) => m.type === 'action-result' && m.requestId === `${id}-update`)
    assert(
      (await node.next((m) => m.type === 'plugin-sync')).plugins.find((p) => p.id === id).files,
      'updated package suppressed',
    )
    editor.send({ type: 'delete-plugin', pluginId: id })
    await editor.next((m) => m.type === 'state-patch' && m.plugins?.[id] === null)
    node.close()
  })
  await check('remotes cannot install, send secrets or test plugins', async () => {
    const { c } = await connected('remote')
    c.send({ type: 'install-plugin', requestId: 'forbidden', files: {} })
    assert(
      (await c.next((m) => m.type === 'action-result' && m.requestId === 'forbidden')).error.code === 'forbidden',
      'install was permitted',
    )
    c.send({ type: 'plugin-secrets', pluginId: 'x', nodeId: 'all', values: { token: 'private' } })
    assert((await c.next(isError)).error.code === 'forbidden', 'secrets were permitted')
    c.send({ type: 'test-plugin', requestId: 'forbidden-test', pluginId: 'x' })
    assert(
      (await c.next((m) => m.requestId === 'forbidden-test')).error.code === 'forbidden',
      'plugin test was permitted',
    )
  })
  await check('unknown node is offline for options and macro triggers', async () => {
    const { c } = await connected()
    c.send({
      type: 'list-options',
      requestId: 'offline-options',
      nodeId: 'missing-node',
      actionId: 'x/y',
      field: 'field',
    })
    assert(
      (await c.next((m) => m.type === 'action-result' && m.requestId === 'offline-options')).error.code ===
        'node-offline',
      'options did not report offline',
    )
    c.send({ type: 'test-plugin', requestId: 'offline-test', nodeId: 'missing-node', pluginId: 'x' })
    assert(
      (await c.next((m) => m.type === 'action-result' && m.requestId === 'offline-test')).error.code === 'node-offline',
      'plugin test did not report offline',
    )
    const macro = { ...makeMacro(), nodeId: 'missing-node', actionId: 'x/y' }
    c.send({ type: 'upsert-macro', macro })
    await c.next((m) => m.type === 'state-patch' && m.macros?.[macro.id])
    c.send({ type: 'macro-trigger', requestId: 'offline-macro', macroId: macro.id })
    assert(
      (await c.next((m) => m.type === 'action-result' && m.requestId === 'offline-macro')).error.code ===
        'node-offline',
      'macro did not report offline',
    )
  })

  /* -- commands and patches ----------------------------------------------- */
  section('Commands and patches')

  await check('upsert-screen returns a delta, not the whole state', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    const patch = await c.next(isPatch)
    assert(patch.screens?.[screen.id], 'patch does not carry the screen')
    assert(!('macros' in patch), 'patch should not mention macros when none changed')
    assert(Object.keys(patch.screens).length === 1, 'patch should carry only the changed screen')
  })

  await check('upsert-macro with placement patches both maps', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)

    const macro = makeMacro()
    c.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 1 } } })
    const patch = await c.next(isPatch)

    assert(patch.macros?.[macro.id], 'patch does not carry the macro')
    assert(patch.screens?.[screen.id], 'patch does not carry the screen')
    assert(
      patch.screens[screen.id].macroRows[0].macrosIds[1] === macro.id,
      'the macro was not written into the placed cell',
    )
  })

  await check('delete-macro sends a null tombstone', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)

    const macro = makeMacro()
    c.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
    await c.next(isPatch)

    c.send({ type: 'delete-macro', screenId: screen.id, position: { row: 0, column: 0 } })
    const patch = await c.next(isPatch)

    assert(macro.id in (patch.macros ?? {}), 'patch does not mention the deleted macro')
    assert(patch.macros[macro.id] === null, 'removal must be an explicit null, not an omitted key')
    assert(patch.screens[screen.id].macroRows[0].macrosIds[0] === '', 'the cell was not cleared')
  })

  await check('move-macro clears the source cell and fills the target', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)

    const macro = makeMacro()
    c.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
    await c.next(isPatch)

    c.send({ type: 'move-macro', screenId: screen.id, from: { row: 0, column: 0 }, to: { row: 1, column: 2 } })
    const patch = await c.next(isPatch)
    const rows = patch.screens[screen.id].macroRows

    assert(rows[0].macrosIds[0] === '', 'source cell was not cleared')
    assert(rows[1].macrosIds[2] === macro.id, 'target cell was not filled')
  })

  await check('move-macro onto an occupied cell swaps the two macros', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)

    const a = makeMacro()
    const b = makeMacro()
    c.send({ type: 'upsert-macro', macro: a, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
    await c.next(isPatch)
    c.send({ type: 'upsert-macro', macro: b, placement: { screenId: screen.id, position: { row: 1, column: 2 } } })
    await c.next(isPatch)

    c.send({ type: 'move-macro', screenId: screen.id, from: { row: 0, column: 0 }, to: { row: 1, column: 2 } })
    const rows = (await c.next(isPatch)).screens[screen.id].macroRows

    assert(rows[0].macrosIds[0] === b.id, 'the displaced macro was not moved to the source cell')
    assert(rows[1].macrosIds[2] === a.id, 'the moved macro is not in the target cell')
  })

  /** A 2x3 screen with `macro` at 0,0, ready to resize. */
  const withMacroAtOrigin = async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)
    const macro = makeMacro()
    c.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
    await c.next(isPatch)
    return { c, screen, macro }
  }
  const at = (row, column) => ({ row, column })

  await check('resize-macro gives a macro a span, and 1x1 takes it away again', async () => {
    const { c, screen, macro } = await withMacroAtOrigin()
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 2, columns: 2 } })
    const grown = await c.next(isPatch)
    assert(grown.macros?.[macro.id]?.span?.rows === 2, 'the macro did not get its span')
    assert(grown.macros[macro.id].span.columns === 2, 'the span has the wrong columns')

    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 1, columns: 1 } })
    const shrunk = await c.next(isPatch)
    assert(!('span' in shrunk.macros[macro.id]), 'a one-cell macro should carry no span')
  })

  await check('resize-macro with an anchor grows a macro up and left', async () => {
    const { c, screen, macro } = await withMacroAtOrigin()
    c.send({ type: 'move-macro', screenId: screen.id, from: at(0, 0), to: at(1, 1) })
    await c.next(isPatch)
    c.send({
      type: 'resize-macro',
      screenId: screen.id,
      position: at(1, 1),
      anchor: at(0, 0),
      span: { rows: 2, columns: 2 },
    })
    const patch = await c.next(isPatch)
    const rows = patch.screens?.[screen.id]?.macroRows
    assert(rows?.[0]?.macrosIds[0] === macro.id, 'the macro did not move to its new top-left cell')
    assert(!rows[1].macrosIds[1], 'the old top-left cell still names the macro')
    assert(patch.macros[macro.id].span.rows === 2, 'the span was not applied')

    c.send({
      type: 'resize-macro',
      screenId: screen.id,
      position: at(0, 0),
      anchor: at(0, 1),
      span: { rows: 3, columns: 1 },
    })
    assert(isError(await c.next(isError)), 'an anchor that pushes the macro off the grid was accepted')
  })

  await check('resize-macro is refused where the macro would not fit', async () => {
    const { c, screen } = await withMacroAtOrigin()
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 3, columns: 1 } })
    assert(isError(await c.next(isError)), 'a span past the last row was accepted')

    const blocker = makeMacro()
    c.send({ type: 'upsert-macro', macro: blocker, placement: { screenId: screen.id, position: at(1, 1) } })
    await c.next(isPatch)
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 2, columns: 2 } })
    assert(isError(await c.next(isError)), 'a span over another macro was accepted')
  })

  await check('a cell covered by a larger macro cannot take a new macro', async () => {
    const { c, screen } = await withMacroAtOrigin()
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 2, columns: 2 } })
    await c.next(isPatch)
    c.send({ type: 'upsert-macro', macro: makeMacro(), placement: { screenId: screen.id, position: at(1, 1) } })
    assert(isError(await c.next(isError)), 'a macro was placed on a covered cell')
  })

  await check('editing a macro keeps its span', async () => {
    const { c, screen, macro } = await withMacroAtOrigin()
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 1, columns: 2 } })
    await c.next(isPatch)
    c.send({ type: 'upsert-macro', macro: { ...macro, name: 'Renamed' } })
    const patch = await c.next(isPatch)
    assert(patch.macros[macro.id].name === 'Renamed', 'the edit was not applied')
    assert(patch.macros[macro.id].span?.columns === 2, 'the edit dropped the span')
  })

  await check('a client cannot set a span through an upsert', async () => {
    const { c, macro } = await withMacroAtOrigin()
    c.send({ type: 'upsert-macro', macro: { ...macro, span: { rows: 9, columns: 9 } } })
    const patch = await c.next(isPatch)
    assert(!patch.macros[macro.id].span, 'an upsert set a span that never went through resize-macro')
  })

  await check('move-macro moves a large macro as a whole, and refuses a move that would overlap', async () => {
    const { c, screen, macro } = await withMacroAtOrigin()
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 2, columns: 1 } })
    await c.next(isPatch)

    c.send({ type: 'move-macro', screenId: screen.id, from: at(0, 0), to: at(0, 2) })
    const moved = (await c.next(isPatch)).screens[screen.id].macroRows
    assert(moved[0].macrosIds[2] === macro.id && moved[0].macrosIds[0] === '', 'the macro did not move')

    // A 2-row macro cannot be anchored on the last row.
    c.send({ type: 'move-macro', screenId: screen.id, from: at(0, 2), to: at(1, 1) })
    const refused = await c.next(isPatch)
    assert(!refused.screens, 'a move past the bottom edge was applied')
  })

  await check("move-macro swaps macros of different sizes when each fits the other's place", async () => {
    const { c, screen, macro } = await withMacroAtOrigin()
    const small = makeMacro()
    c.send({ type: 'upsert-macro', macro: small, placement: { screenId: screen.id, position: at(0, 2) } })
    await c.next(isPatch)
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(0, 0), span: { rows: 1, columns: 2 } })
    await c.next(isPatch)

    // The 1x2 macro shifts right over the small one, which takes the freed corner.
    c.send({ type: 'move-macro', screenId: screen.id, from: at(0, 0), to: at(0, 1) })
    const row = (await c.next(isPatch)).screens[screen.id].macroRows[0].macrosIds
    assert(row[1] === macro.id && row[0] === small.id && row[2] === '', `unexpected row ${JSON.stringify(row)}`)
  })

  await check('move-macro refuses a swap when the displaced macro would not fit', async () => {
    const { c, screen } = await withMacroAtOrigin()
    c.send({ type: 'move-macro', screenId: screen.id, from: at(0, 0), to: at(0, 1) })
    await c.next(isPatch)
    const wide = makeMacro()
    c.send({ type: 'upsert-macro', macro: wide, placement: { screenId: screen.id, position: at(1, 0) } })
    await c.next(isPatch)
    c.send({ type: 'resize-macro', screenId: screen.id, position: at(1, 0), span: { rows: 1, columns: 3 } })
    await c.next(isPatch)

    // Swapping would put the 1x3 macro at 0,1, running off the right edge.
    c.send({ type: 'move-macro', screenId: screen.id, from: at(0, 1), to: at(1, 1) })
    const refused = await c.next(isPatch)
    assert(!refused.screens, 'a swap that overflows the grid was applied')
  })

  await check('a cell naming a macro that no longer exists counts as empty', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    screen.macroRows[0].macrosIds[0] = uid('gone')
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)
    const macro = makeMacro()
    c.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
    const patch = await c.next((m) => isPatch(m) || isError(m))
    assert(patch.screens?.[screen.id]?.macroRows[0].macrosIds[0] === macro.id, 'the dangling cell refused a new macro')
  })

  await check('delete-screen cascades tombstones for its macros', async () => {
    const { c } = await connected()
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)

    const macro = makeMacro()
    c.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
    await c.next(isPatch)

    c.send({ type: 'delete-screen', screenId: screen.id })
    const patch = await c.next(isPatch)

    assert(patch.screens?.[screen.id] === null, 'the screen was not tombstoned')
    assert(patch.macros?.[macro.id] === null, 'the macro on the screen was not tombstoned')
  })

  await check('update-settings patches settings only', async () => {
    const { c } = await connected()
    c.send({ type: 'update-settings', settings: { swipeToChangeScreens: false } })
    const patch = await c.next(isPatch)

    assert(patch.settings?.swipeToChangeScreens === false, 'the setting did not come back')
    assert(!('macros' in patch) && !('screens' in patch), 'a settings change must not touch macros or screens')

    c.send({ type: 'update-settings', settings: { swipeToChangeScreens: true } })
    await c.next(isPatch)
  })

  /* -- isolated action routing --------------------------------------------- */
  section('Isolated action routing')

  await check('migration, routing errors, forwarding and catalog refresh', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-gateway-'))
    const legacy = { ...makeMacro('Legacy', 'legacy'), actionId: 'keyCombo' }
    // A remote only reaches macros that sit on a screen, so the legacy one is placed on one.
    const screen = makeScreen(1, 1, 'fixture-screen')
    screen.macroRows[0].macrosIds[0] = 'legacy'
    fs.writeFileSync(
      path.join(dir, 'state.json'),
      JSON.stringify({ macros: { legacy }, screens: { [screen.id]: screen }, settings: {} }),
    )
    // This fixture has no HTTP server to pair through, so its credentials are written down instead.
    const seeded = seedDevices(dir, {
      editor: { role: 'editor' },
      remote: { role: 'remote' },
      node: { role: 'action-server', nodeId: 'fixture' },
    })
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer()
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port
        server.close(() => resolve(port))
      })
    })
    // Windows can't spawn .bin shims.
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/master-server/protocol-fixture.ts'], {
      env: { ...process.env, MACROTOUCH_DATA_DIR: dir, WS_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const url = `ws://127.0.0.1:${port}`
    const local = []
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('isolated gateway did not start')), 5000)
        child.stdout.on('data', (chunk) => {
          if (chunk.toString().includes('WebSocket server started')) {
            clearTimeout(timer)
            resolve()
          }
        })
        child.once('exit', () => {
          clearTimeout(timer)
          reject(new Error('isolated gateway exited'))
        })
      })
      const editor = await open(url, { headers: { Cookie: seeded.editor.cookie } })
      local.push(editor)
      editor.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, role: 'editor' })
      const snapshot = await editor.next((m) => m.type === 'snapshot')
      assert(snapshot.state.macros.legacy.actionId === 'core-keyboard/keyCombo', 'legacy id was not migrated')
      await new Promise((resolve) => setTimeout(resolve, 100))
      assert(
        JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf-8')).macros.legacy.actionId ===
          'core-keyboard/keyCombo',
        'migration was not persisted',
      )
      const remote = await open(url, { headers: { Cookie: seeded.remote.cookie } })
      local.push(remote)
      remote.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, role: 'remote' })
      await remote.next((m) => m.type === 'snapshot')
      remote.send({ type: 'macro-trigger', requestId: 'offline', macroId: 'legacy' })
      const offline = await remote.next((m) => m.type === 'action-result')
      assert(
        offline.requestId === 'offline' && !offline.ok && offline.error.code === 'node-offline',
        'offline result incorrect',
      )

      const node = await open(url)
      local.push(node)
      const hello = (availability) => ({
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        role: 'action-server',
        secret: seeded.node.secret,
        nodeId: 'fixture',
        local: true,
        label: 'Fixture',
        platform: 'linux',
        catalog: {
          groups: [
            {
              id: 'core-keyboard',
              label: 'Keyboard',
              version: '1',
              actions: [{ actionId: 'core-keyboard/keyCombo', label: 'Key', actionFields: [], availability }],
            },
          ],
        },
      })
      node.send(hello('invalid'))
      const invalid = await node.next((m) => m.type === 'error')
      assert(invalid.error.code === 'invalid-message', 'malformed availability was accepted')
      for (const [status, code] of [
        ['unsupported-platform', 'unsupported-platform'],
        ['missing-dependency', 'action-unavailable'],
      ]) {
        node.send(hello({ status, message: status }))
        await editor.next(
          (m) => m.type === 'catalogs' && m.catalogs.fixture?.groups[0].actions[0].availability.status === status,
        )
        remote.send({ type: 'macro-trigger', requestId: status, macroId: 'legacy' })
        const result = await remote.next((m) => m.type === 'action-result' && m.requestId === status)
        assert(
          !result.ok && result.error.code === code && result.error.details.status === status,
          `wrong ${status} result`,
        )
        assert(!(await node.quiet()).some((m) => m.type === 'run-action'), `${status} was sent to node`)
      }
      for (const status of ['not-ready', 'not-configured']) {
        node.send(hello({ status, message: 'Wait' }))
        await editor.next(
          (m) => m.type === 'catalogs' && m.catalogs.fixture?.groups[0].actions[0].availability.status === status,
        )
        remote.send({ type: 'macro-trigger', requestId: status, macroId: 'legacy' })
        const run = await node.next((m) => m.type === 'run-action')
        const response = {
          type: 'action-result',
          requestId: run.requestId,
          ok: false,
          error: { code: 'plugin-error', message: 'failed' },
        }
        node.send(response)
        const result = await remote.next((m) => m.type === 'action-result' && m.requestId === status)
        assert(
          JSON.stringify(result) === JSON.stringify({ ...response, requestId: status }),
          'node result changed or was not forwarded',
        )
      }
      const second = await open(url, { headers: { Cookie: seeded.remote.cookie } })
      local.push(second)
      second.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, role: 'remote' })
      await second.next((m) => m.type === 'snapshot')
      remote.send({ type: 'macro-trigger', requestId: 'shared', macroId: 'legacy' })
      second.send({ type: 'macro-trigger', requestId: 'shared', macroId: 'legacy' })
      const firstRun = await node.next((m) => m.type === 'run-action')
      const secondRun = await node.next((m) => m.type === 'run-action')
      assert(firstRun.requestId !== secondRun.requestId, 'routed request ids collided')
      node.send({ type: 'action-result', requestId: firstRun.requestId, ok: true })
      node.send({ type: 'action-result', requestId: secondRun.requestId, ok: true })
      assert((await remote.next((m) => m.type === 'action-result')).requestId === 'shared', 'first id changed')
      assert((await second.next((m) => m.type === 'action-result')).requestId === 'shared', 'second id changed')
    } finally {
      for (const c of local) c.close()
      child.kill('SIGTERM')
      await new Promise((resolve) => child.once('exit', resolve))
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  await check('in-flight caps apply across request types and recover on result and disconnect', async () => {
    const nodeId = uid('cap-node')
    const { c: node } = await startNode({
      nodeId,
      label: 'Cap',
      catalog: {
        groups: [{ id: 'g', label: 'G', actions: [{ actionId: 'cap/action', label: 'Cap', actionFields: [] }] }],
      },
    })
    await node.next((m) => m.type === 'plugin-sync')
    const editors = []
    for (let i = 0; i < 5; i++) editors.push((await connected()).c)
    const macro = { ...makeMacro(), nodeId, actionId: 'cap/action' }
    editors[0].send({ type: 'upsert-macro', macro })
    await editors[0].next((m) => isPatch(m) && m.macros?.[macro.id])
    const option = (client, id) =>
      client.send({ type: 'list-options', requestId: id, nodeId, actionId: 'cap/action', field: 'x' })
    for (let i = 0; i < 32; i++) option(editors[0], `a${i}`)
    const runs = []
    for (let i = 0; i < 32; i++) runs.push(await node.next((m) => m.type === 'list-options'))
    editors[0].send({ type: 'macro-trigger', requestId: 'over-client', macroId: macro.id })
    const assertCap = (r) =>
      assert(
        !r.ok && r.error.code === 'action-failed' && r.error.message === 'Too many requests in flight',
        'wrong cap response',
      )
    assertCap(await editors[0].next((m) => m.type === 'action-result' && m.requestId === 'over-client'))
    node.send({ type: 'action-result', requestId: runs[0].requestId, ok: true })
    await editors[0].next((m) => m.type === 'action-result' && m.requestId === 'a0')
    editors[0].send({ type: 'macro-trigger', requestId: 'recovered', macroId: macro.id })
    await node.next((m) => m.type === 'run-action')
    for (let j = 1; j <= 3; j++) for (let i = 0; i < 32; i++) option(editors[j], `b${j}-${i}`)
    for (let i = 0; i < 96; i++) await node.next((m) => m.type === 'list-options')
    option(editors[4], 'over-node')
    assertCap(await editors[4].next((m) => m.type === 'action-result' && m.requestId === 'over-node'))
    editors[1].close()
    await editors[1].waitClose()
    option(editors[4], 'after-disconnect')
    await node.next((m) => m.type === 'list-options')
    node.close()
  })

  /* -- action routing ------------------------------------------------------ */
  section('Action routing')

  await check('macro-trigger runs the action in the action server', async () => {
    // The server under test launches its own local action server, which gets
    // the trigger. The harness shares its machine, so the effect is a file.
    // The space forces a quoted argument.
    const marker = path.join(os.tmpdir(), `mt protocol-check-${Date.now()}`)
    const { c: editor } = await connected('editor')
    const macro = {
      ...makeMacro('Harness shell command'),
      actionId: 'core-system/shellCommand',
      // cmd.exe has no `touch`.
      parameters: { command: process.platform === 'win32' ? `type nul > "${marker}"` : `touch "${marker}"` },
    }
    await placeMacro(editor, macro)

    const { c: remote } = await connected('remote')
    remote.send({ type: 'macro-trigger', requestId: uid('request'), macroId: macro.id })

    const deadline = Date.now() + TIMEOUT
    while (!fs.existsSync(marker) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
    const ran = fs.existsSync(marker)
    fs.rmSync(marker, { force: true })
    assert(ran, 'the action server did not run the shell command (is it connected to the master?)')
  })

  await check('Open URL refuses non-web URLs', async () => {
    const { c: editor } = await connected('editor')
    const macro = {
      ...makeMacro('Harness open URL'),
      actionId: 'core-system/openUrl',
      parameters: { url: 'file:///etc/passwd' },
    }
    await placeMacro(editor, macro)

    const { c: remote } = await connected('remote')
    const requestId = uid('request')
    remote.send({ type: 'macro-trigger', requestId, macroId: macro.id })
    const result = await remote.next((m) => m.type === 'action-result' && m.requestId === requestId)
    assert(!result.ok, 'a file: URL was opened')
    assert(/http/.test(result.error?.message ?? ''), `unexpected error: ${JSON.stringify(result.error)}`)
  })

  await check('Open URL checks every URL before opening any', async () => {
    const { c: editor } = await connected('editor')
    const macro = {
      ...makeMacro('Harness open URL list'),
      actionId: 'core-system/openUrl',
      parameters: { url: 'example.com, file:///etc/passwd' },
    }
    await placeMacro(editor, macro)

    const { c: remote } = await connected('remote')
    const requestId = uid('request')
    remote.send({ type: 'macro-trigger', requestId, macroId: macro.id })
    const result = await remote.next((m) => m.type === 'action-result' && m.requestId === requestId)
    assert(!result.ok, 'a list with a file: URL was opened')
    assert(/file:/.test(result.error?.message ?? ''), `error does not name the bad URL: ${JSON.stringify(result.error)}`)
  })

  await check('an oversized row is clamped to the declared columns (SC-06)', async () => {
    const { c } = await connected()
    const screen = makeScreen(1, 3)
    screen.macroRows = [{ macrosIds: ['a', 'b', 'c', 'd', 'e', 'f'] }]
    c.send({ type: 'upsert-screen', screen })
    const patch = await c.next(isPatch)

    const row = patch.screens[screen.id].macroRows[0]
    assert(row.macrosIds.length === 3, `expected 3 columns after clamping, got ${row.macrosIds.length}`)
  })

  await check('a short screen is padded up to its declared rows', async () => {
    const { c } = await connected()
    const screen = makeScreen(3, 2)
    screen.macroRows = [{ macrosIds: ['', ''] }]
    c.send({ type: 'upsert-screen', screen })
    const patch = await c.next(isPatch)

    const rows = patch.screens[screen.id].macroRows
    assert(rows.length === 3, `expected 3 rows after padding, got ${rows.length}`)
  })

  /* -- errors -------------------------------------------------------------- */
  section('Live action state')

  await check('a viewed stateful macro is watched, reported to remotes, and unwatched', async () => {
    // A fake node with a uniquely named toggle action, so the real action
    // server never claims it.
    const actionId = uid('harnessToggle')
    const stateNodeId = uid('node')
    const { c: node } = await startNode({
      nodeId: stateNodeId,
      label: 'Harness state node',
      catalog: {
        groups: [
          {
            id: 'g',
            label: 'G',
            actions: [
              {
                actionId,
                label: 'T',
                actionFields: [],
                states: [{ kind: 'toggle' }],
              },
            ],
          },
        ],
      },
    })

    const { c: editor } = await connected('editor')
    const screen = makeScreen(1, 1)
    editor.send({ type: 'upsert-screen', screen })
    await editor.next(isPatch)
    const macro = {
      ...makeMacro('Harness toggle'),
      actionId,
      nodeId: stateNodeId,
      parameters: {},
    }
    editor.send({
      type: 'upsert-macro',
      macro,
      placement: { screenId: screen.id, position: { row: 0, column: 0 } },
    })
    await editor.next(isPatch)

    const { c: remote } = await connected('remote')
    remote.send({ type: 'view-screen', screenId: screen.id })
    const watch = await node.next((m) => m.type === 'watch-actions' && m.actions.length > 0)
    assert(watch.actions[0].actionId === actionId, `expected ${actionId} watched, got ${JSON.stringify(watch.actions)}`)
    const key = watch.actions[0].key

    node.send({
      type: 'action-state',
      states: [{ key, nodeId: 'n', value: true, updatedAt: Date.now() }],
    })
    const state = await remote.next((m) => m.type === 'action-state')
    assert(state.states[0].key === key && state.states[0].value === true, 'the reading did not reach the remote')

    const { snapshot: late } = await connected('remote')
    assert(late.actionState?.[key]?.value === true, 'a later remote snapshot is missing the cached reading')

    remote.send({ type: 'view-screen', screenId: null })
    const unwatch = await node.next((m) => m.type === 'watch-actions')
    assert(unwatch.actions.length === 0, `expected an empty watch list, got ${JSON.stringify(unwatch.actions)}`)
    node.close()
  })

  section('Errors')

  await check('malformed JSON is rejected and the socket stays open', async () => {
    const { c } = await connected()
    c.raw('this is not json')
    const msg = await c.next(isError)
    assert(msg.error.code === 'invalid-message', `expected invalid-message, got ${msg.error.code}`)

    // The connection must still be usable afterwards.
    const screen = makeScreen()
    c.send({ type: 'upsert-screen', screen })
    const patch = await c.next(isPatch)
    assert(patch.screens?.[screen.id], 'the socket stopped working after a malformed message')
    assert(!c.closed, 'the socket was closed by a malformed message')
  })

  await check('a bad command shape names the missing field', async () => {
    const { c } = await connected()
    c.send({ type: 'upsert-macro' })
    const msg = await c.next(isError)
    assert(msg.error.code === 'invalid-message', `expected invalid-message, got ${msg.error.code}`)
    assert(/macro/i.test(msg.error.message), `expected the message to name the field, got "${msg.error.message}"`)
  })

  await check('an unknown message type is rejected', async () => {
    const { c } = await connected()
    c.send({ type: 'teleport-macro', macroId: 'x' })
    const msg = await c.next(isError)
    assert(msg.error.code === 'invalid-message', `expected invalid-message, got ${msg.error.code}`)
  })

  await check('a command naming a missing screen returns unknown-screen', async () => {
    const { c } = await connected()
    c.send({ type: 'delete-macro', screenId: 'no-such-screen', position: { row: 0, column: 0 } })
    const msg = await c.next(isError)
    assert(msg.error.code === 'unknown-screen', `expected unknown-screen, got ${msg.error.code}`)
  })

  await check('a position outside the screen is rejected', async () => {
    const { c } = await connected()
    const screen = makeScreen(2, 3)
    c.send({ type: 'upsert-screen', screen })
    await c.next(isPatch)

    c.send({ type: 'delete-macro', screenId: screen.id, position: { row: 9, column: 9 } })
    const msg = await c.next(isError)
    assert(msg.error.code === 'invalid-message', `expected invalid-message, got ${msg.error.code}`)
  })

  /* -- sync ---------------------------------------------------------------- */
  section('Sync')

  await check('a patch reaches every client, the sender included (SY-02)', async () => {
    const { c: a } = await connected()
    const { c: b } = await connected()

    const screen = makeScreen()
    a.send({ type: 'upsert-screen', screen })

    const toSender = await a.next(isPatch)
    const toOther = await b.next(isPatch)

    assert(toSender.screens?.[screen.id], 'the sender did not receive its own patch')
    assert(toOther.screens?.[screen.id], 'the other client did not receive the patch')
  })

  await check('concurrent edits to different macros both survive (SY-06)', async () => {
    const { c: a } = await connected()
    const { c: b } = await connected()

    const macroA = makeMacro('From A')
    const macroB = makeMacro('From B')

    // Both sent before either has seen the other's patch — the race that lost
    // an edit on master, where each client sent the whole state map.
    a.send({ type: 'upsert-macro', macro: macroA })
    b.send({ type: 'upsert-macro', macro: macroB })

    await a.next((m) => isPatch(m) && !!m.macros?.[macroA.id])
    await a.next((m) => isPatch(m) && !!m.macros?.[macroB.id])

    // Confirm against a fresh snapshot rather than the patches alone.
    const { snapshot } = await connected()
    assert(snapshot.state.macros[macroA.id], "A's macro was lost")
    assert(snapshot.state.macros[macroB.id], "B's macro was lost")
    assert(snapshot.state.macros[macroA.id].name === 'From A', "A's macro was overwritten")
    assert(snapshot.state.macros[macroB.id].name === 'From B', "B's macro was overwritten")
  })

  /* -- pairing and devices ------------------------------------------------- */
  section('Pairing and devices')

  const host = new URL(WS_URL).hostname
  /** Waits until `socket` is closed by the master and has been sent no state. */
  const refusedAndClosed = async (c) => {
    await c.waitClose()
    assert(!(await c.quiet(100)).some((m) => m.type === 'snapshot'), 'a refused client was sent a snapshot')
  }

  // A ticket and an enrollment token are made now so they can age out while the
  // rest of the section runs. The two checks at the end collect the verdict.
  const expiry = {}
  let expirySkip = null
  try {
    if (TICKET_TTL <= SHORT) {
      const flow = await requestPairing('remote', 'Ticket expiry')
      try {
        const { answer } = await confirmPairing(flow)
        flow.requester.send({ type: 'pair-answer', requestId: flow.prompt.requestId, choice: answer })
        const ticket = (await flow.requester.next((m) => m.type === 'pair-result')).ticket
        expiry.ticket = sleep(TICKET_TTL + 300).then(() => completeTicket(ticket))
      } finally {
        await closePairing(flow.editor, flow.requester)
      }
    }
    if (ENROLL_TTL <= SHORT) {
      const token = await mintToken('Token expiry')
      expiry.enroll = sleep(ENROLL_TTL + 300).then(() => enroll(token.token, uid('node')))
    }
  } catch (err) {
    expirySkip = `the probe could not be set up: ${err.message}`
  }
  for (const probe of Object.values(expiry)) probe.catch(() => {})

  /* claim and the websocket gate */

  await check('after the claim, claim is refused and bootstrap.json is gone', async () => {
    assert(!fs.existsSync(BOOTSTRAP_FILE), 'bootstrap.json is still on disk')
    const c = await connect()
    c.send({ type: 'claim', code: setupCode })
    assert((await c.next(isError)).error.code === 'bad-code', 'a claim after the install was claimed was not refused')
    const s = await session()
    assert(s.claimed === true && s.claimOpen === false, `unexpected session ${JSON.stringify(s)}`)
  })

  await check('hello with no cookie is refused with not-paired and the socket closes, for each browser role', async () => {
    for (const role of ['editor', 'remote']) {
      const { c, first } = await tryHello(null, role)
      assert(errorCode(first) === 'not-paired', `${role}: expected not-paired, got ${errorCode(first)}`)
      await refusedAndClosed(c)
    }
  })

  await check('a cookie that names no device is refused the same way', async () => {
    for (const role of ['editor', 'remote']) {
      const { c, first } = await tryHello('mt_device=not-a-real-secret', role)
      assert(errorCode(first) === 'not-paired', `${role}: expected not-paired, got ${errorCode(first)}`)
      await refusedAndClosed(c)
    }
  })

  await check('a forwarded address grants nothing on the websocket', async () => {
    const { c, first } = await tryHello(null, 'editor', { headers: { 'x-forwarded-for': '127.0.0.1' } })
    assert(errorCode(first) === 'not-paired', `expected not-paired, got ${errorCode(first)}`)
    await refusedAndClosed(c)
  })

  await check('an Origin with a foreign hostname is refused with bad-origin; the same hostname on another port is not', async () => {
    for (const origin of ['http://evil.example', `http://${host}.evil.example`]) {
      const c = await connect(WS_URL, { headers: { Cookie: cookies.editor, Origin: origin } })
      assert((await c.next(isError)).error.code === 'bad-origin', `${origin} was not refused with bad-origin`)
      await c.waitClose()
    }
    const { first } = await tryHello(cookies.editor, 'editor', { headers: { Origin: `http://${host}:9` } })
    assert(first.type === 'snapshot', `a matching hostname on another port got ${errorCode(first)}`)
  })

  await check('a remote cookie cannot say hello as editor, and an editor cookie can say hello as remote', async () => {
    const refused = await tryHello(cookies.remote, 'editor')
    assert(errorCode(refused.first) === 'wrong-role', `expected wrong-role, got ${errorCode(refused.first)}`)
    await refusedAndClosed(refused.c)
    const accepted = await tryHello(cookies.editor, 'remote')
    assert(accepted.first.type === 'snapshot', `an editor as remote got ${errorCode(accepted.first)}`)
    assert(accepted.first.device.role === 'editor', 'the snapshot names the wrong device')
  })

  await check('an action-server secret needs its own nodeId, and no other credential counts as one', async () => {
    const cred = await enrollNode()
    const asHello = async (hello) => {
      const c = await connect()
      c.send(hello)
      return { c, first: await c.next((m) => m.type === 'plugin-sync' || isError(m)) }
    }
    assert((await asHello(nodeHello(cred))).first.type === 'plugin-sync', 'the enrolled action server was refused')
    const other = await asHello(nodeHello({ ...cred, nodeId: uid('other') }))
    assert(errorCode(other.first) === 'wrong-role', `a wrong nodeId got ${errorCode(other.first)}`)
    await other.c.waitClose()
    const editorSecret = await asHello(nodeHello({ ...cred, secret: secretOf(cookies.editor) }))
    assert(errorCode(editorSecret.first) === 'wrong-role', `an editor secret as action server got ${errorCode(editorSecret.first)}`)
    const bogus = await asHello(nodeHello({ ...cred, secret: 'nope' }))
    assert(errorCode(bogus.first) === 'not-paired', `a bogus secret got ${errorCode(bogus.first)}`)
    for (const role of ['editor', 'remote']) {
      const { first } = await tryHello(`mt_device=${cred.secret}`, role)
      assert(errorCode(first) === 'wrong-role', `an action-server secret as a ${role} cookie got ${errorCode(first)}`)
    }
  })

  /* pairing */

  await check('pair-request with no heartbeat is refused with pairing-closed', async () => {
    assert(!(await session()).pairingMode, 'pairing mode is on with no editor heartbeating')
    const c = await connect()
    c.send({ type: 'pair-request', role: 'remote', label: 'Too early' })
    const msg = await c.next(isError)
    assert(msg.error.code === 'pairing-closed', `expected pairing-closed, got ${msg.error.code}`)
  })

  await check('after a heartbeat a request is pending and only the heartbeating editor is prompted; a second is busy', async () => {
    const { c: idle } = await connected('editor')
    const flow = await requestPairing('remote', 'First request')
    try {
      assert(flow.prompt.role === 'remote' && flow.prompt.label === 'First request', JSON.stringify(flow.prompt))
      assert(flow.prompt.ip && typeof flow.prompt.userAgent === 'string', 'the prompt carries no address or user agent')
      assert(flow.prompt.expiresAt === flow.pending.expiresAt && flow.pending.expiresAt > Date.now(), 'bad expiry')
      const second = await connect()
      second.send({ type: 'pair-request', role: 'remote', label: 'Second request' })
      assert((await second.next(isError)).error.code === 'pairing-busy', 'a second request was not busy')
      assert(!(await idle.quiet(200)).some((m) => m.type === 'pair-prompt'), 'an editor that is not heartbeating was prompted')
    } finally {
      await closePairing(flow.editor, flow.requester)
    }
  })

  await check('a rejected request ends with pair-failed, and editors are told it closed', async () => {
    const flow = await requestPairing('remote', 'Rejected')
    try {
      flow.editor.send({ type: 'pair-decision', requestId: flow.prompt.requestId, accept: false })
      const result = await flow.requester.next((m) => m.type === 'pair-result')
      assert(result.ok === false && !result.ticket, 'a rejection produced a ticket')
      assert((await flow.requester.next(isError)).error.code === 'pair-failed', 'expected pair-failed')
      const closed = await flow.editor.next((m) => m.type === 'pair-closed' && m.requestId === flow.prompt.requestId)
      assert(closed.outcome === 'rejected', `outcome was ${closed.outcome}`)
    } finally {
      await closePairing(flow.editor, flow.requester)
    }
  })

  await check('a wrong number fails the request, and there is no second attempt', async () => {
    const flow = await requestPairing('remote', 'Wrong number')
    try {
      const { answer, choices } = await confirmPairing(flow)
      const wrong = choices.find((n) => n !== answer)
      flow.requester.send({ type: 'pair-answer', requestId: flow.prompt.requestId, choice: wrong })
      const result = await flow.requester.next((m) => m.type === 'pair-result')
      assert(result.ok === false && !result.ticket, 'a wrong number produced a ticket')
      assert((await flow.requester.next(isError)).error.code === 'pair-failed', 'expected pair-failed')
      const closed = await flow.editor.next((m) => m.type === 'pair-closed' && m.requestId === flow.prompt.requestId)
      assert(closed.outcome === 'failed', `outcome was ${closed.outcome}`)
      flow.requester.send({ type: 'pair-answer', requestId: flow.prompt.requestId, choice: answer })
      assert((await flow.requester.next(isError)).error.code === 'pair-failed', 'a second attempt was not refused')
      assert(!(await flow.requester.quiet(150)).some((m) => m.type === 'pair-result' && m.ok), 'a second attempt paired')
    } finally {
      await closePairing(flow.editor, flow.requester)
    }
  })

  await check('the right number gives a working cookie, and its ticket cannot be completed twice', async () => {
    const flow = await requestPairing('remote', 'Ticket test')
    try {
      const { answer } = await confirmPairing(flow)
      // Only the socket that asked may answer.
      const thief = await connect()
      thief.send({ type: 'pair-answer', requestId: flow.prompt.requestId, choice: answer })
      assert((await thief.next(isError)).error.code === 'pair-failed', 'another socket answered for the requester')
      flow.requester.send({ type: 'pair-answer', requestId: flow.prompt.requestId, choice: answer })
      const result = await flow.requester.next((m) => m.type === 'pair-result')
      assert(result.ok && result.ticket, 'the right number did not give a ticket')
      const closed = await flow.editor.next((m) => m.type === 'pair-closed' && m.requestId === flow.prompt.requestId)
      assert(closed.outcome === 'paired', `outcome was ${closed.outcome}`)

      const done = await completeTicket(result.ticket)
      assert(done.status === 200 && done.cookie, `complete returned ${done.status}`)
      assert(done.device.role === 'remote' && done.device.name === 'Ticket test', JSON.stringify(done.device))
      const { first } = await tryHello(done.cookie, 'remote')
      assert(first.type === 'snapshot' && first.device.id === done.device.id, 'the new cookie does not work')

      const again = await completeTicket(result.ticket)
      assert(again.status === 401 && !again.setCookie, `a used ticket returned ${again.status}`)
      assert((await completeTicket('not-a-ticket')).status === 401, 'a made-up ticket was accepted')
    } finally {
      await closePairing(flow.editor, flow.requester)
    }
  })

  await check('a requester that disconnects frees the slot, and editors are told it was cancelled', async () => {
    const flow = await requestPairing('remote', 'Walks away')
    try {
      flow.requester.close()
      const closed = await flow.editor.next((m) => m.type === 'pair-closed' && m.requestId === flow.prompt.requestId)
      assert(closed.outcome === 'cancelled', `outcome was ${closed.outcome}`)
      const next = await connect()
      next.send({ type: 'pair-request', role: 'remote', label: 'Next' })
      assert((await next.next((m) => m.type === 'pair-pending' || isError(m))).type === 'pair-pending', 'the slot is still taken')
      next.close()
    } finally {
      await closePairing(flow.editor, flow.requester)
    }
  })

  if (REQUEST_TTL > SHORT) {
    skip('an unanswered request expires with pair-expired', `needs MACROTOUCH_PAIR_REQUEST_TTL_MS <= ${SHORT} on both sides`)
  } else {
    await check('an unanswered request expires with pair-expired', async () => {
      const flow = await requestPairing('remote', 'Expires')
      // The editor keeps heartbeating, or it would stop hearing about the request.
      const beat = setInterval(() => flow.editor.send({ type: 'pair-heartbeat' }), Math.max(100, HEARTBEAT_TTL / 3))
      try {
        const wait = REQUEST_TTL + 2000
        assert((await flow.requester.next(isError, wait)).error.code === 'pair-expired', 'expected pair-expired')
        const result = await flow.requester.next((m) => m.type === 'pair-result')
        assert(result.ok === false, 'an expired request paired')
        const closed = await flow.editor.next((m) => m.type === 'pair-closed' && m.requestId === flow.prompt.requestId)
        assert(closed.outcome === 'expired', `outcome was ${closed.outcome}`)
        const next = await connect()
        next.send({ type: 'pair-request', role: 'remote', label: 'After expiry' })
        assert((await next.next((m) => m.type === 'pair-pending' || isError(m))).type === 'pair-pending', 'the slot is still taken')
        next.close()
      } finally {
        clearInterval(beat)
        await closePairing(flow.editor, flow.requester)
      }
    })
  }

  if (HEARTBEAT_TTL > SHORT) {
    skip('pairing mode turns off when heartbeats stop, and the next heartbeat starts a new window', `needs MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS <= ${SHORT}`)
  } else {
    await check('pairing mode turns off when heartbeats stop, and the next heartbeat starts a new window', async () => {
      const { c: editor } = await connected('editor')
      await editor.next((m) => m.type === 'pairing-mode')
      try {
        editor.send({ type: 'pair-heartbeat' })
        const on = await editor.next((m) => m.type === 'pairing-mode' && m.on)
        assert(on.capped === false && on.expiresAt > Date.now(), `bad mode ${JSON.stringify(on)}`)
        const off = await editor.next((m) => m.type === 'pairing-mode' && !m.on, HEARTBEAT_TTL + 2000)
        assert(off.capped === false, 'a lapse was reported as the cap')
        editor.send({ type: 'pair-heartbeat' })
        const again = await editor.next((m) => m.type === 'pairing-mode' && m.on)
        assert(again.expiresAt > on.expiresAt, 'the second window did not start fresh')
      } finally {
        await closePairing(editor)
      }
    })
  }

  if (CAP > 15000 || HEARTBEAT_TTL > SHORT) {
    skip('the cap ends pairing mode with capped: true until resume-pairing', 'needs MACROTOUCH_PAIRING_CAP_MS <= 15000 and a short heartbeat TTL')
  } else {
    await check('the cap ends pairing mode with capped: true until resume-pairing', async () => {
      const { c: editor } = await connected('editor')
      await editor.next((m) => m.type === 'pairing-mode')
      const beat = setInterval(() => editor.send({ type: 'pair-heartbeat' }), Math.max(100, HEARTBEAT_TTL / 3))
      try {
        editor.send({ type: 'pair-heartbeat' })
        const on = await editor.next((m) => m.type === 'pairing-mode' && m.on)
        assert(on.expiresAt - Date.now() <= CAP + 500, 'the window is longer than the cap')
        const capped = await editor.next((m) => m.type === 'pairing-mode' && !m.on, CAP + 3000)
        assert(capped.capped === true, 'the cap was not reported as capped')
        // Heartbeats are still arriving, and must not turn it back on.
        await sleep(HEARTBEAT_TTL)
        assert(!(await session()).pairingMode, 'a heartbeat re-enabled pairing after the cap')
        const requester = await connect()
        requester.send({ type: 'pair-request', role: 'remote', label: 'After the cap' })
        assert((await requester.next(isError)).error.code === 'pairing-closed', 'a request was accepted after the cap')
        editor.send({ type: 'resume-pairing' })
        const back = await editor.next((m) => m.type === 'pairing-mode' && m.on)
        assert(back.capped === false, 'resume did not clear the cap')
        assert((await session()).pairingMode, 'pairing is off after resume-pairing')
      } finally {
        clearInterval(beat)
        await closePairing(editor)
      }
    })
  }

  /* enrollment */

  await check('an enrollment token is one-time, and unknown tokens fail with pair-failed', async () => {
    const token = await mintToken('Token test')
    assert(token.token && token.expiresAt > Date.now(), 'no token or expiry')
    assert(token.expiresAt <= Date.now() + ENROLL_TTL + 1000, 'the token lives longer than its TTL')
    const nodeId = uid('node')
    const first = await enroll(token.token, nodeId, 'Token test')
    assert(first.type === 'enrolled' && first.secret && first.deviceId, `first use answered ${errorCode(first)}`)
    const second = await enroll(token.token, uid('node'))
    assert(errorCode(second) === 'pair-failed', `a used token answered ${errorCode(second)}`)
    assert(errorCode(await enroll('not-a-token', uid('node'))) === 'pair-failed', 'an unknown token was accepted')
    const c = await connect()
    c.send(nodeHello({ nodeId, label: 'Token test', secret: first.secret }))
    assert((await c.next((m) => m.type === 'plugin-sync' || isError(m))).type === 'plugin-sync', 'the new secret was refused')
  })

  if (!expiry.ticket) {
    skip('a ticket expires', expirySkip ?? `needs MACROTOUCH_TICKET_TTL_MS <= ${SHORT} on both sides`)
  } else {
    await check('a ticket expires', async () => {
      const late = await expiry.ticket
      assert(late.status === 401 && !late.setCookie, `an expired ticket returned ${late.status}`)
    })
  }

  if (!expiry.enroll) {
    skip('an enrollment token expires', expirySkip ?? `needs MACROTOUCH_ENROLL_TTL_MS <= ${SHORT} on both sides`)
  } else {
    await check('an enrollment token expires', async () => {
      const late = await expiry.enroll
      assert(errorCode(late) === 'pair-failed', `an expired token answered ${errorCode(late)}`)
    })
  }

  /* devices */

  await check('editors get the device list in the snapshot and again on every change, without secrets', async () => {
    const { c: editor, snapshot } = await connected('editor')
    assert(snapshot.device?.id === ctx.editorDevice.id && snapshot.device.role === 'editor', 'the snapshot names the wrong device')
    const mine = snapshot.devices?.find((d) => d.id === ctx.editorDevice.id)
    assert(mine?.online === true, 'the editor does not see itself online')
    assert(snapshot.devices.some((d) => d.id === ctx.remoteDevice.id), 'the paired remote is not listed')
    for (const d of snapshot.devices) assert(!('secretHash' in d) && !('secret' in d), 'a secret reached an editor')
    const added = await pairDevice('remote', 'Devices test')
    const list = await editor.next((m) => m.type === 'devices' && m.devices.some((d) => d.id === added.device.id))
    const entry = list.devices.find((d) => d.id === added.device.id)
    assert(entry.name === 'Devices test' && entry.role === 'remote' && entry.online === false, JSON.stringify(entry))
  })

  await check('a remote is sent its own device and no device list', async () => {
    const { snapshot } = await connected('remote')
    assert(snapshot.device?.id === ctx.remoteDevice.id && snapshot.device.role === 'remote', 'wrong device record')
    assert(!('devices' in snapshot), 'a remote was sent the device list')
    assert(!('catalogs' in snapshot) && !('nodes' in snapshot), 'a remote was sent editor-only fields')
  })

  await check('hello and close stamp lastSeenAt and lastAddress, and online follows the connection', async () => {
    const target = await pairDevice('remote', 'Seen')
    const { c: editor, snapshot } = await connected('editor')
    const before = snapshot.devices.find((d) => d.id === target.device.id)
    assert(before && !before.lastSeenAt && before.online === false, `unexpected record ${JSON.stringify(before)}`)
    const { c: remote } = await connected('remote', target.cookie)
    const online = await editor.next((m) => m.type === 'devices' && m.devices.find((d) => d.id === target.device.id)?.online)
    const seen = online.devices.find((d) => d.id === target.device.id)
    assert(seen.lastSeenAt && seen.lastAddress, 'hello did not record when and where')
    remote.close()
    await editor.next((m) => m.type === 'devices' && m.devices.find((d) => d.id === target.device.id)?.online === false)
  })

  await check('update-device renames a device and merges its settings, and the target is told', async () => {
    const target = await pairDevice('remote', 'Rename me')
    const { c: remote } = await connected('remote', target.cookie)
    const { c: editor } = await connected('editor')
    const id = target.device.id
    editor.send({ type: 'update-device', id, name: 'Renamed', settings: { keepAwake: true, orientation: 'landscape' } })
    const update = await remote.next((m) => m.type === 'device-update' && m.device.name === 'Renamed')
    assert(update.device.id === id && update.device.settings.keepAwake === true, JSON.stringify(update.device))
    await editor.next((m) => m.type === 'devices' && m.devices.find((d) => d.id === id)?.name === 'Renamed')
    editor.send({ type: 'update-device', id, settings: { keepAwake: null } })
    const cleared = await remote.next(
      (m) =>
        m.type === 'device-update' &&
        m.device.name === 'Renamed' &&
        m.device.settings.orientation === 'landscape' &&
        !('keepAwake' in m.device.settings),
    )
    assert(cleared.device.id === id, 'wrong device')
    editor.send({ type: 'update-device', id, settings: { orientation: 'sideways' } })
    assert((await editor.next(isError)).error.code === 'invalid-message', 'a bad setting was accepted')
  })

  await check('revoke-device closes the target with revoked, and its credential is then not-paired', async () => {
    const baked = '/macro-images/baked/00000000-0000-4000-8000-000000000000-abcd1234.webp'
    const { c: editor } = await connected('editor')
    for (const role of ['remote', 'editor', 'action-server']) {
      let target
      let live
      if (role === 'action-server') {
        const node = await startNode({ label: 'Revoke me' })
        await node.c.next((m) => m.type === 'plugin-sync')
        target = { device: { id: node.cred.deviceId }, hello: node.hello }
        live = [node.c]
      } else {
        const paired = await pairDevice(role, 'Revoke me')
        target = paired
        // Two sockets on the same credential: both must go.
        live = [(await connected(role, paired.cookie)).c, (await connected(role, paired.cookie)).c]
        assert((await get(baked, { cookie: paired.cookie })).status !== 401, `${role} was refused before the revoke`)
      }
      editor.send({ type: 'revoke-device', id: target.device.id })
      for (const s of live) {
        const msg = await s.next(isError)
        assert(msg.error.code === 'revoked', `${role}: expected revoked, got ${msg.error.code}`)
        await s.waitClose()
      }
      await editor.next((m) => m.type === 'devices' && !m.devices.some((d) => d.id === target.device.id))
      if (role === 'action-server') {
        const c = await connect()
        c.send(target.hello)
        assert(errorCode(await c.next(isError)) === 'not-paired', 'a revoked action server was let back in')
      } else {
        const again = await tryHello(target.cookie, role)
        assert(errorCode(again.first) === 'not-paired', `${role}: a revoked cookie got ${errorCode(again.first)}`)
        assert((await session(target.cookie)).device === null, `${role}: the session still knows the device`)
        assert((await get(baked, { cookie: target.cookie })).status === 401, `${role}: a revoked cookie still reads images`)
        assert((await get('/editor', { cookie: target.cookie })).status === 302, `${role}: a revoked cookie still opens the editor`)
      }
      assert(!readDevicesFile().includes(target.device.id), `${role}: devices.json still holds the record`)
    }
  })

  await check('an action server cannot send editor or state messages, quit included', async () => {
    const { c } = await startNode({ label: 'Chatty' })
    await c.next((m) => m.type === 'plugin-sync')
    for (const msg of [{ type: 'upsert-macro', macro: makeMacro() }, { type: 'quit' }, { type: 'pair-heartbeat' }]) {
      c.send(msg)
      assert((await c.next(isError)).error.code === 'invalid-message', `${msg.type} from an action server was not refused`)
    }
    assert((await connected()).snapshot.type === 'snapshot', 'the master stopped answering')
  })

  /* remote limits */

  await check('a remote cannot send state, plugin, device or pairing messages, or quit', async () => {
    const victim = await pairDevice('remote', 'Victim')
    const macro = makeMacro('Remote tried this')
    const { c } = await connected('remote')
    const refused = [
      { type: 'upsert-macro', macro },
      { type: 'delete-macro', screenId: 'x', position: { row: 0, column: 0 } },
      { type: 'move-macro', screenId: 'x', from: { row: 0, column: 0 }, to: { row: 0, column: 1 } },
      { type: 'resize-macro', screenId: 'x', position: { row: 0, column: 0 }, span: { rows: 1, columns: 2 } },
      { type: 'upsert-screen', screen: makeScreen() },
      { type: 'delete-screen', screenId: 'x' },
      { type: 'update-settings', settings: { buttonHaptics: false } },
      { type: 'update-plugin', pluginId: 'x', enabled: false },
      { type: 'delete-plugin', pluginId: 'x' },
      { type: 'install-plugin', requestId: 'r1', files: {} },
      { type: 'plugin-secrets', pluginId: 'x', nodeId: 'all', values: {} },
      { type: 'list-options', requestId: 'r2', actionId: 'x/y', field: 'f' },
      { type: 'test-plugin', requestId: 'r3', pluginId: 'x' },
      { type: 'update-device', id: ctx.editorDevice.id, name: 'Taken over' },
      { type: 'revoke-device', id: victim.device.id },
      { type: 'create-enrollment-token' },
      { type: 'pair-heartbeat' },
      { type: 'resume-pairing' },
      { type: 'pair-decision', requestId: 'x', accept: true },
      { type: 'quit' },
    ]
    for (const msg of refused) {
      c.send(msg)
      const reply = await c.next((m) => m.type === 'error' || m.type === 'action-result')
      assert(reply.error?.code === 'forbidden', `${msg.type} from a remote got ${reply.error?.code ?? reply.type}`)
    }
    assert(!(await session()).pairingMode, 'a remote heartbeat turned pairing mode on')
    const { snapshot } = await connected('editor')
    assert(!snapshot.state.macros[macro.id], 'a remote created a macro')
    assert(snapshot.devices.find((d) => d.id === ctx.editorDevice.id)?.name !== 'Taken over', 'a remote renamed the editor')
    assert(snapshot.devices.some((d) => d.id === victim.device.id), 'a remote revoked a device')
    assert((await tryHello(victim.cookie, 'remote')).first.type === 'snapshot', 'the victim lost its access')
  })

  await check('allowedScreenIds filters the snapshot and patches, and refuses other screens', async () => {
    const { c: editor } = await connected('editor')
    const s1 = makeScreen(1, 1)
    const s2 = makeScreen(1, 1)
    const m1 = { ...makeMacro('Allowed'), nodeId: 'missing-node', actionId: 'x/y' }
    const m2 = { ...makeMacro('Blocked'), nodeId: 'missing-node', actionId: 'x/y' }
    for (const [screen, macro] of [[s1, m1], [s2, m2]]) {
      editor.send({ type: 'upsert-screen', screen })
      await editor.next((m) => isPatch(m) && m.screens?.[screen.id])
      editor.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
      await editor.next((m) => isPatch(m) && m.macros?.[macro.id])
    }
    const limited = await pairDevice('remote', 'Limited')
    const setAllowed = async (allowedScreenIds) => {
      editor.send({ type: 'update-device', id: limited.device.id, settings: { allowedScreenIds } })
      await editor.next(
        (m) =>
          m.type === 'devices' &&
          JSON.stringify(m.devices.find((d) => d.id === limited.device.id)?.settings.allowedScreenIds ?? null) ===
            JSON.stringify(allowedScreenIds),
      )
    }
    await setAllowed([s1.id])
    const { c: remote, snapshot } = await connected('remote', limited.cookie)
    assert(Object.keys(snapshot.state.screens).join() === s1.id, `screens: ${Object.keys(snapshot.state.screens)}`)
    assert(Object.keys(snapshot.state.macros).join() === m1.id, `macros: ${Object.keys(snapshot.state.macros)}`)

    // The edit to the blocked screen comes first, so seeing the allowed one proves the other had its chance.
    editor.send({ type: 'upsert-macro', macro: { ...m2, name: 'Blocked, renamed' } })
    editor.send({
      type: 'upsert-screen',
      screen: { ...s2, name: 'Blocked screen, renamed', macroRows: [{ macrosIds: [m2.id] }] },
    })
    editor.send({ type: 'upsert-macro', macro: { ...m1, name: 'Allowed, renamed' } })
    const allowed = await remote.next((m) => isPatch(m) && m.macros?.[m1.id])
    assert(allowed.macros[m1.id].name === 'Allowed, renamed', 'the allowed edit did not arrive')
    const seen = [allowed, ...(await remote.quiet(200))].filter(isPatch)
    for (const patch of seen) {
      assert(!(s2.id in (patch.screens ?? {})) && !(m2.id in (patch.macros ?? {})), 'a patch for a blocked screen reached the remote')
    }
    // `next` leaves the messages it skipped in the buffer, so the blocked edits' patches, sent first, are in `seen` too.
    const empty = seen.filter((p) => !Object.keys(p.screens ?? {}).length && !Object.keys(p.macros ?? {}).length)
    assert(empty.length === 0, `the remote got ${empty.length} empty patch(es) for edits it cannot see`)

    remote.send({ type: 'view-screen', screenId: s2.id })
    assert((await remote.next(isError)).error.code === 'forbidden', 'view-screen outside the allowed set was accepted')
    remote.send({ type: 'macro-trigger', requestId: 'blocked', macroId: m2.id })
    const blocked = await remote.next((m) => isError(m) && m.requestId === 'blocked')
    assert(blocked.error.code === 'forbidden', `macro-trigger outside the allowed set got ${blocked.error.code}`)
    remote.send({ type: 'view-screen', screenId: s1.id })
    remote.send({ type: 'macro-trigger', requestId: 'allowed', macroId: m1.id })
    const ran = await remote.next((m) => m.type === 'action-result' && m.requestId === 'allowed')
    assert(ran.error?.code === 'node-offline', `an allowed trigger got ${ran.error?.code}`)

    await setAllowed([s2.id])
    const swapped = await remote.next((m) => m.type === 'snapshot' && Object.keys(m.state.screens).join() === s2.id)
    assert(swapped.state.macros[m2.id] && !swapped.state.macros[m1.id], 'the new snapshot has the wrong macros')
    await setAllowed(null)
    const open = await remote.next((m) => m.type === 'snapshot' && s1.id in m.state.screens && s2.id in m.state.screens)
    assert(open.device.settings.allowedScreenIds === undefined, 'clearing the setting left it behind')
  })

  await check('action-state readings are filtered by allowedScreenIds', async () => {
    const actionId = uid('harnessToggle')
    const stateNodeId = uid('node')
    const { c: node } = await startNode({
      nodeId: stateNodeId,
      label: 'Harness filter node',
      catalog: {
        groups: [{ id: 'g', label: 'G', actions: [{ actionId, label: 'T', actionFields: [], states: [{ kind: 'toggle' }] }] }],
      },
    })
    const { c: editor } = await connected('editor')
    const s1 = makeScreen(1, 1)
    const s2 = makeScreen(1, 1)
    const m1 = { ...makeMacro('Visible toggle'), actionId, nodeId: stateNodeId, parameters: { which: 1 } }
    const m2 = { ...makeMacro('Hidden toggle'), actionId, nodeId: stateNodeId, parameters: { which: 2 } }
    for (const [screen, macro] of [[s1, m1], [s2, m2]]) {
      editor.send({ type: 'upsert-screen', screen })
      await editor.next((m) => isPatch(m) && m.screens?.[screen.id])
      editor.send({ type: 'upsert-macro', macro, placement: { screenId: screen.id, position: { row: 0, column: 0 } } })
      await editor.next((m) => isPatch(m) && m.macros?.[macro.id])
    }
    const limited = await pairDevice('remote', 'Filtered')
    editor.send({ type: 'update-device', id: limited.device.id, settings: { allowedScreenIds: [s1.id] } })
    await editor.next(
      (m) => m.type === 'devices' && m.devices.find((d) => d.id === limited.device.id)?.settings.allowedScreenIds?.[0] === s1.id,
    )

    const { c: open } = await connected('remote')
    open.send({ type: 'view-screen', screenId: s2.id })
    const { c: restricted } = await connected('remote', limited.cookie)
    restricted.send({ type: 'view-screen', screenId: s1.id })
    const watch = await node.next((m) => m.type === 'watch-actions' && m.actions.length >= 2)
    const keyOf = (which) => watch.actions.find((a) => a.parameters?.which === which)?.key
    const visibleKey = keyOf(1)
    const hiddenKey = keyOf(2)
    assert(visibleKey && hiddenKey, `expected both macros watched, got ${JSON.stringify(watch.actions)}`)

    node.send({
      type: 'action-state',
      states: [
        { key: hiddenKey, nodeId: stateNodeId, value: true, updatedAt: Date.now() },
        { key: visibleKey, nodeId: stateNodeId, value: true, updatedAt: Date.now() },
      ],
    })
    const heard = await restricted.next((m) => m.type === 'action-state')
    assert(
      heard.states.length === 1 && heard.states[0].key === visibleKey,
      `the limited remote heard ${JSON.stringify(heard.states.map((e) => e.key))}`,
    )
    const unfiltered = await open.next((m) => m.type === 'action-state')
    assert(unfiltered.states.length === 2, 'an unrestricted remote should hear every reading')

    const { snapshot: late } = await connected('remote', limited.cookie)
    assert(late.actionState?.[visibleKey], 'the limited snapshot lost the visible reading')
    assert(!late.actionState?.[hiddenKey], 'the limited snapshot carries a reading from a hidden screen')
    node.close()
  })

  /* editors manage plugins */

  await check('any paired editor can install, configure, send secrets to and delete plugins', async () => {
    const paired = await pairDevice('editor', 'Second editor')
    const { c } = await connected('editor', paired.cookie)
    const id = uid('editor-plugin')
    const encode = (value) => Buffer.from(value).toString('base64')
    const files = {
      'package.json': encode(
        JSON.stringify({
          name: id,
          version: '1.0.0',
          macrotouch: { id, label: 'Editor plugin', apiVersion: 1, settings: [{ key: 'token', label: 'Token', type: 'string', secret: true }] },
        }),
      ),
      'server.mjs': encode('export default {}'),
    }
    c.send({ type: 'install-plugin', requestId: id, files })
    const result = await c.next((m) => m.type === 'action-result' && m.requestId === id)
    assert(result.ok, `a paired editor could not install: ${JSON.stringify(result.error)}`)
    c.send({ type: 'update-plugin', pluginId: id, settings: { host: 'example' } })
    await c.next((m) => isPatch(m) && m.plugins?.[id]?.settings.host === 'example')
    const node = await startNode({ label: 'Secrets node' })
    await node.c.next((m) => m.type === 'plugin-sync')
    c.send({ type: 'plugin-secrets', pluginId: id, nodeId: 'all', values: { token: 'shh' } })
    const secrets = await node.c.next((m) => m.type === 'plugin-secrets')
    assert(secrets.values.token === 'shh', 'the secret did not reach the action server')
    c.send({ type: 'delete-plugin', pluginId: id })
    await c.next((m) => isPatch(m) && m.plugins?.[id] === null)
  })

  /* http */

  const staticReady = !!STATIC_DIR && fs.existsSync(path.join(STATIC_DIR, 'index.html'))
  const probe = staticReady
    ? (() => {
        const dir = path.join(STATIC_DIR, '_nuxt')
        const name = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith('.js')) : undefined
        return name ? `/_nuxt/${name}` : null
      })()
    : null

  await check('/api/health is public and /api/session reports the right state to each kind of client', async () => {
    const health = await get('/api/health')
    assert(health.status === 200 && (await health.json()).ok === true, 'health is not public')
    const bare = await session()
    assert(bare.claimed === true && bare.claimOpen === false && bare.device === null, JSON.stringify(bare))
    assert(typeof bare.pairingMode === 'boolean', 'no pairingMode')
    const asEditor = await session(cookies.editor)
    assert(asEditor.device?.id === ctx.editorDevice.id && asEditor.device.role === 'editor', JSON.stringify(asEditor))
    assert(!('secretHash' in asEditor.device), 'the session leaked a secret hash')
    const asRemote = await session(cookies.remote)
    assert(asRemote.device?.id === ctx.remoteDevice.id && asRemote.device.role === 'remote', JSON.stringify(asRemote))
    assert((await session('mt_device=not-a-real-secret')).device === null, 'a made-up cookie has a device')
    assert((await get('/api/session')).headers.get('access-control-allow-origin') === null, 'the session endpoint has CORS')
  })

  await check('the cookie is HttpOnly, SameSite=Lax and long-lived, set again on page loads, and Secure only behind https', async () => {
    const set = ctx.firstSetCookie
    assert(set.startsWith(`${cookies.editor};`), `unexpected cookie ${set}`)
    for (const part of ['Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=34560000']) {
      assert(set.split('; ').includes(part), `the cookie lacks ${part}: ${set}`)
    }
    assert(!/Secure/i.test(set), 'a plain http cookie is marked Secure')
    const reset = (await get('/editor', { cookie: cookies.editor })).headers.getSetCookie()[0]
    assert(reset?.startsWith(`${cookies.editor};`) && /Max-Age=34560000/.test(reset), `a page load did not refresh the cookie: ${reset}`)
    const secure = (await get('/editor', { cookie: cookies.editor, headers: { 'x-forwarded-proto': 'https' } })).headers.getSetCookie()[0]
    assert(/; Secure/.test(secure ?? ''), `behind https the cookie is not Secure: ${secure}`)
    const none = await get('/editor', { headers: { 'x-forwarded-proto': 'https' } })
    assert(none.status === 302 && none.headers.getSetCookie().length === 0, 'x-forwarded-proto granted or set something')
  })

  await check('/ sends an editor to /editor and a remote to /remote, and everyone else to the app shell', async () => {
    const editor = await get('/', { cookie: cookies.editor })
    assert(editor.status === 302 && editor.headers.get('location') === '/editor', `editor: ${editor.status} ${editor.headers.get('location')}`)
    const remote = await get('/', { cookie: cookies.remote })
    assert(remote.status === 302 && remote.headers.get('location') === '/remote', `remote: ${remote.status} ${remote.headers.get('location')}`)
    const bare = await get('/')
    assert(bare.status !== 302 && bare.status !== 401, `a bare / returned ${bare.status}`)
    if (staticReady) assert(bare.status === 200, `a bare / returned ${bare.status}, not the app shell`)
  })

  await check('/editor needs an editor, /remote needs a remote or an editor, and /pair is open', async () => {
    for (const route of ['/editor', '/editor/settings', '/editor/devices']) {
      for (const [who, cookie] of [['no cookie', undefined], ['a remote', cookies.remote]]) {
        const res = await get(route, { cookie })
        assert(res.status === 302 && res.headers.get('location') === '/', `${route} with ${who}: ${res.status} ${res.headers.get('location')}`)
      }
      const ok = await get(route, { cookie: cookies.editor })
      assert(ok.status !== 302 && ok.status !== 401, `${route} with an editor: ${ok.status}`)
      if (staticReady) assert(ok.status === 200, `${route} with an editor: ${ok.status}`)
    }
    const bare = await get('/remote')
    assert(bare.status === 302 && bare.headers.get('location') === '/', `/remote with no cookie: ${bare.status}`)
    for (const [who, cookie] of [['a remote', cookies.remote], ['an editor', cookies.editor]]) {
      const res = await get('/remote', { cookie })
      assert(res.status !== 302 && res.status !== 401, `/remote with ${who}: ${res.status}`)
      if (staticReady) assert(res.status === 200, `/remote with ${who}: ${res.status}`)
    }
    const pair = await get('/pair')
    assert(pair.status !== 302 && pair.status !== 401, `/pair with no cookie: ${pair.status}`)
  })

  await check('old and unknown routes are sent to /, whoever asks', async () => {
    for (const route of ['/home', '/screen', '/settings', '/connect', '/nope', '/editor-x']) {
      for (const cookie of [undefined, cookies.remote, cookies.editor]) {
        const res = await get(route, { cookie })
        assert(res.status === 302 && res.headers.get('location') === '/', `${route}: ${res.status} ${res.headers.get('location')}`)
      }
    }
  })

  await check('/api/ip is for editors only, with no CORS', async () => {
    assert((await get('/api/ip')).status === 401, 'a bare /api/ip was served')
    assert((await get('/api/ip', { cookie: cookies.remote })).status === 401, 'a remote was served /api/ip')
    const res = await get('/api/ip', { cookie: cookies.editor })
    assert(res.status === 200 && Array.isArray(await res.json()), `an editor got ${res.status}`)
    assert(res.headers.get('access-control-allow-origin') === null, '/api/ip has CORS')
  })

  await check('a forwarded address, ?token= and x-pairing-token grant nothing', async () => {
    const headers = { 'x-forwarded-for': '127.0.0.1', 'x-pairing-token': 'letmein' }
    assert((await get('/api/ip?token=letmein', { headers })).status === 401, '/api/ip let a forwarded client in')
    const page = await get('/editor?token=letmein', { headers })
    assert(page.status === 302 && page.headers.get('location') === '/', `/editor let a forwarded client in: ${page.status}`)
    const image = await get('/macro-images/baked/x-abcd1234.webp?token=letmein', { headers })
    assert(image.status === 401, `images let a forwarded client in: ${image.status}`)
  })

  await check('baked images need a remote or editor, originals and uploads an editor; other /api paths need a device', async () => {
    const baked = '/macro-images/baked/00000000-0000-4000-8000-000000000000-abcd1234.webp'
    const original = '/macro-images/originals/00000000-0000-4000-8000-000000000000'
    assert((await get(baked)).status === 401, 'a bare baked image was served')
    for (const cookie of [cookies.remote, cookies.editor]) {
      assert((await get(baked, { cookie })).status === 404, 'a paired browser was refused a baked image')
    }
    assert((await get(original)).status === 401, 'a bare original was served')
    assert((await get(original, { cookie: cookies.remote })).status === 401, 'a remote was served an original')
    assert((await get(original, { cookie: cookies.editor })).status === 404, 'an editor was refused an original')
    for (const cookie of [undefined, cookies.remote]) {
      const upload = await get('/api/macro-image', { cookie, method: 'POST', headers: { 'content-type': 'image/png' }, body: Buffer.alloc(8) })
      assert(upload.status === 401, `an upload without an editor returned ${upload.status}`)
    }
    assert((await get('/api/nothing-here')).status === 401, 'a bare unknown /api path did not need a device')
    assert((await get('/api/nothing-here', { cookie: cookies.editor })).status === 404, 'an unknown /api path is not a 404')
  })

  await check('POST /api/pair/complete refuses a foreign Origin and a malformed body', async () => {
    const forbidden = await completeTicket('x', { headers: { origin: 'http://evil.example' } })
    assert(forbidden.status === 403, `a foreign Origin returned ${forbidden.status}`)
    const bad = await fetch(`${HTTP_URL}/api/pair/complete`, { method: 'POST', body: 'not json' })
    assert(bad.status === 400, `a malformed body returned ${bad.status}`)
  })

  if (!probe) {
    skip('built assets are open to everyone', 'set MACROTOUCH_STATIC_DIR to a directory with an index.html and a _nuxt/*.js (--spawn does)')
  } else {
    await check('built assets are open to everyone', async () => {
      const res = await get(probe)
      assert(res.status === 200, `${probe} returned ${res.status} to a client with no cookie`)
    })
  }

  /* cli */

  await check('cli devices list shows the master\'s devices, without secrets', async () => {
    const out = await cli(['devices', 'list'])
    assert(out.code === 0, `exit ${out.code}: ${out.stderr}`)
    const list = JSON.parse(out.stdout)
    for (const id of [ctx.editorDevice.id, ctx.remoteDevice.id]) assert(list.some((d) => d.id === id), `${id} is not listed`)
    assert(!out.stdout.includes('secretHash'), 'the CLI printed a secret hash')
  })

  await check('cli enroll-token mints a one-time token that enrolls an action server under its label', async () => {
    const out = await cli(['enroll-token', 'Cli node'])
    assert(out.code === 0, `exit ${out.code}: ${out.stderr}`)
    const { token, expiresAt } = JSON.parse(out.stdout)
    assert(token && expiresAt > Date.now(), `bad token ${out.stdout}`)
    const answer = await enroll(token, uid('node'), 'Ignored label')
    assert(answer.type === 'enrolled', `the CLI token answered ${errorCode(answer)}`)
    assert(errorCode(await enroll(token, uid('node'))) === 'pair-failed', 'the CLI token worked twice')
    const list = JSON.parse((await cli(['devices', 'list'])).stdout)
    assert(list.find((d) => d.id === answer.deviceId)?.name === 'Cli node', 'the token label was not the device name')
  })

  await check('cli devices revoke removes a device and its sockets, and refuses an unknown id', async () => {
    const target = await pairDevice('remote', 'Cli revoke')
    const { c } = await connected('remote', target.cookie)
    const out = await cli(['devices', 'revoke', target.device.id])
    assert(out.code === 0 && /revoked/i.test(out.stdout), `exit ${out.code}: ${out.stdout} ${out.stderr}`)
    assert((await c.next(isError)).error.code === 'revoked', 'the socket was not told it was revoked')
    await c.waitClose()
    assert(errorCode((await tryHello(target.cookie, 'remote')).first) === 'not-paired', 'the revoked cookie still works')
    const unknown = await cli(['devices', 'revoke', 'no-such-device'])
    assert(unknown.code === 1 && /not found/i.test(unknown.stderr), `unknown id: exit ${unknown.code} ${unknown.stderr}`)
  })

  await check('cli reports when no master runs on that data directory', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-cli-empty-'))
    try {
      const out = await cli(['devices', 'list'], empty)
      assert(out.code === 1 && /No master is running/.test(out.stderr), `exit ${out.code}: ${out.stderr}`)
    } finally {
      fs.rmSync(empty, { recursive: true, force: true })
    }
  })

  if (process.platform === 'win32') {
    skip('the control socket and the device file are private', 'file modes do not apply on Windows')
  } else {
    await check('the control socket and the device file are private, and the device file holds no secret', async () => {
      for (const file of [path.join(DATA_DIR, 'control.sock'), DEVICES_FILE]) {
        assert((fs.statSync(file).mode & 0o777) === 0o600, `${file} is not mode 0600`)
      }
      const raw = readDevicesFile()
      for (const cookie of [cookies.editor, cookies.remote]) assert(!raw.includes(secretOf(cookie)), 'devices.json holds a secret')
    })
  }

  // Last, because it reopens the claim.
  await check('cli setup-code reset reopens the claim, and the new code claims a new editor', async () => {
    const out = await cli(['setup-code', 'reset'])
    assert(out.code === 0, `exit ${out.code}: ${out.stderr}`)
    const code = out.stdout.trim()
    assert(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/.test(code), `bad code "${code}"`)
    assert(readSetupCode() === code, 'bootstrap.json does not hold the new code')
    const open = await session()
    assert(open.claimed === true && open.claimOpen === true, `session after reset: ${JSON.stringify(open)}`)
    assert((await tryHello(cookies.editor, 'editor')).first.type === 'snapshot', 'the reset logged the old editor out')
    const c = await connect()
    c.send({ type: 'claim', code })
    const claimed = await c.next((m) => m.type === 'claimed' || isError(m))
    assert(claimed.type === 'claimed', `the new code answered ${errorCode(claimed)}`)
    const done = await completeTicket(claimed.ticket)
    assert(done.status === 200 && done.device.role === 'editor' && done.device.id !== ctx.editorDevice.id, 'no new editor')
    assert(!fs.existsSync(BOOTSTRAP_FILE) && (await session()).claimOpen === false, 'the claim did not close again')
  })

  await imageChecks()

  /* -- persistence --------------------------------------------------------- */
  section('Persistence')

  // This must look at `firstSnapshot`, not at the file. By the time the file
  // is written, `update-settings` above has already created the key — which
  // would mask exactly the regression this check exists to catch.
  if (!startedFresh) {
    skip(
      'the master seeds settings with no client input (ST-02)',
      `${STATE_FILE} already existed; delete the data dir and re-run to cover this`,
    )
  } else {
    await check('the master seeds settings with no client input (ST-02)', () => {
      const s = firstSnapshot.state.settings
      assert(s, 'the first snapshot carried no settings — the master is not seeding its own defaults')
      assert(s.defaultScreenSize?.rows === 3, `expected default rows 3, got ${s.defaultScreenSize?.rows}`)
      assert(s.defaultScreenSize?.columns === 5, `expected default columns 5, got ${s.defaultScreenSize?.columns}`)
      assert(typeof s.attemptFullscreen === 'boolean', 'attemptFullscreen missing from seeded settings')
      assert(typeof s.swipeToChangeScreens === 'boolean', 'swipeToChangeScreens missing from seeded settings')
      assert(typeof s.buttonHaptics === 'boolean', 'buttonHaptics missing from seeded settings')
    })
  }

  await check('state.json is written, pretty-printed, with all three keys', async () => {
    // Commands above have already forced at least one save.
    await new Promise((res) => setTimeout(res, 300))
    assert(fs.existsSync(STATE_FILE), `no state file at ${STATE_FILE}`)

    const raw = fs.readFileSync(STATE_FILE, 'utf-8')
    const parsed = JSON.parse(raw)
    const keys = Object.keys(parsed).sort()

    assert(keys.includes('macros'), `state.json is missing macros (has ${keys})`)
    assert(keys.includes('screens'), `state.json is missing screens (has ${keys})`)
    assert(keys.includes('settings'), `state.json is missing settings (has ${keys})`)
    assert(raw.includes('\n  '), 'state.json is not pretty-printed with a 2-space indent')
  })

  return report()
}

/* ------------------------------------------------------------------ images */

/** One raw HTTP request, so a path like `/../x` reaches the server unnormalised. */
function rawRequest(base, method, rawPath, { headers = {}, body } = {}) {
  const url = new URL(base)
  return new Promise((resolve, reject) => {
    const req = http.request({ host: url.hostname, port: url.port, method, path: rawPath, headers }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

async function imageChecks() {
  section('Custom macro images')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-images-'))
  // Like the gateway fixture, this one has no pairing flow to go through.
  const seeded = seedDevices(dir, { editor: { role: 'editor' }, remote: { role: 'remote' } })
  const editorCookie = seeded.editor.cookie
  const remoteCookie = seeded.remote.cookie
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-images-static-'))
  const env = {
    ...process.env,
    MACROTOUCH_STATIC_DIR: staticDir,
    MACROTOUCH_DATA_DIR: dir,
    MACROTOUCH_HTTP_PORT: String(port),
  }
  const child = spawn('node_modules/.bin/tsx', ['src/master-server/image-fixture.ts'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('image fixture did not start')), 8000)
      child.stdout.on('data', (chunk) => {
        if (chunk.toString().includes('HTTP server started')) {
          clearTimeout(timer)
          resolve()
        }
      })
      child.once('exit', () => {
        clearTimeout(timer)
        reject(new Error('image fixture exited'))
      })
    })
    /** A request as `cookie` (an editor unless said otherwise), or with none when `cookie` is null. */
    const fx = (url, { cookie = editorCookie, ...init } = {}) =>
      fetch(url, { ...init, headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) } })
    const upload = (body, type, options = {}) =>
      fx(`${base}/api/macro-image`, {
        method: 'POST',
        body,
        ...options,
        headers: { 'content-type': type, ...(options.headers ?? {}) },
      })
    const bake = (id, span, crop, options = {}) =>
      fx(`${base}/api/macro-image/${id}/bake`, {
        method: 'POST',
        body: JSON.stringify({ span, crop }),
        ...options,
        headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
      })
    const ok = async (res) => {
      assert(res.status === 200, `expected 200, got ${res.status} ${await res.clone().text()}`)
      return res.json()
    }
    const bakedUrl = (id, b) => `${base}/macro-images/baked/${id}-${b.rev}.${b.ext}`
    const centre = { x: 0.5, y: 0.5, zoom: 1 }

    // A gradient, so that a different crop is a different picture. Half transparent, to check alpha survives.
    const pixels = Buffer.alloc(200 * 100 * 4)
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 200; x++) pixels.set([x, y * 2, (x + y) % 256, 128], (y * 200 + x) * 4)
    }
    const png = await sharp(pixels, { raw: { width: 200, height: 100, channels: 4 } })
      .png()
      .toBuffer()
    const frames = 3
    const frame = (n) => Buffer.alloc(40 * 30 * 4, 0).fill(Buffer.from([n * 100, 50, 200, 255]))
    const gif = await sharp(Buffer.concat([0, 1, 2].map(frame)), {
      raw: { width: 40, height: 30 * frames, channels: 4, pageHeight: 30 },
    })
      .gif({ loop: 0, delay: [100, 100, 100] })
      .toBuffer()
    const evilSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 50" onload="alert(1)">
      <script>alert(1)</script>
      <rect width="100" height="50" fill="red" onclick="alert(2)"/>
      <foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>
      <a xlink:href="javascript:alert(3)"><circle r="5" cx="10" cy="10"/></a>
      <image href="http://evil.example/x.png" width="10" height="10"/>
      <style>@import url(http://evil.example/a.css); rect { fill: url(http://evil.example/p) }</style>
    </svg>`

    let pngInfo
    await check('a PNG is stored as uploaded and described', async () => {
      pngInfo = await ok(await upload(png, 'image/png'))
      assert(/^[0-9a-f-]{36}$/.test(pngInfo.id), `bad id ${pngInfo.id}`)
      assert(pngInfo.ext === 'png' && pngInfo.width === 200 && pngInfo.height === 100, JSON.stringify(pngInfo))
      assert(pngInfo.animated === false, 'a PNG is not animated')
      const stored = fs.readFileSync(path.join(dir, 'macro-images', 'originals', `${pngInfo.id}.png`))
      assert(stored.equals(png), 'the original was changed')
    })

    await check('the format comes from the bytes, not the declared type', async () => {
      const info = await ok(await upload(png, 'image/jpeg'))
      assert(info.ext === 'png', `expected png, got ${info.ext}`)
    })

    await check('formats that are not images, or not allowed, are refused', async () => {
      for (const [body, type] of [
        [Buffer.from('just some text'), 'image/png'],
        [Buffer.from('BM\0\0\0\0\0\0\0\0\0\0'), 'image/bmp'],
        [png, 'application/pdf'],
        [Buffer.from('%PDF-1.4 hello'), 'image/png'],
        [Buffer.from('<html><script>alert(1)</script></html>'), 'image/svg+xml'],
        [Buffer.alloc(0), 'image/png'],
      ]) {
        const res = await upload(body, type)
        assert(res.status === 415 || res.status === 400, `expected 4xx for ${type}, got ${res.status}`)
      }
    })

    await check('a truncated image with valid magic bytes is refused', async () => {
      const res = await upload(png.subarray(0, 40), 'image/png')
      assert(res.status === 400, `expected 400, got ${res.status}`)
    })

    await check('an upload over the byte limit is refused with 413', async () => {
      const big = Buffer.alloc(10 * 1024 * 1024 + 1)
      png.copy(big)
      const res = await rawRequest(base, 'POST', '/api/macro-image', {
        headers: { 'content-type': 'image/png', 'content-length': String(big.length), cookie: editorCookie },
        body: big,
      }).catch((err) => ({ status: 0, error: err }))
      assert(res.status === 413, `expected 413, got ${res.status} ${res.error?.message ?? ''}`)
    })

    await check('an image with too many pixels is refused', async () => {
      const huge = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: '#fff' } })
        .png({ compressionLevel: 9 })
        .toBuffer()
      assert(huge.length < 10 * 1024 * 1024, 'fixture itself is too large')
      const res = await upload(huge, 'image/png')
      assert(res.status === 413 || res.status === 400, `expected refusal, got ${res.status}`)
    })

    let svgInfo
    await check('an SVG is sanitised: scripts, handlers, foreignObject and external references are gone', async () => {
      svgInfo = await ok(await upload(evilSvg, 'image/svg+xml'))
      assert(svgInfo.ext === 'svg' && svgInfo.width === 100 && svgInfo.height === 50, JSON.stringify(svgInfo))
      const stored = fs.readFileSync(path.join(dir, 'macro-images', 'originals', `${svgInfo.id}.svg`), 'utf-8')
      for (const bad of [
        /<script/i,
        /onload/i,
        /onclick/i,
        /foreignObject/i,
        /javascript:/i,
        /evil\.example/i,
        /@import/i,
      ]) {
        assert(!bad.test(stored), `still contains ${bad}: ${stored}`)
      }
      assert(/viewBox="0 0 100 50"/.test(stored), `viewBox lost: ${stored}`)
      assert(/<(rect|path)/.test(stored), 'the drawing itself was removed')
    })

    await check('a baked SVG stays a vector, cropped by viewBox, with safe headers', async () => {
      const b = await ok(await bake(svgInfo.id, { rows: 1, columns: 1 }, { x: 0.5, y: 0.5, zoom: 2 }))
      assert(b.ext === 'svg', `expected svg, got ${b.ext}`)
      const res = await fx(bakedUrl(svgInfo.id, b))
      const text = await res.text()
      assert(res.status === 200 && res.headers.get('content-type') === 'image/svg+xml', 'wrong response')
      assert(/viewBox="37\.5 12\.5 25 25"/.test(text), `unexpected viewBox: ${text}`)
      assert(!/<script|onload/i.test(text), 'script in baked SVG')
      assert(res.headers.get('content-security-policy')?.includes("default-src 'none'"), 'missing CSP')
      assert(res.headers.get('content-security-policy')?.includes('sandbox'), 'CSP is not sandboxed')
      assert(res.headers.get('x-content-type-options') === 'nosniff', 'missing nosniff')
    })

    let b11
    await check('a raster bakes to WebP with immutable caching and nosniff, and no CORS', async () => {
      b11 = await ok(await bake(pngInfo.id, { rows: 1, columns: 1 }, centre))
      assert(b11.ext === 'webp' && /^[0-9a-f]{8,64}$/.test(b11.rev), JSON.stringify(b11))
      const res = await fx(bakedUrl(pngInfo.id, b11))
      const bytes = Buffer.from(await res.arrayBuffer())
      assert(res.status === 200 && res.headers.get('content-type') === 'image/webp', 'wrong type')
      assert(
        res.headers.get('cache-control') === 'public, max-age=31536000, immutable',
        res.headers.get('cache-control'),
      )
      assert(res.headers.get('access-control-allow-origin') === null, 'a baked image is served to any origin')
      assert(res.headers.get('x-content-type-options') === 'nosniff', 'no nosniff')
      const meta = await sharp(bytes).metadata()
      assert(meta.format === 'webp' && meta.hasAlpha, 'not a WebP with alpha')
      const head = await fx(bakedUrl(pngInfo.id, b11), { method: 'HEAD' })
      assert(head.status === 200 && (await head.text()) === '', 'HEAD should answer with no body')
    })

    await check('the baked aspect always matches the span', async () => {
      for (const span of [
        { rows: 1, columns: 2 },
        { rows: 2, columns: 3 },
        { rows: 3, columns: 1 },
        { rows: 3, columns: 3 },
      ]) {
        const b = await ok(await bake(pngInfo.id, span, { x: 0.3, y: 0.7, zoom: 1.5 }))
        const meta = await sharp(Buffer.from(await (await fx(bakedUrl(pngInfo.id, b))).arrayBuffer())).metadata()
        assert(
          meta.width * span.rows === meta.height * span.columns,
          `${span.rows}x${span.columns} baked to ${meta.width}x${meta.height}`,
        )
        assert(Math.max(meta.width, meta.height) <= 512, 'baked larger than the longest edge limit')
      }
    })

    await check('a different crop gives a different rev, the same crop the same one', async () => {
      const again = await ok(await bake(pngInfo.id, { rows: 1, columns: 1 }, centre))
      assert(again.rev === b11.rev, 'the same crop changed rev')
      const zoomed = await ok(await bake(pngInfo.id, { rows: 1, columns: 1 }, { x: 0.5, y: 0.5, zoom: 2 }))
      const moved = await ok(await bake(pngInfo.id, { rows: 1, columns: 1 }, { x: 0.1, y: 0.5, zoom: 1 }))
      const wide = await ok(await bake(pngInfo.id, { rows: 1, columns: 2 }, centre))
      assert(
        new Set([b11.rev, zoomed.rev, moved.rev, wide.rev]).size === 4,
        `crops collided: ${[b11.rev, zoomed.rev, moved.rev, wide.rev]}`,
      )
    })

    await check('bad spans, crops and ids are refused', async () => {
      assert((await bake(pngInfo.id, { rows: 0, columns: 2 }, centre)).status === 400, 'span with 0 rows accepted')
      assert((await bake(pngInfo.id, { rows: 1.5, columns: 2 }, centre)).status === 400, 'fractional span accepted')
      assert((await bake(pngInfo.id, { rows: 65, columns: 1 }, centre)).status === 400, 'oversized span accepted')
      assert((await bake(pngInfo.id, { rows: 1, columns: 1 }, { x: 'a', y: 0, zoom: 1 })).status === 400, 'string crop')
      assert((await bake(pngInfo.id, { rows: 1, columns: 1 }, { x: 0, y: 0, zoom: null })).status === 400, 'null zoom')
      assert(
        (await bake('00000000-0000-4000-8000-000000000000', { rows: 1, columns: 1 }, centre)).status === 404,
        'unknown image',
      )
      assert((await bake('not-an-id', { rows: 1, columns: 1 }, centre)).status === 404, 'bad id')
      const wild = await ok(await bake(pngInfo.id, { rows: 1, columns: 1 }, { x: 9, y: -4, zoom: 0.1 }))
      assert(wild.rev, 'out of range numbers should be clamped, not refused')
    })

    await check('an animated GIF stays animated when baked (multi-page WebP, right shape)', async () => {
      const info = await ok(await upload(gif, 'image/gif'))
      assert(
        info.ext === 'gif' && info.animated === true && info.width === 40 && info.height === 30,
        JSON.stringify(info),
      )
      const b = await ok(await bake(info.id, { rows: 1, columns: 2 }, centre))
      assert(b.ext === 'webp', 'animated GIF should bake to WebP')
      const bytes = Buffer.from(await (await fx(bakedUrl(info.id, b))).arrayBuffer())
      const meta = await sharp(bytes, { animated: true }).metadata()
      assert(meta.pages === frames, `expected ${frames} frames, got ${meta.pages}`)
      assert(meta.width === meta.pageHeight * 2, `frame is ${meta.width}x${meta.pageHeight}, not 2:1`)
      assert(meta.delay?.length === frames, 'frame delays were lost')
    })

    await check('a GIF with too many frames is refused', async () => {
      const many = await sharp(
        Buffer.from(Array.from({ length: 8 * 8 * 4 * 201 }, (_, i) => (i * 7 + (i >> 8) * 31) % 256)),
        {
          raw: { width: 8, height: 8 * 201, channels: 4, pageHeight: 8 },
        },
      )
        .gif({ loop: 0, delay: Array(201).fill(10) })
        .toBuffer()
      const res = await upload(many, 'image/gif')
      assert(res.status === 413, `expected 413, got ${res.status} ${await res.text()}`)
    })

    await check('originals are served to the editor with safe headers', async () => {
      const res = await fx(`${base}${'/macro-images/originals/' + svgInfo.id}`)
      assert(res.status === 200 && res.headers.get('content-type') === 'image/svg+xml', `got ${res.status}`)
      assert(res.headers.get('x-content-type-options') === 'nosniff', 'no nosniff')
      assert(res.headers.get('content-security-policy')?.includes('sandbox'), 'no CSP')
      assert(res.headers.get('access-control-allow-origin') === null, 'an original is served to any origin')
      const png2 = await fx(`${base}/macro-images/originals/${pngInfo.id}`)
      assert(png2.headers.get('content-type') === 'image/png', 'wrong type for png original')
    })

    await check('a preflight from another origin gets no CORS headers and no way in', async () => {
      const res = await fx(`${base}/api/macro-image`, {
        method: 'OPTIONS',
        headers: {
          origin: 'http://localhost:4323',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'content-type',
        },
      })
      assert(res.status === 403 || res.status === 401, `expected a refusal, got ${res.status}`)
      for (const header of ['access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods']) {
        assert(res.headers.get(header) === null, `the preflight answered with ${header}`)
      }
    })

    await check('a page from another site cannot upload even with the cookie; the same hostname on another port can', async () => {
      const foreign = await upload(png, 'image/png', { headers: { origin: 'https://evil.example' } })
      assert(foreign.status === 403, `expected 403, got ${foreign.status}`)
      const sameHost = await upload(png, 'image/png', { headers: { origin: 'http://127.0.0.1:9' } })
      assert(sameHost.status === 200, `a matching hostname got ${sameHost.status}`)
      const bareForeign = await upload(png, 'image/png', { cookie: null, headers: { origin: 'https://evil.example' } })
      assert(bareForeign.status !== 200, 'a foreign page with no cookie uploaded')
    })

    await check('path traversal and malformed names never reach the file system', async () => {
      const paths = [
        '/macro-images/baked/../../devices.json',
        '/macro-images/baked/..%2f..%2fdevices.json',
        '/macro-images/baked/%2e%2e/%2e%2e/state.json',
        `/macro-images/baked/${pngInfo.id}-${b11.rev}.webp/../../../devices.json`,
        `/macro-images/baked/${pngInfo.id}-${b11.rev}.png`,
        `/macro-images/baked/${pngInfo.id}.webp`,
        '/macro-images/baked/',
        '/macro-images/originals/..%2fbaked',
        '/macro-images/originals/../../devices.json',
        '/macro-images/originals/..%2f..%2fdevices.json',
        '/macro-images/originals/../../bootstrap.json',
        `/macro-images/originals/${pngInfo.id}.png`,
        '/macro-images/originals/',
        '/macro-images/nothing',
        '/macro-images/',
      ]
      for (const p of paths) {
        // As an editor, so the request gets past the gate to the file lookup the check is about.
        const res = await rawRequest(base, 'GET', p, { headers: { cookie: editorCookie } })
        assert([400, 403, 404].includes(res.status), `${p} -> ${res.status}`)
        assert(!res.body.toString().includes(secretOf(editorCookie)), `${p} leaked a secret`)
        assert(!res.body.toString().includes('secretHash'), `${p} leaked the device file`)
      }
      const res = await rawRequest(base, 'POST', '/api/macro-image/..%2f..%2fx/bake', {
        headers: { 'content-type': 'application/json', cookie: editorCookie },
        body: '{}',
      })
      assert(res.status === 404, `bake with a traversal id -> ${res.status}`)
    })

    await check('with no cookie, nothing is served and nothing may be uploaded, baked or read', async () => {
      assert((await upload(png, 'image/png', { cookie: null })).status === 401, 'upload allowed')
      assert((await bake(pngInfo.id, { rows: 1, columns: 1 }, centre, { cookie: null })).status === 401, 'bake allowed')
      assert((await fx(`${base}/macro-images/originals/${pngInfo.id}`, { cookie: null })).status === 401, 'original served')
      assert((await fx(bakedUrl(pngInfo.id, b11), { cookie: null })).status === 401, 'baked image served')
      // Nothing a client can claim about itself gets it in.
      const claims = { 'x-forwarded-for': '127.0.0.1', 'x-pairing-token': 'letmein' }
      assert((await upload(png, 'image/png', { cookie: null, headers: claims })).status === 401, 'forwarded address let in')
      assert(
        (await fx(`${base}/macro-images/originals/${pngInfo.id}?token=letmein`, { cookie: null, headers: claims })).status === 401,
        'a token was accepted',
      )
      assert((await upload(png, 'image/png', { cookie: 'mt_device=not-a-real-secret' })).status === 401, 'a made-up cookie was accepted')
    })

    await check('a remote can read baked images but not originals, upload or bake', async () => {
      const baked = await fx(bakedUrl(pngInfo.id, b11), { cookie: remoteCookie })
      assert(baked.status === 200, `a remote reading a baked image got ${baked.status}`)
      assert((await fx(`${base}/macro-images/originals/${pngInfo.id}`, { cookie: remoteCookie })).status === 401, 'original served')
      assert((await upload(png, 'image/png', { cookie: remoteCookie })).status === 401, 'a remote uploaded')
      assert((await bake(pngInfo.id, { rows: 1, columns: 1 }, centre, { cookie: remoteCookie })).status === 401, 'a remote baked')
    })

    await check('unused images are cleaned up, used ones and their current bake kept', async () => {
      const used = await ok(await upload(png, 'image/png'))
      const old = await ok(await bake(used.id, { rows: 1, columns: 1 }, centre))
      const current = await ok(await bake(used.id, { rows: 1, columns: 1 }, { x: 0.2, y: 0.5, zoom: 1 }))
      const out = await new Promise((resolve, reject) => {
        const gc = spawn('node_modules/.bin/tsx', ['src/master-server/image-fixture.ts'], {
          env: {
            ...env,
            MODE: 'gc',
            IMAGE_GC_GRACE_MS: '0',
            KEEP_IDS: used.id,
            KEEP_BAKES: `${used.id}-${current.rev}`,
          },
          stdio: ['ignore', 'pipe', 'inherit'],
        })
        let text = ''
        gc.stdout.on('data', (c) => (text += c))
        gc.on('error', reject)
        gc.on('exit', () => resolve(text))
      })
      const left = JSON.parse(out.trim().split('\n').pop())
      assert(left.originals.length === 1 && left.originals[0].startsWith(used.id), `originals left: ${left.originals}`)
      assert(left.baked.length === 1 && left.baked[0] === `${used.id}-${current.rev}.webp`, `baked left: ${left.baked}`)
      assert(old.rev !== current.rev, 'fixture bakes should differ')
    })

    await check('files younger than the grace period survive cleanup', async () => {
      const fresh = await ok(await upload(png, 'image/png'))
      const gc = spawn('node_modules/.bin/tsx', ['src/master-server/image-fixture.ts'], {
        env: { ...env, MODE: 'gc', IMAGE_GC_GRACE_MS: String(10 * 60 * 1000) },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      let text = ''
      gc.stdout.on('data', (c) => (text += c))
      await new Promise((resolve) => gc.on('exit', resolve))
      assert(
        JSON.parse(text.trim().split('\n').pop()).originals.some((n) => n.startsWith(fresh.id)),
        'fresh upload deleted',
      )
    })
  } finally {
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(staticDir, { recursive: true, force: true })
  }
}

/* -------------------------------------------------------------------- report */

async function report() {
  for (const s of sockets) {
    try {
      s.close()
    } catch {
      // Closing a socket the server already dropped is fine.
    }
  }

  const failed = results.filter((r) => !r.ok)
  const skipped = results.filter((r) => r.skipped).length
  console.log(
    `\n${results.length - failed.length - skipped}/${results.length - skipped} checks passed` +
      (skipped ? `, ${skipped} skipped` : ''),
  )

  if (skipped) {
    console.log('\nSkipped checks are not passes. Each one says what it needs; `--spawn` provides all of it.')
  }

  if (failed.length) {
    console.log('\nFailures:')
    for (const f of failed) console.log(`  ${f.group} → ${f.name}\n    ${f.error}`)
  }

  await stopMaster()
  process.exit(failed.length ? 1 : 0)
}

main().catch(async (err) => {
  console.error('\nHarness could not run:', err.message)
  if (!SPAWN) console.error(`Is the server up? Expected a websocket at ${WS_URL}.`)
  await stopMaster()
  process.exit(2)
})
