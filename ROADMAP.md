# Sagax roadmap

What is being done in Sagax, what is about to ship, and what comes after.
This page is the detail behind the
[roadmap overview in the README](README.md#what-is-on-the-roadmap): the same
themes, in the same order, with the same states.

Last updated: 2026-12-18, after release 0.8.211.

- [How to read this page](#how-to-read-this-page)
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

No date is promised here. A date appears only when a release note states it.

## Overview

| # | Theme | State | In one line |
|---:|---|---|---|
| 1 | [Apple Watch](#1-apple-watch) | Shipping now | Read conversations, dictate a reply and answer cards from the watch. |
| 2 | [Chat and pages](#2-chat-and-pages) | Shipping now | Projects show where each project lives, and a personal switch hides bot avatars in the sidebar. |
| 3 | [Interface layouts](#3-interface-layouts) | Shipping now | Five layouts, each with its theme, and a Presets group in Settings that applies one in a click. |
| 4 | [Quick bar](#4-quick-bar) | Being built | Point at something in another app and ask a bot about it. |
| 5 | [Skills and connected tools](#5-skills-and-connected-tools) | Being built | Show a project's details in the record window of a connected tool. |
| 6 | [One Memory for all your bots](#6-one-memory-for-all-your-bots) | Being built | What your bots know, kept as readable records with their sources. |
| 7 | [Phone calls in each bot's own voice](#7-phone-calls-in-each-bots-own-voice) | Being built | A call on a bot's phone line speaks with the voice set for that bot. |
| 8 | [Faster long histories](#8-faster-long-histories) | Being built | Conversations move to a database, so a long history opens quickly. |
| 9 | [Deep research](#9-deep-research) | Being built | A kept report from several sources, published as a page. |
| 10 | [Several people editing one page](#10-several-people-editing-one-page) | Being built | People write in the same page at the same time. |
| 11 | [Send an approved draft later](#11-send-an-approved-draft-later) | Being built | Approve an email or a message once, for the time you choose. |
| 12 | [iPad like the desktop](#12-ipad-like-the-desktop) | Being built | The iPad app takes the layout and the screens of the desktop app. |
| 13 | [On the phone](#13-on-the-phone) | Next | Scan, photos, and actions on what a message contains, on iPhone and Android. |
| 14 | [More for calls and meetings](#14-more-for-calls-and-meetings) | Next | Answer a bot while it is on the phone; more meeting services. |
| 15 | [Several accounts in one window](#15-several-accounts-in-one-window) | Later | Switch between accounts, organizations and local profiles in place. |
| 16 | [Custom roles for organizations](#16-custom-roles-for-organizations) | Later | An administrator composes a role and sees who gains what before saving. |

## Shipping now

Merged on `main` since release 0.8.211. These arrive with the next release;
the iPhone, iPad and Apple Watch lines arrive with the next build of the
Apple apps.

### 1. Apple Watch

State: Shipping now.

| Line | State |
|---|---|
| Read your conversations on the watch. | Shipping now |
| Dictate a reply to a bot. | Shipping now |
| Answer question and approval cards from the watch. | Shipping now |
| A complication shows how many items wait for you. | Shipping now |

### 2. Chat and pages

State: Shipping now.

| Line | State |
|---|---|
| Projects show where each project lives, with its own pages, instructions and files ([#8302](https://github.com/pulsatrixtechnologies/sagax/pull/8302)). | Shipping now |
| A personal switch hides bot avatars in the sidebar and keeps each bot's name and role ([#8319](https://github.com/pulsatrixtechnologies/sagax/pull/8319)). | Shipping now |

### 3. Interface layouts

State: Shipping now.

| Line | State |
|---|---|
| Five layouts are defined: Sagax's own and four others inspired by other apps, Claude, Grok Bot, Claude Duet and Dots ([#8299](https://github.com/pulsatrixtechnologies/sagax/pull/8299), [#8318](https://github.com/pulsatrixtechnologies/sagax/pull/8318), [#8358](https://github.com/pulsatrixtechnologies/sagax/pull/8358), [#8365](https://github.com/pulsatrixtechnologies/sagax/pull/8365), [#8372](https://github.com/pulsatrixtechnologies/sagax/pull/8372)). | Shipping now |
| Each of the four new layouts brings a theme of its own, Claude, Grok Bot, Claude Duet and Dots ([#8312](https://github.com/pulsatrixtechnologies/sagax/pull/8312), [#8334](https://github.com/pulsatrixtechnologies/sagax/pull/8334), [#8335](https://github.com/pulsatrixtechnologies/sagax/pull/8335), [#8337](https://github.com/pulsatrixtechnologies/sagax/pull/8337)). | Shipping now |
| A preset table applies a layout, its theme and the appearance settings that layout lists ([#8396](https://github.com/pulsatrixtechnologies/sagax/pull/8396)). | Shipping now |
| A Presets group in Settings > General > Appearance > More appearance applies a preset in one click, and its Layout row changes the layout alone ([#8414](https://github.com/pulsatrixtechnologies/sagax/pull/8414)). | Shipping now |
| A development gallery draws the five layouts with the app's own parts ([#8412](https://github.com/pulsatrixtechnologies/sagax/pull/8412)). | Shipping now |

## Being built

A pull request is open or the work is in progress. A line already merged is
marked Shipping now.

### 4. Quick bar

State: Being built.

| Line | State |
|---|---|
| Point at something in another app, an element or a selected text, and ask a bot about it (first steps merged: [#7749](https://github.com/pulsatrixtechnologies/sagax/pull/7749), [#7774](https://github.com/pulsatrixtechnologies/sagax/pull/7774), [#7796](https://github.com/pulsatrixtechnologies/sagax/pull/7796), [#7776](https://github.com/pulsatrixtechnologies/sagax/pull/7776)). | Being built |

### 5. Skills and connected tools

State: Being built.

| Line | State |
|---|---|
| Show a project's details in the record window of a connected tool ([#6322](https://github.com/pulsatrixtechnologies/sagax/pull/6322)). | Being built |
| Search apps and skills together. | Next |
| Write and edit skills from the phone. | Later |

### 6. One Memory for all your bots

State: Being built.

| Line | State |
|---|---|
| The Memory fills in the background from the sources you connect, and removing a source removes its facts. | Being built |
| A turn leans on your Memory and says what it leaned on ([#7862](https://github.com/pulsatrixtechnologies/sagax/pull/7862)). | Being built |
| Open a record in the side panel and correct a fact once, for every bot ([#7865](https://github.com/pulsatrixtechnologies/sagax/pull/7865)). | Being built |
| Bring your preferences and context in from another assistant. | Next |
| Keep what a document, a page or a site says as a reference, and remove it later. | Later |
| Choose which memories to share, with a person, a team or the organization. | Later |

### 7. Phone calls in each bot's own voice

State: Being built.

| Line | State |
|---|---|
| A call on a bot's phone line follows the voice provider and the voice set for that bot ([#7857](https://github.com/pulsatrixtechnologies/sagax/pull/7857)). | Being built |

### 8. Faster long histories

State: Being built.

| Line | State |
|---|---|
| The list of conversations moves from files to a database, with nothing you have today lost. | Being built |
| Renaming, pinning or reading a conversation saves that conversation only. | Being built |
| The conversation column loads page by page as you scroll. | Later |
| A recovery page appears when the app cannot read its conversations at startup. | Later |

### 9. Deep research

State: Being built.

| Line | State |
|---|---|
| Ask a bot for a kept report on a subject: it reads several sources and publishes the report as a page, with the sources it read. | Being built |
| A research run resumes by itself after a restart, from the sources it already kept. | Being built |
| One card in the conversation follows the run and stops it. | Later |

### 10. Several people editing one page

State: Being built.

| Line | State |
|---|---|
| A page keeps one live document beside its versions ([#7848](https://github.com/pulsatrixtechnologies/sagax/pull/7848)). | Being built |
| Several people write in the same page at the same time, each caret with its name, on the desktop, the web and the phone. | Being built |
| From Share, add a person who may write with you. | Later |

### 11. Send an approved draft later

State: Being built.

| Line | State |
|---|---|
| Approve an email or a message to a connected app for one send, at the time you choose, and cancel before it leaves ([#7849](https://github.com/pulsatrixtechnologies/sagax/pull/7849)). | Being built |
| A bot can suggest the time; only you schedule the send. | Later |

### 12. iPad like the desktop

State: Being built.

| Line | State |
|---|---|
| The message box and the notices. | Being built |
| The transcript, the cards and Settings. | Being built |
| The bot profile, routines, approvals and code tasks, the team and plugins, Memory and the Library, rooms, records, the page editor, calls, windows and the keyboard. | Next |

## Next

Decided, not started.

### 13. On the phone

State: Next. For iPhone and iPad, and for Android where the line says so.

| Line | State |
|---|---|
| Switch account when a link to a bot needs another sign-in, and open a teammate's invitation from a link. | Next |
| Review grouped approvals and allow them together. | Next |
| Call, write, open a date in the calendar, open an address or track a parcel from what a message contains. | Next |
| Select the text recognized in a photo. | Next |
| Scan a document into the chat, both sides of a card included. | Next |
| Pick among your latest photos from the attach button, with a live camera tile. | Next |
| Swipe through the images saved in the Library, and see pictures inside pages. | Next |
| Share a place with its name, its address and a map link. | Next |
| A banner in the app for a new question or reply. | Next |
| On Android, open shared pages inside the app and keep talking while you use other apps. | Next |
| Mute a call from a headset's button, and adjust it from the watch's crown. | Next |
| Wake a bot's sleeping computer by calling it or by searching from the phone. | Next |
| Set a monthly spending cap from the phone. | Later |
| Send a photo with numbered notes, and write a long draft full screen. | Later |

### 14. More for calls and meetings

State: Next.

| Line | State |
|---|---|
| Give an answer while a bot is on the phone, and ask for a written draft during a call. | Next |
| The meeting notetaker joins a Teams meeting from a link and reports who attended. | Next |
| Pick a voice from a gallery, and ask a bot to change its voice or its speed. | Later |
| A temporary caller number for a call, then a number of your own, verified. | Later |
| Rules for a meeting: trust before a bot speaks in a large or outside meeting, and instructions kept for one meeting. | Later |
| Export a meeting's transcript, or delete its notes for good. | Later |

## Later

Planned. Each waits for a design choice before any code.

### 15. Several accounts in one window

State: Later.

| Line | State |
|---|---|
| Add a second sign-in, another organization or another local profile, and switch in place; each account keeps its conversations, drafts and notices. | Later |
| A count beside an account that needs you, and a notification that opens the right account. | Later |
| A call stays on the line while you switch accounts. | Later |

### 16. Custom roles for organizations

State: Later. This is part of Sagax Business, the organization console.

| Line | State |
|---|---|
| An administrator composes a role from named permissions and gives it to a person or to a team. | Later |
| Before saving a change, a preview shows who gains and who loses a right, and why. | Later |
| A member still manages their own bots, accounts and routines without asking anyone. | Later |

## Shipped recently

The last releases, newest first. The full notes are in
[docs/releases/](docs/releases/), and the app shows them before and after an
update.

| Release | Date | In one line |
|---|---|---|
| [0.8.211](docs/releases/0.8.211.md) | 2026-12-17 | Four personalization options, all off by default, a take-over bar on the remote session, and a secret typed in a card that comes back to its bot by name. |
| [0.8.210](docs/releases/0.8.210.md) | 2026-12-16 | On Mac, the point layer follows the reference design, and a bot set to send without asking really sends without a card, for its own turns only. |
| [0.8.209](docs/releases/0.8.209.md) | 2026-12-15 | Provider accounts can be removed and come back, a computer's models show with no account on their engine, and that computer's voice can be the backup voice. |
| [0.8.208](docs/releases/0.8.208.md) | 2026-12-15 | Fixes a data loss of 0.8.205 to 0.8.207, where restoring a backup could bring back an old bot list and drop newer bots and conversations. |
| [0.8.207](docs/releases/0.8.207.md) | 2026-12-14 | Fixes a crash of 0.8.205 and 0.8.206 when a bot asked for approval to change something. |
| [0.8.206](docs/releases/0.8.206.md) | 2026-12-14 | The quick bar on Mac, Memory you can review and correct, and settings on six pages, gathering the pre-releases since 0.8.201. |
| [0.8.205](docs/releases/0.8.205.md) | 2026-12-14 | The quick bar on Mac, Memory records you can read and correct, and replies that appear as the bot writes. |
| [0.8.204](docs/releases/0.8.204.md) | 2026-12-12 | Listen to a reply and follow the words on screen, inspect tool calls, and answer questions right in the chat. |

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
