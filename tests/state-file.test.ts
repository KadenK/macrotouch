import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { createMacroScreen } from '../packages/shared/types'
import { resolveDataRoot } from '../src/action-server/data-root'
import { StateFile } from '../src/master-server/state-file'
import { tempDir } from './helpers/plugins'

const color = { r: 0, g: 0, b: 0 }
const screen = createMacroScreen('Home', { rows: 2, columns: 2 }, color, color, color)

test('an unreadable state is kept, and the copy from the last start takes its place', async (t) => {
  const data = await tempDir(t)
  const file = path.join(data, 'state.json')
  const first = new StateFile(data)
  const state = first.load()
  assert.deepEqual(state.screens, {})
  state.screens[screen.id] = screen
  first.save(state)
  await first.flush()
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)

  const second = new StateFile(data)
  assert.ok(second.load().screens[screen.id])
  assert.equal(second.damaged, false)

  await writeFile(file, '{"macros": {')
  const third = new StateFile(data)
  assert.ok(third.load().screens[screen.id], 'restored from the copy')
  assert.equal(third.damaged, true)
  await third.flush()
  assert.ok(JSON.parse(await readFile(file, 'utf8')).screens[screen.id])
  assert.ok((await readdir(data)).some((name) => name.startsWith('state.json.corrupt-')))
})

test('the copy is only replaced by a state that can be used, and going without one loses nothing', async (t) => {
  const data = await tempDir(t)
  const file = path.join(data, 'state.json')
  const good = JSON.stringify({ macros: {}, screens: { [screen.id]: screen } })
  await writeFile(`${file}.bak`, good)
  await writeFile(file, '{"macros": {"x": null}, "screens": {}}')
  const first = new StateFile(data)
  assert.ok(first.load().screens[screen.id])
  await first.flush()

  // The copy can't be written where there is a folder.
  await rm(`${file}.bak`)
  await mkdir(`${file}.bak`)
  await writeFile(file, good)
  const second = new StateFile(data)
  assert.ok(second.load().screens[screen.id])
  assert.equal(second.damaged, false)
})

test('an install from before the data folder moved stays where it is', async (t) => {
  const { MACROTOUCH_DATA_DIR, XDG_DATA_HOME } = process.env
  t.after(() => {
    for (const [name, value] of Object.entries({ MACROTOUCH_DATA_DIR, XDG_DATA_HOME }))
      if (value === undefined) Reflect.deleteProperty(process.env, name)
      else process.env[name] = value
  })
  const xdg = await tempDir(t)
  delete process.env.MACROTOUCH_DATA_DIR
  process.env.XDG_DATA_HOME = xdg
  assert.equal(resolveDataRoot(), path.join(xdg, 'macrotouch'))
  await writeFile(path.join(xdg, 'devices.json'), '[]')
  assert.equal(resolveDataRoot(), xdg)
  await mkdir(path.join(xdg, 'macrotouch'))
  assert.equal(resolveDataRoot(), path.join(xdg, 'macrotouch'))
})
