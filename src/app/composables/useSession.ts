import type { DeviceInfo } from '~~/packages/shared/types/device'

export interface Session {
  claimed: boolean
  claimOpen: boolean
  pairingMode: boolean
  device: DeviceInfo | null
}

let cached: Promise<Session> | null = null

/**
 * What the master says about this browser, fetched once per page load.
 *
 * Pages that need it before the websocket is open use it to decide where to
 * go. A full page load starts it afresh, which is how a claim or pairing is
 * picked up.
 */
export const fetchSession = (): Promise<Session> => {
  cached ??= $fetch<Session>('/api/session', { credentials: 'same-origin' }).catch((error) => {
    // Do not cache a failure: the next navigation should try again.
    cached = null
    throw error
  })
  return cached
}
