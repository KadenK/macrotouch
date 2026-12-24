import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import type { CheckRef, PluginManifest } from '../packages/shared/types/plugin'
import { evaluateCheck, type CheckEnv } from '../src/action-server/checks'
import { root } from './helpers/plugins'

const env = (extra: Partial<CheckEnv> = {}): CheckEnv => ({
  manifest: {
    id: 'p',
    label: 'P',
    version: '1',
    apiVersion: 1,
    checks: { here: file('package.json') },
  } as PluginManifest,
  platform: 'linux',
  settings: { root },
  secrets: { token: 'abc' },
  dataDir: root,
  ...extra,
})
const file = (name: string) => ({ type: 'file' as const, path: `\${dataDir}/${name}` })
const passes = async (check: CheckRef, extra?: Partial<CheckEnv>) => (await evaluateCheck(check, env(extra))).pass

test('files, folders and commands are found, with templates and per system', async () => {
  assert.ok(await passes('here'))
  assert.ok(await passes({ type: 'file', path: '${setting:root}/package.json' }))
  assert.ok(!(await passes({ type: 'dir', path: '${setting:root}/package.json' })))
  assert.ok(await passes({ type: 'file', path: { linux: path.join(root, 'package.json'), default: '/nowhere' } }))
  assert.ok(!(await passes({ type: 'file', path: { linux: root, default: '/nowhere' } }, { platform: 'darwin' })))
  assert.ok(await passes({ type: 'command', name: process.execPath, args: ['--version'], outputMatches: '^v\\d+' }))
  assert.ok(!(await passes({ type: 'command', name: 'macrotouch-no-such-command' })))
})

test('checks combine, and say what is wrong', async () => {
  const no = file('nowhere')
  assert.ok(await passes({ anyOf: [no, file('package.json')] }))
  assert.ok(!(await passes({ allOf: [file('package.json'), no] })))
  assert.ok(await passes({ not: no }))
  assert.deepEqual(await evaluateCheck({ ...no, message: 'Install it', hint: 'From the site' }, env()), {
    pass: false,
    status: 'missing-dependency',
    message: 'Install it',
    hint: 'From the site',
  })
  const setting = await evaluateCheck({ type: 'setting', key: 'address' }, env({ status: 'not-ready' }))
  assert.equal(setting.pass || setting.status, 'not-configured')
  assert.ok(await passes({ type: 'setting', key: 'token' }))
  const unknown = await evaluateCheck('typo', env())
  assert.match(unknown.pass ? '' : unknown.message, /Unknown check: typo/)
})
