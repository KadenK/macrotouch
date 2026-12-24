# The desktop app

A window around the web pages, which starts the master if none is running. Start with the [general instructions](../../AGENTS.md).

- **Keep it thin.** What isn't about windows, the tray or this computer's file dialogs belongs in the master or the web app, which also run without Electron.
- **Keep the window locked down:** `contextIsolation` and `sandbox` on, `nodeIntegration` off, and links to other sites opened in the browser.
- **Register calls from the page** with `handleFromEditor`, which checks who is asking. Expose each one by name in `preload.cjs`, never `ipcRenderer` itself.
- **These files aren't built or type-checked.** They are plain CommonJS and can't import the TypeScript in `packages/shared`. That is why `main.cjs` has its own copy of the protocol version, which has to match.
- `pnpm electron:preview` runs it, but with the person's own data and ports. Ask before you do.
