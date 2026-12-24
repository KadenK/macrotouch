/**
 * All messages between the master, the action servers, the editors and the remotes.
 *
 * Every one of them imports this, as do scripts that run without Nuxt, so import by relative path only. And keep it to
 * types: {@link PROTOCOL_VERSION} is the only thing here that exists at run time.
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
import type { ActionServerHello, CatalogsMessage, EditorHello, RemoteHello, SaveStatus, Snapshot } from './handshake'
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

// One type for each direction, so that a program only has to deal with the messages it can get.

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
  | SaveStatus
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
