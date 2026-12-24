import { mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineAction, type MediaInfo, type Parameters, type PluginContext } from '../../../plugin-sdk/index'
import { readMacTrack, SEP } from '../utils/macPlayer'

/**
 * Shows the current track. It only shows: whoever taps the title by mistake doesn't want the music to stop, and
 * there are media controls for that.
 */

/**
 * Local art bigger than this is left out rather than inlined: the action server
 * has no image library to shrink it, and the reading goes to every remote.
 */
const MAX_ART_BYTES = 1024 * 1024

async function readNowPlaying(_parameters: Parameters, ctx: PluginContext): Promise<MediaInfo | null> {
  let out: string
  try {
    if (ctx.platform === 'darwin') {
      // The host does not create the data folder.
      await mkdir(ctx.dataDir, { recursive: true })
      out = await readMacTrack(ctx, path.join(ctx.dataDir, 'music-artwork'))
    } else if (ctx.platform === 'linux') {
      // playerctl exits non-zero with no player, which reads the same as
      // nothing to report; a missing playerctl is caught by `requires`.
      const format = ['{{status}}', '{{title}}', '{{artist}}', '{{album}}', '{{mpris:artUrl}}'].join(SEP)
      out = await ctx.spawn('/usr/bin/playerctl', ['metadata', '--format', format])
    } else {
      return null
    }
  } catch {
    // No player, or a system that doesn't say what it plays.
    return null
  }
  return parse(out)
}

async function parse(out: string): Promise<MediaInfo | null> {
  const [state, title, artist, album, art] = out.split(SEP).map((field) => field.trim())
  // Radio stations and some web pages name no track.
  if (!title) return null
  const track: MediaInfo = { title, playing: /^playing$/i.test(state!) }
  if (artist) track.artist = artist
  if (album) track.album = album
  const artwork = art && (await artworkUrl(art))
  if (artwork) track.artwork = artwork
  return track
}

/** The last local art inlined, so a poll does not re-read and re-encode it each second. */
let cachedArt: { file: string; mtimeMs: number; url: string | undefined } | undefined

/**
 * Art a remote can load. `https:` URLs pass through. A local file (Firefox and
 * Chromium hand out `file:///tmp/...`; on macOS the art is written to one) is
 * inlined as a `data:` URL, since a phone cannot reach this machine's files.
 */
async function artworkUrl(art: string): Promise<string | undefined> {
  if (!art) return undefined
  if (/^https?:\/\//i.test(art)) return art
  let file: string
  try {
    file = art.startsWith('file:') ? fileURLToPath(art) : art
  } catch {
    return undefined
  }
  if (!path.isAbsolute(file)) return undefined
  try {
    const info = await stat(file)
    if (cachedArt?.file === file && cachedArt.mtimeMs === info.mtimeMs) return cachedArt.url
    let url: string | undefined
    if (info.isFile() && info.size <= MAX_ART_BYTES) {
      const bytes = await readFile(file)
      const type = imageType(bytes)
      if (type) url = `data:${type};base64,${bytes.toString('base64')}`
    }
    cachedArt = { file, mtimeMs: info.mtimeMs, url }
    return url
  } catch {
    return undefined
  }
}

/**
 * The image type, read from the bytes (browser art caches and the file on macOS
 * have no extension). Anything else is not inlined: the path comes from the player,
 * and its contents go to every paired remote.
 */
function imageType(bytes: Buffer): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes.toString('latin1', 1, 4) === 'PNG') return 'image/png'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (bytes.toString('latin1', 0, 3) === 'GIF') return 'image/gif'
  return undefined
}

const action = defineAction({
  id: 'nowPlaying',
  label: 'Now Playing',
  description: 'Show the track that is playing: cover art, title and artist.',
  icon: 'ic:baseline-music-note',
  platforms: ['linux', 'darwin'],
  states: [{ kind: 'media', get: readNowPlaying }],
  execute(): void {},
})

export default action
