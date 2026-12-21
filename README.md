<p align="right"><sub><b>English</b> · <a href="README.fr.md">Français</a></sub></p>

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
  <a href="#license"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-38d591" alt="License: PolyForm Noncommercial with the Pulsatrix Additional Permission; original-project and third-party code keep their own licenses"></a>
  <a href="#privacy"><img src="https://img.shields.io/badge/telemetry-none-38d591" alt="No telemetry"></a>
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-macOS-1084fe?style=for-the-badge" alt="Download for macOS"></a>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-Windows-1084fe?style=for-the-badge" alt="Download for Windows"></a>
  <a href="mailto:hello@pulsatrix.ca?subject=Sagax%20TestFlight"><img src="https://img.shields.io/badge/TestFlight-iPhone%20%26%20iPad-2b2e3a?style=for-the-badge" alt="iPhone and iPad: TestFlight beta on invitation"></a>
</p>

<p align="center">
  <a href="#why-sagax">Why Sagax</a>
  &middot;
  <a href="#quick-start">Quick start</a>
  &middot;
  <a href="#features">Features</a>
  &middot;
  <a href="#run-it-your-way">Self-host</a>
  &middot;
  <a href="docs/overview.md">How it works</a>
  &middot;
  <a href="ROADMAP.md">Roadmap</a>
  &middot;
  <a href="https://pulsatrix.ca">Website</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.webp">
    <img src="docs/readme/hero.webp" alt="Animated: in the Sagax desktop app, a message to the bot Quill is typed and sent, a working line shows what it does, then its reply streams in; the sidebar lists bots wearing the owl and the shapes" width="900">
  </picture>
</p>

Sagax is a local-first chat app where your contacts are AI agents, called
bots. You talk to a bot like a colleague and it does the work: it runs
commands, edits files, browses the web, fills forms and publishes pages, and
it asks you first when an action matters.

Use it alone on your computer with no account, or share bots with your team
on a server you control. The source is available.

<a id="what-is-sagax"></a>

## Why Sagax

| | A model in a chat window | A Sagax bot |
|---|---|---|
| **What it does** | Answers | Runs commands, edits files, browses, fills forms, publishes pages |
| **Where it works** | In the conversation | On a computer of its own |
| **While you're away** | Waits for your next message | Keeps working; its routines start it on a schedule or an event |
| **Before it acts** | Nothing to approve: it only answers | Asks on a card: Deny, Always allow or Allow once |
| **Engine** | One model | Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, any ACP agent, an OpenAI-compatible endpoint or a local model |

And you can run many bots, on different engines, and put them in one group.

<a id="how-do-you-install-sagax"></a>

## Quick start

1. **Download** the desktop app from the
   [latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest)
   and open it. It asks whether to run solo on this computer or with your
   organization.
2. **Sign in one engine**, such as [Claude Code](https://claude.com/claude-code)
   or [Codex](https://github.com/openai/codex), or start a
   [local model](docs/local-models.md). Settings > Account shows what is connected.
3. **Create a bot** and send it a first message.

No account is needed for solo use. The
[10-minute quickstart](docs/quickstart-msp.md) (in French) walks through it.

<details>
<summary><b>Downloads by platform</b></summary>

| Platform | File, from the [latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest) |
|---|---|
| macOS, Apple silicon | `Sagax-X.Y.Z-arm64.dmg` |
| macOS, Intel | `Sagax-X.Y.Z-x64.dmg` |
| Windows, x64 and arm64 | `Sagax-X.Y.Z-setup.exe` (one installer for both) |
| Windows, portable | `Sagax-X.Y.Z-win-x64.zip` or `Sagax-X.Y.Z-win-arm64.zip` |
| iPhone and iPad | TestFlight beta, on invitation: write to hello@pulsatrix.ca |
| Web, Ubuntu, Android, server | See [every platform](docs/overview.md#platforms) |

macOS builds are signed and notarized by Apple. The Windows installer is code
signed; if SmartScreen still warns, choose **More info**, then **Run anyway**.
Updates come only from this repository's releases and are always confirmed,
never silent. The Nightly channel is opt in, in Settings > General.

</details>

<details>
<summary><b>Build from source</b></summary>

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

</details>

<a id="what-can-you-do-with-sagax"></a>

## Features

<table>
<tr>
<td width="50%" valign="middle">
<h3>Real agent engines, on the subscription you already pay for</h3>
<p>Each bot runs Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, any ACP agent, an OpenAI-compatible endpoint or a <a href="docs/local-models.md">local model</a>, signed in with your own account. Pick Auto, Fast, Expert or Heavy, or a provider and its model. When an account reaches its usage limit, the turn continues on a backup engine or account.</p>
</td>
<td width="50%" valign="middle">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/model-menu-light.webp">
  <img src="docs/readme/model-menu.webp" alt="Animated: the model menu opens on the modes Auto, Fast, Expert and Heavy; Custom lists the providers, then the models of one provider" width="100%">
</picture>
<p align="center"><sub>A mode, or a provider and its model.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/routine-run-light.webp">
  <img src="docs/readme/routine-run.webp" alt="Animated: the routine Invoice reminders of the bot Ledger is run from its page; the run is listed under Runs while its result arrives in the conversation" width="100%">
</picture>
<p align="center"><sub><b>Ledger</b> runs its <i>Invoice reminders</i> routine; the result lands in its conversation.</sub></p>
</td>
<td width="50%" valign="middle">
<h3>A computer, a memory and routines of its own</h3>
<p>A bot works in an isolated Linux desktop on your machine, on your own computer through computer use, or in an isolated server environment. It keeps what it learns as notes you can read, edit and undo. Its routines run on a schedule, on a webhook, an email or a GitHub event, or when a file changes.</p>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
<h3>Nothing that matters runs without you</h3>
<p>An action above the bot's approval level becomes a card: Deny, Always allow or Allow once. Write rules such as "never send email without me". Your screen is used only when you ask, always with a Stop button, and the Inbox at the bell gathers what waits for you.</p>
</td>
<td width="50%" valign="middle">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/card-answer-light.webp">
  <img src="docs/readme/card-answer.webp" alt="Animated: the pinned card where the bot Pixel asks to run a git push is answered with Allow once; it folds into one line and the bot keeps working" width="100%">
</picture>
<p align="center"><sub><b>Pixel</b> asks before a <code>git push</code>. Allow once, and it keeps working.</sub></p>
</td>
</tr>
</table>

### Bots at work

<table>
<tr>
<td width="62%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/group-light.webp">
  <img src="docs/readme/group.webp" alt="Animated: in a group named Launch room, a message that mentions the QA bot Scout is typed and sent, a working line appears, then Scout's reply streams in under the status the team lead bot Atlas gave" width="100%">
</picture>
<p align="center"><sub>In the <i>Launch room</i>, mention <b>Scout</b> with <code>@</code> and it answers there, after <b>Atlas</b>'s status.</sub></p>
</td>
<td width="38%" valign="top">
<p align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/ios-iphone-chat-light.png">
  <img src="docs/readme/ios-iphone-chat.png" alt="iPhone conversation with the bot Pixel: the fix it made, and its approval card to push the branch, with Deny, Always allow and Allow once" width="260">
</picture>
</p>
<p align="center"><sub>Same bot, same conversation on iPhone: <b>Pixel</b>'s fix, and its card to push the branch.</sub></p>
</td>
</tr>
</table>

### A closer look

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/bot-page-light.webp">
  <img src="docs/readme/bot-page.webp" alt="Animated: from the panel of the bot Quill, the pointer opens its page on the General tab; Knowledge shows its standing instructions, Analytics a week of messages and hours saved; the page closes back on the panel" width="100%">
</picture>
<p align="center"><sub><b>A page for each bot</b>: its model, what it may do alone, what it knows and how much it works.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/automations-light.webp">
  <img src="docs/readme/automations.webp" alt="Animated: the Routines page shows the runs of the last 7 days and how many succeeded; a click on the routine Morning briefing of the bot Atlas opens its page on its instruction, its schedule and its last run, then the runs of its week with their results, and the page closes" width="100%">
</picture>
<p align="center"><sub><b>Every routine in one place</b>: the week at a glance, then one routine, its instruction and its runs.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/memory-light.webp">
  <img src="docs/readme/memory.webp" alt="Animated: the Memory page lists companies, people, projects, decisions, promises and documents with their counts; a search for signup lists the documents, the promise, the project and the decision that mention it, then the search is cleared and the overview returns" width="100%">
</picture>
<p align="center"><sub><b>A memory you can read</b>: search what your bots kept, by meaning.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/connect-apps-light.webp">
  <img src="docs/readme/connect-apps.webp" alt="Animated: Connections shows six connected apps and the apps recommended for you; a click on Productivity lists the connectors of the Claude account and the apps of that kind, a click on Code the apps for code, and All brings the first list back" width="100%">
</picture>
<p align="center"><sub><b>Your apps, one click away</b>: what is connected, and the rest by kind.</sub></p>
</td>
</tr>
</table>

### Also in the box

<table>
<tr>
<td width="50%"><a href="docs/team-sharing.md"><b>Groups and team rooms</b></a><br>Mention a bot with <code>@</code> and it joins in.</td>
<td width="50%"><a href="docs/features.md"><b>Pages and a Library</b></a><br>Publish, share and read comments on pages a bot proposes.</td>
</tr>
<tr>
<td width="50%"><a href="docs/voice-mode-xai.md"><b>Voice and phone</b></a><br>Dictation, read-aloud, calls, and a phone line people can call or text.</td>
<td width="50%"><a href="docs/custom-mcp-servers.md"><b>Your tools</b></a><br>Claude and Grok connectors, MCP servers, plugins and skills.</td>
</tr>
<tr>
<td width="50%"><a href="docs/features.md"><b>A vault</b></a><br>Logins and keys on your system keychain; a purchase waits on a card.</td>
<td width="50%"><a href="docs/local-models.md"><b>Local models</b></a><br>Splash, Ollama, LM Studio or llama.cpp: prompts stay on your machine.</td>
</tr>
<tr>
<td width="50%"><a href="docs/overview.md#platforms"><b>Every device</b></a><br>macOS, Windows, web, iPhone, iPad, Apple Watch, CarPlay; Ubuntu in beta.</td>
<td width="50%"><a href="docs/mascots.md"><b>Mascots</b></a><br>Bots that move while they work.</td>
</tr>
</table>

Every surface, with its captures, is in the [feature tour](docs/features.md).

<a id="how-does-an-organization-run-sagax"></a>

## Run it your way

- **Solo.** No account and no server to set up: the desktop app runs its own,
  and everything stays in `~/.sagax` on your computer.
- **With your organization (Sagax Business).** The app joins your
  organization's Sagax server, and bots can be shared with people and teams.
  Each person's turns run with their own access, on their own subscription or
  key, or the organization's key.
- **On your own server.** For a server that stays on, or that several devices
  share, one line installs it with Docker and prints a sign-in link:

```sh
curl -fsSL https://raw.githubusercontent.com/pulsatrixtechnologies/sagax/main/install.sh | bash
```

Guides: [install](docs/install.md), [self-hosting](docs/self-hosting.md),
[a personal server on a VPS](docs/deploy-vps.md),
[Kubernetes](docs/sandbox-kubernetes.md), or hand
[SETUP_PROMPT.md](SETUP_PROMPT.md) to your coding agent.

> [!IMPORTANT]
> Sagax Business, the organization layer (admin console, people and teams,
> policies, shared keys, activity log), is provided by Perspicax, a separate
> Pulsatrix product, and it is **closed source**. See [License](#license).

<a id="what-stays-on-your-computer"></a>

## Privacy

For solo use, bots, conversations, memory, files and keys stay in `~/.sagax`
on your computer, encrypted at rest, and Sagax sends no telemetry. A turn goes
only to the AI provider you chose for that bot; with a local model, it does
not leave your machine. Keys never reach the model, and passwords, codes and
card numbers are masked in everything it sees.

[How privacy and security work](docs/overview.md#privacy-and-security)
· [Report a vulnerability](SECURITY.md)

<a id="where-is-the-documentation"></a>
<a id="which-platforms-does-sagax-run-on"></a>
<a id="which-ai-providers-and-models-does-sagax-work-with"></a>
<a id="can-sagax-run-on-a-local-model"></a>
<a id="how-fast-is-a-local-model"></a>
<a id="how-does-sagax-work"></a>
<a id="frequently-asked-questions"></a>

## Learn more

| To | Read |
|---|---|
| Understand Sagax | [How it works, platforms, engines, local models, privacy and FAQ](docs/overview.md) |
| See every feature | [Feature tour](docs/features.md) |
| Start | [10-minute quickstart](docs/quickstart-msp.md) (in French), [install a server](docs/install.md), [self-hosting](docs/self-hosting.md) |
| Choose engines and models | [engines](docs/custom-engines.md), [local models](docs/local-models.md), [composer modes](docs/model-modes.md), [benchmarks](docs/benchmarks.md) |
| Set what bots may do | [approval levels](docs/approval-levels.md), [security](docs/security/), [confidential threads](docs/confidential-threads.md) |
| Automate | [routine schedules](docs/routine-schedules.md), [routine folders](docs/routine-folders.md), [proactive bots](docs/proactive.md) |
| Talk to your bots | [voice](docs/voice-mode-xai.md), [Reach me](docs/reach-me.md), [iPhone and iPad](docs/ios-companion.md) |
| Connect tools | [your MCP servers](docs/custom-mcp-servers.md), [Sagax as an MCP server](docs/mcp-server.md), [agent API](docs/agent-api.md), [CLI](docs/cli-onboarding.md) |
| Work as a team | [team sharing](docs/team-sharing.md), [server environments](docs/user-sandbox.md), [organization admin API](docs/org-admin-api.md) |
| Know your bots | [memory](docs/memory.md), [mascots](docs/mascots.md), [achievements](docs/achievements.md) |
| Read the code | [docs/code/](docs/code/), [AGENTS.md](AGENTS.md) |

Everything else is in [docs/](docs/), indexed in [docs/README.md](docs/README.md).

<a id="what-is-on-the-roadmap"></a>

## Roadmap

Twenty-eight themes, each with its state today. **Shipping now** is merged and
arrives with the next release; **Being built** has an open pull request or
work in progress; **Next** is decided and not started; **Later** is planned
and waits for a design choice. No date is promised.

| Theme | State | In one line |
|---|---|---|
| [Layouts true to their reference](ROADMAP.md#1-layouts-true-to-their-reference) | Being built | Each layout has the functions of its reference app and behaves like it. |
| [Reliability](ROADMAP.md#2-reliability) | Being built | What exists does not break: verified fixes, one per pull request. |
| [Remote control of your computers](ROADMAP.md#3-remote-control-of-your-computers) | Being built | See and drive a Mac, a Windows PC or a Linux machine, with the person's consent. |
| [A server that installs with a double-click](ROADMAP.md#4-a-server-that-installs-with-a-double-click) | Being built | Install, update, back up and repair without a terminal. |
| [Nine additions from comparable apps](ROADMAP.md#5-nine-additions-from-comparable-apps) | Next | Project work, shared drawing and sheets, dictation at the cursor, and more. |
| [Engines and private data](ROADMAP.md#6-engines-and-private-data) | Next | The right engine from the first message, and a clear view of the files it receives. |
| [MCP connections](ROADMAP.md#7-mcp-connections) | Next | Tools come back after a cut, and files travel through a connection. |
| [Approvals and the vault](ROADMAP.md#8-approvals-and-the-vault) | Next | See exactly what leaves, and allow only the request in front of you. |
| [Identities and administration](ROADMAP.md#9-identities-and-administration) | Next | Several accounts in one window, composed roles, session rules. |
| [Quotas and spending](ROADMAP.md#10-quotas-and-spending) | Next | See a limit coming and check what a team spends. |
| [Activity and logs](ROADMAP.md#11-activity-and-logs) | Next | Understand why a run stopped without losing your place. |
| [Machines and places](ROADMAP.md#12-machines-and-places) | Being built | Work continues on the right machine; closing the lid hands it to the server. |
| [Routines and tasks](ROADMAP.md#13-routines-and-tasks) | Being built | A routine restarts without doing its work twice. |
| [Delegation and the work queue](ROADMAP.md#14-delegation-and-the-work-queue) | Next | Results survive a restart, and a request stops while it is still preparing. |
| [Library, projects and long histories](ROADMAP.md#15-library-projects-and-long-histories) | Being built | Find a conversation and what it produced; a long history opens quickly. |
| [Plugins, skills and bots](ROADMAP.md#16-plugins-skills-and-bots) | Next | Read a skill's files before allowing it, and give it to the right people. |
| [Mail and connected accounts](ROADMAP.md#17-mail-and-connected-accounts) | Next | Read attachments and answer without handing the bot to the sender. |
| [Team channels and rooms](ROADMAP.md#18-team-channels-and-rooms) | Next | Send a file to the right channel and limit who can reach a bot. |
| [One Memory for all your bots](ROADMAP.md#19-one-memory-for-all-your-bots) | Being built | What your bots know, kept as readable records with their sources. |
| [Documents, pages and publishing](ROADMAP.md#20-documents-pages-and-publishing) | Being built | Deep research, several people in one page, control over what is public. |
| [Conversation and navigation](ROADMAP.md#21-conversation-and-navigation) | Next | Pick a conversation back up and write without losing a draft. |
| [Accessibility and preferences](ROADMAP.md#22-accessibility-and-preferences) | Next | Keyboard, screen reader and small screens. |
| [Calls, meetings and voice](ROADMAP.md#23-calls-meetings-and-voice) | Next | Talk, point and review a decision without leaving the call. |
| [Creation and media](ROADMAP.md#24-creation-and-media) | Later | Annotate an image and prepare a presentation from a conversation. |
| [iPhone, iPad and Apple Watch](ROADMAP.md#25-iphone-ipad-and-apple-watch) | Being built | The iPad like the desktop; the phone and the watch for the essentials. |
| [Everyday cards and purchases](ROADMAP.md#26-everyday-cards-and-purchases) | Later | Compare offers, confirm a purchase, find the receipt. |
| [Working through a server outage](ROADMAP.md#27-working-through-a-server-outage) | Being built | A bot answers on a local model while the organization server is down. |
| [Total customization](ROADMAP.md#28-total-customization) | Next | Place every element where you want it; the theme follows everywhere. |

The detail of every theme, line by line, and what shipped in the last
releases: [ROADMAP.md](ROADMAP.md).

What shipped is in the [release notes](docs/releases/).

<a id="how-do-you-contribute"></a>

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md)
first; outside contributions need the signed agreement in [CLA.md](CLA.md).
Everyone follows the [code of conduct](CODE_OF_CONDUCT.md).

<a id="is-sagax-open-source"></a>

## License

### Can I use Sagax at work?

| Your use | Sagax |
|---|---|
| Personal use | Free |
| Nonprofit or public body | Free |
| Organization under 100,000 US dollars of yearly revenue and fewer than 10 people | Free |
| One person for their own work, a test lab, a 90-day proof of concept | Free |
| Any other commercial use | With a Perspicax plan |
| Resale | With a partner agreement |
| Distribution through an app store or marketplace | With prior written permission |

This table is a summary; the terms below and the license files govern.

Sagax is source available. Everything written by Pulsatrix Technologies inc.
is under the PolyForm Noncommercial License 1.0.0 with the Pulsatrix
Additional Permission 1.0. Two kinds of code keep another license:

- **Code from the original project.** Sagax builds on an earlier open-source
  project under the Apache License 2.0. The code that comes from it stays
  under that license, with its copyright, attribution and trademark notices
  in [NOTICE](NOTICE).
- **Third-party components** keep their own licenses; their notices are in
  [`third_party/`](third_party/).

Which file is under which license is set out in [LICENSING.md](LICENSING.md);
the license files are the legal text.

See [TRADEMARKS.md](TRADEMARKS.md) for the Sagax and Pulsatrix marks and
fair descriptive use.

Sagax Business (Perspicax) is a separate, proprietary commercial product of
Pulsatrix Technologies inc., outside the scope of this repository's licenses.

Sagax is made by Pulsatrix Technologies inc. It is not affiliated with
Anthropic, OpenAI, xAI or any other model provider; their product names are
trademarks of their owners.
