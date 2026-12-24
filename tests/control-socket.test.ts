import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import { controlPath, startControlSocket } from '../src/master-server/control-socket'
import { tempDir } from './helpers/plugins'

test('one master at a time has a data folder', async (t) => {
  const data = await tempDir(t)
  const both = await Promise.all([startControlSocket(data), startControlSocket(data)])
  const [first] = both.filter((socket) => socket !== undefined)
  assert.equal(both.filter(Boolean).length, 1)
  assert.equal(await startControlSocket(data), undefined)
  // Another gets it once the first lets go, even when it asked a moment before.
  const next = startControlSocket(data)
  first!.close()
  const second = await next
  assert.ok(second)
  second.close()
})

test('a crashed master does not keep the data folder', { skip: process.platform === 'win32' }, async (t) => {
  const data = await tempDir(t)
  const script = `require('node:net').createServer().listen(${JSON.stringify(controlPath(data))}, () => process.kill(process.pid, 'SIGKILL'))`
  await once(spawn(process.execPath, ['-e', script]), 'exit')
  // Two at once is where taking over could go wrong.
  const both = await Promise.all([startControlSocket(data), startControlSocket(data)])
  assert.equal(both.filter(Boolean).length, 1)
  both.find(Boolean)!.close()
})
