#!/usr/bin/env node
/**
 * UI harness for the regression checklist, driving the **packaged** app.
 *
 * Playwright launches the built Electron binary directly, so this exercises the
 * real shell, the real master and the real action server — not a dev server.
 * It covers the checklist items a browser can reach: ST, SC, MC, SE, PA and RT.
 * The wire-level items live in `protocol-check.mjs`; the two are complementary.
 *
 * Build first, then run it — it finds the binary under .out/electron/ and uses
 * a throwaway data directory and a throwaway Electron profile, so your own
 * ~/.macroTouch and your own signed-in app are never touched:
 *
 *   pnpm dist
 *   pnpm test:ui
 *
 * The app runs on ports 14321 (HTTP) and 14322 (websocket), not the usual
 * 4321/4322, so it can run beside your own. MACROTOUCH_HTTP_PORT and WS_PORT
 * change them. APP_BIN and DATA_DIR override the binary and data directory; a
 * DATA_DIR must be a fresh one, because the PA section checks that the app
 * claims a new install by itself.
 *
 * The PA (pairing) section follows the per-device auth: the app claims its own
 * install and lands on /editor, the Devices page pairing panel shows a plain URL, and a device
 * with no cookie is turned away. The ST, SC, MC, SE and RT checks reach the
 * editor by its new routes, but their selectors predate the sidebar and
 * settings rework and have not been re-checked against it: treat a failure
 * there as a stale selector until proven otherwise.
 *
 * Exits non-zero if any check fails.
 */

import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const HTTP_PORT = Number(process.env.MACROTOUCH_HTTP_PORT || 14321)
const WS_PORT = Number(process.env.WS_PORT || 14322)
const BASE = `http://127.0.0.1:${HTTP_PORT}`

/** The packaged binary, wherever electron-builder put it for this platform. */
function findApp() {
  const out = '.out/electron'
  if (!fs.existsSync(out)) return null
  const candidates = []
  for (const dir of fs.readdirSync(out)) {
    candidates.push(
      path.join(out, dir, 'MacroTouch.app/Contents/MacOS/MacroTouch'), // mac
      path.join(out, dir, 'MacroTouch'), // linux
      path.join(out, dir, 'MacroTouch.exe'), // windows
    )
  }
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null
}

/** The app reuses a master that is already up, and its stale state fails checks for the wrong reason. */
function portFree(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.destroy()
      resolve(false)
    })
    socket.on('error', () => resolve(true))
    socket.setTimeout(500, () => {
      socket.destroy()
      resolve(true)
    })
  })
}

const APP = process.env.APP_BIN || findApp()
if (!APP) {
  console.error('No packaged app found under .out/electron/. Run `pnpm dist` first, or set APP_BIN.')
  process.exit(2)
}
for (const port of [HTTP_PORT, WS_PORT]) {
  if (!(await portFree(port))) {
    console.error(`Something is already listening on ${port}. Stop it first: the app would reuse a master that is`)
    console.error('already up, and its old state would fail the checks for the wrong reason.')
    console.error('Or pick other ports with MACROTOUCH_HTTP_PORT and WS_PORT.')
    process.exit(2)
  }
}

const DATA = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'mt-ui-'))
// The app's own profile: its cookie jar and single-instance lock. Without this a
// MacroTouch already open on this computer would take the lock and this run would
// quit at once, or share its signed-in cookie.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-ui-profile-'))
const MARKER = process.env.MARKER || path.join(DATA, 'ui-check-marker')
console.log(`app       → ${APP}`)
console.log(`data dir  → ${DATA}`)
console.log(`profile   → ${PROFILE}`)
console.log(`ports     → http ${HTTP_PORT}, ws ${WS_PORT}`)

const results = []
const sec = (n) => console.log(`\n${n}`)
const assert = (c, m) => {
  if (!c) throw new Error(m)
}

async function check(id, desc, fn) {
  try {
    if (win) {
      await closeModals()
      dialogAction = 'dismiss'
      lastDialog = ''
    }
  } catch {
    /* pre-clean */
  }
  try {
    await fn()
    results.push({ id, ok: true })
    console.log(`  ok    ${id} — ${desc}`)
  } catch (e) {
    results.push({ id, ok: false, err: e.message })
    console.log(`  FAIL  ${id} — ${desc}\n        ${e.message}`)
  }
}
function skip(id, desc, why) {
  results.push({ id, skip: true })
  console.log(`  skip  ${id} — ${desc}\n        ${why}`)
}

async function until(fn, msg, timeout = 6000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try {
      if (await fn()) return
    } catch (e) {
      last = e
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(msg + (last ? ` (${last.message})` : ''))
}

let app, win
let dialogAction = 'dismiss'
let lastDialog = ''
async function launch() {
  app = await electron.launch({
    executablePath: APP,
    args: [`--user-data-dir=${PROFILE}`],
    env: {
      ...process.env,
      MACROTOUCH_DATA_DIR: DATA,
      MACROTOUCH_HTTP_PORT: String(HTTP_PORT),
      WS_PORT: String(WS_PORT),
      XDG_CONFIG_HOME: path.join(PROFILE, 'config'),
    },
  })
  win = await app.firstWindow()
  win.setDefaultTimeout(8000)
  win.on('dialog', async (d) => {
    lastDialog = d.message()
    try {
      dialogAction === 'accept' ? await d.accept() : await d.dismiss()
    } catch {
      /* already handled */
    }
  })
  await win.waitForLoadState('domcontentloaded')
  // On a fresh data directory the app claims the install itself and lands on the editor.
  await win.waitForURL(/\/editor(\/|$|\?)/, { timeout: 25000 })
  await win.waitForSelector('.grid-item, .empty-state', { timeout: 25000 })
  await win.waitForTimeout(800)
}

/** Modals are stacked and have no Escape handler; close from the top down. */
async function closeModals() {
  for (let i = 0; i < 6 && (await win.locator('.modal-overlay').count()); i++) {
    const close = win.locator('.modal-overlay .modal-close-btn').last()
    if (await close.count()) await close.click({ force: true, timeout: 2000 }).catch(() => {})
    else break
    await win.waitForTimeout(250)
  }
}
const goto = async (p) => {
  await win.goto(BASE + p)
  await win.waitForLoadState('domcontentloaded')
  await win.waitForTimeout(700)
}

const cells = () => win.locator('.grid-item')
const title = () => win.locator('.modal-title').innerText()
const screenNames = async () => win.locator('select.screen-select option').allInnerTexts()

/** Picks an action in the macro editor's ActionPicker (a combobox, not a native select). */
async function pickAction(label) {
  await win.locator('.edit-form [aria-haspopup=listbox]').first().click()
  await win.locator('[role=option]', { hasText: label }).first().click()
}

async function makeMacro(cellIndex, name, actionLabel, params) {
  await cells().nth(cellIndex).locator('button.macro.edit').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.edit-form input[type=text]').first().fill(name)
  if (actionLabel) {
    await pickAction(actionLabel)
    await win.waitForTimeout(200)
    if (params)
      for (const [i, v] of params.entries())
        await win
          .locator('.edit-form input[type=text]')
          .nth(i + 1)
          .fill(v)
  }
  await win.locator('.save-btn').click()
  await until(async () => !(await win.locator('.modal-container').count()), 'macro modal did not close')
}

/* ------------------------------------------------------------------ run */
process.on('uncaughtException', async (e) => {
  console.error('UNCAUGHT', e.message)
  await app?.close().catch(() => {})
  process.exit(1)
})
process.on('unhandledRejection', async (e) => {
  console.error('UNHANDLED', e?.message)
  await app?.close().catch(() => {})
  process.exit(1)
})
await launch()

sec('A. Startup (ST)')
await check('ST-01', 'cold start creates one default screen, no error dialog', async () => {
  const names = await screenNames()
  assert(
    names.length === 1 && names[0] === 'Screen',
    `expected one screen named "Screen", got ${JSON.stringify(names)}`,
  )
  assert((await cells().count()) === 15, `expected default 3x5 = 15 cells, got ${await cells().count()}`)
  assert(fs.existsSync(DATA), 'data directory was not created')
})

sec('C. Screens (SC)')
await check('SC-01', 'Add Screen opens "Create Screen" and saving selects it', async () => {
  await win.locator('button.btn-primary').click()
  await win.waitForSelector('.modal-container')
  assert((await title()) === 'Create Screen', `modal title was "${await title()}"`)
  await win.locator('.edit-form input[type=text]').fill('Second')
  await win.locator('.save-btn').click()
  await until(async () => (await screenNames()).includes('Second'), 'new screen never appeared')
  assert((await win.locator('select.screen-select').inputValue()) !== '', 'no screen selected after save')
})
await check('SC-02', 'new screen uses the default grid size and background', async () => {
  assert((await cells().count()) === 15, `expected 15 cells from default 3x5, got ${await cells().count()}`)
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  const bg = await win.locator('.edit-form input[type=color]').nth(0).inputValue()
  assert(bg.toLowerCase() === '#f0f0f0', `default background was ${bg}`)
  await win.locator('.cancel-btn').click()
})
await check('SC-03', 'Edit Current Screen opens "Edit Screen" pre-filled', async () => {
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  assert((await title()) === 'Edit Screen', `modal title was "${await title()}"`)
  const name = await win.locator('.edit-form input[type=text]').inputValue()
  assert(name === 'Second', `name field was "${name}"`)
  await win.locator('.cancel-btn').click()
})
await check('SC-04', 'grid size 0 and 99 clamp into 1..20', async () => {
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  // Columns first, then rows.
  await win.locator('.edit-form input.number-input').nth(0).fill('99')
  await win.locator('.edit-form input.number-input').nth(1).fill('0')
  await win.locator('.save-btn').click()
  await until(async () => (await cells().count()) === 20, `expected 20x1 = 20 cells, got ${await cells().count()}`)
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  const c = await win.locator('.edit-form input.number-input').nth(0).inputValue()
  const r = await win.locator('.edit-form input.number-input').nth(1).inputValue()
  assert(c === '20' && r === '1', `clamped to ${c}x${r}`)
  await win.locator('.cancel-btn').click()
})
await check('SC-05', 'growing a grid preserves existing macros', async () => {
  await makeMacro(0, 'Keep Me')
  await until(async () => (await cells().nth(0).locator('.macro-label').innerText()) === 'Keep Me', 'macro not placed')
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.edit-form input.number-input').nth(0).fill('3')
  await win.locator('.save-btn').click()
  await until(async () => (await cells().count()) === 60, `expected 3x20 = 60 cells, got ${await cells().count()}`)
  const label = await cells().nth(0).locator('.macro-label').innerText()
  assert(label === 'Keep Me', `macro in cell 0 is now "${label}"`)
})
await check('SC-10', 'dropdown lists every screen and switching swaps the grid', async () => {
  const names = await screenNames()
  assert(names.join(',') === 'Screen,Second', `dropdown shows ${JSON.stringify(names)}`)
  const sel = win.locator('select.screen-select')
  const ids = await sel.locator('option').evaluateAll((os) => os.map((o) => o.value))
  await sel.selectOption(ids[0])
  await until(async () => (await cells().count()) === 15, 'grid did not swap to the first screen')
  await sel.selectOption(ids[1])
  await until(async () => (await cells().count()) === 60, 'grid did not swap back')
})
await check('SC-07', 'delete prompts with a confirm naming the screen; cancel keeps it', async () => {
  dialogAction = 'dismiss'
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.delete-btn').click()
  await win.waitForTimeout(600)
  assert(lastDialog.includes('Second'), `confirm message did not name the screen: "${lastDialog}"`)
  assert((await screenNames()).includes('Second'), 'screen was deleted despite cancelling')
  if (await win.locator('.modal-container').count()) await win.locator('.cancel-btn').click()
})
await check('SC-08/SC-09', 'confirming deletes the screen, its macros, and selects the first remaining', async () => {
  dialogAction = 'accept'
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.delete-btn').click()
  await until(async () => !(await screenNames()).includes('Second'), 'screen was not deleted')
  const names = await screenNames()
  assert(names.length === 1 && names[0] === 'Screen', `remaining screens: ${JSON.stringify(names)}`)
  await until(async () => (await cells().count()) === 15, 'first remaining screen was not selected')
})

sec('D. Macros (MC)')
await check('MC-01', 'tapping an empty cell opens "Create Macro" pre-filled', async () => {
  await cells().nth(2).locator('button.macro.edit').click()
  await win.waitForSelector('.modal-container')
  assert((await title()) === 'Create Macro', `modal title was "${await title()}"`)
  const n = await win.locator('.edit-form input[type=text]').first().inputValue()
  assert(n === 'New Macro', `name pre-filled as "${n}"`)
  await win.locator('.cancel-btn').click()
})
await check('MC-02', 'a saved macro lands in the tapped cell', async () => {
  await makeMacro(2, 'Cell Two')
  await until(
    async () => (await cells().nth(2).locator('.macro-label').innerText()) === 'Cell Two',
    'macro not in cell 2',
  )
  const other = await cells().nth(0).locator('.macro-label').innerText()
  assert(other === 'Empty', `cell 0 unexpectedly holds "${other}"`)
})
await check('MC-03', 'tapping a filled cell opens "Edit Macro" with its values', async () => {
  await cells().nth(2).locator('button.macro.edit').click()
  await win.waitForSelector('.modal-container')
  assert((await title()) === 'Edit Macro', `modal title was "${await title()}"`)
  const n = await win.locator('.edit-form input[type=text]').first().inputValue()
  assert(n === 'Cell Two', `name was "${n}"`)
  await win.locator('.cancel-btn').click()
})
await check('MC-04', 'the icon picker opens, searches, and updates the preview', async () => {
  await cells().nth(2).locator('button.macro.edit').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.small-btn').click()
  const picker = win.locator('.modal-container', { has: win.locator('.modal-title', { hasText: 'Select an Icon' }) })
  await picker.waitFor({ timeout: 8000 })
  const search = picker.locator('.modal-search input')
  assert(await search.count(), 'icon picker has no search input')
  await search.fill('star')
  await win.waitForTimeout(1500)
  const items = picker.locator('.icon-item')
  const n = await items.count()
  assert(n > 0, 'icon search for "star" returned no results')
  const chosen = await items.first().getAttribute('title')
  await items.first().click({ timeout: 5000 })
  await until(async () => !(await picker.count()), 'icon picker did not close after selecting')
  const preview = win.locator('.icon-preview .preview-icon')
  assert((await preview.count()) > 0, 'macro modal lost its icon preview')
  console.log(`        (searched "star", ${n} results, picked ${chosen})`)
  await closeModals()
})
await check('MC-06', 'switching the action type replaces the parameter fields', async () => {
  await cells().nth(2).locator('button.macro.edit').click()
  await win.waitForSelector('.modal-container')
  await pickAction('Shell Command')
  await win.waitForTimeout(300)
  const shellFields = await win.locator('.edit-form label').allInnerTexts()
  assert(shellFields.includes('Command'), `Shell Command fields were ${JSON.stringify(shellFields)}`)
  await pickAction('Send Notification')
  await win.waitForTimeout(300)
  const notifyFields = await win.locator('.edit-form label').allInnerTexts()
  assert(!notifyFields.includes('Command'), 'the Command field survived a change of action type')
  assert(notifyFields.includes('Title'), `Send Notification fields were ${JSON.stringify(notifyFields)}`)
  await win.locator('.cancel-btn').click()
})
await check('MC-08', 'deleting a macro prompts and empties the cell', async () => {
  dialogAction = 'accept'
  await cells().nth(2).locator('button.macro.edit').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.delete-btn').click()
  await until(
    async () => (await cells().nth(2).locator('.macro-label').innerText()) === 'Empty',
    'cell was not emptied',
  )
})
skip(
  'MC-10/MC-11',
  'move a macro between cells',
  'drag and drop is not yet automated here; check by hand in the editor',
)

sec('H. Settings (SE)')
await check('SE-01', 'the page reflects stored settings', async () => {
  await goto('/editor/settings')
  await win.waitForSelector('.settings-page')
  const rows = await win.locator('.grid-input').nth(0).inputValue()
  const cols = await win.locator('.grid-input').nth(1).inputValue()
  assert(rows === '3' && cols === '5', `settings show ${rows}x${cols}, expected 3x5`)
})
await check('SE-03', 'Cancel resets the fields but stays on the page', async () => {
  await win.locator('.grid-input').nth(0).fill('7')
  await win.locator('.cancel-btn').click()
  await win.waitForTimeout(400)
  assert(win.url().endsWith('/editor/settings'), `Cancel navigated to ${win.url()}`)
  const rows = await win.locator('.grid-input').nth(0).inputValue()
  assert(rows === '3', `field reset to ${rows}, expected 3`)
})
await check('SE-05/SE-02', 'rows/columns clamp to 1..20 on save, then it navigates to /editor', async () => {
  await win.locator('.grid-input').nth(0).fill('99')
  await win.locator('.grid-input').nth(1).fill('0')
  await win.locator('.save-btn').click()
  await until(async () => win.url().endsWith('/editor'), `Save did not navigate home (at ${win.url()})`)
  await goto('/editor/settings')
  await win.waitForSelector('.settings-page')
  const rows = await win.locator('.grid-input').nth(0).inputValue()
  const cols = await win.locator('.grid-input').nth(1).inputValue()
  assert(rows === '20' && cols === '1', `clamped to ${rows}x${cols}, expected 20x1`)
})
await check('SE-13', 'Button haptics persists', async () => {
  // Settings autosave; reload to verify.
  const openRemote = async () => {
    await win.locator('.sidebar-item-button', { hasText: 'Remote' }).click()
    await win.waitForSelector('.setting-row')
  }
  const row = () => win.locator('.setting-row', { hasText: 'Button haptics' })
  const box = () => row().locator('input[type=checkbox]')
  await openRemote()
  const before = await box().isChecked()
  await row().locator('.switch').click()
  await until(async () => (await box().isChecked()) === !before, 'haptics toggle did not flip')
  await win.reload()
  await win.waitForSelector('.settings-page')
  await openRemote()
  await until(async () => (await box().isChecked()) === !before, 'Button haptics did not persist')
  // Restore original value.
  await row().locator('.switch').click()
  await until(async () => (await box().isChecked()) === before, 'haptics restore did not flip')
})
await check('SE-08', 'Swipe to change screens persists', async () => {
  // Addressed by label, not position: the tray work inserted a row into General
  // and silently moved this toggle from index 3 to 4, so the check was clicking
  // the inert Button haptics switch instead.
  const row = () => win.locator('.setting-row', { hasText: 'Swipe to change screens' })
  const swipe = () => row().locator('input[type=checkbox]')
  const before = await swipe().isChecked()
  await row().locator('.switch').click()
  await until(async () => (await swipe().isChecked()) === !before, 'swipe toggle did not flip')
  await win.locator('.save-btn').click()
  await until(async () => win.url().endsWith('/editor'), 'save did not navigate')
  await goto('/editor/settings')
  await win.waitForSelector('.settings-page')
  const after = await swipe().isChecked()
  assert(after === !before, `swipe toggle did not persist (was ${before}, now ${after})`)
  if ((await swipe().isChecked()) !== before) {
    await row().locator('.switch').click()
  }
  await win.locator('.save-btn').click()
  await until(async () => win.url().endsWith('/editor'), 'restore did not navigate')
})

/** A non-loopback address of this computer, to stand in for another device on the network. */
const lanAddress = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? null

sec('E. Pairing (PA)')
await check('PA-23', 'the app claims a fresh install by itself and lands on the editor', async () => {
  // launch() already waited for the editor URL; this is what that rests on.
  assert(/\/editor(\/|$|\?)/.test(win.url()), `the window is at ${win.url()}`)
  assert(!fs.existsSync(path.join(DATA, 'bootstrap.json')), 'bootstrap.json is still there: the install was not claimed')
  const bare = await (await fetch(`${BASE}/api/session`)).json()
  assert(bare.claimed === true && bare.claimOpen === false && bare.device === null, `bare session: ${JSON.stringify(bare)}`)
  const mine = await win.evaluate(async () => (await fetch('/api/session')).json())
  assert(mine.device?.role === 'editor', `the app's own session is ${JSON.stringify(mine.device)}`)
})
await check('PA-04/PA-05', 'the pairing panel shows a URL with no token, a QR on the selection and a ready pairing mode', async () => {
  await goto('/editor/devices?pair')
  await win.waitForSelector('.pair-panel')
  await win.waitForTimeout(1200)
  const empty = await win.locator('.status-empty').count()
  if (empty) {
    assert((await win.locator('.status-empty').innerText()).includes('No private LAN IPv4'), 'wrong empty text')
    return
  }
  const cards = win.locator('.interface-card')
  assert((await cards.count()) > 0, 'no interfaces listed')
  const url = (await cards.first().locator('a.link').innerText()).trim()
  assert(
    new RegExp(`^http://\\d+\\.\\d+\\.\\d+\\.\\d+:${HTTP_PORT}/$`).test(url),
    `URL shape was "${url}", expected the plain address with no token or path`,
  )
  assert(!/token|\?/.test(url), `the URL carries a credential: ${url}`)
  assert((await win.locator('canvas, img[src^="data:image"], svg').count()) > 0, 'no QR rendered for the selected card')
  await until(async () => (await win.locator('.mode-card.is-on').count()) > 0, 'pairing mode never turned on')
  assert((await win.locator('.mode-card').innerText()).includes('Ready to pair'), 'the pairing panel is not ready to pair')
  console.log(`        (${url}, and the page is sending heartbeats)`)
})

// PA-30/PA-31 since the per-device auth: the boundary is the credential, not the
// address. A device on the network with no cookie is sent to `/` from the
// editor, and claiming to be local does not change that.
await check('PA-30/PA-31', 'a device on the network with no cookie is turned away from the editor', async () => {
  const lan = lanAddress()
  assert(lan, 'no LAN interface to test against')
  const refused = []
  for (const route of ['/editor', '/editor/devices', '/editor/settings']) {
    const res = await fetch(`http://${lan}:${HTTP_PORT}${route}`, { redirect: 'manual' })
    assert(res.status === 302 && res.headers.get('location') === '/', `${route} returned ${res.status} to a bare LAN client`)
    refused.push(`${route} ${res.status}`)
  }
  const remote = await fetch(`http://${lan}:${HTTP_PORT}/remote`, { redirect: 'manual' })
  assert(remote.status === 302 && remote.headers.get('location') === '/', `/remote returned ${remote.status} to a bare LAN client`)
  assert((await fetch(`http://${lan}:${HTTP_PORT}/api/ip`)).status === 401, '/api/ip was served to a bare LAN client')
  // The real socket address and the cookie decide this, never a header.
  const spoofed = await fetch(`http://${lan}:${HTTP_PORT}/editor`, {
    redirect: 'manual',
    headers: { 'x-forwarded-for': '127.0.0.1' },
  })
  assert(spoofed.status === 302, `a spoofed x-forwarded-for returned ${spoofed.status}`)
  // The same pages are open to this window, which holds the editor's cookie.
  const mine = await win.evaluate(async () => (await fetch('/api/ip')).status)
  assert(mine === 200, `the app's own /api/ip returned ${mine}`)
  console.log(`        (no cookie: ${refused.join(', ')}; spoofed x-forwarded-for: ${spoofed.status})`)
})

// PA-30: only pages are gated. Built assets reveal nothing beyond the bundle a
// paired client already downloads, and the unpaired pages need them to load.
await check('PA-30', 'bundled assets are served to a device with no cookie', async () => {
  const lan = lanAddress()
  assert(lan, 'no LAN interface to test against')
  const page = await (await fetch(`http://${lan}:${HTTP_PORT}/`)).text()
  const asset = page.match(/\/_nuxt\/[A-Za-z0-9._-]+\.js/)?.[0]
  assert(asset, 'no bundled script found on the page to test with')
  const res = await fetch(`http://${lan}:${HTTP_PORT}${asset}`)
  assert(res.status === 200, `${asset} returned ${res.status} without a cookie`)
  console.log(`        (${asset} → ${res.status})`)
})

await check('PA-30', '/ goes to the editor for this device, and the MacroPad page is open to it', async () => {
  await goto('/')
  await until(async () => /\/editor(\/|$|\?)/.test(win.url()), `/ landed on ${win.url()}`)
  await goto('/remote')
  assert(win.url().includes('/remote'), `/remote landed on ${win.url()}`)
  await goto('/editor')
})

await check('PA-35', 'the Devices page lists this device', async () => {
  await goto('/editor/devices')
  await win.waitForSelector('.devices-page')
  assert((await win.locator('[role=tab][aria-selected=true]').innerText()).startsWith('Remotes'), 'Devices does not open on Remotes')
  await win.locator('[role=tab]', { hasText: 'Editors' }).click()
  await until(async () => (await win.locator('.device').count()) > 0, 'no devices listed')
  const mine = win.locator('.device', { has: win.locator('.badge', { hasText: 'This device' }) })
  assert((await mine.count()) === 1, `expected one "This device" card, found ${await mine.count()}`)
  const text = await mine.innerText()
  const panel = await win.locator('[role=tabpanel]', { has: mine }).getAttribute('id')
  assert(panel === 'panel-editor', `this device is listed in ${panel}, not the Editors tab`)
  assert(/Online/i.test(text), `this device's card does not say online: ${text}`)
})

sec('F. Runtime screen (RT)')
await check('RT-05/RT-04', 'runtime taps never open the editor and empty cells are inert', async () => {
  await goto('/editor')
  await makeMacro(0, 'Runner', 'Shell Command', [`touch "${MARKER}"`])
  await goto('/remote')
  await win.waitForSelector('.grid-item')
  await cells().nth(1).click()
  await win.waitForTimeout(400)
  assert((await win.locator('.modal-container').count()) === 0, 'an empty runtime cell opened a modal')
  await cells().nth(0).click()
  await win.waitForTimeout(400)
  assert((await win.locator('.modal-container').count()) === 0, 'tapping a runtime macro opened the edit modal')
})
await check('RT-01', 'tapping a macro on the runtime screen runs the action on the host', async () => {
  await until(() => fs.existsSync(MARKER), 'the shell action never ran', 8000)
})
await check('RT-12', 'runtime with zero screens renders blank with no message', async () => {
  await goto('/editor')
  dialogAction = 'accept'
  await win.locator('button.btn-secondary').click()
  await win.waitForSelector('.modal-container')
  await win.locator('.delete-btn').click()
  await until(async () => (await win.locator('.empty-state').count()) > 0, 'editor did not reach the empty state')
  const text = await win.locator('.empty-state').innerText()
  assert(text.includes('No screens yet'), `editor empty state read "${text}"`)
  await goto('/remote')
  const blank = await win.locator('.empty-state').count()
  assert(blank === 1, `runtime with no screens rendered ${blank} empty-state elements`)
})

await app.close().catch(() => {})

// The app stops a master it started. One left behind would hold the ports against the next run.
const stopped = await until(
  async () => (await portFree(HTTP_PORT)) && (await portFree(WS_PORT)),
  `the master is still listening on ${HTTP_PORT}/${WS_PORT} after the app quit`,
  8000,
).then(
  () => true,
  (e) => {
    console.log(`\nWARNING: ${e.message}. Stop whatever holds those ports before running again.`)
    return false
  },
)
if (!stopped) results.push({ id: 'EXIT', ok: false, err: 'the app left its master running' })

const failed = results.filter((r) => r.ok === false)
const passed = results.filter((r) => r.ok === true)
const skipped = results.filter((r) => r.skip)
console.log(`\n${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped`)
if (failed.length) {
  console.log('\nFailures:')
  for (const f of failed) console.log(`  ${f.id}: ${f.err}`)
}
process.exit(failed.length ? 1 : 0)
