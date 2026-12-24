/**
 * The MacroTouch message protocol.
 *
 * Every message between the master server, the editor, the remote, the
 * Action Server, and Electron is declared here. Types only — no transport, no
 * behavior.
 *
 * Two rules keep this directory importable from every process:
 *
 * - Relative imports only. The master and the Action Server run as plain Node
 *   entry points, outside Nuxt's resolver, so `~` and `#shared` are unavailable
 *   to them.
 * - No runtime values but {@link PROTOCOL_VERSION}. `import type` elsewhere
 *   erases on compile, which keeps this safe to import from Electron too.
 */

import type {
  ActionResult,
  ActionStateMessage,
  MacroTrigger,
  ReadState,
  RunAction,
  RunSteps,
  StepsResult,
  ViewScreen,
  WatchActions,
} from './actions'
import type { StateCommand } from './commands'
import type { ProtocolErrorMessage } from './errors'
import type { ActionServerHello, CatalogsMessage, EditorHello, Hello, RemoteHello, Snapshot } from './handshake'
import type { Quit } from './lifecycle'
import type {
  Claim,
  Claimed,
  CreateEnrollmentToken,
  DevicesMessage,
  DeviceUpdate,
  Enroll,
  Enrolled,
  EnrollmentToken,
  PairAnswer,
  PairChallenge,
  PairChoices,
  PairClosed,
  PairDecision,
  PairHeartbeat,
  PairingMode,
  PairPending,
  PairPrompt,
  PairRequest,
  PairResult,
  ResumePairing,
  RevokeDevice,
  UpdateDevice,
} from './pairing'
import type { ClientInfoUpdate, Heartbeat, PowerStateReport, PowerStatesMessage } from './power'
import type { StatePatch } from './sync'
import type { InstallPlugin, ListOptions, PluginSecrets, PluginSync, TestPlugin } from './plugins'

export * from './version'
export * from './errors'
export * from './handshake'
export * from './commands'
export * from './sync'
export * from './actions'
export * from './lifecycle'
export * from './pairing'
export * from './plugins'
export * from './power'

/**
 * Messages are grouped by direction, not pooled into one union.
 *
 * Each process narrows over its own inbox. A single flat union would force
 * every handler to carry cases it can never receive.
 */

/** Editor or remote to master, including the pre-auth pairing messages from an unpaired browser. */
export type ClientToMasterMessage =
  | EditorHello
  | RemoteHello
  | StateCommand
  | MacroTrigger
  | ViewScreen
  | ClientInfoUpdate
  | Claim
  | PairRequest
  | PairAnswer
  | PairDecision
  | PairHeartbeat
  | ResumePairing
  | CreateEnrollmentToken
  | UpdateDevice
  | RevokeDevice
  | Quit
  | InstallPlugin
  | PluginSecrets
  | ListOptions
  | TestPlugin

/** Master to editor, remote, or an unpaired browser. */
export type MasterToClientMessage =
  | Snapshot
  | CatalogsMessage
  | StatePatch
  | ActionResult
  | ActionStateMessage
  | PowerStatesMessage
  | Heartbeat
  | Claimed
  | PairPending
  | PairPrompt
  | PairChallenge
  | PairChoices
  | PairResult
  | PairClosed
  | PairingMode
  | EnrollmentToken
  | DevicesMessage
  | DeviceUpdate
  | ProtocolErrorMessage

/** Action Server to master. `enroll` is pre-auth. */
export type ActionServerToMasterMessage =
  ActionServerHello | Enroll | ActionResult | ActionStateMessage | PowerStateReport | RunSteps

/** Master to Action Server. */
export type MasterToActionServerMessage =
  | Enrolled
  | RunAction
  | ReadState
  | StepsResult
  | WatchActions
  | Quit
  | PluginSync
  | PluginSecrets
  | ListOptions
  | TestPlugin
  | ProtocolErrorMessage

/**
 * Every message in the protocol, in any direction.
 *
 * `Hello` is referenced here rather than reached through the direction unions,
 * which each carry only the role they accept.
 */
export type ProtocolMessage =
  Hello | ClientToMasterMessage | MasterToClientMessage | ActionServerToMasterMessage | MasterToActionServerMessage

export type ProtocolMessageType = ProtocolMessage['type']
