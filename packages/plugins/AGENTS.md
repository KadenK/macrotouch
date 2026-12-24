# Built-in plugins

They come with MacroTouch, but use the same API as any other plugin. Start with the [general instructions](../../AGENTS.md). [Developing plugins](../../docs/plugins.md) and the [plugin reference](../../docs/plugin-system.md) explain the API.

- **Import only from the plugin SDK,** Node and the plugin itself. If the API lacks something, add it to the SDK for everyone.
- **No integrations** with a particular app or service. Those are separate plugins.
- **One file per action** in `core-*/actions/`, helpers in `core-*/utils/`. List the action in the plugin's `index.ts`, and what it needs in the manifest, in `package.json`.
- **Never rename** an action's id, the key of a setting or the value of an option. Saved macros use them.
- **Implement every system you can.** Leave the others out of `impl`, so the editor says that the action isn't supported there. Declare the programs it needs as `requires`, with a hint on how to install them.
- **Don't put a setting's text into a command line.** Use `ctx.spawn` with a list of arguments. `ctx.exec` is a shell, for fixed commands, or for an action that is meant to run what the user typed. A PowerShell or AppleScript script needs the text escaped, or passed separately.
- **Pass `ctx.signal`** to whatever waits.
- **A reading that can't be taken is `null`.** Don't make one up. Readings are taken about once a second, so keep them cheap.
- **Say what went wrong** in errors, in words the person who pressed the button understands.

You can probably run only one system. Say in your report which ones you didn't try.
