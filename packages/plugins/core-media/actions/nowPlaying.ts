import { mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineAction, type MediaInfo, type Parameters, type PluginContext } from '../../../plugin-sdk'

/**
 * The track a player has loaded, as a `media` reading: title, artist, album,
 * cover art and whether it is playing. Drawn by the standard now-playing face.
 *
 * A separate action rather than another `control` option on
 * `multimediaControl`: that file is already long, and this one reports a
 * reading instead of sending a command.
 *
 * `execute` does nothing on purpose. The macro is a readout, and the media
 * buttons next to it already offer Play/Pause — a mis-tap on the track name
 * should not stop the music. A tap still refreshes the reading, since the
 * action server re-reads what it watches after a run.
 */

/** Between fields of one reading. A control character, so no title can contain it. */
const SEP = '\x1f'

/**
 * Local art bigger than this is left out rather than inlined: the action server
 * has no image library to shrink it, and the reading goes to every remote.
 */
const MAX_ART_BYTES = 1024 * 1024

/**
 * The players `multimediaControl` drives, asked in the same order. Returns
 * `state SEP title SEP artist SEP album SEP art`, or "" with no track loaded.
 *
 * Spotify gives an `https:` art URL. Music only gives the image data, which the
 * script writes to `{ART}` (replaced with a path under the plugin's data
 * folder) and returns that path.
 *
 * Each `tell` is bounded by `with timeout of`. A player that is running but not
 * answering Apple Events — one still launching, or one this machine has not
 * been granted Automation access to — otherwise leaves `osascript` waiting on
 * the default 60-second event timeout. The poll above it would give up long
 * before that, but the process would stay behind, once per poll.
 */
const DARWIN_SCRIPT = [
  'on joined(fields)',
  "set AppleScript's text item delimiters to (ASCII character 31)",
  'set out to fields as text',
  'set AppleScript\'s text item delimiters to ""',
  'return out',
  'end joined',
  'with timeout of 2 seconds',
  'if application "Music" is running then',
  'tell application "Music"',
  'if player state is not stopped then',
  'set t to current track',
  'set art to ""',
  'try',
  'set artData to raw data of artwork 1 of t',
  'set f to open for access (POSIX file "{ART}") with write permission',
  'set eof f to 0',
  'write artData to f',
  'close access f',
  'set art to "{ART}"',
  'end try',
  'return my joined({player state as text, name of t, artist of t, album of t, art})',
  'end if',
  'end tell',
  'end if',
  'if application "Spotify" is running then',
  'tell application "Spotify"',
  'if player state is not stopped then',
  'set t to current track',
  'return my joined({player state as text, name of t, artist of t, album of t, artwork url of t})',
  'end if',
  'end tell',
  'end if',
  'end timeout',
  'return ""',
]

let warnedUnsupported = false

async function readNowPlaying(_parameters: Parameters, ctx: PluginContext): Promise<MediaInfo | null> {
  let out: string
  try {
    if (ctx.platform === 'darwin') {
      // The host does not create the data folder.
      await mkdir(ctx.dataDir, { recursive: true })
      const artFile = path.join(ctx.dataDir, 'music-artwork')
      const script = DARWIN_SCRIPT.map((line) => line.replaceAll('{ART}', artFile))
      out = await ctx.spawn(
        'osascript',
        script.flatMap((line) => ['-e', line]),
      )
    } else if (ctx.platform === 'linux') {
      // playerctl exits non-zero with no player, which reads the same as
      // nothing to report; a missing playerctl is caught by `requires`.
      const format = ['{{status}}', '{{title}}', '{{artist}}', '{{album}}', '{{mpris:artUrl}}'].join(SEP)
      out = await ctx.spawn('/usr/bin/playerctl', ['metadata', '--format', format])
    } else {
      if (!warnedUnsupported) {
        warnedUnsupported = true
        ctx.log.warn(`Unsupported platform: ${ctx.platform}`)
      }
      return null
    }
  } catch {
    // No player, or the script was refused automation access.
    return null
  }
  return parse(out)
}

async function parse(out: string): Promise<MediaInfo | null> {
  const line = out.replace(/\r?\n$/, '')
  if (!line.includes(SEP)) return null
  const [state = '', title = '', artist = '', album = '', art = ''] = line.split(SEP).map((field) => field.trim())
  if (!title) return null
  const artwork = await artworkUrl(art)
  return {
    title,
    ...(artist ? { artist } : {}),
    ...(album ? { album } : {}),
    ...(artwork ? { artwork } : {}),
    playing: state.toLowerCase() === 'playing',
  }
}

/** The last local art inlined, so a poll does not re-read and re-encode it each second. */
let cachedArt: { file: string; mtimeMs: number; url: string | undefined } | undefined

/**
 * Art a remote can load. `https:` URLs pass through. A local file (Firefox and
 * Chromium hand out `file:///tmp/...`; Music's art is written to one) is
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
 * The image type, read from the bytes (browser art caches and Music's file have
 * no extension). Anything else is not inlined: the path comes from the player,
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
  actionFields: [],
  states: [{ kind: 'media', get: readNowPlaying }],
  execute(): void {},
})

export default action
