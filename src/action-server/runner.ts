import type { ProtocolError } from '../../packages/shared/protocol'
import type { ActionContext } from '../../packages/plugin-sdk/index'
import type { PluginHost } from './plugin-host'
import { redactSecrets } from './redact'
import { commandsEnded, createRunContext } from './plugin-context'
import { errorText } from '../../packages/shared/errors'
import { withTimeout } from './timeout'

export type RunOutcome = { ok: true; value?: unknown } | { ok: false; error: ProtocolError }
/** What an action returned, as it can be sent. A value JSON can't hold (a cycle, a BigInt) is left out: the action itself worked. */
function jsonValue(value: unknown): { value?: unknown } {
  try {
    const json = JSON.stringify(value)
    return json === undefined ? {} : { value: JSON.parse(json) }
  } catch {
    console.warn('[plugins] An action returned a value that is not JSON; ignoring it')
    return {}
  }
}

const running = new Set<AbortController>()
let quitting: Error | undefined

/**
 * Ends every run and the commands it started, as running out of time does, and resolves once they have ended. No other
 * starts after this.
 */
export function stopRuns(): Promise<void> {
  quitting = new Error('MacroTouch is quitting')
  for (const controller of running) controller.abort(quitting)
  return commandsEnded()
}

export async function run(
  host: PluginHost,
  actionId: string,
  parameters: Record<string, unknown> | undefined,
  runSteps: ActionContext['runSteps'],
): Promise<RunOutcome> {
  const item = host.get(actionId)
  if (!item)
    return {
      ok: false,
      error: { code: 'unknown-action', message: `Unknown action: ${actionId}` },
    }
  const promise = runPinned()
  host.trackRun(item.plugin, promise)
  return promise
  async function runPinned(): Promise<RunOutcome> {
    try {
      if (!item)
        return {
          ok: false,
          error: {
            code: 'unknown-action',
            message: `Unknown action: ${actionId}`,
          },
        }
      let availability = item.availability
      if (availability.status === 'unsupported-platform')
        return {
          ok: false,
          error: {
            code: 'unsupported-platform',
            message: availability.message ?? 'Unsupported platform',
            details: availability,
          },
        }
      if (!['available', 'not-ready', 'not-configured'].includes(availability.status))
        return {
          ok: false,
          error: {
            code: 'action-unavailable',
            message: availability.message ?? 'Action unavailable',
            details: availability,
          },
        }
      availability = await host.checkReady(actionId, item)
      if (availability.status !== 'available')
        return {
          ok: false,
          error: {
            code: 'action-unavailable',
            message: availability.message ?? 'Action unavailable',
            details: availability,
          },
        }
      const handler = item.action.impl?.[item.ctx.platform as 'linux' | 'darwin' | 'win32'] ?? item.action.execute
      if (!handler) throw new Error('Action has no handler')
      if (quitting) throw quitting
      const controller = new AbortController()
      running.add(controller)
      try {
        const value = await withTimeout(
          () => handler(parameters, createRunContext(item.ctx, controller.signal, runSteps)),
          30000,
          'Action timed out',
          () => controller.abort(new Error('Action timed out')),
        )
        return { ok: true, ...jsonValue(value) }
      } finally {
        running.delete(controller)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') host.markStale()
      return {
        ok: false,
        error: {
          code: 'plugin-error',
          message: redactSecrets(errorText(error), item!.ctx.secrets),
        },
      }
    }
  }
}
