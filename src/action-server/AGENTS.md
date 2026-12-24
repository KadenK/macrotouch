# The action server

It loads plugins and runs their actions, on every connected computer. Start with the [general instructions](../../AGENTS.md).

## A plugin can do anything wrong

All plugins share this one process, so assume that each call into one can throw, hang, or return nonsense.

- Give it a time limit with `withTimeout`, and catch what it throws. The other plugins go on working.
- Check what it returns before it is passed on. Results and readings have to be JSON.
- Take secrets out of errors, logs and readings with `redactSecrets` before they leave this process.
- Don't treat built-in plugins differently. They are loaded and run like any other.

## Processes and readings

- A command that a run started has to end when the run is out of time or MacroTouch quits. `ctx.exec` and `ctx.spawn` do that.
- Only actions on a screen somebody is looking at are read. Reads don't overlap, so a slow one doesn't pile up.
- Stopping takes less than two seconds. After that the master ends the process.

## It may not match the master's version

People update their computers one at a time, so this may run beside an older or a newer master. See [packages/shared/AGENTS.md](../../packages/shared/AGENTS.md).

When you change what `ctx` offers or how plugins are loaded, change [the SDK](../../packages/plugin-sdk/AGENTS.md) and the [plugin reference](../../docs/plugin-system.md) with it.
