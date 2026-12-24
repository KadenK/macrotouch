import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { DeviceStore } from '../src/master-server/devices'
import { PairingService } from '../src/master-server/pairing'
import { tempDir } from './helpers/plugins'

async function startPairing(t: TestContext) {
  const data = await tempDir(t)
  const devices = new DeviceStore(data)
  const pairing = new PairingService(devices, data)
  const code = async () => JSON.parse(await readFile(path.join(data, 'bootstrap.json'), 'utf8')).setupCode as string
  return { devices, pairing, code }
}

test('wrong setup codes make that device wait, longer each time, and leave the code as it is', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const { pairing, code } = await startPairing(t)
  const right = await code()
  const guess = (from?: string) => pairing.claim('AAAA-AAAA', from)
  for (let i = 0; i < 4; i++) assert.equal(guess('10.0.0.5'), undefined)
  assert.deepEqual(guess('10.0.0.5'), { waitMs: 30_000 })
  assert.deepEqual(pairing.claim(right, '10.0.0.5'), { waitMs: 30_000 }, 'not even the right one')
  t.mock.timers.tick(30_000)
  assert.deepEqual(guess('10.0.0.5'), { waitMs: 60_000 })
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(15 * 60_000)
    guess('10.0.0.5')
  }
  assert.deepEqual(guess('10.0.0.5'), { waitMs: 15 * 60_000 }, 'never longer than this')

  assert.equal(await code(), right)
  for (let i = 0; i < 9; i++) assert.equal(guess(), undefined, 'this computer never waits')
  assert.ok('ticket' in pairing.claim(right, '10.0.0.6')!, 'nor do others')
  t.mock.timers.tick(15 * 60_000)
  assert.ok('ticket' in pairing.claim(right, '10.0.0.5')!)
})

test("an action server cannot enroll under another's id, unless it is this computer's own", async (t) => {
  const { devices, pairing } = await startPairing(t)
  const enroll = (token: string, id: string) => pairing.enroll(token, id, 'Computer')
  const first = enroll(pairing.mintEnrollmentToken('Studio').token, 'node-a')
  assert.ok(first && 'secret' in first)

  const { token } = pairing.mintEnrollmentToken('Laptop')
  assert.deepEqual(enroll(token, 'node-a'), { taken: 'Studio' })
  assert.ok(devices.authenticate(first.secret), 'the first still works')
  assert.ok('secret' in enroll(token, 'node-b')!, 'the token is still good')
  assert.equal(enroll(token, 'node-c'), undefined, 'once')

  const again = enroll(pairing.mintEnrollmentToken('This', true).token, 'node-a')
  assert.ok(again && 'secret' in again)
  assert.equal(again.record.id, first.record.id, 'keeps its name and settings')
  assert.equal(devices.authenticate(first.secret), undefined)
  assert.equal(devices.authenticate(again.secret)?.name, 'Studio')
  assert.equal(devices.list().length, 2)

  devices.revoke(first.record.id)
  assert.ok('secret' in enroll(pairing.mintEnrollmentToken('Studio').token, 'node-a')!, 'free once it is removed')
})
