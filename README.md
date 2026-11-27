<div align="center">

# LexeBot

**A chat app for your own team of AI bots, running on your computer.**

<img src="docs/images/figures.png" alt="The ten glass figures a bot can wear: Dot, Bean, Curl, Bear, Cat, Drop, Sprout, Imp, Cloud and Flame" width="860">

</div>

Every chat in the sidebar is a real agent. It runs through an agent program you already have signed in on your
machine, such as [Claude Code](https://claude.com/claude-code) or [Codex](https://github.com/openai/codex), and each
bot keeps its own name, look, model, memory, files and skills. You talk to the bots like contacts, put several of
them in one room, and approve what matters.

This repository is the **local edition**: the app and its server run on your computer. There is no account, no
sign-in and no hosted service behind it.

> **Status: beta, a personal project.** It is used daily on Windows 11. Nothing here is a finished product.

**[Download for Windows](https://github.com/zluxxl/LexeBot/releases/latest)** (x64 installer, under *Assets*), or [run it from source](#run-it-from-source).

<div align="center">
<img src="docs/images/chat.png" alt="The LexeBot window: the bots and a group chat in the sidebar, and a chat in which the bot Nova drafts a newsletter with a comparison table" width="900">
</div>

## What you can do with it

### Give every job its own bot

Each bot is a contact with its own name, figure and colour, its own instructions, its own memory and its own
files. One writes, one plans, one keeps the numbers. You pick the model per bot from the agent programs signed in
on your computer. A reply can hold lists, tables and code, and the composer offers a likely next answer that you
take with <kbd>Tab</kbd>.

<div align="center">
<img src="docs/images/new-bot.png" alt="The New bot dialog: a name, ten figures and twelve colours to choose from" width="760">
</div>

### Put several bots in one room

A group chat is a room for a piece of work. You bring a bot in with `@`, and when you name two or more they work
at the same time. Every bot sees what the others said, so the planner, the designer and the bookkeeper build on
each other instead of answering in separate windows.

<div align="center">
<img src="docs/images/room.png" alt="A group chat named Launch week, in the dark Lexe Gold theme, where three bots answer in turn" width="900">
</div>

### Let them work, and decide what they may do

- **Approval levels.** Four levels per bot, from asking before every action to full access. What a bot asks
  arrives as a card in the chat.
- **A chief of staff.** The first bot, LexeBot, knows the others. Give it a task and it hands the work to the bot
  that fits, and it looks in when a run stops.
- **Memory.** A bot keeps notes about you and its work between conversations, in plain files you can read and
  edit.
- **Skills.** Reusable instructions a bot loads when a task calls for them. You can write your own.
- **Automations.** A bot can run on a schedule, for example a report every weekday morning, with nobody typing.
- **Files and pages.** Bots work in their own folders, show what they made in the chat, and can publish a small
  page or app that you open inside LexeBot.
- **Connected apps and keys.** Keys are kept in a vault. Apps such as mail or calendar connect through your own
  Composio key.
- **Voice.** Dictate a message, have a reply read aloud, or talk to a bot in a call, with your own OpenAI key.

These come from OpenMausBot and are part of this build. Only some of them were tried again for this edition, so
expect rough edges, and see the documentation in `docs/` for how each one works.

### Make it yours

Some twenty themes, from quiet daylight to neon, plus your own accent colour, background, density, corners and
text size. A bot can also restyle the app for you when you ask it to.

<div align="center">
<img src="docs/images/themes.png" alt="Settings, Appearance: light or dark, and a grid of themes" width="900">
</div>

### Use it in a narrow window

Below 768 pixels the app switches to a phone layout: a list of your bots and rooms, a tab bar, and one chat at a
time.

<div align="center">
<img src="docs/images/phone-home.png" alt="The phone layout: the list of bots and rooms" width="270">
&nbsp;&nbsp;
<img src="docs/images/phone-chat.png" alt="The phone layout: one chat" width="270">
</div>

<sub>About the pictures: the interface is the real app, in English. The conversations are demo text, played by a
scripted stand-in for the agent program, so no real account was used to make them. The figure names in the first
picture are the German ones the app shows by default.</sub>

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
- No update feed: the app never looks for updates. To ship installers with a feed of your own, see
  `electron/updater.mjs` and `electron-builder.yml`.
- No `enterprise/` folder. The original keeps a source-available layer there under a separate license; it is
  removed, and the server runs as the open-source edition.

## Install on Windows

Take `LexeBot-<version>-setup.exe` from the [latest release](https://github.com/zluxxl/LexeBot/releases/latest) and run
it. It installs for your user only and needs no administrator rights.

- The installer is not code-signed, so Windows SmartScreen says "unknown publisher" on the first run. Choose
  *More info*, then *Run anyway*, or check the file against the SHA-256 in the release notes first.
- You still need an agent program installed and signed in, for example `claude` or `codex`; LexeBot finds it by
  itself.
- The app never looks for updates. For a newer version, download the next release and run it over the old one;
  your bots and chats stay.
- If you already use a LexeBot that signs in to an account, do not install this one over it: it would take that
  app's place and has no sign-in.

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
as background on how the code works, not as a description of LexeBot. The original's screenshots and recordings
are not included, so picture links in those pages lead nowhere. The pictures on this page are in `docs/images/`.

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
lokale Ausgabe: ohne Konto, ohne Anmeldung und ohne Server im Hintergrund. Jeder Bot hat einen eigenen Namen, eine eigene
Figur, eigene Anweisungen, ein eigenes Gedächtnis und eigene Dateien; mehrere Bots arbeiten in einem Gruppenchat
zusammen, und du legst fest, was sie ohne Rückfrage tun dürfen. LexeBot ist eine veränderte Kopie von
OpenMausBot (Apache-Lizenz 2.0) und steht mit diesem Projekt in keiner Verbindung. Der Stand ist Beta. Einen
Installer für Windows gibt es unter [Releases](https://github.com/zluxxl/LexeBot/releases/latest).
