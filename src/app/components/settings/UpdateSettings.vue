<template>
  <SettingsGroup title="Updates">
    <SettingRow label="Check for updates" hint="Asks GitHub when MacroTouch starts, and once a day">
      <ToggleSwitch v-model="automatic" aria-label="Check for updates" />
    </SettingRow>
    <SettingRow v-if="update" :label="`MacroTouch ${update.current}`" :hint="result">
      <button v-if="update.latest" type="button" class="btn btn-secondary" @click="dialogOpen = true">
        View Update
      </button>
      <button v-else type="button" class="btn btn-secondary" :disabled="checking" @click="check">
        {{ checking ? 'Checking…' : 'Check now' }}
      </button>
    </SettingRow>
  </SettingsGroup>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import SettingRow from '~/components/settings/SettingRow.vue'
import SettingsGroup from '~/components/settings/SettingsGroup.vue'
import ToggleSwitch from '~/components/ui/ToggleSwitch.vue'
import { useUpdate } from '~/composables/useUpdate'

const automatic = defineModel<boolean>('automatic', { required: true })

const { update, dialogOpen, desktopApp } = useUpdate()
const checking = ref(false)

const result = computed(() => {
  const { latest, error, checkedAt } = update.value ?? {}
  if (latest) return `${latest.version} is available`
  if (error) return error
  return checkedAt ? `The latest version, as of ${new Date(checkedAt).toLocaleString()}` : undefined
})

async function check() {
  checking.value = true
  await desktopApp?.checkForUpdate()
  checking.value = false
}
</script>
