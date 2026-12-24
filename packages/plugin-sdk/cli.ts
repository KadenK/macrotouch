#!/usr/bin/env node
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readNewPackage } from '../shared/plugin-package'
import { errorText } from '../shared/errors'
import { PLUGIN_PACKAGE_LIMITS, type PluginFiles } from '../shared/types/plugin'

/** `macrotouch-plugin`: checks a plugin's folder the way MacroTouch does when it is installed, and packs it. */

const USAGE = `Usage:
  macrotouch-plugin check [folder]            Say whether MacroTouch would install it
  macrotouch-plugin pack [folder] [output]    Write it to one file, <id>-<version>.mtplugin.json by default

The folder defaults to the current one. Names starting with "." and node_modules are left out.`

/** The same files "Install from folder" takes: nothing hidden, no node_modules. */
async function readFolder(root: string): Promise<PluginFiles> {
  const files: PluginFiles = {}
  const walk = async (directory: string, prefix = '') => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      // Packages made here before; a new one must not contain the last.
      if (entry.name.endsWith('.mtplugin.json')) continue
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(file, `${prefix}${entry.name}/`)
      else if (entry.isFile()) {
        // Stopped here rather than after reading, say, a whole home folder.
        if (Object.keys(files).length >= PLUGIN_PACKAGE_LIMITS.maxFiles)
          throw new Error(`Package has too many files (the limit is ${PLUGIN_PACKAGE_LIMITS.maxFiles})`)
        files[prefix + entry.name] = (await readFile(file)).toString('base64')
      }
    }
  }
  await walk(root)
  return files
}

async function main([command, folder = '.', output, ...rest]: string[]) {
  if (command === '--help' || command === '-h' || command === 'help') return console.log(USAGE)
  if (!['check', 'pack'].includes(command ?? '') || rest.length || (command === 'check' && output))
    throw new Error(USAGE)
  const files = await readFolder(path.resolve(folder))
  const { id, version } = readNewPackage(files)
  if (command === 'check') return console.log(`${id} ${version} can be installed (${Object.keys(files).length} files)`)
  const target = output ?? `${id}-${version.replace(/[^\w.+-]/g, '_')}.mtplugin.json`
  await writeFile(target, JSON.stringify(files))
  console.log(`Wrote ${target}`)
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(errorText(error))
  process.exitCode = 1
})
