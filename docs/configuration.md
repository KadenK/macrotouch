# Configuration

- [Settings](#settings)
- [Updates](#updates)
- [Connections](#connections)
- [Behind a reverse proxy](#behind-a-reverse-proxy)
- [Backups](#backups)
- [Running without the desktop app](#running-without-the-desktop-app)
- [Actions on another computer](#actions-on-another-computer)
- [Command line](#command-line)
- [Data folder](#data-folder)
- [Environment variables](#environment-variables)

MacroTouch has two parts besides the web pages. The **master server** keeps the layout and serves the editor and the remotes. An **action server** runs the actions. The desktop app starts one of each on your computer.

## Settings

Under **Settings** in the editor. Every device shares them, unless noted.

| | Default | |
|---|---|---|
| **General** | | |
| Dark mode | The system's | On this browser only. |
| Start on boot | Off | For this computer's desktop app, like the next three. |
| Show tray icon | On | |
| Minimize on close | On | Closing the window keeps MacroTouch running in the tray. |
| Check for updates | On | See [Updates](#updates). |
| **Editor** | | |
| Show macro labels | Off | Names on the macros in the editor. |
| **Remote** | | |
| Show macro labels | Off | |
| Hide blank buttons | On | Leaves out cells without a macro. |
| Button haptics | On | Vibrates on a tap, where the device can. |
| Swipe to change screens | On | Off shows arrows instead. |
| **Defaults** | 5 × 3, light gray, black on white | The grid size and color a new screen starts with, and the icon and background color of a new macro. |

**Plugins**, **Connection** and **Backup** have sections of their own below or in the [plugin reference](plugin-system.md#using-plugins).

Each remote also has settings, on its card under **Devices → Remotes**: its name, the screens it may show and the one it starts on, its orientation, **Keep awake**, **Attempt to fullscreen**, and the computer it follows ([Power states](power-states.md)). With **Attempt to fullscreen** on, the first tap goes fullscreen where the browser allows it. It starts on for a phone or tablet and off for a computer.

## Updates

The desktop app asks GitHub for a new version when it starts and once a day, unless **Settings → General → Check for updates** is off. **Check now**, below that, always works. When there is one, an **Update** button appears at the top of the editor and in the tray menu. It shows what changed in every version since yours, with three choices:

- **Update and restart** downloads the new version, compares its checksum, installs it and opens it. Running macros stop. If something goes wrong before the restart, the app stays open and says what.
- **Later** hides the button for a day.
- **Skip this version** hides it until there is a newer one. The version stays available in the settings.

On Linux, a `.deb` or `.rpm` install asks for your password. On macOS, you may have to allow MacroTouch under **Accessibility** again after an update.

Some copies can't replace themselves, and offer the download page instead: a Mac app in a folder you can't write to or opened from the disk image, a package on an image-based system such as Silverblue, or one unpacked by hand.

Only the app that shows the button is updated, not action servers on other computers or a master that runs from a checkout.

## Connections

Phones, tablets and other computers connect over HTTPS. Each install makes its own certificate authority, so there is nothing to set up, but browsers don't know it:

- The first time, a device that opens the `http://` address or scans the QR code gets a page that explains the browser's warning, or how to install the certificate to be rid of it. Until it is installed, a browser may ask again from time to time.
- An iPhone or iPad needs the certificate installed: Safari refuses websockets to a certificate that was only accepted.
- **Before trusting the certificate, compare its SHA-256 fingerprint** on the device with the one in the editor under **Settings → Connection**. The device downloads it over plain HTTP, so on a network you don't trust someone could swap it.
- The authority is limited to private addresses and `.local` names, so it can't vouch for websites. That limit is written in the certificate and enforced by the browser or system that trusts it.
- **Settings → Connection → Allow unencrypted connections** lets devices that can't do either use plain HTTP. Others on the network can then read what those devices send.

Port `4321` answers both HTTP and HTTPS, with the websocket at `/ws` for HTTPS pages, and `4322` both `ws` and `wss`. Unless the setting above is on, other devices get only the page that leads to HTTPS and the certificate over plain HTTP, and no websocket. The computer itself may always use it, as the desktop app does.

If a device can't connect, check that both are on the same network, that the network doesn't keep its devices apart ("client isolation", common on guest Wi-Fi), and that the computer's firewall lets ports `4321` and `4322` in.

Icons from the sets in the icon picker are part of MacroTouch. An icon from another set, which a plugin can use, is fetched from `api.iconify.design` by the device that shows it. Apart from that, MacroTouch only asks GitHub for [updates](#updates).

## Behind a reverse proxy

Forward port `4321`, websocket upgrades included, and pass on the host the browser asked for, with its port, since other origins are refused. Set `X-Forwarded-Proto` yourself rather than passing on what the client sent. For nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:4321;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $http_host;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

The header is believed only from a proxy on the same computer, or at an address in `MACROTOUCH_TRUSTED_PROXIES`.

MacroTouch is made for a private network. Don't put it on the internet without something in front that signs people in: a paired editor can run commands on your computer.

## Backups

**Settings → Backup** exports one JSON file with the screens, macros, settings, installed plugins and custom images. Plugin secrets, paired devices and the certificate are left out.

Restoring replaces the screens, macros and settings, and installs the backup's plugins; other installed plugins stay. What was there before is kept in `backups` in the data folder, for the last five restores.

If MacroTouch finds its saved state unreadable, after a full disk or a crash of the computer, it goes back to the state from the last start and keeps the unreadable file as `state.json.corrupt-<time>`.

## Running without the desktop app

On a computer without a display, run the master from a checkout. With [pnpm](https://pnpm.io) and Node 24.15 or newer:

```sh
pnpm install
pnpm build
pnpm start:master
```

The first start prints a **setup code**. Open `http://<address>:4321` on any device and enter it to make that browser the first editor. The code is also in `bootstrap.json` in the data folder until it is used. After five wrong codes, a device has to wait 30 seconds, and twice as long after each one more.

If you lose the last editor, `pnpm cli setup-code reset` makes a new code.

## Actions on another computer

An action server on another computer lets your macros run there too. It needs a checkout, built as above:

1. In the editor, go to **Devices → Action servers** and choose **Create token**. It shows a command that works for 15 minutes, once.
2. Run the command in the checkout on the other computer. On Windows, set `MACROTOUCH_MASTER_URL` first, in the way your shell does that.
3. From then on, start it with only the address: `MACROTOUCH_MASTER_URL=wss://<master>:4322 pnpm start:action`.

A computer whose files were copied from another one, `node-id` included, can't be added beside it: delete `node-id` in its data folder first. To add a computer again that lost its credential, remove it under **Devices** first.

It connects over `wss` and checks the master against the `--fingerprint` in the command, which it saves. Plugins are copied to it by themselves. Choose the computer when you pick a macro's action.

## Command line

For a master that is running, as the same user and with the same data folder:

| | |
|---|---|
| `pnpm cli devices list` | Every paired device, with its id |
| `pnpm cli devices revoke <id>` | Unpairs one, at once |
| `pnpm cli enroll-token [label]` | A one-time token for an action server's `--enroll` |
| `pnpm cli setup-code reset` | A new setup code, for a new editor |

Without the development packages, use `node .out/master/index.mjs cli …`.

## Data folder

`~/.macroTouch` on every system, or `$XDG_DATA_HOME/macrotouch` when that variable is set. (Up to 0.0.9 it was `$XDG_DATA_HOME` itself. An install with its files there keeps using it, as long as there is no `macrotouch` folder in it.) `MACROTOUCH_DATA_DIR` overrides both.

| | |
|---|---|
| `state.json`, `state.json.bak` | Screens, macros and settings, and a copy from the last start |
| `devices.json` | Paired devices, with only a hash of each one's secret |
| `tls.json` | The certificate authority and its private key |
| `bootstrap.json` | The setup code, until the first editor is paired |
| `macro-images/`, `backups/` | Custom images, and what was replaced by a restore |
| `action-server.json`, `node-id` | This computer's action server: its credential and id |
| `plugin-*/`, `plugins/`, `pending-secrets.json` | [Plugins](plugin-system.md#where-things-are-stored) |

To move an install, stop MacroTouch and copy the folder. It holds the keys to your setup, so treat it like a password file.

## Environment variables

| Master server | Default | |
|---|---|---|
| `MACROTOUCH_DATA_DIR` | See above | The data folder. Also for the action server. |
| `MACROTOUCH_HTTP_PORT` or `PORT` | `4321` | Pages and API. |
| `WS_PORT` or `NUXT_WS_PORT` | `4322` | The websocket. It is written into the pages, so set `WS_PORT` for `pnpm build` too. |
| `MACROTOUCH_TRUSTED_PROXIES` | None | Addresses of reverse proxies on other computers, separated by commas. |
| `MACROTOUCH_STATIC_DIR` | `.out/output/public` | The built pages. |

| Action server | Default | |
|---|---|---|
| `MACROTOUCH_MASTER_URL` | `ws://127.0.0.1:4322` | The master to connect to. |
| `MACROTOUCH_ENROLL_TOKEN`, or `--enroll <token>` | | Enrolls it, the first time. |
| `--fingerprint <SHA-256>` | | The certificate authority the master must have. Saved when enrolling. |
| `MACROTOUCH_NODE_ID` | Made on the first start | Its id. |

<details>
<summary>For development and testing</summary>

| | Default | |
|---|---|---|
| `MASTER_HOST` | The page's own host | While building: the host the pages find the websocket on. |
| `MACROTOUCH_DEV_UI` | | Serve the pages from this Nuxt dev server. Set by `pnpm dev`. |
| `MACROTOUCH_ACTION_ENTRY` | The bundled one | The action server the master starts. Set by `pnpm dev`. |
| `MACROTOUCH_RELEASES_URL` | GitHub | Where the desktop app looks for updates: a list like that of GitHub's releases API. Only for an installed app. |
| `MACROTOUCH_LOCAL_NODE` | | `1` marks the action server the master started itself. |
| `MACROTOUCH_PAIR_REQUEST_TTL_MS` | `60000` | How long a pairing request waits. |
| `MACROTOUCH_PAIRING_HEARTBEAT_TTL_MS` | `20000` | How long pairing stays open once its panel is closed. |
| `MACROTOUCH_PAIRING_CAP_MS` | `600000` | How long it stays open at most. |
| `MACROTOUCH_TICKET_TTL_MS` | `60000` | How long a device has to finish pairing. |
| `MACROTOUCH_ENROLL_TTL_MS` | `900000` | How long an enrollment token works. |

</details>
