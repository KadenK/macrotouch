# @macrotouch/plugin-sdk

Types, small helpers and a packing tool for writing [MacroTouch](https://github.com/KadenK/macrotouch) plugins.

```ts
import { definePlugin } from '@macrotouch/plugin-sdk'

export default definePlugin({
  actions: [
    {
      id: 'hello',
      label: 'Say hello',
      settings: [],
      execute: (_parameters, ctx) => ctx.log.log('Hello!'),
    },
  ],
})
```

Bundle your plugin into a single `server.mjs` (the SDK is small, so bundling it is fine), then check and pack it:

```sh
pnpm macrotouch-plugin check   # would MacroTouch install this folder?
pnpm macrotouch-plugin pack    # writes <id>-<version>.mtplugin.json
```

Install the folder or the packed file in MacroTouch under **Settings → Plugins**.

- [Guide](https://github.com/KadenK/macrotouch/blob/master/docs/plugins.md): a plugin from scratch.
- [Reference](https://github.com/KadenK/macrotouch/blob/master/docs/plugin-system.md): the manifest, actions, checks, settings, live state and faces.
- [Examples](https://github.com/KadenK/macrotouch/tree/master/examples)

The types work with `"moduleResolution"` set to `Bundler`, `Node16` or `NodeNext`. The elements in `ui.mjs` have types too, such as `FaceElementProps`.

Licensed under [MIT](LICENSE), like MacroTouch itself. Your plugin can have any license.
