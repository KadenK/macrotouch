import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

let file = ''
let count = 0
const listeners = new Set<(count: number) => void>()

export async function load(dataDir: string) {
  file = path.join(dataDir, 'count.txt')
  // No file yet the first time.
  count = Number(await readFile(file, 'utf8').catch(() => 0)) || 0
}

export const total = () => count

export async function add(step: number) {
  count += step
  for (const listener of listeners) listener(count)
  await writeFile(file, String(count))
  return count
}

/** Calls `listener` after every change. Returns a function that stops. */
export function onChange(listener: (count: number) => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
