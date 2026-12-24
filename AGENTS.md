# Instructions for AI agents

MacroTouch turns touch devices into macro pads. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, the commands and the project structure. Read it first: this file only adds what agents tend to get wrong.

A **master server** serves the pages, keeps the state and decides who may do what. An **action server** on each computer loads plugins and runs actions. The **editor** and the **remotes** are web pages, and a **desktop app** wraps them. They talk over a websocket.

## Read the file for the folder you change

Not every tool loads these by itself, so open them:

| Before you change | Read |
|---|---|
| `src/app/` | [src/app/AGENTS.md](src/app/AGENTS.md) |
| `src/master-server/` | [src/master-server/AGENTS.md](src/master-server/AGENTS.md) |
| `src/action-server/` | [src/action-server/AGENTS.md](src/action-server/AGENTS.md) |
| `src/electron/` | [src/electron/AGENTS.md](src/electron/AGENTS.md) |
| `packages/shared/` | [packages/shared/AGENTS.md](packages/shared/AGENTS.md) |
| `packages/plugins/` | [packages/plugins/AGENTS.md](packages/plugins/AGENTS.md) |
| `packages/plugin-sdk/` | [packages/plugin-sdk/AGENTS.md](packages/plugin-sdk/AGENTS.md) |
| `tests/` | [tests/AGENTS.md](tests/AGENTS.md) |
| `docs/`, or any other Markdown | [docs/AGENTS.md](docs/AGENTS.md) |

## Keep away from the person's own MacroTouch

They may be using MacroTouch, or `pnpm dev`, while you work. It uses ports 4321 to 4323 and their real [data folder](docs/configuration.md#data-folder), and its macros run commands on their computer.

- Never connect a test or script to those ports, and never write to that folder.
- To try a change, run a copy of your own, with an empty data folder and other ports:

  ```sh
  WS_PORT=14322 pnpm build
  MACROTOUCH_DATA_DIR="$(mktemp -d)" MACROTOUCH_HTTP_PORT=14321 WS_PORT=14322 pnpm start:master
  ```

  Open http://localhost:14321 and enter the setup code it prints.

- `pnpm dev` and `pnpm build` both write to `.out/`. If `pnpm dev` is running, build in a separate checkout.
- Stop only processes you started, by their id. Never by name.
- Commit, push, tag, publish or open a pull request only when asked to.

## Everywhere

- **Agree on the approach first** when a change is large, or adds a dependency, a setting or a message. Ask when the request can mean two things.
- **Change only what the task needs.** No refactoring or reformatting on the side.
- **Look for what exists** before you write a helper: `packages/shared/`, then the folder you are in.
- **Use pnpm,** never npm, npx or yarn.
- **Support Linux, Windows and macOS.** Paths, processes, signals and file permissions differ.
- **Nothing only for built-in plugins.** Whatever one of them can do, any plugin has to be able to do.
- **Integrations** with an app or service (OBS, Home Assistant, …) are separate plugins, not part of this repository.
- **Saved data has to keep working** if a release ever wrote it. Don't write migrations for a format that was never released.
- **Write comments for the reason,** not for what the line does. Use plain words, in the app's texts too.
- **Don't silence a problem.** No skipped or loosened tests, no `any`, no `eslint-disable` and no empty `catch` to get something through.

## Before you say it is done

1. `pnpm lint:fix`, `pnpm typecheck:protocol` and `pnpm test` pass. Also `pnpm build` when you changed code the app or the servers use.
2. A fix or a new behavior in the servers or the plugin host has a test, and you saw it fail without your change.
3. You tried a visible change in a browser.
4. The docs say what the code now does, and `CHANGELOG.md` has a line if users or plugin authors will notice. See [docs/AGENTS.md](docs/AGENTS.md).
5. You read your whole diff once more, and nothing in it is left over or unrelated.

Then report what you ran and what came out of it, and what you did **not** check. That usually includes the types in `src/app`, which no command here checks, the other systems, and a real phone. The person submitting your work has to understand it, so explain anything that isn't obvious.

## Code Review Rules

Lint and formatting are checked by CI. Look for these instead:

- A remote gets something it shouldn't: a macro's settings, a screen it may not show, a secret.
- A message or request that is used before it is validated, or without checking the sender's role.
- One plugin's error, delay or odd result that can stop a server or hold up another plugin.
- Existing macros that look or behave differently.
- A changed message that an older action server or a page still open can't handle.
- A built-in plugin or face that uses something other plugins can't.
- A secret in a log, an error message, a backup or a URL.
