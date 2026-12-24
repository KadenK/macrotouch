# Developing plugins

A plugin is an ordinary package: a `package.json` whose `macrotouch` field is the manifest, and a bundled `server.mjs` entry file. This guide builds one from scratch and installs it. For the full action, checks, settings, live-state and face reference, see the [plugin reference](plugin-system.md). For working code, copy one of the [examples](../examples/README.md), or read the built-in plugins in [`packages/plugins`](../packages/plugins); they use the same API as yours.

## Build a plugin

Create a folder and add the SDK and a bundler:

```sh
mkdir hello-package && cd hello-package
pnpm init
pnpm add -D @macrotouch/plugin-sdk esbuild typescript
```

Change `package.json` to have these fields, and keep the `devDependencies` that `pnpm add` wrote. The manifest declares the plugin's id, label and actions; the code for them lives in the entry file:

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

Set `"moduleResolution"` to `Bundler` in your `tsconfig.json`. `Node16` and `NodeNext` work too, but want `.js` at the end of your own imports, as in `./actions/hello.js`. Then build:

```sh
pnpm build
```

`pnpm build` bundles the source, and the SDK with it, into `server.mjs`. The package that MacroTouch loads must contain these files at its root:

```text
package.json
server.mjs
```

For stateful actions (a toggle that shows On or Off, a value that refreshes while a screen is open), see [Live state](plugin-system.md#live-state), and [`examples/counter`](../examples/counter) for one that works.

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

## Check, pack and install it

The SDK comes with a command for both:

```sh
pnpm macrotouch-plugin check   # would MacroTouch install this folder, and if not, why?
pnpm macrotouch-plugin pack    # writes hello-package-1.0.0.mtplugin.json, one file to share
```

In the editor, go to **Settings → Plugins** and choose **Install from folder** or **Install from file**. MacroTouch copies the plugin to every computer it runs actions on, and **Hello package** appears in the action picker with **Say hello** in it. Files and folders starting with `.`, and `node_modules`, are left out, which is why dependencies are bundled.

After a change, build and install it again the same way. Raise `version` when you share it.

`ctx.log` writes to the action server's output, with your plugin's id in front. To see it, start MacroTouch from a terminal: the desktop app by its command, or a checkout with `pnpm dev`.

### Testing it

The built entry file is a normal module, so Node's own test runner can call an action with a context you make up. As `test/hello.test.mjs`, run with `node --test`:

```js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import plugin from '../server.mjs'

test('greets by name', async () => {
  const lines = []
  const ctx = { settings: {}, secrets: {}, log: { log: (line) => lines.push(line) } }
  await plugin.actions.find((action) => action.id === 'hello').execute({ name: 'Ada' }, ctx)
  assert.deepEqual(lines, ['Hello, Ada!'])
})
```

Give `ctx` what your action uses, such as an `exec` that returns what the real program would.

### Without installing it

While you work on actions, you can copy the folder (a link won't do) into `plugins` in the [data folder](configuration.md#data-folder) and restart MacroTouch after each build:

```text
~/.macroTouch/plugins/hello-package/
  package.json
  server.mjs
```

Such a plugin runs on that computer alone, and only its `server.mjs`: it isn't listed in Settings, so it can't have settings, faces or controls of its own. Don't install the same plugin from Settings as well: that one replaces it.

## Share it

Publish the source, and attach the `.mtplugin.json` to a release for people to download. There is no plugin directory yet. A good README says what the plugin needs (programs, a server, a token and how to get it), which systems it runs on, and which version of MacroTouch you tested.

Give it any license you like. The SDK code that ends up in your bundle is under [MIT](../packages/plugin-sdk/LICENSE), which only asks you to keep its notice.

## If it doesn't work

Look at the plugin's row in **Settings → Plugins** first. It says what is wrong, on which computer:

| | |
|---|---|
| Not supported | `platforms` leaves this system out. |
| Missing dependency | A `requires` check failed, usually a program that isn't installed. |
| Needs setup, Not ready | A `ready` check or `isReady` failed. Actions can be chosen, but not run. |
| Error | `server.mjs` failed to load or start, or `ui.mjs` failed in this browser. The message is the error itself. |

Other things to look at:

- **An action or setting is missing:** one that isn't valid is dropped, with a line in the action server's output saying why.
- **A face is missing from the editor:** its `accepts` has to name one of the action's kinds, and `element` has to match `customElements.define`. The browser's console has errors from `ui.mjs`.
- **The output has nothing:** the action server's lines start with `[action-server]`. An app started from a shortcut shows them nowhere, so start it from a terminal.

## What a package has to be

`check`, the master and every action server apply the same rules:

- `package.json` is valid and has `name`, `version` and `macrotouch`, whose fields are as in the [reference](plugin-system.md#the-manifest).
- `id` is lowercase letters, digits and hyphens, and doesn't start with `core-`.
- `apiVersion` isn't newer than MacroTouch supports.
- The `server` file is there, or there is a `ui` and `server` is left out. A `ui` that is declared is there too.
- At most 500 files and 20 MiB. Bundle dependencies rather than shipping `node_modules`.
- Paths are relative and at most 512 characters, without `..`, backslashes or what Windows can't have in a name (`< > : " | ? *`, `aux`, `con`, …). No two differ only by case, and `.sha256` is reserved.

After that, `server.mjs` has to import without errors and default-export a module with an `actions` array, whose ids are all different.

## Versions and safety

`apiVersion` is the version of the API your plugin was written for, now 1. MacroTouch refuses a plugin that asks for a newer one than it has. Additions don't raise it: the [SDK's changelog](../packages/plugin-sdk/CHANGELOG.md) says which MacroTouch one needs, so if you use it, say the same in your README.

The API is young: until MacroTouch 1.0, a release may need changes in plugins, and the [changelog](../CHANGELOG.md) and the [SDK's](../packages/plugin-sdk/CHANGELOG.md) say so when one does.

Plugins are not sandboxed. One runs as the user MacroTouch runs as, and can read files, run commands and use the network. Install only plugins you trust.
