import type { ActionStateMessage, WatchActions } from '../../packages/shared/protocol'
import type {
  ActionStateEntry,
  ActionStateKey,
  ActionStateReading,
  MacroState,
  WatchedAction,
} from '../../packages/shared/types'
import { macroStateSource, type MacroStateSource } from '../../packages/shared/types/steps'
import type { ActionServerRegistry, NodeSocket } from './action-server-registry'

type ProgressSource = Extract<MacroStateSource, { from: 'progress' }>

/**
 * Decides which actions each Action Server watches, and relays what they report.
 *
 * The watched set is every stateful action on a screen some remote is
 * viewing. It is recomputed whenever that could change — a remote moves or
 * leaves, a command edits a macro, a node comes or goes — and a node is only
 * told when its own set actually changes.
 *
 * Every reading goes to every remote. The latest reading of each watched
 * action is kept, in memory only, so a remote that connects later gets it
 * in its snapshot; it is dropped once the action stops being watched or its
 * node disconnects. A Multi-Step macro showing its progress is the exception:
 * the master runs the steps, so it makes those readings itself.
 */
export class ActionStateHub {
  /** The latest reading of each watched action. */
  private cache = new Map<ActionStateKey, ActionStateEntry>()
  /** What each node was last told to watch. */
  private watching = new Map<NodeSocket, Set<ActionStateKey>>()
  /** The macros on viewed screens that show their run's progress, by key. */
  private progress = new Map<ActionStateKey, ProgressSource>()

  constructor(
    private readonly nodes: ActionServerRegistry,
    private readonly getState: () => MacroState,
    private readonly viewedScreens: () => Iterable<string>,
    private readonly sendToRemotes: (msg: ActionStateMessage) => void,
    private readonly readProgress: (macroId: string, kind: ProgressSource['kind']) => ActionStateReading,
  ) {}

  /** The latest reading of each watched action, or `undefined` when no node is connected to produce any. */
  snapshot(): Record<ActionStateKey, ActionStateEntry> | undefined {
    if (!this.nodes.hasAny() && !this.cache.size) return undefined
    return Object.fromEntries(this.cache)
  }

  recompute(): void {
    const { screens, macros } = this.getState()
    const wanted = new Map<NodeSocket, Map<ActionStateKey, WatchedAction>>()
    const progress = new Map<ActionStateKey, ProgressSource>()
    /** Still on a viewed screen, but no node can read them any more: the plugin was removed or its action changed. */
    const unread = new Set<ActionStateKey>()

    for (const screenId of new Set(this.viewedScreens())) {
      const screen = Object.hasOwn(screens, screenId) ? screens[screenId] : undefined
      if (!screen) continue
      for (const row of screen.macroRows) {
        for (const macroId of row.macrosIds) {
          const macro = macroId ? macros[macroId] : undefined
          const source = macro && macroStateSource(macro)
          if (!source) continue
          if (source.from === 'progress') {
            progress.set(source.key, source)
            continue
          }
          const { key, actionId, parameters, nodeId, kind } = source
          const socket = this.nodes.findStateful(actionId, parameters, nodeId)
          if (!socket) {
            unread.add(key)
            continue
          }
          let list = wanted.get(socket)
          if (!list) wanted.set(socket, (list = new Map()))
          list.set(key, {
            key,
            actionId,
            ...(parameters ? { parameters } : {}),
            ...(kind ? { kind } : {}),
          })
        }
      }
    }

    for (const key of this.progress.keys()) if (!progress.has(key)) this.cache.delete(key)
    const added = [...progress.values()].filter((source) => !this.progress.has(source.key))
    this.progress = progress
    this.sendProgress(added)

    // Nodes that disconnected: their readings can no longer be trusted.
    const live = new Set(this.nodes.sockets())
    for (const socket of [...this.watching.keys()]) {
      if (!live.has(socket)) this.forget(socket)
    }

    for (const socket of live) {
      const list = wanted.get(socket) ?? new Map<ActionStateKey, WatchedAction>()
      const before = this.watching.get(socket) ?? new Set()
      const after = new Set(list.keys())
      if (sameSet(before, after)) continue

      // A node that stops watching a key stops refreshing it, so drop the reading.
      const dropped = [...before].filter((key) => !after.has(key))
      this.clear(dropped.filter((key) => unread.has(key)))
      for (const key of dropped) this.cache.delete(key)
      this.watching.set(socket, after)
      const message: WatchActions = {
        type: 'watch-actions',
        actions: [...list.values()],
      }
      if (socket.readyState === 1) socket.send(JSON.stringify(message))
    }
  }

  /** Readings from one node. Keys it was not asked about are ignored. */
  ingest(socket: NodeSocket, states: ActionStateEntry[]): void {
    const watched = this.watching.get(socket)
    if (!watched) return
    const accepted = states.filter((entry) => watched.has(entry.key))
    if (!accepted.length) return
    for (const entry of accepted) this.cache.set(entry.key, entry)
    this.sendToRemotes({ type: 'action-state', states: accepted })
  }

  /** A macro's run started, moved on or ended. */
  progressChanged(macroId: string): void {
    this.sendProgress([...this.progress.values()].filter((source) => source.macroId === macroId))
  }

  private sendProgress(sources: ProgressSource[]): void {
    if (!sources.length) return
    const states = sources.map(({ key, macroId, kind }) => ({
      key,
      nodeId: 'master',
      value: this.readProgress(macroId, kind),
      updatedAt: Date.now(),
    }))
    for (const entry of states) this.cache.set(entry.key, entry)
    this.sendToRemotes({ type: 'action-state', states })
  }

  /** Clear a departed node's readings, and tell remotes they are now unknown. */
  private forget(socket: NodeSocket): void {
    const keys = this.watching.get(socket) ?? new Set()
    this.watching.delete(socket)
    this.clear(keys)
  }

  /** Drop readings nobody makes any more, and tell remotes they are unknown. */
  private clear(keys: Iterable<ActionStateKey>): void {
    const cleared: ActionStateEntry[] = []
    for (const key of keys) {
      const entry = this.cache.get(key)
      if (!entry) continue
      this.cache.delete(key)
      cleared.push({
        ...entry,
        value: null,
        appearance: undefined,
        updatedAt: Date.now(),
      })
    }
    if (cleared.length) this.sendToRemotes({ type: 'action-state', states: cleared })
  }
}

function sameSet<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}
