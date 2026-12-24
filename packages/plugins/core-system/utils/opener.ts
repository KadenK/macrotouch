import { spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import type { PluginOS } from '../../../plugin-sdk/index'

type Command = [program: string, ...args: string[]]

/** What each system uses to open something the way a double-click or a clicked link does. */
const openers: Record<PluginOS, { path: (file: string) => Command; url: (address: string) => Command }> = {
  linux: { path: (file) => ['xdg-open', file], url: (address) => ['xdg-open', address] },
  darwin: { path: (file) => ['open', file], url: (address) => ['open', address] },
  win32: {
    // Explorer shows the Documents folder when a path has forward slashes, and for some web addresses.
    path: (file) => ['explorer.exe', path.win32.normalize(file)],
    url: (address) => ['rundll32.exe', 'url.dll,FileProtocolHandler', address],
  },
}

/** Opens a file, folder or web page in the app the user chose for it. That app stays open when MacroTouch quits. */
export async function openWithSystem(kind: 'path' | 'url', target: string, platform: PluginOS): Promise<void> {
  const [program, ...args] = openers[platform][kind](target)
  const child = spawn(program, args, { detached: true, stdio: 'ignore' })
  // Whether it started is all there is to know: Explorer reports a failure even after it opened the file.
  await once(child, 'spawn')
  child.unref()
}
