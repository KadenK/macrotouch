import type { DeviceInfo } from '../types/device'
import type { ActionCatalog, NodeId, NodeInfo } from '../types/node'
import type { NodePluginInfo } from './plugins'
import type { ActionStateEntry, ActionStateKey } from '../types/actionState'
import type { ClientInfo, PowerState, ReportedPowerState } from '../types/power'
import type { MacroState } from '../types/state'
import type { OSPlatform } from '../platform'

/**
 * The first message on a connection, from whoever opened it. Its version is checked before the rest, which may look
 * different in another version.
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

/** An action server: which computer it is on, and the actions it has. */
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
 * Master to editors and remotes, in answer to `hello`: all they need to show their page.
 *
 * A remote gets only the screens it may show, and only the looks of their macros.
 */
export interface Snapshot {
  type: 'snapshot'
  protocolVersion: number
  state: MacroState
  /** Editor only. What each connected node can do. */
  catalogs?: Record<NodeId, ActionCatalog>
  /** Editor only. The connected nodes themselves. */
  nodes?: NodeInfo[]
  /** Editors and remotes: this device's own record. */
  device?: DeviceInfo
  /** Editor only. Every paired device, without secrets. */
  devices?: DeviceInfo[]
  /** Editor only. As in {@link SaveStatus}. */
  saveFailing?: boolean
  /** Remote only. The readings for its screens. Missing while no action server could have given any. */
  actionState?: Record<ActionStateKey, ActionStateEntry>
  /** The power state of every action server, as in {@link PowerStatesMessage}. */
  powerStates?: Record<NodeId, PowerState>
}

/** Master to editor: saving changes started to fail, for instance because the disk is full, or works again. */
export interface SaveStatus {
  type: 'save-status'
  failing: boolean
}

/** Master to editors, whenever a node comes or goes or its plugins change: the catalogs of all that are connected now. */
export interface CatalogsMessage {
  type: 'catalogs'
  catalogs: Record<NodeId, ActionCatalog>
  nodes: NodeInfo[]
}
