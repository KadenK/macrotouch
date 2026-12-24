# MacroTouch

MacroTouch is a desktop-first macro pad for touch devices. It runs as a Nuxt 4 + Electron host on your computer, lets you define custom screens and actions, and exposes the current layout to a phone or tablet on the local network.

The usual flow is simple: connect a device over LAN, create one or more screens, and use the touch surface to trigger macros in a fullscreen runtime.

## Highlights

- Build multi-screen macro layouts.
- Pair a phone or tablet over LAN with a URL or QR code, over HTTPS.
- Export everything to one file, and restore it.
- Tune default screen size, colors, and swipe navigation.
- Run a fullscreen, touch-friendly runtime.
- Persist state through the websocket sync layer.
- Package the app for desktop distribution with Electron.

## How It Works

The Nuxt app provides the editor, pairing page, settings, and runtime screen. A local websocket server keeps macro state synchronized and handles macro trigger messages, while Electron packages the same app into a desktop shell.

## Run Locally

Install dependencies with [pnpm](https://pnpm.io) (the repo is pinned to it through `packageManager`):

```bash
pnpm install
```

Start the Nuxt dev server (UI, with hot reload) and the master server together:

```bash
pnpm dev
```

If you want the desktop shell during development, run the Electron dev workflow instead:

```bash
pnpm dev:electron
```

The master server is on `4321` and its websocket on `4322`, as in the packaged app. In dev it passes the pages on from Nuxt's own dev server, which only this computer can reach, on `4323`.

## Secure Connections

Phones, tablets and other computers connect over HTTPS. Each install makes its own certificate authority (`tls.json` in the data folder), so there is nothing to set up, but browsers don't know it:

- The first time, a device that opens the `http://` address or scans the QR code gets a page that explains the browser's warning, or how to install the certificate to be rid of it. Until it is installed, a browser may ask again from time to time.
- An iPhone or iPad needs the certificate installed: Safari refuses websockets to a certificate that was only accepted.
- The authority can only vouch for private addresses and `.local` names, never for websites.
- **Settings → Connection → Allow unencrypted connections** lets devices that can't do either use plain HTTP.

Port `4321` answers both HTTP and HTTPS, with the websocket at `/ws` for HTTPS pages, and `4322` both `ws` and `wss`. Unless the setting above is on, other devices get nothing over plain HTTP but the page that leads to HTTPS, and no websocket. This computer itself may always use it, as the desktop app does. Behind a reverse proxy that adds its own certificate, forward `4321` with websocket upgrades and set `X-Forwarded-Proto`.

The command from **Devices → Action servers** connects over `wss` and checks the master against `--fingerprint`.

## Backups

**Settings → Backup** exports one JSON file with the screens, macros, settings, installed plugins and custom images. Plugin secrets, paired devices and the certificate are left out.

Restoring replaces the screens, macros and settings, and installs the backup's plugins; other installed plugins stay. What was there before is kept in `backups` in the data folder, for the last five restores.

## Scripts

- `pnpm dev` - start the Nuxt dev server and the master server.
- `pnpm dev:electron` - start both and launch Electron against the dev server.
- `pnpm build` - generate the web apps and bundle the master server (`.out/master/`).
- `pnpm build:master` - bundle only the master server.
- `pnpm build:action` - bundle the action server (`.out/action/`).
- `pnpm start:master` - run the bundled master server on its own.
- `pnpm start:action` - run the bundled action server on its own.
- `pnpm generate` - generate the static web apps into `.out/output/public`.
- `pnpm preview` - preview the production Nuxt build locally.
- `pnpm electron:preview` - build the app and open it in Electron.
- `pnpm dist` - build and package the desktop application.
- `pnpm typecheck:protocol` - typecheck `packages/` and the servers with no Nuxt context.
- `pnpm build:sdk` - build the plugin SDK (`packages/plugin-sdk/dist/`).

## Power States

A remote can follow a computer and turn its screen off when that computer sleeps or turns its own display off. See [`docs/power-states.md`](docs/power-states.md), which also covers kiosk displays and writing your own client.

## Desktop Packaging

`pnpm dist` uses `electron-builder` and writes artifacts to `.out/electron/`.

On Linux, packaging may require a local native toolchain because `electron-builder` rebuilds native dependencies such as `@parcel/watcher`. Install the build tools your distro expects before packaging.

- Fedora:

	```bash
	sudo dnf install gcc-c++ make python3 rpm-build
	```

- Ubuntu or Debian:

	```bash
	sudo apt update
	sudo apt install build-essential python3 make rpm
	```

If packaging still fails, confirm that the local Nuxt and Electron runtime can start without relying on a globally installed `node` or `npx`. Other Linux distributions may need equivalent packages from their own repositories.

## Project Structure

Application code is in `src/`, workspace packages in `packages/`, and every generated file in `.out/` (gitignored).

- `src/app/` - the Nuxt UI: `pages/` (home, connect, settings, runtime screens), `components/`, and `stores/` (Pinia state for macros, screens, and settings).
- `src/master-server/` - the standalone master server: websocket gateway, state store and file, and static web server; it starts the action server.
- `src/action-server/` - the process that connects to the master over websocket and runs macro actions.
- `src/electron/` - Electron main and preload entry points. Electron starts the master server if it is not already running.
- `src/assets/` - the logo and the Electron app icon.
- `packages/shared/` - protocol, domain types (`types/`), and platform helpers used by every process. Private.
- `packages/plugin-sdk/` - `@macrotouch/plugin-sdk`, the published package for plugin authors.
- `packages/plugins/` - the built-in plugins (`core-keyboard`, `core-media`, `core-system`), which double as examples; see [`docs/plugins.md`](docs/plugins.md).
- `.out/` - build output: `nuxt/` (Nuxt build dir), `output/` (generated web apps), `master/` and `action/` (server bundles), and `electron/` (packaged apps).

## License

Copyright (C) 2026 The MacroTouch contributors

MacroTouch is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE) for the full text.

Custom macro images use `sharp`, a native module whose binaries are per-platform optional packages (`@img/sharp-*`) that pnpm installs only for the machine running `pnpm install`. Cross-building Windows from Linux (`pnpm dist:wine`) needs the Windows ones first: add `supportedArchitectures: { os: [current, win32], cpu: [current, x64] }` to `pnpm-workspace.yaml` and run `pnpm install --force`. Remove it and reinstall afterwards to restore the host's own binaries. Packaging for the machine you are on needs nothing extra.

The Linux packages leave the native `sharp` out and use its WebAssembly build (`@img/sharp-wasm32`, keep it at `sharp`'s version): Electron on Linux loads the system's GLib, which [crashes the native one](https://sharp.pixelplumbing.com/install#electron-and-linux). An unpackaged `electron .` with the built server (`pnpm electron:preview`) still has the native one, so custom images crash it there.
