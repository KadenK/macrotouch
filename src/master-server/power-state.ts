import type { NodeId } from '../../packages/shared/types/node'
import { OFFLINE_GRACE_MS, type PowerState, type ReportedPowerState } from '../../packages/shared/types/power'

/**
 * The power state of every enrolled action server, connected or not.
 *
 * An action server reports its own; one that is lost without having said it
 * was going to sleep becomes `offline` after a grace period. Kept in memory
 * only: after a restart each is unknown until it connects or the period ends.
 */
export class PowerStates {
  private known = new Map<NodeId, PowerState>()
  /** The lost ones that are not `offline` yet. */
  private timers = new Map<NodeId, NodeJS.Timeout>()

  constructor(
    enrolled: Iterable<NodeId>,
    private readonly onChange: () => void,
    private readonly graceMs = OFFLINE_GRACE_MS,
  ) {
    for (const nodeId of enrolled) this.lost(nodeId)
  }

  all(): Record<NodeId, PowerState> {
    return Object.fromEntries(this.known)
  }

  report(nodeId: NodeId, state: ReportedPowerState): void {
    this.cancel(nodeId)
    this.set(nodeId, state)
  }

  /** Its connection closed. A computer that said it was going to sleep is still asleep. */
  lost(nodeId: NodeId): void {
    const state = this.known.get(nodeId)
    if (state === 'asleep' || state === 'offline' || this.timers.has(nodeId)) return
    const timer = setTimeout(() => {
      this.timers.delete(nodeId)
      this.set(nodeId, 'offline')
    }, this.graceMs)
    timer.unref()
    this.timers.set(nodeId, timer)
  }

  /** Forget every action server but these, after one is revoked. */
  retain(enrolled: ReadonlySet<NodeId>): void {
    for (const nodeId of this.timers.keys()) if (!enrolled.has(nodeId)) this.cancel(nodeId)
    const gone = [...this.known.keys()].filter((nodeId) => !enrolled.has(nodeId))
    for (const nodeId of gone) this.known.delete(nodeId)
    if (gone.length) this.onChange()
  }

  private cancel(nodeId: NodeId): void {
    clearTimeout(this.timers.get(nodeId))
    this.timers.delete(nodeId)
  }

  private set(nodeId: NodeId, state: PowerState): void {
    if (this.known.get(nodeId) === state) return
    this.known.set(nodeId, state)
    this.onChange()
  }
}
