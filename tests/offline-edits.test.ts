import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ClientToMasterMessage } from '../packages/shared/protocol'
import { createMacroScreen, type Macro } from '../packages/shared/types'
import { editsToSend, type MasterLayout } from '../src/app/utils/offlineEdits'

const color = { r: 0, g: 0, b: 0 }
const macro = (id: string, name = id) => ({ id, name }) as Macro

function layout(): MasterLayout {
  const home = createMacroScreen('Home', { rows: 1, columns: 3 }, color, color, color, 'home')
  const work = createMacroScreen('Work', { rows: 1, columns: 3 }, color, color, color, 'work')
  home.macroRows = [{ macrosIds: ['a', '', ''] }]
  work.macroRows = [{ macrosIds: ['b', '', ''] }]
  return { screens: { home, work }, macros: { a: macro('a'), b: macro('b') } }
}

const cell = (column: number) => ({ row: 0, column })
const edits: ClientToMasterMessage[] = [
  { type: 'delete-macro', screenId: 'home', position: cell(0) },
  { type: 'upsert-macro', macro: macro('n'), placement: { screenId: 'home', position: cell(1) } },
  { type: 'upsert-macro', macro: macro('n', 'renamed') },
  { type: 'upsert-macro', macro: macro('b', 'renamed') },
  { type: 'update-settings', settings: { buttonHaptics: false } },
]

test('offline edits are all sent when nobody else changed anything', () => {
  assert.deepEqual(editsToSend(edits, layout(), layout()), edits)
})

test('an offline edit is left out when its screen or macro was changed elsewhere', () => {
  const now = layout()
  // Another editor moved a and put c where it was: deleting that cell would delete c.
  now.screens.home!.macroRows = [{ macrosIds: ['c', '', 'a'] }]
  now.macros.c = macro('c')
  assert.deepEqual(editsToSend(edits, layout(), now), edits.slice(3))

  const removed = layout()
  delete removed.macros.b
  removed.screens.work!.macroRows = [{ macrosIds: ['', '', ''] }]
  assert.deepEqual(editsToSend(edits, layout(), removed), [...edits.slice(0, 3), edits[4]])
})
