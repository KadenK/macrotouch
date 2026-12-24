import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readNewPackage, readPackage } from '../packages/shared/plugin-package'
import { pluginFiles } from './helpers/plugins'

const server = { 'server.mjs': 'export default { actions: [] }' }
const rejects = (files: Record<string, string>, reason: RegExp) => assert.throws(() => readPackage(files), reason)

test('a package with a server entry is accepted', () => {
  assert.equal(readPackage(pluginFiles({ id: 'hello' }, server)).id, 'hello')
})

test('a package with only a UI needs no server entry, unless it names one', () => {
  const ui = { 'ui.mjs': '' }
  assert.equal(readPackage(pluginFiles({ id: 'faces', ui: 'ui.mjs' }, ui)).ui, 'ui.mjs')
  rejects(pluginFiles({ id: 'faces', ui: 'ui.mjs', server: 'main.mjs' }, ui), /Missing plugin server entry: main\.mjs/)
  rejects(pluginFiles({ id: 'faces' }, ui), /Missing plugin server entry/)
  rejects(pluginFiles({ id: 'faces', ui: 'other.mjs' }, server), /Missing plugin UI entry/)
})

test('ids are checked, and core- is reserved', () => {
  rejects(pluginFiles({ id: 'Hello World' }, server), /id/)
  rejects(pluginFiles({ id: 'core-mine' }, server), /reserved/)
})

test('the API version has to be one this version knows', () => {
  for (const apiVersion of [0, -1, 1.5, '1', undefined])
    rejects(pluginFiles({ id: 'hello', apiVersion }, server), /apiVersion/)
  rejects(pluginFiles({ id: 'hello', apiVersion: 99 }, server), /needs a newer MacroTouch/)
})

test('paths that are unsafe, or that a file system would mix up, are refused', () => {
  const withFile = (name: string) => pluginFiles({ id: 'hello' }, { ...server, [name]: 'x' })
  for (const name of ['../evil.mjs', '/etc/passwd', 'a\\b', 'a//b', './a']) rejects(withFile(name), /Invalid path/)
  rejects(withFile('Server.mjs'), /differ only by case/)
  rejects(pluginFiles({ id: 'hello' }, { ...server, lib: 'x', 'lib/a.mjs': 'x' }), /Both a file and a folder: lib/)
})

test('names Windows cannot have are refused in a new package, and work in one from before', () => {
  for (const name of ['lib/what?.mjs', 'aux.mjs', 'lib/Con', 'a.', 'a ']) {
    const files = pluginFiles({ id: 'hello' }, { ...server, [name]: 'x' })
    assert.ok(readPackage(files))
    assert.throws(() => readNewPackage(files), /Windows/)
  }
  assert.throws(() => readNewPackage(pluginFiles({ id: 'con' }, server)), /Windows/)
  assert.ok(readNewPackage(pluginFiles({ id: 'console' }, { ...server, 'lib/auxiliary.mjs': 'x' })))
})

test('faces and power behaviors need a real custom element name', () => {
  const ui = { ...server, 'ui.mjs': '' }
  const face = (element: string) => ({ id: 'hello', ui: 'ui.mjs', faces: [{ id: 'a', label: 'A', element }] })
  assert.ok(readPackage(pluginFiles(face('hello-face'), ui)))
  assert.ok(readPackage(pluginFiles(face('clock-café'), ui)))
  rejects(pluginFiles(face('noDash'), ui), /faces/)
  rejects(pluginFiles({ id: 'hello', powerBehaviors: [{ id: 'a', label: 'A', element: 'nodash' }] }, ui), /powerBeh/)
})
