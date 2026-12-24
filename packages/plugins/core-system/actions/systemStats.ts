import fs from 'node:fs/promises'
import os from 'node:os'
import {
  ActionType,
  defineAction,
  type ColorLevel,
  type PluginActionState,
  type Parameters,
  type PluginContext,
  type RangeReading,
} from '../../../plugin-sdk/index'
import { probeGpu, type GpuReading } from '../utils/gpu'

/**
 * How busy or full the computer is, for the meter face (`range`, first and so the default) and the value face
 * (`text`).
 *
 * The action server reads every stat on a visible screen once a second, one after the other, so no reading may keep
 * it waiting. Those that need another program are therefore read in the background (`refreshing`). A stat this
 * computer doesn't have, like the battery of a desktop, is null.
 */

const GIGABYTE = 1024 ** 3

/** Below this the CPU counters, which move in steps of about 10 ms, say little. */
const MIN_CPU_WINDOW_MS = 250

/** How long all cores together have worked and idled since the computer started. */
function cpuCounters() {
  const counters = { at: Date.now(), busy: 0, idle: 0 }
  for (const { times } of os.cpus()) {
    counters.busy += times.user + times.nice + times.sys + times.irq
    counters.idle += times.idle
  }
  return counters
}

let cpuBefore = cpuCounters()
let cpuShare: number | null = null

/**
 * The share of time the cores worked since the last reading, 0 to 1. Not from `os.loadavg()`, which counts waiting
 * programs and is always 0 on Windows.
 */
function sampleCpu(): number | null {
  const now = cpuCounters()
  const busy = now.busy - cpuBefore.busy
  const total = busy + now.idle - cpuBefore.idle
  // Reading twice in a row is normal: for a meter and a value, or right after a macro ran. The second gets the same
  // answer, and the next one still measures from the first.
  if (now.at - cpuBefore.at >= MIN_CPU_WINDOW_MS && total > 0) {
    cpuShare = Math.min(1, Math.max(0, busy / total))
    cpuBefore = now
  }
  return cpuShare
}

/** In bytes. */
interface Usage {
  used: number
  total: number
}

/** Memory that programs use, without what the system only borrows as a cache. */
async function sampleMemory(ctx: PluginContext): Promise<Usage | null> {
  const total = os.totalmem()
  // Node's own figure counts the cache as used on Linux and macOS, which makes any computer look full.
  const available = (await sampleAvailable(ctx)) ?? os.freemem()
  return total > 0 ? { used: Math.max(0, total - available), total } : null
}

const sampleAvailable = (ctx: PluginContext): Promise<number | null> => {
  if (ctx.platform === 'linux') return linuxAvailable()
  if (ctx.platform === 'darwin') return macAvailable(ctx)
  return Promise.resolve(null)
}

async function linuxAvailable(): Promise<number | null> {
  const info = await fs.readFile('/proc/meminfo', 'utf8').catch(() => '')
  const kilobytes = info.match(/^MemAvailable:\s*(\d+)/m)?.[1]
  return kilobytes ? Number(kilobytes) * 1024 : null
}

const macAvailable = refreshing(2000, async (ctx) => {
  const report = await ctx.exec('/usr/bin/vm_stat').catch(() => '')
  let pages = 0
  // Besides the free pages, the kinds macOS empties when a program asks for memory.
  for (const [, count] of report.matchAll(/^Pages (?:free|inactive|speculative|purgeable):\s*(\d+)/gm))
    pages += Number(count)
  const pageSize = Number(report.match(/page size of (\d+)/)?.[1] ?? 4096)
  return pages * pageSize || null
})

/** Ways to read the battery's charge, best first. Each prints it as "87%", or as a number on a line of its own. */
const batteryReaders: Record<string, ((ctx: PluginContext) => Promise<string>)[]> = {
  linux: [
    (ctx) => ctx.exec('cat /sys/class/power_supply/BAT*/capacity'),
    (ctx) => ctx.exec('upower -i "$(upower -e | grep -m1 BAT)" | grep percentage'),
  ],
  darwin: [(ctx) => ctx.exec('/usr/bin/pmset -g batt')],
  win32: [
    (ctx) =>
      ctx.spawn('powershell', [
        '-NoProfile',
        '-Command',
        '(Get-CimInstance Win32_Battery | Select-Object -First 1).EstimatedChargeRemaining',
      ]),
  ],
}

/** The charge, 0 to 100. It changes slowly, so an older reading will do. */
const sampleBattery = refreshing(5000, async (ctx) => {
  for (const read of batteryReaders[ctx.platform] ?? []) {
    // These fail on a computer without a battery.
    const output = await read(ctx).catch(() => '')
    const charge = output.match(/(\d+)\s*%/) ?? output.match(/^\s*(\d+)\s*$/m)
    if (charge && Number(charge[1]) <= 100) return Number(charge[1])
  }
  return null
})

/** One reading for both GPU and GPU Memory. */
const sampleGpu = refreshing(2000, probeGpu)

/**
 * A value that costs a process to read: the last one is returned straight
 * away and refreshed in the background once older than `ttlMs`, so a slow
 * tool never holds up a poll round. The first read waits. Reads that arrive
 * together share one call, since a meter and a value on one stat (or GPU and
 * VRAM) are read in the same round.
 */
function refreshing<T>(ttlMs: number, read: (ctx: PluginContext) => Promise<T>): (ctx: PluginContext) => Promise<T> {
  let last: { at: number; value: T } | undefined
  let inFlight: Promise<T> | undefined
  return (ctx) => {
    if (last && Date.now() - last.at < ttlMs) return Promise.resolve(last.value)
    inFlight ??= read(ctx)
      .then((value) => {
        last = { at: Date.now(), value }
        return value
      })
      .finally(() => (inFlight = undefined))
    return last ? Promise.resolve(last.value) : inFlight
  }
}

const GIGABYTES = (bytes: number) => bytes / GIGABYTE

/** "12.1 / 32 GB": the total rounded, unless it is small enough that rounding would lose it ("0.5 GB"). */
function formatUsage({ used, total }: Usage): string {
  const totalText = total >= 10 * GIGABYTE ? String(Math.round(GIGABYTES(total))) : String(+GIGABYTES(total).toFixed(1))
  return `${GIGABYTES(used).toFixed(1)} / ${totalText} GB`
}

const ratio = (usage: Usage | null) => (usage && usage.total > 0 ? Math.min(1, usage.used / usage.total) : null)
const percentText = (share: number | null) => (share === null ? null : `${Math.round(share * 100)}%`)
const gpuMemory = (gpu: GpuReading | null): Usage | null =>
  gpu?.memoryUsed != null && gpu.memoryTotal ? { used: gpu.memoryUsed, total: gpu.memoryTotal } : null

/** A share of something with a size, as a meter reading carrying the amount used: `{ value: 0.53, text: '15.9 GB' }`. */
function usageReading(usage: Usage | null): RangeReading | null {
  const value = ratio(usage)
  return usage && value !== null ? { value, text: `${GIGABYTES(usage.used).toFixed(1)} GB` } : null
}

const RED = { r: 229, g: 57, b: 53, a: 1 }
const YELLOW = { r: 251, g: 192, b: 45, a: 1 }
/** A load meter: yellow when busy, red when nearly full. */
const LOAD_LEVELS: ColorLevel[] = [
  { at: 0.75, color: YELLOW },
  { at: 0.9, color: RED },
]
/** A charge meter: the other way round, yellow when low and red when nearly empty. */
const CHARGE_LEVELS: ColorLevel[] = [
  { at: 0.3, color: YELLOW, below: true },
  { at: 0.15, color: RED, below: true },
]

/**
 * One stat's two states: a read-only `range` for the meter face, then `text`
 * for the value face, both read from `sample`. A range that also gives text
 * (`readingText`) lets the meter show the amount in place of the percentage.
 */
function statStates<T>(
  stat: string,
  options: {
    /** A library icon, or a few letters in its place. */
    icon: string | { text: string }
    sample: (ctx: PluginContext) => T | Promise<T>
    range: (sample: T) => RangeReading | null
    text: (sample: T) => string | null
    preview: { range: RangeReading; text: string }
    levels: ColorLevel[]
  },
): PluginActionState[] {
  return [
    {
      when: { stat },
      kind: 'range',
      readOnly: true,
      // Circular whatever the cell's shape, so the reading is always written in the ring.
      defaultLayout: 'circular',
      defaultIcon: options.icon,
      defaultLevels: options.levels,
      ...(typeof options.preview.range === 'object' ? { readingText: true } : {}),
      preview: options.preview.range,
      get: async (_parameters: Parameters, ctx) => options.range(await options.sample(ctx)),
    },
    {
      when: { stat },
      kind: 'text',
      defaultIcon: options.icon,
      preview: options.preview.text,
      get: async (_parameters: Parameters, ctx) => options.text(await options.sample(ctx)),
    },
  ]
}

const action = defineAction({
  id: 'systemStats',
  label: 'System Stats',
  description: 'Show CPU, memory, battery, or GPU as a live meter or reading.',
  icon: 'ic:baseline-memory',
  settings: [
    {
      key: 'stat',
      label: 'Stat',
      type: ActionType.Enum,
      options: ['CPU', 'Memory', 'Battery', 'GPU', 'GPU Memory'],
    },
  ],
  states: [
    ...statStates('CPU', {
      icon: { text: 'CPU' },
      sample: sampleCpu,
      range: (busy) => busy,
      text: percentText,
      preview: { range: 0.42, text: '42%' },
      levels: LOAD_LEVELS,
    }),
    ...statStates('Memory', {
      icon: { text: 'RAM' },
      sample: sampleMemory,
      range: usageReading,
      text: (memory) => memory && formatUsage(memory),
      preview: { range: { value: 0.51, text: '8.2 GB' }, text: '8.2 / 16 GB' },
      levels: LOAD_LEVELS,
    }),
    ...statStates('Battery', {
      icon: 'material-symbols:battery-android-full',
      sample: sampleBattery,
      range: (charge) => (charge === null ? null : charge / 100),
      text: (charge) => (charge === null ? null : `${charge}%`),
      preview: { range: 0.8, text: '80%' },
      levels: CHARGE_LEVELS,
    }),
    ...statStates('GPU', {
      icon: { text: 'GPU' },
      sample: sampleGpu,
      range: (gpu) => gpu?.busy ?? null,
      text: (gpu) => percentText(gpu?.busy ?? null),
      preview: { range: 0.37, text: '37%' },
      levels: LOAD_LEVELS,
    }),
    ...statStates('GPU Memory', {
      icon: { text: 'VRAM' },
      sample: sampleGpu,
      range: (gpu) => usageReading(gpuMemory(gpu)),
      text: (gpu) => {
        const usage = gpuMemory(gpu)
        return usage && formatUsage(usage)
      },
      preview: { range: { value: 0.4, text: '3.2 GB' }, text: '3.2 / 8 GB' },
      levels: LOAD_LEVELS,
    }),
  ],
  // Only shows something. A tap still updates it, as the action server reads every stat again after a run.
  execute(): void {},
})

export default action
