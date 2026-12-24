/**
 * The icon sets shipped with MacroTouch, by prefix, in the order the icon picker lists them.
 * The master serves them (`src/master-server/icons.ts`), so they work without internet. An icon from any other
 * set is fetched from the Iconify API by the device showing it.
 * Listed for plugin authors in `docs/plugin-system.md`, and credited in `THIRD_PARTY_NOTICES.md`.
 * Each needs its `@iconify-json/<prefix>` package in `package.json`.
 */
export const ICON_SETS = ['ic', 'simple-icons', 'game-icons', 'material-symbols', 'codicon', 'file-icons'] as const
