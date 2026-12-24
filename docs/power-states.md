# Power states

An action server reports whether its computer is in use, and the master sends that to every remote. A remote can follow one computer and react to it: turn its screen off when the computer sleeps, and back on when it wakes.

| State | |
|---|---|
| `active` | Awake with a display on. Also used when the action server can't tell. |
| `screen-off` | Awake, but every display is off. |
| `asleep` | Suspended. Sent just before it happens. |
| `offline` | No contact for 30 seconds: shut down, crashed or off the network. |

## Setting it up

In the editor, open **Devices → Remotes** and choose **Configure** beside **Power State Binding**. Pick the computer to follow, then what the remote does. Until you change it, the web remote blanks its screen and releases its wake lock whenever the computer isn't in use.

Some behaviors apply for as long as the computer is away, and you pick which states count:

| | |
|---|---|
| Blank screen | Covers the page in black. A tap shows it for 30 seconds. The display itself stays lit. |
| Release wake lock | Pauses **Keep awake**, so the device's own timeout can turn the display off. |

Others run on every change, coming back to `active` included, and are only on or off:

| | |
|---|---|
| Broadcast on system | Sends the state to a program on the device, see below. |
| Run JavaScript | Runs your code in the page. Useful in a kiosk browser that gives pages a way to control the screen. |

In that code, `state` holds the new state and `prevState` the one before, which is undefined for the first state after the page loads or starts following another computer. `await` works:

```js
if (state === 'active') kiosk.screenOn()
else kiosk.screenOff()
await fetch(`http://192.168.1.50/power/${state}`, { mode: 'no-cors' })
```

Plugins can add more, see [Power behaviors](plugin-system.md#power-behaviors).

A phone or tablet whose display has turned off also pauses the page, so it can't turn itself back on. For a remote that should wake with the computer, use **Blank screen** alone, or a helper.

## Turning a kiosk's display off

A web page can't control the display or raise a system event, but it can send a request to a small program on the same device. **Broadcast on system** sends `POST http://127.0.0.1:4330/` with `{"state": "asleep"}` (or `active`, `screen-off`, `offline`) each time a state begins. If nothing answers, it tries 6 more times over about a minute, then waits for the next state.

This helper for a Raspberry Pi needs only Python. Change `screen` to suit the device: `wlr-randr` is for wlroots desktops such as labwc, and `wlr-randr` alone lists the output names.

```python
#!/usr/bin/env python3
import json, subprocess
from http.server import BaseHTTPRequestHandler, HTTPServer

def screen(on):
    subprocess.run(['wlr-randr', '--output', 'HDMI-A-1', '--on' if on else '--off'])

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        self.send_response(204)
        self.end_headers()
        screen(json.loads(body)['state'] == 'active')

HTTPServer(('127.0.0.1', 4330), Handler).serve_forever()
```

On a touch panel with its own backlight, such as the Raspberry Pi Touch Display, turn off the backlight instead, since switching the output off may stop touch too. As root, write `4` (off) or `0` (on) to `bl_power` in the panel's folder under `/sys/class/backlight/`. If your helper also lights the display on a tap, turn **Blank screen** off, or waking it takes two taps.

Start it in the same desktop session as the browser. Any program on the device, and any page open in its browser, can send it requests, so let it do no more than this.

Open the remote by the master's LAN address. Chromium and WPE WebKit (cog) let such a page reach the device it runs on. Chromium asks for permission first if the page comes from a public address.

## Writing your own client

A client connects to the master's websocket as a `remote`, and gets the states without asking:

- `snapshot.powerStates` on connecting, then `power-states` whenever one changes: `{ "type": "power-states", "states": { "<node id>": "asleep" } }`. It always holds every action server the master knows about. One that is missing hasn't been heard from since the master started, so keep to its last known state.
- `snapshot.device.settings.boundNodeId`, then `device-update` when it changes: the computer the user chose for this remote.

The master often runs on the computer being followed, and goes down with it. It sends `heartbeat` (and a websocket ping) every 10 seconds, so a client that hears nothing for 25 can take the connection for dead. Treat 30 seconds without the master as `offline`, unless the last state was `asleep`.

To let the user choose what your client does, say so in `hello`, or later with `client-info`:

```json
{
  "type": "hello", "protocolVersion": 4, "role": "remote",
  "client": {
    "type": "my-app", "version": "1.0.0",
    "powerBehaviors": [
      { "id": "display-off", "label": "Turn display off", "defaultStates": ["screen-off", "asleep", "offline"] },
      { "id": "command", "label": "Run command", "mode": "change",
        "settings": [{ "key": "command", "label": "Command", "type": "string" }] }
    ]
  }
}
```

| Behavior field | |
|---|---|
| `id`, `label` | Required. |
| `description` | One line under the label. |
| `mode` | `held` (default) applies while the computer is in one of the away states the user picks, and is then undone. `change` is done on every change, `active` included. The user turns it on or off, and it starts off. |
| `settings` | What the user sets for it, as for an [action](plugin-system.md#action-settings). |
| `defaultStates` | `held` only: the away states (`screen-off`, `asleep`, `offline`) it applies in until the user chooses. |

The editor shows these and saves the choice in `device.settings.powerBehaviors`, by behavior id: `{ "display-off": { "states": ["asleep"] }, "command": { "enabled": true, "settings": { … } } }`. Anything left out is at its default. The client does the work itself, so it still can when the master is gone.

## How a computer knows

| | Display | Sleep |
|---|---|---|
| Linux | The kernel's display state (`/sys/class/drm`), checked every second | logind, through `gdbus`. `systemd-inhibit` holds sleep until the master has been told. |
| Windows | Power manager notifications, through PowerShell | The same |
| macOS | Workspace notifications, through `osascript` | The same |
