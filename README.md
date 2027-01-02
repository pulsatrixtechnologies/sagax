<h1><img src="public/app-icon.svg" alt="Sagax app icon" width="44"> &nbsp;Sagax</h1>
<p><b>A chat app for running a team of AI agents.</b> You chat with AI agents, called bots, that do the work on a computer: they run commands, edit files, browse the web and publish pages. For one person on their own machine, and for teams that share bots on a server they control.</p>
<p>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-macOS-1084fe?style=for-the-badge" alt="Download for macOS"></a>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/Download-Windows-1084fe?style=for-the-badge" alt="Download for Windows"></a>
  <a href="mailto:hello@pulsatrix.ca?subject=Sagax%20TestFlight"><img src="https://img.shields.io/badge/TestFlight-iPhone%20%26%20iPad-2b2e3a?style=for-the-badge" alt="iPhone and iPad: TestFlight beta on invitation"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-Sagax%20Public%20License%201.0-38d591" alt="License: Sagax Public License 1.0; original-project and third-party code keep their own licenses"></a>
  <a href="#privacy"><img src="https://img.shields.io/badge/telemetry_export-off_by_default-38d591" alt="Telemetry export is off by default"></a>
</p>
<p><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/chat-light.svg"><img src="docs/readme/chat.svg" alt="Animated reproduction of the Sagax window: a message is typed to the bot Quill and sent, the working line shows, then Quill's reply arrives in the conversation" width="100%"></picture></p>
<p align="center"><sub>Every animated picture on this page reproduces the real window of the app, state by state, on invented data.</sub></p>
<p align="center"><a href="#1--how-do-i-give-work-to-a-bot">1 · Give work to a bot</a> &nbsp;·&nbsp; <a href="#2--can-bots-work-without-me-and-together">2 · Let bots work without you</a> &nbsp;·&nbsp; <a href="#3--how-do-i-stay-in-control">3 · Stay in control</a> &nbsp;·&nbsp; <a href="#how-do-i-install-sagax">Install</a> &nbsp;·&nbsp; <a href="#questions-and-answers">Questions</a></p>

## What is the difference with a chat window?

<table><thead><tr><th></th><th>A model in a chat window</th><th>A Sagax bot</th></tr></thead><tbody>
<tr><td><b>What it does</b></td><td>Answers</td><td>Runs commands, edits files, browses, publishes pages</td></tr>
<tr><td><b>Where it works</b></td><td>In the conversation</td><td>On the computer you choose: yours, an isolated desktop or a server</td></tr>
<tr><td><b>While you are away</b></td><td>Waits for your next message</td><td>Its routines start it on a schedule or an event</td></tr>
<tr><td><b>Before it acts</b></td><td>Nothing to decide</td><td>Your rule decides: allow, ask on a card, or deny</td></tr>
<tr><td><b>Engine</b></td><td>One model</td><td>Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, an ACP agent, an OpenAI-compatible endpoint or a local model</td></tr>
</tbody></table>

## 1 · How do I give work to a bot?

<p>Create a bot, give it a name, a role and standing instructions, then write to it as you would to a colleague. Each bot runs on an agent engine, signed in with your own account: Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, any ACP agent, an OpenAI-compatible endpoint or a <a href="docs/local-models.md">local model</a>. Sagax sells no model access.</p>

### On a Mac, point at what you mean

<table><tr><td width="60%" valign="middle"><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/point-light.svg"><img src="docs/readme/point.svg" alt="Animated reproduction of the Sagax layer over another app on a Mac: the pointer outlines a text field and a table of a mail window, picks them, and they are sent to the bot with the question" width="100%"></picture></td><td width="40%" valign="middle"><ul><li>Press <kbd>Option</kbd> + <kbd>Space</kbd> to ask a bot from any app, without leaving it.</li>
<li>Point at a field, a table or a row of the app in front: Sagax outlines it and sends it with your question.</li>
<li>Pick several, or just talk.</li></ul><p><sub>Mac only. The mail window is invented.</sub></p></td></tr></table>

## 2 · Can bots work without me, and together?

### Routines run on their own

<p><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/routine-light.svg"><img src="docs/readme/routine.svg" alt="Animated reproduction of the Sagax window: in the panel of the bot Ledger, the routine Invoice reminders opens, the pointer clicks Run now, the run starts and its result arrives in the conversation" width="100%"></picture></p>
<ul><li>A routine is an instruction with a trigger: a schedule, a webhook, an email, a GitHub event or a file that changes.</li>
<li><b>Run now</b> starts it by hand. Each run is listed with its time, its length and its result.</li>
<li>The result lands in the bot's conversation, where you can answer it.</li></ul>

### Put your bots in one group

<p><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/group-light.svg"><img src="docs/readme/group.svg" alt="Animated reproduction of the Sagax window: in the group Launch room, the bot Scout is mentioned with @, the message is sent and Scout answers in the group" width="100%"></picture></p>
<ul><li>A group is one conversation with several bots, each on its own engine.</li>
<li>Mention a bot with <code>@</code> and it answers there, after what the others said.</li></ul>

## 3 · How do I stay in control?

### You decide what runs

<p><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/approve-light.svg"><img src="docs/readme/approve.svg" alt="Animated reproduction of the Sagax window: the bot Pixel waits on an approval card that shows the exact command; the pointer clicks Allow once, the card becomes one line in the conversation and Pixel goes on" width="100%"></picture></p>
<table><tr><td width="30%" valign="middle"><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/iphone-light.webp"><img src="docs/readme/iphone.webp" alt="Real capture of the iPhone app: the conversation with the bot Pixel and its approval card to push the branch, with Deny, Always allow and Allow once" width="100%"></picture></td><td width="70%" valign="middle"><ul><li>For each kind of action, a rule says <b>allow</b>, <b>ask</b> or <b>deny</b>. You set it for each bot.</li>
<li>When the rule says ask, the bot stops and shows a card with the exact command: <b>Deny</b>, <b>Always allow</b> or <b>Allow once</b>.</li>
<li>The same card reaches your iPhone (real capture, on the left).</li></ul><p><a href="docs/approval-levels.md">How approval levels work</a></p></td></tr></table>

### Make the window yours

<p><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/looks-light.svg"><img src="docs/readme/looks.svg" alt="Animated reproduction of the Sagax window: in Settings, the pointer picks Claude, Grok Bot, Dots and Pulsatrix in turn, and the whole window takes each layout: sidebar, header, bubbles and message bar" width="100%"></picture></p>
<ul><li>One choice changes the whole window: the layout, its theme and the settings that go with it. Pulsatrix, Studio, Atelier, Claude, Grok Bot and Dots on the desktop.</li>
<li>A look never changes what bots do.</li>
<li>Hide or move the parts of the window you do not use.</li></ul>

## How do I install Sagax?

<ol><li><b>Download</b> the desktop app from the <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest">latest release</a> and open it. It asks whether you use it alone on this computer or with your organization.</li>
<li><b>Sign in one engine</b>, such as Claude Code or Codex, or start a <a href="docs/local-models.md">local model</a>.</li>
<li><b>Create a bot</b> and send it a first message.</li></ol>
<table><thead><tr><th>Platform</th><th>How to get it</th></tr></thead><tbody><tr><td>macOS, Apple silicon and Intel</td><td>Signed and notarized <code>.dmg</code> from the <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest">latest release</a></td></tr>
<tr><td>Windows, x64 and arm64</td><td>Signed installer or portable <code>.zip</code> from the <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest">latest release</a></td></tr>
<tr><td>iPhone and iPad</td><td>TestFlight beta, on invitation: write to hello@pulsatrix.ca</td></tr>
<tr><td>Your own server</td><td><a href="docs/self-hosting.md">Self-hosting guide</a></td></tr></tbody></table>

## Privacy

<ul><li>Alone on your computer, your conversations and files stay on it, except what a bot sends to do its work: to the AI provider of its engine, and to the sites, tools and computers you let it use.</li>
<li>Sagax checks this repository's releases on GitHub for updates. An update is always confirmed, never silent.</li>
<li>A problem report is sent only when you press Send, after a preview. It can publish filtered excerpts and diagnostics in this public repository, so read the preview first.</li></ul>

## Questions and answers

<details><summary><b>What is Sagax?</b></summary><p>Sagax is a chat app where your contacts are AI agents, called bots. You write to a bot as you would to a colleague, and it does the work on a computer. It runs on macOS and Windows, with an iPhone and iPad app in TestFlight beta.</p></details>

<details><summary><b>Is Sagax open source?</b></summary><p>No. The source is available: you can read it, build it, change it and contribute to it under the Sagax Public License 1.0. Commercial use needs an agreement with Pulsatrix. See <a href="#license">License</a> for who can use it for free.</p></details>

<details><summary><b>Do I need an account?</b></summary><p>Not a Sagax account when you use it alone on your computer. The engine you choose, such as Claude Code or Codex, may ask you to sign in with its own account. A team server has its own sign-in.</p></details>

<details><summary><b>Where does my data go?</b></summary><p>Your messages go to the AI provider of the engine you choose, and to the sites, tools and computers a bot uses for a task. Sagax checks GitHub for updates. A problem report leaves only when you send it, after a preview, and it can publish filtered excerpts and diagnostics in this public repository. <a href="#privacy">Privacy</a> has the detail.</p></details>

<details><summary><b>Can it run on a local model?</b></summary><p>Yes. A bot can run on a model served on your own machine through an OpenAI-compatible endpoint. <a href="docs/local-models.md">Local models</a> explains the setup and what to expect for speed.</p></details>

<details><summary><b>How is Sagax different from Claude Code or Codex?</b></summary><p>Those are agent engines, and they can run inside Sagax. Sagax adds the conversation, several bots side by side, groups, routines, approval rules, a memory you can read and the phone app.</p></details>

## What is on the roadmap?

The latest stable release is [0.8.226](docs/releases/0.8.226.md). It reworks
the Customize mode: nothing on the screen moves when the mode opens, and the
controls of an element appear on one small bar beside it. It also carries two
lots of small desktop repairs, the first from comparing the Grok Bot layout
with its reference, and the export of a long conversation now takes all of it.
[0.8.225](docs/releases/0.8.225.md) repairs a press on a sidebar row that
0.8.224 could lose while the rows moved, brings the floating mascot's message
field to the pointer, opens the Inbox as a full page and draws one tooltip for
the whole app.

**[Waiting for the next app build](ROADMAP.md#shipping-now).** No new iPhone,
iPad or Apple Watch build comes with releases 0.8.220 to 0.8.226. The Duet
layout on iPhone, remote control from iPhone and iPad and the pinned
comparison widget arrive with a later build.

The [full roadmap](ROADMAP.md) shows what is in progress and what comes next.

<details>
<summary>All 28 themes and their current states</summary>

| # | Theme | State |
|---:|---|---|
| 1 | [Layouts true to their reference](ROADMAP.md#1-layouts-true-to-their-reference) | Being built |
| 2 | [Reliability](ROADMAP.md#2-reliability) | Being built |
| 3 | [Remote control of your computers](ROADMAP.md#3-remote-control-of-your-computers) | Being built |
| 4 | [A server that installs with a double-click](ROADMAP.md#4-a-server-that-installs-with-a-double-click) | Being built |
| 5 | [Nine additions from comparable apps](ROADMAP.md#5-nine-additions-from-comparable-apps) | Next |
| 6 | [Engines and private data](ROADMAP.md#6-engines-and-private-data) | Next |
| 7 | [MCP connections](ROADMAP.md#7-mcp-connections) | Next |
| 8 | [Approvals and the vault](ROADMAP.md#8-approvals-and-the-vault) | Next |
| 9 | [Identities and administration](ROADMAP.md#9-identities-and-administration) | Next |
| 10 | [Quotas and spending](ROADMAP.md#10-quotas-and-spending) | Next |
| 11 | [Activity and logs](ROADMAP.md#11-activity-and-logs) | Next |
| 12 | [Machines and places](ROADMAP.md#12-machines-and-places) | Next |
| 13 | [Routines and tasks](ROADMAP.md#13-routines-and-tasks) | Next |
| 14 | [Delegation and the work queue](ROADMAP.md#14-delegation-and-the-work-queue) | Next |
| 15 | [Library, projects and long histories](ROADMAP.md#15-library-projects-and-long-histories) | Being built |
| 16 | [Plugins, skills and bots](ROADMAP.md#16-plugins-skills-and-bots) | Next |
| 17 | [Mail and connected accounts](ROADMAP.md#17-mail-and-connected-accounts) | Next |
| 18 | [Team channels and rooms](ROADMAP.md#18-team-channels-and-rooms) | Next |
| 19 | [One Memory for all your bots](ROADMAP.md#19-one-memory-for-all-your-bots) | Being built |
| 20 | [Documents, pages and publishing](ROADMAP.md#20-documents-pages-and-publishing) | Being built |
| 21 | [Conversation and navigation](ROADMAP.md#21-conversation-and-navigation) | Being built |
| 22 | [Accessibility and preferences](ROADMAP.md#22-accessibility-and-preferences) | Next |
| 23 | [Calls, meetings and voice](ROADMAP.md#23-calls-meetings-and-voice) | Next |
| 24 | [Creation and media](ROADMAP.md#24-creation-and-media) | Next |
| 25 | [iPhone, iPad and Apple Watch](ROADMAP.md#25-iphone-ipad-and-apple-watch) | Being built |
| 26 | [Everyday cards and purchases](ROADMAP.md#26-everyday-cards-and-purchases) | Later |
| 27 | [Working through a server outage](ROADMAP.md#27-working-through-a-server-outage) | Being built |
| 28 | [Total customization](ROADMAP.md#28-total-customization) | Next |

</details>

## License

### Can I use Sagax at work?

| Your use | Sagax |
|---|---|
| Personal use, outside a business and outside paid work | Free |
| Nonprofit, school or public body, for its own use | Free |
| One 90-day trial per organization, out of production and without serving a customer | Free |
| Internal tests only to evaluate or develop contributions to Sagax, and developing, testing and submitting contributions | Free |
| Any other use by or for a business, to produce its own work | With a customer agreement |
| Giving a client a copy, an account, an access or a bot, or running Sagax for someone else | With a reseller agreement |
| Distribution through an app store or an installable catalog | With prior written permission |

This table is a summary; the terms below and the license files govern.

Sagax is source available: the code is public and contributions are welcome.
Everything written by Pulsatrix Technologies inc. is under the
[Sagax Public License 1.0](LICENSE). Commercial use needs a customer or
reseller agreement with Pulsatrix; [LICENSING.md](LICENSING.md) says how to
get one. A contribution can reduce the fee of an agreement, down to zero:
see [CONTRIBUTING.md](CONTRIBUTING.md). Two kinds of code keep another
license:

- **Code from the original project.** Sagax builds on an earlier project
  published under the Apache License 2.0. The code that comes from it stays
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
