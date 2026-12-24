import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue'

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Keyboard behavior of a modal dialog: focus moves into it when it opens, Tab stays inside, and focus goes
 * back where it was when it closes. Give the dialog's element `tabindex="-1"` and the returned handler as `@keydown`.
 *
 * Escape calls `onEscape`, unless something inside, such as an open menu or the key recorder, used it first
 * (and said so with `preventDefault`).
 */
export function useDialogFocus(dialog: Ref<HTMLElement | null>, isOpen: () => boolean, onEscape?: () => void) {
  let before: HTMLElement | null = null
  const restore = () => {
    before?.focus()
    before = null
  }

  watch(
    isOpen,
    async (open) => {
      if (!open) return restore()
      before = document.activeElement as HTMLElement | null
      await nextTick()
      // The dialog itself rather than its first button, so a key already on its way doesn't press that.
      if (!dialog.value?.contains(document.activeElement)) dialog.value?.focus()
    },
    { immediate: true, flush: 'post' },
  )
  onBeforeUnmount(restore)

  return (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    if (event.key === 'Escape' && onEscape) {
      event.preventDefault()
      onEscape()
    } else if (event.key === 'Tab' && dialog.value) {
      const items = [...dialog.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (item) => !item.matches(':disabled') && item.getClientRects().length > 0,
      )
      const [first, last] = [items[0], items.at(-1)]
      const at = document.activeElement
      if (!first || !last) event.preventDefault()
      else if (event.shiftKey && (at === first || at === dialog.value)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && at === last) {
        event.preventDefault()
        first.focus()
      }
    }
  }
}
