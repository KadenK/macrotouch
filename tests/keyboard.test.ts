import assert from 'node:assert/strict'
import { test } from 'node:test'
import keyCombo from '../packages/plugins/core-keyboard/actions/keyCombo'
import type { ActionContext } from '../packages/plugin-sdk/index'
import { escapeSendKeys, quotePowerShell } from '../packages/plugins/core-keyboard/utils/sendKeys'

test('typed text reaches Windows as it is, whatever is in it', () => {
  assert.equal(escapeSendKeys('100% {a} ^+~ (b) [c]'), '100{%} {{}a{}} {^}{+}{~} {(}b{)} {[}c{]}')
  assert.equal(escapeSendKeys('one\r\ntwo\n'), 'one{ENTER}two{ENTER}')
  // PowerShell takes typographic quotes for quotes.
  assert.equal(quotePowerShell("it\u2019s \u2018so\u2019 'q'"), "'it\u2019\u2019s \u2018\u2018so\u2019\u2019 ''q'''")
})

/** What pressing `keys` runs on a system, without running it. */
async function commandFor(platform: 'win32' | 'darwin' | 'linux', keys: string): Promise<string> {
  const commands: string[] = []
  const spawn = async (command: string, args: string[]) => {
    commands.push([command, ...args].join(' '))
    // Leaves only xdotool, whichever of the two is tried first.
    if (command === 'ydotool') throw new Error('Not here')
    return ''
  }
  const ctx = { platform, spawn, log: { log() {}, warn() {}, error() {} } } as unknown as ActionContext
  await keyCombo.impl![platform]!({ keys }, ctx)
  return commands.at(-1)!
}

test('keys that the editor records have the name each system knows them by', async () => {
  assert.match(await commandFor('linux', 'ctrl+f5'), / ctrl\+F5$/)
  assert.match(await commandFor('linux', 'pageup'), / Page_Up$/)
  assert.match(await commandFor('linux', 'ctrl+/'), / ctrl\+slash$/)
  assert.match(await commandFor('linux', 'numpad3'), / KP_3$/)
  assert.match(await commandFor('darwin', 'f5'), /key code 96$/)
  assert.match(await commandFor('darwin', 'shift+home'), /key code 115 using \{shift down\}$/)
  assert.match(await commandFor('win32', 'ctrl+pagedown'), /'\^\{PGDN\}'/)
  // On its own, SendKeys takes it for Enter.
  assert.match(await commandFor('win32', '~'), /'\{~\}'/)
})

test('a combo with the Windows key goes down in order and up in reverse', async () => {
  const pressed = (script: string) =>
    [...script.matchAll(/\$k = (\d+); .*?, 0\), (\d), /g)].map(([, code, flags]) => [Number(code), Number(flags)])
  // The flags are 1 for an extended key and 2 for letting go.
  assert.deepEqual(pressed(await commandFor('win32', 'win+shift+left')), [
    [0x5b, 1],
    [0x10, 0],
    [0x25, 1],
    [0x25, 3],
    [0x10, 2],
    [0x5b, 3],
  ])
  await assert.rejects(commandFor('win32', 'win+hello'), /There is no key called hello/)
})
