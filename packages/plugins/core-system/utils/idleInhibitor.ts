import { spawn, type ChildProcess } from 'node:child_process'

/**
 * Keeps Windows or macOS from idling, for as long as a helper process runs.
 * Each helper also watches this process and exits with it, so a crash can't
 * leave sleep blocked.
 */
export type IdleEffect = 'suspend' | 'screen-off'

const helpers = new Map<IdleEffect, ChildProcess>()

/** ES_CONTINUOUS with ES_SYSTEM_REQUIRED or ES_DISPLAY_REQUIRED: holds until the thread that set it ends. */
const WINDOWS_FLAGS: Record<IdleEffect, number> = { suspend: 0x80000001, 'screen-off': 0x80000002 }
const CAFFEINATE_FLAGS: Record<IdleEffect, string> = { suspend: '-i', 'screen-off': '-d' }

const windowsScript = (effect: IdleEffect): string => `
$ErrorActionPreference = 'Stop'
$power = Add-Type -PassThru -Name Power -Namespace MacroTouch -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
if ($power::SetThreadExecutionState(${WINDOWS_FLAGS[effect]}) -eq 0) { exit 1 }
'ready'
Wait-Process -Id ${process.pid}
`

export const isInhibited = (effect: IdleEffect): boolean => helpers.has(effect)

export async function toggleInhibitor(effect: IdleEffect, platform: 'win32' | 'darwin'): Promise<void> {
  const running = helpers.get(effect)
  if (running) {
    helpers.delete(effect)
    running.kill()
  } else await inhibit(effect, platform)
}

/** Resolves once the effect is blocked. */
function inhibit(effect: IdleEffect, platform: 'win32' | 'darwin'): Promise<void> {
  const child =
    platform === 'win32'
      ? spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', windowsScript(effect)], {
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        })
      : spawn('caffeinate', [CAFFEINATE_FLAGS[effect], '-w', String(process.pid)], { stdio: 'ignore' })
  // Set before it is ready, so a second tap releases it instead of starting another.
  helpers.set(effect, child)
  child.unref()

  return new Promise((resolve, reject) => {
    const ended = (error: Error) => {
      // Released on purpose while starting: not a failure.
      if (helpers.get(effect) !== child) return resolve()
      helpers.delete(effect)
      reject(error)
    }
    child.once('error', ended)
    child.once('exit', (code) => ended(new Error(`Could not keep the system awake (exit code ${code})`)))
    if (child.stdout) {
      child.stdout.once('data', () => {
        // Nothing more to read, and an open pipe would keep this process alive.
        child.stdout?.destroy()
        resolve()
      })
    } else child.once('spawn', resolve)
  })
}
