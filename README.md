<p align="center">
  <img src="public/app-icon.svg" width="96" alt="Sagax">
</p>

<h1 align="center">Sagax</h1>

<p align="center">
  <strong>Your AI teammates, in a chat app.</strong><br>
  Each bot runs a real agent engine on a computer of its own,<br>
  and nothing that matters happens without your approval.
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases"><img src="https://img.shields.io/github/v/release/pulsatrixtechnologies/sagax?include_prereleases&label=release&color=1084fe&cacheSeconds=300" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20iPhone%20%C2%B7%20iPad-2b2e3a" alt="Platforms: macOS, Windows, iPhone, iPad">
  <a href="#license"><img src="https://img.shields.io/badge/license-Apache%202.0%20%2B%20PolyForm%20NC-38d591" alt="License: Apache 2.0 core, PolyForm Noncommercial business features and Apple apps"></a>
  <a href="#security-and-privacy"><img src="https://img.shields.io/badge/telemetry-none-38d591" alt="No telemetry"></a>
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-macOS-1084fe?style=for-the-badge" alt="Download for macOS"></a>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-Windows-1084fe?style=for-the-badge" alt="Download for Windows"></a>
  <a href="mailto:hello@pulsatrix.ca?subject=Sagax%20TestFlight"><img src="https://img.shields.io/badge/TestFlight-iPhone%20%26%20iPad-2b2e3a?style=for-the-badge" alt="iPhone and iPad: TestFlight beta on invitation"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a>
  &middot;
  <a href="docs/features.md">Feature tour</a>
  &middot;
  <a href="#run-it-with-a-local-model">Local models</a>
  &middot;
  <a href="#benchmarks">Benchmarks</a>
  &middot;
  <a href="#solo-organization-or-your-own-server">Self-host</a>
  &middot;
  <a href="#documentation">Docs</a>
  &middot;
  <a href="https://pulsatrix.ca">Website</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.webp">
    <img src="docs/readme/hero.webp" alt="Animated: in the Sagax desktop app, a message to the bot Quill is typed and sent, a working line shows what it does, then its reply streams in; the sidebar lists bots wearing the owl and the shapes" width="900">
  </picture>
</p>

Sagax is a desktop and mobile app where your contacts are AI agents. Each bot
runs a real agent engine, such as Claude Code, Codex or Grok, with its own
name, personality, model, memory, routines and computer. Talk to one bot, put
several in a group with your colleagues, call one, and watch them work. Bots
run commands, edit files, browse the web, fill forms, shop, publish pages and
use apps; anything that matters waits for you on an approval card in the
chat.

## What it does

- **Bring your own engine.** Claude Code, Codex, Grok, Cursor, OpenCode,
  Gemini, any ACP command line agent, an OpenAI-compatible endpoint or a
  [local model](#run-it-with-a-local-model). Sign in with the subscription
  you already pay for.
- **Auto picks the model.** One brain per bot, and the right model per task:
  a short question runs on a fast model, code and long reads keep the main
  one, and workers get the best model for their job.
- **Your Grok and Claude connectors, in every bot.** Mail, calendar, Teams and
  the rest reach your bots through the account that has them.
- **A computer for every bot,** and a browser that works out of sight. The
  screen is used only when you ask, and it is always announced with a Stop
  button.
- **Approvals you control,** in plain words. Allow, deny or answer from a
  card; write rules such as "never send email without me"; give a trusted bot
  full access.
- **Routines, voice and pages.** Scheduled and event-driven work, phone calls
  with your bots, and pages they publish for you to share.
- **Yours, on your machine.** No account for solo use, no telemetry, a
  credential vault on your keychain, and conversations encrypted at rest.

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
</table>

Every surface, with its captures: the [feature tour](docs/features.md) (the
chat and its cards, bots and their page, routines, models and Connections,
pages and the Library, skills and memory, voice and phone calls, the
computer, groups and team rooms, the vault and purchases, iPhone and iPad).

## Quick start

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
   [local model](#run-it-with-a-local-model). Settings > Account > Connected accounts shows what
   is ready and helps with the rest.
3. Create a bot and send it a first message. The
   [10-minute quickstart](docs/quickstart-msp.md) walks through it.

macOS builds are signed and notarized by Apple. The Windows installer is code
signed; if SmartScreen still warns, choose **More info**, then **Run
anyway**. Updates come only from this repository's releases; pre-releases are
opt in, in Settings > General > Updates.

<p align="center">
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/ios-iphone-chat-light.png"><img src="docs/readme/ios-iphone-chat.png" alt="iPhone conversation with the bot Pixel: the fix it made, and its approval card to push the branch, with Deny, Always allow and Allow once" width="260"></picture>
  &nbsp;
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/ios-ipad-chat-light.png"><img src="docs/readme/ios-ipad-chat.png" alt="iPad in landscape: the bot list beside the conversation with Pixel and its approval card" width="560"></picture>
</p>
<p align="center"><sub>The same bots and the same single conversation on iPhone and iPad.</sub></p>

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

## Run it with a local model

Your bots can run on a model served by your own computer, through any local
server that speaks the OpenAI API format. Prompts and answers then stay on
your machine.

1. **Start a local model server.** For example
   [Splash](https://github.com/incoai/splash), an open-source engine by Inco
   AI for Apple silicon Macs (M3 or newer):

   ```sh
   brew install incoai/tap/splash
   splash serve --model unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M
   ```

   It is ready when it prints `Ready`, on `http://127.0.0.1:8000/v1`.
2. **Add it to Sagax.** Settings > Account > Connected accounts > Add a provider > Another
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

## Benchmarks

Example results on one machine: a 14-inch MacBook Pro with an Apple M3 Max
(40-core GPU) and 128 GB of unified memory, serving models with Splash, next
to a cloud model through the same client. Read them as orders of magnitude.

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

## Solo, organization or your own server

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
noncommercial license. See [License](#license) for the terms and exceptions.

## Security and privacy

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

## Documentation

| To | Read |
|---|---|
| See every feature | [Feature tour](docs/features.md) |
| Start | [10-minute quickstart](docs/quickstart-msp.md), [install a server](docs/install.md), [self-hosting](docs/self-hosting.md) |
| Choose engines and models | [engines](docs/custom-engines.md), [local models](docs/local-models.md), [composer modes](docs/model-modes.md), [benchmarks](docs/benchmarks.md) |
| Set what bots may do | [approval levels](docs/approval-levels.md), [security](docs/security/), [confidential threads](docs/confidential-threads.md) |
| Automate | [routine schedules](docs/routine-schedules.md), [routine folders](docs/routine-folders.md), [proactive bots](docs/proactive.md) |
| Talk to your bots | [voice](docs/voice-mode-xai.md), [Reach me](docs/reach-me.md), [iPhone and iPad](docs/ios-companion.md) |
| Connect tools | [your MCP servers](docs/custom-mcp-servers.md), [Sagax as an MCP server](docs/mcp-server.md), [agent API](docs/agent-api.md), [CLI](docs/cli-onboarding.md) |
| Work as a team | [team sharing](docs/team-sharing.md), [server environments](docs/user-sandbox.md), [organization admin API](docs/org-admin-api.md) |
| Know your bots | [memory](docs/memory.md), [mascots](docs/mascots.md), [achievements](docs/achievements.md) |
| Follow releases | [release notes](docs/releases/) |

Everything else is under [docs/](docs/). The rules for contributors and
coding agents are in [AGENTS.md](AGENTS.md), and how each part of the code
works is in [docs/code/](docs/code/).

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md)
first; outside contributions need the signed agreement in [CLA.md](CLA.md).
Everyone follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

Sagax has two parts. Details in [LICENSING.md](LICENSING.md).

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
