export type ProtocolErrorCode =
  | 'unsupported-protocol-version'
  | 'invalid-message'
  /** No valid credential for what was asked: an unpaired socket sent `hello`, or a page or endpoint needs pairing. Fatal. */
  | 'not-paired'
  /** This device's record was deleted by an editor. Fatal. */
  | 'revoked'
  /** The websocket's `Origin` hostname is not the master's. Fatal. */
  | 'bad-origin'
  /** The credential's role does not allow the role in `hello`. Fatal. */
  | 'wrong-role'
  /** A pair request arrived outside pairing mode: ask an editor to open the pairing panel. */
  | 'pairing-closed'
  /** Another pair request is already pending. */
  | 'pairing-busy'
  /** The pair request timed out. */
  | 'pair-expired'
  /** Rejected, wrong number, or a used or expired ticket or enrollment token. */
  | 'pair-failed'
  /** Wrong setup code, or the install is already claimed. */
  | 'bad-code'
  /** Too many wrong setup codes from this device. `message` says how long to wait. */
  | 'too-many-tries'
  /** Another action server is paired under the id of the one enrolling. */
  | 'node-id-taken'
  | 'node-offline'
  | 'unknown-macro'
  | 'unknown-screen'
  | 'unknown-action'
  | 'action-failed'
  /** The action's plugin does not support this node's OS. */
  | 'unsupported-platform'
  /** The action cannot run on this node now: a missing app or tool, not ready, or not configured. `details` carries its `Availability`. */
  | 'action-unavailable'
  /** The plugin threw or timed out. */
  | 'plugin-error'
  /** The connection's role may not do this (editor-only operations, or a screen outside a remote's allowed set). */
  | 'forbidden'
  /** A plugin package failed validation. `message` says why. */
  | 'invalid-plugin'
  | 'unknown-plugin'

export interface ProtocolError {
  code: ProtocolErrorCode
  message: string
  details?: unknown
}

/** Master to anyone: something it sent was refused. A request that was accepted and then failed has an `action-result`. */
export interface ProtocolErrorMessage {
  type: 'error'
  error: ProtocolError
  /** The request that was refused, if it was one. */
  requestId?: string
}
