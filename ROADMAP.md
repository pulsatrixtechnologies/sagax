# Sagax roadmap

What is being done in Sagax, what is about to ship, and what comes after.
This page is the detail behind the
[roadmap overview in the README](README.md#what-is-on-the-roadmap): the same
themes, in the same order, with the same states.

Last updated: 2026-12-20, after release 0.8.212.

- [How to read this page](#how-to-read-this-page)
- [Where the product stands](#where-the-product-stands)
- [Overview](#overview)
- [Shipping now](#shipping-now)
- [Being built](#being-built)
- [Next](#next)
- [Later](#later)
- [Shipped recently](#shipped-recently)
- [How this page is kept current](#how-this-page-is-kept-current)

## How to read this page

Every line has one of five states.

| State | What it means |
|---|---|
| Shipping now | Merged on `main`, in no release yet. It arrives with the next release. |
| Being built | A pull request is open, or the work is in progress. |
| Next | Decided, not started. |
| Later | Planned. It waits for a design choice before any code. |
| Shipped | In a release. See the [release notes](docs/releases/). |

A theme groups the lines that belong together. A theme's state is the state
of its most advanced line that is not merged yet (Being built, then Next,
then Later); when every line of a theme is merged, the theme is Shipping now.
When every line of a theme is already in a release, the theme leaves the
overview. Those lines are listed under Shipped recently.

Each theme is cut into small batches: one result for a person, one pull
request, with the test of that result written first. A theme's tracking issue
lists its batches as checkboxes.

No date is promised here. A date appears only when a release note states it.

## Where the product stands

Release 0.8.212 brought five layouts, Sagax's own and four inspired by other
apps (Claude, Grok Bot, Claude Duet and Dots). Since then the work has gone to
making each layout behave like its reference, to remote control of a
person's computers, and to a server that installs without a container. The
next release gathers what is merged below. After it, the themes run in the
order of the overview.

## Overview

| # | Theme | State | In one line | Tracking |
|---:|---|---|---|---|
| 1 | [Layouts true to their reference](#1-layouts-true-to-their-reference) | Being built | Each layout has the functions of its reference app and behaves like it. | [#8478](https://github.com/pulsatrixtechnologies/sagax/issues/8478) |
| 2 | [Reliability](#2-reliability) | Being built | What exists does not break: verified fixes, one per pull request. | [#5898](https://github.com/pulsatrixtechnologies/sagax/issues/5898) |
| 3 | [Remote control of your computers](#3-remote-control-of-your-computers) | Being built | See and drive a Mac, a Windows PC or a Linux machine, with the person's consent. | [#9209](https://github.com/pulsatrixtechnologies/sagax/issues/9209) |
| 4 | [A server that installs with a double-click](#4-a-server-that-installs-with-a-double-click) | Being built | Install, update, back up and repair without a terminal. | [#9210](https://github.com/pulsatrixtechnologies/sagax/issues/9210) |
| 5 | [Nine additions from comparable apps](#5-nine-additions-from-comparable-apps) | Next | Project work, shared drawing and sheets, dictation at the cursor, and more. | [#9211](https://github.com/pulsatrixtechnologies/sagax/issues/9211) |
| 6 | [Engines and private data](#6-engines-and-private-data) | Next | The right engine from the first message, and a clear view of the files it receives. | [#9212](https://github.com/pulsatrixtechnologies/sagax/issues/9212) |
| 7 | [MCP connections](#7-mcp-connections) | Next | Tools come back after a cut, and files travel through a connection. | [#9213](https://github.com/pulsatrixtechnologies/sagax/issues/9213) |
| 8 | [Approvals and the vault](#8-approvals-and-the-vault) | Next | See exactly what leaves, and allow only the request in front of you. | [#9214](https://github.com/pulsatrixtechnologies/sagax/issues/9214) |
| 9 | [Identities and administration](#9-identities-and-administration) | Next | Several accounts in one window, composed roles, session rules. | [#9215](https://github.com/pulsatrixtechnologies/sagax/issues/9215) |
| 10 | [Quotas and spending](#10-quotas-and-spending) | Next | See a limit coming and check what a team spends. | [#9216](https://github.com/pulsatrixtechnologies/sagax/issues/9216) |
| 11 | [Activity and logs](#11-activity-and-logs) | Next | Understand why a run stopped without losing your place. | [#9217](https://github.com/pulsatrixtechnologies/sagax/issues/9217) |
| 12 | [Machines and places](#12-machines-and-places) | Being built | Work continues on the right machine; closing the lid hands it to the server. | [#9218](https://github.com/pulsatrixtechnologies/sagax/issues/9218) |
| 13 | [Routines and tasks](#13-routines-and-tasks) | Being built | A routine restarts without doing its work twice. | [#9219](https://github.com/pulsatrixtechnologies/sagax/issues/9219) |
| 14 | [Delegation and the work queue](#14-delegation-and-the-work-queue) | Next | Results survive a restart, and a request stops while it is still preparing. | [#9220](https://github.com/pulsatrixtechnologies/sagax/issues/9220) |
| 15 | [Library, projects and long histories](#15-library-projects-and-long-histories) | Being built | Find a conversation and what it produced; a long history opens quickly. | [#9221](https://github.com/pulsatrixtechnologies/sagax/issues/9221) |
| 16 | [Plugins, skills and bots](#16-plugins-skills-and-bots) | Next | Read a skill's files before allowing it, and give it to the right people. | [#9222](https://github.com/pulsatrixtechnologies/sagax/issues/9222) |
| 17 | [Mail and connected accounts](#17-mail-and-connected-accounts) | Next | Read attachments and answer without handing the bot to the sender. | [#9223](https://github.com/pulsatrixtechnologies/sagax/issues/9223) |
| 18 | [Team channels and rooms](#18-team-channels-and-rooms) | Next | Send a file to the right channel and limit who can reach a bot. | [#9224](https://github.com/pulsatrixtechnologies/sagax/issues/9224) |
| 19 | [One Memory for all your bots](#19-one-memory-for-all-your-bots) | Being built | What your bots know, kept as readable records with their sources. | [#9225](https://github.com/pulsatrixtechnologies/sagax/issues/9225) |
| 20 | [Documents, pages and publishing](#20-documents-pages-and-publishing) | Being built | Deep research, several people in one page, control over what is public. | [#9226](https://github.com/pulsatrixtechnologies/sagax/issues/9226) |
| 21 | [Conversation and navigation](#21-conversation-and-navigation) | Next | Pick a conversation back up and write without losing a draft. | [#9227](https://github.com/pulsatrixtechnologies/sagax/issues/9227) |
| 22 | [Accessibility and preferences](#22-accessibility-and-preferences) | Next | Keyboard, screen reader and small screens. | [#9228](https://github.com/pulsatrixtechnologies/sagax/issues/9228) |
| 23 | [Calls, meetings and voice](#23-calls-meetings-and-voice) | Next | Talk, point and review a decision without leaving the call. | [#9229](https://github.com/pulsatrixtechnologies/sagax/issues/9229) |
| 24 | [Creation and media](#24-creation-and-media) | Later | Annotate an image and prepare a presentation from a conversation. | [#9230](https://github.com/pulsatrixtechnologies/sagax/issues/9230) |
| 25 | [iPhone, iPad and Apple Watch](#25-iphone-ipad-and-apple-watch) | Being built | The iPad like the desktop; the phone and the watch for the essentials. | [#6033](https://github.com/pulsatrixtechnologies/sagax/issues/6033) |
| 26 | [Everyday cards and purchases](#26-everyday-cards-and-purchases) | Later | Compare offers, confirm a purchase, find the receipt. | [#9231](https://github.com/pulsatrixtechnologies/sagax/issues/9231) |
| 27 | [Working through a server outage](#27-working-through-a-server-outage) | Being built | A bot answers on a local model while the organization server is down. | [#9232](https://github.com/pulsatrixtechnologies/sagax/issues/9232) |
| 28 | [Total customization](#28-total-customization) | Next | Place every element where you want it; the theme follows everywhere. | [#9233](https://github.com/pulsatrixtechnologies/sagax/issues/9233) |

Release coordination ([#9208](https://github.com/pulsatrixtechnologies/sagax/issues/9208)), proposed additions ([#9234](https://github.com/pulsatrixtechnologies/sagax/issues/9234)),
maintenance ([#5799](https://github.com/pulsatrixtechnologies/sagax/issues/5799))
and documentation ([#9235](https://github.com/pulsatrixtechnologies/sagax/issues/9235)) span multiple themes.

## Shipping now

Merged on `main` since release 0.8.212. These arrive with the next release;
the iPhone, iPad and Apple Watch lines arrive with the next build of the
Apple apps.

| Line | Theme |
|---|---|
| Claude Duet on the phone: topics that share memory, shared tasks, finished work to review, and a recorded voice message with a preview ([#9122](https://github.com/pulsatrixtechnologies/sagax/pull/9122), [#9123](https://github.com/pulsatrixtechnologies/sagax/pull/9123), [#9125](https://github.com/pulsatrixtechnologies/sagax/pull/9125), [#9126](https://github.com/pulsatrixtechnologies/sagax/pull/9126), [#9139](https://github.com/pulsatrixtechnologies/sagax/pull/9139), [#9141](https://github.com/pulsatrixtechnologies/sagax/pull/9141)). | 1 |
| Dots: a first reply in an empty conversation, and a commented region of a web page or a PDF sent to the bot ([#9114](https://github.com/pulsatrixtechnologies/sagax/pull/9114), [#9119](https://github.com/pulsatrixtechnologies/sagax/pull/9119), [#9151](https://github.com/pulsatrixtechnologies/sagax/pull/9151), [#9154](https://github.com/pulsatrixtechnologies/sagax/pull/9154)). | 1 |
| Claude: the sidebar reaches the inbox and completes its navigation ([#9155](https://github.com/pulsatrixtechnologies/sagax/pull/9155)). | 1 |
| The macOS menu bar item has the entries and the behaviour of a comparable app ([#8434](https://github.com/pulsatrixtechnologies/sagax/pull/8434)). | 1 |
| Fixes to engine sign-in, plan usage, session recovery, chat pacing and desktop updates ([#8903](https://github.com/pulsatrixtechnologies/sagax/pull/8903), [#9001](https://github.com/pulsatrixtechnologies/sagax/pull/9001), [#9027](https://github.com/pulsatrixtechnologies/sagax/pull/9027), [#9037](https://github.com/pulsatrixtechnologies/sagax/pull/9037), [#9045](https://github.com/pulsatrixtechnologies/sagax/pull/9045), [#9062](https://github.com/pulsatrixtechnologies/sagax/pull/9062)). | 2 |
| A remote control session resumes by itself after a network cut, with bounded retries ([#9131](https://github.com/pulsatrixtechnologies/sagax/pull/9131)). | 3 |
| Desktop tools go to the computer named in each call, and the app tells system sleep from quitting ([#9094](https://github.com/pulsatrixtechnologies/sagax/pull/9094), [#8857](https://github.com/pulsatrixtechnologies/sagax/pull/8857)). | 12 |
| Personal connectors stay available during an organization server outage; offline briefs sync to the desktop; an offline conversation comes back as a proposal ([#9128](https://github.com/pulsatrixtechnologies/sagax/pull/9128), [#9088](https://github.com/pulsatrixtechnologies/sagax/pull/9088), [#9105](https://github.com/pulsatrixtechnologies/sagax/pull/9105)). | 27 |
| Apple Watch: read conversations, dictate a reply, answer question and approval cards, and a complication that counts what waits for you. | 25 |

## Being built

A pull request is open or the work is in progress. A line already merged is
listed under Shipping now.

### 1. Layouts true to their reference

State: Being built. The four layouts inspired by other apps (Claude, Grok Bot,
Claude Duet, Dots) each get the functions of their reference and behave like
it. Claude Duet is a phone layout; it is hidden on the desktop.

| Line | State |
|---|---|
| One appearance choice applies colours, layout and settings together. | Being built |
| The top of the window: drag the window without triggering a control, in every desktop layout. | Being built |
| A quality pass of each layout, screen by screen, with long and empty data. | Next |
| Grok Bot: search looks further back. Claude: composer menu, model change and voice control. Dots: conversation head, profile, sidebar by tasks and threads, keyboard shortcuts. | Next |
| iPhone and iPad draw the four layouts, Claude Duet included. | Next |
| Dots: menu bar item, home widget and watch face. | Later |

### 2. Reliability

State: Being built. One fix per pull request, each with a test that fails
first. A defect that cannot be reproduced is closed with the evidence.

| Line | State |
|---|---|
| A key for a personal MCP server is kept only in the vault. | Being built |
| An approval card is never covered by the waiting strip. | Being built |
| Engine fixes: stale sign-in files, plan limits, service tiers, model lists that wait for discovery. | Next |
| A list of possible defects from a review of comparable code, each checked by a failing test before any change. | Next |
| The list of known test failures on `main` is emptied, one test at a time. | Next |

### 3. Remote control of your computers

State: Being built.

| Line | State |
|---|---|
| A proof bench: the viewer, the server and the host agent exchange real frames and real input. | Being built |
| Take control of a Mac or a Linux machine, with the person's consent on every stream; a refusal says what to do. | Next |
| A Windows PC with nobody in front of it, lock screen and elevation prompts included. | Next |
| Fluid video with a still-image fallback, and quality you change during the session. | Next |
| Clipboard, screen choice and sound; an actual-size button that acts; wake a sleeping machine. | Next |
| Signed host builds that update themselves. | Next |
| Stop a device's session from the phone. | Later |

### 4. A server that installs with a double-click

State: Being built. One system service installs, updates, backs up and
repairs the server, on macOS, Windows and Linux. No container, no terminal.

| Line | State |
|---|---|
| The server packaged with its own runtime, started with nothing else installed. | Being built |
| A test bench that installs on disposable machines of each system. | Being built |
| Installers for macOS, Windows and Linux, and a prepared machine claimed from a link. | Next |
| Signed updates at night, with a return to the previous version when a check fails. | Next |
| Encrypted backups with a printable recovery sheet, to another device of yours or to managed storage. | Next |
| A health page with a few fixed repairs. | Next |
| Invitations by link and code, on the same network first, then anywhere through an encrypted relay. | Next |
| Every bot works in an isolated environment, never directly on the machine. | Next |
| An existing container or package install moves over with nothing lost. | Next |
| Choose when an update installs. | Later |

### 12. Machines and places

State: Being built.

| Line | State |
|---|---|
| Closing the lid hands the work to the server; on reopening, each file returns to where the bot was working, and a file of the same name is kept beside yours. | Being built |
| A folder restriction survives a restart, and errors show where they happen. | Next |
| One list of every machine the bots can reach. | Next |
| Run a shell block on the machine you choose; remove an offline runtime once it is drained. | Next |
| Command rights per account, a second check before a machine is trusted, shared machine tabs. | Later |

### 13. Routines and tasks

State: Being built.

| Line | State |
|---|---|
| Routines due at the same instant start spread over a short window. | Being built |
| Retries are spaced after a blocked site and stop after a success. | Next |
| A routine restarted within fifteen minutes keeps its context. | Next |
| Edit routines and tools in conversation; explain incompatible settings. | Next |
| The task board loads by page; change a task's state from its trail; snooze or finish in one step. | Next |
| Move events and search tasks by description. | Later |

### 15. Library, projects and long histories

State: Being built.

| Line | State |
|---|---|
| The list of conversations moves from files to a database, with nothing you have today lost. | Being built |
| Renaming, pinning or reading a conversation saves that conversation only. | Being built |
| Recent documents come first in mentions; archives leave search but keep their transcripts. | Next |
| The conversation column loads page by page as you scroll. | Later |
| Conversations and what they produced in one library, by folder and owner. | Later |

### 19. One Memory for all your bots

State: Being built.

| Line | State |
|---|---|
| The Memory fills in the background from the sources you connect, and removing a source removes its facts. | Being built |
| Bring your preferences and context in from another assistant. | Next |
| Reuse recent exchanges from several conversations, in private. | Next |
| Keep what a document, a page or a site says as a reference, and remove it later. | Later |
| Choose which memories to share, with a person, a team or the organization. | Later |

### 20. Documents, pages and publishing

State: Being built.

| Line | State |
|---|---|
| Ask a bot for a kept report on a subject, published as a page with its sources; a run resumes after a restart. | Being built |
| Several people write in the same page at the same time, each caret with its name. | Being built |
| Preview office files and archives; open a citation at its place in a PDF. | Next |
| See what is public before publishing. | Next |
| Human-readable public addresses and an owned domain for published pages. | Later |
| Equations and callouts; certified queries with live data. | Later |

### 25. iPhone, iPad and Apple Watch

State: Being built.

| Line | State |
|---|---|
| iPad like the desktop: the message box, the notices, the transcript, the cards and Settings. | Being built |
| The remaining iPad screens, measured pair by pair against the desktop. | Next |
| On the phone: grouped approvals, actions on what a message contains, scan a document, pick among your latest photos, a banner for a new reply. | Next |
| Pair a phone to a computer with the 12-character code. | Next |
| CarPlay and Apple Watch work end to end. | Next |
| Start a call from a watch complication; a home screen you compose with widgets. | Later |

### 27. Working through a server outage

State: Being built.

| Line | State |
|---|---|
| A bot answers in Personal on a local model, from its offline brief, while the organization server is down. | Being built |
| The organization's connectors are off during the outage, and the app says what is off. | Next |
| Copy one bot into Personal with its routines paused, and see where the copy runs. | Next |

## Next

Decided, not started. The batches without a new screen start first; a line
marked Later inside a theme waits for a design choice.

### 5. Nine additions from comparable apps

State: Next.

| Line | State |
|---|---|
| Work by project: find a deliverable from its project and reopen its conversation. | Next |
| Dictate at the cursor of another app. | Next |
| Download and check a local model from Settings, without a terminal. | Next |
| Costs by project code. | Next |
| Publish a tool from a conversation, with its configuration kept on the server and its audience checked. | Next |
| Draw together with a bot; a shared sheet with formulas. | Later |
| Share your screen during a call; a two-way interpreter on one phone. | Later |

### 6. Engines and private data

State: Next.

| Line | State |
|---|---|
| A disabled model, or one that cannot chat, is never the first choice. | Next |
| Model and effort chosen automatically for each new conversation. | Next |
| Suggestions follow what the model can do. | Next |
| Audio and video go to a model that accepts them. | Next |
| Order your models by drag or keyboard. | Next |
| Measure a local model's answers, then check, retry and escalate. | Next |
| Manage models in bulk and choose their runtime. | Later |

### 7. MCP connections

State: Next.

| Line | State |
|---|---|
| A bot does not call a tool whose server is offline. | Next |
| A local connection restores itself after a cut. | Next |
| Testing a connection never calls a tool that writes. | Next |
| Files travel to and from a connected app. | Next |
| Personal MCP servers over http, locally or through an enrolled host. | Next |
| Answer an MCP form in the conversation. | Later |

### 8. Approvals and the vault

State: Next.

| Line | State |
|---|---|
| A plain "yes" approves only when a single request waits. | Next |
| Read the whole message and every attachment before allowing it. | Next |
| A verification code is read only after you agree. | Next |
| An agent asks for the access it needs, and no other. | Next |
| Type a PIN or a key in a form outside the conversation; allow execution per shared device; generate a value for a published app. | Later |

### 10. Quotas and spending

State: Next.

| Line | State |
|---|---|
| A discreet view of what is left, weekly and on demand apart. | Next |
| Ask a bot for the organization's statistics. | Next |
| Ask for a raise before the limit and follow the request. | Later |

### 11. Activity and logs

State: Next.

| Line | State |
|---|---|
| Scroll back in a log without being pulled to the bottom. | Next |
| Each active tool shown, then its final detail; shell output live. | Next |
| A fallback when a live connection is blocked. | Next |
| An audit by run; active sessions apart from recent ones, with the reason of a failure. | Later |

### 14. Delegation and the work queue

State: Next.

| Line | State |
|---|---|
| Results of delegated work are found again after a restart. | Next |
| Stop a request while it is still preparing; put a goal on hold. | Next |
| See the remaining tasks and wait for a chosen agent. | Next |
| A bot follows up on a quiet conversation. | Next |

### 16. Plugins, skills and bots

State: Next.

| Line | State |
|---|---|
| Search apps and skills together. | Next |
| Read a skill's files before allowing it; attach a folder to a skill. | Next |
| Make a personal bot from a shared one. | Next |
| Limit a skill to chosen members; import an agent from a trusted manifest. | Later |
| Write and edit skills from the phone. | Later |

### 17. Mail and connected accounts

State: Next.

| Line | State |
|---|---|
| Read the attachments of a message. | Next |
| Write to outside people who cannot give the bot orders. | Next |
| A guided reconnection when consent was refused; cancel a connection and confirm the sign-out. | Next |
| Search several accounts of the same service at once. | Next |
| A bot can suggest the time to send an approved draft; only you schedule the send. The first batches are in a release. | Next |

### 18. Team channels and rooms

State: Next.

| Line | State |
|---|---|
| Send a file link to a channel; notify a team channel, with its address checked. | Next |
| Rooms: mention everyone or a department, close and reopen a finished thread. | Next |
| Open a bot to members outside the team, guests excluded. | Next |

### 21. Conversation and navigation

State: Next.

| Line | State |
|---|---|
| Recents follow you between browsers; keyboard navigation in lists and pins. | Next |
| Quote a selection as a chip; import a conversation by drag and drop. | Next |
| A chat that is not saved, and a plain chat with a model without a bot. | Next |
| Search reaches formulas, and a truncated answer says so. | Next |
| A side question on the phone that does not interrupt the work. | Later |

### 22. Accessibility and preferences

State: Next.

| Line | State |
|---|---|
| Richer announcements for screen readers. | Next |
| Panels that fit their width, tighter dialogs, stronger dark icons. | Next |
| Search for a setting. | Next |

### 23. Calls, meetings and voice

State: Next.

| Line | State |
|---|---|
| Give an answer while a bot is on the phone, and ask for a written draft during a call. | Next |
| The meeting notetaker joins from a link and reports who attended. | Next |
| A dictated send command; more languages for voice and dictation. | Next |
| A warning during a long recording; turn calls and texts off for a team. | Next |
| Pick a voice from a gallery; transfer a call to a person; replay a call from a line. | Later |

### 28. Total customization

State: Next.

| Line | State |
|---|---|
| A 12-column grid engine, on the conversation page first. | Next |
| One layout document per person, synced, with versions and Undo. | Next |
| Every page, window and panel joins the grid; the theme covers every token. | Later |
| A bot proposes a layout or a theme as a preview; you apply it. | Later |

## Later

Planned. Most lines here wait for a design choice before any code; theme 9 is
listed here with the administration themes although its state is Next.

### 9. Identities and administration

State: Next. Parts of this theme belong to Sagax Business, the organization
console, where the first batch of composed roles is being built.

| Line | State |
|---|---|
| Add a second sign-in, another organization or another local profile, and switch in place. The first batches are in a release; the rest follows the chosen design. | Next |
| An administrator composes a role from named permissions and previews who gains or loses a right. | Later |
| Separate timeouts for inactivity, session and token; single sign-on set up in the app. | Later |
| Archive an account and review its access and activity. | Later |
| A member still manages their own bots, accounts and routines without asking anyone. | Later |

### 24. Creation and media

State: Later.

| Line | State |
|---|---|
| Create a design inside the conversation; produce mock-ups and slide decks. | Later |
| Retouch only a painted region of an image; animate elements and edit their timing. | Later |
| Swipe through photos; use a video as a reference. | Next |

### 26. Everyday cards and purchases

State: Later.

| Line | State |
|---|---|
| Book a table, pick an outing, share a place with its route. | Later |
| Review spending and balances of linked accounts. | Later |
| Schedule a purchase; confirm a fraud check; see the receipt at once. | Later |

## Shipped recently

The last releases, newest first. The full notes are in
[docs/releases/](docs/releases/), and the app shows them before and after an
update.

| Release | Date | In one line |
|---|---|---|
| [0.8.212](docs/releases/0.8.212.md) | 2026-12-18 | Interface presets: five layouts, each with its theme, picked in a click. Projects show where they live, the bot panel reads pages, and a conversation on a local model picks up faster. |
| [0.8.211](docs/releases/0.8.211.md) | 2026-12-17 | Four personalization options, all off by default, a take-over bar on the remote session, and a secret typed in a card that comes back to its bot by name. |
| [0.8.210](docs/releases/0.8.210.md) | 2026-12-16 | On Mac, the point layer follows the reference design, and a bot set to send without asking really sends without a card, for its own turns only. |
| [0.8.209](docs/releases/0.8.209.md) | 2026-12-15 | Provider accounts can be removed and come back, a computer's models show with no account on their engine, and that computer's voice can be the backup voice. |
| [0.8.208](docs/releases/0.8.208.md) | 2026-12-15 | Fixes a data loss of 0.8.205 to 0.8.207, where restoring a backup could bring back an old bot list and drop newer bots and conversations. |
| [0.8.207](docs/releases/0.8.207.md) | 2026-12-14 | Fixes a crash of 0.8.205 and 0.8.206 when a bot asked for approval to change something. |
| [0.8.206](docs/releases/0.8.206.md) | 2026-12-14 | The quick bar on Mac, Memory you can review and correct, and settings on six pages, gathering the pre-releases since 0.8.201. |

## How this page is kept current

- One writer, the coordinator of the project, updates this page: whenever a
  merged batch or a new piece of work changes the state of a line, and at
  every release.
- The overview in the [README](README.md#what-is-on-the-roadmap) and this
  page are updated together, so they never disagree.
- A feature pull request never edits this page or the overview. To propose
  an idea or ask about a line, open an
  [issue](https://github.com/pulsatrixtechnologies/sagax/issues).
- The standing rule is in [AGENTS.md](AGENTS.md).
