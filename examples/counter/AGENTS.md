# Instructions for AI agents

This folder is a MacroTouch plugin, or was copied from the example to become one. Read these first, and don't guess at the API:

- [Developing plugins](https://github.com/KadenK/macrotouch/blob/master/docs/plugins.md), the guide
- [The plugin reference](https://github.com/KadenK/macrotouch/blob/master/docs/plugin-system.md), with every field and type
- The comments in the types of `@macrotouch/plugin-sdk`

## Starting from the example

Change the name in `package.json`, and in its `macrotouch` part the `id` and `label`. The names of custom elements (`counter-digits`) have to be your own too, in `package.json` and in `src/`. Ids can't start with `core-`.

## Rules

- `server.mjs` and `ui.mjs` are built from `src/`. Don't edit them. Everything has to be bundled, since `node_modules` isn't installed with the plugin.
- `package.json` says what the plugin offers, and `src/` does it. Change both together.
- Once people use the plugin, don't rename ids, setting keys or option values. Their macros use them.
- Tokens and passwords are plugin settings with `"secret": true`, read from `ctx.secrets`. Never put them in the code, a log or an action's settings.
- An action has 30 seconds. Pass `ctx.signal` to `fetch` and whatever else waits.
- Don't put a setting's text into a shell command. Use `ctx.spawn` with a list of arguments.
- A reading that can't be taken is `null`. Readings are taken about once a second, so keep them cheap, or use `subscribe`.
- All plugins share one process. Don't block it, and stop timers and connections in `dispose`.
- A face on a remote doesn't get the action's settings. Show what matters through the live reading.
- MacroTouch runs on Linux, Windows and macOS. If the plugin works on only some of them, list those as `platforms`.

## Before you say it is done

`pnpm check` has to pass. It checks the types, builds the plugin, and says whether MacroTouch would install it. Then say what you tried, on which system, and what you didn't. Installing it runs its code on the person's computer, so leave that to them.
