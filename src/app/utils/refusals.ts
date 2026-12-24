import type { ProtocolErrorCode } from '~~/packages/shared/protocol'

/** The ways the master turns this device away for good, and what NotPaired says about each. */
export const REFUSALS: { [code in ProtocolErrorCode]?: { title: string; reason: string } } = {
  'not-paired': {
    title: 'This device is not paired',
    reason: 'The computer does not know this device. Pair it again to carry on.',
  },
  revoked: {
    title: 'This device was removed',
    reason: 'This device was removed by an editor. Pair it again if you still want to use it.',
  },
  'bad-origin': {
    title: 'Wrong address',
    reason:
      "This page was opened from an address that is not the computer's own. Open it by the address the computer shows.",
  },
  'wrong-role': {
    title: 'Not allowed here',
    reason: 'This device is paired as something else and cannot open this page.',
  },
}
