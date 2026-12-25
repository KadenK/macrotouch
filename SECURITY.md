# Security

## Reporting a problem

Please don't open a public issue. Report it through [GitHub's private form](https://github.com/KadenK/macrotouch/security/advisories/new), or by email to macrotouch@kadenkeep.com, with the version, your system, and the steps to see it happen. You'll get an answer as soon as possible, and credit in the release notes if you want it. Please give me time to release a fix before you share the details.

Fixes go into the next release. Only the latest release is supported.

## What MacroTouch protects

MacroTouch runs commands on your computer when a device on your network asks it to, so who may ask matters most.

- **Every device is paired.** The first editor needs a setup code from the computer itself. Later devices are confirmed in an editor, by matching a number. Each gets its own secret, which the computer keeps only as a hash. A browser holds it in an `HttpOnly` cookie, another computer in its data folder. A device can be revoked at once under **Devices**.
- **Connections are encrypted.** Other devices use HTTPS with a certificate authority made for your install, limited to private addresses. Plain HTTP is off unless you turn it on.
- **Other websites can't use a paired browser.** Requests and websockets from another origin are refused.
- **Uploads are checked.** Custom images are checked by content, and scripts are taken out of SVGs.

## What it doesn't

- **An editor can do anything.** It can run any command on every connected computer and install plugins. Pair as editors only devices you would leave unlocked beside the computer.
- **A remote can run the macros on its screens,** with a value for those that take one, such as a slider's. It sees their names, looks and live readings, but not the command, text or address behind them, and can't change them or run other actions. Use the screens a remote is allowed to show to keep things apart. Macros are saved unencrypted in the data folder, so don't put a password in one.
- **Plugins aren't sandboxed.** One runs with your user's permissions, on every connected computer. Install only plugins you trust.
- **Plugin settings aren't secret.** Every paired device receives them. Tokens belong in a plugin's secrets, which only the computers that run it get. The main computer holds a new one for a computer that is offline until it connects.
- **Programs you run yourself are trusted.** Anything running as your user can read MacroTouch's data folder and control it.
- **Updates are as safe as the GitHub account they come from.** The app installs one only when you choose to, and compares its checksum, but that comes from GitHub too. The packages aren't signed.
- **It isn't made for the internet.** Keep it on a private network, or put something in front that signs people in.

The certificate is downloaded over plain HTTP the first time, so compare its fingerprint with the one in **Settings → Connection** before trusting it. See [Connections](docs/configuration.md#connections).
