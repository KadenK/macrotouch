# Tests

They use Node's own test runner. `pnpm test` runs all of them, and one file is `node --import tsx --test tests/steps.test.ts`. Start with the [general instructions](../AGENTS.md).

- **Test what someone would notice,** through the real thing where you can. `startServer` in `helpers/server.ts` starts a master and its action server on free ports, with a data folder of its own.
- **Name a test as a sentence** about what is true: "secrets set while a computer is offline reach it when it is back".
- **See it fail.** Undo your fix, run the test, and put the fix back. A test that passes both ways tests nothing.
- **Never use the real ports or data folder.** Use the helpers, and `tempDir` for files.
- **Wait for something to happen,** with `waitFor`, not for a fixed time. The CI machines are slow.
- **Clean up with `t.after`,** so that nothing keeps running when a test fails.
- CI runs them on Linux, Windows and macOS. Skip one on a system only if it can't work there.
- A test that fails sometimes has a cause. Find it. Don't add a retry or a longer wait.

There are no tests for the pages. Try those in a browser.
