/**
 * What each system calls a key. Only what differs from the key's own name has to be here: a character is typed as
 * itself where there is no entry for it.
 */
export interface Key {
  /** AppleScript's `key code`. */
  mac?: number
  /** Windows' virtual-key code, for the combos that SendKeys can't press. */
  windows?: number
  /** Windows tells this key from the one on the numpad with the same code by an extra flag. */
  extended?: true
  /** As SendKeys writes it. */
  sendKeys?: string
  /** As xdotool wants it: X11's name. */
  x11?: string
  /** For ydotool: the number in Linux's `input-event-codes.h`. */
  linux?: number
}

/** Keys that sit next to each other on the keyboard have numbers in a row on Linux. */
const linuxRow = (keys: string, first: number): [string, Key][] =>
  Array.from(keys, (key, i) => [key, { windows: key.toUpperCase().charCodeAt(0), linux: first + i }])

const MAC_FUNCTION_KEYS = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111]
const LINUX_FUNCTION_KEYS = [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88]
const MAC_NUMPAD = [82, 83, 84, 85, 86, 87, 88, 89, 91, 92]
const LINUX_NUMPAD = [82, 79, 80, 81, 75, 76, 77, 71, 72, 73]

const keys = new Map<string, Key>([
  ...linuxRow('1234567890', 2),
  ...linuxRow('qwertyuiop', 16),
  ...linuxRow('asdfghjkl', 30),
  ...linuxRow('zxcvbnm', 44),
  ...MAC_FUNCTION_KEYS.map((mac, i): [string, Key] => [
    `f${i + 1}`,
    { mac, windows: 0x70 + i, sendKeys: `{F${i + 1}}`, x11: `F${i + 1}`, linux: LINUX_FUNCTION_KEYS[i] },
  ]),
  ...MAC_NUMPAD.map((mac, i): [string, Key] => [
    `numpad${i}`,
    { mac, windows: 0x60 + i, sendKeys: `${i}`, x11: `KP_${i}`, linux: LINUX_NUMPAD[i] },
  ]),
  ...Object.entries<Key>({
    numpadadd: { mac: 69, windows: 0x6b, sendKeys: '{ADD}', x11: 'KP_Add', linux: 78 },
    numpadsubtract: { mac: 78, windows: 0x6d, sendKeys: '{SUBTRACT}', x11: 'KP_Subtract', linux: 74 },
    numpadmultiply: { mac: 67, windows: 0x6a, sendKeys: '{MULTIPLY}', x11: 'KP_Multiply', linux: 55 },
    numpaddivide: { mac: 75, windows: 0x6f, extended: true, sendKeys: '{DIVIDE}', x11: 'KP_Divide', linux: 98 },
    numpaddecimal: { mac: 65, windows: 0x6e, sendKeys: '.', x11: 'KP_Decimal', linux: 83 },
    numpadenter: { mac: 76, windows: 0x0d, extended: true, sendKeys: '{ENTER}', x11: 'KP_Enter', linux: 96 },

    control: { mac: 59, windows: 0x11, x11: 'Control_L', linux: 29 },
    shift: { mac: 56, windows: 0x10, x11: 'Shift_L', linux: 42 },
    option: { mac: 58, windows: 0x12, x11: 'Alt_L', linux: 56 },
    command: { mac: 55, windows: 0x5b, extended: true, x11: 'Super_L', linux: 125 },

    enter: { mac: 36, windows: 0x0d, sendKeys: '{ENTER}', x11: 'Return', linux: 28 },
    tab: { mac: 48, windows: 0x09, sendKeys: '{TAB}', x11: 'Tab', linux: 15 },
    space: { mac: 49, windows: 0x20, sendKeys: ' ', x11: 'space', linux: 57 },
    backspace: { mac: 51, windows: 0x08, sendKeys: '{BACKSPACE}', x11: 'BackSpace', linux: 14 },
    delete: { mac: 117, windows: 0x2e, extended: true, sendKeys: '{DELETE}', x11: 'Delete', linux: 111 },
    escape: { mac: 53, windows: 0x1b, sendKeys: '{ESC}', x11: 'Escape', linux: 1 },
    left: { mac: 123, windows: 0x25, extended: true, sendKeys: '{LEFT}', x11: 'Left', linux: 105 },
    right: { mac: 124, windows: 0x27, extended: true, sendKeys: '{RIGHT}', x11: 'Right', linux: 106 },
    down: { mac: 125, windows: 0x28, extended: true, sendKeys: '{DOWN}', x11: 'Down', linux: 108 },
    up: { mac: 126, windows: 0x26, extended: true, sendKeys: '{UP}', x11: 'Up', linux: 103 },
    home: { mac: 115, windows: 0x24, extended: true, sendKeys: '{HOME}', x11: 'Home', linux: 102 },
    end: { mac: 119, windows: 0x23, extended: true, sendKeys: '{END}', x11: 'End', linux: 107 },
    pageup: { mac: 116, windows: 0x21, extended: true, sendKeys: '{PGUP}', x11: 'Page_Up', linux: 104 },
    pagedown: { mac: 121, windows: 0x22, extended: true, sendKeys: '{PGDN}', x11: 'Page_Down', linux: 109 },
    insert: { mac: 114, windows: 0x2d, extended: true, sendKeys: '{INSERT}', x11: 'Insert', linux: 110 },
    pause: { windows: 0x13, sendKeys: '{BREAK}', x11: 'Pause', linux: 119 },
    printscreen: { windows: 0x2c, extended: true, sendKeys: '{PRTSC}', x11: 'Print', linux: 99 },
    scrolllock: { windows: 0x91, sendKeys: '{SCROLLLOCK}', x11: 'Scroll_Lock', linux: 70 },
    capslock: { mac: 57, windows: 0x14, sendKeys: '{CAPSLOCK}', x11: 'Caps_Lock', linux: 58 },
    numlock: { windows: 0x90, extended: true, sendKeys: '{NUMLOCK}', x11: 'Num_Lock', linux: 69 },

    // For ydotool, the key they are on on a US keyboard, shifted or not.
    '-': { x11: 'minus', linux: 12 },
    _: { x11: 'underscore', linux: 12 },
    '=': { x11: 'equal', linux: 13 },
    '[': { x11: 'bracketleft', linux: 26 },
    '{': { x11: 'braceleft', linux: 26 },
    ']': { x11: 'bracketright', linux: 27 },
    '}': { x11: 'braceright', linux: 27 },
    '\\': { x11: 'backslash', linux: 43 },
    '|': { x11: 'bar', linux: 43 },
    ';': { x11: 'semicolon', linux: 39 },
    ':': { x11: 'colon', linux: 39 },
    "'": { x11: 'apostrophe', linux: 40 },
    '"': { x11: 'quotedbl', linux: 40 },
    '`': { x11: 'grave', linux: 41 },
    '~': { x11: 'asciitilde', linux: 41 },
    ',': { x11: 'comma', linux: 51 },
    '<': { x11: 'less', linux: 51 },
    '.': { x11: 'period', linux: 52 },
    '>': { x11: 'greater', linux: 52 },
    '/': { x11: 'slash', linux: 53 },
    '?': { x11: 'question', linux: 53 },
    '!': { x11: 'exclam' },
    '@': { x11: 'at' },
    '#': { x11: 'numbersign' },
    $: { x11: 'dollar' },
    '%': { x11: 'percent' },
    '^': { x11: 'asciicircum' },
    '&': { x11: 'ampersand' },
    '*': { x11: 'asterisk' },
    '(': { x11: 'parenleft' },
    ')': { x11: 'parenright' },
  }),
])

/** Other names for a key, from the editor's recorder or typed by hand. */
const aliases = new Map([
  ['ctrl', 'control'],
  ['alt', 'option'],
  ['cmd', 'command'],
  ['meta', 'command'],
  ['win', 'command'],
  ['windows', 'command'],
  ['return', 'enter'],
  ['esc', 'escape'],
])

/** The keys of a combo such as `ctrl+shift+p`, by the names used here. */
export const parseCombo = (combo: string): string[] =>
  combo
    .toLowerCase()
    .split(/[+\s]+/)
    .filter(Boolean)
    .map((name) => aliases.get(name) ?? name)

export const findKey = (name: string): Key => keys.get(name) ?? {}
