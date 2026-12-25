# Changelog

What changed for people who use MacroTouch or write plugins. The SDK has [its own](packages/plugin-sdk/CHANGELOG.md). Releases before this file are on [GitHub](https://github.com/KadenK/macrotouch/releases).

## Unreleased

### Added

- The desktop app tells you about a new version and what changed in it, and updates itself when you say so. You can also skip a version or be reminded a day later. Turn the check off under Settings → General.

### Changed

- Settings has a General tab, with dark mode and the desktop app's own settings. They were under Editor.

### Fixed

- The server could stop, leaving an empty window, when a device left a page just as it was being sent.

## 0.0.10 (2026-12-25)

### Added

- One command installs or updates MacroTouch on macOS and Linux. It is in the [README](README.md#install).
- Plugins without server code: a package can be nothing but faces or power behaviors.
- `ctx.signal`, which tells a plugin's action that its 30 seconds are up.
- `macrotouch-plugin check` and `pack`, from the plugin SDK. They replace `scripts/pack-plugin.mjs`.
- Two example plugins, in `examples/`.
- Settings → Plugins shows when a plugin's faces or controls fail to load.
- MacroTouch keeps a copy of its state from the last start, and goes back to it when the state can't be read.
- Remotes and the screen grid can be used from the keyboard: Enter or Space runs a macro, arrow keys set a slider or change screens, and in the editor arrow keys move a macro and Shift with them resizes it. Screen readers get names and readings.
- The editor fits a phone.
- The editor says when changes can't be saved, such as on a full disk.
- `MACROTOUCH_TRUSTED_PROXIES`, for a reverse proxy on another computer.

### Changed

- With `XDG_DATA_HOME` set, new installs keep their data in `$XDG_DATA_HOME/macrotouch`. Existing ones stay where they are.
- `X-Forwarded-Proto` is believed only from this computer or a trusted proxy, and a proxy has to pass on the `Host` with its port.
- Pages load much faster: 0.3 MB instead of 25 MB, because icons now come from the master as they are needed. Those from the sets in the icon picker are never fetched from the internet.
- Only one master can use a data folder at a time, and one that can't open its ports stops with an error.
- A plugin that hangs while starting or stopping no longer holds up the others.
- `onSettingsChanged` is only called for a change, not as a plugin starts. Read `ctx.settings` in `activate`.
- An action with neither `execute` nor `impl`, a state with neither `get` nor `subscribe`, and a new package with file names Windows can't have are reported instead of failing later.
- Shrinking a screen's grid asks before it deletes macros.
- Attempt to fullscreen is set for each remote, on its card under Devices, instead of for all at once. It starts on for phones and tablets and off for computers.
- A remote no longer gets what its macros do (commands, typed text, steps), only how they look and their readings. Reload one that stayed open during the update.
- Five wrong setup codes make that device wait, 30 seconds and then longer, instead of changing the code.
- Quitting ends commands that an action is still running, as its 30-second limit does. Apps opened by a macro stay open.

### Removed

- The Set Clipboard action.

### Fixed

- Key Combo pressed the wrong key, or none, for many keys: F-keys, Home, End, Page Up and Down and the numpad on macOS, those and most punctuation with `xdotool`, and Page Up and Down, the numpad, `~`, `%` and brackets on Windows. The Windows, Command or Super key also works alone.
- On macOS, a downloaded MacroTouch was reported as damaged and couldn't be opened. It can now be allowed under Privacy & Security.
- On macOS, the track controls and Now Playing work with whatever is playing, in any app or web page. They only knew Music and Spotify, and most failed without Spotify installed.
- On Windows, setting the volume to 0 left it at 4%.
- Now Playing was offered on Windows, where it can't read the track. It now says that it isn't available there.
- A remote could load a custom image from a screen it isn't allowed to show.
- A computer could be added under the id of another, and get its macros.
- Plugin secrets changed while another computer was offline never reached it.
- Malformed requests from the network could stop the master server.
- Edits made while the editor was disconnected were lost. They are sent when it reconnects.
- On Windows, Type Text got `%`, `^`, braces and curly quotes wrong and a virus scanner could keep changes from being saved.
- Quitting ended plugins before they had finished stopping.
- A full disk could stop the master server.
- On a phone, the browser's address bar covered the bottom of the screen, and a screen turned by the orientation setting could be cut off.
- The pairing panel follows when the computer changes networks.
- On a phone, the editor's message about a lost connection was cut off.
- Dragging a slider could also swipe to another screen.
- Dialogs keep the keyboard focus inside, and Escape closes only the topmost popup.
- Plugins copied into the `plugins` folder lost their data and secrets.
