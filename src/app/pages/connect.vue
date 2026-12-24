<template>
  <div class="page connect-page">
    <Icon class="logo" name="mt:logo" size="3.5rem" />

    <p v-if="checking" class="subtitle">Connecting…</p>

    <template v-else>
      <h1 class="title">{{ canContinue ? 'Continue to MacroTouch' : 'Install the certificate' }}</h1>

      <template v-if="canContinue">
        <p class="subtitle">
          MacroTouch encrypts its connection with a certificate your computer made, which your browser doesn't know yet.
          It will say the connection is not private. Choose <strong>Advanced</strong>, then continue to the page.
        </p>
        <a class="btn btn-primary" :href="target">Continue</a>
      </template>
      <p v-else class="subtitle">
        This browser only connects to MacroTouch once your computer's certificate is installed on this device.
      </p>

      <section class="card steps">
        <h2 v-if="canContinue" class="steps-title">Remove the warning (optional)</h2>
        <ol>
          <li>
            <a :href="CERTIFICATE_URL" class="link">Download the certificate</a
            >{{ system === 'ios' ? ' in Safari, and choose Allow.' : '.' }}
          </li>
          <li>
            Before trusting it, check that the SHA-256 fingerprint your device shows is the one in the editor, under
            Settings → Connection.
          </li>
          <li v-for="step in STEPS[system]" :key="step">{{ step }}</li>
          <li>Come back to this page.</li>
        </ol>
        <p class="hint">It is limited to private addresses and .local names, so it can't vouch for websites.</p>
      </section>

      <button v-if="!canContinue" class="btn btn-primary" @click="check">Try again</button>
      <p class="hint">
        If this device can't do this, turn on <strong>Allow unencrypted connections</strong> in the editor, under
        Settings → Connection.
      </p>
    </template>
  </div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CERTIFICATE_URL } from '~/composables/useCertificate'

/**
 * Moves a device from HTTP to HTTPS.
 *
 * The master sends every plain HTTP page here. When this browser already
 * accepts the certificate it goes straight on; otherwise this says what to do.
 * A secure page whose websocket is refused comes here too.
 */
definePageMeta({ layout: 'plain' })

type System = 'ios' | 'android' | 'mac' | 'windows' | 'other'

const STEPS: Record<System, string[]> = {
  ios: [
    'Open the Settings app, tap Profile Downloaded, and install it.',
    'Go to General → About → Certificate Trust Settings and turn on MacroTouch.',
  ],
  android: ['In the Settings app, search for "CA certificate", choose Install anyway, and pick the downloaded file.'],
  mac: ['Open it in Keychain Access, then double-click MacroTouch, open Trust, and choose Always Trust.'],
  windows: ['Open it, choose Install Certificate, and place it in Trusted Root Certification Authorities.'],
  other: ["Import it as a certificate authority in your browser's or system's certificate settings."],
}

const system = ref<System>('other')
const checking = ref(true)
/** Where the device was going, on HTTPS. */
const target = ref('')
/** Accepting the warning is enough. It isn't on iOS, nor when that has been done and the websocket still fails. */
const canContinue = computed(() => system.value !== 'ios' && window.location.protocol === 'http:')

function detectSystem(): System {
  const ua = navigator.userAgent
  // iPadOS calls itself a Mac.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Macintosh/.test(ua)) return 'mac'
  return /Windows/.test(ua) ? 'windows' : 'other'
}

/** The wanted page on this same host. Anything pointing elsewhere becomes the start page. */
function targetUrl(): string {
  const base = `https://${window.location.host}`
  try {
    const url = new URL(new URLSearchParams(window.location.search).get('to') || '/', base)
    if (url.origin === new URL(base).origin && url.pathname !== '/connect') return url.href
  } catch {
    // Not an address at all.
  }
  return `${base}/`
}

/** Tries a secure websocket, the strictest thing the app needs. */
const accepted = () =>
  new Promise<boolean>((resolve) => {
    const socket = new WebSocket(`wss://${window.location.host}/ws`)
    const done = (ok: boolean) => {
      clearTimeout(timer)
      socket.onopen = socket.onclose = null
      socket.close()
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), 5000)
    socket.onopen = () => done(true)
    socket.onclose = () => done(false)
  })

let busy = false
async function check() {
  if (busy) return
  busy = true
  if (await accepted()) window.location.replace(target.value)
  else checking.value = false
  busy = false
}

/** Back from the Settings app, perhaps with the certificate installed. */
const onVisible = () => {
  if (document.visibilityState === 'visible') void check()
}

onMounted(() => {
  system.value = detectSystem()
  target.value = targetUrl()
  void check()
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
</script>

<style lang="postcss" scoped>
.connect-page {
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

.steps {
  box-sizing: border-box;
  width: min(100%, 30rem);
  text-align: left;

  ol {
    display: grid;
    gap: var(--space-2);
    padding-left: 1.25rem;
  }
}

.steps-title {
  margin-bottom: var(--space-3);
  font-size: var(--text-lg);
  font-weight: 700;
}

.link {
  color: var(--color-primary);
  font-weight: 600;
}

.hint {
  max-width: 30rem;
  color: var(--color-muted);
  font-size: var(--text-sm);
}

.steps .hint {
  margin-top: var(--space-3);
}
</style>
