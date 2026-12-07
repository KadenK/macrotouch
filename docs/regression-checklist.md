# MacroTouch Regression Checklist

This is the behavior contract for MacroTouch as it exists today. It describes **what the app
does**, not **how it does it**, so that it survives the
[MAC-11](https://linear.app/macrotouch/issue/MAC-11/re-architect-server-structure) re-architecture
of the server into Master Server / Action Server / Electron App.

## How to use this document

- Every MAC-11 ticket cites the item IDs it touches as its acceptance criteria. A ticket is done
  when its cited items still produce the same observable result as the recorded baseline.
- Item IDs are **stable**. Never renumber. If an item stops applying, strike it and leave the ID in
  place with a note pointing at the ticket that changed it.
- Expected results are written as **observables** — something visible in the UI, in `state.json`, in
  the server console, or as an effect on the operating system. Deliberately nothing here names a
  file, class, or module, because the refactor moves all of them.
- ⚠ marks **current behavior that looks like a bug**. It is recorded as-is on purpose. Do not "fix"
  it as part of a refactor ticket — that makes it impossible to tell *preserved* from *accidentally
  changed*. File a separate ticket if it should change.
- Results go in `docs/baseline-runs/`, not in this file, so that re-runs don't churn the contract.
  The reference baseline is
  [`2026-10-19-master-93e0004.md`](baseline-runs/2026-10-19-master-93e0004.md).
- The items that round-trip through the websocket are also covered automatically by
  `pnpm test:protocol`. See [`testing-mac-40.md`](testing-mac-40.md) for how to run it and for
  the manual pass it does not replace.

## Environment under test

| Thing | Value | Notes |
| --- | --- | --- |
| Web apps | port `4321` | Served by the master server (`.out/master`); in dev, `nuxt dev` binds `4321` and the master's HTTP API moves to `4323`. Electron probes `/api/health` and starts the master if nothing answers |
| WebSocket server | port `4322` | overridable via `WS_PORT` / `NUXT_WS_PORT` |
| State file | `~/.macroTouch/state.json` | overridable via `MACROTOUCH_DATA_DIR`, else `XDG_DATA_HOME` |
| Setup code | `bootstrap.json` in the data directory | Written with the printed setup code, deleted once the install is claimed. See PA-20 |
| Launch modes | `pnpm dev` (browser only, starts Nuxt and the master), `pnpm dev:electron`, `pnpm electron:preview`, packaged `pnpm dist` | Several items behave differently with and without the Electron shell — each says which |

A full baseline needs **two passes**: once against an existing `state.json`, and once with
`MACROTOUCH_DATA_DIR` pointed at an empty directory, because first-run behavior is its own path.

---

## A. Startup and persistence (`ST`)

**ST-01 — Cold start with no state file.** Point `MACROTOUCH_DATA_DIR` at an empty directory and
start the app. The data directory is created, the editor opens, and a screen named `Screen` exists
with the default grid from Settings. No error dialog.

**ST-02 — State file is created on first change.** From ST-01, make any edit. `state.json` appears
in the data directory, pretty-printed with 2-space indent, containing `macros`, `screens` and
`settings`. Since MAC-40 the master seeds `settings` from `createDefaultSettings()`; before that
they arrived implicitly because every client edit re-sent the whole state.

**ST-03 — State survives an app restart.** Create a screen and at least one macro, quit the app
fully, start it again. Screens, macro placement, macro names/icons/colors, action parameters and
settings are all exactly as they were.

**ST-04 — State is loaded before the first paint of content.** On restart, the editor does not
briefly show an empty state and then auto-create a second `Screen`. Screen count after restart
equals screen count before.

**ST-05 — Corrupt state file.** Replace `state.json` with invalid JSON and start the app. ⚠ The
read fails, the error is logged to the server console, and the app starts with **empty** state —
the corrupt file is not backed up, and the first subsequent edit overwrites it.

**ST-06 — Unwritable data directory.** Make the data directory read-only and start the app. The app
still starts and is usable; the save failure is logged to the console only, with no UI indication.

**ST-07 — Port already in use.** Start a second instance while the first is running (or occupy
`4322` with another process). The websocket server logs that the port is in use and skips startup
rather than crashing the app. ⚠ It then logs `WebSocket server started on port 4322` anyway — the
success line is printed unconditionally, so the log claims a server that isn't listening.

**ST-08 — Save is non-blocking.** Rapidly make ~20 edits in a row. The UI stays responsive and the
final `state.json` matches the final in-app state.

---

## B. State sync between clients (`SY`)

**SY-01 — State on connect.** Open a second client (another browser tab, or a phone). It receives
the current full state immediately on connecting, without the first client doing anything.

**SY-02 — Edit propagates to all clients.** Edit a macro name in the editor. Every other connected
client shows the new name without a reload.

**SY-03 — Deletions propagate.** Delete a macro and then a screen. Both disappear on every other
connected client.

**SY-04 — Settings propagate.** Change a default in Settings and save. Other connected clients
receive the new settings.

**SY-05 — Reconnect after server restart.** With a client open, restart the app's server. The
client reconnects on its own with backoff and reapplies the snapshot it receives, so the layout
comes back without a reload. While a retry is pending it shows a "Reconnecting…" banner, so a
stale layout reads as stale. A phone that was asleep or off the network reconnects as soon as it is
visible or back online rather than waiting out the backoff.
~~⚠ The client does **not** reconnect automatically — there is no retry. The page must be
reloaded. Any triggers attempted in the meantime are silently dropped.~~ Changed by
[MAC-48](https://linear.app/macrotouch/issue/MAC-48/websocket-reconnect).

**SY-06 — Concurrent edits.** Edit from two clients at once. Each client sends a command naming
only what it changed, so edits to different macros, screens or settings all survive. Two clients
editing *the same* entity still resolve last-write-wins on that entity alone.
~~⚠ Last write wins at the top level — the whole `macros`/`screens`/`settings` map from the last
client to broadcast replaces the previous. No merge, no conflict warning.~~ Changed by
[MAC-40](https://linear.app/macrotouch/issue/MAC-40/migrate-to-hellosnapshot-and-commandstate-patch-protocol);
see [`baseline-runs/2026-10-19-mac-40.md`](baseline-runs/2026-10-19-mac-40.md).

**SY-07 — Malformed message is rejected.** Send a non-JSON or type-less websocket message. The
server logs a warning and stays up; other clients are unaffected. Since MAC-40 the offending
client also receives `{ type: 'error', error: { code: 'invalid-message' } }` naming the problem;
before MAC-40 it received nothing.

**SY-08 — A client never executes actions.** Confirm that a `macro-trigger` broadcast does not
cause the desktop editor's browser context to attempt the action. Only the host process executes.

**SY-09 — A refusal stops the retry loop.** Point a client at a master speaking a different
protocol version. The client receives `unsupported-protocol-version`, stops retrying, and shows the
reason instead of reconnecting in a loop. The same holds for `not-paired`, `revoked`, `bad-origin` and
`wrong-role` (PA-42). Added by
[MAC-48](https://linear.app/macrotouch/issue/MAC-48/websocket-reconnect).

**SY-10 — Edits made while disconnected are lost.** ⚠ Stop the master, edit a macro in the editor,
then let the client reconnect. The edit never reached the master, and the snapshot that arrives on
reconnect replaces it with no warning. The "Reconnecting…" banner is the only signal that edits
will not stick. Consistent with SY-06 — the master owns the state — but the window is now longer,
because before MAC-48 the client stayed dead until someone reloaded it.

---

## C. Screens (`SC`)

**SC-01 — Create a screen.** `Add Screen` on the home page opens a modal titled **Create Screen**.
Saving adds the screen, selects it in the dropdown, and renders its grid.

**SC-02 — New screen defaults.** A newly created screen uses the default grid size and background
color from Settings, with black default macro icon color and white default macro background.

**SC-03 — Edit a screen.** `Edit Current Screen` opens a modal titled **Edit Screen** pre-filled
with the current name, rows, columns, background color and the two default macro colors. Saving
applies all of them.

**SC-04 — Grid size clamping.** Enter rows/columns of `0` and of `99`. Both are clamped into the
range 1–20 on save.

**SC-05 — Growing a grid preserves macros.** Increase rows and columns on a screen that has macros.
Existing macros stay in their original row/column; new cells are empty.

**SC-06 — Shrinking a grid.** Place a macro in the last column, then reduce the column count below
it. ⚠ The macro's placement is dropped from the row and the macro record itself is left behind in
`macros` with no screen referencing it. It is not recoverable by growing the grid back.
Since MAC-40 the drop is persisted immediately, because normalization moved into the master; before
MAC-40 the clamp ran only on the client and `state.json` kept the stale placement until some later
edit pushed the normalized state back.

**SC-07 — Delete a screen.** Deleting prompts with a native `confirm()` naming the screen. Cancel
leaves everything untouched.

**SC-08 — Delete cascades to its macros.** Confirming the delete also deletes every macro placed on
that screen; they do not survive as orphans. Macros on other screens are unaffected.

**SC-09 — Selection after delete.** After deleting the selected screen, the first remaining screen
is selected. Deleting the last screen leaves the empty state (`No screens yet. Create one to
begin.`).

⚠ Note for SC-09: with zero screens, a reload of the home page auto-creates a `Screen` again
(see ST-01), so "no screens" is not a state that survives a refresh.

**SC-10 — Screen dropdown.** The dropdown lists every screen by name, in insertion order, and
switching selection swaps the rendered grid.

---

## D. Macros (`MC`)

**MC-01 — Create a macro.** Tap an empty cell in the editor. A modal titled **Create Macro** opens,
pre-filled with name `New Macro`, the home icon, and the screen's default icon/background colors.
The first action in the list is pre-selected.

**MC-02 — Macro lands in the tapped cell.** After saving, the macro renders in the cell that was
tapped, not elsewhere.

**MC-03 — Edit a macro.** Tapping a filled cell in the editor opens **Edit Macro** with that
macro's current name, icon, colors, action and parameter values.

**MC-04 — Icon picker.** The icon picker opens, is searchable, and selecting an icon updates the
preview in the modal and the cell after save.

**MC-05 — Colors.** Changing icon color and background color updates the live preview and persists
to the cell.

**MC-06 — Switching action type resets parameters.** Change the selected action in the modal. The
parameter fields are replaced with the new action's fields; values for keys that don't exist on the
new action are dropped. ⚠ Keys with the same name carry over between actions.

**MC-07 — Parameter field types render correctly.** String, enum (dropdown), executable path, file
path and key-combo capture each render their own input per the selected action.

**MC-08 — Delete a macro.** Deleting prompts with a `confirm()` naming the macro. Cancelling keeps
it. Confirming empties the cell and removes the macro from state.

**MC-09 — Macro with no action.** A macro can be saved without a usable action. Triggering it logs
a warning on the host and does nothing. No crash, no UI error.

**MC-10 — Move a macro.** In the editor, drag a macro onto an empty cell of the same screen. The
source cell becomes empty, the target cell holds it, and the change persists across a restart.

**MC-11 — Move onto an occupied cell.** Dragging a macro onto a cell that already holds one swaps
the two. Neither macro is lost.

**MC-12 — Resize a macro.** In the editor, hover a macro: a thin two-tone border and a handle at the
bottom-right corner appear (visible even when the macro and screen backgrounds match). Drag the handle
to resize it to, say, 1x2, 2x1 or 3x3. A preview shows the cells it will cover, never more than fit
(grid edge, other macros). The covered cells disappear, the macro fills the area on the editor and the
remote, and the size persists across a restart. Escape cancels a drag in progress. Resizing back to
1x1 restores the single cell.

**MC-13 — Editing keeps the size.** Saving a resized macro's settings does not reset its size.

**MC-14 — Move a resized macro.** Dragging a macro that covers several cells keeps the cell you grabbed
under the pointer, and shows where it will land. It lands if the cells are free, or swaps with the one
macro in the way if each fits the other's place; otherwise the drop is refused and nothing changes.

**MC-15 — Covered cells.** A cell covered by a larger macro cannot be given a new macro. Shrinking a
screen under a resized macro draws it cut to the new grid; growing the screen again restores its size.

**MC-16 — Readout macro (value face).** Step-by-step: [`testing-readouts.md`](testing-readouts.md).
A macro whose action reports a `text` reading is drawn with
the value face instead of the icon face, with no icon: the reading fills the cell and a tap still
runs the action. Before the first reading arrives, and whenever it cannot be read, the cell shows
`–` rather than going blank. **Text Size** `Fit to cell` shrinks longer values to fit on one line,
down to a floor; past that the value is ellipsised (`Some Very Long Trac…`) rather than shrinking
away to nothing or spilling over the edge. The fixed sizes ellipsise the same way. **Before Value**
and **After Value** wrap the reading (`$`, `°C`) and count toward the fitted size. Check at several
macro sizes — a 1x1 cell is where the ellipsis shows first.

---

## E. Pairing and device access (`PA`)

The wire-level gates in this section (origin, role, claim, pairing and refusals) are also covered automatically by `scripts/protocol-check.mjs --spawn`. The steps below cover what needs a real browser and a real phone.

**PA-01 — Pairing panel lists interfaces.** On `/editor/devices`, **Pair a device** opens a panel that lists every non-internal IPv4 interface, with
Ethernet first, then Wi-Fi, then others. The first is badged **Primary**. Only an editor can open it (PA-30).
⚠ The sort matches interface names against Linux/Windows naming (`eth`, `enp`, `wlan`, `wlp`, …).
macOS names its interfaces `en0`/`en1`, which match neither list, so on macOS every interface sorts
as "other" and the ordering is just enumeration order. The **Primary** badge is therefore not
meaningful on macOS.

**PA-02 — No network.** With all LAN interfaces down, the pairing panel shows `No private LAN IPv4 addresses
found.` rather than an error or an empty list.

**PA-03 — API failure.** If the interface lookup fails, the pairing panel shows `Could not detect local
network interfaces.`

**PA-04 — URL shape.** Each listed URL is `http://<interface ip>:<port of the current page>/`. It
carries no token. The URL opens `/`, which asks the device what it is (PA-19).

**PA-05 — QR code for the selected interface.** The selected card renders a QR code; others don't.
Clicking a different card moves the QR to it. The QR encodes the same URL as the card.

~~**PA-06 — Pair by typing the URL.** Type the listed URL into a phone browser on the same LAN,
query string and all. The phone lands on the runtime screen showing the current layout, with no
further step. Type the listed URL into a phone browser on the same LAN, with
`?token=<the token from pairing.json>` appended. Changed by [MAC-32](https://linear.app/macrotouch/issue/MAC-32/client-token-in-connect-page-qrurl-and-token-handling-on-the-phone): the advertised URL now carries
the token, so there is nothing left to append by hand.~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-19.

~~**PA-07 — Pair by scanning the QR.** Scan the QR code with the phone camera. Same result as PA-06 —
this is the path the milestone is judged on, and it should take no step beyond the scan.~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-19.

~~**PA-08 — The editor is not reachable from another device.** From the phone, request `/`, `/home`,
`/settings` and `/connect` with no token. Each returns **401** and the page reads "This device is
not paired". With a valid `?token=`, each loads.
From the phone, request `/`, `/home`, `/settings` and `/connect`. All redirect (302) to
`/screen`. The editor and settings are not reachable from a remote device. Changed by
[MAC-39](https://linear.app/macrotouch/issue/MAC-39/extract-master-into-a-standalone-process-no-behavior-change):
`server/middleware/ipRedirect.ts` was removed and role routing moved to the URL the client is
given, rather than a server-side check of its IP. The master then served every route to every
client, so a remote device that navigated to `/home` or `/settings` by hand did reach the editor —
recorded at the time in [`baseline-runs/2026-10-22-mac-42.md`](baseline-runs/2026-10-22-mac-42.md).
Changed again by [MAC-31](https://linear.app/macrotouch/issue/MAC-31/server-pairing-token-and-websockethttp-enforcement), which closed that gap with the pairing token.
Note the boundary is now the token, not the role: a device holding a valid token may still open
`/home`. Restricting a paired phone to `/screen` is not something either ticket claims.
⚠ Check this against a built master (`pnpm build && pnpm start:master`, or a packaged app).
Under `pnpm dev` the pages come from `nuxt dev` on 4321 while the master's HTTP sits on 4323, so
nothing gates them and every route loads from any device. The websocket gate (PA-13) applies in
every mode; only the page gate is absent in dev.~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-30.

~~**PA-09 — Local requests reach the editor.** On the host, `/settings` and `/connect` load
normally. `/` redirects to `/home`. Changed by [MAC-39](https://linear.app/macrotouch/issue/MAC-39/extract-master-into-a-standalone-process-no-behavior-change): the IP-based redirect was replaced with a
chooser page at `/` ("What is this device?") offering **Editor** and **Controller**. Both links
still reach their page.~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-31.

**PA-10 — Phone reflects live edits.** With the phone connected, add a macro on the host. It appears
on the phone without a reload.

~~**PA-11 — The token is minted on first run.** Start the master against an empty data directory.
`pairing.json` appears beside `state.json`, readable only by the owner, holding one random token.
Restart: the same token is still there. The token never appears in `state.json`, which is sent to
every client in full. Added by [MAC-31](https://linear.app/macrotouch/issue/MAC-31/server-pairing-token-and-websockethttp-enforcement).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-20.

~~**PA-12 — Local clients never need the token.** On the host, `/home`, `/screen` and `/connect` all
load with no query parameter, and the desktop app connects as before. This is decided by the real
socket address, not by a header — a remote request claiming `X-Forwarded-For: 127.0.0.1` is still
refused. Added by [MAC-31](https://linear.app/macrotouch/issue/MAC-31/server-pairing-token-and-websockethttp-enforcement).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-31.

~~**PA-13 — A stale token is refused and does not retry.** Point a phone at
`/screen?token=<wrong>`. The page is refused with 401. A client that gets as far as the websocket
with a bad token receives `invalid-token`, is disconnected, receives no state, and stops retrying
(SY-09). Added by [MAC-31](https://linear.app/macrotouch/issue/MAC-31/server-pairing-token-and-websockethttp-enforcement).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-42.

~~**PA-14 — Regenerating the token drops paired devices.** With a phone connected, have a local
editor send `regenerate-token`. `pairing.json` changes, the phone is disconnected, and its old
token is refused on the next attempt. Local clients stay connected throughout, and a remote client
cannot trigger the regeneration. Added by [MAC-31](https://linear.app/macrotouch/issue/MAC-31/server-pairing-token-and-websockethttp-enforcement); driven from **Settings → Pairing → Regenerate**
since [MAC-32](https://linear.app/macrotouch/issue/MAC-32/client-token-in-connect-page-qrurl-and-token-handling-on-the-phone), which also confirms it on the page once the master hands back the new token.
⚠ There is no UI for this yet. Exercised by `pnpm test:protocol`.~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-41.

~~**PA-15 — Page assets stay open.** A remote request for a bundled script or stylesheet succeeds
without a token; only pages (`/screen`, `/home`, anything with no extension or ending `.html`) are
gated. The token travels in the page URL, and an asset reveals nothing beyond the bundle a paired
client already downloads. Added by [MAC-31](https://linear.app/macrotouch/issue/MAC-31/server-pairing-token-and-websockethttp-enforcement).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-30.

~~**PA-16 — The phone keeps its token.** After pairing, the token is in this device's local storage
and stays on the URL as the app navigates, so a reload or a move between routes does not land on a
refusal. Scanning a newer QR code replaces what is stored rather than being ignored — that is how a
phone re-pairs after PA-14. Added by [MAC-32](https://linear.app/macrotouch/issue/MAC-32/client-token-in-connect-page-qrurl-and-token-handling-on-the-phone).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-32.

~~**PA-17 — The refusal says what to do about it.** A phone whose token the master rejects covers the
screen with "This device is not paired" and points at the Connect page, rather than leaving a stale
layout that looks live but does nothing. It names the two cases differently: a token that went
stale (PA-14) and a device that arrived with none. The reconnect banner (SY-09) is suppressed
underneath it, so the reason is given once. Added by [MAC-32](https://linear.app/macrotouch/issue/MAC-32/client-token-in-connect-page-qrurl-and-token-handling-on-the-phone).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-42.

~~**PA-18 — The Regenerate button is local-only.** **Settings → Pairing** appears on the host editor
and on no other client, since the master tells only a local editor the token and accepts
`regenerate-token` from nowhere else. A paired phone that opens `/settings` sees the rest of the
page with no Pairing section. Added by [MAC-32](https://linear.app/macrotouch/issue/MAC-32/client-token-in-connect-page-qrurl-and-token-handling-on-the-phone).~~ Removed by the per-device auth rework (`docs/auth-rework-plan.md`): see PA-30.

**PA-19 — Phone opens the URL.** Type the listed URL into a phone browser on the same LAN, or scan the
QR code. The phone lands on `/`, which shows the "What is this device?" chooser with **Remote** and
**Editor**. If the master is not yet claimed, `/` shows the setup code entry instead (PA-20). No token
or extra step is needed.

**PA-20 — First-run claim.** Start the master against an empty data directory. The setup code, shown
as `XXXX-XXXX`, is printed to the console and written to `bootstrap.json` in the data directory, which
is readable only by the owner. Open `/` in a browser, enter the code and submit. Expected: the browser
becomes the first editor and lands on `/editor`. `bootstrap.json` is deleted.

**PA-21 — Setup code is case-insensitive.** Enter the code in lower case, with or without the dash.
Expected: it is accepted the same as the printed form.

**PA-22 — Five wrong tries mint a new code.** On `/`, enter a wrong setup code five times. Expected:
after the fifth wrong try, a new code is printed to the console and written to `bootstrap.json`, and
the old code no longer works. The new code claims the install as in PA-20.

**PA-23 — Electron claims by itself.** On a fresh install, launch the Electron app. Expected: it reads
`bootstrap.json`, claims the install and opens `/editor` with no typing. If the install is already
claimed and Electron has no cookie, it pairs as an editor like any browser (PA-29).

**PA-24 — Pair a phone as a remote.** On the host, open Devices, press **Pair a device** and leave the panel open. Its heartbeat
turns pairing mode on. On the phone, open `/` and pick **Remote**. Expected: a popup on the editor
shows the role, label, IP and user agent of the phone. Confirm it. The editor then shows a two-digit
number, and the phone shows five choices. Tap the matching choice. The phone is paired and lands on
`/remote` with the layout.

**PA-25 — Editor requests carry a stronger warning.** Repeat PA-24 with the phone picking **Editor**.
Expected: the popup for an editor request shows a stronger warning that the device will be able to do
everything an editor can, including plugins and their secrets. The rest of the flow is the same.

**PA-26 — One attempt only.** During PA-24, tap a wrong number on the phone. Expected: pairing ends at
once and the phone shows that pairing failed. Repeat with **Reject** on the editor. Expected: pairing
ends at once. In both cases the phone must start a new request.

**PA-27 — Pairing closed, busy and expired.** With no editor's pairing panel open, a phone's request is
refused with `pairing-closed`. While one request is pending, another phone's request is refused with
`pairing-busy`. A request that is not answered within 60 s expires (`pair-expired`), and the phone must
start again.

**PA-28 — Pairing mode is capped at 10 minutes.** With the pairing panel open, pairing mode stays on. After
10 minutes it turns off even though the panel is still open, and heartbeats do not turn it back on.
Press **Resume pairing** to open a new 10-minute window. Pressing **Stop pairing** or leaving the page turns pairing off once its
heartbeat is 20 s old. Opening the panel again starts a fresh window. A request already on screen can still be
answered after the panel closes.

**PA-29 — Pair a second editor.** On an unpaired browser, open `/` and pick **Editor**. Expected: the
editor request is approved on an editor's pairing panel with the stronger warning (PA-25). After the number
match (PA-24), the new browser lands on `/editor` and can open Settings and Devices.

**PA-30 — Route gates.** Expected for each device type:
- `/` sends a paired editor to `/editor` and a paired remote to `/remote`. An unpaired device stays on `/`.
- `/editor`, `/editor/settings` and `/editor/devices` load for an editor only. Anyone else
  is sent to `/`.
- `/remote` loads for a remote or an editor. Anyone else is sent to `/`.
- Any other path, such as `/home` or `/settings`, is sent to `/`.
- `/pair` loads for anyone.
- `/api/ip` returns the interface list for an editor and is refused for anyone else.
- `/api/health` and the bundled assets load for any device, paired or not.

**PA-31 — No trust by address.** Every device needs a cookie, including the master's own computer. On the
host, open `/editor` in a fresh browser profile. Expected: it is sent to `/`. A remote request that claims
`X-Forwarded-For: 127.0.0.1` or a LAN address gets no access without a cookie.

**PA-32 — Device cookie.** After pairing, check the `mt_device` cookie in devtools. Expected: `HttpOnly`
is set, `SameSite=Lax` is set, and the expiry is about 400 days away. `Secure` is set only when the
request arrives with `x-forwarded-proto: https`. Load any authenticated page and the expiry is set again,
so the cookie is refreshed on use. Page scripts cannot read the cookie (`document.cookie` does not show it).

**PA-33 — Foreign Origin is refused.** Open a websocket from a page whose Origin hostname differs from the
`Host` header's hostname. Expected: the socket receives `bad-origin` and is closed. Only the hostname is
compared, so the same host on another port is accepted.

**PA-34 — A remote cannot connect as an editor.** A paired remote that sends an editor `hello` is refused
with `wrong-role`, and the socket closes. The remote keeps working as a remote.

**PA-35 — Devices page: grouping, name and default screen.** `/editor/devices` has a tab each for
**Remotes**, **Editors** and **Action servers**, each with its count, and opens on **Remotes**. Rename a remote and set its default
screen. Expected: the new name shows on every editor's Devices page at once, and the remote opens on its
default screen.

**PA-36 — Keep awake and orientation.** On a remote, turn on **Keep awake**. Expected: the screen stays on.
On HTTPS the Wake Lock API is used. Without it, a tiny muted looping video keeps the screen awake. Turning
it off stops this. Set **Orientation** to `portrait` or `landscape`. Expected: where the browser allows a
lock, the screen locks; otherwise the layout is rotated to match. `any` releases the lock.

**PA-37 — Allowed screens are enforced by the master.** On a remote, allow only one screen. Expected: the
remote receives only that screen in its state. A `view-screen` or `macro-trigger` for any other screen is
refused by the master, even if the page is edited.

**PA-38 — Revoke a device.** On the Devices page, revoke a paired remote. Expected: the remote's sockets
close and it shows the "removed by an editor" screen. Its cookie no longer works, and it must pair again
(PA-24) to come back. The device is gone from every editor's Devices page.

**PA-39 — Add an action server.** On the Devices page, choose **Add action server**. Expected: an
enrollment token is shown once, and it is valid for 15 minutes. Start the action server with
`--enroll <token>` or `MACROTOUCH_ENROLL_TOKEN=<token>`. It enrolls and appears on the Devices page.
Expected: the token works once only; a second use, or a use after 15 minutes, is refused.

**PA-40 — The local action server enrolls itself.** Start the master. Expected: the launcher spawns the
local action server with a fresh enrollment token, and it appears on the Devices page with no step. It
keeps its saved secret across restarts. If it is revoked, it deletes its secret and stops, and it stays
down until the master restarts.

**PA-41 — CLI.** With the master running, `pnpm cli devices list` lists each device with its ID.
`pnpm cli devices revoke <id>` revokes that device, as in PA-38. `pnpm cli enroll-token` prints an
enrollment token, as in PA-39. `pnpm cli setup-code reset` prints a new setup code, and it works even
when the install is claimed; use it to recover from a lockout. In a built master, the same commands run as
`node .out/master/index.mjs cli <cmd…>`.

**PA-42 — The refusal screen stops reconnecting.** A device refused with `not-paired`, `revoked`,
`bad-origin` or `wrong-role` shows a refusal screen that gives the reason. It does not retry, and it does
not show the "Reconnecting…" banner (SY-09). A `not-paired` device points the user to `/`.

---

## F. Runtime screen (`RT`)

**RT-01 — Trigger a macro from the phone.** Tap a macro on the phone. The action runs on the host
computer.

**RT-02 — Trigger is fire-and-forget.** ⚠ The phone shows no success, failure or pending state after
a tap, whatever the action does. The only evidence is the OS-level effect plus the host console.
Any item below that says "the action runs" is verified on the host, not on the phone.

**RT-03 — Trigger an unknown macro.** Trigger a macro that was deleted on another client moments
earlier. The host logs an unknown-macro warning; nothing executes and nothing crashes.

**RT-04 — Empty cells are inert.** Tapping an empty cell on the runtime screen does nothing.

**RT-05 — Runtime is not editable.** Tapping a macro on the runtime screen triggers it and never
opens the edit modal.

**RT-06 — Swipe changes screens.** With more than one screen and `Swipe to change screens` on, a
horizontal swipe moves to the next/previous screen and wraps around at both ends. A toast names the
screen for ~1s.

**RT-07 — Swipe thresholds.** A swipe is only recognized when it travels more than 60px
horizontally, completes within 600ms, and is at least 1.5× more horizontal than vertical. Slower or
shorter drags do nothing.

**RT-08 — Swipe does not trigger a macro.** A swipe that starts on a macro changes the screen
without firing that macro.

**RT-09 — Swipe disabled.** With `Swipe to change screens` off, swiping does nothing and macros
still trigger normally.

**RT-10 — Fullscreen attempt.** With `Attempt to Fullscreen` on, the runtime tries to enter
fullscreen on load. If the browser refuses without a gesture, a `Tap anywhere to enter fullscreen`
hint and toast appear, and the next tap enters fullscreen and clears the hint.

**RT-11 — Fullscreen disabled.** With the setting off, no fullscreen attempt and no hint.

**RT-12 — Runtime with zero screens.** ⚠ Opening the runtime when no screens exist renders a blank
surface with no message (unlike the editor's empty state).

---

## G. Actions (`AC`)

Actions execute on the **host** process. Several branch per platform; record each cell of the grid
separately and mark untested platforms as **not verified** rather than leaving them blank.

| ID | Action | macOS | Windows | Linux |
| --- | --- | --- | --- | --- |
| AC-01 | Shell Command | `$SHELL` via `exec` | `%COMSPEC%` via `exec` | `$SHELL` via `exec` |
| AC-02 | Launch App — URL | `open` | `start ""` | `xdg-open` |
| AC-03 | Launch App — application | `open -a "<path>.app"` | `start "" "<path>"` | spawn binary directly |
| AC-04 | Send Notification | `terminal-notifier` | SnoreToast | `notify-send` |
| AC-05 | Key Combo | `osascript` System Events | PowerShell `SendKeys`; `keybd_event` when the combo has the Windows key | `xdotool`, falling back to `ydotool` |
| AC-06 | Type Text | `osascript` keystroke | PowerShell `SendKeys` | `xdotool type`, falling back to `ydotool type` |
| AC-07 | Multimedia Control | `osascript` (Music/Spotify, else media keys) | PowerShell media keys (`SendKeys`), nothing to install | `playerctl`; volume via `wpctl` → `pactl` → `amixer` |
| AC-10 | System Stats | `os` counters; battery via `pmset`; memory via `vm_stat` | `os` counters; battery via `Win32_Battery` | `os` counters; battery and memory via `/proc` and `/sys` |
| AC-11 | Now Playing | `osascript` (Music, then Spotify) | not supported — reads blank | `playerctl metadata` |
| AC-10 | Open URL | `open` | `rundll32 url.dll,FileProtocolHandler` | `xdg-open` |
| AC-11 | Open File or Folder | `open` | `explorer.exe` | `xdg-open` |
| AC-12 | Set Clipboard | `pbcopy` | `clip` | `wl-copy` on Wayland, else `xclip` |


**AC-01 — Shell Command.** A command with an observable side effect (e.g. writing a file) runs and
produces that effect. An empty or missing command logs a warning and does nothing. Include a quoted
argument, such as a file name with a space (`type nul > "mt check.txt"` on Windows,
`touch "mt check.txt"` elsewhere): on Windows, quoted commands used to fail.
⚠ The command string is passed to the shell unquoted and unescaped — shell metacharacters in the
field are interpreted. That is current behavior and the field is trusted input.

**AC-02 — Launch App, URL branch.** An `http(s)://` target opens in the default browser via the
platform opener, with or without the Electron shell. A custom scheme (e.g. `mailto:`) is also treated as a URL — anything matching
`scheme:` counts.

**AC-03 — Launch App, application branch.** On macOS a `.app` bundle path launches that app; a
non-`.app` path is run as a raw binary. On Windows a path launches via `start`. Arguments in the
`Arguments` field are appended. An empty `App` field logs a warning and does nothing.

**AC-04 — Send Notification.** An OS notification appears with the given title and message,
defaulting the title to `MacroTouch` when blank, with or without the Electron shell (including
plain `pnpm dev`). If the OS refuses it, the failure is logged as an error.

**AC-05 — Key Combo.** Capture a combo (e.g. `cmd+c` / `ctrl+c`), trigger it, and confirm the
receiving app saw the keystroke. Modifier aliases (`ctrl`/`control`, `cmd`/`command`/`meta`/`win`,
`alt`/`option`) all resolve. Named keys (`enter`, `tab`, `space`, `backspace`, `delete`, `escape`,
arrows) work as well as plain characters. On Windows, also try a Windows-key combo such as `win+e`
(opens File Explorer): it must press the Windows key, not type `#e`.
⚠ On macOS this requires Accessibility permission for the host app; without it the combo silently
does nothing.

**AC-06 — Type Text.** Focus a text field and trigger. The exact text is typed, including
characters that are special to the underlying mechanism (`{`, `}`, `^`, `%`, `~`, `+`, quotes).
Same Accessibility caveat as AC-05.

**AC-07 — Multimedia Control.** Each of `PlayPause`, `NextTrack`, `PreviousTrack`, `VolumeUp`,
`VolumeDown`, `Mute` has its effect. Volume steps by 5% per trigger on macOS and Linux. On Windows
it presses the system volume key, so it steps by the OS amount (2%) and shows the volume overlay.
⚠ macOS `Mute` only mutes — repeating it does not unmute, unlike every other platform where mute
toggles.
⚠ macOS prefers Music, then Spotify, and only sends media keys if neither is running, so the
behavior depends on what is open.

**AC-10 — System Stats.** A macro bound to System Stats draws as a value face (MC-16) and shows a
live reading for the chosen `stat`. `CPU` shows a percentage that climbs while the computer is
busy; it reads blank for the first second, since a percentage needs two samples to exist.
`Memory` shows used over installed (`18.4 / 24 GB`), counting cache the OS would hand back as
available — not `os.freemem()` alone, which reports a healthy Mac or Linux box as ~99% full.
`Battery` shows a percentage, or blank on a machine with no battery. Tapping the macro runs
nothing; it only refreshes the reading.

**AC-11 — Now Playing.** With a track playing in Music or Spotify (macOS) or any MPRIS player
(Linux), a Now Playing macro shows `Artist — Title` and follows a track change within a second or
two. With nothing playing it reads blank. A track with no artist shows just the title. Tapping it
does nothing on purpose — the readout sits next to the media buttons, and a mis-tap must not stop
the music.
⚠ macOS needs Automation permission for the host app to ask Music or Spotify; without it the
reading stays blank. Each query is capped at two seconds, so a player that never answers slows the
reading rather than wedging it.
⚠ Windows has no equivalent and always reads blank; the action logs "unsupported platform" once.

**AC-08 — Unknown action id.** A macro referencing an action id that no longer exists logs a
warning on trigger and does nothing.

**AC-09 — Failing action does not take down the host.** Trigger a Shell Command that exits non-zero
and a Launch App pointing at a nonexistent path. Both log an error and the app keeps serving, with
subsequent triggers still working.

**AC-10: Open URL.** An `http(s)://` URL opens in the default browser, not the file manager. Any
other scheme (e.g. `file:`, `mailto:`) is refused with an error and nothing opens. A blank or
malformed URL is also refused.

**AC-11: Open File or Folder.** A file opens in its default app and a folder opens in the file
manager. On Windows, a path written with `/` still opens the right place. A path that does not
exist is refused with an error.

**AC-12: Set Clipboard.** Trigger, then paste: the exact text is on the clipboard, including
non-ASCII text (e.g. `café ✓`) and multiple lines.
⚠ On Linux, AC-10 and AC-11 need `xdg-open`, and AC-12 needs `wl-copy` (Wayland) or `xclip`
(X11). Without them the action fails with a spawn error. Stock WSL Ubuntu has none of these.

---

## H. Settings page (`SE`)

**SE-01 — Page reflects stored settings.** Opening Settings shows the stored background color, grid
size, and the two working toggles.

**SE-02 — Save persists and navigates.** `Save` writes the settings, broadcasts them, and navigates
to `/editor`.

**SE-03 — Cancel.** ⚠ `Cancel` resets the form fields to the stored values but **stays on the
Settings page** — it does not navigate away.

**SE-04 — Unsaved changes are discarded on navigation.** Changing a field and navigating away
without saving leaves the stored settings unchanged.

**SE-05 — Grid size clamping.** Rows/columns are clamped into 1–20 on save, matching SC-04.

**SE-06 — Default background color applies to new screens only.** Changing it does not recolor
existing screens.

**SE-07 — Default grid size applies to new screens only.** Same as SE-06.

**SE-08 — `Swipe to change screens` is live.** Toggling it and saving changes runtime behavior on
already-connected devices (see RT-06/RT-09).

**SE-09 — `Attempt to Fullscreen` is live.** Toggling it and saving changes runtime behavior on the
next runtime page load.

~~**SE-10 — Inert toggles.** ⚠ `Button haptics` is rendered but **not wired to anything**. It does not persist, does not survive a page
reload, and has no effect. This is current behavior, not a regression — do not implement them
inside a MAC-11 ticket.~~ Removed by [MAC-45](https://linear.app/macrotouch/issue/MAC-45): haptics is wired; SE-13 covers it.

**SE-12 — `Start on boot` is live (desktop app only).** Toggling it registers or removes an OS login
item (Linux: `~/.config/autostart/macrotouch.desktop`). At login the app starts hidden in the tray
when the tray icon is enabled. The toggle reflects the OS state on launch. Not covered by `test:ui`.

**SE-11 — Settings round-trip.** Save settings, restart the app, reopen Settings. The working
toggles (including `Button haptics`), color and grid size are as saved.

**SE-13 — `Button haptics` is live.** With the toggle on, pressing a macro on a paired Android
phone gives a short vibration; with it off, there is none. The setting saves immediately, survives
a restart, and reaches already-connected devices. iOS Safari has no vibration API, so nothing
happens there either way. Persistence is covered by `test:ui`; the vibration itself is manual.

---

## I. Electron shell (`EL`)

**EL-01 — App launches.** `pnpm dev:electron` (dev) and `pnpm electron:preview` (production
build) both open a window on the editor, after the master server is up.

**EL-02 — Single instance.** Launching a second copy focuses and restores the existing window
rather than opening a new one.

**EL-03 — Server shutdown on quit.** If the app started the master, quitting leaves no orphaned
master process, and ports `4321`/`4322` are free afterwards. A master that was already running (or
started by hand) is left running.

**EL-04 — External links.** A Launch App URL action opens in the system browser, not inside the
Electron window.

~~**EL-05 — Notification server.** While the shell is running, the notification endpoint on `4323` is
listening and AC-04 produces a real OS notification.~~ Removed by MAC-11: notifications no longer
go through Electron; AC-04 covers them.

**EL-06 — Packaged build.** `pnpm dist` produces an artifact in `.out/electron/` that launches
and passes ST-03, PA-19 and one action end to end.

---

## J. Custom macro images (`IM`)

**IM-01 — Upload each supported format.** In the macro editor, pick a PNG, JPEG, WebP, GIF and SVG
file in turn. Each uploads, shows a preview in the crop dialog, and can be saved to a macro. The
macro shows the image on the editor screen and on a connected remote.

**IM-02 — Rejected file type.** Pick a file that is not one of the five formats (for example a
`.bmp` or a `.txt` renamed to `.png`). The dialog shows an error, nothing is added to the macro,
and the macro keeps its previous look.

**IM-03 — Oversize file.** Pick an image larger than 10 MB. It is rejected with an error that
names the size limit, and the macro is unchanged.

**IM-04 — Animated GIF animates on the remote.** Use an animated GIF. The remote shows it moving
at its original speed. The editor preview also animates.

**IM-05 — SVG scripts are stripped.** Use an SVG that contains a `<script>` element and an
`onload` attribute. It shows as a plain graphic in the editor and on the remote, and the script
does not run (no alert, no network request, no console output from it).

**IM-06 — Crop per span.** For several macro sizes (1x1, 1x2, 2x2, 3x1 and so on), crop and
zoom the same image. The macro on the remote shows the same framing that the crop dialog showed for
that size. Changing the size and re-cropping updates the framing.

**IM-07 — Inset vs fill.** With **inset**, the whole cropped image sits inside the macro with
padding around it. With **fill**, the image covers the macro edge to edge. In both modes the image
is clipped to the macro's rounded corners.

**IM-08 — Transparent pixels show the background colour.** Use a PNG or SVG with transparent
areas and set a macro background colour. The transparent areas show that colour on the editor and
on the remote.

**IM-09 — Per-state images.** Give a macro one image for its normal state and another for its
alternate state, then use its state switch. The remote shows the image that matches the current
state, and switching back shows the first image again.

**IM-10 — Image survives a restart.** Set images on at least two macros, quit the app fully and
start it again. The editor and the remote show the same images as before, with no re-upload.

**IM-11 — Remote cannot fetch originals.** From a paired remote, open the original file address
for a macro image (`/macro-images/originals/<id>`). It is refused. The baked file address for the
same image (`/macro-images/baked/...`) loads without a credential prompt, so the remote's
own display works.

**IM-12 — Unused images are removed after the grace period.** Upload an image, save it to a macro,
then remove it from the macro. The image is still on disk right after the change. After the grace
period has passed and the app has run its cleanup, the original and baked files are gone.

---

## Appendix: quirk index

Current behavior that is surprising, recorded so the refactor preserves it knowingly. Each needs a
deliberate decision — preserve, or a separate ticket — before the matching MAC-11 ticket closes.

| Item | Quirk |
| --- | --- |
| ST-05 | Corrupt state file silently becomes empty state and is overwritten on the next edit |
| ST-06 | Save failures are console-only; the UI reports success |
| ST-07 | The "WebSocket server started" log line prints even when the port was already taken |
| PA-01 | Interface priority sort doesn't recognise macOS `en0`-style names; Primary badge is arbitrary there |
| ~~SY-05~~ | ~~No websocket reconnect; clients go stale until reloaded~~ — resolved by MAC-48 |
| SY-10 | Edits made while disconnected are dropped, then overwritten by the reconnect snapshot |
| SY-06 | Concurrent edits are last-write-wins with no merge or warning |
| SC-06 | Shrinking a grid drops placements and orphans the macro records |
| SC-09 | "No screens" does not survive a reload — one is auto-created |
| MC-06 | Same-named parameter keys carry across a change of action type |
| RT-02 | Triggers are fire-and-forget; the phone never learns an action failed |
| RT-12 | Runtime with zero screens renders blank with no message |
| AC-01 | Shell Command is passed to the shell unescaped |
| AC-05/06 | macOS needs Accessibility permission; without it, input actions fail silently |
| AC-07 | macOS `Mute` does not toggle; behavior depends on Music/Spotify being open |
| AC-10 | Battery is blank on a machine without one, which is indistinguishable from a failed read |
| AC-11 | Now Playing is always blank on Windows, and on macOS without Automation permission |
| SE-03 | `Cancel` does not leave the Settings page |
| ~~SE-10~~ | ~~The `Button haptics` toggle is decorative and does nothing~~ (fixed by MAC-45) |
