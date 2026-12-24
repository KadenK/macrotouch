import type { DeviceInfo } from '../types/device'
import type { ActionCatalog, NodeId, NodeInfo } from '../types/node'
import type { NodePluginInfo } from './plugins'
import type { ActionStateEntry, ActionStateKey } from '../types/actionState'
import type { ClientInfo, PowerState, ReportedPowerState } from '../types/power'
import type { MacroState } from '../types/state'
import type { OSPlatform } from '../platform'

/**
 * First message on every connection, in both directions, before anything else.
 *
 * `protocolVersion` sits outside the role split so a mismatch can be reported
 * without first understanding the rest of the message.
 */
interface HelloBase {
  type: 'hello'
  protocolVersion: number
}

/**
 * An editor: builds screens and macros, approves pairings, manages devices.
 *
 * Browsers carry no secret in `hello`: their credential is the `mt_device`
 * cookie on the websocket upgrade, and the master checks the role against that
 * device's record (`not-paired`, `wrong-role`).
 */
export type EditorHello = HelloBase & {
  role: 'editor'
}

/** A touch device running the runtime screen. An editor's credential may also connect as a remote. */
export type RemoteHello = HelloBase & {
  role: 'remote'
  /** The screen already in view, when the client is reconnecting. */
  screenId?: string
  /** What the client is and can do. Saved, so an editor can configure it while it is offline. */
  client?: ClientInfo
}

/** An Action Server, announcing itself and what it can run. */
export type ActionServerHello = HelloBase & {
  role: 'action-server'
  /** Its own secret, issued once at enrollment (`enrolled`). */
  secret: string
  /** Must match the node id bound to its record at enrollment. */
  nodeId: NodeId
  label: string
  platform: OSPlatform
  catalog: ActionCatalog
  /** Installed (non-built-in) plugins it has on disk, so the master can send only what is missing. */
  plugins?: NodePluginInfo[]
  /** Set by the action server the master launched itself (`MACROTOUCH_LOCAL_NODE=1`). */
  local?: boolean
  /** Absent (older action servers) means `active`. */
  powerState?: ReportedPowerState
}

export type Hello = EditorHello | RemoteHello | ActionServerHello

export type ProtocolRole = Hello['role']

/**
 * The master's reply to a client `hello`: everything that client needs before
 * it can render.
 *
 * `catalogs` and `devices` are sent to editors only. A remote's `state` holds
 * only the screens (and their macros) it may see. `actionState` is sent
 * to remotes, and omitted while no Action Server could produce it — an
 * absent field means "not available", an empty one would mean "nothing to
 * show", and those are different. An action server usually registers after an
 * editor connects, so editors also get {@link CatalogsMessage} when the set of
 * nodes changes.
 */
export interface Snapshot {
  type: 'snapshot'
  protocolVersion: number
  state: MacroState
  /** Editor only. One catalog per connected node; empty when none is connected. */
  catalogs?: Record<NodeId, ActionCatalog>
  /** Editor only. The connected nodes, for labels, platforms and which one is local. */
  nodes?: NodeInfo[]
  /** Editors and remotes: this device's own record. */
  device?: DeviceInfo
  /** Editor only. Every paired device, without secrets. */
  devices?: DeviceInfo[]
  /**
   * Remote only. The latest reading of each watched action — one on a
   * screen some remote is viewing. Absent while no Action Server is connected.
   */
  actionState?: Record<ActionStateKey, ActionStateEntry>
  /** The power state of every action server, as in {@link PowerStatesMessage}. */
  powerStates?: Record<NodeId, PowerState>
}

/**
 * Master to editor: the connected nodes changed, so here are all their catalogs.
 *
 * Replaces the editor's catalogs outright. Sent when a node registers or
 * disconnects.
 */
export interface CatalogsMessage {
  type: 'catalogs'
  catalogs: Record<NodeId, ActionCatalog>
  nodes: NodeInfo[]
}
