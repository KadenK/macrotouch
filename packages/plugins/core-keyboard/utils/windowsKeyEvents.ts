import { findKey } from './keys'

/** What the script below uses of Windows itself. */
const USER32 = [
  'void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra)',
  'uint MapVirtualKey(uint key, uint kind)',
  'short VkKeyScan(char character)',
]

function keyCode(name: string): string {
  const { windows } = findKey(name)
  if (windows !== undefined) return String(windows)
  if (name.length !== 1) throw new Error(`There is no key called ${name}`)
  // Which key types this character depends on the keyboard layout.
  return `([Keys.Win]::VkKeyScan([char]${name.charCodeAt(0)}) -band 0xFF)`
}

function keyEvent(name: string, up: boolean): string {
  const flags = (findKey(name).extended ? 1 : 0) + (up ? 2 : 0)
  return `$k = ${keyCode(name)}; [Keys.Win]::keybd_event([byte]$k, [byte][Keys.Win]::MapVirtualKey($k, 0), ${flags}, [UIntPtr]::Zero)`
}

/** A PowerShell script that presses `key` with the others held down, one key at a time. */
export function windowsKeyEvents(held: string[], key: string): string {
  const imports = USER32.map((f) => `[DllImport("user32.dll")] public static extern ${f};`).join(' ')
  const known = held.filter((name) => findKey(name).windows !== undefined)
  return [
    `Add-Type -Namespace Keys -Name Win -MemberDefinition '${imports}'`,
    ...known.map((name) => keyEvent(name, false)),
    keyEvent(key, false),
    keyEvent(key, true),
    ...known.reverse().map((name) => keyEvent(name, true)),
    // Windows misses its own shortcuts, like Win+R, when the keys go down and up in the same instant.
  ].join('; Start-Sleep -Milliseconds 30; ')
}
