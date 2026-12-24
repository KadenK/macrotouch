# Documentation

For everything in `docs/`, the READMEs and the changelogs. Start with the [general instructions](../AGENTS.md).

## Where things go

| | |
|---|---|
| [`configuration.md`](configuration.md) | Settings, environment variables, files, connections |
| [`plugins.md`](plugins.md) | The guide for a first plugin |
| [`plugin-system.md`](plugin-system.md) | The reference: everything a plugin can do |
| [`power-states.md`](power-states.md) | Remotes that sleep with the computer, and writing a client |
| [`SECURITY.md`](../SECURITY.md) | What is protected, and what isn't |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Setup, commands, checks, releasing |
| [`CHANGELOG.md`](../CHANGELOG.md) | What users and plugin authors notice, under "Unreleased" |
| [`packages/plugin-sdk/CHANGELOG.md`](../packages/plugin-sdk/CHANGELOG.md) | The same for the SDK |

Say a thing in one place, and link to it from the others.

## Writing

- Check every statement against the code. Try the commands and examples you write.
- Use short sentences and plain words. Say what it does for the reader, not how good it is.
- Describe how it is now. What changed belongs in the changelog.
- Leave out what the reader doesn't need. Don't add a page or a section nobody asked for.
- When you rename a heading, fix the links to it. `pnpm test` checks them.
- [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md), the licenses and the license terms in `CONTRIBUTING.md` are the maintainer's decisions. Don't change them unless asked.

## Diagrams

[`architecture`](architecture) has the C4 diagrams, written in [LikeC4](https://likec4.dev). Update them when a part is added or removed, or when parts start to talk to each other differently. The syntax is in [the LikeC4 skill](../.agents/skills/likec4-dsl/SKILL.md).

- `1-context`, `2-containers` and `3-components` have the parts, `4-flows` has one sequence per file. Kinds of elements are defined only in `spec.c4`.
- A container is a running process, a web app or stored data. A component is code inside one, named like its class or file. Steps belong only in flows.
- Descriptions are one plain sentence about what it does.
- Label an arrow with the call or the message, spelled as in the code.
- Check them with `pnpm exec likec4 validate docs/architecture`, and look at them with `pnpm run docs`.
