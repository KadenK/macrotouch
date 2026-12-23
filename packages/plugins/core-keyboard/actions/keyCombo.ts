import { ActionType, defineAction, type Parameters } from '../../../plugin-sdk'
import { sendLinuxInput } from '../utils/linuxInput'

const macSpecialKeys: Record<string, number> = {
  enter: 36,
  return: 36,
  tab: 48,
  space: 49,
  backspace: 51,
  delete: 117,
  escape: 53,
  esc: 53,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
}

const windowsSpecialKeys: Record<string, string> = {
  enter: '{ENTER}',
  return: '{ENTER}',
  tab: '{TAB}',
  space: ' ',
  backspace: '{BACKSPACE}',
  delete: '{DELETE}',
  escape: '{ESC}',
  esc: '{ESC}',
  left: '{LEFT}',
  right: '{RIGHT}',
  down: '{DOWN}',
  up: '{UP}',
}

const linuxSpecialKeys: Record<string, string> = {
  enter: 'Return',
  return: 'Return',
  tab: 'Tab',
  space: 'space',
  backspace: 'BackSpace',
  delete: 'Delete',
  escape: 'Escape',
  esc: 'Escape',
  left: 'Left',
  right: 'Right',
  down: 'Down',
  up: 'Up',
}

const modifierAliases: Record<string, string> = {
  ctrl: 'control',
  control: 'control',
  cmd: 'command',
  command: 'command',
  meta: 'command',
  win: 'command',
  windows: 'command',
  option: 'option',
  alt: 'option',
  shift: 'shift',
}

const ydotoolKeyCodes: Record<string, number> = {
  // modifiers
  control: 29,
  shift: 42,
  option: 56,
  command: 125,

  // letters
  a: 30,
  b: 48,
  c: 46,
  d: 32,
  e: 18,
  f: 33,
  g: 34,
  h: 35,
  i: 23,
  j: 36,
  k: 37,
  l: 38,
  m: 50,
  n: 49,
  o: 24,
  p: 25,
  q: 16,
  r: 19,
  s: 31,
  t: 20,
  u: 22,
  v: 47,
  w: 17,
  x: 45,
  y: 21,
  z: 44,

  // digits
  '1': 2,
  '2': 3,
  '3': 4,
  '4': 5,
  '5': 6,
  '6': 7,
  '7': 8,
  '8': 9,
  '9': 10,
  '0': 11,

  // special keys
  enter: 28,
  return: 28,
  tab: 15,
  space: 57,
  backspace: 14,
  delete: 111,
  escape: 1,
  esc: 1,
  left: 105,
  right: 106,
  down: 108,
  up: 103,
  home: 102,
  end: 107,
  pageup: 104,
  pagedown: 109,
  insert: 110,
  pause: 119,
  printscreen: 99,
  scrolllock: 70,
  capslock: 58,
  numlock: 69,

  // punctuation, by its key on a US keyboard, shifted or not
  '-': 12,
  _: 12,
  '=': 13,
  '[': 26,
  '{': 26,
  ']': 27,
  '}': 27,
  '\\': 43,
  '|': 43,
  ';': 39,
  ':': 39,
  "'": 40,
  '"': 40,
  '`': 41,
  '~': 41,
  ',': 51,
  '<': 51,
  '.': 52,
  '>': 52,
  '/': 53,
  '?': 53,

  // numpad
  numpad0: 82,
  numpad1: 79,
  numpad2: 80,
  numpad3: 81,
  numpad4: 75,
  numpad5: 76,
  numpad6: 77,
  numpad7: 71,
  numpad8: 72,
  numpad9: 73,
  numpadadd: 78,
  numpadsubtract: 74,
  numpadmultiply: 55,
  numpaddivide: 98,
  numpaddecimal: 83,
  numpadenter: 96,

  // function keys
  f1: 59,
  f2: 60,
  f3: 61,
  f4: 62,
  f5: 63,
  f6: 64,
  f7: 65,
  f8: 66,
  f9: 67,
  f10: 68,
  f11: 87,
  f12: 88,
}

const buildYdotoolSequence = (modifiers: string[], key: string): string[] => {
  const sequence: string[] = []
  const uniqueModifiers = [...new Set(modifiers)]

  const getKeyCode = (token: string): number | undefined => {
    const normalized = token.toLowerCase()
    return ydotoolKeyCodes[normalized]
  }

  for (const modifier of uniqueModifiers) {
    const code = getKeyCode(modifier)
    if (code !== undefined) {
      sequence.push(`${code}:1`)
    }
  }

  const keyCode = getKeyCode(key)
  if (keyCode === undefined) {
    return []
  }

  sequence.push(`${keyCode}:1`, `${keyCode}:0`)

  for (const modifier of [...uniqueModifiers].reverse()) {
    const code = getKeyCode(modifier)
    if (code !== undefined) {
      sequence.push(`${code}:0`)
    }
  }

  return sequence
}

const normalizeToken = (token: string) => token.trim().toLowerCase().replace(/\s+/g, '')

const splitCombo = (combo: string) =>
  combo
    .split(/[+\s]+/)
    .map(normalizeToken)
    .filter(Boolean)

const escapeAppleScriptText = (text: string) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const buildAppleScript = (modifiers: string[], key: string) => {
  const modifierList = modifiers
    .map((modifier) => {
      if (modifier === 'control') return 'control down'
      if (modifier === 'option') return 'option down'
      if (modifier === 'shift') return 'shift down'
      if (modifier === 'command') return 'command down'
      return undefined
    })
    .filter(Boolean)

  const scriptModifiers = modifierList.length > 0 ? ` using {${modifierList.join(', ')}}` : ''
  const specialKeyCode = macSpecialKeys[key]
  if (specialKeyCode) {
    return `tell application "System Events" to key code ${specialKeyCode}${scriptModifiers}`
  }

  return `tell application "System Events" to keystroke "${escapeAppleScriptText(key)}"${scriptModifiers}`
}

const buildWindowsSequence = (modifiers: string[], key: string) => {
  const modifierTokens = modifiers
    .map((modifier) => {
      if (modifier === 'control') return '^'
      if (modifier === 'shift') return '+'
      if (modifier === 'option') return '%'
      return ''
    })
    .join('')

  const specialKey = windowsSpecialKeys[key]
  if (specialKey) {
    return `${modifierTokens}${specialKey}`
  }

  if (key.length === 1) {
    return `${modifierTokens}${key}`
  }

  return `${modifierTokens}{${key.toUpperCase()}}`
}

/** Windows virtual-key codes. */
const windowsVirtualKeys: Record<string, number> = {
  control: 0x11,
  shift: 0x10,
  option: 0x12,
  command: 0x5b,
  enter: 0x0d,
  return: 0x0d,
  tab: 0x09,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  escape: 0x1b,
  esc: 0x1b,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  insert: 0x2d,
}

/** Keys needing the extended flag. */
const windowsExtendedKeys = new Set([0x5b, 0x2e, 0x25, 0x26, 0x27, 0x28, 0x24, 0x23, 0x21, 0x22, 0x2d])

const windowsKeyCode = (key: string): number | undefined => {
  if (windowsVirtualKeys[key] !== undefined) return windowsVirtualKeys[key]
  if (/^[a-z0-9]$/.test(key)) return key.toUpperCase().charCodeAt(0)
  const fn = /^f([1-9]|1[0-2])$/.exec(key)
  return fn ? 0x6f + Number(fn[1]) : undefined
}

/** SendKeys has no Windows key. */
const buildWindowsKeyEvents = (modifiers: string[], key: string): string => {
  const mods = [...new Set(modifiers)].map((m) => windowsVirtualKeys[m]).filter((code) => code !== undefined)
  const code = windowsKeyCode(key)
  const keyExpr =
    code !== undefined
      ? String(code)
      : key.length === 1
        ? `([MT.Keys]::VkKeyScan([char]${key.charCodeAt(0)}) -band 0xFF)`
        : undefined
  if (keyExpr === undefined) throw new Error(`Unknown key: ${key}`)
  return [
    `Add-Type -Namespace MT -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.UIntPtr e); [DllImport("user32.dll")] public static extern short VkKeyScan(char c); [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint c, uint t);'`,
    `$ext = @(${[...windowsExtendedKeys].join(',')})`,
    // Shell hotkeys ignore instant presses.
    `function Send($k, $up) { $f = 0; if ($ext -contains $k) { $f = 1 }; if ($up) { $f = $f -bor 2 }; [MT.Keys]::keybd_event([byte]$k, [byte][MT.Keys]::MapVirtualKey($k, 0), $f, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }`,
    `$mods = @(${mods.join(',')}); $key = ${keyExpr}`,
    `foreach ($m in $mods) { Send $m $false }; Send $key $false; Send $key $true`,
    `[array]::Reverse($mods); foreach ($m in $mods) { Send $m $true }`,
  ].join('; ')
}

const buildLinuxSequence = (modifiers: string[], key: string) => {
  const modifierTokens = modifiers
    .map((modifier) => {
      if (modifier === 'control') return 'ctrl'
      if (modifier === 'shift') return 'shift'
      if (modifier === 'option') return 'alt'
      if (modifier === 'command') return 'super'
      return ''
    })
    .filter(Boolean)

  const specialKey = linuxSpecialKeys[key]
  const keyToken = specialKey || (key.length === 1 ? key : key)
  return [...modifierTokens, keyToken].join('+')
}

const parseKeys = (parameters: Parameters) => {
  const rawKeys = parameters?.keys
  if (!rawKeys || typeof rawKeys !== 'string') throw new Error('Missing or invalid keys parameter')
  const tokens = splitCombo(rawKeys)
  const key = tokens.pop()
  if (!key) throw new Error('No key provided')
  return { modifiers: tokens.map((token) => modifierAliases[token] || token), key }
}

const action = defineAction({
  id: 'keyCombo',
  label: 'Key Combo',
  description: 'Press a combination of keys.',
  icon: 'ic:baseline-keyboard',
  actionFields: [
    {
      key: 'keys',
      label: 'Keys',
      type: ActionType.KeyCombo,
    },
  ],
  impl: {
    darwin: async (parameters, ctx) => {
      const { modifiers, key } = parseKeys(parameters)
      const script = buildAppleScript(modifiers, key)
      await ctx.spawn('osascript', ['-e', script])
    },
    win32: async (parameters, ctx) => {
      const { modifiers, key } = parseKeys(parameters)
      if (modifiers.includes('command')) {
        await ctx.spawn('powershell', ['-NoProfile', '-Command', buildWindowsKeyEvents(modifiers, key)])
        return
      }
      const sequence = buildWindowsSequence(modifiers, key)
      const command = `[void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.SendKeys]::SendWait('${sequence.replace(/'/g, "''")}')`
      await ctx.spawn('powershell', ['-NoProfile', '-Command', command])
    },
    linux: async (parameters, ctx) => {
      const { modifiers, key } = parseKeys(parameters)
      const ydotoolSequence = buildYdotoolSequence(modifiers, key)
      await sendLinuxInput(
        ctx,
        {
          xdotool: ['key', '--clearmodifiers', buildLinuxSequence(modifiers, key)],
          ...(ydotoolSequence.length ? { ydotool: ['key', ...ydotoolSequence] } : {}),
        },
        'Neither xdotool nor ydotool could execute the key combo',
      )
    },
  },
})

export default action
