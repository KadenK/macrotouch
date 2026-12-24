#!/usr/bin/env node
// `prepare-release.mjs <app bump> <sdk bump> <notes file>`, where a bump is patch, minor or major. Raises the versions,
// moves what is under "Unreleased" in the changelogs to them, and writes the notes for the GitHub release. The SDK is
// left alone when its changelog has nothing new. Prints the app's version.
import { readFileSync, writeFileSync } from 'node:fs'

const [appBump, sdkBump, notesFile] = process.argv.slice(2)
const SDK = 'packages/plugin-sdk'
const HEADING = '## Unreleased\n'

// Git on Windows may check files out with other line ends.
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

function replaceIn(file, pattern, replacement) {
  const text = read(file)
  if (!pattern.test(text)) throw new Error(`${file} has no ${pattern}`)
  writeFileSync(file, text.replace(pattern, replacement))
}

function raiseVersion(file, bump) {
  const [major, minor, patch] = JSON.parse(read(file)).version.split('.').map(Number)
  const raised = { major: [major + 1, 0, 0], minor: [major, minor + 1, 0], patch: [major, minor, patch + 1] }[bump]
  if (!raised) throw new Error(`Not a version bump: ${bump}`)
  const version = raised.join('.')
  replaceIn(file, /"version": "[^"]+"/, `"version": "${version}"`)
  return version
}

/** What is under "Unreleased", and a function that moves it to a version. */
function unreleased(file) {
  const text = read(file)
  const start = text.indexOf(`\n${HEADING}`) + 1
  if (!start) throw new Error(`${file} has no "## Unreleased" heading`)
  const rest = text.slice(start + HEADING.length)
  const next = rest.search(/^## /m)
  const notes = (next < 0 ? rest : rest.slice(0, next)).trim()
  const release = (version) => {
    const date = new Date().toISOString().slice(0, 10)
    const older = next < 0 ? '' : `\n${rest.slice(next)}`
    writeFileSync(file, `${text.slice(0, start)}${HEADING}\n## ${version} (${date})\n\n${notes}\n${older}`)
  }
  return { notes, any: /^- /m.test(notes), release }
}

const app = unreleased('CHANGELOG.md')
const sdk = unreleased(`${SDK}/CHANGELOG.md`)
if (!app.any) throw new Error('Nothing is under "Unreleased" in CHANGELOG.md. Add what changed, then release.')

const version = raiseVersion('package.json', appBump)
app.release(version)
let notes = app.notes

if (sdk.any) {
  const sdkVersion = raiseVersion(`${SDK}/package.json`, sdkBump)
  sdk.release(sdkVersion)
  replaceIn('examples/counter/package.json', /("@macrotouch\/plugin-sdk": )"[^"]+"/, `$1"^${sdkVersion}"`)
  notes += `\n\n## Plugin SDK ${sdkVersion}\n\n${sdk.notes}`
}

writeFileSync(notesFile, `${notes}\n`)
console.log(version)
