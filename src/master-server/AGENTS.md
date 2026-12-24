# The master server

It decides who may do what, and it runs commands on people's computers through the action servers. [SECURITY.md](../../SECURITY.md) says what it promises. A change here must keep that true, or change it on purpose. Start with the [general instructions](../../AGENTS.md).

## Anything from the network is untrusted

- Every message goes through `validate.ts` first. The types in `packages/shared/protocol` are gone at run time, so a new message or field needs a check there.
- `gateway.ts` then checks the sender's role. A new message needs that too: decide whether an editor, a remote or an action server may send it.
- A bad message gets an error back. It must never throw, or stop the server.
- An HTTP route needs a paired device of the right role, unless pairing itself needs it. Requests from other origins stay refused.
- Limit what a stranger can make the server keep or do: sizes, counts and time.

## What a remote gets

A remote gets only the screens it is allowed to show, and how their macros look. `remote-view.ts` makes that copy. When you add a field to a macro, a screen, the settings or a reading, decide whether a remote needs it, and leave it out if it doesn't.

## State and files

- The state changes only through `StateStore.applyCommand`, which returns a patch or an error.
- Write a file under a temporary name, then move it with `replaceFile` from `packages/shared/replace-file.ts`. A crash must not leave half a file, and Windows needs the retries.
- Files that hold secrets, or the state, get mode `0600`. A device's secret is kept only as a hash.
- Never log a secret, a token, or what a macro types or runs.
- Don't import from Nuxt or Nitro. This runs without them.

Action servers on other computers may run an older version. See [packages/shared/AGENTS.md](../../packages/shared/AGENTS.md) before you change what they are sent.
