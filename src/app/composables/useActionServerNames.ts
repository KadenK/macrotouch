import { computed } from 'vue'
import { useDevicesStore } from '~/stores/devices'
import { useMacroStore } from '~/stores/macro'

/** Every enrolled action server's name by node id, connected or not. One that enrolled twice is listed once. */
export function useActionServerNames() {
  const devices = useDevicesStore()
  const macroStore = useMacroStore()
  return computed(() => {
    const localId = macroStore.localNode?.nodeId
    return new Map(
      devices.devices.flatMap(({ nodeId, name }) =>
        nodeId ? [[nodeId, nodeId === localId ? 'This Computer' : name] as const] : [],
      ),
    )
  })
}
