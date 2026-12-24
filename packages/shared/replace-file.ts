import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

/** On Windows, a virus scanner or backup that has a file open for a moment blocks replacing it. */
const WAITS_MS = process.platform === 'win32' ? [20, 50, 100, 200, 400, 800] : []
const isBusy = (error: unknown) => ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')

/** Moves a finished temporary file over the real one. */
export async function replaceFile(temp: string, target: string): Promise<void> {
  for (const wait of WAITS_MS)
    try {
      return await fs.promises.rename(temp, target)
    } catch (error) {
      if (!isBusy(error)) throw error
      await sleep(wait)
    }
  await fs.promises.rename(temp, target)
}

/** {@link replaceFile} for the small files that are written synchronously. */
export function replaceFileSync(temp: string, target: string): void {
  for (const wait of WAITS_MS.slice(0, 4))
    try {
      return fs.renameSync(temp, target)
    } catch (error) {
      if (!isBusy(error)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    }
  fs.renameSync(temp, target)
}
