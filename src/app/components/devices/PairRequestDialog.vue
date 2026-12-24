<template>
  <div v-if="prompt" class="overlay" @keydown="onKeydown">
    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-label="Pairing request" tabindex="-1">
      <template v-if="challenge === undefined">
        <h2 class="dialog-title">Pair request</h2>
        <p v-if="prompt.role === 'editor'" class="danger-note" role="alert">
          This device is asking to be an editor. An editor can control everything: macros, plugins, other devices and
          this computer. Only confirm if you started this yourself.
        </p>
        <dl class="facts">
          <dt>Role</dt>
          <dd>{{ prompt.role }}</dd>
          <dt>Name</dt>
          <dd>{{ prompt.label }}</dd>
          <dt>Address</dt>
          <dd class="mono">{{ prompt.ip }}</dd>
          <dt>Browser</dt>
          <dd>{{ prompt.userAgent }}</dd>
          <dt>Asked</dt>
          <dd>{{ ageSeconds }}s ago</dd>
        </dl>
        <div class="dialog-actions">
          <button class="btn btn-secondary" @click="devices.decide(prompt.requestId, false)">Reject</button>
          <button class="btn btn-primary" @click="devices.decide(prompt.requestId, true)">Confirm</button>
        </div>
      </template>
      <template v-else>
        <h2 class="dialog-title">Tap this number on the device</h2>
        <p class="big-number" aria-live="polite">{{ challenge }}</p>
      </template>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useDevicesStore } from '~/stores/devices'
import { useDialogFocus } from '~/composables/useDialogFocus'

/** A device asking to pair: confirm or reject it, then show the number it must tap. */
const devices = useDevicesStore()
const { prompts, challenges } = storeToRefs(devices)

const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null
onMounted(() => (clock = setInterval(() => (now.value = Date.now()), 1000)))
onBeforeUnmount(() => clock && clearInterval(clock))

/** The request being decided, or confirmed and waiting on its number. */
const prompt = computed(() => prompts.value[0])
const dialog = ref<HTMLElement | null>(null)
const onKeydown = useDialogFocus(dialog, () => !!prompt.value)
const challenge = computed(() => (prompt.value ? challenges.value[prompt.value.requestId] : undefined))

const ageSeconds = computed(() => {
  // The prompt carries when it expires, 60 seconds after it was made.
  if (!prompt.value) return 0
  return Math.max(0, 60 - Math.max(0, Math.round((prompt.value.expiresAt - now.value) / 1000)))
})
</script>

<style scoped lang="postcss">
.overlay {
  position: fixed;
  inset: 0;
  z-index: 10002;
  display: grid;
  place-items: center;
  padding: var(--space-4);
  background: var(--color-overlay);
}

.dialog {
  width: min(100%, 32rem);
  padding: var(--space-6);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  border: var(--border-width) solid var(--color-border);
  color: var(--color-ink);
  text-align: center;
  outline: none;
}

.dialog-title {
  font-size: 1.4rem;
  font-weight: 700;
  margin-bottom: var(--space-4);
}

.danger-note {
  margin-bottom: var(--space-4);
  padding: var(--space-3);
  border: 2px solid var(--color-danger);
  border-radius: var(--radius-md);
  color: var(--color-danger-text);
  font-weight: 600;
  text-align: left;
}

.facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-2) var(--space-4);
  margin-bottom: var(--space-5);
  text-align: left;

  dt {
    color: var(--color-muted);
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.14em;
    font-weight: 600;
  }

  dd {
    word-break: break-word;
  }
}

.dialog-actions {
  display: flex;
  justify-content: center;
  gap: var(--space-3);
}

.big-number {
  font-size: 7rem;
  font-weight: 800;
  line-height: 1;
  color: var(--color-primary);
  font-variant-numeric: tabular-nums;
}

.mono {
  font-family: var(--font-mono);
}
</style>
