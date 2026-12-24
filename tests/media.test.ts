import assert from 'node:assert/strict'
import { test } from 'node:test'
import multimediaControl from '../packages/plugins/core-media/actions/multimediaControl'
import type { ActionContext } from '../packages/plugin-sdk/index'
import { PluginHost } from '../src/action-server/plugin-host'
import { tempDir } from './helpers/plugins'

test('Now Playing is not offered on Windows, where it has nothing to read', async (t) => {
  const host = new PluginHost(await tempDir(t))
  t.after(() => host.dispose())
  await host.load()
  host.get('core-media/nowPlaying')!.plugin.ctx.platform = 'win32'
  await host.recheck()
  assert.equal(host.get('core-media/nowPlaying')?.availability.status, 'unsupported-platform')
  assert.equal(host.get('core-media/multimediaControl')?.availability.status, 'available')
})

test('on Windows a volume of 0 is silence', async () => {
  const scripts: string[] = []
  const ctx = {
    platform: 'win32',
    spawn: async (_command: string, args: string[]) => {
      scripts.push(args.at(-1)!)
      return ''
    },
  } as unknown as ActionContext
  /** How often each key is pressed. */
  const presses = async (value: number) => {
    await multimediaControl.impl!.win32!({ control: 'volume', value }, ctx)
    return [...scripts.at(-1)!.matchAll(/-lt (\d+); .*?\[char\](\d+)/g)].map(([, times, key]) => [
      Number(key),
      Number(times),
    ])
  }
  assert.deepEqual(await presses(0), [
    [0xae, 50],
    [0xaf, 0],
  ])
  assert.deepEqual(await presses(0.5), [
    [0xae, 50],
    [0xaf, 25],
  ])
})
