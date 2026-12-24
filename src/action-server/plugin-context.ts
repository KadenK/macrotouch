import { exec as execChild, spawn as spawnChild, type ChildProcess, type SpawnOptions } from 'node:child_process'
import path from 'node:path'
import { getDefaultShell, getPlatform } from '../../packages/shared/platform'
import type { ActionContext, PluginContext } from '../../packages/plugin-sdk/index'
import { inspect } from 'node:util'
import { redactSecrets } from './redact'
import type { PluginManifest } from '../../packages/shared/types/plugin'

/** Buffer a child's output; resolve with stdout on exit code 0, else reject with it attached. */
function collectOutput(child: ChildProcess, resolve: (stdout: string) => void, reject: (error: unknown) => void): void {
  let stdout = ''
  let stderr = ''
  child.stdout?.on('data', (data) => {
    stdout += data.toString()
  })
  child.stderr?.on('data', (data) => {
    stderr += data.toString()
  })
  child.on('error', (error) => reject(Object.assign(error, { stdout, stderr })))
  child.on('close', (code) => {
    if (code === 0) resolve(stdout)
    else
      reject(
        Object.assign(new Error(`Command exited with code ${code}`), {
          code,
          stdout,
          stderr,
        }),
      )
  })
}

export function createContext(manifest: PluginManifest, dataRoot: string): PluginContext {
  const prefix = `[plugin:${manifest.id}]`
  const dataDir = path.join(dataRoot, 'plugin-data', manifest.id)
  const secrets: Record<string, string> = {}
  const safe = (args: unknown[]) =>
    args.map((arg) => redactSecrets(typeof arg === 'string' ? arg : inspect(arg), secrets))
  return {
    pluginId: manifest.id,
    platform: getPlatform(),
    settings: {},
    secrets,
    dataDir,
    log: {
      log: (...args) => console.log(prefix, ...safe(args)),
      warn: (...args) => console.warn(prefix, ...safe(args)),
      error: (...args) => console.error(prefix, ...safe(args)),
    },
    exec: (command) =>
      new Promise((resolve, reject) => {
        execChild(command, { shell: getDefaultShell(), windowsHide: true }, (error, stdout, stderr) => {
          if (error) reject(Object.assign(error, { stdout, stderr }))
          else resolve(stdout)
        })
      }),
    spawn: (command, args) =>
      new Promise((resolve, reject) => {
        collectOutput(spawnChild(command, args, { shell: false, windowsHide: true }), resolve, reject)
      }),
  }
}

/** The `taskkill`s that haven't finished. */
const killers = new Set<Promise<void>>()

/** Resolves once the commands of ended runs are gone. Windows would end a `taskkill` along with this process. */
export const commandsEnded = async (): Promise<void> => void (await Promise.all(killers))

/** Give one run its own child processes, and a way to run the steps in its settings. */
export function createRunContext(
  ctx: PluginContext,
  signal: AbortSignal,
  runSteps: ActionContext['runSteps'],
): ActionContext {
  const track = (child: ChildProcess) => {
    const kill = () => {
      if (child.pid && process.platform === 'win32') {
        const killer = spawnChild('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        })
        const done = new Promise<void>((resolve) => {
          killer.once('error', () => {
            child.kill('SIGKILL')
            resolve()
          })
          killer.once('exit', () => resolve())
        })
        killers.add(done)
        void done.then(() => killers.delete(done))
        return
      }
      if (child.pid && process.platform !== 'win32') {
        try {
          process.kill(-child.pid, 'SIGKILL')
          return
        } catch {
          // The process may have already exited.
        }
      }
      child.kill('SIGKILL')
    }
    signal.addEventListener('abort', kill, { once: true })
    child.once('close', () => signal.removeEventListener('abort', kill))
    if (signal.aborted) kill()
  }
  const start = (command: string, args: string[], options: SpawnOptions = {}) =>
    new Promise<string>((resolve, reject) => {
      signal.throwIfAborted()
      const child = spawnChild(command, args, {
        ...options,
        shell: false,
        detached: process.platform !== 'win32',
        windowsHide: true,
      })
      track(child)
      collectOutput(child, resolve, reject)
    })
  return {
    ...ctx,
    signal,
    runSteps,
    exec: (command) => {
      const shell = getDefaultShell()
      if (process.platform !== 'win32') return start(shell, ['-c', command])
      // With `/s`, cmd takes all between the outer quotes as it is. Node would put its own quotes and backslashes in.
      return start(shell, ['/d', '/s', '/c', `"${command}"`], { windowsVerbatimArguments: true })
    },
    spawn: (command, args) => start(command, args),
  }
}
