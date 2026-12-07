# Auth rework: implementation plan

This replaces the MAC-15 shared token (merge `6f4eff2`) with per-device pairing. The work builds forward, with no revert, and lands in one go, not in phases.

- Design: [Claude Doc](https://claude.ai/artifact/9VTgGg5hX7VUdTbBNwy97q)
- C4 flows: `docs/architecture/4-flows/{claim-install,pair-device,enroll-action-server,revoke-device}.c4`

## Decisions (2026-12-06)

- **No address-based trust.** Every client authenticates, including clients on the master's own computer. The `Origin` check stays: its hostname must match the `Host` header's hostname, and the port is ignored.
- **Homelab.** Auth must fully support a master on a separate host, with remote action servers and browser editors. A homelab install doesn't exist yet: Electron stays local-master only, and the master URL stays hardcoded.
- **Roles.** Protocol roles are `editor`, `remote` and `action-server`. `controller` becomes `remote` and `node` becomes `action-server`. "Node" now means any paired device.
- **Equal editors.** Any paired editor may do everything an editor can, including installing, removing and configuring plugins and setting plugin secrets.
- **Routes.** Routes are `/`, `/pair`, `/editor` (+ `/editor/settings`, `/editor/devices`) and `/remote`. Old routes are not redirected. `/` redirects by pairing state. Editors may load `/remote`, which is how Electron's MacroPad window gets in.
- **Setup code.** 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, shown as `XXXX-XXXX`, and compared case-insensitively with the dash ignored. Five wrong tries mint a new code.
  - The code is printed to the console and written to `<dataRoot>/bootstrap.json` (mode 0600), which is deleted once the install is claimed.
  - Electron reads the file and claims automatically. If the install is already claimed and Electron has no cookie, Electron pairs as an editor like any browser.
- **Cookie.** `mt_device=<secret>; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000` (400 days). It is re-set on every authenticated page load. `Secure` is added when `x-forwarded-proto: https` (only for the flag, never for access).
- **Pairing mode.** The pairing panel on the Devices page (opened with **Pair a device**) sends `pair-heartbeat` every 10 s. Pairing mode is on while any editor's last heartbeat is under 20 s old, and is capped at 10 minutes from when it turned on. After the cap, heartbeats don't re-enable it until `resume-pairing`. If the mode turned off because heartbeats stopped, the next heartbeat starts a fresh window.
- **Pair requests.** One pending request at a time; others get `pairing-busy`. A request expires 60 s after it is made. Each request gets one number-match attempt (5 distinct 2-digit numbers, 10–99). Tickets are one-time and last 60 s.
- **Enrollment tokens.** One-time, valid for 15 minutes.
- **Local action server.** The master's launcher passes a fresh `MACROTOUCH_ENROLL_TOKEN` on every spawn. The action server uses it only when it has no saved secret.
  - On `not-paired` or `revoked`, the action server deletes its secret and exits with code 78. The launcher doesn't restart on 78, so a revoked local action server stays down until the master restarts.
- **CLI.** Included in this rework. The master listens on `<dataRoot>/control.sock` (mode 0600), or the named pipe `\\.\pipe\macrotouch-<sha1(dataRoot) first 12 hex chars>` on Windows. It speaks JSON lines.
  - Commands: `devices list`, `devices revoke <id>`, `enroll-token`, `setup-code reset`. The reset is allowed even when claimed, as lockout recovery.
  - Run with `node .out/master/index.mjs cli <cmd…>`, or `pnpm cli <cmd…>` in dev.
- **Remote settings.** Included in this rework:
  - `name`
  - `defaultScreenId`
  - `keepAwake`: Wake Lock when available, otherwise a tiny muted looping video, only while enabled.
  - `orientation` (`any` / `portrait` / `landscape`): a real lock where the browser allows it, otherwise the layout is rotated.
  - `allowedScreenIds`: enforced by the master. Snapshot and patches are filtered, and `view-screen` and `macro-trigger` outside the allowed screens are refused.
- **Health endpoint.** `GET /api/health` is public, for Electron's "is a master running" probe. `/api/ip` becomes editor-only.

## Protocol (`packages/shared/protocol`, `packages/shared/types/device.ts`)

This part is written first and is the contract for everyone else. The full shapes are in the source.

- `hello`: `EditorHello`, `RemoteHello {screenId?}` and `ActionServerHello {secret, nodeId, label, platform, catalog, plugins?, local?}`. Browsers send no secret: their cookie rides on the websocket upgrade.
- **Pre-auth messages** (no `hello` needed):
  - claim: `claim {code}` → `claimed {ticket}`
  - pair request: `pair-request {role, label}` → `pair-pending {requestId, expiresAt}` → `pair-choices {requestId, choices}`
  - pair answer: `pair-answer {requestId, choice}` → `pair-result {ok, ticket?}`
  - enrollment: `enroll {token, nodeId, label}` → `enrolled {deviceId, secret}`
- **Editor → master:** `pair-heartbeat`, `resume-pairing`, `pair-decision {requestId, accept}`, `create-enrollment-token {label?}`, `update-device {id, name?, settings?}`, `revoke-device {id}`, `quit`.
- **Master → editors:** `pairing-mode {on, expiresAt?, capped}`, `pair-prompt {requestId, role, label, ip, userAgent, expiresAt}`, `pair-challenge {requestId, answer}`, `pair-closed {requestId, outcome}`, `enrollment-token {token, expiresAt}`, `devices {devices}`.
- **Master → a remote or editor about itself:** `device-update {device}`.
- **Snapshot fields:**
  - every browser role: `device` (self)
  - editors: `devices`
  - remotes: the state filtered to their allowed screens
- **Removed:** `regenerate-token`, `pairing-token`, `Snapshot.pairingToken`, `hello.token`, the `invalid-token` error code.
- **New error codes:** `not-paired`, `revoked`, `bad-origin`, `wrong-role`, `pairing-closed`, `pairing-busy`, `pair-expired`, `pair-failed`, `bad-code`. Clients treat these as fatal (stop reconnecting): `unsupported-protocol-version`, `not-paired`, `revoked`, `bad-origin`, `wrong-role`.
- `PROTOCOL_VERSION` goes to 3.

## HTTP (master)

| Path | Who | Notes |
| --- | --- | --- |
| `/` | anyone | 302 to `/editor` for an editor cookie, `/remote` for a remote cookie; otherwise the app shell (claim page or chooser) |
| `/pair` | anyone | requester UI |
| `/editor`, `/editor/*` | editor | otherwise 302 to `/` |
| `/remote` | remote or editor | otherwise 302 to `/` |
| `GET /api/session` | anyone | `{claimed, claimOpen, pairingMode, device: DeviceInfo \| null}`. `claimed`: an editor exists. `claimOpen`: a setup code is live (unclaimed, or reopened by `cli setup-code reset`) |
| `POST /api/pair/complete` | holder of a ticket | body `{ticket}`; sets the cookie and returns `{device}` |
| `GET /api/health` | anyone | `{ok: true}` |
| `GET /api/ip` | editor | no CORS |
| `/macro-images/baked/*` | remote or editor | |
| `/api/macro-image*`, `/macro-images/originals/*` | editor | |
| `/plugins/*` | anyone | |
| built assets | anyone | |

- Any other extensionless path gets a 302 to `/`.
- Remove `?token`, `x-pairing-token` and `Access-Control-Allow-Origin: *`, except on `/plugins/*`.
- In dev, Nuxt proxies `/api`, `/macro-images` and `/plugins` to the master (`nitro.devProxy`), so everything is same-origin.

## Websocket gate (master)

1. On upgrade:
   - If `Origin` is present and its hostname differs from the `Host` header's hostname: `bad-origin`, then close.
   - Otherwise authenticate the `mt_device` cookie into a device record, which may be null.
2. Before `hello`, only the pre-auth messages are accepted. `claim` works only while unclaimed. `pair-request` works only while pairing mode is on.
3. `hello`:
   - `editor` needs an editor record.
   - `remote` needs a remote or editor record.
   - `action-server` needs a secret matching an action-server record. The record's `nodeId` must equal `hello.nodeId`; it is bound at enrollment.
   - No record gives `not-paired`. The wrong role gives `wrong-role`. Both close the socket.
4. **Per-role permissions:**
   - State commands, plugin management, device management, pairing approval and `quit` are editor-only.
   - `macro-trigger` and `view-screen` are for editors and remotes, with remotes limited to their allowed screens.
   - Action-server messages are as today.
5. **Revocation and activity:**
   - `revoke-device` deletes the record and sends `revoked` to that device's sockets, then closes them.
   - Editors get `devices` on every change.
   - `lastSeenAt` and `lastAddress` are updated on `hello` and on close.

## Work split

Workers own the files listed for them and nothing else.

| Slice | Worker | Owns |
| --- | --- | --- |
| 0. Protocol + plan | me | `packages/shared/protocol/*`, `packages/shared/types/device.ts`, this file |
| A. Master | Codex `gpt-6.1-terra` high | `src/master-server/*` (device store, pairing service, http, gateway, validate, index, launcher, control socket + CLI, fixtures), `package.json` `cli` script |
| B. Web app | Sonnet medium | `src/app/**`, `nuxt.config.ts` |
| C. Action server + Electron | Codex `gpt-6.1-terra` medium | `src/action-server/master-link.ts`, `src/action-server/index.ts`, `src/electron/*` |
| D. Tests | Sonnet high, after A | `scripts/protocol-check.mjs`, `scripts/ui-check.mjs` |
| E. Docs | Haiku, after A–C | `docs/regression-checklist.md` section E, C4 files, design doc decided list |

Verification: `pnpm build:master`, `pnpm build:action` and `pnpm generate`, then `node scripts/protocol-check.mjs --spawn`, which starts its own master on 14321/14322 with a temporary data directory and short timings. `ui-check.mjs` needs a packaged app (`pnpm dist`).

Local tooling gaps, all present before this rework:
- `typescript` and `@types/node` aren't direct dev dependencies, so `pnpm typecheck:protocol` and `pnpm build:sdk` can't find `tsc`.
- `vue-tsc` isn't installed.
- The generated ESLint config ignores the server code and fails to parse some `.vue` files.
