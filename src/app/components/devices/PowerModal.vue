<template>
  <Modal v-model="open" :title="`Power State Binding: ${device.name}`" hold-position>
    <div class="power">
      <label class="follow">
        <span>
          Follow
          <small v-if="now" class="note">Now: {{ POWER_STATE_LABELS[now] }}</small>
        </span>
        <select class="select" :value="boundNodeId ?? ''" @change="bind(($event.target as HTMLSelectElement).value)">
          <option value="">None</option>
          <option v-for="[nodeId, name] in serverNames" :key="nodeId" :value="nodeId">{{ name }}</option>
        </select>
      </label>

      <p v-if="!boundNodeId" class="note">
        Follow a computer to have this remote react when it turns its screen off, sleeps or goes offline.
      </p>
      <p v-else-if="!device.client" class="note">
        Open this remote once so it can report what it can do. Until then it only receives the state.
      </p>
      <p v-else-if="!held.length && !onChange.length" class="note">
        This remote receives the state and handles it itself.
      </p>

      <template v-else>
        <table v-if="held.length" class="held">
          <thead>
            <tr>
              <th scope="col" class="heading">While the computer is</th>
              <th v-for="state in AWAY_STATES" :key="state" scope="col" class="state">
                {{ POWER_STATE_LABELS[state] }}
              </th>
            </tr>
          </thead>
          <tbody v-for="behavior in held" :key="behavior.id">
            <tr>
              <th scope="row">
                {{ behavior.label }}
                <small v-if="behavior.description" class="note">{{ behavior.description }}</small>
              </th>
              <td v-for="state in AWAY_STATES" :key="state" class="state">
                <input
                  type="checkbox"
                  :aria-label="`${behavior.label}: ${POWER_STATE_LABELS[state]}`"
                  :checked="use(behavior).states.includes(state)"
                  @change="setState(behavior, state, ($event.target as HTMLInputElement).checked)"
                />
              </td>
            </tr>
            <tr v-if="behavior.settings?.length && use(behavior).enabled">
              <td :colspan="AWAY_STATES.length + 1">
                <ActionSettingControl
                  v-for="setting in behavior.settings"
                  :key="setting.key"
                  :setting="setting"
                  :model-value="settingsOf(behavior)[setting.key]"
                  :parameters="settingsOf(behavior)"
                  action-id=""
                  @update:model-value="setSetting(behavior, setting.key, $event)"
                />
              </td>
            </tr>
          </tbody>
        </table>

        <section v-if="onChange.length" class="on-change">
          <h3 class="heading">On every change</h3>
          <div v-for="behavior in onChange" :key="behavior.id" class="behavior">
            <div class="follow">
              <span>
                {{ behavior.label }}
                <small v-if="behavior.description" class="note">{{ behavior.description }}</small>
              </span>
              <ToggleSwitch
                :model-value="use(behavior).enabled"
                :aria-label="behavior.label"
                @update:model-value="choose(behavior, { enabled: $event })"
              />
            </div>
            <template v-if="use(behavior).enabled">
              <ActionSettingControl
                v-for="setting in behavior.settings"
                :key="setting.key"
                :setting="setting"
                :model-value="settingsOf(behavior)[setting.key]"
                :parameters="settingsOf(behavior)"
                action-id=""
                @update:model-value="setSetting(behavior, setting.key, $event)"
              />
            </template>
          </div>
        </section>
      </template>
    </div>

    <template #footer>
      <div class="footer">
        <button v-if="boundNodeId && device.settings.powerBehaviors" class="btn btn-secondary" @click="reset()">
          Reset to defaults
        </button>
        <button class="btn btn-primary done" @click="open = false">Done</button>
      </div>
    </template>
  </Modal>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useDevicesStore } from '~/stores/devices'
import { useActionServerNames } from '~/composables/useActionServerNames'
import ActionSettingControl from '~/components/macro/settings/ActionSettingControl.vue'
import Modal from '~/components/ui/Modal.vue'
import ToggleSwitch from '~/components/ui/ToggleSwitch.vue'
import { withDefaultParameters } from '~~/packages/shared/types/action'
import type { DeviceInfo } from '~~/packages/shared/types/device'
import {
  AWAY_STATES,
  POWER_STATE_LABELS,
  powerBehaviorUse,
  type AwayState,
  type PowerBehaviorChoice,
  type PowerBehaviorChoices,
  type PowerBehaviorInfo,
} from '~~/packages/shared/types/power'

/** Which computer a remote follows, and what it does about it, from the behaviors it declares. Saves as it is edited. */
const props = defineProps<{ device: DeviceInfo }>()
const open = defineModel<boolean>({ required: true })
const devices = useDevicesStore()
const serverNames = useActionServerNames()

const boundNodeId = computed(() => props.device.settings.boundNodeId ?? undefined)
const now = computed(() => (boundNodeId.value ? devices.powerStates[boundNodeId.value] : undefined))
const bind = (nodeId: string) => devices.updateSettings(props.device.id, { boundNodeId: nodeId || null })

const declared = computed(() => props.device.client?.powerBehaviors ?? [])
const held = computed(() => declared.value.filter(({ mode }) => mode !== 'change'))
const onChange = computed(() => declared.value.filter(({ mode }) => mode === 'change'))

/** Edits not saved yet, or on their way back: typing saves once it pauses, not on every key. */
const SAVE_DELAY_MS = 500
const draft = ref<PowerBehaviorChoices>()
let timer: ReturnType<typeof setTimeout> | undefined
const choices = computed(() => draft.value ?? props.device.settings.powerBehaviors ?? {})

const use = (behavior: PowerBehaviorInfo) => powerBehaviorUse(behavior, choices.value[behavior.id])
const settingsOf = (behavior: PowerBehaviorInfo) =>
  withDefaultParameters(behavior.settings ?? [], choices.value[behavior.id]?.settings)

function save() {
  clearTimeout(timer)
  timer = undefined
  devices.updateSettings(props.device.id, { powerBehaviors: draft.value })
}
watch(
  () => props.device.settings.powerBehaviors,
  () => {
    if (!timer) draft.value = undefined
  },
)
const flush = () => timer && save()
watch(open, flush)
onBeforeUnmount(flush)

function choose(behavior: PowerBehaviorInfo, change: PowerBehaviorChoice, delay = 0) {
  // Only what the remote still declares, so choices for removed behaviors don't pile up.
  const current = Object.fromEntries(
    declared.value.flatMap(({ id }) => (choices.value[id] ? [[id, choices.value[id]] as const] : [])),
  )
  draft.value = { ...current, [behavior.id]: { ...current[behavior.id], ...change } }
  clearTimeout(timer)
  timer = setTimeout(save, delay)
}

const setState = (behavior: PowerBehaviorInfo, state: AwayState, on: boolean) =>
  choose(behavior, { states: AWAY_STATES.filter((s) => (s === state ? on : use(behavior).states.includes(s))) })
const setSetting = (behavior: PowerBehaviorInfo, key: string, value: unknown) =>
  choose(behavior, { settings: { ...settingsOf(behavior), [key]: value } }, SAVE_DELAY_MS)

function reset() {
  clearTimeout(timer)
  timer = undefined
  draft.value = undefined
  devices.updateSettings(props.device.id, { powerBehaviors: null })
}
</script>

<style scoped>
.power {
  display: grid;
  gap: var(--space-5);
  padding: 0.5rem 1.5rem 1rem;
  color: var(--color-ink-2);
}

.follow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.select {
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: var(--color-input-bg);
  color: var(--color-ink);
  font-size: 0.95rem;
}

.note {
  display: block;
  color: var(--color-text-subtle);
  font-size: 0.8rem;
  font-weight: 400;
}

.heading {
  color: var(--color-ink);
  font-size: 0.95rem;
  font-weight: 600;
}

.held {
  width: 100%;
  border-collapse: collapse;
}

.held th,
.held td {
  padding: var(--space-2) 0;
  text-align: left;
  font-weight: 400;
}

.held th.heading {
  font-weight: 600;
}

.held .state {
  width: 5rem;
  font-size: 0.8rem;
  text-align: center;
}

.held tbody,
.behavior {
  border-top: var(--border-width) solid var(--color-border);
}

.behavior {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3) 0;
}

.on-change .heading {
  margin-bottom: var(--space-2);
}

.footer {
  display: flex;
  gap: var(--space-2);
}

.done {
  margin-left: auto;
}
</style>
