'use strict'

const {
  app,
  BrowserWindow,
  shell,
  ipcMain,
  screen,
  nativeImage,
  dialog,
  net,
  Tray,
  Menu,
  session,
} = require('electron')
const { spawn } = require('child_process')
const fs = require('fs')
const http = require('http')
const path = require('path')
const WebSocket = require('ws')
const { createUpdater, findInstall } = require('./updater.cjs')

const appIconPath = path.join(__dirname, '..', 'assets', 'macrotouch-logo.png')
const appIcon = nativeImage.createFromPath(appIconPath)

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (app.isReady()) {
      showWindow()
    }
  })
}

// Keep global references to prevent garbage collection
let mainWindow = null
let macroPadWindow = null
let tray = null
let trayStatus = 'Starting…'
let trayMenuShown = null
let trayRefreshTimer = null
// Only in an installed app, so not in development.
let updater = null
// The last thing to do before the app is gone.
let afterQuit = null
// Settings for this desktop app only, so unlike the master's they are known before
// the master starts and do not sync to other devices.
const DESKTOP_SETTINGS_DEFAULTS = {
  trayEnabled: true,
  minimizeOnClose: true,
  startOnBoot: false,
  checkForUpdates: true,
}
const desktopSettingsPath = () => path.join(app.getPath('userData'), 'desktop-settings.json')
let desktopSettings = { ...DESKTOP_SETTINGS_DEFAULTS }

function loadDesktopSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(desktopSettingsPath(), 'utf8'))
    desktopSettings = { ...DESKTOP_SETTINGS_DEFAULTS, ...saved }
  } catch {
    // Missing or unreadable; keep the defaults.
  }
}

function updateDesktopSettings(patch) {
  desktopSettings = { ...desktopSettings, ...patch }
  try {
    fs.writeFileSync(desktopSettingsPath(), JSON.stringify(desktopSettings, null, 2))
  } catch (err) {
    console.error('Failed to save desktop settings:', err)
  }
  if (desktopSettings.trayEnabled) createTray()
  else destroyTray()
  if ('startOnBoot' in patch) applyStartOnBoot(desktopSettings.startOnBoot)
  return desktopSettings
}

// Flag the OS passes when it launches us at login, so we can start in the tray.
const BOOT_FLAG = '--hidden'
const linuxAutostartPath = () =>
  path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart', 'macrotouch.desktop')

/** Command that relaunches this app: the AppImage if there is one, else the binary. */
function launchCommand() {
  const exe = (process.platform === 'linux' && process.env.APPIMAGE) || process.execPath
  if (app.isPackaged) return [exe]
  // Unpackaged (dev). Windows stores args as one string, so quote the path there.
  return [exe, process.platform === 'win32' ? `"${app.getAppPath()}"` : app.getAppPath()]
}

/** Registers or removes the login item. Electron has no Linux support, so write the XDG entry. */
function applyStartOnBoot(enabled) {
  try {
    if (process.platform === 'linux') {
      const file = linuxAutostartPath()
      if (!enabled) return fs.rmSync(file, { force: true })
      const quote = (arg) => `"${arg.replace(/(["\\$`])/g, '\\$1')}"`
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(
        file,
        [
          '[Desktop Entry]',
          'Type=Application',
          'Name=MacroTouch',
          `Exec=${[...launchCommand(), BOOT_FLAG].map(quote).join(' ')}`,
          'X-GNOME-Autostart-enabled=true',
          '',
        ].join('\n'),
      )
    } else {
      const [exe, ...args] = launchCommand()
      app.setLoginItemSettings({ openAtLogin: enabled, path: exe, args: [...args, BOOT_FLAG] })
    }
  } catch (err) {
    console.error('Failed to update start on boot:', err)
  }
}

/** Whether the OS has the login item, so a removed/moved entry shows as off. */
function startOnBootRegistered() {
  if (process.platform === 'linux') return fs.existsSync(linuxAutostartPath())
  // Windows matches the entry by path and args, so pass the ones we registered.
  const [exe, ...args] = launchCommand()
  return app.getLoginItemSettings({ path: exe, args: [...args, BOOT_FLAG] }).openAtLogin
}

/** Whether the OS launched us at login. macOS 13+ ignores our args, so ask it instead. */
function startedAtLogin() {
  return (
    process.argv.includes(BOOT_FLAG) || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin)
  )
}

// Where the master server lives. Mirrors DEFAULT_MASTER in packages/shared/websocket.ts
// (this file cannot import TypeScript); change both together. Pointing the app at
// a remote master later starts here.
const MASTER = {
  host: '127.0.0.1',
  httpPort: Number(process.env.MACROTOUCH_HTTP_PORT || 4321),
  wsPort: Number(process.env.WS_PORT || 4322),
}
const MASTER_URL = `http://${MASTER.host}:${MASTER.httpPort}`
// Without the port when that is 80, as the pages' own addresses are.
const MASTER_ORIGIN = new URL(MASTER_URL).origin

// Set only when this app started the master, so only then does it stop it on quit.
let masterProcess = null
let quitting = false

function isDevelopmentMode() {
  const envIsDev = process.env.NODE_ENV !== 'production'
  const appIsPackaged = app.isPackaged
  return envIsDev && !appIsPackaged
}

function isMasterRunning() {
  return new Promise((resolve) => {
    const req = http.get({ host: MASTER.host, port: MASTER.httpPort, path: '/api/health', timeout: 1000 }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(false))
  })
}

async function waitForMaster(timeout = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await isMasterRunning()) return
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`Master server did not start on ${MASTER.host}:${MASTER.httpPort} in ${timeout}ms`)
}

const appRoot = () => (app.isPackaged ? app.getAppPath() : path.join(__dirname, '..', '..'))
const masterEntry = () => path.join(appRoot(), '.out', 'master', 'index.mjs')

async function ensureMaster() {
  if (await isMasterRunning()) {
    console.log(`Using master server already running at ${MASTER_URL}`)
    return
  }

  const entry = masterEntry()
  if (!fs.existsSync(entry)) {
    throw new Error(`Master server bundle not found at ${entry}; run "pnpm build:master"`)
  }

  console.log(`Starting master server from ${entry}`)
  // Detached so the master is its own process, not tied to this window's lifetime.
  masterProcess = spawn(process.execPath, [entry], {
    cwd: appRoot(),
    stdio: 'ignore',
    detached: true,
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      MACROTOUCH_STATIC_DIR: path.join(appRoot(), '.out', 'output', 'public'),
    },
  })
  masterProcess.unref()
  masterProcess.on('error', (err) => console.error('Master server failed to start:', err))
  masterProcess.on('exit', (code, signal) => {
    console.log(`Master server exited: code=${code} signal=${signal}`)
    masterProcess = null
  })

  await waitForMaster()
}

/** Asks the master to shut down over the websocket; falls back to killing it. */
async function stopMaster() {
  const child = masterProcess
  if (!child) return
  const cookie = await deviceCookie().catch(() => undefined)
  if (!cookie) {
    try {
      child.kill('SIGTERM')
    } catch {
      /* Already gone. */
    }
    return
  }

  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM')
      } catch {
        /* Already gone. */
      }
      resolve()
    }, 5000)

    try {
      const socket = new WebSocket(`ws://${MASTER.host}:${MASTER.wsPort}`, {
        headers: { Cookie: `mt_device=${cookie}` },
      })
      socket.on('open', () => {
        // Keep this version in sync with packages/shared/protocol/version.ts.
        socket.send(JSON.stringify({ type: 'hello', protocolVersion: 4, role: 'editor' }))
        socket.send(JSON.stringify({ type: 'quit' }))
      })
      socket.on('error', () => {})
      child.once('exit', done)
    } catch (err) {
      console.error('Failed to ask the master to quit:', err)
      try {
        child.kill('SIGTERM')
      } catch {
        /* Already gone. */
      }
      done()
    }
  })
}

const appUrl = (route) => `${MASTER_URL}${route}`

async function deviceCookie() {
  const cookies = await session.defaultSession.cookies.get({ url: appUrl('/'), name: 'mt_device' })
  return cookies[0]?.value
}

/** Mirrors resolveDataRoot in src/action-server/data-root.ts (this file cannot import TypeScript); change both together. */
function dataRoot() {
  const { MACROTOUCH_DATA_DIR, XDG_DATA_HOME } = process.env
  if (MACROTOUCH_DATA_DIR) return MACROTOUCH_DATA_DIR
  if (!XDG_DATA_HOME) return path.join(app.getPath('home'), '.macroTouch')
  const own = path.join(XDG_DATA_HOME, 'macrotouch')
  const old = ['node-id', 'devices.json', 'action-server.json'].some((file) =>
    fs.existsSync(path.join(XDG_DATA_HOME, file)),
  )
  return old && !fs.existsSync(own) ? XDG_DATA_HOME : own
}

async function startRoute() {
  try {
    const cookie = await deviceCookie()
    const state = await new Promise((resolve, reject) => {
      const req = http.get(
        `${MASTER_URL}/api/session`,
        {
          headers: cookie ? { Cookie: `mt_device=${cookie}` } : {},
          timeout: 1000,
        },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (body += chunk))
          res.on('end', () => {
            try {
              if (res.statusCode !== 200) throw new Error(`Session request returned ${res.statusCode}`)
              resolve(JSON.parse(body))
            } catch (err) {
              reject(err)
            }
          })
          res.on('error', reject)
        },
      )
      req.on('timeout', () => req.destroy())
      req.on('error', reject)
    })
    if (state.device) return '/editor'
    if (state.claimOpen) {
      const { setupCode } = JSON.parse(fs.readFileSync(path.join(dataRoot(), 'bootstrap.json'), 'utf8'))
      if (typeof setupCode === 'string' && setupCode) return `/#setup=${encodeURIComponent(setupCode)}`
    }
  } catch (err) {
    console.error('Could not determine startup session:', err)
  }
  return '/'
}

/** Keeps a window on the master's own pages. Links to anywhere else open in the default browser. */
function containNavigation(win) {
  const openOutside = (url) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (URL.parse(url)?.origin === MASTER_ORIGIN) return
    event.preventDefault()
    openOutside(url)
  })
}

/** Registers a handler that only the editor window's own page may call. */
function handleFromEditor(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (URL.parse(event.senderFrame?.url ?? '')?.origin !== MASTER_ORIGIN) throw new Error('Not allowed')
    return handler(...args)
  })
}

/** Brings the window to the front on the given route, creating it if needed. */
function showWindow(route) {
  if (!mainWindow) {
    createWindow(route)
    return
  }
  if (route) mainWindow.loadURL(appUrl(route))
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

// Main window size on first launch, before there is a saved one.
const DEFAULT_WINDOW_SIZE = { width: 1280, height: 860 }
const MIN_WINDOW_SIZE = { width: 800, height: 600 }
const windowStatePath = () => path.join(app.getPath('userData'), 'window-state.json')

/** The last saved main window bounds, or the default size centred on the primary display. */
function loadWindowState() {
  try {
    const saved = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'))
    const width = Math.max(MIN_WINDOW_SIZE.width, Number(saved.width) || 0)
    const height = Math.max(MIN_WINDOW_SIZE.height, Number(saved.height) || 0)
    const state = { width, height, isMaximized: !!saved.isMaximized }
    // Keep the position only if it still lands on a connected display.
    if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      const area = screen.getDisplayMatching({ x: saved.x, y: saved.y, width, height }).workArea
      const visible =
        saved.x < area.x + area.width &&
        saved.x + width > area.x &&
        saved.y < area.y + area.height &&
        saved.y + height > area.y
      if (visible) Object.assign(state, { x: saved.x, y: saved.y })
    }
    return state
  } catch {
    // No saved state yet; fit the default to the screen.
    const { workArea } = screen.getPrimaryDisplay()
    return {
      width: Math.min(DEFAULT_WINDOW_SIZE.width, workArea.width),
      height: Math.min(DEFAULT_WINDOW_SIZE.height, workArea.height),
      isMaximized: false,
    }
  }
}

function saveWindowState(win) {
  try {
    // Normal bounds, so a maximized window restores to the size it had before.
    const bounds = win.getNormalBounds()
    fs.writeFileSync(windowStatePath(), JSON.stringify({ ...bounds, isMaximized: win.isMaximized() }, null, 2))
  } catch (err) {
    console.error('Failed to save window state:', err)
  }
}

function createWindow(route = '/editor', { show = true } = {}) {
  const windowState = loadWindowState()

  mainWindow = new BrowserWindow({
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    icon: appIcon,
    show,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  if (mainWindow && mainWindow.setIcon) {
    mainWindow.setIcon(appIcon)
  }

  // maximize() also shows the window, so a hidden (boot-to-tray) one waits to be shown.
  if (windowState.isMaximized) {
    if (show) mainWindow.maximize()
    else mainWindow.once('show', () => mainWindow.maximize())
  }
  mainWindow.on('close', () => saveWindowState(mainWindow))

  const isDev = isDevelopmentMode()
  console.log('Electron startup mode:', { isDev, NODE_ENV: process.env.NODE_ENV, isPackaged: app.isPackaged })

  // In development this is the Nuxt dev server
  mainWindow.loadURL(appUrl(route))
  if (isDev) {
    mainWindow.webContents.openDevTools()
  }

  containNavigation(mainWindow)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/**
 * Shows the MacroPad, which is the page a phone gets, in a window that can stay next to the editor. `desktop=1` keeps
 * the page from going fullscreen. It needs no preload script: the page uses nothing but its websocket.
 */
function openMacroPad() {
  if (!macroPadWindow) {
    macroPadWindow = new BrowserWindow({
      title: 'MacroTouch MacroPad',
      icon: appIcon,
      width: 600,
      height: 480,
      minWidth: 320,
      minHeight: 240,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    macroPadWindow.on('closed', () => (macroPadWindow = null))
    // The page has a title of its own, which would replace the window's.
    macroPadWindow.on('page-title-updated', (event) => event.preventDefault())
    containNavigation(macroPadWindow)
    macroPadWindow.loadURL(appUrl('/remote?desktop=1'))
  }
  if (macroPadWindow.isMinimized()) macroPadWindow.restore()
  macroPadWindow.show()
  macroPadWindow.focus()
}

/** The disabled first line of the tray menu. */
async function readMasterStatus() {
  const cookie = await deviceCookie().catch(() => undefined)
  if (!cookie) return (await isMasterRunning()) ? 'Running' : 'Server not running'
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: MASTER.host,
        port: MASTER.httpPort,
        path: '/api/ip',
        timeout: 1000,
        headers: { Cookie: `mt_device=${cookie}` },
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve('Running')
          try {
            const [primary] = JSON.parse(body)
            resolve(primary ? `Running at ${primary.ip}:${MASTER.httpPort}` : 'Running (no network found)')
          } catch {
            resolve('Running')
          }
        })
      },
    )
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve('Server not running'))
  })
}

function setTrayMenu(status = trayStatus) {
  trayStatus = status
  const update = updater?.view()
  const newVersion = update?.notice ? update.latest.version : null
  // Linux only picks up label changes when the whole menu is set again, so rebuild
  // only when something changes to avoid flicker while the menu is open.
  const shown = JSON.stringify([status, newVersion])
  if (!tray || shown === trayMenuShown) return
  trayMenuShown = shown
  tray.setToolTip(`MacroTouch: ${status}`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status, enabled: false },
      ...(newVersion ? [{ label: `Update to ${newVersion}…`, click: () => showWindow('/editor?update') }] : []),
      { type: 'separator' },
      { label: 'Open Editor', click: () => showWindow('/editor') },
      { label: 'Connect a Device', click: () => showWindow('/editor/devices?pair') },
      { type: 'separator' },
      { label: 'Quit MacroTouch', click: () => app.quit() },
    ]),
  )
}

function createTray() {
  if (tray) return
  // Tray icons are drawn small; Linux panels are a bit larger than the others.
  const size = process.platform === 'linux' ? 22 : 16
  tray = new Tray(appIcon.resize({ width: size, height: size }))
  setTrayMenu()

  // macOS and Linux open the menu on click; Windows only does on right-click.
  if (process.platform === 'win32') {
    tray.on('click', () => tray.popUpContextMenu())
  }

  readMasterStatus().then(setTrayMenu)
  trayRefreshTimer = setInterval(() => readMasterStatus().then(setTrayMenu), 5000)
  trayRefreshTimer.unref()
}

function destroyTray() {
  clearInterval(trayRefreshTimer)
  tray?.destroy()
  tray = null
  trayMenuShown = null
}

/** Checks for new versions, and shows what it finds in the editor and the tray menu. */
function startUpdater() {
  if (!app.isPackaged) return
  updater = createUpdater({
    version: app.getVersion(),
    // An app for Intel that runs on Apple silicon is replaced by the right one.
    install: findInstall({ arch: app.runningUnderARM64Translation ? 'arm64' : process.arch }),
    masterCommand: `${process.execPath} ${masterEntry()}`,
    folder: path.join(app.getPath('userData'), 'updates'),
    automatic: () => desktopSettings.checkForUpdates,
    onChange: (view) => {
      mainWindow?.webContents.send('update:changed', view)
      setTrayMenu()
    },
    quitThen: (last) => {
      afterQuit = last
      app.quit()
    },
    // Unlike Node's, it uses the system's proxy.
    fetch: (url, options) => net.fetch(url, options),
    releasesUrl: process.env.MACROTOUCH_RELEASES_URL,
  })
  if (process.argv.includes('--update-failed')) updater.reportFailure()
  updater.start()
}

app.whenReady().then(async () => {
  // Chromium writes cookies to disk lazily, so a killed process (Ctrl+C under
  // `pnpm dev:electron`, a crash, a shutdown) would lose the device cookie and
  // this computer would have to pair again. Write it out as soon as it changes.
  session.defaultSession.cookies.on('changed', (_event, cookie) => {
    if (cookie.name === 'mt_device') session.defaultSession.cookies.flushStore().catch(() => {})
  })

  if (process.platform === 'win32') {
    app.setAppUserModelId('com.macrotouch.app')
  }

  if (process.platform === 'darwin' && app.dock) {
    app.dock.setIcon(appIcon)
  }

  loadDesktopSettings()
  desktopSettings.startOnBoot = startOnBootRegistered()
  // Before the master starts, so the tray still shows when it fails to.
  if (desktopSettings.trayEnabled) createTray()

  try {
    await ensureMaster()
  } catch (err) {
    console.error('Failed to start master server:', err)
  }
  readMasterStatus().then(setTrayMenu)

  // Started by the OS at login: stay in the tray (only if there is one to reach us by).
  createWindow(await startRoute(), { show: !(startedAtLogin() && desktopSettings.trayEnabled) })

  // IPC handlers. Everything else goes to the master over the websocket.
  handleFromEditor('settings:getDesktop', () => desktopSettings)
  handleFromEditor('settings:updateDesktop', (patch) => {
    const allowed = Object.keys(DESKTOP_SETTINGS_DEFAULTS)
    const clean = Object.fromEntries(
      Object.entries(patch ?? {}).filter(([key, value]) => allowed.includes(key) && typeof value === 'boolean'),
    )
    return updateDesktopSettings(clean)
  })

  handleFromEditor('window:openMacroPad', () => openMacroPad())

  handleFromEditor('update:get', () => updater?.view() ?? null)
  handleFromEditor('update:check', () => updater?.check({ asked: true }))
  // Not waited for: the page follows it through `update:changed`.
  handleFromEditor('update:install', () => void updater?.update())
  handleFromEditor('update:cancel', () => updater?.cancel())
  handleFromEditor('update:skip', () => updater?.skip())
  handleFromEditor('update:later', () => updater?.later())
  startUpdater()

  app.on('activate', () => {
    // On macOS, show or re-create the window when the dock icon is clicked
    showWindow()
  })

  handleFromEditor('dialog:selectExecutable', async () => {
    const platform = process.platform
    let defaultPath
    let filters

    if (platform === 'darwin') {
      defaultPath = '/Applications'
      filters = [{ name: 'Applications', extensions: ['app'] }]
    } else if (platform === 'win32') {
      defaultPath = process.env.SystemRoot || 'C:\\Windows'
      filters = [{ name: 'Executables', extensions: ['exe', 'bat', 'cmd', 'com'] }]
    } else {
      // Linux and others
      defaultPath = '/usr/bin'
      filters = [{ name: 'Executables', extensions: ['exe', 'sh', 'desktop'] }]
    }

    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Select executable or application',
      defaultPath,
      properties: ['openFile'],
      filters,
    })

    if (canceled || !filePaths || filePaths.length === 0) {
      return null
    }

    return filePaths[0]
  })

  // On Windows and Linux a dialog can't offer files and folders at once, so the editor has a button for each.
  handleFromEditor('dialog:selectPath', async (kind) => {
    const { filePaths } = await dialog.showOpenDialog(
      kind === 'folder'
        ? { title: 'Select folder', properties: ['openDirectory'] }
        : { title: 'Select file', properties: ['openFile'] },
    )
    return filePaths[0] ?? null
  })
})

app.on('window-all-closed', () => {
  // The window is destroyed rather than hidden, so in the background only this
  // process (with its tray) and the servers keep running. Without a tray there
  // would be no way back to the window or to quit. macOS keeps running anyway.
  if (process.platform !== 'darwin' && !(tray && desktopSettings.minimizeOnClose)) {
    app.quit()
  }
})

app.on('will-quit', () => {
  // Windows can leave a ghost icon behind otherwise.
  destroyTray()
  afterQuit?.()
})

app.on('before-quit', (event) => {
  if (quitting || !masterProcess) return
  // Hold the quit until the master has been asked to stop.
  event.preventDefault()
  quitting = true
  stopMaster().finally(() => app.quit())
})

process.on('SIGINT', () => app.quit())
process.on('SIGTERM', () => app.quit())
