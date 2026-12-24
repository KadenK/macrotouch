import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { DeviceInfo, DeviceSettings } from '~~/packages/shared/types/device'
import type { NodeId } from '~~/packages/shared/types/node'
import type { PowerState } from '~~/packages/shared/types/power'
import type { PairClosed, PairingMode, PairPrompt } from '~~/packages/shared/protocol'
import { useWebSocket } from '~/composables/useWebSocket'

/**
 * Paired devices and the pairing flow, as an editor sees them.
 *
 * Kept apart from the macro store: none of this is macro state, and the master
 * sends it on its own messages rather than as state patches.
 */
export const useDevicesStore = defineStore('Devices', () => {
  /** This device's own record. Set for editors and remotes. */
  const device = ref<DeviceInfo | null>(null)
  /** Every paired device. Editors only. */
  const devices = ref<DeviceInfo[]>([])
  /** The power state of every action server, as far as the master knows. */
  const powerStates = ref<Record<NodeId, PowerState>>({})

  const pairingMode = ref<Omit<PairingMode, 'type'>>({ on: false, capped: false })
  /** Pair requests waiting on this editor, oldest first. */
  const prompts = ref<PairPrompt[]>([])
  /** The number to read out for a confirmed request, by request id. */
  const challenges = ref<Record<string, number>>({})
  /** How the last request ended, shown briefly. */
  const outcome = ref<PairClosed | null>(null)
  const enrollment = ref<{ token: string; expiresAt: number } | null>(null)

  let outcomeTimer: ReturnType<typeof setTimeout> | null = null

  function applySnapshot(self?: DeviceInfo, all?: DeviceInfo[], power?: Record<NodeId, PowerState>) {
    device.value = self ?? null
    devices.value = all ?? []
    powerStates.value = power ?? {}
  }

  function applyPrompt(prompt: PairPrompt) {
    prompts.value = [...prompts.value.filter((p) => p.requestId !== prompt.requestId), prompt]
  }

  function applyClosed(closed: PairClosed) {
    prompts.value = prompts.value.filter((p) => p.requestId !== closed.requestId)
    Reflect.deleteProperty(challenges.value, closed.requestId)
    outcome.value = closed
    if (outcomeTimer) clearTimeout(outcomeTimer)
    outcomeTimer = setTimeout(() => (outcome.value = null), 4000)
  }

  const send = (message: Parameters<ReturnType<typeof useWebSocket>['send']>[0]) => useWebSocket().send(message)

  const sendHeartbeat = () => send({ type: 'pair-heartbeat' })
  const resumePairing = () => send({ type: 'resume-pairing' })
  const decide = (requestId: string, accept: boolean) => send({ type: 'pair-decision', requestId, accept })
  const renameDevice = (id: string, name: string) => send({ type: 'update-device', id, name })
  const updateSettings = (id: string, settings: Partial<DeviceSettings>) =>
    send({ type: 'update-device', id, settings })
  const revokeDevice = (id: string) => send({ type: 'revoke-device', id })
  const createEnrollmentToken = (label?: string) => {
    enrollment.value = null
    send({ type: 'create-enrollment-token', ...(label ? { label } : {}) })
  }

  return {
    device,
    devices,
    powerStates,
    pairingMode,
    prompts,
    challenges,
    outcome,
    enrollment,
    applySnapshot,
    applyPrompt,
    applyClosed,
    sendHeartbeat,
    resumePairing,
    decide,
    renameDevice,
    updateSettings,
    revokeDevice,
    createEnrollmentToken,
  }
})
