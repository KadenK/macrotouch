import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * The folder that holds everything this install keeps, for the master server and the action server alike.
 * `startRoute` in `src/electron/main.cjs` finds it the same way; change both together.
 */
export function resolveDataRoot(): string {
  const { MACROTOUCH_DATA_DIR, XDG_DATA_HOME } = process.env
  if (MACROTOUCH_DATA_DIR) return MACROTOUCH_DATA_DIR
  if (!XDG_DATA_HOME) return path.join(os.homedir(), '.macroTouch')
  const own = path.join(XDG_DATA_HOME, 'macrotouch')
  // Up to 0.0.9 the files went straight into XDG_DATA_HOME. An install that has them there keeps them there.
  const old = ['node-id', 'devices.json', 'action-server.json'].some((file) =>
    existsSync(path.join(XDG_DATA_HOME, file)),
  )
  return old && !existsSync(own) ? XDG_DATA_HOME : own
}
