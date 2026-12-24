<template>
  <section class="pair-panel" aria-label="Pair a device">
    <p class="intro">
      Open one of these addresses on the device, or scan its QR code, and choose how it should pair. Devices can only
      ask to pair while this panel is open.
    </p>
    <p class="intro">
      The connection is encrypted with this computer's own certificate, so a browser warns about it the first time. The
      device shows how to continue, or how to install the certificate, which an iPhone or iPad needs.
    </p>

    <div class="card mode-card" :class="{ 'is-on': pairingMode.on }">
      <div>
        <strong>{{ pairingMode.on ? 'Ready to pair' : pairingMode.capped ? 'Pairing paused' : 'Starting…' }}</strong>
        <p v-if="pairingMode.on && minutesLeft !== null" class="mode-note">
          Pairing stays open for about {{ minutesLeft }} more minute{{ minutesLeft === 1 ? '' : 's' }}.
        </p>
        <p v-else-if="pairingMode.capped" class="mode-note">
          Pairing timed out to stay safe. Resume it when you are ready for another device.
        </p>
      </div>
      <button v-if="pairingMode.capped" class="btn btn-primary" @click="devices.resumePairing()">Resume pairing</button>
    </div>

    <p v-if="devices.outcome" class="outcome" role="status">
      {{ outcomeText }}
    </p>

    <div v-if="loading" class="card status-card">
      <div class="pulse">Loading network interfaces...</div>
    </div>

    <div v-else-if="error" class="card status-card status-error">Error: {{ error }}</div>

    <div v-else-if="networkInterfaces.length === 0" class="card status-card status-empty">
      No private LAN IPv4 addresses found.
    </div>

    <div v-else class="interface-list">
      <div
        v-for="(iface, index) in networkInterfaces"
        :key="index"
        class="card interface-card"
        :class="{ 'is-selected': index === selectedIndex }"
        @click="selectedIndex = index"
      >
        <div class="card-main">
          <button type="button" class="card-title" :aria-expanded="index === selectedIndex">
            <span class="label">Interface</span>
            <span class="value">{{ iface.name }}</span>
            <span v-if="index === 0" class="badge" title="Primary interface (recommended)">Primary</span>
          </button>

          <div class="card-row">
            <span class="label">IP</span>
            <span class="value mono">{{ iface.ip }}</span>
          </div>

          <div class="card-row">
            <span class="label">URL</span>
            <a :href="iface.url" target="_blank" rel="noopener noreferrer" class="link" @click.stop>
              {{ iface.url }}
            </a>
          </div>
        </div>

        <div v-if="index === selectedIndex" class="qr">
          <img v-if="qrCodes[iface.url]" :src="qrCodes[iface.url]" :alt="`QR code for ${iface.url}`" />
          <div v-else class="qr-placeholder">Generating QR…</div>
        </div>
      </div>
    </div>
  </section>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useNetwork } from '~/composables/getIPAddresses'
import { useDevicesStore } from '~/stores/devices'
import { useWebSocket } from '~/composables/useWebSocket'

/**
 * The addresses to pair from, and the heartbeat that keeps pairing open. The
 * master closes pairing 20 s after the last heartbeat, so unmounting this
 * panel (closing it, or leaving the page) ends pairing on its own.
 */
const { networkInterfaces, qrCodes, loading, error, refresh } = useNetwork()

const selectedIndex = ref(0)

const devices = useDevicesStore()
const { pairingMode } = storeToRefs(devices)

const HEARTBEAT_MS = 10_000
let heartbeat: ReturnType<typeof setInterval> | null = null
let clock: ReturnType<typeof setInterval> | null = null
const now = ref(Date.now())

// Immediately, and again whenever the socket comes back, so a reconnect does not wait out the interval.
const { isConnected } = useWebSocket()
watch(isConnected, (connected) => connected && devices.sendHeartbeat(), {
  immediate: true,
})

onMounted(() => {
  heartbeat = setInterval(() => {
    devices.sendHeartbeat()
    // This computer may have joined another network.
    void refresh()
  }, HEARTBEAT_MS)
  clock = setInterval(() => (now.value = Date.now()), 1000)
})

onBeforeUnmount(() => {
  if (heartbeat) clearInterval(heartbeat)
  if (clock) clearInterval(clock)
})

const minutesLeft = computed(() =>
  pairingMode.value.expiresAt ? Math.max(1, Math.ceil((pairingMode.value.expiresAt - now.value) / 60_000)) : null,
)

const OUTCOMES: Record<string, string> = {
  paired: 'Device paired.',
  rejected: 'Request rejected.',
  failed: 'Pairing failed: the wrong number was chosen.',
  expired: 'The request timed out.',
  cancelled: 'The request was cancelled.',
}
const outcomeText = computed(() => (devices.outcome ? (OUTCOMES[devices.outcome.outcome] ?? '') : ''))
</script>

<style scoped lang="postcss">
.intro {
  margin-bottom: var(--space-4);
  color: var(--color-muted);
}

.mode-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-4);

  &.is-on {
    border-color: var(--color-primary);
  }
}

.mode-note {
  margin-top: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-muted);
}

.outcome {
  margin-bottom: var(--space-4);
  color: var(--color-ink-2);
  font-weight: 600;
}

.status-card {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 120px;
  color: var(--color-ink-2);
}

.status-error {
  border-color: rgba(220, 38, 38, 0.35);
  background: rgba(220, 38, 38, 0.04);
  color: var(--color-danger-text);
}

.status-empty {
  color: var(--color-muted);
  background: var(--color-primary-50);
}

.pulse {
  animation: pulse 2s var(--ease-out) infinite;
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
}

.interface-list {
  display: grid;
  gap: var(--space-6);
}

.interface-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 220px;
  gap: var(--space-6);
  align-items: center;
}

.card-main {
  display: grid;
  gap: var(--space-4);
}

.card-title {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.card-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.label {
  font-size: var(--text-xs);
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: var(--color-muted);
  font-weight: 600;
}

.value {
  font-size: var(--text-lg);
  color: var(--color-ink);
  font-weight: 600;
}

.mono {
  font-family: var(--font-mono);
  font-size: var(--text-base);
  font-weight: 500;
}

.badge {
  padding: 0.15rem 0.6rem;
  border-radius: var(--radius-pill);
  background: var(--color-primary-50);
  color: var(--color-primary-600);
  border: 1px solid rgba(29, 78, 216, 0.2);
  font-size: var(--text-xs);
  font-weight: 700;
}

.link {
  color: var(--color-primary);
  font-weight: 600;
  font-size: var(--text-base);
  word-break: break-all;
}

.link:hover {
  color: var(--color-primary-600);
}

.qr {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-2);
  border-radius: var(--radius-md);
  background: var(--color-canvas);
  border: 1px dashed var(--color-border);
  min-height: 220px;
}

.qr img {
  width: 200px;
  height: 200px;
  display: block;
}

.qr-placeholder {
  text-align: center;
  color: var(--color-muted);
  font-size: var(--text-sm);
}

.interface-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr); /* single column by default */
  gap: var(--space-6);
  align-items: center;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.interface-card.is-selected {
  grid-template-columns: minmax(0, 1fr) 220px; /* expand to show QR column */
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.interface-card:not(.is-selected):hover {
  border-color: var(--color-primary);
  opacity: 0.85;
}

@media (max-width: 900px) {
  .interface-card,
  .interface-card.is-selected {
    grid-template-columns: 1fr;
  }

  .qr {
    justify-content: flex-start;
  }
}
</style>
