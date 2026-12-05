import { defineAction, type ActionStateValue, type Parameters, type PluginContext } from '../../plugin-sdk'

/**
 * The track playing right now, as text a readout macro can show (MAC-56).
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

/**
 * The players `multimediaControl` drives, asked in the same order.
 *
 * Each `tell` is bounded by `with timeout of`. A player that is running but not
 * answering Apple Events — one still launching, or one this machine has not
 * been granted Automation access to — otherwise leaves `osascript` waiting on
 * the default 60-second event timeout. The poll above it would give up long
 * before that, but the process would stay behind, once per poll.
 */
const DARWIN_SCRIPT = [
  'with timeout of 2 seconds',
  'if application "Music" is running then',
  'tell application "Music"',
  'if player state is playing then return (get artist of current track) & " — " & (get name of current track)',
  'end tell',
  'end if',
  'if application "Spotify" is running then',
  'tell application "Spotify"',
  'if player state is playing then return (get artist of current track) & " — " & (get name of current track)',
  'end tell',
  'end if',
  'end timeout',
  'return ""',
]
  .map((line) => `-e '${line}'`)
  .join(' ')

let warnedUnsupported = false

async function readNowPlaying(_parameters: Parameters, ctx: PluginContext): Promise<ActionStateValue> {
  if (ctx.platform === 'darwin') {
    try {
      return tidy(await ctx.exec(`osascript ${DARWIN_SCRIPT}`))
    } catch {
      // No player, or the script was refused automation access.
      return null
    }
  }
  if (ctx.platform === 'linux') {
    try {
      // playerctl exits non-zero with nothing playing, which reads the same as
      // nothing to report; a missing playerctl is caught by `requires`.
      return tidy(await ctx.exec("/usr/bin/playerctl metadata --format '{{artist}} — {{title}}'"))
    } catch {
      return null
    }
  }
  if (!warnedUnsupported) {
    warnedUnsupported = true
    ctx.log.warn(`Unsupported platform: ${ctx.platform}`)
  }
  return null
}

/** "Artist — Title", or just the title when the track has no artist (a podcast). */
function tidy(out: string): ActionStateValue {
  const text = out.trim().replace(/^—\s*/, '').replace(/\s*—$/, '').trim()
  return text || null
}

const action = defineAction({
  id: 'nowPlaying',
  label: 'Now Playing',
  description: 'Show the track that is playing.',
  icon: 'ic:baseline-music-note',
  actionFields: [],
  states: [{ kind: 'text', get: readNowPlaying }],
  execute(): void {},
})

export default action
