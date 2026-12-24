import assert from 'node:assert/strict'
import { test } from 'node:test'
import multimediaControl from '../packages/plugins/core-media/actions/multimediaControl'
import nowPlaying from '../packages/plugins/core-media/actions/nowPlaying'
import { isMacPlaying, readMacTrack } from '../packages/plugins/core-media/utils/macPlayer'
import type { ActionContext } from '../packages/plugin-sdk/index'
import { createContext } from '../src/action-server/plugin-context'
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

/** A Mac on which `osascript` gives this answer. */
const mac = (answer: string, dataDir = '') =>
  ({ platform: 'darwin', dataDir, spawn: async () => `${answer}\n` }) as unknown as ActionContext

test('on macOS a track control with nothing playing says so', async () => {
  const next = (answer: string) => multimediaControl.impl!.darwin!({ control: 'NextTrack' }, mac(answer))
  await assert.rejects(async () => next('nothing'), /Nothing is playing/)
  await next('sent')
})

test('on macOS Now Playing shows the track of whatever plays', async (t) => {
  const dir = await tempDir(t)
  const read = (answer: string) => nowPlaying.states![0]!.get!({}, mac(answer, dir))
  assert.deepEqual(await read(['paused', 'A “Song”', 'An Artist', '', ''].join('\x1f')), {
    title: 'A “Song”',
    artist: 'An Artist',
    playing: false,
  })
  assert.equal(await read(''), null)
})

test('macOS says what is playing, whichever apps are installed', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = await tempDir(t)
  const ctx = createContext({ id: 'core-media' } as Parameters<typeof createContext>[0], dir)
  assert.equal(typeof (await isMacPlaying(ctx)), 'boolean')
  assert.equal(typeof (await readMacTrack(ctx, `${dir}/art`)), 'string')
})
