#!/usr/bin/env node
// Builds packages/plugin-sdk/dist: an esbuild bundle (inlines packages/shared, which
// the SDK re-exports `ActionType` from) plus declaration files.
import { rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

const dist = 'packages/plugin-sdk/dist'
await rm(dist, { recursive: true, force: true })

await build({
  entryPoints: ['packages/plugin-sdk/index.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'node22',
  outfile: `${dist}/index.js`,
})

const tsc = spawnSync('node_modules/.bin/tsc', ['-p', 'packages/plugin-sdk/tsconfig.build.json'], { stdio: 'inherit' })
if (tsc.status !== 0) process.exit(tsc.status ?? 1)
console.log(`SDK built in ${dist}`)
