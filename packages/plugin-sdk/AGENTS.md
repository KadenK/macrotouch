# The plugin SDK

Published to npm as `@macrotouch/plugin-sdk`. Other people's plugins depend on everything it exports, including what it takes from `packages/shared`. Start with the [general instructions](../../AGENTS.md).

- **Don't break plugins that work today.** Add, and keep what is there. If something has to go, ask first.
- **Installed plugins contain the SDK they were built with.** A new version of MacroTouch has to run them unchanged. The other way round, note in the changelog when something needs a newer MacroTouch.
- **Keep it small:** types and a few helpers, no dependencies, and no imports from `src/`.
- **Describe each export** in a comment. Plugin authors see it in their editor.

With a change, also update:

- [`CHANGELOG.md`](CHANGELOG.md) here, and the [plugin reference](../../docs/plugin-system.md)
- the [examples](../../examples/README.md), if they show it. `pnpm test` builds and loads them.

Run `pnpm build:sdk` to see that it builds. Don't commit `dist/`, raise the version or publish unless asked.
