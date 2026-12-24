<template>
  <SettingsGroup title="Connection">
    <SettingRow
      label="Allow unencrypted connections"
      hint="For devices that can't open the secure page. Others on your network could then read what those devices send."
    >
      <ToggleSwitch v-model="allowHttp" aria-label="Allow unencrypted connections" />
    </SettingRow>
  </SettingsGroup>

  <SettingsGroup title="Certificate">
    <p class="note">
      Install this on a device to remove its browser's warning. Opening MacroTouch on the device shows the steps.
    </p>
    <a class="btn btn-secondary" :href="CERTIFICATE_URL" download="macrotouch.crt">Download certificate</a>
    <p v-if="fingerprint" class="note">
      SHA-256 fingerprint, to compare with what the device shows:
      <code class="fingerprint">{{ fingerprint }}</code>
    </p>
  </SettingsGroup>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SettingRow from '~/components/settings/SettingRow.vue'
import SettingsGroup from '~/components/settings/SettingsGroup.vue'
import ToggleSwitch from '~/components/ui/ToggleSwitch.vue'
import { CERTIFICATE_URL, useCertificateFingerprint } from '~/composables/useCertificate'
import { useMacroStore } from '~/stores/macro'

const store = useMacroStore()
const fingerprint = useCertificateFingerprint()

const allowHttp = computed({
  get: () => store.settings.allowHttp,
  set: (value: boolean) => store.updateSettings({ allowHttp: value }),
})
</script>

<style scoped>
.note {
  margin: var(--space-3) 0;
  color: var(--color-text-subtle);
  font-size: var(--text-sm);
}
.fingerprint {
  display: block;
  margin-top: var(--space-1);
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}
</style>
