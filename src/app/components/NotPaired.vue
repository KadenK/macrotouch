<template>
  <section v-if="refusal" class="refusal" role="alert">
    <div class="explanation">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
        <path d="M8 10.5V7.5a4 4 0 1 1 8 0v3" stroke-linecap="round" />
      </svg>
      <h1>{{ refusal.title }}</h1>
      <p>{{ refusal.reason }}</p>
      <NuxtLink to="/" external class="btn btn-primary">Start over</NuxtLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWebSocket } from '~/composables/useWebSocket'
import { REFUSALS } from '~/utils/refusals'

/**
 * Covers the page once the master has turned this device away. The macros would still be there behind it, but
 * tapping one would do nothing. "Start over" really loads `/`, where the device can be paired again.
 */
const { fatalError } = useWebSocket()
const refusal = computed(() => fatalError.value && REFUSALS[fatalError.value.code])
</script>

<style lang="postcss" scoped>
.refusal {
  display: flex;
  position: fixed;
  /* Also over the connection banner. */
  z-index: 10001;
  inset: 0;
  padding: var(--space-6);
  background: var(--color-canvas);
  color: var(--color-ink);
}

.explanation {
  margin: auto;
  max-width: 32rem;
  text-align: center;

  svg {
    width: 3rem;
    aspect-ratio: 1;
    margin-bottom: var(--space-3);
    color: var(--color-danger-text);
  }

  h1 {
    margin-bottom: var(--space-3);
    font-weight: 700;
    font-size: clamp(1.4rem, 4vw, 1.9rem);
  }

  p {
    margin-bottom: var(--space-4);
    line-height: 1.6;
    color: var(--color-ink-2);
  }
}
</style>
