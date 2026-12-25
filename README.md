# MacroTouch

Turn a phone or tablet into a macro pad for your computer. Lay out buttons in the editor, pair a device over your own network, and tap to run them.

- **Your layout.** Any number of screens, any grid size, buttons that span cells, custom images and thousands of icons.
- **Live buttons.** A macro can show what it controls: CPU load, the track that is playing, muted or not.
- **More than one computer.** One editor can run actions on every computer you add.
- **Multi-step macros** with delays and conditions.
- **Private.** No account and no cloud. Devices are paired by hand and connect over HTTPS on your network.
- **Extensible.** Actions, button faces and whole behaviors come from [plugins](docs/plugins.md). The built-in ones use the same API as yours.

It runs on Windows, macOS and Linux. The remote is a web page, so any device with a current browser works.

## Install

On **macOS** and **Linux**, run this in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/KadenK/macrotouch/master/install.sh | sh
```

It downloads the latest release from GitHub, compares its checksum and installs it. You can read it first: [`install.sh`](install.sh).

On **Windows**, [download MacroTouch](https://github.com/KadenK/macrotouch/releases/latest/download/MacroTouch-Setup.exe) and open the file. If Windows warns about it, choose **More info → Run anyway**.

### Updating

MacroTouch tells you when there is a new version, with what changed, and installs it when you choose **Update and restart**. See [Updates](docs/configuration.md#updates). Running the command above again also works.

### Without the command

The files for macOS and Linux are on the [latest release](https://github.com/KadenK/macrotouch/releases/latest):

| | |
|---|---|
| macOS | `MacroTouch-<version>-arm64.dmg` for Apple silicon, `MacroTouch-<version>.dmg` for Intel |
| Linux | `.AppImage`, `.deb` or `.rpm`, for x86-64 |

**On macOS**, the first time you open an app downloaded this way, macOS blocks it:

1. Open the `.dmg` and drag MacroTouch to Applications.
2. Open MacroTouch. macOS says that Apple could not verify it. Choose **Done**, not **Move to Trash**.
3. Go to **System Settings → Privacy & Security**, scroll down to the message about MacroTouch and choose **Open Anyway**.
4. Confirm it with your password. macOS remembers this until you download a new version.

### Why does macOS warn about malware?

Not because it found any. The message says that Apple *could not verify* that MacroTouch is free of malware, and it says the same about every app that Apple hasn't checked.

Apple uses the notice for any apps whose developers have not paid for the [Developer Program](https://developer.apple.com/programs/), which costs $99 every year. As MacroTouch is free and open source, we have chosen to not pay the fee. We are open to accepting donations specifically to pay for that program.

The curl install command doesn't get the warning because macOS only does this for files that a browser or a similar app has marked as downloaded, and `curl` doesn't mark them.

### Permissions and programs

MacroTouch needs a few things from the system:

- **Windows** asks whether networks may access MacroTouch. Choose **Allow**, or your phone can't connect.
- **macOS** asks to let MacroTouch control the computer (Accessibility) before it can press keys.
- **Linux** uses programs from your distribution: `xdotool` (X11) or `ydotool` (Wayland) for keys and `playerctl` for the current track. An action that lacks one says so in the editor.

## First steps

1. Open MacroTouch, click a cell in the grid to add a macro, and choose its action.
2. Go to **Devices → Pair a device** and scan the QR code with your phone or tablet, on the same network.
3. The first time, the browser there warns about the certificate. The page says what to do, and [Connections](docs/configuration.md#connections) says why.
4. Give the device a name and send the request, then confirm it in the editor. The editor shows a number: tap the same one on the device.

To try your layout without another device, choose **MacroPad** at the top of the desktop app.

## Documentation

| | |
|---|---|
| [Configuration](docs/configuration.md) | Settings, connections, backups, running without the desktop app, other computers, the command line |
| [Developing plugins](docs/plugins.md) | A plugin from scratch, step by step |
| [Plugin reference](docs/plugin-system.md) | The manifest, actions, checks, settings, live state and faces |
| [Example plugins](examples/README.md) | Two to copy from |
| [Power states](docs/power-states.md) | Remotes that sleep with the computer, kiosk displays, and writing your own client |
| [Architecture](https://kadenk.github.io/macrotouch/docs/diagrams/) | Diagrams of how the parts fit together (source in `docs/architecture`) |

## Security

A paired editor can run anything on your computers, and a plugin runs with your full permissions, so pair only your own devices and install only plugins you trust. [SECURITY.md](SECURITY.md) says what MacroTouch protects against and how to report a problem.

## Contributing

Bug reports, ideas, plugins and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, the project structure and what to check before a pull request. In short, with [pnpm](https://pnpm.io) and Node 24.15 or newer:

```sh
pnpm install
pnpm dev
```

Then open http://localhost:4321 and enter the setup code from the terminal.

## License

[MIT](LICENSE), Copyright (c) 2026 Kaden Keep and the MacroTouch contributors. Plugins can have any license. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the icons and other work that MacroTouch includes.
