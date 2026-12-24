import type {
  ActionStateEntry,
  ActionStateKey,
  ActionStateReading,
  NodeId,
  WatchedAction,
  ActionAppearance,
} from '../../packages/shared/types'
import { findActionState } from '../../packages/shared/types/action'
import { redactSecrets } from './redact'
import type { PluginHost } from './plugin-host'
import { errorText } from '../../packages/shared/errors'
import { withTimeout } from './timeout'

const POLL_INTERVAL_MS = 1000
/**
 * Extra reads after an action runs, as gaps between them. Some effects land a
 * moment after the command returns — a media player takes a beat to report it
 * has paused — so one read straight away can still see the old value.
 */
const AFTER_RUN_READS_MS = [100, 200, 300, 400]

/**
 * Polls the actions the master asked about and reports the readings that changed.
 *
 * Only watched actions are read, so a screen nobody is looking at costs
 * nothing. Polls never overlap: a slow shell call delays the next round rather
 * than stacking up behind it.
 */
export class StateMonitor {
  private subscriptions = new Map<ActionStateKey, () => void>()
  private watched = new Map<ActionStateKey, WatchedAction>()
  /** The last reading sent per key, as JSON: a `media` reading is an object, so `===` would see every poll as a change. */
  private last = new Map<ActionStateKey, string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private polling: Promise<void> | null = null
  private stopped = false
  /** Gaps still to wait between the quick reads that follow a run, before normal polling resumes. */
  private quickReads: number[] = []

  constructor(
    private readonly host: PluginHost,
    private readonly nodeId: NodeId,
    private readonly report: (states: ActionStateEntry[]) => void,
  ) {}

  /** Replace the watched set. Newly watched actions are read straight away. */
  setWatched(list: WatchedAction[]): void {
    const next = new Map(list.map((w) => [w.key, w]))
    for (const key of this.last.keys())
      if (!next.has(key)) {
        this.last.delete(key)
        this.pushLast.delete(key)
      }
    for (const key of this.failures.keys()) if (!next.has(key)) this.failures.delete(key)
    for (const [key, unsubscribe] of this.subscriptions) {
      if (!next.has(key) || JSON.stringify(next.get(key)) !== JSON.stringify(this.watched.get(key))) {
        this.unsubscribe(unsubscribe)
        this.subscriptions.delete(key)
      }
    }
    this.watched = next
    for (const w of next.values()) {
      if (this.subscriptions.has(w.key)) continue
      const item = this.host.get(w.actionId)
      const state = findActionState(item?.action.states, w.parameters, w.kind)
      if (state?.subscribe && item) {
        try {
          // A plugin may still report after it was told to stop; only the current subscription counts.
          let live = true
          const stop = state.subscribe(
            w.parameters,
            (value, appearance) => {
              if (live) this.emitReading(w, value, appearance)
            },
            item.ctx,
          )
          this.subscriptions.set(w.key, () => {
            live = false
            stop()
          })
          // A subscription only reports changes, so read the current value once.
          if (state.get)
            void this.read(w).then((value) => {
              if (live && !this.pushLast.has(w.key)) this.emitReading(w, value)
            })
        } catch (error) {
          console.warn(`Failed to subscribe to ${w.actionId}`, redactSecrets(errorText(error), item.ctx.secrets))
        }
      }
    }
    this.schedule(0)
  }

  pluginReload(id: string, before: boolean): void {
    if (before) {
      for (const [key, watched] of this.watched)
        if (watched.actionId.startsWith(`${id}/`)) {
          const unsubscribe = this.subscriptions.get(key)
          if (unsubscribe) this.unsubscribe(unsubscribe)
          this.subscriptions.delete(key)
          this.last.delete(key)
          this.pushLast.delete(key)
        }
    } else this.setWatched([...this.watched.values()])
  }

  /**
   * Read every watched action now and a few times shortly after, e.g. right
   * after `actionId` ran, so its effect shows without waiting for the next poll.
   */
  refresh(actionId: string): void {
    if (![...this.watched.values()].some((w) => w.actionId === actionId)) return
    this.quickReads = [...AFTER_RUN_READS_MS]
    this.schedule(0)
  }

  stop(): void {
    this.stopped = true
    for (const unsubscribe of this.subscriptions.values()) this.unsubscribe(unsubscribe)
    this.subscriptions.clear()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private unsubscribe(unsubscribe: () => void): void {
    try {
      unsubscribe()
    } catch {
      console.warn('Failed to unsubscribe')
    }
  }

  private schedule(delay: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.watched.size === 0) return
    this.timer = setTimeout(() => void this.poll(), delay)
  }

  private async poll(): Promise<void> {
    this.timer = null
    if (this.polling) {
      // A refresh arrived mid-round. Run once more when this round ends.
      await this.polling
      this.schedule(0)
      return
    }
    this.polling = this.readAll()
    try {
      await this.polling
    } finally {
      this.polling = null
    }
    if (!this.timer) this.schedule(this.quickReads.shift() ?? POLL_INTERVAL_MS)
  }

  private async readAll(): Promise<void> {
    const watched = [...this.watched.values()].filter((w) => !this.subscriptions.has(w.key))
    const readings = await Promise.all(watched.map((w) => this.read(w)))
    const changed: ActionStateEntry[] = []
    watched.forEach((w, i) => {
      const value = readings[i] ?? null
      // Dropped from the watched set while this round was in flight.
      if (!this.watched.has(w.key)) return
      const signature = JSON.stringify(value)
      if (this.last.get(w.key) === signature) return
      this.last.set(w.key, signature)
      changed.push({
        key: w.key,
        nodeId: this.nodeId,
        value,
        updatedAt: Date.now(),
      })
    })
    if (changed.length) this.report(changed)
  }

  private emitReading(w: WatchedAction, raw: ActionStateReading, rawAppearance?: ActionAppearance): void {
    if (!this.watched.has(w.key)) return
    let value: ActionStateReading = null
    let appearance: ActionAppearance | undefined
    try {
      value = toJson(raw)
      appearance = toJson(rawAppearance) ?? undefined
    } catch (err) {
      // Unknown, like a polled reading that fails: the last good one may no longer be true.
      this.warnFailure(w, err)
    }
    const signature = JSON.stringify([value, appearance])
    if (this.pushLast.get(w.key) === signature) return
    this.pushLast.set(w.key, signature)
    this.last.set(w.key, JSON.stringify(value))
    this.report([
      {
        key: w.key,
        nodeId: this.nodeId,
        value,
        ...(appearance ? { appearance } : {}),
        updatedAt: Date.now(),
      },
    ])
  }

  private failures = new Map<ActionStateKey, number>()
  private pushLast = new Map<ActionStateKey, string>()

  /**
   * One reading of an action nobody need be watching, for a step's condition.
   * Throws when it can't be had, where a watched one would only read as `null`.
   */
  async readOnce(
    actionId: string,
    parameters: WatchedAction['parameters'],
    kind: WatchedAction['kind'],
  ): Promise<ActionStateReading> {
    const item = this.host.get(actionId)
    const state = findActionState(item?.action.states, parameters, kind)
    if (!item || !state) throw new Error('This action has no live state')
    let stop: (() => void) | undefined
    try {
      return toJson(
        await withTimeout(
          () =>
            state.get
              ? state.get(parameters, item.ctx)
              : // Push-only: its first report is the reading.
                new Promise<ActionStateReading>((resolve) => {
                  stop = state.subscribe?.(parameters, resolve, item.ctx)
                }),
          5000,
          'Reading the live state timed out',
        ),
      )
    } catch (error) {
      throw new Error(redactSecrets(errorText(error), item.ctx.secrets), { cause: error })
    } finally {
      if (stop) this.unsubscribe(stop)
    }
  }

  private async read(w: WatchedAction): Promise<ActionStateReading> {
    const item = this.host.get(w.actionId)
    const state = findActionState(item?.action.states, w.parameters, w.kind)
    if (!state?.get || !item) return null
    try {
      return toJson(await withTimeout(() => state.get!(w.parameters, item.ctx), 5000, 'State getter timed out'))
    } catch (err) {
      this.warnFailure(w, err)
      return null
    }
  }

  /** At most once a minute per action, so a broken getter polled every second doesn't flood the log. */
  private warnFailure(w: WatchedAction, err: unknown): void {
    if (Date.now() - (this.failures.get(w.key) ?? 0) < 60000) return
    this.failures.set(w.key, Date.now())
    const secrets = this.host.get(w.actionId)?.ctx.secrets ?? {}
    console.warn(`Failed to read state of ${w.actionId}`, redactSecrets(errorText(err), secrets))
  }
}

/**
 * A plugin's reading as plain JSON, as it will travel: `undefined` becomes
 * `null`, and what JSON drops (functions, `undefined` fields) is dropped now so
 * the change check compares what remotes will see. Throws on what JSON can't
 * hold (a cycle, a BigInt); callers treat that as a failed read.
 */
function toJson<T>(value: T | undefined): T | null {
  if (value === undefined) return null
  const text = JSON.stringify(value)
  return text === undefined ? null : (JSON.parse(text) as T)
}
