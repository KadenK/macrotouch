import { createHash } from 'node:crypto'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { build } from 'esbuild'
import { canonicalPluginPayload, type PluginFiles } from '../../packages/shared/types/plugin'

export const root = path.resolve(import.meta.dirname, '../..')

/** An empty folder, deleted when the test ends. */
export async function tempDir(t: TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'macrotouch-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** A plugin package from its manifest and the text of its files. */
export function pluginFiles(
  macrotouch: Record<string, unknown>,
  files: Record<string, string> = {},
  version = '1.0.0',
): PluginFiles {
  const pkg = { name: 'test-plugin', version, macrotouch: { label: 'Test', apiVersion: 1, ...macrotouch } }
  const encode = (text: string) => Buffer.from(text).toString('base64')
  return Object.fromEntries(
    Object.entries({ 'package.json': JSON.stringify(pkg), ...files }).map(([name, text]) => [name, encode(text)]),
  )
}

export const hashOf = (files: PluginFiles) => createHash('sha256').update(canonicalPluginPayload(files)).digest('hex')

/** Builds an example the way its own `pnpm build` does, in a temporary copy, with the SDK from this repository. */
export async function buildExample(t: TestContext, name: string) {
  const folder = path.join(await tempDir(t), name)
  await cp(path.join(root, 'examples', name), folder, {
    recursive: true,
    filter: (source) => !source.includes('node_modules'),
  })
  const shared = {
    bundle: true,
    format: 'esm',
    logLevel: 'error',
    alias: { '@macrotouch/plugin-sdk': path.join(root, 'packages/plugin-sdk/index.ts') },
  } as const
  const sources = await readdir(path.join(folder, 'src')).catch(() => [] as string[])
  if (sources.includes('index.ts'))
    await build({
      ...shared,
      platform: 'node',
      entryPoints: [path.join(folder, 'src/index.ts')],
      outfile: path.join(folder, 'server.mjs'),
    })
  if (sources.includes('ui.ts'))
    await build({ ...shared, entryPoints: [path.join(folder, 'src/ui.ts')], outfile: path.join(folder, 'ui.mjs') })
  return folder
}

export const readPacked = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as PluginFiles
