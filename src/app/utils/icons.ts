import { ICON_SETS } from '~~/packages/shared/iconSets'
import type { IconifyJSON } from '@iconify/vue'

/** Icons asked for in one request, which keeps its address a reasonable length. */
const PER_REQUEST = 60

/** Keeps trying while the master is away, since an icon that fails once is not asked for again. */
async function fetchIcons(prefix: string, names: string[]): Promise<IconifyJSON | null> {
  for (let wait = 500; ; wait = Math.min(wait * 2, 10_000)) {
    try {
      const response = await fetch(`/icons/${prefix}.json?icons=${names.map(encodeURIComponent).join(',')}`)
      if (response.ok) return await response.json()
      // Anything else, such as a proxy that is too busy, passes.
      if (response.status === 404) return null
    } catch {
      // The master is out of reach.
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
}

/** Loads icons of a shipped set from the master, in the form `setCustomIconsLoader` takes. */
export async function loadShippedIcons(names: string[], prefix: string): Promise<IconifyJSON | null> {
  const requests = []
  for (let i = 0; i < names.length; i += PER_REQUEST) requests.push(fetchIcons(prefix, names.slice(i, i + PER_REQUEST)))
  const parts = (await Promise.all(requests)).filter((part) => part !== null)
  if (!parts.length) return null
  // Each part carries the same defaults, being from the same set.
  return {
    ...parts[0]!,
    icons: Object.assign({}, ...parts.map((part) => part.icons)),
    aliases: Object.assign({}, ...parts.map((part) => part.aliases)),
  }
}

/** Every shipped icon as `<set>:<name>`, in the picker's order. */
export async function shippedIconNames(): Promise<string[]> {
  const response = await fetch('/icons/names.json')
  if (!response.ok) throw new Error(`The icons could not be loaded (${response.status})`)
  const names = (await response.json()) as Record<string, string[]>
  return ICON_SETS.flatMap((prefix) => (names[prefix] ?? []).map((name) => `${prefix}:${name}`))
}
