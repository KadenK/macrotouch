# Contributing

Thanks for helping. Bug reports, ideas, documentation and code are all welcome. By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).

- **A bug:** [open an issue](https://github.com/KadenK/macrotouch/issues/new/choose) with your system, the version, and the steps to see it happen. For a security problem, follow [SECURITY.md](SECURITY.md) instead.
- **An idea:** open an issue before you write much code, so we can agree on the approach first.
- **An integration** with an app or service (OBS, Home Assistant, …) belongs in a [plugin](docs/plugins.md) of its own rather than in MacroTouch. If the plugin API can't do what yours needs, that is worth an issue.

## Setup

You need Node 24.15 or newer (or 22.22.3 and up within 22) and [pnpm](https://pnpm.io). The repository pins pnpm's version, and pnpm switches to it by itself.

```sh
pnpm install
pnpm dev
```

Open http://localhost:4321, not the port Nuxt prints, and enter the setup code from the terminal. The pages reload as you edit, and the servers restart.

`pnpm dev` uses the same data folder and ports as an installed MacroTouch. Close that one first, and set `MACROTOUCH_DATA_DIR` to another folder to keep your own setup out of it. [Configuration](docs/configuration.md#environment-variables) has the other variables.

| | |
|---|---|
| `pnpm dev` | The pages, the master server and the action server |
| `pnpm dev:electron` | The same in the desktop app |
| `pnpm lint`, `pnpm lint:fix` | ESLint, formatting included |
| `pnpm typecheck:protocol` | Types of the servers, packages, tests and examples. The Vue app isn't covered. |
| `pnpm test` | The tests, on temporary folders and free ports |
| `pnpm build` | The pages and both servers, into `.out/` |
| `pnpm start:master`, `pnpm preview` | Runs the build |
| `pnpm electron:preview` | Builds, and runs it in the desktop app |
| `pnpm build:sdk` | The plugin SDK, into `packages/plugin-sdk/dist/` |
| `pnpm pack:plugin <folder>` | Packs a plugin with the SDK's command from source |
| `pnpm run docs` | The architecture diagrams, live (`run` is needed: `pnpm docs` is a command of pnpm's own) |
| `pnpm dist` | Packages the desktop app, see [Packaging](#packaging) |

## Project structure

| | |
|---|---|
| `src/app/` | The Nuxt app: `pages/` (`editor/`, `remote`, and `index`, `pair` and `connect` for pairing), `components/`, `composables/`, and `stores/` (Pinia) |
| `src/master-server/` | The master: serves the pages, keeps the state and the paired devices, routes actions. Starts the action server. |
| `src/action-server/` | Loads plugins and runs their actions. Connects to the master over a websocket. |
| `src/electron/` | The desktop app, which starts the master if none is running |
| `packages/shared/` | The protocol, types and helpers every part uses |
| `packages/plugin-sdk/` | `@macrotouch/plugin-sdk`, published for plugin authors |
| `packages/plugins/` | The built-in plugins, on the same API as any other |
| `examples/` | Example plugins, built and loaded by the tests |
| `tests/` | Tests, with Node's test runner |
| `docs/` | Guides, and the [LikeC4](https://likec4.dev) sources of the [architecture diagrams](https://kadenk.github.io/macrotouch/docs/diagrams/) |
| `AGENTS.md`, here and in the folders | Instructions for AI agents |
| `.out/` | Everything generated |

## Before a pull request

- `pnpm lint`, `pnpm typecheck:protocol`, `pnpm test` and `pnpm build` pass. CI runs them too.
- Try the change in a browser when it touches the pages. For anything that draws a macro, check that existing macros look the same.
- Add a test for a fix or a new behavior in the servers or the plugin host.
- Update the docs with the code: `docs/plugin-system.md` for the plugin API, `docs/configuration.md` for settings and variables, the diagrams in `docs/architecture` when parts or messages change. Add a line to `CHANGELOG.md` for what users will notice.
- Anything a built-in plugin gets, other plugins should be able to use too.
- Keep a pull request to one subject.
- AI tools are fine, but you must understand and have tested what you submit. [AGENTS.md](AGENTS.md) and those in the folders tell them how things are done here. Pull requests that show neither may be closed without a review.

A change to the messages between the parts that older ones can't handle needs a new `PROTOCOL_VERSION` in `packages/shared/protocol`.

## License of your contribution

MacroTouch is under the [MIT license](LICENSE), and so is what you contribute. You keep the copyright to it. By opening a pull request, you confirm that you have the right to contribute it under that license.

The MIT license allows MacroTouch to change its license later. Whatever that may be, MacroTouch itself will stay open source.

## Packaging

`pnpm dist` builds the desktop packages for the system you are on, into `.out/electron/`. On Linux, `electron-builder` may compile native dependencies, which takes your distribution's build tools:

```sh
sudo dnf install gcc-c++ make python3 rpm-build     # Fedora
sudo apt install build-essential python3 make rpm   # Ubuntu, Debian
```

**`sharp`,** which handles custom images, is a native module with a binary per platform, and pnpm installs only the one for your machine. To build for Windows from Linux (`pnpm dist:wine`), add `supportedArchitectures: { os: [current, win32], cpu: [current, x64] }` to `pnpm-workspace.yaml` and run `pnpm install --force` first. Take it out and reinstall afterwards.

The Linux packages use sharp's WebAssembly build instead (`@img/sharp-wasm32`, kept at sharp's version), since Electron on Linux loads the system's GLib, which [crashes the native one](https://sharp.pixelplumbing.com/install#electron-and-linux). `pnpm electron:preview` still has the native one, so custom images crash it there.

## Releasing

For maintainers:

1. Run the **Release** workflow, and choose how far to raise the version of the app and of the plugin SDK. It builds and tests everything, moves the `Unreleased` part of each changelog under the new version, and drafts a GitHub release with those parts as its notes.
2. Check the draft and publish it. That also publishes the SDK to npm, and installed apps offer the release as an [update](docs/configuration.md#updates), with its notes.

Apps find their file in a release by its name, so changing the name of a package in `package.json` cuts off the versions already installed. The names are in `src/electron/updater.cjs`.

The SDK keeps its version, and isn't published, when nothing is under `Unreleased` in [its changelog](packages/plugin-sdk/CHANGELOG.md). The workflow stops if nothing is in the app's. Lines pushed to a changelog while it runs can end up under the new version, so check it afterwards.
