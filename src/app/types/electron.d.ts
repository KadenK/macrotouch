/** What `src/electron/preload.cjs` gives the pages of the desktop app's main window. Absent in a browser. */
export interface DesktopSettings {
  trayEnabled: boolean
  minimizeOnClose: boolean
  startOnBoot: boolean
  checkForUpdates: boolean
}

export interface Release {
  version: string
  date: string
  /** Markdown, from GitHub. */
  notes: string
  url: string
}

/** `view()` in `src/electron/updater.cjs`. */
export interface AppUpdate {
  /** The version that is running. */
  current: string
  status: 'idle' | 'downloading' | 'installing' | 'restarting'
  /** Of the download, in percent. */
  progress: number
  /** Why the last check or update failed, or empty. */
  error: string
  /** When it last heard from GitHub, or 0. */
  checkedAt: number
  /** Whether the app can replace itself. Otherwise the person has to download the new version. */
  canInstall: boolean
  /** The newest version, with every release since the running one, newest first. */
  latest?: { version: string; url: string; releases: Release[] }
  /** Whether to point it out: it was neither skipped nor put off. */
  notice: boolean
}

export interface ElectronAPI {
  /** Null when the user cancels. */
  selectExecutable(): Promise<string | null>
  selectPath(kind: 'file' | 'folder'): Promise<string | null>
  openMacroPad(): Promise<void>
  getDesktopSettings(): Promise<DesktopSettings>
  updateDesktopSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>
  /** Null when the app isn't an installed one. */
  getUpdate(): Promise<AppUpdate | null>
  onUpdateChange(listener: (update: AppUpdate) => void): void
  checkForUpdate(): Promise<AppUpdate>
  installUpdate(): Promise<void>
  cancelUpdate(): Promise<void>
  skipUpdate(): Promise<void>
  postponeUpdate(): Promise<void>
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}
