import { spawn, type ChildProcess } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { getPlatform } from '../../packages/shared/platform'
import type { ReportedPowerState } from '../../packages/shared/types/power'

/**
 * Watches whether this computer is in use: its displays, and it going to sleep.
 *
 * Each OS has its own source, a helper process that prints an event per line.
 * What can't be found out counts as `active`, so a remote is never turned off
 * by a computer that just can't tell.
 */

const DISPLAY_POLL_MS = 1000
const RESTART_MS = 10_000

export type PowerWatcher = {
  state: () => ReportedPowerState
  stop: () => void
}

/** `onChange` resolves once the change is delivered; where the OS allows it, sleep waits for that. */
export function watchPower(onChange: (state: ReportedPowerState) => Promise<void>): PowerWatcher {
  let asleep = false
  let displayOff = false
  let reported: ReportedPowerState = 'active'
  const state = (): ReportedPowerState => (asleep ? 'asleep' : displayOff ? 'screen-off' : 'active')

  const update = async (change: { asleep?: boolean; displayOff?: boolean }) => {
    asleep = change.asleep ?? asleep
    displayOff = change.displayOff ?? displayOff
    if (state() === reported) return
    reported = state()
    await onChange(reported)
  }

  const events: Record<string, () => Promise<void>> = {
    sleep: () => update({ asleep: true }),
    wake: () => update({ asleep: false }),
    'display-off': () => update({ displayOff: true }),
    'display-on': () => update({ displayOff: false }),
  }
  const onEvent = (line: string) => void events[line.trim()]?.()

  const platform = getPlatform()
  const stop =
    platform === 'linux'
      ? watchLinux(update)
      : platform === 'win32'
        ? runLines('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(windowsScript())], onEvent)
        : platform === 'darwin'
          ? runLines('osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT], onEvent)
          : () => {}
  // Helpers would outlive a process that ends without calling `stop`.
  process.once('exit', stop)
  return { state, stop }
}

/** Runs a helper for as long as this process, passing on each line it prints. Returns a function that ends it. */
function runLines(command: string, args: string[], onLine: (line: string) => void): () => void {
  let child: ChildProcess | undefined
  let timer: NodeJS.Timeout | undefined
  let stopped = false
  const start = () => {
    const current = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    child = current
    createInterface({ input: current.stdout }).on('line', onLine)
    current.once('error', (error) => {
      stopped = true
      console.warn(`[power] ${command} is unavailable, so sleep or display changes won't be reported:`, error.message)
    })
    current.once('exit', () => {
      if (stopped) return
      timer = setTimeout(start, RESTART_MS)
      timer.unref()
    })
  }
  start()
  return () => {
    stopped = true
    clearTimeout(timer)
    child?.kill()
  }
}

// --- Linux: logind announces sleep, and the kernel knows which displays are on, whatever the desktop. ---

function watchLinux(update: (change: { asleep?: boolean; displayOff?: boolean }) => Promise<void>): () => void {
  let release = delaySleep()
  const stopMonitor = runLines(
    'gdbus',
    ['monitor', '--system', '--dest', 'org.freedesktop.login1', '--object-path', '/org/freedesktop/login1'],
    (line) => {
      const event = /\.PrepareForSleep \((true|false),\)/.exec(line)
      if (!event) return
      if (event[1] === 'true') void update({ asleep: true }).finally(() => release())
      else {
        release()
        release = delaySleep()
        void update({ asleep: false })
      }
    },
  )

  const displaysOff = createDisplayReader()
  const poll = setInterval(() => void update({ displayOff: displaysOff() }), DISPLAY_POLL_MS)
  poll.unref()
  return () => {
    clearInterval(poll)
    stopMonitor()
    release()
  }
}

/**
 * Has logind hold off sleep (5 seconds at most) until the returned function is
 * called, so there is time to say it is coming. `cat` ends with its input, so
 * the hold can't outlive this process either.
 */
function delaySleep(): () => void {
  const child = spawn(
    'systemd-inhibit',
    [
      '--what=sleep',
      '--mode=delay',
      '--who=MacroTouch',
      '--why=Telling remotes that this computer is going to sleep',
      'cat',
    ],
    { stdio: ['pipe', 'ignore', 'ignore'] },
  )
  // Without it, the message may just not make it out in time.
  child.once('error', () => {})
  child.stdin.on('error', () => {})
  return () => child.stdin.end()
}

/**
 * Reads whether every display is off. A computer that never had one (a server)
 * counts as on. One whose displays have all gone does not: some monitors
 * disconnect when they power down.
 */
export function createDisplayReader(root = '/sys/class/drm'): () => boolean {
  let hadDisplay = false
  const read = (connector: string, file: string) => {
    try {
      return readFileSync(path.join(root, connector, file), 'utf8').trim()
    } catch {
      return ''
    }
  }
  return () => {
    let connectors: string[] = []
    try {
      connectors = readdirSync(root).filter((name) => /^card\d+-/.test(name))
    } catch {
      // No graphics at all.
    }
    const connected = connectors.filter((name) => read(name, 'status') === 'connected')
    if (connected.length) hadDisplay = true
    return hadDisplay && connected.every((name) => read(name, 'dpms') === 'Off')
  }
}

// --- Windows: the power manager calls back, with the display's state at once on registering. ---

const encode = (script: string) => Buffer.from(script, 'utf16le').toString('base64')

/** Suspend is 4, resume 7 or 18, and a changed setting 32787, whose value is after a GUID and a length. */
const windowsScript = () => `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class MacroTouchPower {
  delegate uint Callback(IntPtr context, uint type, IntPtr setting);
  [StructLayout(LayoutKind.Sequential)]
  struct Recipient { public Callback Callback; public IntPtr Context; }
  [DllImport("powrprof.dll")]
  static extern uint PowerSettingRegisterNotification(ref Guid setting, uint flags, ref Recipient recipient, out IntPtr handle);
  [DllImport("powrprof.dll")]
  static extern uint PowerRegisterSuspendResumeNotification(uint flags, ref Recipient recipient, out IntPtr handle);
  static readonly Callback callback = OnPower;
  static void Say(string line) { Console.Out.WriteLine(line); Console.Out.Flush(); }
  static uint OnPower(IntPtr context, uint type, IntPtr setting) {
    if (type == 4) { Say("sleep"); Thread.Sleep(1000); }
    else if (type == 7 || type == 18) Say("wake");
    else if (type == 32787) Say(Marshal.ReadByte(setting, 20) == 0 ? "display-off" : "display-on");
    return 0;
  }
  public static void Start() {
    Guid display = new Guid("6fe69556-704a-47a0-8f24-c28d936fda47");
    Recipient recipient = new Recipient();
    recipient.Callback = callback;
    IntPtr handle;
    PowerSettingRegisterNotification(ref display, 2, ref recipient, out handle);
    PowerRegisterSuspendResumeNotification(2, ref recipient, out handle);
  }
}
'@
[MacroTouchPower]::Start()
Wait-Process -Id ${process.pid}
`

// --- macOS: the workspace's notifications. Sleep waits for the observer to return. ---

const MAC_SCRIPT = `
ObjC.import('AppKit')
ObjC.import('unistd')
const say = (line) =>
  $.NSFileHandle.fileHandleWithStandardOutput.writeData($(line + '\\n').dataUsingEncoding($.NSUTF8StringEncoding))
const on = (line, wait) => ({
  types: ['void', ['id']],
  implementation: () => {
    say(line)
    if (wait) $.NSThread.sleepForTimeInterval(1)
  },
})
ObjC.registerSubclass({
  name: 'MacroTouchPower',
  methods: {
    'sleep:': on('sleep', true),
    'wake:': on('wake'),
    'displayOff:': on('display-off'),
    'displayOn:': on('display-on'),
  },
})
const observer = $.MacroTouchPower.alloc.init
const center = $.NSWorkspace.sharedWorkspace.notificationCenter
for (const [selector, name] of [
  ['sleep:', $.NSWorkspaceWillSleepNotification],
  ['wake:', $.NSWorkspaceDidWakeNotification],
  ['displayOff:', $.NSWorkspaceScreensDidSleepNotification],
  ['displayOn:', $.NSWorkspaceScreensDidWakeNotification],
])
  center.addObserverSelectorNameObject(observer, selector, name, $())
while ($.getppid() !== 1) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(5))
`
