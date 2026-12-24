# Shared code

The messages, types and helpers that the pages, both servers and the plugin SDK use. Start with the [general instructions](../../AGENTS.md).

- Don't import from `src/`. A file that needs Node, such as `replace-file.ts`, must not be imported by one the browser loads.
- The files that the SDK includes are public. A change to them can break other people's plugins: see [packages/plugin-sdk/AGENTS.md](../plugin-sdk/AGENTS.md).

## Changing a message

An action server on another computer may be older or newer than the master, and a page may stay open during an update.

1. Prefer a new optional field, and handle that it is missing.
2. Check it in `src/master-server/validate.ts`. The type alone checks nothing at run time.
3. Decide whether a remote may get it: `src/master-server/remote-view.ts`.
4. Raise `PROTOCOL_VERSION` in `protocol/version.ts` only when an older side can't work with the change, and the copy in `src/electron/main.cjs` with it. Older action servers are then refused until they are updated, so ask first.
5. Update the message in the [plugin reference](../../docs/plugin-system.md#protocol-messages) if it is listed there, and the [flow diagrams](../../docs/AGENTS.md#diagrams) that show it.

## Changing what is saved

Macros, screens and settings from every release have to load. Give a new field a default for when it is missing. If a released format really has to change, do it in `migrateState` in `src/master-server/state-file.ts`, with a test.
