<template>
  <div class="page pair-page">
    <h1 class="title">Pair this device</h1>

    <template v-if="phase === 'idle'">
      <p class="subtitle">
        Pairing as {{ role === 'editor' ? 'an editor' : 'a remote' }}. An editor has to start pairing on the Devices
        page of another device.
      </p>
      <label class="field">
        <span class="label">Name for this device</span>
        <input v-model="label" class="text-input" type="text" maxlength="60" />
      </label>
      <p v-if="role === 'editor'" class="warn">
        An editor can control everything on this computer, including plugins and other devices.
      </p>
      <button class="btn btn-primary" :disabled="!label.trim()" @click="start">Send request</button>
    </template>

    <template v-else-if="phase === 'sending' && !requestId">
      <p class="subtitle">Sending request…</p>
    </template>

    <template v-else-if="phase === 'pending'">
      <p class="subtitle">Waiting for an editor to confirm on their screen…</p>
      <p class="countdown" aria-live="polite">{{ secondsLeft }}s</p>
    </template>

    <template v-else-if="phase === 'choices' || (phase === 'sending' && requestId)">
      <p class="subtitle">Tap the number shown on the editor's screen.</p>
      <div class="choices">
        <button v-for="n in choices" :key="n" class="choice" :disabled="phase === 'sending'" @click="pick(n)">
          {{ n }}
        </button>
      </div>
    </template>

    <template v-else-if="phase === 'done'">
      <p class="subtitle">{{ finishError || 'Paired. Opening…' }}</p>
      <button v-if="finishError" class="btn btn-primary" @click="retry">Try again</button>
    </template>

    <template v-else>
      <p class="error" role="alert">{{ errorText }}</p>
      <button v-if="error?.code !== 'pairing-closed'" class="btn btn-primary" @click="retry">Try again</button>
      <button v-else class="btn btn-primary" @click="retry">I asked, try again</button>
      <NuxtLink to="/" class="back">Back</NuxtLink>
    </template>
  </div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePairingSocket } from '~/composables/usePairingSocket'
import type { PairableRole } from '~~/packages/shared/types/device'

definePageMeta({ layout: 'plain' })

const route = useRoute()
const role = computed<PairableRole>(() => (route.query.role === 'editor' ? 'editor' : 'remote'))

const pairing = usePairingSocket()
const phase = computed(() => pairing.state.phase)
const error = computed(() => pairing.state.error)
const choices = computed(() => pairing.state.choices)
const requestId = computed(() => pairing.state.requestId)

/** A short name from the user agent, e.g. "Chrome on Android". The user may change it. */
function guessLabel(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /(Chrome|CriOS)\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser'
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return os ? `${browser} on ${os}` : browser
}

const label = ref('')

function start() {
  pairing.requestPairing(role.value, label.value.trim())
}

function retry() {
  finishError.value = ''
  pairing.reset()
}

// Countdown to the pending request's expiry.
const now = ref(Date.now())
const secondsLeft = computed(() => Math.max(0, Math.ceil((pairing.state.expiresAt - now.value) / 1000)))
let tick: ReturnType<typeof setInterval> | null = null

const errorText = computed(() => {
  switch (error.value?.code) {
    case 'pairing-closed':
      return 'Ask an editor to press Pair a device on the Devices page, then try again.'
    case 'pairing-busy':
      return 'Another device is pairing right now. Wait a moment and try again.'
    case 'pair-expired':
      return 'The request timed out before an editor answered. Try again.'
    case 'pair-failed':
      return 'Pairing did not go through: it was rejected or the wrong number was tapped. Try again.'
    default:
      return error.value?.message || 'Something went wrong. Try again.'
  }
})

const finishError = ref('')

function pick(choice: number) {
  pairing.answer(pairing.state.requestId, choice)
}

watch(
  () => pairing.state.phase,
  async (next) => {
    if (next !== 'done') return
    try {
      await pairing.completeTicket(pairing.state.ticket)
      location.href = role.value === 'editor' ? '/editor' : '/remote'
    } catch (e) {
      finishError.value = e instanceof Error ? e.message : 'Could not finish pairing.'
    }
  },
)

onMounted(() => {
  label.value = guessLabel()
  tick = setInterval(() => (now.value = Date.now()), 500)
})

onBeforeUnmount(() => {
  if (tick) clearInterval(tick)
})
</script>

<style lang="postcss" scoped>
.pair-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  box-sizing: border-box;
  min-height: 100vh;
  padding: var(--space-6);
  text-align: center;
}

.title {
  font-size: clamp(1.6rem, 4vw, 2.2rem);
  font-weight: 700;
}

.subtitle {
  max-width: 30rem;
  color: var(--color-muted);
}

.warn {
  max-width: 30rem;
  color: var(--color-danger-text);
  font-size: var(--text-sm);
}

.error {
  max-width: 30rem;
  color: var(--color-danger-text);
  font-size: 1.1rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: min(100%, 20rem);
  text-align: left;
}

.label {
  font-size: var(--text-xs);
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: var(--color-muted);
  font-weight: 600;
}

.text-input {
  padding: 0.6rem 0.8rem;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: var(--color-input-bg);
  color: var(--color-ink);
  font-size: 1rem;
}

.countdown {
  font-size: 2.5rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
  gap: var(--space-3);
  width: min(100%, 36rem);
}

.choice {
  min-height: 6rem;
  border: 2px solid var(--color-primary);
  border-radius: var(--radius-lg);
  background: var(--color-primary-50);
  color: var(--color-ink);
  font-size: 2.5rem;
  font-weight: 700;
  cursor: pointer;
}

.choice:disabled {
  opacity: 0.5;
}

.back {
  color: var(--color-muted);
  font-size: var(--text-sm);
}
</style>
