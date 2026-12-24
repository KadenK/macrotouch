# The web app

Nuxt and Vue, rendered only in the browser (`ssr: false`). It is the editor, the remote and the pairing pages in one. Start with the [general instructions](../../AGENTS.md).

## Nothing checks the types here

`pnpm typecheck:protocol` leaves out this folder, and lint doesn't catch a wrong prop or a renamed field. After a change, search for every use of what you changed, and open the pages it is on. Look at the browser's console too.

## Finding your way

- `~` is `src/app`, `~~` is the repository.
- Components are imported by file name alone, without their folder, so a name can be used only once in the whole app.
- `stores/macro.ts` has a copy of the state. It changes it by sending commands to the master, and keeps edits made while disconnected. Don't change the state anywhere else.
- `composables/useWebSocket.ts` is the only connection to the master.
- `window.electronAPI` exists only in the desktop app. Everything has to work without it.

## Faces

A face is what a macro looks like. People have arranged theirs, so **a saved macro must look exactly the same after your change.**

- Before and after a change in `components/macro/`, take screenshots of the same macros at the same size, and compare them. Include every style, wide and tall macros, both themes, and a macro with no reading.
- A new look is something people choose. It doesn't replace a default.
- Faces are listed in `composables/useMacroFace.ts`. A part that several could use goes in `components/macro/faces/elements/`.
- On a remote, `macro` comes without `parameters`, so a face can't use them. Show what matters through the live reading.
- Whatever a standard face can do, a plugin's face needs too: the types in `packages/shared/types/plugin.ts`, and [Faces](../../docs/plugin-system.md#faces) in the plugin reference.

## Interface

- Take colors and spacing from the variables in `assets/css/theme.css`, and look at the light and the dark theme.
- Use what is in `components/ui/` and `components/input/` before making your own. Dialogs use `components/ui/Modal.vue`, or `useDialogFocus` at least.
- Everything works by touch, by mouse and by keyboard, has a name for screen readers, and fits a phone.
- Remotes are often old tablets without internet access. Don't load anything from another server.
- A remote may use plain HTTP, where some browser features are missing. For ids, use `uuid()` from `packages/shared/uuid.ts`, not `crypto.randomUUID()`.
