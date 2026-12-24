import type { NodeId } from '../types/node'
import type { ClientInfo, PowerState, ReportedPowerState } from '../types/power'

/** Action server to master: this computer's power state changed. Its state on connecting is in `hello`. */
export interface PowerStateReport {
  type: 'power-state'
  state: ReportedPowerState
}

/**
 * Master to every client: the power state of every action server, whenever one changes.
 *
 * Replaces the whole list. An action server that is missing isn't known yet
 * (the master has just started and hasn't heard from it), so keep to its last
 * known state.
 */
export interface PowerStatesMessage {
  type: 'power-states'
  states: Record<NodeId, PowerState>
}

/**
 * Master to every client, every {@link HEARTBEAT_MS}. A browser can't see
 * websocket pings, so this is how it tells a quiet connection from a dead one.
 */
export interface Heartbeat {
  type: 'heartbeat'
}

/** Remote to master: replaces the `client` of its `hello`, e.g. once its plugins have loaded. */
export interface ClientInfoUpdate {
  type: 'client-info'
  client: ClientInfo
}
