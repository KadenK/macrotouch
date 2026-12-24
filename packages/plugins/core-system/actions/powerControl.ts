import { setTimeout as delay } from 'node:timers/promises'
import {
  ActionType,
  defineAction,
  type Parameters,
  type PluginActionState,
  type PluginContext,
  type PluginOS,
} from '../../../plugin-sdk/index'
import { autoScreenOff, autoSuspend, isGnome, readSwitch, toggleSwitch, type GnomeSwitch } from '../utils/gnomeSettings'
import { isInhibited, toggleInhibitor, type IdleEffect } from '../utils/idleInhibitor'

type Handler = (ctx: PluginContext) => Promise<void>
type Control = Record<PluginOS, Handler>

/**
 * Run a program that may not return until the computer wakes or the user
 * answers a dialog: a quick failure is reported, but it isn't waited for.
 */
const start =
  (command: string, ...args: string[]): Handler =>
  async (ctx) => {
    const run = ctx.spawn(command, args)
    // It may still fail after the wait.
    run.catch(() => {})
    await Promise.race([run, delay(2000)])
  }

const powershell = (script: string): Handler => start('powershell', '-NoProfile', '-NonInteractive', '-Command', script)
const systemEvents = (command: string): Handler =>
  start('osascript', '-e', `tell application "System Events" to ${command}`)

/** GNOME's own way, or another for other desktops. */
const onGnome =
  (gnome: Handler, other: Handler): Handler =>
  (ctx) =>
    (isGnome() ? gnome : other)(ctx)

const gnomeOnly: Handler = async () => {
  throw new Error('This is only supported on GNOME')
}

/**
 * On GNOME a toggle changes the desktop's own setting, so it can always be
 * overridden there. Windows and macOS keep their setting, and an inhibitor
 * holds off the effect while the toggle is off.
 */
const toggle = (setting: GnomeSwitch, effect: IdleEffect): Control => ({
  linux: (ctx) => toggleSwitch(setting, ctx),
  darwin: () => toggleInhibitor(effect, 'darwin'),
  win32: () => toggleInhibitor(effect, 'win32'),
})

const controls: Record<string, Control> = {
  'Toggle Auto Suspend': toggle(autoSuspend, 'suspend'),
  'Toggle Auto Screen Off': toggle(autoScreenOff, 'screen-off'),
  'Turn Screen Off': {
    // Blanks at once, wakes on any input, and locks if the user has that turned on.
    linux: onGnome(
      start(
        'gdbus',
        ...['call', '--session', '--dest', 'org.gnome.ScreenSaver', '--object-path', '/org/gnome/ScreenSaver'],
        ...['--method', 'org.gnome.ScreenSaver.SetActive', 'true'],
      ),
      gnomeOnly,
    ),
    darwin: start('pmset', 'displaysleepnow'),
    // WM_SYSCOMMAND, SC_MONITORPOWER, 2 (off), to every window.
    win32: powershell(
      `$user = Add-Type -PassThru -Name User -Namespace MacroTouch -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);'; [void]$user::PostMessage([IntPtr]0xffff, 0x0112, [IntPtr]0xf170, [IntPtr]2)`,
    ),
  },
  Lock: {
    // "auto" finds the user's session even when this process runs outside it.
    linux: start('loginctl', 'lock-session', 'auto'),
    darwin: systemEvents('keystroke "q" using {control down, command down}'),
    win32: start('rundll32.exe', 'user32.dll,LockWorkStation'),
  },
  Suspend: {
    linux: start('systemctl', 'suspend'),
    darwin: start('pmset', 'sleepnow'),
    // Not powrprof.dll's SetSuspendState through rundll32, which hibernates instead when that is enabled.
    win32: powershell(
      `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)`,
    ),
  },
  // GNOME asks first and goes ahead by itself after a minute.
  'Log Out': {
    linux: onGnome(start('gnome-session-quit', '--logout'), gnomeOnly),
    darwin: systemEvents('log out'),
    win32: start('shutdown', '/l'),
  },
  Restart: {
    linux: onGnome(start('gnome-session-quit', '--reboot'), start('systemctl', 'reboot')),
    darwin: systemEvents('restart'),
    win32: start('shutdown', '/r', '/t', '0'),
  },
  'Shut Down': {
    linux: onGnome(start('gnome-session-quit', '--power-off'), start('systemctl', 'poweroff')),
    darwin: systemEvents('shut down'),
    win32: start('shutdown', '/s', '/t', '0'),
  },
}

/** The live state of a toggle: whether the system still does it by itself. */
const toggleState = (
  control: string,
  setting: GnomeSwitch,
  effect: IdleEffect,
  look: Pick<PluginActionState, 'valueLabels' | 'defaultIcons'>,
): PluginActionState => ({
  when: { control },
  kind: 'toggle',
  ...look,
  get: (_parameters, ctx) => (ctx.platform === 'linux' ? readSwitch(setting, ctx) : !isInhibited(effect)),
})

const run =
  (platform: PluginOS) =>
  async (parameters: Parameters, ctx: PluginContext): Promise<void> => {
    const name = String(parameters?.control ?? '')
    const control = Object.hasOwn(controls, name) ? controls[name] : undefined
    if (!control) throw new Error(`Unsupported power control: ${name || 'none chosen'}`)
    await control[platform](ctx)
  }

const action = defineAction({
  id: 'powerControl',
  label: 'Power Control',
  description: 'Suspend, lock, shut down, or turn automatic suspend and screen off on or off.',
  icon: 'ic:baseline-power-settings-new',
  settings: [
    {
      key: 'control',
      label: 'Control',
      type: ActionType.Enum,
      options: Object.keys(controls),
      // The toggles' icons come from their states.
      optionIcons: {
        'Turn Screen Off': 'ic:baseline-desktop-access-disabled',
        Lock: 'ic:baseline-lock',
        // A bed, not Auto Suspend's moon: this one acts at once.
        Suspend: 'ic:baseline-hotel',
        'Log Out': 'ic:baseline-logout',
        Restart: 'ic:baseline-restart-alt',
        'Shut Down': 'ic:baseline-power-settings-new',
      },
    },
  ],
  states: [
    toggleState('Toggle Auto Suspend', autoSuspend, 'suspend', {
      valueLabels: { true: 'Enabled', false: 'Disabled' },
      defaultIcons: { true: 'ic:baseline-bedtime', false: 'ic:baseline-bedtime-off' },
    }),
    toggleState('Toggle Auto Screen Off', autoScreenOff, 'screen-off', {
      valueLabels: { true: 'Enabled', false: 'Disabled' },
      defaultIcons: { true: 'ic:baseline-timer', false: 'ic:baseline-timer-off' },
    }),
  ],
  impl: { linux: run('linux'), darwin: run('darwin'), win32: run('win32') },
})

export default action
