<template>
  <!-- On the body: the page may be rotated, and these can cover everything. -->
  <Teleport to="body">
    <div v-if="running.length" class="power-behaviors">
      <component
        :is="behavior.component"
        v-for="behavior in running"
        :key="behavior.key"
        :state="behavior.state"
        :prev-state="prevState"
        :settings="behavior.settings"
      />
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue'
import { useDevicesStore } from '~/stores/devices'
import { useWebSocket } from '~/composables/useWebSocket'
import { powerBehaviors } from '~/composables/usePowerBehaviors'
import { useFollowedPowerState } from '~/composables/useFollowedPowerState'
import { withDefaultParameters } from '~~/packages/shared/types/action'
import { powerBehaviorUse } from '~~/packages/shared/types/power'

/** Runs what this remote is set to do in the current state of the computer it follows. */
const devices = useDevicesStore()
const { fatalError } = useWebSocket()
const { state, prevState } = useFollowedPowerState()

/** Counts the states, so a `change` behavior starts anew in each. */
const visit = ref(0)
watch(state, () => visit.value++, { flush: 'sync' })

const running = computed(() => {
  const current = state.value
  // A remote that was refused has to show why.
  if (!current || fatalError.value) return []
  const choices = devices.device?.settings.powerBehaviors
  return powerBehaviors.value.flatMap((behavior) => {
    const choice = choices?.[behavior.id]
    const { enabled, states } = powerBehaviorUse(behavior, choice)
    const onChange = behavior.mode === 'change'
    if (!(onChange ? enabled : current !== 'active' && states.includes(current))) return []
    return {
      key: onChange ? `${behavior.id}:${visit.value}` : behavior.id,
      component: behavior.component,
      state: current,
      settings: withDefaultParameters(behavior.settings ?? [], choice?.settings),
    }
  })
})
</script>

<style scoped>
/* Only a behavior that asks for them gets taps. */
.power-behaviors {
  position: fixed;
  inset: 0;
  z-index: 10002;
  pointer-events: none;
}
</style>
