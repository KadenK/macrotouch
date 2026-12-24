#!/usr/bin/env node
// Puts the shipped icon sets beside the built master server, which serves them (src/master-server/icons.ts).
import { copyFile, mkdir } from 'node:fs/promises'
import { ICON_SETS } from '../packages/shared/iconSets.ts'

const target = '.out/master/icons'
await mkdir(target, { recursive: true })
for (const prefix of ICON_SETS)
  await copyFile(`node_modules/@iconify-json/${prefix}/icons.json`, `${target}/${prefix}.json`)
