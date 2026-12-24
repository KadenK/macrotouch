import {
  ActionType,
  defineAction,
  type ActionStateValue,
  type Parameters,
  type PluginContext,
  type PluginOS,
} from '../../../plugin-sdk/index'

const options = ['PlayPause', 'NextTrack', 'PreviousTrack', 'VolumeUp', 'VolumeDown', 'Mute', 'Volume']

/** An AppleScript as a shell command. No line may have a single quote in it. */
function osascript(...lines: string[]): string {
  return ['osascript', ...lines.map((line) => `-e '${line}'`)].join(' ')
}

/** Asks the player that is open, Music before Spotify. */
function askMacPlayer(what: string, otherwise: string): string {
  return osascript(
    'if application "Music" is running then',
    `tell application "Music" ${what}`,
    'else if application "Spotify" is running then',
    `tell application "Spotify" ${what}`,
    'else',
    otherwise,
    'end if',
  )
}

/** Tells the open player to do something, or presses a media key when there is none. */
function tellMacPlayer(what: string, keyCode: number): string {
  return askMacPlayer(what, `tell application "System Events" to key code ${keyCode}`)
}

/** Run each command in turn until one succeeds. Resolves with its stdout, or `null` if all failed. */
async function firstOutput(commands: string[], ctx: PluginContext): Promise<string | null> {
  for (const command of commands) {
    try {
      return await ctx.exec(command)
    } catch {
      // Tool missing or no audio server; try the next one.
    }
  }
  return null
}

/** Whether the default output is muted, or `null` when it can't be read (always on Windows). */
async function readMuted(_parameters: Parameters, ctx: PluginContext): Promise<ActionStateValue> {
  const platform = ctx.platform
  if (platform === 'linux') {
    // "Volume: 0.28" or "Volume: 0.28 [MUTED]"
    const wpctl = await firstOutput(['/usr/bin/wpctl get-volume @DEFAULT_AUDIO_SINK@'], ctx)
    if (wpctl !== null) return wpctl.includes('[MUTED]')
    // "Mute: yes" / "Mute: no"
    const pactl = await firstOutput(['/usr/bin/pactl get-sink-mute @DEFAULT_SINK@'], ctx)
    return pactl === null ? null : /yes/i.test(pactl)
  }
  if (platform === 'darwin') {
    const out = await firstOutput([osascript('output muted of (get volume settings)')], ctx)
    return out === null ? null : out.trim() === 'true'
  }
  return null
}

/** The output volume from 0 to 1, or `null` when it can't be read (always on Windows). */
async function readVolume(_parameters: Parameters, ctx: PluginContext): Promise<ActionStateValue> {
  const platform = ctx.platform
  if (platform === 'linux') {
    // "Volume: 0.28" or "Volume: 0.28 [MUTED]"
    const wpctl = await firstOutput(['/usr/bin/wpctl get-volume @DEFAULT_AUDIO_SINK@'], ctx)
    const wp = wpctl?.match(/Volume:\s*([\d.]+)/)
    if (wp) return Math.min(1, Number(wp[1]))
    // "Volume: front-left: 18350 /  28% / -33.20 dB, ..."
    const pactl = await firstOutput(['/usr/bin/pactl get-sink-volume @DEFAULT_SINK@'], ctx)
    const pa = pactl?.match(/(\d+)%/)
    return pa ? Math.min(1, Number(pa[1]) / 100) : null
  }
  if (platform === 'darwin') {
    const out = await firstOutput([osascript('output volume of (get volume settings)')], ctx)
    const percent = Number(out?.trim())
    return out === null || Number.isNaN(percent) ? null : percent / 100
  }
  return null
}

/** Whether media is playing, or `null` when it can't be read (always on Windows). */
async function readPlaying(_parameters: Parameters, ctx: PluginContext): Promise<ActionStateValue> {
  const platform = ctx.platform
  if (platform === 'linux') {
    // "Playing" / "Paused" / "Stopped". Read through `metadata`, which skips players that
    // can't play, as `play-pause` does; `status` would report an idle browser listed first,
    // so it is only the fallback for a player that gives no metadata.
    // With no player open, playerctl exits non-zero, which means nothing is playing; only
    // a missing playerctl means unknown.
    const out = await firstOutput(
      [
        "test -x /usr/bin/playerctl && (/usr/bin/playerctl metadata --format '{{status}}' 2>/dev/null || /usr/bin/playerctl status 2>/dev/null || echo Stopped)",
      ],
      ctx,
    )
    return out === null ? null : out.trim() === 'Playing'
  }
  if (platform === 'darwin') {
    // The same players PlayPause controls, in the same order.
    const out = await firstOutput([askMacPlayer('to return (player state as string)', 'return "stopped"')], ctx)
    return out === null ? null : out.trim() === 'playing'
  }
  return null
}

type Control = 'playpause' | 'nexttrack' | 'previoustrack' | 'volumeup' | 'volumedown' | 'mute'

/** The numbers Windows has for the media keys. */
const WINDOWS_KEYS: Record<Control, number> = {
  mute: 0xad,
  volumedown: 0xae,
  volumeup: 0xaf,
  nexttrack: 0xb0,
  previoustrack: 0xb1,
  playpause: 0xb3,
}

/** PipeWire's own tool, then those for PulseAudio and ALSA. Each has its own way to write a volume. */
const linuxVolume = (wpctl: string, pactl: string, amixer: string) => [
  `/usr/bin/wpctl set-volume @DEFAULT_AUDIO_SINK@ ${wpctl}`,
  `/usr/bin/pactl set-sink-volume @DEFAULT_SINK@ ${pactl}`,
  `/usr/bin/amixer -D pulse sset Master ${amixer}`,
  `/usr/bin/amixer sset Master ${amixer}`,
]

/** Commands to try in turn, until one works. */
const LINUX_COMMANDS: Record<Control, string[]> = {
  playpause: ['/usr/bin/playerctl play-pause'],
  nexttrack: ['/usr/bin/playerctl next'],
  previoustrack: ['/usr/bin/playerctl previous'],
  volumeup: linuxVolume('5%+', '+5%', '5%+'),
  volumedown: linuxVolume('5%-', '-5%', '5%-'),
  mute: [
    '/usr/bin/wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle',
    '/usr/bin/pactl set-sink-mute @DEFAULT_SINK@ toggle',
    '/usr/bin/amixer -D pulse sset Master toggle',
    '/usr/bin/amixer sset Master toggle',
  ],
}

const MAC_COMMANDS: Record<Control, string> = {
  playpause: tellMacPlayer('to playpause', 100),
  nexttrack: tellMacPlayer('to next track', 101),
  previoustrack: tellMacPlayer('to previous track', 98),
  volumeup: osascript(
    'set newVolume to output volume of (get volume settings) + 5',
    'if newVolume > 100 then set newVolume to 100',
    'set volume output volume newVolume',
  ),
  volumedown: osascript(
    'set newVolume to output volume of (get volume settings) - 5',
    'if newVolume < 0 then set newVolume to 0',
    'set volume output volume newVolume',
  ),
  mute: osascript('set volume output muted (not (output muted of (get volume settings)))'),
}

async function runFirst(commands: string[], ctx: PluginContext, control: string): Promise<void> {
  if ((await firstOutput(commands, ctx)) === null) throw new Error(`No media command succeeded for ${control}`)
}

/** Windows: presses media keys, each as often as asked. */
async function pressWindowsKeys(ctx: PluginContext, ...presses: [key: Control, times: number][]): Promise<void> {
  const loops = presses.map(
    ([key, times]) => `for ($i = 0; $i -lt ${times}; $i++) { $shell.SendKeys([char]${WINDOWS_KEYS[key]}) }`,
  )
  const script = ['$shell = New-Object -ComObject WScript.Shell', ...loops].join('; ')
  await ctx.spawn('powershell', ['-NoProfile', '-Command', script])
}

/** Sets the volume to `value`, from 0 to 1 (a slider's position). */
async function setVolume(value: unknown, ctx: PluginContext, platform: PluginOS): Promise<void> {
  if (typeof value !== 'number' || Number.isNaN(value)) throw new Error('Volume needs a value from 0 to 1')
  const level = Math.min(1, Math.max(0, value))
  const percent = Math.round(level * 100)
  if (platform === 'linux') {
    await runFirst(linuxVolume(level.toFixed(2), `${percent}%`, `${percent}%`), ctx, 'Volume')
  } else if (platform === 'darwin') {
    await runFirst([osascript(`set volume output volume ${percent}`)], ctx, 'Volume')
  } else {
    // Windows can't be told a volume without extra tools, so go to silence and back up. Each press is 2%.
    await pressWindowsKeys(ctx, ['volumedown', 50], ['volumeup', Math.round(percent / 2)])
  }
}

const isControl = (name: string): name is Control => Object.hasOwn(WINDOWS_KEYS, name)

const run = (platform: PluginOS) => async (parameters: Parameters, ctx: PluginContext) => {
  const chosen = parameters?.control
  if (!chosen || typeof chosen !== 'string') throw new Error('Missing or invalid control parameter')
  const control = chosen.toLowerCase()
  if (control === 'volume') return setVolume(parameters?.value, ctx, platform)
  if (!isControl(control)) throw new Error(`Unsupported media control: ${chosen}`)
  if (platform === 'win32') return pressWindowsKeys(ctx, [control, 1])
  await runFirst(platform === 'linux' ? LINUX_COMMANDS[control] : [MAC_COMMANDS[control]], ctx, chosen)
}

const action = defineAction({
  id: 'multimediaControl',
  label: 'Multimedia Control',
  description: 'Control media playback or volume.',
  icon: 'ic:baseline-play-circle',
  settings: [
    {
      key: 'control',
      label: 'Control',
      type: ActionType.Enum,
      options,
    },
  ],
  states: [
    {
      when: { control: 'Mute' },
      kind: 'toggle',
      valueLabels: { true: 'Muted', false: 'Unmuted' },
      defaultIcons: { true: 'ic:baseline-volume-off', false: 'ic:baseline-volume-up' },
      get: readMuted,
    },
    {
      when: { control: 'PlayPause' },
      kind: 'toggle',
      valueLabels: { true: 'Playing', false: 'Paused' },
      // Like a media player: while playing, the button offers pause.
      defaultIcons: { true: 'ic:baseline-pause', false: 'ic:baseline-play-arrow' },
      get: readPlaying,
    },
    {
      when: { control: 'Volume' },
      kind: 'range',
      defaultIcon: 'ic:baseline-volume-up',
      get: readVolume,
    },
  ],
  impl: {
    linux: run('linux'),
    darwin: run('darwin'),
    win32: run('win32'),
  },
})

export default action
