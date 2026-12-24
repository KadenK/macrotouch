# Counter

An example MacroTouch plugin. Tapping its macro adds to a count, shown live by the plugin's own face.

```sh
pnpm install
pnpm build
```

Then install this folder in MacroTouch under **Settings → Plugins → Install from folder**. `pnpm pack:plugin` makes one file to share instead.

| | |
|---|---|
| `src/index.ts` | The server entry: starting up, the connection test and the actions |
| `src/actions/count.ts` | The action, its settings and its live state |
| `src/utils/store.ts` | The count, kept in the plugin's data folder |
| `src/faces/digits.ts` | The face |
| `src/settings/width.ts` | The face's own setting |
