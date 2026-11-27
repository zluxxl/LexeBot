# Contributing

Thanks for looking. LexeBot is a personal project kept up in spare time, so please keep changes small and say
what you tried.

## Before you start

- For anything bigger than a fix, open an issue first and agree on the approach.
- One concern per pull request.
- LexeBot is a modified copy of [OpenMausBot](https://github.com/milind-soni/OpenMausBot). A bug that is also in
  the original is best fixed there; a fix that only makes sense for this fork belongs here.

## Setup

You need Node 24 or newer, pnpm through `corepack`, and for chatting with a bot at least one agent program
(`claude` or `codex`) installed and signed in.

```sh
corepack pnpm install
corepack pnpm dev:server    # the server, on 127.0.0.1:8799
corepack pnpm dev           # the interface, on http://127.0.0.1:5199
corepack pnpm dev:desktop   # the desktop window; keep the two above running
```

On Windows, `scripts\start-local.ps1` starts all three on their own ports.

## Checks before a pull request

```sh
corepack pnpm typecheck
corepack pnpm lint
node scripts/generate-locale.mjs --check
corepack pnpm exec vitest run <the folders you changed>
```

Part of the inherited test suite fails on purpose, because it checks features this fork switches off. Compare
against the main branch before you blame your change, and say in the pull request which tests you ran.

Never test against your real app or its data. [`docs/verification/README.md`](docs/verification/README.md)
describes how to start an isolated instance with a scripted fake agent.

## House rules

- Mark what you change: a changed file from the original gets a `LexeBot: changed from OpenMausBot` comment at the
  change, a new file starts with `LexeBot: this file is new, not part of OpenMausBot.` This keeps the fork
  comparable with the original and keeps the license notice honest.
- Texts people read go into `src/locales/en.json` and `src/locales/de.json`, then
  `node scripts/generate-locale.mjs --record-hashes`.
- Interface changes follow [DESIGN.md](DESIGN.md). Comments follow [AGENTS.md](AGENTS.md).
- Keys and tokens never go into logs, responses, events or command lines. Do not add anything that contacts a
  service the person did not choose.
- The upstream hosts in `electron/local-only.mjs` are spelled with their original names on purpose: that file
  blocks them.

## License

Contributions are made under the Apache License 2.0, see [LICENSING.md](LICENSING.md). No sign-off and no
contributor agreement is needed. Submit only code you wrote or have the right to contribute.
