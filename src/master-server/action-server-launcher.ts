import os from 'node:os'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const fromHere = (file: string) => fileURLToPath(new URL(file, import.meta.url))

/**
 * What Node has to run for an action server: the file in `MACROTOUCH_ACTION_ENTRY`, else the built one, else the
 * source. `pnpm dev` names the source, or it would get whatever the last `pnpm build` made.
 */
function actionServerArgs(): string[] {
  const named = process.env.MACROTOUCH_ACTION_ENTRY
  const built = fromHere('../../.out/action/index.mjs')
  const file = named ? path.resolve(named) : existsSync(built) ? built : fromHere('../action-server/index.ts')
  return path.extname(file) === '.ts' ? ['--import', 'tsx', file] : [file]
}

const MIN_DELAY_MS = 1000
const MAX_DELAY_MS = 10000
/** A child that stayed up this long counts as healthy, so the next failure starts the backoff over. */
const STABLE_MS = 30000

/** Keeps the local action server running: restarts it on any exit that stop() did not ask for. */
export function createActionServerLauncher({
  masterUrl,
  mintEnrollmentToken,
}: {
  masterUrl: string
  mintEnrollmentToken: (label: string) => { token: string }
}) {
  let child: ChildProcess | undefined
  let restartTimer: NodeJS.Timeout | undefined
  let stopping = false
  let delay = MIN_DELAY_MS

  const scheduleRestart = (startedAt: number) => {
    if (stopping || restartTimer) return
    delay = Date.now() - startedAt >= STABLE_MS ? MIN_DELAY_MS : Math.min(delay * 2, MAX_DELAY_MS)
    console.log(`[action-server] restarting in ${delay / 1000}s`)
    restartTimer = setTimeout(() => {
      restartTimer = undefined
      spawnChild()
    }, delay)
  }

  const spawnChild = () => {
    const startedAt = Date.now()
    const processChild = spawn(process.execPath, actionServerArgs(), {
      env: {
        ...process.env,
        MACROTOUCH_MASTER_URL: masterUrl,
        MACROTOUCH_LOCAL_NODE: '1',
        MACROTOUCH_ENROLL_TOKEN: mintEnrollmentToken(os.hostname()).token,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    child = processChild

    for (const stream of [processChild.stdout, processChild.stderr]) {
      if (!stream) continue
      createInterface({ input: stream }).on('line', (line) => console.log(`[action-server] ${line}`))
    }
    processChild.on('error', (error) => {
      console.error('[action-server] process error:', error)
      // A failed spawn never emits 'exit'.
      if (child === processChild && processChild.pid === undefined) {
        child = undefined
        scheduleRestart(startedAt)
      }
    })
    processChild.on('exit', (code, signal) => {
      console.log(`[action-server] exited (${signal ?? code})`)
      if (child !== processChild) return
      child = undefined
      if (code === 78) {
        console.error('[action-server] credential refused; restart the master to enroll again')
        return
      }
      scheduleRestart(startedAt)
    })
  }

  return {
    start(): void {
      if (child || restartTimer) return
      stopping = false
      delay = MIN_DELAY_MS / 2 // first failure retries after MIN_DELAY_MS
      spawnChild()
    },

    async stop(): Promise<void> {
      stopping = true
      clearTimeout(restartTimer)
      restartTimer = undefined
      const processChild = child
      if (!processChild) return
      child = undefined
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => processChild.kill('SIGKILL'), 2000)
        processChild.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
        // Windows has no signals: SIGTERM would end it before its plugins could stop. It also stops when this closes.
        if (process.platform === 'win32' && processChild.connected) processChild.disconnect()
        else processChild.kill('SIGTERM')
      })
    },
  }
}
