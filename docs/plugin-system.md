# Plugins

A plugin adds actions to MacroTouch, and optionally new faces for the macros that use them. Nearly everything in the action picker comes from a plugin: the built-in Keyboard, Media and System sets are plugins in `packages/plugins/core-*`, loaded the same way as yours.

- [Using plugins](#using-plugins)
- [Writing a plugin](#writing-a-plugin)
- [Actions](#actions)
  - [Action settings](#action-settings)
  - [Layouts](#layouts)
  - [Your own controls and layouts](#your-own-controls-and-layouts)
  - [Multi-Step and running steps](#multi-step-and-running-steps)
- [Checks: when an action can run](#checks-when-an-action-can-run)
- [Settings and secrets](#settings-and-secrets)
- [Live state](#live-state)
- [Faces](#faces)
- [Icons](#icons)
- [Power behaviors](#power-behaviors)
- [Reference](#reference)

## Using plugins

Everything is in **Settings → Plugins**, in any paired editor. Remotes can't install or change plugins.

- **Install:** "Install from folder" (a plugin's folder) or "Install from file" (a `.mtplugin.json`). The plugin is copied to every action server.
- **Update:** install the new version the same way. You're asked to confirm the version change; settings and secrets are kept.
- **Enable / disable:** the toggle on its row. A disabled plugin stops running on every action server, but keeps its settings and secrets.
- **Remove:** deletes the plugin, its settings, and its secrets and data on every action server. Macros that used it stay, with a red badge in the editor saying why they can't run; reinstalling the plugin brings them back.
- **Configure:** the plugin's settings, its secrets, and **Test connection** if the plugin has one. Settings save as you change them; a secret saves with its Save button or Enter.
- **Status:** the badge next to each plugin's name is the worst status across your action servers: Ready, Not ready, Needs setup, Missing dependency, Not supported, Error, or Disabled. Any problem is spelled out under it, a `ui.mjs` that failed to load included.

> Plugins run with full access to every computer they're installed on. Only install plugins you trust.

## Writing a plugin

A plugin is a folder:

```
my-plugin/
  package.json   # the manifest
  server.mjs     # the actions; runs on every action server (Node, ES module)
  ui.mjs         # optional: faces, controls and layouts; runs in the browser (ES module)
```

That is what gets installed. For how to lay out the source it's built from (`actions/`, `utils/`, `faces/`, `settings/`, `layouts/`), see [Organize the source](plugins.md#organize-the-source).

Pack it into one file to share with `pnpm macrotouch-plugin pack [folder] [output]` (default `<id>-<version>.mtplugin.json`), or install the folder directly. `pnpm macrotouch-plugin check [folder]` only says whether MacroTouch would install it. Both come with the SDK. Files and folders starting with `.`, and `node_modules`, are left out, so **bundle any dependencies** into `server.mjs` / `ui.mjs` (e.g. with esbuild). A package can have at most 500 files and 20 MiB.

### A minimal plugin

`package.json`:

```json
{
  "name": "macrotouch-plugin-hello",
  "version": "1.0.0",
  "macrotouch": {
    "id": "hello",
    "label": "Hello",
    "icon": "ic:baseline-waving-hand",
    "apiVersion": 1
  }
}
```

`server.mjs`:

```js
export default {
  actions: [
    {
      id: 'greet',
      label: 'Say hello',
      icon: 'ic:baseline-chat',
      settings: [{ key: 'name', label: 'Name', type: 'string' }],
      execute: (parameters, ctx) => ctx.log.log(`Hello, ${parameters?.name || 'world'}!`),
    },
  ],
}
```

Install the folder, and "Say hello" appears in the action picker under **Hello**. Its full id is `hello/greet`.

The type definitions are in the `@macrotouch/plugin-sdk` package (source: `packages/plugin-sdk/index.ts`); `definePlugin()` and `defineAction()` there only add types, so a plain object works too. That file also lists every type and helper there is, by subject. Install it with `pnpm add -D @macrotouch/plugin-sdk`. Two complete plugins to copy from are in [`examples`](../examples/README.md).

### The manifest

The `macrotouch` key of `package.json`. `name` and `version` are required at the top level; `version` is what Settings shows.

| Field | |
|---|---|
| `id` | Required. Lowercase letters, digits and `-`. Prefixes every action id (`<id>/<action>`). Can't start with `core-`. Changing it makes it a different plugin. |
| `label` | Required. Shown in the action picker and Settings. |
| `apiVersion` | Required. `1`. |
| `icon` | An icon name, e.g. `ic:baseline-home`, see [Icons](#icons). |
| `server` | The actions file. Default `server.mjs`. A plugin with a `ui` can do without one, see [Plugin faces](#plugin-faces). |
| `ui` | The file with your custom elements (faces, controls, layouts), if any. |
| `platforms` | `["linux", "darwin", "win32"]`, or a subset. Omitted: all. |
| `settings` | See [Settings and secrets](#settings-and-secrets). |
| `checks`, `requires`, `ready` | See [Checks](#checks-when-an-action-can-run). |
| `actions` | Per action, keyed by its id: `requires`, `ready` and `platforms`, so they're checked without loading your code. `group`, `description`, `icon` and `face` can be here too, in place of in the action. |
| `faces` | See [Faces](#faces). |
| `powerBehaviors` | See [Power behaviors](#power-behaviors). |

### The module

`server.mjs` default-exports:

| Field | |
|---|---|
| `actions` | Required. The actions, see below. |
| `activate(ctx)` | Optional. Called once the plugin passes its checks; open connections here. Return `{ dispose() }` to clean up. See [Lifecycle](#lifecycle-and-time-limits). |
| `onSettingsChanged(ctx)` | Optional. Called after a setting or secret changes (`ctx` is already updated). Without it, the plugin is disposed and activated again. |
| `test(ctx)` | Optional. Adds **Test connection**, see [Connection test](#connection-test). |
| `check(ctx)` / `isReady(ctx)` | Optional. Plugin-wide checks in code, see [Checks](#checks-when-an-action-can-run). |

Every function gets `ctx`:

| `ctx.` | |
|---|---|
| `pluginId`, `platform` | Your id, and `linux`, `darwin` or `win32`. |
| `settings` | Non-secret settings. Updated in place when they change. |
| `secrets` | This action server's secrets. Updated in place. |
| `dataDir` | A folder you may keep files in (created before `activate`). Deleted when the plugin is removed. |
| `log.log/warn/error` | Logs to the action server's output, prefixed with your id. Secret values are blanked out. |
| `exec(command)` | Runs a command line in the default shell. Resolves with its output; rejects on a non-zero exit, with `stdout`/`stderr` on the error. |
| `spawn(program, args)` | Runs a program without a shell, so arguments are passed as-is. Resolves with its output. |
| `signal` | In `execute`: an `AbortSignal` that fires when the run is out of time, or MacroTouch quits. Pass it to `fetch` and the like. |
| `runSteps(key)` | In `execute`: runs the steps in a setting, see [Running steps](#running-steps). |

### Lifecycle and time limits

A plugin is loaded on each action server when it is enabled, installed or updated, and when the action server starts:

1. Its `platforms`, `requires` and `check(ctx)` run. When they pass, `activate` is called, whether or not the plugin is ready: `ready` and `isReady` only decide if its actions can run.
2. A changed setting or secret calls `onSettingsChanged`, or else `dispose` and `activate`.
3. Disabling, updating or removing the plugin calls `dispose`, and so does quitting.

**Don't throw from `activate` because a service is down.** That is shown as an error in the plugin. An app that isn't running yet, or a missing token, is normal at this point: report it in `isReady` or a `ready` check, and connect, and reconnect, in the background.

| | Limit |
|---|---|
| `execute` | 30 seconds |
| `activate` | 30 seconds |
| `dispose`, `onSettingsChanged` | 10 seconds |
| `test` | 15 seconds |
| `options` | 10 seconds |
| `check`, `isReady`, `get` | 5 seconds |

What runs over is treated as failed. When a run is out of time, or MacroTouch quits, commands started with its `ctx.exec` and `ctx.spawn` are killed and `ctx.signal` fires; other code can't be stopped from outside, so hand `ctx.signal` to whatever waits. The action server runs every plugin in one process: a loop that never yields holds up all of them.

## Actions

```js
{
  id: 'setVolume',                     // full id: <plugin id>/setVolume
  label: 'Set volume',
  group: 'Audio',                      // optional sub-heading in the action picker
  description: 'Set the output volume', // optional, shown under the label
  icon: 'ic:baseline-volume-up',       // optional; a new macro starts with this icon
  settings: [
    { key: 'level', label: 'Level (%)', type: 'number', min: 0, max: 100, default: 50 },
  ],
  execute: async (parameters, ctx) => { /* ... */ },
}
```

- **`settings`** are what the user sets for each macro, see [Action settings](#action-settings). The values arrive as `parameters` (`parameters.level`).
- **`layout`**: how the macro editor arranges them, see [Layouts](#layouts).
- **`execute(parameters, ctx)`** runs the action. A thrown error is shown to the user, so make its message readable. Whatever it returns is its output, which an If step after it in a Multi-Step macro can check: return a string, number or boolean if there is something worth checking. It has [30 seconds](#lifecycle-and-time-limits).
- **Per-OS code:** instead of `execute`, give `impl: { linux: fn, darwin: fn, win32: fn }`. An OS with no entry shows the action as "Not supported" there.
- **`platforms`**: limit one action to some OSes, like the plugin-level field.
- **`face`**: which face draws its macros, see [Faces](#faces).
- **`states`**: what the action reports live, see [Live state](#live-state).

### Action settings

Each setting has a `key`, a `label` and a `type`, which picks the control (or an `element`, for a control of your own):

| `type` | Control | Value |
|---|---|---|
| `string` | A text box | String |
| `number` | A number box, with optional `min`, `max` and `step` | Number |
| `boolean` | A switch | `true` / `false` |
| `enum` | A dropdown of `options: ['a', { value: 'b', label: 'B' }]` | The chosen option |
| `color` | A color picker | `{ r, g, b, a }` |
| `filepath`, `executablePath` | A file or program picker | The path |
| `keyCombo` | Records a key combination | String |
| `steps` | A list of steps, see [Running steps](#running-steps) | The steps |

- **`default`**: the value a new macro starts with. A macro saved before the setting existed gets it when it is next edited, so `execute` should still cope without it.
- **`hint`**: help text under the control.
- **`multiline`** (`string`): a box for several lines, such as a script. **`prefix`** puts fixed text at the top of it, e.g. the variables your code gives the script. It isn't part of the value.
- **`optionIcons`** (`enum`): the icon a new macro starts with per option, e.g. `{ Lock: 'ic:baseline-lock' }`; without one it starts with the action's `icon`.
- **`element`**, in place of `type`: [your own control](#your-own-controls-and-layouts).

The key `face` is taken (it's the slot the face goes in). A setting that isn't valid is dropped when the plugin loads, with a line in the log.

### Options supplied at run time

For a setting whose choices come from somewhere else (devices, channels, entities), mark it `dynamicOptions: true` and supply them:

```js
{
  id: 'toggleLight',
  label: 'Toggle light',
  settings: [{ key: 'light', label: 'Light', type: 'enum', dynamicOptions: true }],
  options: {
    light: async (parameters, ctx) => [
      { value: 'desk', label: 'Desk lamp' },
      { value: 'porch', label: 'Porch light' },
    ],
  },
  execute: async (parameters) => { /* parameters.light */ },
}
```

The editor asks when the macro editor opens (on the action server the macro runs on) and has a Refresh button. Answer within 10 seconds. `options` on the setting, if given, is used when the action server can't be reached.

### Layouts

The macro editor has the macro's action and name in a bar at the top. Everything under it is the action's: its settings and the macro's face, arranged by `layout`:

| `layout` | |
|---|---|
| `'two-column'` | The settings on the left, a picture of the macro with its icon and colors on the right. The styles to choose from and the face's further settings go below both. The default. |
| `'sidebar'` | The same, with wide settings and a narrow face. |
| `'single'` | One column, the settings above the face. Also used when there are no settings. |
| `{ element: 'my-layout' }` | [Your own](#your-own-controls-and-layouts). |

The face block (which face, and its settings) works the same in every layout. When the action is a step of a Multi-Step macro its settings are arranged the same way, without a face.

### Your own controls and layouts

Both are [custom elements](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements) you define in `ui.mjs`. Neither is declared in the manifest beyond `"ui": "ui.mjs"`; the action names them:

```js
{
  id: 'lamp',
  label: 'Set lamp',
  layout: { element: 'hello-lamp-layout' },
  settings: [
    { key: 'light', label: 'Light', type: 'enum', dynamicOptions: true },
    { key: 'scene', label: 'Scene', element: 'hello-scenes', options: ['Dawn', 'Dusk'] },
  ],
  ...
}
```

**A control** gets `value`, `parameters` (every setting's value) and `options` (dynamic ones too) as properties, set again whenever they change, and dispatches `change` with the new value, which can be any JSON:

```js
class HelloScenes extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
  }
  set options(options) { this._options = options; this.render() }
  set value(value) { this._value = value; this.render() }
  set parameters(_) {}
  render() {
    this.shadowRoot.replaceChildren(...(this._options ?? []).map((scene) => {
      const button = document.createElement('button')
      button.textContent = scene
      button.disabled = scene === this._value
      button.onclick = () => this.dispatchEvent(new CustomEvent('change', { detail: scene }))
      return button
    }))
  }
}
customElements.define('hello-scenes', HelloScenes)
```

**A layout** is a shadow root with a `<slot>` per setting, named after its key, and one named `face`. MacroTouch puts the controls in them. It gets `parameters`, so it can show a slot only for some values:

```js
class HelloLampLayout extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>.grid { display: grid; grid-template-columns: 2fr 1fr; gap: 1.5rem }</style>
      <div class="grid">
        <div><slot name="light"></slot><slot name="scene"></slot></div>
        <slot name="face"></slot>
      </div>`
  }
  set parameters(_) {}
}
customElements.define('hello-lamp-layout', HelloLampLayout)
```

Whatever has no slot goes under the layout, so a setting is never out of reach.

### Multi-Step and running steps

**Multi-Step** (Automation in the action picker) is built into the master rather than a plugin. It runs a list of steps: any action on any computer, a delay, or an If with steps for each outcome. An If checks an action's live state, whether the last action worked, or what it returned, so every action with `states` or a return value works in one without extra code. A failed step ends the run unless it is set to keep going. The macro can show its icon, how far the run is, or one of its steps' live state.

<a id="running-steps"></a>
**Running steps from your own action:** give it a setting of type `steps`, and run them with `ctx.runSteps(key)`:

```js
{
  id: 'whenDone',
  label: 'Start timer',
  settings: [
    { key: 'minutes', label: 'Minutes', type: 'number', min: 1, default: 5 },
    { key: 'then', label: 'When Done', type: 'steps' },
  ],
  async execute(parameters, ctx) { /* ... */ await ctx.runSteps('then') },
}
```

It resolves when the steps have run and rejects with the error of the one that failed. It takes the setting's key rather than steps, runs what the user saved in the macro, and has to be called while `execute` is running. Waiting for it counts toward the 30 seconds, but the steps don't: they go on after the action has returned. An action with a `steps` setting can't be a step itself. One setting holds at most 500 steps, nested ones included, 10 deep, and a delay is at most 24 hours.

## Checks: when an action can run

Each action is checked on each action server, in this order. The first that fails sets its status:

| Check | Fails as | In the editor |
|---|---|---|
| OS (`platforms`, or `impl` without this OS) | Not supported | Greyed out |
| `requires`: can this computer ever run it? (a program is installed) | Missing dependency | Greyed out |
| `ready`: can it run right now? (an app is running, a server answers) | Not ready / Needs setup | Selectable, with a warning |

Plugin-level `requires`/`ready` apply to every action; the manifest's `actions` map adds per-action ones. `ready` is checked before each run and every 30 seconds while the plugin is active; `requires` when the plugin loads, and again after a run fails because a program is missing.

Declare checks in the manifest, so they're evaluated without loading your code (a broken plugin still says "Steam is not installed"):

```json
"macrotouch": {
  "checks": {
    "steam-installed": {
      "anyOf": [
        { "type": "command", "name": "steam" },
        { "type": "dir", "path": { "linux": "${home}/.steam/steam", "darwin": "/Applications/Steam.app", "win32": "${env:ProgramFiles(x86)}/Steam" } }
      ],
      "message": "Steam is not installed",
      "hint": "Install Steam from store.steampowered.com"
    },
    "steam-running": { "type": "process", "name": { "win32": "steam.exe", "default": "steam" },
                       "message": "Steam is not running" }
  },
  "requires": ["steam-installed"],
  "actions": {
    "toggleOverlay": { "ready": ["steam-running"] }
  }
}
```

`requires`/`ready` list check names from `checks`, or inline checks. Check types:

| `type` | Passes when |
|---|---|
| `command` (`name`) | The program is on the PATH. With `args`, `exitCode` or `outputMatches`, it's also run: it must exit with `exitCode` (default 0), and what it prints to stdout must match the regex `outputMatches`. |
| `file` / `dir` (`path`) | A file, or a folder, is at the path. |
| `process` (`name`) | A process with that name is running. |
| `env` (`name`) | The environment variable is set and not empty. |
| `registry` (`key`, `value`) | The Windows registry key (or value) exists. Passes on other OSes. |
| `http` (`url`, `status`, `timeoutMs`) | The URL answers with that status, or any 2xx without one, within `timeoutMs` (default 2000). |
| `setting` (`key`) | The setting or secret has a value. Fails as **Needs setup**. |

Combine with `anyOf`, `allOf` and `not`. Every check takes `message` and `hint`, shown when it fails.

- **Per-OS values:** any `name` or `path` can be `{ "linux": ..., "darwin": ..., "win32": ..., "default": ... }`. A check with no entry for the current OS passes, and so does an `anyOf` with one in it. A list of names or paths passes if any one does.
- **Variables:** `${home}`, `${env:NAME}`, `${platform}`, `${arch}`, `${dataDir}`, `${setting:KEY}`. A leading `~` is the home folder.
- **In code:** when a template can't express it, add `check(ctx)` (like `requires`) or `isReady(ctx)` (like `ready`) to the module or an action. Return `{ status: 'available' }`, or `{ status: 'not-ready', message, hint }`; `@macrotouch/plugin-sdk` has `ok()`, `notReady()` and `missing()` helpers.

## Settings and secrets

```json
"settings": [
  { "key": "url", "label": "Server URL", "type": "string" },
  { "key": "units", "label": "Units", "type": "enum", "options": ["metric", "imperial"] },
  { "key": "token", "label": "Access token", "type": "string", "secret": true }
],
"ready": [{ "type": "setting", "key": "url" }, { "type": "setting", "key": "token" }]
```

- `type` is `string`, `number`, `boolean` or `enum`. They appear in Settings → Plugins → Configure.
- **Settings** are the same on every action server, and arrive as `ctx.settings`. They're stored in MacroTouch's state, which every paired device receives and every backup includes, so never put anything sensitive in one.
- **Secrets** (`"secret": true`) are stored on each action server, in a file only its user can read, and arrive as `ctx.secrets`. For an action server that is offline, the master keeps a new value in such a file until it connects. The editor never sees a saved value back, only its length and, for 12 characters or more, its last 3. They're blanked out of your logs and error messages.
- To make a setting mandatory, add a `setting` check as above; the plugin then shows **Needs setup** until it's filled in. (`"required": true` only marks the field in the form.)
- A setting has no default in the manifest, so cope with a missing one: `ctx.settings.units ?? 'metric'`. A number field the user empties arrives as `null`.

### Connection test

A plugin that talks to another service can export `test(ctx)`, which adds a **Test connection** button to its Configure section:

```js
async test(ctx) {
  if (!ctx.settings.url) return { ok: false, message: 'Set the server URL' }
  try {
    const response = await fetch(`${ctx.settings.url}/api`, {
      headers: { Authorization: `Bearer ${ctx.secrets.token}` },
      signal: AbortSignal.timeout(5000),
    })
    if (response.status === 401) return { ok: false, message: 'The server rejected the access token' }
    return response.ok
      ? { ok: true, message: 'Connected' }
      : { ok: false, message: `The server answered with an error (${response.status})` }
  } catch (error) {
    return { ok: false, message: `Cannot reach ${ctx.settings.url} (${error.cause?.code ?? error.message})` }
  }
}
```

It runs on every action server and shows each answer, so say what's wrong in words. Don't use cached results. Readiness is rechecked straight after, so the status badge agrees. A test that throws or takes over 15 seconds shows as failed.

## Live state

An action can report a live value, so its macro shows what's happening (muted or not, the current brightness, a counter):

```js
{
  id: 'toggleMute',
  label: 'Toggle mute',
  execute: (parameters, ctx) => ctx.exec('pactl set-sink-mute @DEFAULT_SINK@ toggle'),
  states: [
    {
      kind: 'toggle',
      valueLabels: { true: 'Muted', false: 'Unmuted' },
      defaultIcons: { true: 'ic:baseline-volume-off', false: 'ic:baseline-volume-up' },
      get: async (parameters, ctx) => (await ctx.exec('pactl get-sink-mute @DEFAULT_SINK@')).includes('yes'),
    },
  ],
}
```

- **`kind`**: the shape of the reading, which decides the faces that can draw it. The standard kinds are a vocabulary every plugin shares, each with a standard face: `toggle` (a boolean), `range` (a number from 0 to 1, or `{ value, text }` to give a short text such as `'15.9 GB'` with it), `text` (a string) and `media` (a `MediaInfo`: `{ title, artist?, album?, artwork?, playing }`). Report one of these when it fits: a Spotify plugin reporting `media` gets the Now Playing face, and every other face made for `media`.
- **Your own kind**: anything else, namespaced `<namespace>/<name>` in lowercase words, numbers and dashes (`weather/forecast`). Its readings can be any JSON, and it is drawn by faces that accept it (see [Faces](#faces)). In TypeScript, describe the reading with a `type` alias rather than an `interface`: an interface isn't assignable to the SDK's `JsonValue`. The namespace needn't be your plugin's id, so plugins can agree on one. A state with a malformed kind is dropped when the plugin loads.
- **Readings** go out as JSON: `undefined` fields and functions are dropped, and a reading JSON can't hold (a cycle, a BigInt) counts as a failed read and becomes `null`.
- **`media`** readings keep reporting a paused track, with `playing: false`; return `null` only when no player has one. `artwork` must be something a phone can load: an `https:` URL, or a `data:` URL for art in a local file. Leave position out: a reading is resent to every remote whenever it changes.
- **`get(parameters, ctx)`** is polled about once a second, and straight after the action runs, while a screen showing the macro is open. Return `null` when it can't be read.
- **`subscribe(parameters, emit, ctx)`** pushes instead: call `emit(value)` on every change and return a function that stops. Give `get` too, for the first value. `emit(value, appearance)` can also override the macro's look (`{ icon, iconColor, backgroundColor, label }`).
- **`when`**: one action can report differently per parameter, e.g. `{ kind: 'toggle', when: { control: 'Mute' } }`. None matching means no live state.
- **Several kinds**: give several entries with the same `when` and different `kind`s, each with its own `get`, to let the user choose how to show it. System Stats offers every stat as a `range` (drawn by the Meter face) and as `text` (drawn by the Value face, e.g. `'12.1 / 32 GB'`). The first entry is the default. The editor offers every face that can draw one of them, and the face the user picks decides which one the macro reads. A remote can't convert one reading into another, so each kind needs its own getter: read the source once and share it between them.
- **`face`**: the face a macro showing this state starts with, ahead of the action's own `face`. It's the same kind of id: `'meter'`, your plugin's face, or another plugin's by full id.
- **`valueLabels` / `defaultIcons`** name each value and give a new macro its icons for each (toggle).
- **`defaultLayout`** (`range`): `horizontal`, `vertical` or `circular`, the slider or meter layout the action suits. The user can still pick another style.
- **`preview`**: a made-up reading the editor draws the macro with, since it has no live one, e.g. `'42%'` for a CPU meter. It reaches the face as `entry`, just like a live reading. Leave it out where a made-up value makes a poor picture (cover art): the face then draws its own placeholder, as Now Playing does with its "Title" and "Artist" skeleton, and the value face with the macro's icon, faded.
- **`readingText`** (`range`): the readings come as `{ value, text }`, so the slider and meter write the text in place of the percentage, unless the user picks the percentage. Keep the text short (about 7 characters) so it fits inside a ring.
- **`defaultLevels`** (`range`): the colour levels a new macro starts with, e.g. `[{ at: 0.75, color: yellow }, { at: 0.9, color: red }]`, or with `below: true` for a reading that is bad when low (battery). Until the user changes them, they follow the state: a macro switched from CPU to Battery takes Battery's levels.
- **`defaultIcon`**: the icon a new macro starts with: a library icon, or `{ text: 'CPU' }` for up to 5 letters in its place. **`readOnly`**: the reading can't be set from a remote (a CPU meter, not a volume slider). Faces that send a value back, such as the slider, aren't offered for it, and a read-only `range` starts on the Meter face.

## Faces

A **face** is how a macro looks in its cell. Faces and kinds meet through `accepts`: each face lists the kinds it can draw (`none` for actions with no live state). In the macro editor, the user picks from every face, standard or any plugin's, that accepts one of the action's kinds, in each of the face's [styles](#styles); the choice shows when there is more than one. The action only sets the one a new macro starts with: its state's `face`, else its own `face`, else the default for its kind. The user then sets the face's **face settings** (icon, colors, …).

The standard faces, and the default for each standard kind:

| Face | Accepts | Face settings |
|---|---|---|
| Icon (`icon`) | `none` (no live state), `toggle` | Icon and colors; for a toggle, colors and an icon per state |
| Text (`value`) | `text` | Colors, text size and what goes before/after the value, and idle |
| Slider (`slider`) | `range` | Icon, colors, what it shows and colour levels. Styles: ring, bar, tall bar |
| Meter (`meter`) | `range` (read-only too) | Icon, colors, what it shows, colour levels and idle. Styles: ring, bar, tall bar |
| Now Playing (`media`) | `media` | Colors, parts (cover art, title, artist) and idle |

Now Playing stacks the cover art, the track title and, more quietly, the artist. A title or artist too long for the cell scrolls one way in a seamless loop: it holds on its start for 3 seconds, then scrolls until a copy, following one cell-width behind, has taken its place. It is not tied to `core-media`: any action that reports `kind: 'media'` (a Spotify or Home Assistant plugin, say) gets it, and its settings, for free.

**Idle.** While an action has no reading (`null`, or none yet), such as nothing playing, a face shows its placeholder faded. With the `idle` face setting (*If Unavailable*) on *Hide*, the macro shows only its background instead. The app does the hiding, so any face that lists `idle`, a plugin's included, gets it without code; a face only has to draw its own placeholder for the *Show* case.

The slider and the meter draw a `range` the same way: horizontal, vertical or circular. Unless the user picks one of these styles, it's the action's `defaultLayout`, else by shape: a tall cell is vertical and a wide one horizontal. A square cell is horizontal for the slider and circular for the meter. Each can show the icon, the reading as a percentage, or both: a ring in its centre and in the gap at the bottom, a bar at its two ends (stacked on a square cell). Every style keeps its own choice. The meter's ring starts with both, everything else with the icon. The meter isn't offered beside the slider, which looks the same and can also be used. Dragging the slider runs the action with `parameters.value` (0–1). The meter only shows the reading, so it's the face for read-only states. Tapping it runs the action if the state is `readOnly` (a Multi-Step macro showing its progress), and does nothing if it can be set, since that needs a value.

An action can name a standard face (`face: 'icon'`), one of its plugin's own (`face: 'gauge'`), or another plugin's by full id (`face: 'weather-faces/card'`). For your own kind with no `face`, a new macro starts with the first face that accepts it, else the icon face. A remote that hasn't loaded a macro's plugin face falls back the same way.

### Plugin faces

Declare faces in the manifest, and define them as [custom elements](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements) in `ui.mjs`. List the kinds a face can draw in `accepts`; without it, the face is used only by actions that name it.

A plugin can be nothing but faces (a `ui` and no server entry): a face pack. One that accepts `media` is a new look for every now-playing action, from any plugin.

```json
"macrotouch": {
  "ui": "ui.mjs",
  "faces": [
    { "id": "counter", "label": "Counter", "element": "hello-counter", "accepts": ["text"],
      "settings": ["colors", { "id": "digits", "label": "Digits", "element": "hello-digits" }] }
  ]
}
```

```js
// server.mjs: the action starts its macros on the face (and, accepting `text`, it is offered for every text action)
{ id: 'count', label: 'Count', face: 'counter', states: [{ kind: 'text', get: () => String(count) }], ... }

// Your own kind: any JSON, drawn by faces that accept `weather/forecast`
{ id: 'forecast', label: 'Forecast', states: [{ kind: 'weather/forecast', get: () => ({ temp: 21, sky: 'sun' }) }], ... }
```

**The face element** gets these properties, set again whenever they change:

| Property | |
|---|---|
| `macro` | The macro: `name`, `icon`, `iconColor`, `backgroundColor` (`{ r, g, b, a }`), `stateAppearance`, and `faceSettings` (your face settings' values, by id). Not the action's settings: a remote doesn't get them, so show what the user should see through `entry`. |
| `entry` | The latest live reading, `{ value, appearance }`, on a device. In the editor, the action's `preview` reading, else absent: draw a placeholder. |
| `mode` | `'interact'` on a device, `'edit'` in the editor (don't run anything when tapped there). |
| `showLabel` | Whether to draw the macro's name. |

In TypeScript, `implements FaceElementProps` checks them. The other elements have a type too: `FaceSettingElementProps`, `ActionSettingElementProps`, `LayoutElementProps` and `PowerBehaviorElementProps`.

To run the action, dispatch `trigger`: `this.dispatchEvent(new CustomEvent('trigger', { detail: value }))`. `detail` is optional and reaches `execute` as `parameters.value` (e.g. a dial's 0–1 position). Give a part the user drags `role="slider"`, so that dragging it doesn't also swipe to another screen.

The element is sized to fill the cell (`display: block`, full width and height). Do your layout inside its shadow root rather than on `:host`, which the app's own styles override.

```js
class HelloCounter extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' }).innerHTML = `<style>
      .face { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 8px;
              container-type: size; font: 700 50cqmin/1 var(--font-sans); cursor: pointer }
      </style><div class="face"></div>`
    this.addEventListener('click', () => this._mode === 'interact' && this.dispatchEvent(new CustomEvent('trigger')))
  }
  set mode(mode) { this._mode = mode }
  set showLabel(_) {}
  set macro(macro) { this._macro = macro; this.render() }
  set entry(entry) { this._entry = entry; this.render() }
  render() {
    const face = this.shadowRoot.querySelector('.face')
    const digits = Number(this._macro?.faceSettings?.digits) || 1
    face.textContent = String(this._entry?.value ?? 0).padStart(digits, '0')
    const rgb = (c) => (c ? `rgb(${c.r} ${c.g} ${c.b})` : '')
    face.style.color = rgb(this._macro?.iconColor)
    face.style.background = rgb(this._macro?.backgroundColor)
  }
}
customElements.define('hello-counter', HelloCounter)
```

### Styles

A face that can be drawn in more than one way lists them in `styles`, and the editor offers each by its label and `icon` (any library icon, optional):

```json
{ "id": "dial", "label": "Dial", "element": "hello-dial", "accepts": ["range"],
  "styles": [{ "id": "round", "label": "Round", "icon": "ic:round-speed" }, { "id": "wide", "label": "Wide" }] }
```

The chosen one's id is saved as `macro.faceSettings.style`. Read it with `faceStyle(macro, styles)` from the SDK, which gives the first until the user picks. Without `styles`, a face is one choice, under its own `label` and `icon`.

### Face settings

A face's `settings` lists what the macro editor shows for it, in order (default `["colors"]`). The icon and colours come first, beside a picture of the macro drawn by your face, and the rest follow side by side where there is room; your own settings each get the full width, under their `label`:

- **Standard ones:** `icon`, `colors`, `stateIcons` (an icon and colors per toggle value; for a toggle action it takes the place of `icon` and `colors`), `text`, `slider` / `meter` (whether the icon and the reading show and where a ring puts them, and percentage or reading text), `levels` (colours a range's fill takes past set points; read them with `colorLevels(macro)` and `levelColor(levels, value)`, and a range reading with `rangeValue` and `rangeText`), `idle` (show a placeholder or hide while there is no reading; the app does the hiding) and `parts` (a checkbox per part your face declares in `parts: [{ id, label }]`, all on by default; read them with `shownFaceParts(macro, parts)`). Their values reach your face through `macro` (`icon`, `iconColor`, `backgroundColor`, `stateAppearance`, `faceSettings.text`, `faceSettings.idle`, `faceSettings.parts`).
- **Your own:** `{ "id", "label", "element" }`, a custom element in `ui.mjs`. It works like [a control for an action](#your-own-controls-and-layouts), but gets `macro`, `state` (the action's live-state info) and `value` (what it saved before), and dispatches `change` with the new value, saved as `macro.faceSettings[id]`.

```js
class HelloDigits extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' }).innerHTML = '<input type="number" min="1" max="8">'
    this.shadowRoot.querySelector('input').addEventListener('input', (e) =>
      this.dispatchEvent(new CustomEvent('change', { detail: Number(e.target.value) || 1 })),
    )
  }
  set value(value) { this.shadowRoot.querySelector('input').value = String(value ?? 1) }
  set macro(_) {}
  set state(_) {}
}
customElements.define('hello-digits', HelloDigits)
```

### Matching the app

- The app's theme is CSS variables, which reach inside a shadow root: `var(--color-surface)`, `var(--color-text-strong)`, `var(--font-sans)`, `var(--radius-md)` and the rest of [`theme.css`](../src/app/assets/css/theme.css). Using them follows light and dark mode.
- `<mt-icon name="ic:baseline-home">` draws an [icon](#icons).
- `<mt-macro-face>` draws the standard icon face (set its `macro` and `showLabel` properties), for a face that's "the normal button, plus something".
- If a face's plugin isn't loaded yet, or was removed, the macro is drawn with the standard face for its live state until it is.

### Without a touchscreen

A macro can be reached with Tab on a remote, and is read out by its name and reading. Enter or Space sends your face a `click`, so one that listens for clicks needs nothing more. One with a value to set needs its own keys, on an element inside it with `role="slider"`, `tabindex="0"`, a label and `aria-valuenow`. The role also keeps a drag on it from changing screens.

## Icons

Icons are named as on [Iconify](https://icon-sets.iconify.design/), `<set>:<name>`. The sets in the icon picker come with MacroTouch and work without internet: `ic` (Material Icons), `material-symbols`, `simple-icons` (brands), `game-icons`, `codicon` and `file-icons`. Any other set works too, but each device fetches those icons from `api.iconify.design`, so a device without internet shows nothing. Keep to the included sets, or draw your own SVG in a face.

## Power behaviors

A web remote can react when the computer it follows turns its screen off, sleeps or goes offline ([Power states](power-states.md)). A plugin adds its own reactions with `powerBehaviors` in the manifest and a custom element for each in `ui.mjs`. The user sets them up under **Devices**.

```json
"powerBehaviors": [
  { "id": "clock", "label": "Show a clock", "element": "hello-clock", "defaultStates": ["screen-off"],
    "settings": [{ "key": "dim", "label": "Dim", "type": "boolean", "default": true }] }
]
```

The element is on the page for as long as the behavior applies: start in `connectedCallback` and undo it in `disconnectedCallback`. It gets `state`, `prevState` (undefined at first) and `settings` (the values by key) as properties, just after it is connected and again when they change. With `"mode": "change"` it is added anew on every change, `active` included. It sits in a layer over the whole screen that ignores taps, so set `pointer-events: auto` on anything that needs them.

The other fields are the same as for [any client's behaviors](power-states.md#writing-your-own-client).

## Reference

### Where things are stored

In MacroTouch's data folder (`~/.macroTouch` by default):

| Path | |
|---|---|
| `plugin-store/<id>.json` | The installed package, on the master. |
| `state.json` → `plugins` | Installed plugins, whether enabled, and their non-secret settings. |
| `plugin-cache/<id>/<sha256>/` | The unpacked plugin, on each action server. |
| `plugin-secrets/<id>.json` | Secrets, on each action server (readable only by its user). |
| `pending-secrets.json` | On the master: new secrets for action servers that are offline, until they connect. |
| `plugin-data/<id>/` | `ctx.dataDir`, on each action server. |
| `plugins/<folder>/` | Plugins you copied there by hand, for that computer alone, see [Without installing it](plugins.md#without-installing-it). |

Removing an installed plugin deletes all of these but the last. An action server that was offline at the time cleans up when it next connects.

### Built-in plugins

`packages/plugins/core-keyboard`, `packages/plugins/core-media` and `packages/plugins/core-system` use the same API (in TypeScript, bundled with the app) and are good examples, including per-OS `impl`, `command` checks and live state. Their ids start with `core-`, which installed plugins can't use. Multi-Step (`core-automation/multiStep`) is the exception: it runs on the master (`src/master-server/step-runner.ts`), since its steps can be on different computers and its delays can outlast a run.

### Protocol messages

For working on MacroTouch itself; a plugin never sends these.

| Message | From → to | |
|---|---|---|
| `install-plugin` | Editor → master | The package's files. Answered with `action-result`. |
| `update-plugin` / `delete-plugin` | Editor → master | Enable/disable, settings; remove. |
| `plugin-sync` | Master → action server | The enabled plugins (with files the action server lacks) and the disabled ones. Anything in neither is removed. |
| `plugin-secrets` | Editor → master → action servers | Writes secrets. Answered by the action server with `action-result`; the master keeps the values only until then. |
| `list-options` / `test-plugin` | Editor → master → one action server | Dynamic options; a connection test. Answered with `action-result`. |
| `read-state` | Master → action server | Reads a live state once, for an If step. Answered with `action-result`. |
| `run-steps` / `steps-result` | Action server → master → action server | `ctx.runSteps(key)`: names the running action and the setting. The master runs the steps saved in the macro. |

The master serves `ui.mjs` (and any file in the package) at `/plugins/<id>/<sha256>/<path>`.
