<p align="center">
  <img src="public/app-icon.svg" width="96" alt="Sagax app icon">
</p>

<h1 align="center">Sagax</h1>

<p align="center">
  <strong>A chat app for running a team of AI agents.</strong><br>
  Each bot runs a real agent engine on a computer of its own,<br>
  and nothing that matters happens without your approval.
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases"><img src="https://img.shields.io/github/v/release/pulsatrixtechnologies/sagax?include_prereleases&label=release&color=1084fe&cacheSeconds=300" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20iPhone%20%C2%B7%20iPad-2b2e3a" alt="Platforms: macOS, Windows, iPhone, iPad">
  <a href="#is-sagax-open-source"><img src="https://img.shields.io/badge/license-Apache%202.0%20%2B%20PolyForm%20NC-38d591" alt="License: Apache 2.0 core, PolyForm Noncommercial business features and Apple apps"></a>
  <a href="#what-stays-on-your-computer"><img src="https://img.shields.io/badge/telemetry-none-38d591" alt="No telemetry"></a>
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-macOS-1084fe?style=for-the-badge" alt="Download for macOS"></a>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-Windows-1084fe?style=for-the-badge" alt="Download for Windows"></a>
  <a href="mailto:hello@pulsatrix.ca?subject=Sagax%20TestFlight"><img src="https://img.shields.io/badge/TestFlight-iPhone%20%26%20iPad-2b2e3a?style=for-the-badge" alt="iPhone and iPad: TestFlight beta on invitation"></a>
</p>

<p align="center">
  <a href="#how-do-you-install-sagax">Install</a>
  &middot;
  <a href="docs/features.md">Feature tour</a>
  &middot;
  <a href="#can-sagax-run-on-a-local-model">Local models</a>
  &middot;
  <a href="#how-does-an-organization-run-sagax">Self-host</a>
  &middot;
  <a href="#what-is-on-the-roadmap">Roadmap</a>
  &middot;
  <a href="#where-is-the-documentation">Docs</a>
  &middot;
  <a href="https://pulsatrix.ca">Website</a>
</p>

Sagax is a local-first chat app, with an open-source core, where your
contacts are AI agents: each bot runs an agent engine such as Claude Code,
Codex or Grok, or a local model, with its own memory, routines and computer,
and asks your approval before anything that matters.

It is made for a person who wants AI agents that do real work on their own
machine, and for teams and organizations that share bots on a server they
control. It runs on macOS and Windows as a desktop app, in a web browser, on
iPhone, iPad, Apple Watch and CarPlay, and as a self-hosted server.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.webp">
    <img src="docs/readme/hero.webp" alt="Animated: in the Sagax desktop app, a message to the bot Quill is typed and sent, a working line shows what it does, then its reply streams in; the sidebar lists bots wearing the owl and the shapes" width="900">
  </picture>
</p>

## Contents

- [What is Sagax?](#what-is-sagax)
- [What can you do with Sagax?](#what-can-you-do-with-sagax)
- [How does Sagax work?](#how-does-sagax-work)
- [Which platforms does Sagax run on?](#which-platforms-does-sagax-run-on)
- [Which AI providers and models does Sagax work with?](#which-ai-providers-and-models-does-sagax-work-with)
- [How do you install Sagax?](#how-do-you-install-sagax)
- [Can Sagax run on a local model?](#can-sagax-run-on-a-local-model)
- [How fast is a local model?](#how-fast-is-a-local-model)
- [How does an organization run Sagax?](#how-does-an-organization-run-sagax)
- [What stays on your computer?](#what-stays-on-your-computer)
- [What is on the roadmap?](#what-is-on-the-roadmap)
- [Where is the documentation?](#where-is-the-documentation)
- [Frequently asked questions](#frequently-asked-questions)
- [How do you contribute?](#how-do-you-contribute)
- [Is Sagax open source?](#is-sagax-open-source)

## What is Sagax?

Sagax is a chat app where your contacts are AI agents, called bots. You talk
to a bot the way you talk to a colleague, and the bot does the work: it runs
commands, edits files, browses the web, fills forms, publishes pages and uses
apps, and it asks you first when an action matters.

| Fact | Sagax |
|---|---|
| Kind of software | A desktop, web and mobile chat app for AI agents, with its own server |
| A bot | A name, a personality, an engine and a model, a memory, routines and a computer |
| Engines | Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, any ACP command line agent, an OpenAI-compatible endpoint or a local model |
| Platforms | macOS, Windows, web browser, iPhone, iPad, Apple Watch, CarPlay; Ubuntu desktop in beta; a server with Docker or npm |
| Account | None for solo use: everything stays on your computer |
| Telemetry | None |
| Languages | Ten: English, French, German, Spanish, Portuguese (Brazil), Japanese, Chinese (Simplified and Traditional), Hindi and Ukrainian |
| License | Apache License 2.0 for the core; PolyForm Noncommercial 1.0.0 for the business features and the Apple apps |
| Made by | Pulsatrix Technologies inc. |

## What can you do with Sagax?

You give work to bots in a chat, alone or in a group, and you follow, approve
and reuse what they produce. This is what the app does today.

- **Talk to a bot, and keep one conversation with it.** A working line shows
  what the bot is doing until its answer streams in. You can write while it
  works, start a new topic, listen to a reply and inspect each tool call.
- **Approve what matters, on a card.** A question or an approval is a card
  above the message box: Deny, Always allow or Allow once. You write rules
  such as "never send email without me", and the Inbox at the bell gathers
  what waits for you.
- **Give every bot a computer.** A bot works in an isolated Linux desktop on
  your machine, on your own computer through computer use, or in an isolated
  server environment. Its web work stays out of sight; your screen is used
  only when you ask, and that is always announced with a Stop button.
- **Choose the engine and the model.** Sign in with the subscription you
  already pay for. The model menu offers Auto, Fast, Expert and Heavy, then
  Custom for a provider and its model; Auto picks the right model per task.
- **Automate with routines.** Work runs on a schedule, when a webhook or an
  email arrives, on a GitHub event, or when a file or a command's output
  changes. Each run reports into its bot's conversation.
- **Work in groups and team rooms.** Mention a bot with `@` and it joins in.
  A room holds people and bots together, and each person's turns run with
  that person's own access.
- **Publish pages.** A bot proposes a page in the conversation; you publish
  it, share it and read its comments. Files, images and pages live in each
  bot's Library, with earlier versions kept.
- **Keep a memory.** Bots keep what they learn as notes you can read, edit
  and undo. The Memory page shows what is known, by kind and by source.
- **Speak instead of typing.** Dictation, read-aloud and calls with a bot
  work on the desktop and on iPhone and iPad. With a phone line, people can
  call or text your bot. A meeting notetaker for Google Meet and Zoom is an
  experimental feature.
- **Connect your tools.** Your Claude and Grok connectors, MCP servers,
  plugins and skills reach your bots, for every bot or for one. Other AI
  clients can send work to your bots through Sagax's own MCP server.
- **Keep secrets safe.** Logins, API keys and secure notes live in a vault
  on your system keychain. A bot fills a login only after you allow it, and
  a purchase waits on a card.

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/card-answer-light.webp">
  <img src="docs/readme/card-answer.webp" alt="Animated: the pinned card where the bot Pixel asks to run a git push is answered with Allow once; it folds into one line and the bot keeps working" width="100%">
</picture>
<p align="center"><sub><b>Approval cards</b>: Deny, Always allow or Allow once.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/routine-run-light.webp">
  <img src="docs/readme/routine-run.webp" alt="Animated: the routine Invoice reminders of the bot Ledger is run from its page; the run is listed under Runs while its result arrives in the conversation" width="100%">
</picture>
<p align="center"><sub><b>Routines</b>: on a schedule, on an event, or now.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/model-menu-light.webp">
  <img src="docs/readme/model-menu.webp" alt="Animated: the model menu opens on the modes Auto, Fast, Expert and Heavy; Custom lists the providers, then the models of one provider" width="100%">
</picture>
<p align="center"><sub><b>Models</b>: a mode, or a provider and its model.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/mascot-light.webp">
  <img src="docs/readme/mascot.webp" alt="Animated: the owl mascot of the bot Quill reacts while it works on a message, then when it is done" width="100%">
</picture>
<p align="center"><sub><b>Mascots</b> that move while the bot works.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/group-light.png">
  <img src="docs/readme/group.png" alt="A group named Launch room: the team lead bot Atlas reports the launch status, and the QA bot Scout answers when mentioned" width="100%">
</picture>
<p align="center"><sub><b>Groups</b>: mention a bot and it joins in.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/bot-page-light.png">
  <img src="docs/readme/bot-page.png" alt="The page of the bot Pixel: its owl mascot on a red banner, its name and title, the General, Outcomes, Knowledge and Analytics tabs, then its model, its appearance, what it asks before it acts, and its notifications" width="100%">
</picture>
<p align="center"><sub><b>A bot's page</b>: its model, its look and what it asks first.</sub></p>
</td>
</tr>
</table>

Every surface, with its captures: the [feature tour](docs/features.md) (the
chat and its cards, bots and their page, routines, models and Connections,
pages and the Library, skills and memory, voice and phone calls, the
computer, groups and team rooms, the vault and purchases, iPhone and iPad).

## How does Sagax work?

Sagax is a chat client and a server; the desktop app runs both on your
computer. When you write to a bot, the server starts a turn on that bot's
engine, shows what the engine does, and holds any action that needs you
until you answer its card.

1. **A bot is a folder and an engine.** The folder holds the bot's
   personality, rules, skills and memory. The engine is the vendor's own
   agent, signed in with your account, or a model endpoint.
2. **A message starts a turn.** The server sends your message to the
   engine with the bot's instructions and tools, and streams the working
   line and the reply into the bot's one conversation.
3. **Tools do the work.** The engine runs commands and edits files in the
   bot's computer, browses the web out of your sight, and calls the
   connectors you gave it.
4. **Approvals hold what matters.** Each bot has an approval level. An
   action above it becomes a card; Always allow saves a rule you can revoke
   in Settings. In an organization, the organization's Refuse and Ask first
   rules apply too.
5. **Routines start turns without you.** A schedule or an event starts a
   turn, and the result arrives in the bot's conversation.
6. **Your data stays where the server runs.** For solo use that is
   `~/.sagax` on your computer, encrypted at rest.

How each part of the code works is in [docs/code/](docs/code/).

## Which platforms does Sagax run on?

Sagax runs on macOS and Windows as a desktop app, in a web browser, on
iPhone and iPad, and as a server you host. The same bots and the same single
conversation per bot are on every device.

| Platform | What it is | How to get it |
|---|---|---|
| macOS, Apple silicon and Intel | Desktop app with its own server | [Latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest), signed and notarized |
| Windows, x64 and arm64 | Desktop app with its own server | [Latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest), installer or portable zip |
| Web browser | The same app, served by a Sagax server; it can be added to a phone's home screen | [Phone web app](docs/phone-web-app.md) |
| iPhone and iPad | Native app, paired with your computer or your server | TestFlight beta, on invitation: write to hello@pulsatrix.ca |
| Apple Watch | Part of the iPhone app: talk to a bot and answer its cards | With the iPhone app |
| In the car | Siri, calls and CarPlay, within Apple's CarPlay rules | [Sagax in the car](docs/ios-carplay.md) |
| Ubuntu 24.04, x86_64 | Desktop app, in beta | [Ubuntu desktop](docs/linux-desktop.md) |
| Android | Companion app to read and answer from the phone | Built from source: [android/](android/) |
| Server | For a server that stays on, or that several devices and people share | [One-line install with Docker](docs/install.md), or `npm install -g @pulsatrixtechnologies/sagax` |

<p align="center">
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/ios-iphone-chat-light.png"><img src="docs/readme/ios-iphone-chat.png" alt="iPhone conversation with the bot Pixel: the fix it made, and its approval card to push the branch, with Deny, Always allow and Allow once" width="260"></picture>
  &nbsp;
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/ios-ipad-chat-light.png"><img src="docs/readme/ios-ipad-chat.png" alt="iPad in landscape, laid out like the desktop app: the bot list beside the conversation with Pixel, who fixed a layout bug and waits for an answer" width="560"></picture>
</p>
<p align="center"><sub>The same bots and the same single conversation on iPhone and iPad.</sub></p>

## Which AI providers and models does Sagax work with?

Sagax works with the agent engines of the main AI vendors, with any
OpenAI-compatible endpoint and with models served on your own computer. You
bring your own account: a subscription, an API key or a local model.

| Kind | Examples | What you need |
|---|---|---|
| Agent engines | Claude Code, Codex, Grok, Gemini, Cursor, OpenCode | The subscription or account you already have; the engine signs in from the app |
| Any ACP agent | A command line agent that speaks the Agent Client Protocol | Its command, in [the engine settings](docs/custom-engines.md) |
| API endpoints | Any server in the OpenAI API format | Its address, and a key if it asks for one |
| Local models | Splash, Ollama, LM Studio, llama.cpp | A local model server; see [local models](#can-sagax-run-on-a-local-model) |
| Voice | xAI, OpenAI and ElevenLabs voices, or a speech server on your own computer | The account or key of the voice provider you choose |

- A provider's model list comes live from your own account, so a new model
  needs no update of the app.
- One bot has one main model, and Auto still picks per task: a short
  question runs on a fast model, code and long reads keep the main one.
- When an account reaches its usage limit, the turn continues at once on a
  backup engine or account.
- Settings > Account shows the accounts your bots use, what is connected
  and what needs setup.

Details: [engines](docs/custom-engines.md),
[composer modes](docs/model-modes.md), [local models](docs/local-models.md).

## How do you install Sagax?

Download the desktop app for macOS or Windows from the latest release, open
it, sign in one engine and create a bot. No account is needed for solo use.

### Download

| Platform | File, from the [latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest) |
|---|---|
| macOS, Apple silicon | `Sagax-X.Y.Z-arm64.dmg` |
| macOS, Intel | `Sagax-X.Y.Z-x64.dmg` |
| Windows, x64 and arm64 | `Sagax-X.Y.Z-setup.exe` (one installer for both) |
| Windows, portable | `Sagax-X.Y.Z-win-x64.zip` or `Sagax-X.Y.Z-win-arm64.zip` |
| iPhone and iPad | TestFlight beta, on invitation: write to hello@pulsatrix.ca |

1. Install and open Sagax. It asks at first launch how it should run: solo
   on this computer, or with your organization.
2. Sign in one engine, such as [Claude Code](https://claude.com/claude-code)
   or [Codex](https://github.com/openai/codex), or start a
   [local model](#can-sagax-run-on-a-local-model). Settings > Account shows
   what is connected and helps with the rest.
3. Create a bot and send it a first message. The
   [10-minute quickstart](docs/quickstart-msp.md) (in French) walks through
   it.

macOS builds are signed and notarized by Apple. The Windows installer is code
signed; if SmartScreen still warns, choose **More info**, then **Run
anyway**. Updates come only from this repository's releases and are always
confirmed, never silent; the Nightly channel is opt in, in Settings >
General.

### Build from source

Requirements: macOS or Windows, Node 24 or newer, pnpm, and one engine
signed in.

```sh
git clone https://github.com/pulsatrixtechnologies/sagax && cd sagax
pnpm install

pnpm dev:server    # Sagax server on 127.0.0.1:8799
pnpm dev           # the app in a browser, http://127.0.0.1:5199
pnpm dev:desktop   # the desktop app (keep the two commands above running)
```

```sh
pnpm typecheck && pnpm lint && pnpm test
pnpm package:fork:mac   # macOS build into release/
pnpm package:fork:win   # Windows build into release/
```

Every capture of this README comes from one command, `pnpm readme:shots`
([how](docs/features.md#about-these-captures)); `pnpm check:readme` fails when
the README shows a file that is not in `docs/readme/`.

## Can Sagax run on a local model?

Yes. Your bots can run on a model served by your own computer, through any
local server that speaks the OpenAI API format. Prompts and answers then stay
on your machine.

1. **Start a local model server.** For example
   [Splash](https://github.com/incoai/splash), an open-source engine by Inco
   AI for Apple silicon Macs (M3 or newer):

   ```sh
   brew install incoai/tap/splash
   splash serve --model unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M
   ```

   It is ready when it prints `Ready`, on `http://127.0.0.1:8000/v1`.
2. **Add it to Sagax.** Settings > Account > Add a provider > Another
   server: name `Splash`, address `http://127.0.0.1:8000/v1`, no key.
3. **Pick the model** in the chat bar's model menu, for a bot or for one
   conversation.

| Server | Usual address | |
|---|---|---|
| [Splash](https://github.com/incoai/splash) | `http://127.0.0.1:8000/v1` | add it (step 2) |
| [Ollama](https://ollama.com) | `http://127.0.0.1:11434/v1` | found by itself |
| [LM Studio](https://lmstudio.ai) | `http://127.0.0.1:1234/v1` | found by itself |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server` | `http://127.0.0.1:9337/v1` | found by itself on port 9337 |

Any other OpenAI-format server works by its address. Which engines run a local
model, the organization server case and what an error means:
[docs/local-models.md](docs/local-models.md).

## How fast is a local model?

On the one machine measured, a local model wrote a 400-word answer about as
fast as a cloud model. These are example results on that machine: a 14-inch
MacBook Pro with an Apple M3 Max (40-core GPU) and 128 GB of unified memory,
serving models with Splash, next to a cloud model through the same client.
Read them as orders of magnitude.

| One agent, an answer of about 400 words | Writing speed | First token | Full answer |
|---|---:|---:|---:|
| Claude Opus 5.5, in the cloud | about 105 tok/s | 1.2 to 1.6 s | 12.7 s |
| Qwen 3.6 35B, local | about 105 tok/s | 2.5 s | **10.1 s** |
| Qwen Flash Next, local | about 50 tok/s | 5.4 s | 23.2 s |

- **Sixteen agents at once** on Qwen 3.6 35B: 48.6 tok/s each (median), 141
  tok/s in all, sixteen four-turn tasks done in 181 s, no error.
- **Pictures and voice**: a 1024x1024 picture in 66 to 83 s; the first sound
  of a spoken answer in 0.72 s.
- **Limits**: one GPU is shared, so each agent slows down past two or three
  at once; no quality comparison with a cloud model was run.

Method, every table, and how to run the same measurements on your machine:
[docs/benchmarks.md](docs/benchmarks.md).

## How does an organization run Sagax?

An organization runs one Sagax server and its people join it from the app.
There are three ways to run Sagax: solo, with an organization, or on a
server of your own.

- **Solo, no server.** Everything stays on your computer: bots,
  conversations, memory and keys live in `~/.sagax`. No account is needed.
- **Organization (Sagax Business).** The app joins your organization's Sagax
  server and signs you in with your browser. Bots can be shared with people
  and teams, and each person who speaks to a bot pays for their own turn with
  their subscription, their key or the organization's key. Bots never run on
  the server itself: they work in the speaker's isolated server environment
  or on the speaker's own computer through the desktop app. What stays in
  your own environment is yours to set, with no administrator in the way. A
  solo app that joins an organization later can bring chosen bots along,
  with their conversations and memory.
- **A server of your own.** The desktop app runs its own server. For one that
  stays on when your computer is off, or that several devices share, one
  line installs it with Docker and prints a sign-in link
  ([docs/install.md](docs/install.md), or hand
  [SETUP_PROMPT.md](SETUP_PROMPT.md) to your coding agent):

```sh
curl -fsSL https://raw.githubusercontent.com/pulsatrixtechnologies/Sagax/main/install.sh | bash
```

`sagax update` moves it to the next release. The server and the command line
also install from npm: `npm install -g @pulsatrixtechnologies/sagax`. Guides:
[self-hosting](docs/self-hosting.md), [a personal server on a
VPS](docs/deploy-vps.md), [Kubernetes](docs/sandbox-kubernetes.md).

Sagax Business is the organization layer: the admin console, people and
teams, sign-in, organization policies (allowed engines, approval modes,
default models), shared keys and the activity log. It is provided by
Perspicax, a separate Pulsatrix product, and it is **closed source**. The
Sagax core in this repository is open source under the Apache License 2.0.
The business features and Apple apps are source available under a
noncommercial license. See [Is Sagax open source?](#is-sagax-open-source)
for the terms and exceptions.

## What stays on your computer?

For solo use, everything: bots, conversations, memory, files and keys stay in
`~/.sagax` on your computer, and Sagax sends no telemetry. A turn sends your
message to the AI provider you chose for that bot; with a local model, it
does not leave your machine.

- **No telemetry.** Sagax sends no analytics. A build check fails when a
  bundle names a blocked host.
- **Encrypted at rest.** Conversations, bot memory, attachments and event
  logs are sealed with a key per person; erasing a person makes their data
  unreadable, and search still works.
  ([content encryption](docs/content-encryption.md))
- **Keys stay out of the model.** The app only learns whether a key is set,
  never its value. A vault key can be sent by Sagax itself, bound to its
  sites, without the model seeing it.
- **Sensitive fields masked.** Passwords, codes and card numbers are masked
  in everything the model sees, screenshots and page reads included.
- **You approve, nobody else.** Only a bot's owner can approve its actions,
  and nobody reads another person's private or confidential thread. The
  action log shows every allowed, asked, denied or failed action.
- **Sign-in in your browser,** where passkeys and password managers work.

Report a vulnerability as described in [SECURITY.md](SECURITY.md).

## What is on the roadmap?

Seventeen themes, each with its state today. **Shipping now** is merged and
arrives with the next release; **Being built** has an open pull request or
work in progress; **Next** is decided and not started; **Later** is planned
and waits for a design choice. No date is promised.

| Theme | State | In one line |
|---|---|---|
| [Apple Watch](ROADMAP.md#1-apple-watch) | Shipping now | Read conversations, dictate a reply and answer cards from the watch. |
| [Voice calls and meetings](ROADMAP.md#2-voice-calls-and-meetings) | Shipping now | Calls that keep their context, can be searched and resume after a cut. |
| [Local models and providers](ROADMAP.md#3-local-models-and-providers) | Shipping now | A local model service is recognized and tested from its own page. |
| [Chat and pages](ROADMAP.md#4-chat-and-pages) | Shipping now | The Inbox as a tray at the bell, easier reading, and a page bar you arrange. |
| [Quick bar](ROADMAP.md#5-quick-bar) | Being built | Reach a bot from any app on a Mac; pointing at another app is in progress. |
| [Skills and connected tools](ROADMAP.md#6-skills-and-connected-tools) | Being built | Read a skill before adding it, and see which skill an answer used. |
| [One Memory for all your bots](ROADMAP.md#7-one-memory-for-all-your-bots) | Being built | What your bots know, kept as readable records with their sources. |
| [Phone calls in each bot's own voice](ROADMAP.md#8-phone-calls-in-each-bots-own-voice) | Being built | A call on a bot's phone line speaks with the voice set for that bot. |
| [Faster long histories](ROADMAP.md#9-faster-long-histories) | Being built | Conversations move to a database, so a long history opens quickly. |
| [Deep research](ROADMAP.md#10-deep-research) | Being built | A kept report from several sources, published as a page. |
| [Several people editing one page](ROADMAP.md#11-several-people-editing-one-page) | Being built | People write in the same page at the same time. |
| [Send an approved draft later](ROADMAP.md#12-send-an-approved-draft-later) | Being built | Approve an email or a message once, for the time you choose. |
| [iPad like the desktop](ROADMAP.md#13-ipad-like-the-desktop) | Being built | The iPad app takes the layout and the screens of the desktop app. |
| [On the phone](ROADMAP.md#14-on-the-phone) | Next | Scan, photos, and actions on what a message contains, on iPhone and Android. |
| [More for calls and meetings](ROADMAP.md#15-more-for-calls-and-meetings) | Next | Answer a bot while it is on the phone; more meeting services. |
| [Several accounts in one window](ROADMAP.md#16-several-accounts-in-one-window) | Later | Switch between accounts, organizations and local profiles in place. |
| [Custom roles for organizations](ROADMAP.md#17-custom-roles-for-organizations) | Later | An administrator composes a role and sees who gains what before saving. |

The detail of every theme, line by line, and what shipped in the last
releases: [ROADMAP.md](ROADMAP.md).

## Where is the documentation?

The documentation is in [docs/](docs/), and its index is
[docs/README.md](docs/README.md). Start with the
[feature tour](docs/features.md).

| To | Read |
|---|---|
| See every feature | [Feature tour](docs/features.md) |
| Start | [10-minute quickstart](docs/quickstart-msp.md) (in French), [install a server](docs/install.md), [self-hosting](docs/self-hosting.md) |
| Choose engines and models | [engines](docs/custom-engines.md), [local models](docs/local-models.md), [composer modes](docs/model-modes.md), [benchmarks](docs/benchmarks.md) |
| Set what bots may do | [approval levels](docs/approval-levels.md), [security](docs/security/), [confidential threads](docs/confidential-threads.md) |
| Automate | [routine schedules](docs/routine-schedules.md), [routine folders](docs/routine-folders.md), [proactive bots](docs/proactive.md) |
| Talk to your bots | [voice](docs/voice-mode-xai.md), [Reach me](docs/reach-me.md), [iPhone and iPad](docs/ios-companion.md) |
| Connect tools | [your MCP servers](docs/custom-mcp-servers.md), [Sagax as an MCP server](docs/mcp-server.md), [agent API](docs/agent-api.md), [CLI](docs/cli-onboarding.md) |
| Work as a team | [team sharing](docs/team-sharing.md), [server environments](docs/user-sandbox.md), [organization admin API](docs/org-admin-api.md) |
| Know your bots | [memory](docs/memory.md), [mascots](docs/mascots.md), [achievements](docs/achievements.md) |
| Follow the project | [roadmap](ROADMAP.md), [release notes](docs/releases/) |

Everything else is under [docs/](docs/). The rules for contributors and
coding agents are in [AGENTS.md](AGENTS.md), and how each part of the code
works is in [docs/code/](docs/code/).

## Frequently asked questions

### Is Sagax free?

The Sagax core is free and open source under the Apache License 2.0. The
business features and the Apple apps are free for personal use, nonprofits,
public bodies and small organizations; other commercial use comes with a
Perspicax plan (terms under [Is Sagax open source?](#is-sagax-open-source)).
A turn runs on your own AI subscription, your own API key, your
organization's key or a local model.

### Do I need an account to use Sagax?

No. For solo use the desktop app needs no Sagax account: it runs its own
server on your computer and keeps everything in `~/.sagax`. You sign in only
to the AI engine you choose, or to your organization's server if you join
one.

### Which AI models can a Sagax bot use?

A bot can use the models of Claude Code, Codex, Grok, Gemini, Cursor and
OpenCode, of any agent that speaks the Agent Client Protocol, of any
OpenAI-compatible endpoint, and of a local model server such as Ollama, LM
Studio, llama.cpp or Splash. The model list of a provider comes live from
your own account.

### Can Sagax work without sending my data to a cloud model?

Yes. With a local model server, prompts and answers stay on your machine,
and Sagax itself sends no telemetry. With a cloud engine, a turn's content
goes to that engine's provider, under your own account with it.

### What can a bot do without asking me?

Only what its approval level allows. An action above that level waits on a
card with Deny, Always allow and Allow once; Always allow saves a rule that
you can list and revoke in Settings. A trusted bot can be given full access.

### Can several people share the same bots?

Yes, with an organization server. A bot can be shared with people and
teams, each person's turns run with that person's own access and account,
and nobody reads another person's private or confidential thread.

### Does Sagax run on Linux?

The server runs on Linux with Docker or from npm. A desktop app for Ubuntu
24.04 (x86_64) is in beta; see [Ubuntu desktop](docs/linux-desktop.md).

### Is there a mobile app?

Yes. The iPhone and iPad app is a TestFlight beta on invitation, with an
Apple Watch app and support for the car. The web app can be added to a
phone's home screen, and an Android companion app is built from source in
[android/](android/).

### How is Sagax different from a chat window on one AI model?

A Sagax bot is an agent with tools, not only a model that answers: it has a
computer, a memory, routines and connectors, it keeps working while you do
something else, and it asks before an action that matters. You can run many
bots, on different engines, and put them in a group.

### Where do I follow what is coming?

In [ROADMAP.md](ROADMAP.md) for what is being built and planned, and in the
[release notes](docs/releases/) for what shipped. The app shows a release's
notes before and after an update.

## How do you contribute?

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md)
first; outside contributions need the signed agreement in [CLA.md](CLA.md).
Everyone follows the [code of conduct](CODE_OF_CONDUCT.md).

## Is Sagax open source?

The core of Sagax is open source under the Apache License 2.0; the business
features and the Apple apps are source available under a noncommercial
license. Sagax has two parts. Details in [LICENSING.md](LICENSING.md).

- **The core is open source** under the [Apache License 2.0](LICENSE):
  the desktop app, the server, the bots and the Android app. Anyone may use,
  change and share it for any purpose, commercial use included, as long as
  the license and the notices in [NOTICE](NOTICE) go with it.
- **The business features ([`business/`](business/)) and the Apple apps
  ([`ios/`](ios/)) are source available** under the
  PolyForm Noncommercial License 1.0.0 with the Pulsatrix Additional
  Permission 1.0 ([business license](business/LICENSE) and
  [permission](business/ADDITIONAL-PERMISSION.md), [Apple apps license](ios/LICENSE)
  and [permission](ios/ADDITIONAL-PERMISSION.md)).
  They are free for personal use, nonprofits and public bodies,
  organizations under 100,000 US dollars of yearly revenue and fewer than
  10 people, one person for their own work, a test lab and a 90-day proof
  of concept.
  Other commercial use comes with a Perspicax plan; resale needs a partner
  agreement. The [iOS widgets](ios/Widgets/LICENSE), the
  [share extension](ios/ShareExtension/LICENSE) and the original-project code
  listed in [the iOS license scope](ios/LICENSE-SCOPE.md) stay under the Apache
  License 2.0.
- From the release after 0.8.188, distributing the business features, Apple
  apps or a derivative of those parts through an app store or public software
  marketplace requires prior written permission from Pulsatrix Technologies inc.
  This condition does not limit the Apache-licensed parts.
- The split applies from the first release after 0.8.187. Every release up
  to and including 0.8.187 stays under the Apache License 2.0.

Sagax builds on an earlier open-source project, also under the Apache License
2.0. Its copyright and attribution notices, and the notice about its
trademarks, are in [NOTICE](NOTICE) and [LICENSING.md](LICENSING.md); other
third-party notices are in [`third_party/`](third_party/).

See [TRADEMARKS.md](TRADEMARKS.md) for the Sagax and Pulsatrix marks and
fair descriptive use.

Sagax Business (Perspicax) is a separate, proprietary commercial product of
Pulsatrix Technologies inc., outside the scope of this repository's licenses.

Sagax is made by Pulsatrix Technologies inc. It is not affiliated with
Anthropic, OpenAI, xAI or any other model provider; their product names are
trademarks of their owners.
