/**
 * A remote whose page is from another version than the master is refused, and
 * nobody may be there to reload it: a kiosk that stayed open through an update,
 * say. The master also serves the page, so reloading gets the matching one.
 */
const FIRST_WAIT_MS = 10_000
/** Each reload that doesn't help doubles the wait, up to this. */
const MAX_WAIT_MS = 5 * 60_000
/** How many reloads in a row were refused. Has to outlive the page. */
const COUNT_KEY = 'mt-version-reloads'

let timer: ReturnType<typeof setTimeout> | undefined

export function reloadForVersion() {
  const count = Number(sessionStorage.getItem(COUNT_KEY)) || 0
  const wait = Math.min(FIRST_WAIT_MS * 2 ** count, MAX_WAIT_MS)
  clearTimeout(timer)
  timer = setTimeout(async () => {
    try {
      // Only while the page is being served, or this would end on the browser's own error page.
      const page = await fetch(window.location.href, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      if (!page.ok) throw new Error(`HTTP ${page.status}`)
    } catch {
      return reloadForVersion()
    }
    sessionStorage.setItem(COUNT_KEY, String(count + 1))
    window.location.reload()
  }, wait)
}

/** The versions match. */
export const clearVersionReloads = () => sessionStorage.removeItem(COUNT_KEY)
