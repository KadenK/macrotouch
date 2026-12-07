import fs from 'node:fs/promises'
import os from 'node:os'
import { ActionType, defineAction, type ActionStateValue, type Parameters, type PluginContext } from '../../plugin-sdk'

/**
 * What the computer is doing, as text a readout macro can show.
 *
 * One state per choice of `stat`, the way `multimediaControl` splits its states
 * by `control`. CPU is pure arithmetic on Node's own counters. Memory and
 * battery ask the OS on some platforms, so both cache briefly rather than
 * spawning a process at the poll rate; battery is also the one reading that can
 * be legitimately absent, since a desktop has none.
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
let lastPercent: number | null = null

/**
 * The busy share since the previous read.
 *
 * `os.loadavg()` would be the shorter way, but it is a queue length rather than
 * a percentage and it is hardcoded to zero on Windows, so it cannot answer
 * "how busy is this machine" on all three platforms. Differencing the CPU
 * counters is just as cheap and means the same thing everywhere.
 */
function readCpu(): ActionStateValue {
  const elapsed = Date.now() - previousAt
  const now = cpuTimes()
  const total = now.total - previous.total
  const idle = now.idle - previous.idle
  // Too short a window to mean anything: these counters move in whole ticks, so
  // a few milliseconds of them lands on 0% or 100% rather than near the truth.
  // The monitor's reads just after a run are 100ms apart, and the first read of
  // all comes moments after this module loaded. Keep the last figure and leave
  // the baseline alone, so the next read spans a real interval instead.
  if (elapsed < MIN_SAMPLE_MS || total <= 0) return lastPercent === null ? null : `${lastPercent}%`
  previous = now
  previousAt = Date.now()
  lastPercent = Math.min(100, Math.max(0, Math.round(((total - idle) / total) * 100)))
  return `${lastPercent}%`
}

/**
 * Used over installed, e.g. "12.1 / 32 GB" — what fits on a small button.
 *
 * `os.freemem()` alone cannot answer this. On macOS and Linux it counts only
 * the pages that are free this instant, not the cache the OS hands back the
 * moment anything asks, so a perfectly healthy machine reads as ~99% full and
 * the readout never moves. Each platform is asked for the figure its own
 * activity monitor shows; `os.freemem()` stays the fallback, and is already the
 * right answer on Windows.
 */
async function readMemory(_parameters: Parameters, ctx: PluginContext): Promise<ActionStateValue> {
  const total = os.totalmem()
  if (total <= 0) return null
  const used = Math.max(0, total - ((await availableMemory(ctx)) ?? os.freemem()))
  return `${(used / GIGABYTE).toFixed(1)} / ${Math.round(total / GIGABYTE)} GB`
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
  if (ctx.platform === 'darwin') return darwinAvailable(ctx)
  return null
}

/** `vm_stat` costs a process, so a reading is reused briefly — memory moves, but not that fast. */
const VM_STAT_TTL_MS = 2000
let vmStat: { at: number; value: number | null } | null = null

async function darwinAvailable(ctx: PluginContext): Promise<number | null> {
  if (vmStat && Date.now() - vmStat.at < VM_STAT_TTL_MS) return vmStat.value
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
  vmStat = { at: Date.now(), value }
  return value
}

/**
 * Battery is the one stat that costs a process to read, and it moves over
 * minutes, so a reading is reused for a few seconds rather than shelling out
 * at the poll rate.
 */
const BATTERY_TTL_MS = 5000
let battery: { at: number; value: ActionStateValue } | null = null

async function readBattery(_parameters: Parameters, ctx: PluginContext): Promise<ActionStateValue> {
  if (battery && Date.now() - battery.at < BATTERY_TTL_MS) return battery.value
  const value = await probeBattery(ctx)
  battery = { at: Date.now(), value }
  return value
}

async function probeBattery(ctx: PluginContext): Promise<ActionStateValue> {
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
function percent(out: string): ActionStateValue {
  // "87%" anywhere (pmset, upower), else a bare number on its own line (sysfs).
  const match = /(\d{1,3})\s*%/.exec(out) ?? /^\s*(\d{1,3})\s*$/m.exec(out)
  if (!match) return null
  const value = Number(match[1])
  return value >= 0 && value <= 100 ? `${value}%` : null
}

const action = defineAction({
  id: 'systemStats',
  label: 'System Stats',
  description: 'Show CPU, memory, or battery as a live reading.',
  icon: 'ic:baseline-memory',
  actionFields: [
    {
      key: 'stat',
      label: 'Stat',
      type: ActionType.Enum,
      options: ['CPU', 'Memory', 'Battery'],
    },
  ],
  states: [
    { when: { stat: 'CPU' }, kind: 'text', preview: '42%', get: readCpu },
    { when: { stat: 'Memory' }, kind: 'text', preview: '8.2 / 16 GB', get: readMemory },
    { when: { stat: 'Battery' }, kind: 'text', preview: '80%', get: readBattery },
  ],
  /**
   * Nothing to run: the macro only displays. A tap still reaches the action
   * server, which re-reads every watched action straight afterwards
   * (`StateMonitor.refresh`), so tapping the macro refreshes its reading.
   */
  execute(): void {},
})

export default action
