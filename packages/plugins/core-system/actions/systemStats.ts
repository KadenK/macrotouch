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
} from '../../../plugin-sdk'
import { probeGpu, type GpuReading } from '../utils/gpu'

/**
 * What the computer is doing, as a meter or as text.
 *
 * Each choice of `stat` offers two states: a read-only `range` (0 to 1) for
 * the meter face, first so it is the default, and `text` for the value face
 * ("42%", "12.1 / 32 GB"). Both come from one sampler per stat, so watching a
 * stat both ways costs no more than once.
 *
 * CPU is pure arithmetic on Node's own counters. Memory, battery and GPU ask
 * the OS on some platforms, so those readings are cached and refreshed in the
 * background rather than spawning a process at the poll rate. Battery and GPU
 * can be legitimately absent (a desktop has no battery, a VM no GPU), and read
 * as unknown.
 *
 * `StateMonitor` polls every second, so nothing here may block for long.
 */

const GIGABYTE = 1024 ** 3

/** Total and idle time across all cores, in the units `os.cpus()` reports. */
function cpuTimes(): { total: number; idle: number } {
  let total = 0
  let idle = 0
  for (const cpu of os.cpus()) {
    for (const time of Object.values(cpu.times)) total += time
    idle += cpu.times.idle
  }
  return { total, idle }
}

/** The shortest window worth dividing. Below it the counters have barely moved. */
const MIN_SAMPLE_MS = 250

let previous = cpuTimes()
let previousAt = Date.now()
let lastBusy: number | null = null

/**
 * The busy share since the previous read, 0 to 1.
 *
 * `os.loadavg()` would be the shorter way, but it is a queue length rather than
 * a percentage and it is hardcoded to zero on Windows, so it cannot answer
 * "how busy is this machine" on all three platforms. Differencing the CPU
 * counters is just as cheap and means the same thing everywhere.
 */
function sampleCpu(): number | null {
  const elapsed = Date.now() - previousAt
  const now = cpuTimes()
  const total = now.total - previous.total
  const idle = now.idle - previous.idle
  // Too short a window to mean anything: these counters move in whole ticks, so
  // a few milliseconds of them lands on 0% or 100% rather than near the truth.
  // The monitor's reads just after a run are 100ms apart, a meter and a value
  // on the same stat read in the same round, and the first read of all comes
  // moments after this module loaded. Keep the last figure and leave the
  // baseline alone, so the next read spans a real interval instead.
  if (elapsed < MIN_SAMPLE_MS || total <= 0) return lastBusy
  previous = now
  previousAt = Date.now()
  lastBusy = Math.min(1, Math.max(0, (total - idle) / total))
  return lastBusy
}

/** Used and installed bytes, or null when unknown. */
interface Usage {
  used: number
  total: number
}

/**
 * Memory in use and installed.
 *
 * `os.freemem()` alone cannot answer this. On macOS and Linux it counts only
 * the pages that are free this instant, not the cache the OS hands back the
 * moment anything asks, so a perfectly healthy machine reads as ~99% full and
 * the readout never moves. Each platform is asked for the figure its own
 * activity monitor shows; `os.freemem()` stays the fallback, and is already the
 * right answer on Windows.
 */
async function sampleMemory(ctx: PluginContext): Promise<Usage | null> {
  const total = os.totalmem()
  if (total <= 0) return null
  return { used: Math.max(0, total - ((await availableMemory(ctx)) ?? os.freemem())), total }
}

/** Bytes a new program could get without the OS evicting anything in use, or null if unknown. */
async function availableMemory(ctx: PluginContext): Promise<number | null> {
  if (ctx.platform === 'linux') {
    try {
      // MemAvailable is the kernel's own estimate, which is exactly this.
      const info = await fs.readFile('/proc/meminfo', 'utf8')
      const match = /^MemAvailable:\s+(\d+)\s*kB/m.exec(info)
      return match ? Number(match[1]) * 1024 : null
    } catch {
      return null
    }
  }
  if (ctx.platform === 'darwin') return vmStat(ctx)
  return null
}

/** `vm_stat` costs a process, so a reading is reused briefly — memory moves, but not that fast. */
const vmStat = refreshing(2000, darwinAvailable)

async function darwinAvailable(ctx: PluginContext): Promise<number | null> {
  let value: number | null = null
  try {
    const out = await ctx.exec('/usr/bin/vm_stat')
    const pageSize = Number(/page size of (\d+) bytes/.exec(out)?.[1] ?? 4096)
    // Inactive and speculative pages hold cache the OS gives up on demand, so
    // they are available even though they are not free.
    let pages = 0
    for (const name of ['free', 'inactive', 'speculative', 'purgeable']) {
      pages += Number(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, 'm').exec(out)?.[1] ?? 0)
    }
    if (pages > 0) value = pages * pageSize
  } catch {
    // vm_stat missing or refused; the caller falls back to os.freemem().
  }
  return value
}

/** Battery costs a process to read on most platforms and moves over minutes, so a reading is reused for a while. */
const sampleBattery = refreshing(5000, probeBattery)

/** GPU tools cost a process (PowerShell's counters take a second), so one probe serves GPU and VRAM for a while. */
const sampleGpu = refreshing(2000, probeGpu)

/** Charge, 0 to 100, or null when there is no battery. */
async function probeBattery(ctx: PluginContext): Promise<number | null> {
  try {
    if (ctx.platform === 'darwin') {
      // " -InternalBattery-0 (id=...)\t87%; discharging; 3:21 remaining present: true"
      return percent(await ctx.exec('/usr/bin/pmset -g batt'))
    }
    if (ctx.platform === 'linux') {
      // sysfs needs no battery tool at all; upower covers machines without it.
      for (const command of [
        'cat /sys/class/power_supply/BAT*/capacity',
        'upower -i "$(upower -e | grep -m1 BAT)" | grep percentage',
      ]) {
        try {
          const reading = percent(await ctx.exec(command))
          if (reading !== null) return reading
        } catch {
          // Not readable this way; try the next.
        }
      }
      return null
    }
    if (ctx.platform === 'win32') {
      const out = await ctx.spawn('powershell', [
        '-NoProfile',
        '-Command',
        '(Get-CimInstance Win32_Battery | Select-Object -First 1).EstimatedChargeRemaining',
      ])
      return percent(out)
    }
  } catch {
    // No battery, or no way to read one. A desktop reads as unknown, not as an error.
  }
  return null
}

/** The battery percentage in some command output, or null when there is none. */
function percent(out: string): number | null {
  // "87%" anywhere (pmset, upower), else a bare number on its own line (sysfs).
  const match = /(\d{1,3})\s*%/.exec(out) ?? /^\s*(\d{1,3})\s*$/m.exec(out)
  if (!match) return null
  const value = Number(match[1])
  return value >= 0 && value <= 100 ? value : null
}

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
  actionFields: [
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
  /**
   * Nothing to run: the macro only displays. On the value face a tap still
   * reaches the action server, which re-reads every watched action straight
   * afterwards (`StateMonitor.refresh`), so tapping refreshes the reading.
   */
  execute(): void {},
})

export default action
