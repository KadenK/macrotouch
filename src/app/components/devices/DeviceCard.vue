<template>
  <li class="card device">
    <div class="device-head">
      <span class="dot" :class="{ online: d.online }" :title="d.online ? 'Online' : 'Offline'"></span>

      <form v-if="renaming" class="rename" @submit.prevent="saveName()">
        <input
          v-model="draftName"
          class="text-input"
          type="text"
          maxlength="60"
          aria-label="Device name"
          @keydown.esc="renaming = false"
        />
        <button type="submit" class="btn btn-primary">Save</button>
        <button type="button" class="btn btn-secondary" @click="renaming = false">Cancel</button>
      </form>
      <template v-else>
        <strong class="name">{{ d.name }}</strong>
        <span v-if="d.id === devices.device?.id" class="badge">This device</span>
        <button class="link-btn" @click="startRename()">Rename</button>
      </template>
    </div>

    <dl class="meta">
      <dt>Status</dt>
      <dd>{{ status }}</dd>
      <dt>Last seen</dt>
      <dd>
        {{ d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Never' }}
      </dd>
      <dt>Last address</dt>
      <dd class="mono">{{ d.lastAddress ?? 'Unknown' }}</dd>
    </dl>

    <div v-if="d.role === 'remote'" class="settings">
      <label class="row">
        <span>Default screen</span>
        <select
          class="select"
          :value="d.settings.defaultScreenId ?? ''"
          @change="
            devices.updateSettings(d.id, {
              defaultScreenId: ($event.target as HTMLSelectElement).value || null,
            })
          "
        >
          <option value="">First screen</option>
          <option v-for="s in screenList" :key="s.id" :value="s.id">
            {{ s.name }}
          </option>
        </select>
      </label>

      <div class="row">
        <span>Keep awake</span>
        <ToggleSwitch
          :model-value="d.settings.keepAwake ?? false"
          aria-label="Keep awake"
          @update:model-value="devices.updateSettings(d.id, { keepAwake: $event })"
        />
      </div>

      <div class="row">
        <span>Attempt to fullscreen</span>
        <ToggleSwitch
          :model-value="d.settings.attemptFullscreen ?? d.client?.mobile ?? false"
          aria-label="Attempt to fullscreen"
          @update:model-value="devices.updateSettings(d.id, { attemptFullscreen: $event })"
        />
      </div>

      <label class="row">
        <span>Orientation</span>
        <select
          class="select"
          :value="d.settings.orientation ?? 'any'"
          @change="
            devices.updateSettings(d.id, {
              orientation: ($event.target as HTMLSelectElement).value as ScreenOrientationSetting,
            })
          "
        >
          <option value="any">Any</option>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </label>

      <div class="row">
        <span>
          Power State Binding
          <small class="note">{{ followed ? `Follows: ${followed}` : 'Not following a computer' }}</small>
        </span>
        <button type="button" class="btn btn-secondary" @click="powerOpen = true">Configure</button>
      </div>
      <PowerModal v-model="powerOpen" :device="d" />

      <fieldset class="allowed">
        <legend>Allowed screens</legend>
        <label class="check">
          <input
            type="checkbox"
            :checked="!d.settings.allowedScreenIds"
            @change="setAllScreens(($event.target as HTMLInputElement).checked)"
          />
          All screens
        </label>
        <label v-for="s in screenList" :key="s.id" class="check">
          <input
            type="checkbox"
            :checked="isAllowed(s.id)"
            :disabled="!d.settings.allowedScreenIds"
            @change="toggleScreen(s.id, ($event.target as HTMLInputElement).checked)"
          />
          {{ s.name }}
        </label>
      </fieldset>
    </div>

    <div class="device-actions">
      <template v-if="confirming">
        <span class="confirm-text">
          Remove {{ d.name }}?
          {{ d.id === devices.device?.id ? 'This is the device you are using.' : 'It will be disconnected.' }}
        </span>
        <button class="btn btn-secondary" @click="confirming = false">Keep</button>
        <button class="delete-btn" @click="revoke()">Revoke</button>
      </template>
      <button v-else class="btn btn-secondary danger" @click="confirming = true">Revoke</button>
    </div>
  </li>
</template>

<script lang="ts" setup>
import { computed, ref, toRef } from 'vue'
import { useDevicesStore } from '~/stores/devices'
import ToggleSwitch from '~/components/ui/ToggleSwitch.vue'
import PowerModal from './PowerModal.vue'
import { useActionServerNames } from '~/composables/useActionServerNames'
import { POWER_STATE_LABELS } from '~~/packages/shared/types/power'
import type { DeviceInfo, ScreenOrientationSetting } from '~~/packages/shared/types/device'

/** One paired device: its status, rename and revoke, and a remote's settings. */
const props = defineProps<{
  device: DeviceInfo
  screenList: { id: string; name: string }[]
}>()

const devices = useDevicesStore()
// `d` keeps the template short; the prop is reactive through `props`.
const d = toRef(props, 'device')

/** An action server's own state says more than whether it is connected. */
const status = computed(() => {
  const connection = d.value.online ? 'Online' : 'Offline'
  const power = d.value.nodeId && devices.powerStates[d.value.nodeId]
  return power && power !== 'offline' ? `${connection} (${POWER_STATE_LABELS[power].toLowerCase()})` : connection
})

// --- The computer a remote follows ---
const powerOpen = ref(false)
const serverNames = useActionServerNames()
const followed = computed(() => {
  const nodeId = d.value.settings.boundNodeId
  return nodeId ? (serverNames.value.get(nodeId) ?? 'an unknown computer') : undefined
})

// --- Rename ---
const renaming = ref(false)
const draftName = ref('')

function startRename() {
  renaming.value = true
  draftName.value = d.value.name
}

function saveName() {
  const name = draftName.value.trim()
  if (name && name !== d.value.name) devices.renameDevice(d.value.id, name)
  renaming.value = false
}

// --- Allowed screens: null means all of them ---
const isAllowed = (screenId: string) =>
  !d.value.settings.allowedScreenIds || d.value.settings.allowedScreenIds.includes(screenId)

function setAllScreens(all: boolean) {
  devices.updateSettings(d.value.id, {
    allowedScreenIds: all ? null : props.screenList.map((s) => s.id),
  })
}

function toggleScreen(screenId: string, on: boolean) {
  const current = d.value.settings.allowedScreenIds ?? []
  devices.updateSettings(d.value.id, {
    allowedScreenIds: on ? [...new Set([...current, screenId])] : current.filter((id) => id !== screenId),
  })
}

// --- Revoke, confirmed in the card rather than with a browser dialog ---
const confirming = ref(false)

function revoke() {
  confirming.value = false
  devices.revokeDevice(d.value.id)
}
</script>

<style scoped lang="postcss">
.device {
  display: grid;
  gap: var(--space-3);
}

.device-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.dot {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 50%;
  background: var(--color-border-strong);

  &.online {
    background: #16a34a;
  }
}

.name {
  font-size: 1.1rem;
}

.badge {
  padding: 0.1rem 0.6rem;
  border-radius: var(--radius-pill);
  background: var(--color-primary-50);
  color: var(--color-primary);
  font-size: var(--text-xs);
  font-weight: 700;
}

.link-btn {
  background: none;
  border: none;
  color: var(--color-primary);
  font-size: var(--text-sm);
  cursor: pointer;
}

.rename {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.text-input,
.select {
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: var(--color-input-bg);
  color: var(--color-ink);
  font-size: 0.95rem;
}

.meta {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-1) var(--space-4);
  font-size: var(--text-sm);

  dt {
    color: var(--color-muted);
  }
}

.mono {
  font-family: var(--font-mono);
}

.settings {
  display: grid;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: var(--border-width) solid var(--color-border);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  color: var(--color-ink-2);
}

.note {
  display: block;
  color: var(--color-text-subtle);
  font-size: 0.8rem;
}

.allowed {
  border: none;
  padding: 0;
  display: grid;
  gap: var(--space-1);
  color: var(--color-ink-2);

  legend {
    margin-bottom: var(--space-1);
  }
}

.check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.device-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.confirm-text {
  margin-right: auto;
  color: var(--color-danger-text);
  font-size: var(--text-sm);
}

.danger {
  color: var(--color-danger-text);
}
</style>
