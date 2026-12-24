import { defineComponent, onBeforeUnmount, onMounted } from 'vue'
import { wakeLockReleases } from '~/composables/usePowerBehaviors'

/** Suspends the Keep awake setting, which the remote page applies. */
export default defineComponent({
  inheritAttrs: false,
  setup() {
    onMounted(() => wakeLockReleases.value++)
    onBeforeUnmount(() => wakeLockReleases.value--)
    return () => null
  },
})
