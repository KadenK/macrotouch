import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getIcons } from '@iconify/utils/lib/icon-set/get-icons'
import { ICON_SETS } from '../../packages/shared/iconSets'

/**
 * The shipped icon sets. A page asks for the few icons it draws, as the sets are 25 MB together.
 */

type IconifyJSON = Parameters<typeof getIcons>[0]

const here = path.dirname(fileURLToPath(import.meta.url))
/** The sets stay in memory this long after their last use: parsing one takes a moment, and keeping all takes a lot. */
const KEEP_MS = 60_000

const loaded = new Map<string, { set: Promise<IconifyJSON>; timer: NodeJS.Timeout }>()

const readSet = async (prefix: string): Promise<IconifyJSON> => {
  // Beside the built server, or in the packages when running from source.
  const built = path.join(here, 'icons', `${prefix}.json`)
  const source = path.join(here, '..', '..', 'node_modules', '@iconify-json', prefix, 'icons.json')
  return JSON.parse(await fs.readFile(built, 'utf8').catch(() => fs.readFile(source, 'utf8')))
}

const getSet = (prefix: string) => {
  const known = loaded.get(prefix)
  if (known) {
    known.timer.refresh()
    return known.set
  }
  const forget = () => loaded.delete(prefix)
  const set = readSet(prefix)
  set.catch(forget)
  loaded.set(prefix, { set, timer: setTimeout(forget, KEEP_MS).unref() })
  return set
}

/** The named icons of a shipped set, as Iconify data, or undefined if there is no such set. */
export const iconData = async (prefix: string, names: string[]): Promise<IconifyJSON | undefined> => {
  if (!(ICON_SETS as readonly string[]).includes(prefix)) return undefined
  return getIcons(await getSet(prefix), names) ?? { prefix, icons: {} }
}

/** The name of every shipped icon, by set, for the icon picker. */
export const iconNames = async (): Promise<Record<string, string[]>> =>
  Object.fromEntries(
    await Promise.all(ICON_SETS.map(async (prefix) => [prefix, Object.keys((await getSet(prefix)).icons)] as const)),
  )
