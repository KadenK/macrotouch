import type { DeviceInfo, DeviceSettings, PairableRole } from '../types/device'
import type { NodeId } from '../types/node'

/**
 * Pairing, enrollment and device management.
 *
 * Every client is a paired device with its own credential (see
 * `types/device.ts`). Nothing is trusted because of its network address.
 *
 * Three ways in:
 *
 * - Claim: while no editor exists, the master mints a one-time setup code,
 *   prints it, and writes it to `bootstrap.json` in its data directory. The
 *   first client to send it becomes the first editor.
 * - Pair: an unpaired browser asks to pair as a remote or an editor while some
 *   editor has the pairing panel open on the Devices page. An editor confirms, then the requester picks
 *   the number the editor sees out of five.
 * - Enroll: an action server trades a one-time enrollment token for its own
 *   secret.
 *
 * Claim and pair end in a one-time ticket, which the browser posts to
 * `POST /api/pair/complete` to receive its credential as an HttpOnly cookie.
 * Enroll returns the secret directly, since an action server has no cookie jar.
 *
 * Messages marked pre-auth are accepted before `hello`, on a socket with no
 * credential. Everything else needs an authenticated `hello` first.
 */

// --- Claim ---------------------------------------------------------------

/** Pre-auth, client to master: submit the setup code. Only while no editor exists. */
export interface Claim {
  type: 'claim'
  code: string
}

/** Master to the claimer: the code was right. Post the ticket to `/api/pair/complete`. */
export interface Claimed {
  type: 'claimed'
  ticket: string
}

// --- Pairing -------------------------------------------------------------

/** Pre-auth, requester to master: ask to pair. Refused with `pairing-closed` outside pairing mode and `pairing-busy` while another request is pending. */
export interface PairRequest {
  type: 'pair-request'
  role: PairableRole
  /** Self-reported label, e.g. derived from the user agent. Shown to the editor and used as the default name. */
  label: string
}

/** Master to requester: the request is waiting for an editor. */
export interface PairPending {
  type: 'pair-pending'
  requestId: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** Master to every editor: someone wants to pair. */
export interface PairPrompt {
  type: 'pair-prompt'
  requestId: string
  role: PairableRole
  label: string
  /** The requester's socket address. A proxy header may be shown, never trusted. */
  ip: string
  userAgent: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** Editor to master: confirm or reject a prompt. */
export interface PairDecision {
  type: 'pair-decision'
  requestId: string
  accept: boolean
}

/** Master to editors, after a confirm: the number the requester must pick. */
export interface PairChallenge {
  type: 'pair-challenge'
  requestId: string
  answer: number
}

/** Master to requester, after a confirm: five distinct two-digit numbers, one of them the answer. */
export interface PairChoices {
  type: 'pair-choices'
  requestId: string
  choices: number[]
}

/** Pre-auth, requester to master: the number tapped. One attempt; a wrong one ends the request. */
export interface PairAnswer {
  type: 'pair-answer'
  requestId: string
  choice: number
}

/**
 * Master to requester: the outcome. On success, post the ticket to
 * `/api/pair/complete`. Failure also arrives as an `error` with
 * `pair-failed`, `pair-expired` or `pairing-closed`.
 */
export interface PairResult {
  type: 'pair-result'
  requestId: string
  ok: boolean
  ticket?: string
}

export type PairOutcome = 'paired' | 'rejected' | 'failed' | 'expired' | 'cancelled'

/** Master to editors: a request is over, so drop its popup. */
export interface PairClosed {
  type: 'pair-closed'
  requestId: string
  outcome: PairOutcome
}

/**
 * Editor to master, every 10 seconds while the pairing panel is open. Pairing mode
 * is on while some editor's last heartbeat is under 20 seconds old, capped at
 * 10 minutes from when it turned on.
 */
export interface PairHeartbeat {
  type: 'pair-heartbeat'
}

/** Editor to master: start a new 10-minute pairing window after the cap ended the last one. */
export interface ResumePairing {
  type: 'resume-pairing'
}

/** Master to editors, on every change: whether pairing mode is on. */
export interface PairingMode {
  type: 'pairing-mode'
  on: boolean
  /** Epoch milliseconds when the cap ends it. Set while on. */
  expiresAt?: number
  /** Ended by the cap: heartbeats alone will not turn it back on, `resume-pairing` will. */
  capped: boolean
}

// --- Enrollment ----------------------------------------------------------

/** Editor to master: mint a one-time enrollment token for an action server. Answered with {@link EnrollmentToken}. */
export interface CreateEnrollmentToken {
  type: 'create-enrollment-token'
  /** Default name for the action server that uses it. */
  label?: string
}

/** Master to the editor that asked: the token, shown once. Valid 15 minutes. */
export interface EnrollmentToken {
  type: 'enrollment-token'
  token: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** Pre-auth, action server to master: trade the token for a secret. Refused with `pair-failed` when used or expired. */
export interface Enroll {
  type: 'enroll'
  token: string
  /** The action server's own stable id, bound to the record: later hellos must carry the same one. */
  nodeId: NodeId
  label: string
}

/** Master to action server: its secret, delivered once. It saves it and sends `hello` with it. */
export interface Enrolled {
  type: 'enrolled'
  deviceId: string
  secret: string
}

// --- Device management ---------------------------------------------------

/** Master to editors: every paired device, without secrets. Sent on every change. */
export interface DevicesMessage {
  type: 'devices'
  devices: DeviceInfo[]
}

/** Editor to master: rename a device or change its settings. `settings` keys are merged; `null` clears one. */
export interface UpdateDevice {
  type: 'update-device'
  id: string
  name?: string
  settings?: Partial<DeviceSettings>
}

/** Editor to master: delete a device's record and close its connections with `revoked`. */
export interface RevokeDevice {
  type: 'revoke-device'
  id: string
}

/** Master to a remote or editor: its own record changed (renamed, new settings). Applied live. */
export interface DeviceUpdate {
  type: 'device-update'
  device: DeviceInfo
}

/** Messages accepted before `hello`, from a socket with no credential. */
export type PreAuthMessage = Claim | PairRequest | PairAnswer | Enroll
