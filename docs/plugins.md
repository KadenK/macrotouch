# Developing plugins

A plugin is an ordinary package: a `package.json` whose `macrotouch` field is the manifest, and a bundled `server.mjs` entry file. This guide builds one from scratch and installs it. For the full action, checks, settings, live-state and face reference, see [`docs/plugin-system.md`](plugin-system.md). For working code, read the built-in plugins in [`packages/plugins/core-*`](../packages/plugins); they use the same API as yours.

## Build a plugin

Create a folder and add the SDK and a bundler:

```sh
mkdir hello-package && cd hello-package
pnpm init
pnpm add -D @macrotouch/plugin-sdk esbuild typescript
```

Set up `package.json`. The manifest declares the plugin's id, label and actions; the code for them lives in the entry file:

```json
{
  "name": "macrotouch-plugin-hello-package",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "esbuild src/index.ts --bundle --format=esm --platform=node --outfile=server.mjs"
  },
  "macrotouch": {
    "id": "hello-package",
    "label": "Hello package",
    "icon": "ic:baseline-waving-hand",
    "apiVersion": 1,
    "server": "server.mjs",
    "actions": {
      "hello": { "description": "Log a greeting on the action server" }
    }
  }
}
```

Write the action, `src/actions/hello.ts`:

```ts
import { ActionType, defineAction } from '@macrotouch/plugin-sdk'

export default defineAction({
  id: 'hello',
  label: 'Say hello',
  icon: 'ic:baseline-chat',
  settings: [{ key: 'name', label: 'Name', type: ActionType.String }],
  execute: (parameters, ctx) => {
    const name = String(parameters?.name ?? '').trim() || 'world'
    ctx.log.log(`Hello, ${name}!`)
  },
})
```

And the entry file, `src/index.ts`, which default-exports the plugin module:

```ts
import { definePlugin } from '@macrotouch/plugin-sdk'
import hello from './actions/hello'

export default definePlugin({ actions: [hello] })
```

The SDK's types need `"moduleResolution": "Bundler"` in your `tsconfig.json`. Then build:

```sh
pnpm build
```

`pnpm build` bundles the source, and the SDK with it, into `server.mjs`. The package that MacroTouch loads must contain these files at its root:

```text
package.json
server.mjs
```

For stateful actions (a toggle that shows On or Off, a value that refreshes while a screen is open), see `states` in [`plugin-system.md`](plugin-system.md), or `packages/plugins/core-media` for a worked example with live state.

## Organize the source

Lay out `src/` like this, adding a folder only once the plugin has something to put in it:

```text
src/
  index.ts         the server entry: definePlugin with the actions
  actions/         one file per action, named after its id
  utils/           helpers the actions or faces share
  ui.ts            the UI entry: imports the elements below
  faces/           one file per face, a custom element
  settings/        one file per control of your own for the macro editor, for an action or a face
  layouts/         one file per layout of your own for an action's settings
```

`faces/`, `settings/` and `layouts/` run in the browser and `actions/` runs in Node, so a helper that both use can't import from Node. Most plugins need none of the three: MacroTouch has controls and layouts for the usual settings, and draws the form for the plugin's own settings (an address, an API key) from the manifest.

A plugin with any of them has a second bundle. Each of those files registers its element with `customElements.define`, and `src/ui.ts` imports them:

```ts
import './faces/counter'
import './settings/digits'
```

Declare `"ui": "ui.mjs"`, and any `faces`, in the manifest, and build both files:

```json
"scripts": {
  "build": "pnpm build:server && pnpm build:ui",
  "build:server": "esbuild src/index.ts --bundle --format=esm --platform=node --outfile=server.mjs",
  "build:ui": "esbuild src/ui.ts --bundle --format=esm --outfile=ui.mjs"
}
```

See [Faces](plugin-system.md#faces) and [Your own controls and layouts](plugin-system.md#your-own-controls-and-layouts) for writing the elements. This layout is a convention: MacroTouch only loads the bundled files. The built-in plugins follow it too, without `src/` since they are bundled with the app.

## Install it

Copy the package directory, including the generated `server.mjs`, into the plugins directory under MacroTouch's data directory:

```text
<data dir>/plugins/hello-package/
  package.json
  server.mjs
```

The default data directory is `~/.macroTouch` on every platform. If `XDG_DATA_HOME` is set, MacroTouch uses that directory; if `MACROTOUCH_DATA_DIR` is set, it takes precedence over both.

If MacroTouch was started with `MACROTOUCH_DATA_DIR`, use that directory instead. Do not copy `node_modules`; the entry file is bundled so the installed package has no runtime dependency on your build directory.

Restart MacroTouch after copying the package. On a paired phone, open the action picker, find the **Hello package** group, and add **Say hello** to a macro. The action runs on the computer's Action Server, not on the phone.

## If the package does not load

Start MacroTouch from a terminal and leave that terminal open while restarting it. The Action Server's stdout and stderr are forwarded with an `[action-server]` prefix. For a direct diagnostic run, start the Action Server from a MacroTouch checkout (after `pnpm build`) with the same data directory:

```sh
MACROTOUCH_DATA_DIR="<data dir>" pnpm start:action
```

On PowerShell, use:

```powershell
$env:MACROTOUCH_DATA_DIR = '<data dir>'
pnpm start:action
```

Read the first plugin error after startup. A package that fails validation is rejected before its code runs. A package with a valid manifest but a broken `server.mjs` is shown as a plugin error; the import error in the Action Server output identifies the source line or missing export. If the desktop app was launched from a shortcut, its Action Server output is not visible in that shortcut; launch it from a terminal for this diagnostic.

## Rejection reasons

The master and every Action Server validate the package. A package is rejected when any of these is true:

- The package is empty, is not an object, or has no root `package.json`.
- It has more than 500 files or is larger than 20 MiB.
- A path is absolute, contains `..`, `.`, empty segments, backslashes, a NUL, or is longer than 512 characters.
- Two paths differ only by case, or a path uses the reserved `.sha256` filename.
- A file is not valid base64.
- `package.json` is invalid JSON, or `name`, `version`, or `macrotouch` is missing.
- The manifest has an invalid plugin id, label, API version, platform, setting, check, or action declaration. Plugin ids use lowercase letters, digits, and hyphens, and may not start with `core-`.
- The declared server entry is missing, unsafe, or not included in the package. If a UI entry is declared, it must also be present and use a safe relative path.
- The server entry cannot be imported, does not default-export a module, or its module does not export an `actions` array. These appear as a plugin error after package validation.
- A declared face is malformed, or a package hash does not match its contents.
- Another loaded plugin already uses the same id.

The package limits are deliberate: bundle dependencies into `server.mjs` rather than shipping `node_modules`.

## API limits today

The plugin API is still experimental. MacroTouch does not promise a versioned API compatibility guarantee yet: `apiVersion: 1` identifies the current contract, but future releases may require source changes. Plugins are not sandboxed. A package runs with the same operating-system privileges as the Action Server and can execute commands, read files, access the network, and affect the computer. Install only packages you trust.

For the complete action, checks, settings, live-state, and face reference, see [`docs/plugin-system.md`](plugin-system.md).
