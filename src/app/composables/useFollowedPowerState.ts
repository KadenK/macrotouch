import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { OFFLINE_GRACE_MS, type PowerState } from '~~/packages/shared/types/power'
import { useDevicesStore } from '~/stores/devices'
import { useWebSocket } from '~/composables/useWebSocket'

/**
 * The power state of the computer this remote follows. Undefined when it
 * follows none, or hasn't heard about it yet. `prevState` is the one before,
 * undefined for the first since the page loaded or began following that computer.
 *
 * The master often runs on that same computer and goes down with it, so a
 * remote that has lost the master works out `offline` for itself. One last
 * heard to be going to sleep is still asleep.
 */
export function useFollowedPowerState() {
  const devices = useDevicesStore()
  const ws = useWebSocket()
  const state = ref<PowerState>()
  const prevState = ref<PowerState>()
  watch(state, (_now, before) => (prevState.value = before), { flush: 'sync' })

  const nodeId = computed(() => devices.device?.settings.boundNodeId ?? undefined)
  const reported = computed(() => (nodeId.value ? devices.powerStates[nodeId.value] : undefined))
  watch(
    nodeId,
    () => {
      state.value = reported.value
      // Another computer's state says nothing about this one.
      prevState.value = undefined
    },
    { immediate: true, flush: 'sync' },
  )
  // Missing from the list means the master doesn't know yet, so the last known state stands.
  watch(
    () => devices.powerStates,
    () => (state.value = reported.value ?? state.value),
  )

  let timer: ReturnType<typeof setTimeout> | undefined
  watch(
    ws.isConnected,
    (connected) => {
      clearTimeout(timer)
      if (connected) return
      timer = setTimeout(
        () => {
          if (state.value && state.value !== 'asleep') state.value = 'offline'
        },
        ws.lastHeardAt() + OFFLINE_GRACE_MS - Date.now(),
      )
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => clearTimeout(timer))

  return { state, prevState }
}
