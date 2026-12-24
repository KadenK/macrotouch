<template>
  <SettingsGroup title="Backup">
    <p class="note">
      One file with your screens, macros, settings, plugins and custom images. Plugin secrets and paired devices are not
      included. Anything typed into a macro is, so keep the file private.
    </p>
    <div class="actions">
      <button class="btn btn-secondary" :disabled="busy" @click="exportBackup">Export</button>
      <button class="btn btn-secondary" :disabled="busy" @click="fileInput?.click()">Restore…</button>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onFile" />
    </div>
    <p v-if="message" class="status" :class="{ error: failed }" role="status">{{ message }}</p>
  </SettingsGroup>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import SettingsGroup from '~/components/settings/SettingsGroup.vue'
import { errorText } from '~~/packages/shared/errors'
import { BACKUP_FORMAT, type Backup, type RestoreResult } from '~~/packages/shared/types/backup'

/** Saves everything the user made to a file, and puts such a file back in place of what is there. */
const fileInput = ref<HTMLInputElement | null>(null)
const busy = ref(false)
const failed = ref(false)
const message = ref('')

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

async function run(task: () => Promise<string>) {
  busy.value = true
  failed.value = false
  message.value = ''
  try {
    message.value = await task()
  } catch (error) {
    failed.value = true
    message.value = errorText(error)
  }
  busy.value = false
}

async function request(init?: RequestInit): Promise<Response> {
  const response = await fetch('/api/backup', init).catch(() => {
    throw new Error('Could not reach MacroTouch.')
  })
  if (response.ok) return response
  const { error } = (await response.json().catch(() => ({}))) as { error?: string }
  throw new Error(error ?? 'Something went wrong.')
}

const exportBackup = () =>
  run(async () => {
    const url = URL.createObjectURL(await (await request()).blob())
    const link = document.createElement('a')
    link.href = url
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
    link.download = `macrotouch-backup-${day}.json`
    link.click()
    // The download reads the URL after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return ''
  })

/** What a restore will do, in words. Throws when the file isn't a backup. */
function question(text: string): string {
  let backup: Partial<Backup> | undefined
  try {
    backup = JSON.parse(text)
  } catch {
    // Handled below, like any other wrong file.
  }
  if (backup?.format !== BACKUP_FORMAT || !backup.state) throw new Error('This is not a MacroTouch backup.')
  const plugins = Object.keys(backup.packages ?? {}).length
  const contents = [
    count(Object.keys(backup.state.screens ?? {}).length, 'screen'),
    count(Object.keys(backup.state.macros ?? {}).length, 'macro'),
    ...(plugins ? [count(plugins, 'plugin')] : []),
  ].join(', ')
  const made = backup.createdAt ? ` from ${new Date(backup.createdAt).toLocaleString()}` : ''
  return [
    `Restore the backup${made} (${contents})?`,
    'It replaces all your screens, macros and settings.',
    ...(plugins ? ['Its plugins run with full access to this computer and every action server.'] : []),
    'Only restore a file you trust.',
  ].join('\n\n')
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file)
    await run(async () => {
      if (!confirm(question(await file.text()))) return ''
      const response = await request({ method: 'POST', headers: { 'content-type': 'application/json' }, body: file })
      const restored = (await response.json()) as RestoreResult
      return `Restored ${count(restored.screens, 'screen')} and ${count(restored.macros, 'macro')}. What was there before is saved in ${restored.previous}`
    })
  // So choosing the same file again counts as a change.
  input.value = ''
}
</script>

<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.note {
  margin-bottom: var(--space-3);
  color: var(--color-text-subtle);
  font-size: var(--text-sm);
}
.status {
  margin-top: var(--space-3);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}
.error {
  color: var(--color-danger-text);
}
</style>
