import type { NodeId } from './node'
import type { ClientInfo, PowerBehaviorChoices } from './power'

/**
 * Paired devices.
 *
 * Every client of the master is a paired device with its own revocable
 * credential. The master keeps one record per device in a private
 * `devices.json`, never in the state that is broadcast to every client. These
 * types are what may cross the wire: the secret hash never does.
 */

/** What a device is, fixed at pairing. A credential can only ever connect as its own role, except that an editor may also open `/remote`. */
export type DeviceRole = 'editor' | 'remote' | 'action-server'

/** The roles a browser may ask to pair as. Action servers enroll with a token instead. */
export type PairableRole = Exclude<DeviceRole, 'action-server'>

/** How a remote holds its screen. `any` follows the device. */
export type ScreenOrientationSetting = 'any' | 'portrait' | 'landscape'

/**
 * Per-device settings, edited from the editor's Devices page.
 *
 * Every field is optional: absent means the default. Only remotes act on the
 * screen-related ones.
 */
export interface DeviceSettings {
  /** The screen a remote opens on. Absent or null: the first screen it may see. */
  defaultScreenId?: string | null
  /** Keep the remote's display from sleeping. */
  keepAwake?: boolean
  /** Go fullscreen on the first tap, where the browser allows it. Absent: only on a phone or tablet ({@link ClientInfo.mobile}). */
  attemptFullscreen?: boolean
  /** Lock or, where the browser cannot lock, rotate the remote's layout. */
  orientation?: ScreenOrientationSetting
  /**
   * The screens a remote may see and use. Absent or null: all screens. Enforced
   * by the master: other screens are filtered out of what the remote receives,
   * and `view-screen` or `macro-trigger` outside them is refused.
   */
  allowedScreenIds?: string[] | null
  /** The action server a remote follows: the one whose power state it reacts to. Absent or null: none. */
  boundNodeId?: NodeId | null
  /** What the remote does about them. Absent or null: what its behaviors do by default. */
  powerBehaviors?: PowerBehaviorChoices | null
}

/** One paired device, as editors see it in the device list and a device sees itself. */
export interface DeviceInfo {
  /** Random, stable, safe to show. */
  id: string
  role: DeviceRole
  /** Editable label, defaulted from what the device reported when it paired. */
  name: string
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601. Absent until it first connects after pairing. */
  lastSeenAt?: string
  /** The socket address it last connected from. Display only, never used for access. */
  lastAddress?: string
  /** Whether it has a live connection now. */
  online: boolean
  /** Action servers only: the node id bound at enrollment. */
  nodeId?: NodeId
  /** Remotes only: what the client last said it is and can do. */
  client?: ClientInfo
  settings: DeviceSettings
}
