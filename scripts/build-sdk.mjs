#!/usr/bin/env node
// Builds packages/plugin-sdk/dist: an esbuild bundle (inlines packages/shared, which the SDK
// re-exports `ActionType` from), the `macrotouch-plugin` command, and declaration files.
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { build } from 'esbuild'

const source = 'packages/plugin-sdk'
const dist = `${source}/dist`
await rm(dist, { recursive: true, force: true })

const shared = { bundle: true, format: 'esm', target: 'node22' }
await build({ ...shared, entryPoints: [`${source}/index.ts`], platform: 'neutral', outfile: `${dist}/index.js` })
await build({ ...shared, entryPoints: [`${source}/cli.ts`], platform: 'node', outfile: `${dist}/cli.js` })

const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', `${source}/tsconfig.build.json`], {
  stdio: 'inherit',
})
if (tsc.status !== 0) process.exit(tsc.status ?? 1)

// The sources import each other without extensions, which `moduleResolution: "NodeNext"` doesn't resolve.
for (const entry of await readdir(`${dist}/types`, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const file = path.join(entry.parentPath, entry.name)
  const text = await readFile(file, 'utf8')
  await writeFile(file, text.replace(/((?:from |import\()['"])(\.{1,2}\/[^'"]+)(?=['"])/g, '$1$2.js'))
}
console.log(`SDK built in ${dist}`)
