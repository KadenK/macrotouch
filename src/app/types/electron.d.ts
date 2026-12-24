/** What `src/electron/preload.cjs` gives the pages of the desktop app's main window. Absent in a browser. */
export interface DesktopSettings {
  trayEnabled: boolean
  minimizeOnClose: boolean
  startOnBoot: boolean
}

export interface ElectronAPI {
  /** Null when the user cancels. */
  selectExecutable(): Promise<string | null>
  selectPath(kind: 'file' | 'folder'): Promise<string | null>
  openMacroPad(): Promise<void>
  getDesktopSettings(): Promise<DesktopSettings>
  updateDesktopSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}
