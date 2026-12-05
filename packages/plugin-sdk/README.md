# @macrotouch/plugin-sdk

Types and small helpers for writing [MacroTouch](https://github.com/KadenK/macrotouch) plugins.

```ts
import { definePlugin } from '@macrotouch/plugin-sdk'

export default definePlugin({
  actions: [
    {
      id: 'hello',
      label: 'Say hello',
      actionFields: [],
      execute: (_parameters, ctx) => ctx.log.log('Hello!'),
    },
  ],
})
```

Bundle your plugin into a single `server.mjs` (the SDK is small, so bundling it is fine), then install it into MacroTouch's data directory. The full guide is [docs/plugins.md](https://github.com/KadenK/macrotouch/blob/master/docs/plugins.md), and the API reference is [docs/plugin-system.md](https://github.com/KadenK/macrotouch/blob/master/docs/plugin-system.md).

Type resolution needs `"moduleResolution": "Bundler"` (or `Node10`) in your `tsconfig.json`.
