'use strict'

const { contextBridge, ipcRenderer } = require('electron')

// What the editor can do in the desktop app but not in a browser. All else goes through the master.
contextBridge.exposeInMainWorld('electronAPI', {
  selectExecutable: async () => {
    return ipcRenderer.invoke('dialog:selectExecutable')
  },
  // `kind`: 'file' or 'folder'
  selectPath: (kind) => ipcRenderer.invoke('dialog:selectPath', kind),
  openMacroPad: () => ipcRenderer.invoke('window:openMacroPad'),
  // Settings for the desktop app itself (tray icon, close behaviour)
  getDesktopSettings: () => ipcRenderer.invoke('settings:getDesktop'),
  updateDesktopSettings: (patch) => ipcRenderer.invoke('settings:updateDesktop', patch),
  // New versions of the app, see updater.cjs
  getUpdate: () => ipcRenderer.invoke('update:get'),
  onUpdateChange: (listener) => {
    ipcRenderer.on('update:changed', (_event, update) => listener(update))
  },
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  cancelUpdate: () => ipcRenderer.invoke('update:cancel'),
  skipUpdate: () => ipcRenderer.invoke('update:skip'),
  postponeUpdate: () => ipcRenderer.invoke('update:later'),
})
