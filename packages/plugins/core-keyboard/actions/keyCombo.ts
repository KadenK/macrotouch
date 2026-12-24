import { ActionType, defineAction, type Parameters } from '../../../plugin-sdk/index'
import { findKey, parseCombo } from '../utils/keys'
import { sendLinuxInput } from '../utils/linuxInput'
import { escapeSendKeys, sendKeys } from '../utils/sendKeys'
import { windowsKeyEvents } from '../utils/windowsKeyEvents'

/** How a key is said to be held down while another one is pressed. */
const MODIFIERS = new Map([
  ['control', { appleScript: 'control down', sendKeys: '^', xdotool: 'ctrl' }],
  ['shift', { appleScript: 'shift down', sendKeys: '+', xdotool: 'shift' }],
  ['option', { appleScript: 'option down', sendKeys: '%', xdotool: 'alt' }],
  ['command', { appleScript: 'command down', sendKeys: '', xdotool: 'super' }],
])

/** The keys to hold down, and the one to press. */
interface Combo {
  held: string[]
  key: string
}

function readCombo(parameters: Parameters): Combo {
  const keys = typeof parameters?.keys === 'string' ? parseCombo(parameters.keys) : []
  const key = keys.pop()
  if (!key) throw new Error('No keys are set')
  return { held: [...new Set(keys)], key }
}

const heldAs = (held: string[], tool: 'appleScript' | 'sendKeys' | 'xdotool') =>
  held.flatMap((name) => MODIFIERS.get(name)?.[tool] ?? [])

function appleScript({ held, key }: Combo): string {
  const { mac } = findKey(key)
  const press = mac === undefined ? `keystroke "${key.replace(/[\\"]/g, '\\$&')}"` : `key code ${mac}`
  const using = heldAs(held, 'appleScript').join(', ')
  return `tell application "System Events" to ${press}${using && ` using {${using}}`}`
}

function sendKeysSequence({ held, key }: Combo): string {
  const press = findKey(key).sendKeys ?? (key.length === 1 ? escapeSendKeys(key) : `{${key.toUpperCase()}}`)
  return heldAs(held, 'sendKeys').join('') + press
}

/** Each key's number with 1 for down or 0 for up, or undefined when ydotool has no number for the key. */
function ydotoolEvents({ held, key }: Combo): string[] | undefined {
  const { linux } = findKey(key)
  if (linux === undefined) return undefined
  const codes = held.flatMap((name) => findKey(name).linux ?? [])
  return [
    ...codes.map((code) => `${code}:1`),
    `${linux}:1`,
    `${linux}:0`,
    ...codes.reverse().map((code) => `${code}:0`),
  ]
}

const action = defineAction({
  id: 'keyCombo',
  label: 'Key Combo',
  description: 'Press a combination of keys.',
  icon: 'ic:baseline-keyboard',
  settings: [
    {
      key: 'keys',
      label: 'Keys',
      type: ActionType.KeyCombo,
    },
  ],
  impl: {
    darwin: async (parameters, ctx) => {
      await ctx.spawn('osascript', ['-e', appleScript(readCombo(parameters))])
    },
    win32: async (parameters, ctx) => {
      const combo = readCombo(parameters)
      // SendKeys has no Windows key, and can't press a key like Ctrl alone.
      if (combo.held.includes('command') || MODIFIERS.has(combo.key))
        await ctx.spawn('powershell', ['-NoProfile', '-Command', windowsKeyEvents(combo.held, combo.key)])
      else await sendKeys(ctx, sendKeysSequence(combo))
    },
    linux: async (parameters, ctx) => {
      const combo = readCombo(parameters)
      const events = ydotoolEvents(combo)
      await sendLinuxInput(
        ctx,
        {
          xdotool: [
            'key',
            '--clearmodifiers',
            [...heldAs(combo.held, 'xdotool'), findKey(combo.key).x11 ?? combo.key].join('+'),
          ],
          ...(events ? { ydotool: ['key', ...events] } : {}),
        },
        'Neither xdotool nor ydotool could execute the key combo',
      )
    },
  },
})

export default action
