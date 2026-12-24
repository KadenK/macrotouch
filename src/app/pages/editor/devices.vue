<template>
  <div class="devices-page">
    <div class="devices-content">
      <header class="page-head">
        <h1 class="title">Devices</h1>
        <button class="btn" :class="pairing ? 'btn-secondary' : 'btn-primary'" @click="pairing = !pairing">
          {{ pairing ? 'Stop pairing' : 'Pair a device' }}
        </button>
      </header>

      <PairPanel v-if="pairing" class="card pair-panel" />

      <div class="tabs" role="tablist" aria-label="Device types" @keydown="onTabKey">
        <button
          v-for="group in groups"
          :id="`tab-${group.role}`"
          :key="group.role"
          class="tab"
          :class="{ 'tab--active': group.role === activeRole }"
          role="tab"
          type="button"
          :aria-selected="group.role === activeRole"
          :aria-controls="`panel-${group.role}`"
          :tabindex="group.role === activeRole ? 0 : -1"
          @click="selectTab(group.role)"
        >
          {{ group.title }} <span class="count">{{ group.list.length }}</span>
        </button>
      </div>

      <section
        v-for="group in groups"
        v-show="group.role === activeRole"
        :id="`panel-${group.role}`"
        :key="group.role"
        class="group"
        role="tabpanel"
        :aria-labelledby="`tab-${group.role}`"
      >
        <p v-if="group.list.length === 0" class="empty">{{ group.empty }}</p>
        <ul v-else class="device-list">
          <DeviceCard v-for="d in group.list" :key="d.id" :device="d" :screen-list="screenList" />
        </ul>

        <div v-if="group.role === 'action-server'" class="card enroll">
          <h3 class="enroll-title">Add an action server</h3>
          <p class="hint">
            An action server on another computer runs macros there. It needs a built checkout of MacroTouch on that
            computer. Make a one-time token, valid for 15 minutes, and run the command it gives in the checkout.
          </p>
          <button class="btn btn-primary" @click="devices.createEnrollmentToken()">Create token</button>

          <div v-if="devices.enrollment" class="token">
            <p class="hint">
              Token (shown once):
              <code class="mono">{{ devices.enrollment.token }}</code>
              <br />
              Expires
              {{ new Date(devices.enrollment.expiresAt).toLocaleTimeString() }}.
            </p>
            <input
              class="text-input mono"
              type="text"
              readonly
              :value="enrollCommand"
              aria-label="Command"
              @focus="select"
            />
            <button class="btn btn-secondary" @click="copyCommand">
              {{ copied ? 'Copied' : 'Copy command' }}
            </button>
          </div>
        </div>
      </section>
    </div>

    <!-- Outside the panel: a request already made still needs answering after the panel closes. -->
    <PairRequestDialog />
  </div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useCertificateFingerprint } from '~/composables/useCertificate'
import { useDevicesStore } from '~/stores/devices'
import { useMacroStore } from '~/stores/macro'
import DeviceCard from '~/components/devices/DeviceCard.vue'
import PairPanel from '~/components/devices/PairPanel.vue'
import PairRequestDialog from '~/components/devices/PairRequestDialog.vue'
import type { DeviceRole } from '~~/packages/shared/types/device'

definePageMeta({ layout: 'default' })

const devices = useDevicesStore()
const macroStore = useMacroStore()
const screenList = computed(() => macroStore.getScreenList())

// Pairing is open only while the panel is shown. `?pair` opens it on arrival,
// which is how Electron's "Connect a Device" menu item lands here.
const pairing = ref('pair' in useRoute().query)

// Remotes first: they are the devices an editor manages most.
const GROUPS: { role: DeviceRole; title: string; empty: string }[] = [
  {
    role: 'remote',
    title: 'Remotes',
    empty: 'No remotes yet. Pair a phone or tablet to use it as a macro pad.',
  },
  { role: 'editor', title: 'Editors', empty: 'No editors.' },
  {
    role: 'action-server',
    title: 'Action servers',
    empty: 'No action servers.',
  },
]
const groups = computed(() =>
  GROUPS.map((group) => ({
    ...group,
    list: devices.devices.filter((d) => d.role === group.role),
  })),
)

// --- Tabs: one per role, remotes by default. `?tab=` keeps the choice across reloads. ---
const route = useRoute()
const router = useRouter()
const isRole = (value: unknown): value is DeviceRole => GROUPS.some((g) => g.role === value)
const activeRole = ref<DeviceRole>(isRole(route.query.tab) ? route.query.tab : 'remote')

function selectTab(role: DeviceRole) {
  activeRole.value = role
  router.replace({ query: { ...route.query, tab: role === 'remote' ? undefined : role } })
}

/** Arrow keys, Home and End move between tabs, as the ARIA tabs pattern expects. */
function onTabKey(event: KeyboardEvent) {
  const index = GROUPS.findIndex((g) => g.role === activeRole.value)
  const last = GROUPS.length - 1
  const next =
    event.key === 'ArrowRight'
      ? (index + 1) % GROUPS.length
      : event.key === 'ArrowLeft'
        ? (index - 1 + GROUPS.length) % GROUPS.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : -1
  if (next < 0) return
  event.preventDefault()
  selectTab(GROUPS[next]!.role)
  nextTick(() => document.getElementById(`tab-${GROUPS[next]!.role}`)?.focus())
}

// --- Action server enrollment ---
const wsPort = useRuntimeConfig().public.websocketPort
const fingerprint = useCertificateFingerprint()
/** Where the other computer finds the master. The desktop app itself uses a loopback address, which wouldn't lead there. */
const masterHost = ref(location.hostname)
onMounted(async () => {
  if (!/^(localhost|127\.)/.test(masterHost.value)) return
  const [address] = await $fetch<{ ip: string }[]>('/api/ip').catch(() => [])
  if (address) masterHost.value = address.ip
})
const enrollCommand = computed(() =>
  devices.enrollment && fingerprint.value
    ? `MACROTOUCH_MASTER_URL=wss://${masterHost.value}:${wsPort} node .out/action/index.mjs --enroll ${devices.enrollment.token} --fingerprint ${fingerprint.value.replaceAll(':', '')}`
    : '',
)

const copied = ref(false)

function select(event: FocusEvent) {
  ;(event.target as HTMLInputElement).select()
}

async function copyCommand() {
  try {
    await navigator.clipboard.writeText(enrollCommand.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 2000)
  } catch {
    // No clipboard on an insecure page: the field is selectable instead.
  }
}
</script>

<style scoped lang="postcss">
.devices-page {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-6);
}

.devices-content {
  max-width: 650px;
  margin: 0 auto;
}

.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-4);
  margin-bottom: var(--space-6);
}

.title {
  font-size: clamp(1.8rem, 2.8vw, 2.4rem);
  font-weight: 700;
  color: var(--color-ink);
}

.pair-panel {
  margin-bottom: var(--space-6);
}

.group {
  margin-bottom: var(--space-6);
}

.tabs {
  display: flex;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
  border-bottom: var(--border-width) solid var(--color-border);
}

/* Drawn like the header's NavTab: an underline inside the bottom edge. */
.tab {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: none;
  border: none;
  color: var(--color-muted);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
  box-shadow: inset 0 -2px 0 0 transparent;
  transition:
    color 0.1s ease,
    box-shadow 0.1s ease;

  &:hover {
    color: var(--color-ink);
  }

  &.tab--active {
    color: var(--color-ink);
    box-shadow: inset 0 -2px 0 0 var(--color-primary);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: -2px;
  }
}

.count {
  padding: 0 0.5rem;
  border-radius: var(--radius-pill);
  background: var(--color-primary-50);
  color: var(--color-primary);
  font-size: var(--text-xs);
}

.empty,
.hint {
  color: var(--color-muted);
  font-size: var(--text-sm);
  margin-bottom: var(--space-3);
}

.device-list {
  display: grid;
  gap: var(--space-4);
  margin-bottom: var(--space-4);
  list-style: none;
  padding: 0;
}

.enroll {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

.enroll-title {
  font-weight: 700;
}

.text-input {
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: var(--color-input-bg);
  color: var(--color-ink);
  font-size: 0.95rem;
}

.mono {
  font-family: var(--font-mono);
}

.token {
  display: grid;
  gap: var(--space-2);
  width: 100%;
  justify-items: start;

  .text-input {
    width: 100%;
  }
}
</style>
