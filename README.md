<p align="right"><sub><b>English</b> · <a href="README.fr.md">Français</a></sub></p>

<p align="center">
  <img src="public/app-icon.svg" width="96" alt="Sagax app icon">
</p>

<h1 align="center">Sagax</h1>

<p align="center">
  <strong>Sagax is a local-first AI agent workspace for individuals and teams.</strong><br>
  Ask for a weekly brief, bring a second bot into the conversation and review a proposed change before it ships.
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases"><img src="https://img.shields.io/github/v/release/pulsatrixtechnologies/sagax?include_prereleases&label=release&color=1084fe&cacheSeconds=300" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20iPhone%20%C2%B7%20iPad-2b2e3a" alt="Platforms: macOS, Windows, iPhone, iPad">
  <a href="#license"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-38d591" alt="License: PolyForm Noncommercial with the Pulsatrix Additional Permission; original-project and third-party code keep their own licenses"></a>
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-macOS-1084fe?style=for-the-badge" alt="Download for macOS"></a>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-Windows-1084fe?style=for-the-badge" alt="Download for Windows"></a>
  <a href="mailto:hello@pulsatrix.ca?subject=Sagax%20TestFlight"><img src="https://img.shields.io/badge/TestFlight-iPhone%20%26%20iPad-2b2e3a?style=for-the-badge" alt="iPhone and iPad: TestFlight beta on invitation"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.webp">
    <img src="docs/readme/hero.webp" alt="Animated: in the Sagax desktop app, a message to the bot Quill is typed and sent, a working line shows what it does, then its reply streams in; the sidebar lists bots wearing the owl and the shapes" width="900">
  </picture>
</p>

<a id="what-is-sagax"></a>
<a id="why-sagax"></a>

## Contents

[At a glance](#at-a-glance) · [What it does](#what-it-does) · [Install](#quick-start) · [Self-host](#run-it-your-way) · [Privacy](#privacy) · [FAQ](#frequently-asked-questions) · [License](#license)

## At a glance

### What can I do with Sagax?

Give each bot a job and choose its engine. Run Claude Code or Codex through
Sagax, connect an OpenAI-compatible endpoint or use a [local model](docs/local-models.md).
Each bot keeps a conversation you can return to. It can run commands, edit files, browse the web and publish pages.

| If you usually... | Try this in Sagax |
|---|---|
| Run a coding agent from a terminal | Ask it to edit files from chat and review tool requests on cards. |
| Paste context into a new chat | Search saved decisions and bring a specialist into a group with `@`. |
| Repeat a check every morning | Schedule a routine and read the result in the bot’s conversation. |

<a id="what-can-you-do-with-sagax"></a>

<a id="features"></a>

## What it does

The first three scenes illustrate the controls. The desktop conversation,
Connections and approval clips show the app running with demo data.

<table>
<tr>
<td width="55%"><picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/mention-light.svg">
  <img src="docs/readme/mention.svg" alt="In Launch room, Atlas reports a fix and Scout answers a mention with the test results" width="100%">
</picture></td>
<td valign="middle"><h3>Who can help with a release?</h3><p>Ask a bot for the launch status.<br>Mention a second bot for a test report.<br>Read both replies in the same group.</p></td>
</tr>
<tr>
<td valign="middle"><h3>What did we decide last time?</h3><p>Search Memory for a phrase like <code>signup</code>.<br>Find the decision alongside related records.<br>Check its source and date before reusing it.</p></td>
<td width="55%"><picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/recall-light.svg">
  <img src="docs/readme/recall.svg" alt="Searching for signup reveals a project, a decision and a document" width="100%">
</picture></td>
</tr>
<tr>
<td width="55%"><picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/briefing-light.svg">
  <img src="docs/readme/briefing.svg" alt="Morning briefing opens from Routines to show the latest result" width="100%">
</picture></td>
<td valign="middle"><h3>How can I automate a morning brief?</h3><p>Write the instructions once.<br>Choose when the routine runs.<br>Open a past run to see what happened.</p></td>
</tr>
<tr>
<td valign="middle"><h3>Which tools can a bot use?</h3><p>Browse connections by category.<br>Connect the apps you need.<br>Extend a bot with <a href="docs/custom-mcp-servers.md">MCP servers</a>, plugins and skills.</p></td>
<td width="55%"><picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/connect-apps-light.webp">
  <img src="docs/readme/connect-apps.webp" alt="Connections switches between Productivity and Code categories" width="100%">
</picture></td>
</tr>
</table>

<details>
<summary><b>See the actual group chat and Memory search</b></summary>

<table><tr><td width="50%">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/group-light.webp">
  <img src="docs/readme/group.webp" alt="Scout replies to an @mention with a release notes draft in Launch room" width="100%">
</picture>
</td><td width="50%">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/memory-light.webp">
  <img src="docs/readme/memory.webp" alt="Searching Memory for signup returns matching documents, a promise, a project and a decision" width="100%">
</picture>
</td></tr></table>

</details>

### When does a bot ask for approval?

Set a rule to ask before a push. Review the proposed command on a card.
Choose **Allow once** for this request or **Deny** to stop it.
Where available, **Always allow** saves a rule you can revoke.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/card-answer-light.webp">
  <img src="docs/readme/card-answer.webp" alt="Pixel asks to push a branch. Allow once collapses the approval card." width="100%">
</picture>

### How does a message become an action?

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/media/how-it-works-light.svg">
  <img src="docs/media/how-it-works.svg" alt="A message enters the Sagax server, which runs a bot turn and routes work to a computer" width="100%">
</picture>

### Can I change the layout?

In the 0.8.214 preview, choose a preset in Appearance, adjust the sidebar and switch between compact
and expanded message bars in supported layouts. With Projects enabled, keep
a folder and computer together for each project.

<details>
<summary><b>How does voice work?</b></summary>

Dictate a message, listen to a reply or start a call.
[Explore voice options](docs/voice-mode-xai.md).

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/media/voice-mode-shape-light.svg">
  <img src="docs/media/voice-mode-shape.svg" alt="Speech input and spoken replies with cloud or local voice options" width="100%">
</picture>

</details>

Explore [computer use](docs/features.md), [shared pages](docs/features.md),
[team rooms](docs/team-sharing.md) and [mascots](docs/mascots.md).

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

Solo use requires no Sagax account. Your engine may require a sign-in. The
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
signed; verify the publisher before installing.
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

Recreate the app captures with `pnpm readme:shots`
([how](docs/features.md#about-these-captures)); `pnpm check:readme` fails when
a local image is missing.

</details>

<a id="how-does-an-organization-run-sagax"></a>

## Run it your way

- **Solo.** The desktop app runs its own server and stores workspace data locally.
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

Solo workspaces store conversations and memory on your computer.
Cloud engines receive the context they need. Depending on your settings,
a backup engine may handle a turn. Connected apps, web browsing and remote
computers can send data outside your device even with local inference.

- **Updates.** The desktop updater contacts GitHub to check Sagax releases.
- **Feedback.** A report you submit with `/feedback` can become a **public
  GitHub issue or comment**. The filtered report can include excerpts of recent
  requests, errors, failed tool calls and diagnostics. Review the preview
  before sending. Keep confidential material out of public reports.

[How privacy and security work](docs/overview.md#privacy-and-security)
· [Report a vulnerability](SECURITY.md)

<a id="where-is-the-documentation"></a>
<a id="which-platforms-does-sagax-run-on"></a>
<a id="which-ai-providers-and-models-does-sagax-work-with"></a>
<a id="can-sagax-run-on-a-local-model"></a>
<a id="how-fast-is-a-local-model"></a>
<a id="how-does-sagax-work"></a>

## Frequently asked questions

**Can I use Sagax without a cloud model?** Yes. Choose a [local runtime](docs/local-models.md)
and check which tools and fallback providers are enabled.

**Can a bot act without asking me?** Yes. Its permissions and applicable
rules determine which actions run, require approval or are refused.

**Can I use Sagax on my phone?** The iPhone and iPad beta is available by
TestFlight invitation. See [platforms](docs/overview.md#platforms).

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
