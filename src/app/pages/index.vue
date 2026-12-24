<template>
  <div class="page choose-page">
    <Icon class="logo" name="mt:logo" size="4rem" />
    <h1 class="brand">MacroTouch</h1>

    <p v-if="loading" class="subtitle">
      {{ autoClaim ? 'Setting up this computer…' : 'Loading…' }}
    </p>
    <p v-else-if="loadError" class="subtitle error" role="alert">
      {{ loadError }}
    </p>

    <p v-else-if="autoClaim && !message" class="subtitle">Setting up this computer…</p>

    <form v-else-if="session?.claimOpen" class="claim" @submit.prevent="submit">
      <h2 class="heading">Claim this install</h2>
      <p class="subtitle">
        Enter the setup code shown in the MacroTouch console on the computer. The first device to claim becomes an
        editor.
      </p>
      <input
        v-model="code"
        class="code-input"
        type="text"
        inputmode="text"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        maxlength="9"
        placeholder="XXXX-XXXX"
        aria-label="Setup code"
        :disabled="busy"
      />
      <p v-if="message" class="error" role="alert">{{ message }}</p>
      <button type="submit" class="btn btn-primary" :disabled="busy || normalized.length !== 8">
        {{ busy ? 'Claiming…' : 'Claim' }}
      </button>
    </form>

    <template v-else>
      <p class="subtitle">What is this device?</p>
      <div class="choices">
        <NuxtLink class="choice" to="/pair?role=remote">Pair as remote</NuxtLink>
        <NuxtLink class="choice" to="/pair?role=editor">Pair as editor</NuxtLink>
      </div>
      <p class="hint">An editor has to press Pair a device on the Devices page of an already paired device first.</p>
    </template>
  </div>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue'
import { fetchSession, type Session } from '~/composables/useSession'
import { usePairingSocket } from '~/composables/usePairingSocket'

definePageMeta({ layout: 'plain' })

const session = ref<Session | null>(null)
const loading = ref(true)
const loadError = ref('')

const code = ref('')
const message = ref('')
const busy = ref(false)

const pairing = usePairingSocket()

// Electron opens the page as `/#setup=<code>` after reading the setup code
// itself. The claim then runs on its own, and the form only appears if it fails.
const setupFromHash = import.meta.client ? new URLSearchParams(location.hash.slice(1)).get('setup') : null
const autoClaim = ref(Boolean(setupFromHash))

/** The code as the master compares it: no dash or spaces, upper case. */
const normalized = computed(() => code.value.replace(/[^a-z0-9]/gi, '').toUpperCase())

function submit() {
  if (busy.value || normalized.value.length !== 8) return
  message.value = ''
  busy.value = true
  pairing.claim(normalized.value)
}

watch(
  () => pairing.state.phase,
  async (phase) => {
    if (phase === 'failed') {
      busy.value = false
      message.value =
        pairing.state.error?.code === 'bad-code'
          ? 'That code is not right. Check it against the console and try again.'
          : (pairing.state.error?.message ?? 'Something went wrong.')
    } else if (phase === 'done') {
      try {
        await pairing.completeTicket(pairing.state.ticket)
        location.href = '/editor'
      } catch (error) {
        busy.value = false
        message.value = error instanceof Error ? error.message : 'Could not finish claiming.'
      }
    }
  },
)

onMounted(async () => {
  try {
    session.value = await fetchSession()
  } catch {
    loadError.value = 'Could not reach MacroTouch. Is it running?'
    loading.value = false
    return
  }
  loading.value = false

  if (setupFromHash) {
    history.replaceState(null, '', location.pathname + location.search)
    if (session.value.claimOpen) {
      code.value = setupFromHash
      submit()
    } else autoClaim.value = false
  }
})
</script>

<style lang="postcss" scoped>
.choose-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  box-sizing: border-box;
  min-height: 100vh;
  padding: var(--space-6);
  text-align: center;
}

.brand {
  font-size: clamp(1.8rem, 2.6vw, 2.8rem);
  font-weight: 700;
  color: var(--color-primary);
}

.heading {
  font-size: 1.4rem;
  font-weight: 700;
}

.subtitle {
  max-width: 28rem;
  color: var(--color-muted);
}

.hint {
  max-width: 28rem;
  color: var(--color-muted);
  font-size: var(--text-sm);
}

.error {
  color: var(--color-danger-text);
}

.claim {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
}

.code-input {
  width: 14rem;
  padding: 0.7rem 1rem;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: var(--color-input-bg);
  color: var(--color-ink);
  font-family: var(--font-mono);
  font-size: 1.6rem;
  letter-spacing: 0.15em;
  text-align: center;
  text-transform: uppercase;
}

.choices {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-3);
}

.choice {
  background: var(--color-primary-50);
  color: var(--color-ink);
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  padding: 0.8rem 2rem;
  font-size: 1.2rem;
  font-weight: 600;
  text-decoration: none;
}

.choice:hover {
  background: var(--color-hover);
}
</style>
