# Changelog

## Unreleased

## 0.1.2 (2026-12-25)

- `macrotouch-plugin check` and `macrotouch-plugin pack`, so packing a plugin no longer takes a checkout of MacroTouch. They refuse file names that Windows can't have.
- `ctx.signal`, aborted when an action's 30 seconds are up or MacroTouch quits. It needs a MacroTouch newer than 0.0.9.
- Types for everything in the manifest, for `Macro`, `Icon`, `Color` and `Step`, and for the properties MacroTouch sets on the elements in `ui.mjs` (`FaceElementProps`, `ActionSettingElementProps`, …).
- The types resolve with `Node16` and `NodeNext` as well as `Bundler`.
- `ctx.runSteps`: the description now matches what it does. The steps go on after the action has returned.
- `CodeCheck` no longer declares a second argument. It was never passed.

## 0.1.1 and earlier

First releases.
