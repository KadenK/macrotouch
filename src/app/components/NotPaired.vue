<template>
  <div v-if="show" class="not-paired" role="alert">
    <div class="panel">
      <!-- Inline rather than an <Icon>: the packaged master serves static files
           only, so the icon runtime has nothing to resolve a name against. -->
      <svg class="mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="4.5" y="10.5" width="15" height="10" rx="2" stroke="currentColor" stroke-width="1.6" />
        <path d="M8 10.5V7.5a4 4 0 1 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      </svg>
      <h1>{{ content.title }}</h1>
      <p>
        {{ content.reason }}
      </p>
      <NuxtLink to="/" external class="btn btn-primary">Start over</NuxtLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWebSocket } from '~/composables/useWebSocket'

/**
 * Shown when the master refuses this device.
 *
 * It covers the page rather than sitting alongside the layout: the last-known
 * screen is still rendered underneath, and tapping a macro on it would do
 * nothing — so leaving it reachable would read as the app being broken rather
 * than as this device being locked out.
 *
 * The refusal is terminal, so there is nothing to retry. "Start over" is a
 * full page load of `/`, which offers to pair again.
 */
const { fatalError } = useWebSocket()

const MESSAGES: Record<string, { title: string; reason: string }> = {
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

const content = computed(
  () => (fatalError.value ? MESSAGES[fatalError.value.code] : undefined) ?? MESSAGES['not-paired']!,
)
const show = computed(() => !!fatalError.value && fatalError.value.code in MESSAGES)
</script>

<style lang="postcss" scoped>
.not-paired {
  position: fixed;
  inset: 0;
  z-index: 10001;
  display: grid;
  place-items: center;
  padding: var(--space-6);
  background: var(--color-canvas);
}

.panel {
  max-width: 32rem;
  text-align: center;
  color: var(--color-ink);
}

.mark {
  width: 3rem;
  height: 3rem;
  color: var(--color-danger);
  margin-bottom: var(--space-3);
}

h1 {
  font-size: clamp(1.4rem, 4vw, 1.9rem);
  font-weight: 700;
  margin-bottom: var(--space-3);
}

p {
  color: var(--color-ink-2);
  line-height: 1.6;
  margin-bottom: var(--space-4);
}
</style>
