<template>
  <Transition name="fade">
    <div v-if="text" class="connection" :class="{ inline, lost }" role="status">{{ text }}</div>
  </Transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWebSocket } from '~/composables/useWebSocket'
import { useMacroStore } from '~/stores/macro'
import { REFUSALS } from '~/utils/refusals'

/**
 * A line of text while what is on screen may be out of date or isn't being saved. It says nothing as the page first
 * connects, when there is nothing old to see yet.
 */
defineProps<{
  /** In a header, for example. Otherwise it floats at the top of the page. */
  inline?: boolean
}>()

const { status, fatalError } = useWebSocket()
const store = useMacroStore()

const lost = computed(() => status.value === 'offline')

const text = computed(() => {
  const error = fatalError.value
  // NotPaired covers the page and explains it.
  if (error && REFUSALS[error.code]) return ''
  if (lost.value) return error ? `Disconnected: ${error.message}` : 'Disconnected from Server.'
  if (status.value === 'reconnecting') return 'Reconnecting… showing the last known layout.'
  if (store.saveNotice) return store.saveNotice
  return store.saveFailing ? 'Changes are not being saved. Is the disk full?' : ''
})
</script>

<style lang="postcss" scoped>
.connection {
  position: fixed;
  z-index: 10000;
  top: 0.75rem;
  left: 50%;
  translate: -50%;
  max-width: 90vw;
  padding: 0.5rem 1rem;
  border-radius: var(--radius-pill);
  background: var(--color-warning);
  color: #fff;
  font-size: 0.85rem;
  text-align: center;
  /* There can be macros under it, and those still have to work. */
  pointer-events: none;

  &.lost {
    background: var(--color-danger);
  }

  &.inline {
    /* A header on a phone has no room for it. */
    top: 4rem;
    width: max-content;

    @media (min-width: 721px) {
      position: static;
      flex: none;
      width: auto;
      translate: none;
      white-space: nowrap;
    }
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.18s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
