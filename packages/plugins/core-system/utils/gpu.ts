import fs from 'node:fs/promises'
import os from 'node:os'
import type { PluginContext } from '../../../plugin-sdk/index'

/**
 * How busy the graphics card is and how much of its memory is in use.
 *
 * There is no portable way to ask, so each platform has its own source, and
 * each reading may be missing (`null`): an Intel GPU on Linux reports no busy
 * figure, Apple Silicon has no memory of its own, a VM may have no GPU at all.
 * With several GPUs, the one with the most memory is read, which is the
 * discrete card on a machine that also has integrated graphics.
 */
export interface GpuReading {
  /** 0 to 1, or null when unknown. */
  busy: number | null
  /** Bytes, or null when unknown. */
  memoryUsed: number | null
  memoryTotal: number | null
}

interface Candidate extends GpuReading {
  /** For choosing among GPUs; 0 when the total is unknown. */
  size: number
}

export async function probeGpu(ctx: PluginContext): Promise<GpuReading | null> {
  const candidates =
    ctx.platform === 'linux'
      ? [...(await linuxSysfs()), ...(await nvidiaSmi(ctx))]
      : ctx.platform === 'win32'
        ? await windows(ctx)
        : ctx.platform === 'darwin'
          ? await darwin(ctx)
          : []
  const best = candidates.sort((a, b) => b.size - a.size)[0]
  return best ? { busy: best.busy, memoryUsed: best.memoryUsed, memoryTotal: best.memoryTotal } : null
}

const MIB = 1024 ** 2

/** A number from a string, or null when it isn't one. */
function num(text: string | undefined): number | null {
  if (text === undefined || text.trim() === '') return null
  const value = Number(text.trim())
  return Number.isFinite(value) ? value : null
}

function fraction(percent: number | null): number | null {
  return percent === null ? null : Math.min(1, Math.max(0, percent / 100))
}

/**
 * amdgpu publishes all three as files under each card's device folder; other
 * drivers publish none, so a card without them is skipped.
 */
async function linuxSysfs(): Promise<Candidate[]> {
  const root = '/sys/class/drm'
  let names: string[]
  try {
    names = (await fs.readdir(root)).filter((name) => /^card\d+$/.test(name))
  } catch {
    return []
  }
  const read = (file: string) => fs.readFile(file, 'utf8').then(num, () => null)
  const cards = await Promise.all(
    names.map(async (name) => {
      const device = `${root}/${name}/device`
      const [busy, used, total] = await Promise.all([
        read(`${device}/gpu_busy_percent`),
        read(`${device}/mem_info_vram_used`),
        read(`${device}/mem_info_vram_total`),
      ])
      return busy === null && total === null
        ? null
        : { busy: fraction(busy), memoryUsed: used, memoryTotal: total, size: total ?? 0 }
    }),
  )
  return cards.filter((card) => card !== null)
}

/** Set once `nvidia-smi` turns out not to exist, so it isn't spawned again. */
let noNvidiaSmi = false

/** NVIDIA's own tool, on Linux and Windows alike. Memory comes in MiB. */
async function nvidiaSmi(ctx: PluginContext): Promise<Candidate[]> {
  if (noNvidiaSmi) return []
  let out: string
  try {
    out = await ctx.spawn('nvidia-smi', [
      '--query-gpu=utilization.gpu,memory.used,memory.total',
      '--format=csv,noheader,nounits',
    ])
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') noNvidiaSmi = true
    return []
  }
  // One line per GPU: "37, 3200, 8192". A field the card can't report reads "[N/A]".
  return out
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [busy, used, total] = line.split(',').map(num)
      return {
        busy: fraction(busy ?? null),
        memoryUsed: used == null ? null : used * MIB,
        memoryTotal: total == null ? null : total * MIB,
        size: (total ?? 0) * MIB,
      }
    })
}

/**
 * NVIDIA through `nvidia-smi`, else any GPU through the performance counters
 * Task Manager reads: 3D engine load summed over processes, and dedicated
 * memory in use. The installed amount is not a counter, so it comes from the
 * display driver's registry entry. One PowerShell call answers all three.
 */
async function windows(ctx: PluginContext): Promise<Candidate[]> {
  const nvidia = await nvidiaSmi(ctx)
  if (nvidia.length) return nvidia
  const script = [
    "$busy = ((Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples | Measure-Object CookedValue -Sum).Sum",
    "$used = ((Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples | Measure-Object CookedValue -Maximum).Maximum",
    "$total = (Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object { $_.'HardwareInformation.qwMemorySize' } | Measure-Object -Maximum).Maximum",
    '"$busy|$used|$total"',
  ].join('; ')
  try {
    const [busy, used, total] = (await ctx.spawn('powershell', ['-NoProfile', '-Command', script]))
      .trim()
      .split('|')
      .map(num)
    if (busy == null && total == null) return []
    return [{ busy: fraction(busy ?? null), memoryUsed: used ?? null, memoryTotal: total ?? null, size: total ?? 0 }]
  } catch {
    return []
  }
}

/**
 * The GPU driver's own statistics, from the I/O registry. A discrete card
 * reports its memory in use and installed; Apple Silicon shares the system's
 * memory, so it reports what the GPU has in use out of all of it.
 */
async function darwin(ctx: PluginContext): Promise<Candidate[]> {
  let out: string
  try {
    out = await ctx.spawn('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'])
  } catch {
    return []
  }
  const field = (name: string) => num(new RegExp(`"${name}"=(\\d+)`).exec(out)?.[1])
  const busy = field('Device Utilization %')
  const vramUsed = field('vramUsedBytes')
  const vramTotalMb = field('VRAM,totalMB')
  const shared = field('In use system memory')
  if (busy === null && vramUsed === null && shared === null) return []
  const [memoryUsed, memoryTotal] =
    vramUsed !== null && vramTotalMb !== null
      ? [vramUsed, vramTotalMb * MIB]
      : [shared, shared === null ? null : os.totalmem()]
  return [{ busy: fraction(busy), memoryUsed, memoryTotal, size: memoryTotal ?? 0 }]
}
