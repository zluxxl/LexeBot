# LexeBot

A chat app for your own team of AI bots, running on your computer.

Every chat in the sidebar is a real agent. It runs through an agent program you already have signed in on your
machine, such as [Claude Code](https://claude.com/claude-code) or [Codex](https://github.com/openai/codex), and each
bot keeps its own name, look, model, memory, files and skills. You talk to the bots like contacts, put several of
them in one room, and approve what matters.

This repository is the **local edition**: the app and its server run on your computer. There is no account, no
sign-in and no hosted service behind it.

> **Status: beta, a personal project.** It is used daily on Windows 11. Nothing here is a finished product, and
> there are no ready-made installers: you build it from source.

## Where it comes from

LexeBot is a modified copy of [OpenMausBot](https://github.com/milind-soni/OpenMausBot) by Milind Soni and the
OpenMausBot contributors, used under the Apache License 2.0. It is renamed, it does not contact the OpenMausBot
project's services, and it is not affiliated with or endorsed by that project. Most of the code and most of the
ideas are theirs. If you want the original, maintained app, go there.

What LexeBot changes:

- **Cut off from the original services.** The original project's hosts are blocked at start
  (`electron/local-only.mjs`), and its analytics, update check, announcements, plans, Cloud and sponsor offers are
  switched off. Connections to the AI providers you choose stay as they are.
- **German first.** The interface is German by default, with a complete German language file; the other
  languages of the original are still there.
- **Its own look.** Ten simple glass figures for the bots, an own app icon, themes and display settings
  (accent colour, density, corners, text size, message style).
- **Naming a new bot.** A new bot asks for its name, figure and colour before it is made.
- **Several bots at once.** In a room, two or more bots named with `@` work at the same time.
- **A phone layout** for windows narrower than 768 px.
- **A microphone picker**, and speech through your own OpenAI key.

Changed files carry the note `LexeBot: changed from OpenMausBot`; new files start with
`LexeBot: this file is new, not part of OpenMausBot`. The rename itself is done by `scripts/lexebot-rename.mjs`.

## What is not in here

- No account service and no Cloud: the edition that signs in to a private server is not published.
- No phone app.
- No update feed: the app never looks for updates. To ship installers of your own, see `electron/updater.mjs`
  and `electron-builder.yml`.
- No `enterprise/` folder. The original keeps a source-available layer there under a separate license; it is
  removed, and the server runs as the open-source edition.

## Run it from source

You need **Node 24 or newer**, **pnpm** (through `corepack`), and at least one agent program installed and signed
in, for example `claude` or `codex`. They show up in the model picker by themselves.

```sh
git clone https://github.com/zluxxl/LexeBot.git
cd LexeBot
corepack pnpm install
```

On Windows, one script starts the server, the interface and the desktop window, on ports that do not collide with
an installed OpenMausBot:

```powershell
scripts\start-local.ps1
```

On any system, the three parts can be started by hand, each in its own terminal:

```sh
corepack pnpm dev:server    # the server, on 127.0.0.1:8799
corepack pnpm dev           # the interface, on http://127.0.0.1:5199
corepack pnpm dev:desktop   # the desktop window; keep the two above running
```

Your data stays on your computer, in `~/.lexebot` and in the app's own data folder. The first start makes a
default bot that introduces itself, which uses a little of whatever plan your agent program runs on.

Build an installer:

```sh
corepack pnpm package:win      # Windows installer, unsigned
corepack pnpm package:mac      # macOS, needs the Xcode tools; not tried in this fork
corepack pnpm package:linux    # Linux x64; not tried in this fork
```

The package scripts call a bare `pnpm`, so it has to be on your `PATH` (`corepack enable pnpm`).

## Checks

```sh
corepack pnpm typecheck
corepack pnpm lint
node scripts/generate-locale.mjs --check
corepack pnpm exec vitest run <folder or file>
```

Typecheck, lint and the language check pass. The test suite is the original's, and part of it fails on purpose
here: those tests check features that LexeBot switches off (the original's Cloud, plans, update check, help
links). Many end-to-end tests are skipped on Windows and run on Linux only. Run the tests of the folder you
changed instead of the whole suite.

## Finding your way

| Folder | What it holds |
|---|---|
| `src/` | The interface (React). |
| `server/` | The local server: bots, chats, memory, tools, and one driver per agent program in `server/drivers/`. |
| `electron/` | The desktop app around both. |
| `shared/`, `packages/` | Types and protocol shared by the parts. |
| `skills/` | Skills that ship with the app. |
| `docs/`, `apps/docs/` | The original project's documentation and user guide. |

The documentation in `docs/` and `apps/docs/` is inherited from OpenMausBot with the name replaced. It describes
the original's features, some of which are switched off here. Treat it
as background on how the code works, not as a description of LexeBot. Its screenshots and recordings are not
included, so picture links in those pages lead nowhere.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems privately, as [SECURITY.md](SECURITY.md)
describes, not in a public issue.

## License

Apache License 2.0, see [LICENSE](LICENSE). [NOTICE](NOTICE) names the original work and the bundled third-party
parts, and [LICENSING.md](LICENSING.md) says what that means for names and logos. The names OpenMausBot and
MausBot and the original mascot belong to their owners and are not used by this project.

---

## Kurz auf Deutsch

LexeBot ist eine Chat-App für ein eigenes Team von KI-Bots, die auf dem eigenen Computer läuft. Jeder Chat ist ein
echter Agent, der über ein bereits angemeldetes Programm wie Claude Code oder Codex arbeitet. Diese Fassung ist die
lokale Ausgabe: ohne Konto, ohne Anmeldung und ohne Server im Hintergrund. LexeBot ist eine veränderte Kopie von
OpenMausBot (Apache-Lizenz 2.0) und steht mit diesem Projekt in keiner Verbindung. Der Stand ist Beta; fertige
Installer gibt es nicht, die App wird aus dem Quelltext gebaut.
