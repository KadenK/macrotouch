#!/usr/bin/env node
// `nuxt generate` leaves a `dist` symlink to the output at the repo root. Remove it
// so the root stays clean; only ever a symlink, never a real directory.
import { lstatSync, unlinkSync } from 'node:fs'

try {
  if (lstatSync('dist').isSymbolicLink()) unlinkSync('dist')
} catch {
  // no dist link
}
