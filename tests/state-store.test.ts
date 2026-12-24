import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StateCommand, StatePatch } from '../packages/shared/protocol'
import type { Macro, MacroScreen } from '../packages/shared/types'
import { StateStore, isProtocolError } from '../src/master-server/state-store'

const macro = (id: string) => ({ id, name: id }) as Macro
const screen = (rows: number, columns: number, macroRows: string[][]) =>
  ({
    id: 's',
    name: 'S',
    size: { rows, columns },
    macroRows: macroRows.map((macrosIds) => ({ macrosIds })),
  }) as MacroScreen

/** A store with these cells filled, and a way to edit it that fails when the edit is refused. */
function setUp(...args: Parameters<typeof screen>) {
  const store = new StateStore({ macros: {}, screens: {} })
  const edit = (command: StateCommand): StatePatch => {
    const result = store.applyCommand(command)
    assert.ok(!isProtocolError(result), JSON.stringify(result))
    return result
  }
  for (const id of args[2].flat()) if (id) edit({ type: 'upsert-macro', macro: macro(id) })
  edit({ type: 'upsert-screen', screen: screen(...args) })
  const cells = () => store.getState().screens.s!.macroRows.map((row) => row.macrosIds)
  return { store, edit, cells }
}

test('a cell that is not on the screen is refused, also in a row left over from a larger grid', () => {
  const { store } = setUp(1, 2, [
    ['a', ''],
    ['b', ''],
  ])
  const position = { row: 1, column: 1 }
  for (const command of [
    { type: 'upsert-macro', macro: macro('new'), placement: { screenId: 's', position } },
    { type: 'move-macro', screenId: 's', from: { row: 0, column: 0 }, to: position },
    { type: 'delete-macro', screenId: 's', position: { row: 0, column: 2 } },
  ] satisfies StateCommand[]) {
    const result = store.applyCommand(command)
    assert.ok(isProtocolError(result) && result.code === 'invalid-message', command.type)
  }
  assert.equal(store.getState().macros.new, undefined, 'a refused edit changes nothing')
})

test('a patch has everything an edit touched, and null for what is gone', () => {
  const { store, edit, cells } = setUp(1, 3, [['a', 'b', '']])
  assert.deepEqual(Object.keys(edit({ type: 'upsert-macro', macro: macro('a') })).sort(), ['macros', 'type'])

  edit({ type: 'move-macro', screenId: 's', from: { row: 0, column: 0 }, to: { row: 0, column: 1 } })
  assert.deepEqual(cells(), [['b', 'a', '']], 'swapped')

  const deleted = edit({ type: 'delete-macro', screenId: 's', position: { row: 0, column: 0 } })
  assert.deepEqual(deleted.macros, { b: null })
  assert.deepEqual(cells(), [['', 'a', '']])

  const gone = edit({ type: 'delete-screen', screenId: 's' })
  assert.deepEqual(gone, { type: 'state-patch', screens: { s: null }, macros: { a: null } })
  assert.deepEqual(store.getState(), { macros: {}, screens: {} })
})
