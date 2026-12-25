import { ref } from 'vue'
import type { AppUpdate } from '~/types/electron'

/** What the desktop app knows about a new version of itself. Null in a browser, and in development. */
const update = ref<AppUpdate | null>(null)
/** Whether the dialog about it is open. It is in the header, so any page of the editor can open it. */
const dialogOpen = ref(false)
let listening = false

export function useUpdate() {
  const desktopApp = window.electronAPI
  if (desktopApp && !listening) {
    listening = true
    desktopApp.onUpdateChange((changed) => (update.value = changed))
    desktopApp.getUpdate().then((known) => (update.value ??= known))
  }
  return { update, dialogOpen, desktopApp }
}
