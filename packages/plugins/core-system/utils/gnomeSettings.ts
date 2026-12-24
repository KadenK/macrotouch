import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PluginContext } from '../../../plugin-sdk/index'

/** Whether this desktop follows GNOME's settings and session services. */
export const isGnome = (): boolean => /GNOME|Unity|Budgie/i.test(process.env.XDG_CURRENT_DESKTOP ?? '')

/** A GNOME setting used as an on/off switch, like its row in Settings → Power. */
export interface GnomeSwitch {
  /** Names the file that remembers the values from before it was turned off. */
  name: string
  schema: string
  /** The keys behind the switch. It is on when any of them isn't `off`. */
  keys(): Promise<string[]>
  off: string
  /** What turning it on uses when nothing was remembered. */
  fallback: string
}

const POWER_SUPPLIES = '/sys/class/power_supply'

/** Whether this computer runs on a battery, not counting those of a wireless mouse or headset. */
async function hasBattery(): Promise<boolean> {
  const attribute = (supply: string, name: string) =>
    readFile(path.join(POWER_SUPPLIES, supply, name), 'utf8').then(
      (text) => text.trim(),
      () => '',
    )
  const supplies = await readdir(POWER_SUPPLIES).catch((): string[] => [])
  const found = await Promise.all(
    supplies.map(
      async (supply) =>
        (await attribute(supply, 'type')) === 'Battery' && (await attribute(supply, 'scope')) !== 'Device',
    ),
  )
  return found.includes(true)
}

/** Automatic Suspend. Its delays are separate keys, left alone. */
export const autoSuspend: GnomeSwitch = {
  name: 'auto-suspend',
  schema: 'org.gnome.settings-daemon.plugins.power',
  // A desktop has a battery value too, but it does nothing and Settings doesn't show it.
  keys: async () => ['sleep-inactive-ac-type', ...((await hasBattery()) ? ['sleep-inactive-battery-type'] : [])],
  off: 'nothing',
  fallback: 'suspend',
}

/** Automatic Screen Blank: the delay in seconds, 0 for never. */
export const autoScreenOff: GnomeSwitch = {
  name: 'auto-screen-off',
  schema: 'org.gnome.desktop.session',
  keys: async () => ['idle-delay'],
  off: '0',
  fallback: '300',
}

type Values = Record<string, string>

async function read({ schema, keys }: GnomeSwitch, ctx: PluginContext): Promise<Values> {
  const entries = (await keys()).map(async (key) => {
    // "'suspend'" or "uint32 600"
    const out = await ctx.spawn('gsettings', ['get', schema, key])
    return [key, out.trim().replace(/^uint32 |'/g, '')]
  })
  return Object.fromEntries(await Promise.all(entries)) as Values
}

const isOn = (values: Values, { off }: GnomeSwitch): boolean => Object.values(values).some((value) => value !== off)

const savedFile = (setting: GnomeSwitch, ctx: PluginContext): string => path.join(ctx.dataDir, `${setting.name}.json`)

/** The values from before the switch was last turned off, unless they'd leave it off. */
async function readSaved(setting: GnomeSwitch, keys: string[], ctx: PluginContext): Promise<Values | null> {
  try {
    const saved = JSON.parse(await readFile(savedFile(setting, ctx), 'utf8')) as Record<string, unknown> | null
    const values: Values = {}
    for (const key of keys) {
      const value = saved?.[key]
      values[key] = typeof value === 'string' ? value : setting.off
    }
    return isOn(values, setting) ? values : null
  } catch {
    return null
  }
}

/** Whether the switch is on, or `null` on a desktop without it. */
export const readSwitch = async (setting: GnomeSwitch, ctx: PluginContext): Promise<boolean | null> =>
  isGnome() ? isOn(await read(setting, ctx), setting) : null

export async function toggleSwitch(setting: GnomeSwitch, ctx: PluginContext): Promise<void> {
  if (!isGnome()) throw new Error('This setting can only be changed on GNOME')
  const current = await read(setting, ctx)
  const keys = Object.keys(current)
  let next: Values | null = null
  if (isOn(current, setting)) {
    // Remembered so turning it back on restores the same delay and power sources.
    await mkdir(ctx.dataDir, { recursive: true })
    await writeFile(savedFile(setting, ctx), JSON.stringify(current))
  } else {
    next = (await readSaved(setting, keys, ctx)) ?? Object.fromEntries(keys.map((key) => [key, setting.fallback]))
  }
  for (const key of keys) await ctx.spawn('gsettings', ['set', setting.schema, key, next?.[key] ?? setting.off])
}
