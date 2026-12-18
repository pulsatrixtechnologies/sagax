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
| 2 | [Voice calls and meetings](#2-voice-calls-and-meetings) | Shipping now | Calls that keep their context, can be searched and resume after a cut. |
| 3 | [Local models and providers](#3-local-models-and-providers) | Shipping now | A local model service is recognized and tested from its own page. |
| 4 | [Chat and pages](#4-chat-and-pages) | Shipping now | The Inbox as a tray at the bell, easier reading, and a page bar you arrange. |
| 5 | [Quick bar](#5-quick-bar) | Being built | Reach a bot from any app on a Mac; pointing at another app is in progress. |
| 6 | [Skills and connected tools](#6-skills-and-connected-tools) | Being built | Read a skill before adding it, and see which skill an answer used. |
| 7 | [One Memory for all your bots](#7-one-memory-for-all-your-bots) | Being built | What your bots know, kept as readable records with their sources. |
| 8 | [Phone calls in each bot's own voice](#8-phone-calls-in-each-bots-own-voice) | Being built | A call on a bot's phone line speaks with the voice set for that bot. |
| 9 | [Faster long histories](#9-faster-long-histories) | Being built | Conversations move to a database, so a long history opens quickly. |
| 10 | [Deep research](#10-deep-research) | Being built | A kept report from several sources, published as a page. |
| 11 | [Several people editing one page](#11-several-people-editing-one-page) | Being built | People write in the same page at the same time. |
| 12 | [Send an approved draft later](#12-send-an-approved-draft-later) | Being built | Approve an email or a message once, for the time you choose. |
| 13 | [iPad like the desktop](#13-ipad-like-the-desktop) | Being built | The iPad app takes the layout and the screens of the desktop app. |
| 14 | [On the phone](#14-on-the-phone) | Next | Scan, photos, and actions on what a message contains, on iPhone and Android. |
| 15 | [More for calls and meetings](#15-more-for-calls-and-meetings) | Next | Answer a bot while it is on the phone; more meeting services. |
| 16 | [Interface layouts](#16-interface-layouts) | Next | The window wears one of five layouts, and each new layout brings its own theme. |
| 17 | [Several accounts in one window](#17-several-accounts-in-one-window) | Later | Switch between accounts, organizations and local profiles in place. |
| 18 | [Custom roles for organizations](#18-custom-roles-for-organizations) | Later | An administrator composes a role and sees who gains what before saving. |

## Shipping now

Merged on `main` since release 0.8.204. These arrive with the next release;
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

### 2. Voice calls and meetings

State: Shipping now.

| Line | State |
|---|---|
| Search the transcript during a call, and find a passage in your voice history ([#7764](https://github.com/pulsatrixtechnologies/sagax/pull/7764)). | Shipping now |
| Resume a voice conversation that was interrupted ([#7784](https://github.com/pulsatrixtechnologies/sagax/pull/7784)). | Shipping now |
| A conversation continues with what earlier calls and recent messages said ([#7770](https://github.com/pulsatrixtechnologies/sagax/pull/7770)). | Shipping now |
| During a voice call, hear the same offers that appear in the chat ([#7782](https://github.com/pulsatrixtechnologies/sagax/pull/7782)). | Shipping now |
| The call card explains a blocked call and the limits of voicemail ([#7780](https://github.com/pulsatrixtechnologies/sagax/pull/7780)). | Shipping now |
| A bot's phone line answers on any server, and for a bot on a model you chose ([#7598](https://github.com/pulsatrixtechnologies/sagax/pull/7598)). | Shipping now |
| Start or cancel a timer by asking from the phone ([#7794](https://github.com/pulsatrixtechnologies/sagax/pull/7794)). | Shipping now |
| The meeting notetaker, an experimental feature, joins a Zoom meeting as a guest ([#7792](https://github.com/pulsatrixtechnologies/sagax/pull/7792)). | Shipping now |
| On CarPlay, the voice screen is presented over the list instead of pushed onto it ([#7649](https://github.com/pulsatrixtechnologies/sagax/pull/7649)). | Shipping now |

### 3. Local models and providers

State: Shipping now.

| Line | State |
|---|---|
| A local model service is recognized, its reasoning levels are read and its start steps are shown ([#7575](https://github.com/pulsatrixtechnologies/sagax/pull/7575)). | Shipping now |
| A tools test on each model's row of a provider's page ([#7622](https://github.com/pulsatrixtechnologies/sagax/pull/7622)). | Shipping now |
| A turn on a local model no longer carries tools that only guides name ([#7493](https://github.com/pulsatrixtechnologies/sagax/pull/7493)). | Shipping now |
| A model server you add accepts request headers, stored write-only ([#7710](https://github.com/pulsatrixtechnologies/sagax/pull/7710)). | Shipping now |
| Settings > Account shows an account's plan beside its connection ([#7483](https://github.com/pulsatrixtechnologies/sagax/pull/7483)). | Shipping now |
| An engine's command line tool that you installed yourself offers its update, applied on a click ([#7654](https://github.com/pulsatrixtechnologies/sagax/pull/7654)). | Shipping now |
| The decision model can sort the requests of a bot on Auto, a job that stays off until you switch it on ([#8139](https://github.com/pulsatrixtechnologies/sagax/pull/8139)). | Shipping now |
| A local model server can announce a decision model, offered beside Jev as the source of fast decisions ([#8182](https://github.com/pulsatrixtechnologies/sagax/pull/8182)). | Shipping now |

### 4. Chat and pages

State: Shipping now.

| Line | State |
|---|---|
| The Inbox opens as a tray at the bell, over the conversation ([#7522](https://github.com/pulsatrixtechnologies/sagax/pull/7522)). | Shipping now |
| Waiting cards that ask the same thing are grouped, never closed ([#7536](https://github.com/pulsatrixtechnologies/sagax/pull/7536)). | Shipping now |
| A reply in progress appears in even pieces, the files of one reply share one card, and arrows move between images ([#7657](https://github.com/pulsatrixtechnologies/sagax/pull/7657)). | Shipping now |
| The context indicator and its menu sit in the message box bar ([#7467](https://github.com/pulsatrixtechnologies/sagax/pull/7467)). | Shipping now |
| A page's bar stays visible, with the shortcuts you choose and order ([#7471](https://github.com/pulsatrixtechnologies/sagax/pull/7471)). | Shipping now |
| Right-click a pinned page chip to unpin it or act on its page ([#7541](https://github.com/pulsatrixtechnologies/sagax/pull/7541)). | Shipping now |
| Attach a `.drawio` diagram to a message ([#7580](https://github.com/pulsatrixtechnologies/sagax/pull/7580)). | Shipping now |
| A bot proposes three looks for its mascot and you choose ([#7747](https://github.com/pulsatrixtechnologies/sagax/pull/7747)). | Shipping now |
| On a Mac, Sagax can start in the menu bar at login without opening its window, and a bot's own desktop can stay on ([#7654](https://github.com/pulsatrixtechnologies/sagax/pull/7654)). | Shipping now |
| A failed turn in a room is reported to the person who wrote, not to the bot's owner ([#7492](https://github.com/pulsatrixtechnologies/sagax/pull/7492)). | Shipping now |
| Security fixes from a full review of the code, such as secrets split across streamed pieces that never reach the event log ([#7635](https://github.com/pulsatrixtechnologies/sagax/pull/7635)). | Shipping now |
| Projects show where each project lives, with its own pages, instructions and files ([#8302](https://github.com/pulsatrixtechnologies/sagax/pull/8302)). | Shipping now |
| A personal switch in the sidebar hides bot avatars, names and roles only ([#8319](https://github.com/pulsatrixtechnologies/sagax/pull/8319)). | Shipping now |

## Being built

A pull request is open or the work is in progress. A line already merged is
marked Shipping now.

### 5. Quick bar

State: Being built.

| Line | State |
|---|---|
| On a Mac, open a bar over any app with Option + Space or from the menu bar, write to a bot and read its answer there ([#7700](https://github.com/pulsatrixtechnologies/sagax/pull/7700)). | Shipping now |
| Dictate in the bar, or hold a live voice conversation from it ([#7751](https://github.com/pulsatrixtechnologies/sagax/pull/7751)). | Shipping now |
| Point at something in another app, an element or a selected text, and ask a bot about it (first steps merged: [#7749](https://github.com/pulsatrixtechnologies/sagax/pull/7749), [#7774](https://github.com/pulsatrixtechnologies/sagax/pull/7774), [#7796](https://github.com/pulsatrixtechnologies/sagax/pull/7796), [#7776](https://github.com/pulsatrixtechnologies/sagax/pull/7776)). | Being built |

### 6. Skills and connected tools

State: Being built.

| Line | State |
|---|---|
| Drop an extension folder on a bot's Skills list to read it before adding its skills ([#7745](https://github.com/pulsatrixtechnologies/sagax/pull/7745)). | Shipping now |
| A bot installs a skill after your approval, and a room keeps a plan ([#7760](https://github.com/pulsatrixtechnologies/sagax/pull/7760)). | Shipping now |
| A skill's row shows how often it was read and used, and a bot's owner chooses who may edit its learned skills ([#7664](https://github.com/pulsatrixtechnologies/sagax/pull/7664)). | Shipping now |
| Read a bot's instructions in a large window and open a skill from them ([#7742](https://github.com/pulsatrixtechnologies/sagax/pull/7742)). | Shipping now |
| Private guides stay available while the bot's computer is offline ([#7778](https://github.com/pulsatrixtechnologies/sagax/pull/7778)). | Shipping now |
| A bot shows how many skills it can use, and an answer names the skill it used ([#7767](https://github.com/pulsatrixtechnologies/sagax/pull/7767)). | Shipping now |
| Show a project's details in the record window of a connected tool ([#6322](https://github.com/pulsatrixtechnologies/sagax/pull/6322)). | Being built |
| Search apps and skills together. | Next |
| Write and edit skills from the phone. | Later |

### 7. One Memory for all your bots

State: Being built.

| Line | State |
|---|---|
| What is known is kept as private, readable records, one per person, company, project or decision; each fact keeps its date, its source and how sure it is, and you can search, edit and undo ([#7758](https://github.com/pulsatrixtechnologies/sagax/pull/7758)). | Shipping now |
| The Memory page opens on what it holds: the kinds of records with their counts, their lists and their sources ([#7772](https://github.com/pulsatrixtechnologies/sagax/pull/7772)). | Shipping now |
| The Memory fills in the background from the sources you connect, and removing a source removes its facts. | Being built |
| A turn leans on your Memory and says what it leaned on ([#7862](https://github.com/pulsatrixtechnologies/sagax/pull/7862)). | Being built |
| Open a record in the side panel and correct a fact once, for every bot ([#7865](https://github.com/pulsatrixtechnologies/sagax/pull/7865)). | Being built |
| Bring your preferences and context in from another assistant. | Next |
| Keep what a document, a page or a site says as a reference, and remove it later. | Later |
| Choose which memories to share, with a person, a team or the organization. | Later |

### 8. Phone calls in each bot's own voice

State: Being built.

| Line | State |
|---|---|
| A call is offered when a computer or a server you declared announces that it can speak ([#7856](https://github.com/pulsatrixtechnologies/sagax/pull/7856)). | Shipping now |
| A call on a bot's phone line follows the voice provider and the voice set for that bot ([#7857](https://github.com/pulsatrixtechnologies/sagax/pull/7857)). | Being built |

### 9. Faster long histories

State: Being built.

| Line | State |
|---|---|
| Each save names the conversations it changed, the groundwork of the move ([#7858](https://github.com/pulsatrixtechnologies/sagax/pull/7858)). | Shipping now |
| The list of conversations moves from files to a database, with nothing you have today lost. | Being built |
| Renaming, pinning or reading a conversation saves that conversation only. | Being built |
| The conversation column loads page by page as you scroll. | Later |
| A recovery page appears when the app cannot read its conversations at startup. | Later |

### 10. Deep research

State: Being built.

| Line | State |
|---|---|
| A research run is recorded for its person and taken up again once when the server starts, the groundwork ([#7846](https://github.com/pulsatrixtechnologies/sagax/pull/7846)). | Shipping now |
| Ask a bot for a kept report on a subject: it reads several sources and publishes the report as a page, with the sources it read. | Being built |
| A research run resumes by itself after a restart, from the sources it already kept. | Being built |
| One card in the conversation follows the run and stops it. | Later |

### 11. Several people editing one page

State: Being built.

| Line | State |
|---|---|
| A page keeps one live document beside its versions ([#7848](https://github.com/pulsatrixtechnologies/sagax/pull/7848)). | Being built |
| Several people write in the same page at the same time, each caret with its name, on the desktop, the web and the phone. | Being built |
| From Share, add a person who may write with you. | Later |

### 12. Send an approved draft later

State: Being built.

| Line | State |
|---|---|
| Approve an email or a message to a connected app for one send, at the time you choose, and cancel before it leaves ([#7849](https://github.com/pulsatrixtechnologies/sagax/pull/7849)). | Being built |
| A bot can suggest the time; only you schedule the send. | Later |

### 13. iPad like the desktop

State: Being built.

| Line | State |
|---|---|
| The shell: the icon rail, the list, the account menu, the chat header and the message box as on the desktop ([#7752](https://github.com/pulsatrixtechnologies/sagax/pull/7752)). | Shipping now |
| The usage menu, its pill, its detail and Settings > Usage ([#7318](https://github.com/pulsatrixtechnologies/sagax/pull/7318)). | Shipping now |
| The message box and the notices. | Being built |
| The transcript, the cards and Settings. | Being built |
| The bot profile, routines, approvals and code tasks, the team and plugins, Memory and the Library, rooms, records, the page editor, calls, windows and the keyboard. | Next |

## Next

Decided, not started.

### 14. On the phone

State: Next. For iPhone and iPad, and for Android where the line says so.

| Line | State |
|---|---|
| Paste a file to attach it; a 3D file shows its own icon ([#7786](https://github.com/pulsatrixtechnologies/sagax/pull/7786)). | Shipping now |
| A path written as code in a message is a link ([#7487](https://github.com/pulsatrixtechnologies/sagax/pull/7487)). | Shipping now |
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

### 15. More for calls and meetings

State: Next.

| Line | State |
|---|---|
| Give an answer while a bot is on the phone, and ask for a written draft during a call. | Next |
| The meeting notetaker joins a Teams meeting from a link and reports who attended. | Next |
| Pick a voice from a gallery, and ask a bot to change its voice or its speed. | Later |
| A temporary caller number for a call, then a number of your own, verified. | Later |
| Rules for a meeting: trust before a bot speaks in a large or outside meeting, and instructions kept for one meeting. | Later |
| Export a meeting's transcript, or delete its notes for good. | Later |

### 16. Interface layouts

State: Next.

| Line | State |
|---|---|
| The window wears one of five layouts: Sagax's own and four others inspired by other apps, Claude, Grok Bot, Claude Duet and Dots ([#8299](https://github.com/pulsatrixtechnologies/sagax/pull/8299), [#8318](https://github.com/pulsatrixtechnologies/sagax/pull/8318), [#8358](https://github.com/pulsatrixtechnologies/sagax/pull/8358), [#8365](https://github.com/pulsatrixtechnologies/sagax/pull/8365), [#8372](https://github.com/pulsatrixtechnologies/sagax/pull/8372)). | Shipping now |
| Each of the four new layouts brings a theme of its own, Claude, Grok Bot, Claude Duet and Dots ([#8312](https://github.com/pulsatrixtechnologies/sagax/pull/8312), [#8334](https://github.com/pulsatrixtechnologies/sagax/pull/8334), [#8335](https://github.com/pulsatrixtechnologies/sagax/pull/8335), [#8337](https://github.com/pulsatrixtechnologies/sagax/pull/8337)). | Shipping now |
| A preset table and its screen in Settings > Customize, to wear a layout and its theme together. | Next |
| A gallery of the layouts. | Next |
| The phone wears its own theme. | Next |

## Later

Planned. Each waits for a design choice before any code.

### 17. Several accounts in one window

State: Later.

| Line | State |
|---|---|
| How several accounts share one window is written down: who owns what, and what a switch keeps ([#7843](https://github.com/pulsatrixtechnologies/sagax/pull/7843)). | Shipping now |
| Add a second sign-in, another organization or another local profile, and switch in place; each account keeps its conversations, drafts and notices. | Later |
| A count beside an account that needs you, and a notification that opens the right account. | Later |
| A call stays on the line while you switch accounts. | Later |

### 18. Custom roles for organizations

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
| [0.8.204](docs/releases/0.8.204.md) | 2026-12-12 | Listen to a reply and follow the words on screen, inspect tool calls, and answer questions right in the chat. |
| [0.8.203](docs/releases/0.8.203.md) | 2026-12-11 | Corrects the hint of the message box and two alignments of 0.8.202. |
| [0.8.202](docs/releases/0.8.202.md) | 2026-12-11 | Settings on six pages, a record in its own window, open pages that update live, the Inbox at the bell, and a message sent during an outage that stays queued. |
| [0.8.201](docs/releases/0.8.201.md) | 2026-12-10 | A local model answers again under an engine whose account is signed out or at its limit, and a bot asked for an app or an artifact makes a Sagax page. |
| [0.8.200](docs/releases/0.8.200.md) | 2026-12-10 | A page can write on a click, code tasks show their work in cards, and the usage menu holds one line per account. |
| [0.8.199](docs/releases/0.8.199.md) | 2026-12-09 | The Today panel becomes personal, a request can be ignored, and record windows read as text. |
| [0.8.198](docs/releases/0.8.198.md) | 2026-12-09 | Pages open on iPhone and iPad and in their bot's conversation. |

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
