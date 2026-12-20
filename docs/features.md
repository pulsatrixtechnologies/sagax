# Feature tour

What Sagax does, one surface at a time. Every capture on this page comes from
the app itself, on invented bots and content, in the Studio theme with the owl
and the shapes as mascots: dark by default, light when your browser or GitHub
is set to light. How they are made: [About these captures](#about-these-captures).

Back to the [README](../README.md).

- [The chat and its cards](#the-chat-and-its-cards)
- [Bots, their page and their mascot](#bots-their-page-and-their-mascot)
- [Routines and their runs](#routines-and-their-runs)
- [Models, providers and Connections](#models-providers-and-connections)
- [Pages and the Library](#pages-and-the-library)
- [Skills and memory](#skills-and-memory)
- [Voice and phone calls](#voice-and-phone-calls)
- [The computer and unattended access](#the-computer-and-unattended-access)
- [Groups and team rooms](#groups-and-team-rooms)
- [Vault, shopping and cards](#vault-shopping-and-cards)
- [iPhone and iPad](#iphone-and-ipad)
- [And more](#and-more)

## The chat and its cards

Each bot keeps a single running conversation; **New topic** starts fresh
context while earlier topics stay one scroll up. Send a message and a
working line shows what the bot is doing until its answer streams in. The
composer stays free while the bot works: a message sent mid-turn gets its
own reply once the current one is done, and "wait" stops it right away.
Drag a bot, a group or a thread onto the conversation to open it beside the
main chat.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/send-message-light.webp">
    <img src="readme/send-message.webp" alt="Animated: a message to the bot Quill is typed and sent, a working line appears, then the reply streams in" width="900">
  </picture>
</p>

When a bot needs you, its question or approval is a card pinned above the
composer, with the choices on it: **Deny**, **Always allow** or **Allow
once**. Answer it and the card folds into one line of the conversation while
the bot carries on. Questions, sign-in requests, purchases and phone calls
are cards too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/card-answer-light.webp">
    <img src="readme/card-answer.webp" alt="Animated: the pinned card where Pixel asks to run a git push is answered with Allow once; it becomes an Allowed once line and the bot keeps working" width="900">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/chat-light.png">
    <img src="readme/chat.png" alt="Sagax on the desktop: a sidebar of bots wearing the owl and the shapes, and a conversation where the bot Pixel fixed a layout bug and now waits, on a card pinned above the composer, for approval to push its branch" width="900">
  </picture>
</p>

## Bots, their page and their mascot

A bot's page fills the main area: its mascot on a banner of its colour, its
name and title, then four tabs. **General** holds its model, its appearance
(character, shape, colour and style, in one editor), what it does alone and
what it asks first, notifications, channels such as Reach me, and its rules
and versions. **Outcomes** keeps the results you want held true, read from
its routines. **Knowledge** holds the learnings that wait for your review and
the bot's folder (its personality, skills, memory and commands).
**Analytics** shows its usage over 7, 30 or 90 days. Sharing is in the
page's top bar. Every bot wears a
character: the owl, the crab, the Shapes, and the ones your achievements
unlock. Characters move while the bot thinks, works, waits or sleeps, on the
desktop, on your phone and in your notifications.
([mascots](mascots.md), [achievements](achievements.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/bot-page-light.webp">
    <img src="readme/bot-page.webp" alt="Animated: the panel of the bot Quill opens beside its conversation, then its page: its owl mascot on a teal banner, its name and title, the General tab with the Model, Appearance and Before it acts rows and its notifications, then the Outcomes, Knowledge and Analytics tabs; the page closes back on the conversation" width="900">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/mascot-light.webp">
    <img src="readme/mascot.webp" alt="Animated: the owl mascot of the bot Quill reacts while it works on a message, then when it is done" width="420">
  </picture>
</p>

## Routines and their runs

Run work once, on weekdays, every few minutes, when a webhook or an email
arrives, when a GitHub issue is opened or labeled or a review is requested,
or only when a file or a command's output changes. Sort routines into
folders; a routine that fails several times pauses itself. A fixed-time
reminder costs nothing: no model turn, just the message. Run one now from its
page and the run lands under **Runs**, with its result in the conversation.
Every routine of every bot is listed in My profile > Routines, with its next
run and its run logs.
([schedules](routine-schedules.md), [folders](routine-folders.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/routine-run-light.webp">
    <img src="readme/routine-run.webp" alt="Animated: the page of the routine Invoice reminders of the bot Ledger; Run now starts a run, which is listed under Runs while its result arrives in the conversation" width="600">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/automations-light.webp">
    <img src="readme/automations.webp" alt="Animated: the Routines page lists the runs of the last 7 days, then the routines of every bot, such as a nightly test pass, a morning briefing, a docs link check and invoice reminders, each with its schedule and its next run; a search for test keeps the routine Nightly test pass, whose page opens on its instruction and schedule, then its runs and its settings, and closes" width="900">
  </picture>
</p>

## Models, providers and Connections

The model menu in the chat bar offers the modes **Auto** (the best model per
task), Fast, Expert and Heavy, then **Custom**: the bot's own model, or a
provider and its models; **Effort** sets how hard the model thinks
([composer modes](model-modes.md)). Settings >
Account shows the accounts your bots use, what is connected and what needs
setup; an engine signs in from the app. The Models page (Custom > Manage
models in the model menu) sets the model of every bot in one table. **Connections** brings your Claude and Grok
connectors, MCP servers, plugins and skills to your bots, for everyone or
for one bot. Other AI clients can send work to your bots through Sagax's own
MCP server. Models on your own computer work too: see
[local models](local-models.md). ([engines](custom-engines.md),
[your MCP servers](custom-mcp-servers.md),
[Sagax as an MCP server](mcp-server.md), [teams](team-sharing.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/model-menu-light.webp">
    <img src="readme/model-menu.webp" alt="Animated: the model menu opens on the modes Auto, Fast, Expert and Heavy; Custom lists the bot's model and the providers Claude and OpenAI, then the Claude models" width="560">
  </picture>
</p>

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="readme/providers-light.png">
  <img src="readme/providers.png" alt="Settings, Account: the profile, then the connected Claude and OpenAI accounts the bots use, Add a provider, and other services such as web search" width="100%">
</picture>
<p align="center"><sub>Settings > Account: the accounts your bots use.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="readme/connect-apps-light.webp">
  <img src="readme/connect-apps.webp" alt="Animated: Connections opens on the apps recommended for you, then the connectors of your Claude account and of your Grok account; the apps are filtered by Productivity, Design and Code, then a search for notion keeps the one app Notion, and the search is cleared" width="100%">
</picture>
<p align="center"><sub>Connections: connectors, MCP servers, plugins and skills.</sub></p>
</td>
</tr>
</table>

## Pages and the Library

A bot proposes a page in the conversation; you publish it or decline. A
published page opens in the page reader, with its actions under Options,
Share among them, and it can have a public link that needs no sign-in (in an
organization, when an administrator allows public links). Readers comment
right in the page, and the bot reads the comments and answers them. Files,
images, archives and pages live in each bot's Library, sorted by date, with
earlier versions kept.

<table>
<tr>
<td width="72%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="readme/page-light.png">
  <img src="readme/page.png" alt="A published page, a monthly report, in the page reader: its title on top, with Options and Close" width="100%">
</picture>
</td>
<td width="28%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="readme/library-light.png">
  <img src="readme/library.png" alt="A bot's Library: files, images, archives and pages of today, this week and older, each with its age and a star" width="100%">
</picture>
</td>
</tr>
</table>

## Skills and memory

Skills are instructions a bot loads when the task calls for them; they
revise themselves and propose their changes in one click, and the slash
menu of the composer lists them. Memory keeps what your bots learn as notes
and recalls by meaning, not only by words. The Memory page (My profile >
Knowledge > Memory) opens on what is known: the kinds of records with their
counts, what each bot has learned and the sources; its menu keeps the notes,
the map, the tags and the quality view. ([memory](memory.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/memory-light.webp">
    <img src="readme/memory.webp" alt="Animated: the Memory page shows a search field, the kinds of records with their counts (companies, people, projects, decisions, promises, documents), what each bot has learned, and the sources; a search for signup lists a document and the notes the bots kept about it, then the search is cleared" width="900">
  </picture>
</p>

## Voice and phone calls

Call a bot and talk: the bot stays the brain, with its tools, memory and
approvals, and every sentence lands in the thread as a normal message.
Settings > Bot, under Voice, picks who speaks and who listens, and its
Live calls page holds the key for live calls; the microphone is in Settings >
General. Dictation and read-aloud work on the desktop and on iOS.
With a phone line, people can call your bot or text it, and a text becomes a
turn of your conversation; with **Reach me**, a bot asks its questions
outside the app. ([voice](voice-mode-xai.md), [Reach me](reach-me.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/voice-light.png">
    <img src="readme/voice.png" alt="Settings, Bot: the time zone, then Voice with the bot's voice, speech to text and Live calls, and the bots' computer" width="900">
  </picture>
</p>

## The computer and unattended access

A bot's computer is an isolated Linux desktop on your machine (Local VM),
your own computer through computer use, or an isolated server environment;
idle desktops stop on their own. Watch the screen live and take control at
any time. Settings > Bot > Bots' computer sets where bots work, the disk
saver and the built-in browser. **My devices**, in Settings > Permissions,
lists every Sagax install of yours, with bot access set per device, and
unattended remote access keeps a computer reachable for its bots.
([computer use](computer-use-integration.md), [server environments](user-sandbox.md),
[remote sessions](remote-sessions.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/computer-light.png">
    <img src="readme/computer.png" alt="Settings, Bot, Advanced: where bots work (a server environment or a Local VM on your computer), the disk saver and the built-in browser" width="900">
  </picture>
</p>

## Groups and team rooms

Mention a bot with `@` and it joins in; `stop @Bot` halts it. Give the group
a goal and the bots work toward it in the group's own conversation. Linked
to an organization, a room holds people and bots together, each person's
turns run with that person's own access, and you can leave a group you were
added to.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="readme/group-light.webp">
    <img src="readme/group.webp" alt="Animated: in a group named Launch room, a message that mentions the QA bot Scout is typed and sent, a working line appears, then Scout's reply streams in under the status the team lead bot Atlas gave" width="900">
  </picture>
</p>

## Vault, shopping and cards

Logins, API keys and secure notes live in a vault on your system keychain;
1Password works too, read only. A bot fills a login only after you allow it,
for this turn only if you prefer, and a filled value never shows up in the
prompt or the logs. Bots shop with cards in the chat and follow up on
orders; nothing is charged until you allow it.

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="readme/vault-card-light.png">
  <img src="readme/vault-card.png" alt="A sign-in request card: the bot asks to use a saved login, with the choice of a vault item and This time or Always" width="100%">
</picture>
<p align="center"><sub>A bot asks before it signs in anywhere.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="readme/purchase-card-light.png">
  <img src="readme/purchase-card.png" alt="A purchase card in the chat: what the bot wants to buy, the amount, and Pay, Always allow or Cancel" width="100%">
</picture>
<p align="center"><sub>Purchases wait on a card too.</sub></p>
</td>
</tr>
</table>

## iPhone and iPad

Follow work, answer approvals, call your bots and manage their routines from
your phone or tablet. Each bot keeps the same single conversation as on the
desktop, and the iPad shows the desktop layout. Notifications carry the
bot's mascot. ([iOS app](ios-companion.md))

<table>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: light)" srcset="readme/ios-iphone-home-light.png"><img src="readme/ios-iphone-home.png" alt="iPhone home: Atlas on top, then the bots with their owl and shape mascots, their title and their last message, and a search field at the bottom" width="100%"></picture>
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: light)" srcset="readme/ios-iphone-chat-light.png"><img src="readme/ios-iphone-chat.png" alt="iPhone conversation with Pixel: the fix it made, and its approval card to push the branch, with Deny, Always allow and Allow once" width="100%"></picture>
</td>
</tr>
</table>

<p align="center">
  <picture><source media="(prefers-color-scheme: light)" srcset="readme/ios-ipad-chat-light.png"><img src="readme/ios-ipad-chat.png" alt="iPad in landscape, laid out like the desktop app: the bot list beside the conversation with Pixel, who fixed a layout bug and waits for an answer" width="900"></picture>
</p>

<p align="center">
  <picture><source media="(prefers-color-scheme: light)" srcset="readme/ios-ipad-panel-light.png"><img src="readme/ios-ipad-panel.png" alt="iPad in landscape: the conversation with the bot Ledger and its panel, with its upcoming routines, suggestions, computer and voice" width="900"></picture>
</p>

## And more

- **Rich answers.** Tables, charts with their source, diagrams, PDF and Excel
  files, interactive widgets, GIFs, video and voice notes, right in the chat.
- **Confidential threads.** A thread only its owner can read, kept out of
  search and backups. ([confidential threads](confidential-threads.md))
- **Import an agent.** Start a bot from a Grok, Claude Code or Hermes agent
  you already have. ([import](import-agent.md))
- **Feedback with `/feedback`.** Type it in any chat: the server reads that
  chat (what you asked, the error, the engine and model, the version), writes
  a precise GitHub issue with every name, address, ticket, path and secret
  replaced by a neutral word, shows you the exact text, and sends it.
- **Developer, when you need it.** MCP, tokens, webhooks, logs, embeddings,
  the working folder and zip export live in Settings > General > Advanced, with
  OpenTelemetry traces, OTLP export and a usage stats API.
  ([agent API](agent-api.md))
- **Headless too.** `sagax` on the command line gives a task, waits for the
  answer, backs up and restores. ([CLI](cli-onboarding.md))
- **Ten languages,** including English, French, German, Spanish, Portuguese,
  Japanese and Chinese.

## About these captures

Every capture of the README and of this page comes from one command,
`pnpm readme:shots`: the real app, headless, on a fixture of invented bots
(`scripts/readme-shots-fixture.ts`), in the Studio theme, dark then light,
plus a few gallery pages (`src/gallery/`) for surfaces the fixture cannot
reach without a key or an account, and the iPhone and iPad simulators paired
with the same fixture (`scripts/capture/readme-shots.mjs`). No window opens.
`pnpm check:readme` fails when the README shows a file that is not in
`docs/readme/`.
