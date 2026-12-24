# Example plugins

| | |
|---|---|
| [`counter`](counter) | TypeScript, bundled with esbuild: an action with live state, a face with a setting of its own, a plugin setting and a connection test. Start here for most plugins. |
| [`face-pack`](face-pack) | Plain JavaScript with no build step: only a face, which any action with a matching live state can use. |

Copy a folder out of this repository to start from it. They are under the [MIT license](LICENSE), so yours can have any. Both are built, checked and loaded by `pnpm test`, so they match the current API. The guide is in [docs/plugins.md](../docs/plugins.md).
