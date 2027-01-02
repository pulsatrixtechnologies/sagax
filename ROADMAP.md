# Sagax roadmap

What is being done in Sagax, what is about to ship, and what comes after.
This page is the detail behind the
[roadmap overview in the README](README.md#what-is-on-the-roadmap): the same
themes, in the same order, with the same states.

Last updated: 2027-01-02, after release 0.8.226.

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
| Shipping now | Merged on `main`, in no release or app build yet. The release date is still open. |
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

The latest stable release is [0.8.226](docs/releases/0.8.226.md). It reworks
the Customize mode: nothing on the screen moves when the mode opens, and the
controls of an element appear on one small bar beside it. It also carries two
lots of small desktop repairs, the first from comparing the Grok Bot layout
with its reference, and the export of a long conversation now takes all of it.
[0.8.225](docs/releases/0.8.225.md) repairs a press on a sidebar row that
0.8.224 could lose while the rows moved, brings the floating mascot's message
field to the pointer, opens the Inbox as a full page and draws one tooltip for
the whole app.

Both releases update the web, the desktop app and the server. No new iPhone,
iPad or Apple Watch build comes with them: those changes are
[waiting for the next build](#shipping-now). Work now goes into 0.8.227.

## Overview

| # | Theme | State | In one line | Tracking |
|---:|---|---|---|---|
| 1 | [Layouts true to their reference](#1-layouts-true-to-their-reference) | Being built | Each layout has the functions of its reference app and behaves like it. | [#8478](https://github.com/pulsatrixtechnologies/sagax/issues/8478), [#11692](https://github.com/pulsatrixtechnologies/sagax/issues/11692) |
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
| 12 | [Machines and places](#12-machines-and-places) | Next | Work continues on the right machine; closing the lid hands it to the server. | [#9218](https://github.com/pulsatrixtechnologies/sagax/issues/9218) |
| 13 | [Routines and tasks](#13-routines-and-tasks) | Next | A routine restarts without doing its work twice. | [#9219](https://github.com/pulsatrixtechnologies/sagax/issues/9219) |
| 14 | [Delegation and the work queue](#14-delegation-and-the-work-queue) | Next | Results survive a restart, and a request stops while it is still preparing. | [#9220](https://github.com/pulsatrixtechnologies/sagax/issues/9220) |
| 15 | [Library, projects and long histories](#15-library-projects-and-long-histories) | Being built | Find a conversation and what it produced; a long history opens quickly. | [#9221](https://github.com/pulsatrixtechnologies/sagax/issues/9221) |
| 16 | [Plugins, skills and bots](#16-plugins-skills-and-bots) | Next | Read a skill's files before allowing it, and give it to the right people. | [#9222](https://github.com/pulsatrixtechnologies/sagax/issues/9222) |
| 17 | [Mail and connected accounts](#17-mail-and-connected-accounts) | Next | Read attachments and answer without handing the bot to the sender. | [#9223](https://github.com/pulsatrixtechnologies/sagax/issues/9223) |
| 18 | [Team channels and rooms](#18-team-channels-and-rooms) | Next | Send a file to the right channel and limit who can reach a bot. | [#9224](https://github.com/pulsatrixtechnologies/sagax/issues/9224) |
| 19 | [One Memory for all your bots](#19-one-memory-for-all-your-bots) | Being built | What your bots know, kept as readable records with their sources. | [#9225](https://github.com/pulsatrixtechnologies/sagax/issues/9225) |
| 20 | [Documents, pages and publishing](#20-documents-pages-and-publishing) | Being built | Deep research, several people in one page, control over what is public. | [#9226](https://github.com/pulsatrixtechnologies/sagax/issues/9226) |
| 21 | [Conversation and navigation](#21-conversation-and-navigation) | Being built | Pick a conversation back up and write without losing a draft. | [#9227](https://github.com/pulsatrixtechnologies/sagax/issues/9227) |
| 22 | [Accessibility and preferences](#22-accessibility-and-preferences) | Next | Keyboard, screen reader and small screens. | [#9228](https://github.com/pulsatrixtechnologies/sagax/issues/9228) |
| 23 | [Calls, meetings and voice](#23-calls-meetings-and-voice) | Next | Talk, point and review a decision without leaving the call. | [#9229](https://github.com/pulsatrixtechnologies/sagax/issues/9229) |
| 24 | [Creation and media](#24-creation-and-media) | Next | Annotate an image and prepare a presentation from a conversation. | [#9230](https://github.com/pulsatrixtechnologies/sagax/issues/9230) |
| 25 | [iPhone, iPad and Apple Watch](#25-iphone-ipad-and-apple-watch) | Being built | The iPad like the desktop; the phone and the watch for the essentials. | [#9952](https://github.com/pulsatrixtechnologies/sagax/issues/9952) |
| 26 | [Everyday cards and purchases](#26-everyday-cards-and-purchases) | Later | Compare offers, confirm a purchase, find the receipt. | [#9231](https://github.com/pulsatrixtechnologies/sagax/issues/9231) |
| 27 | [Working through a server outage](#27-working-through-a-server-outage) | Being built | A bot answers on a local model while the organization server is down. | [#9232](https://github.com/pulsatrixtechnologies/sagax/issues/9232) |
| 28 | [Total customization](#28-total-customization) | Next | Place every element where you want it; the theme follows everywhere. | [#9233](https://github.com/pulsatrixtechnologies/sagax/issues/9233) |

Release coordination ([#9208](https://github.com/pulsatrixtechnologies/sagax/issues/9208)) and keeping this page and the README
current ([#9779](https://github.com/pulsatrixtechnologies/sagax/issues/9779)) span multiple themes.

The [everyday work tracker](https://github.com/pulsatrixtechnologies/sagax/issues/9382) groups related batches across
[voice and capture](https://github.com/pulsatrixtechnologies/sagax/issues/9652), [models and plan usage](https://github.com/pulsatrixtechnologies/sagax/issues/9654),
[tools and access](https://github.com/pulsatrixtechnologies/sagax/issues/9656), [collaboration](https://github.com/pulsatrixtechnologies/sagax/issues/9659),
[automation](https://github.com/pulsatrixtechnologies/sagax/issues/9661), [memory and files](https://github.com/pulsatrixtechnologies/sagax/issues/9664),
[navigation and widgets](https://github.com/pulsatrixtechnologies/sagax/issues/9666) and [computers](https://github.com/pulsatrixtechnologies/sagax/issues/9668).
Separate trackers cover [opening projects](https://github.com/pulsatrixtechnologies/sagax/issues/9354) and
[browsing and editing bot knowledge](https://github.com/pulsatrixtechnologies/sagax/issues/9361).

## Shipping now

Merged on `main`, in no release or app build yet. The first five lines are
web, desktop and server changes merged after 0.8.226. The other lines arrive
with the next build of the iPhone and iPad app, or of the Android app.

| Line | Theme |
|---|---|
| Unread moves above Projects in installations that already exist, when the saved order is still the default one. A tooltip no longer covers the end of a message being written, and each conversation keeps its own export progress ([#11785](https://github.com/pulsatrixtechnologies/sagax/pull/11785)). | 21 |
| In a room, the menu of a row in All threads can be pressed. Quote stays inside the window at larger text, and Escape stops dictation after a click on the microphone ([#11792](https://github.com/pulsatrixtechnologies/sagax/pull/11792)). | 21 |
| At larger text, a teammate's card stays on the Team map and the routine filters stay inside the window. Nineteen descriptions in the connections catalogue are in French ([#11781](https://github.com/pulsatrixtechnologies/sagax/pull/11781)). | 22 |
| The desktop mascot is not reloaded when its page said it was ready just before the reload started ([#11805](https://github.com/pulsatrixtechnologies/sagax/pull/11805)). | 2 |
| The first-day guide closes with Escape, and at extra large text in a narrow window "Skip tour" and the providers' names wrap ([#11801](https://github.com/pulsatrixtechnologies/sagax/pull/11801)). | 22 |
| On iPhone, the Duet layout puts your primary bot at the top of the conversation. You can choose which controls appear in Customize ([#11070](https://github.com/pulsatrixtechnologies/sagax/pull/11070)). | 1 |
| The Android app will show an authorized application's name above the message it sent ([#11038](https://github.com/pulsatrixtechnologies/sagax/pull/11038)). | 21 |
| iPhone and iPad: the missing conversation content, the conversation screen, offline states, more of the interface in French, one skin for every screen, system menus and a choice of app icon ([#10614](https://github.com/pulsatrixtechnologies/sagax/pull/10614)). On iPhone, the weekly run count has its label again and the French wording matches the desktop for Find and Always allow ([#10706](https://github.com/pulsatrixtechnologies/sagax/pull/10706)). Some text still appears in English ([#10620](https://github.com/pulsatrixtechnologies/sagax/issues/10620)). | 25 |
| On iPhone and iPad, open a temporary remote session or control an enrolled computer in the app. On iPad, the bot panels, routines and message bar work in portrait and landscape ([#11070](https://github.com/pulsatrixtechnologies/sagax/pull/11070)). | 25 |
| Pin a comparison from a bot as an iPhone widget or show it on your Mac through iPhone widgets. Tap a row to open the original message. If a refresh fails, you can still see the last values and their time ([#11052](https://github.com/pulsatrixtechnologies/sagax/pull/11052)). | 25 |
| On iPhone and iPad, a phone paired before secure entry existed can fill a bot's secret request card ([#10237](https://github.com/pulsatrixtechnologies/sagax/pull/10237)), and a video card loads its media when you press Play ([#10363](https://github.com/pulsatrixtechnologies/sagax/pull/10363)). | 25 |
| Also in the next iPhone and iPad build: matching desktop wording ([#10305](https://github.com/pulsatrixtechnologies/sagax/pull/10305), [#10500](https://github.com/pulsatrixtechnologies/sagax/pull/10500)), a shorter approval card ([#9595](https://github.com/pulsatrixtechnologies/sagax/pull/9595)), the server name in copied links ([#10109](https://github.com/pulsatrixtechnologies/sagax/pull/10109)), the webhook name above its message ([#11112](https://github.com/pulsatrixtechnologies/sagax/pull/11112)) and lighter voice recordings ([#11223](https://github.com/pulsatrixtechnologies/sagax/pull/11223)). | 25 |
| iPhone and iPad: a bot that waits for you keeps its eyes open ([#11393](https://github.com/pulsatrixtechnologies/sagax/pull/11393)), and a turn that waits for a free place says so ([#11582](https://github.com/pulsatrixtechnologies/sagax/pull/11582)). | 25 |
| iPhone and iPad: a call runs on the voice provider you chose ([#10225](https://github.com/pulsatrixtechnologies/sagax/pull/10225)). | 23 |
| On iPhone, a home screen widget to write, dictate or call, and on Apple Watch, complications to read, dictate or call ([#11070](https://github.com/pulsatrixtechnologies/sagax/pull/11070)). | 1 |

## Being built

A pull request is open or the work is in progress. A line already merged is
listed under Shipping now.

### 1. Layouts true to their reference

State: Being built. The desktop offers Pulsatrix, Studio, Atelier and layouts
inspired by Claude, Grok Bot and Dots. One choice applies the layout, colours
and settings together.

| Line | State |
|---|---|
| Inspired by Grok Bot. The web layout is being updated in batches, one part of the interface at a time ([#9671](https://github.com/pulsatrixtechnologies/sagax/issues/9671)). | Being built |
| The top of the window: drag the window without triggering a control, in every desktop layout. | Being built |
| A better experience than each layout's reference app on Mac, Windows, iPhone and iPad ([#11692](https://github.com/pulsatrixtechnologies/sagax/issues/11692)). The Grok Bot and Claude layouts have had a desktop audit, read in the code and not run; Dots and the iPhone and iPad audits are still to do. A first lot of desktop repairs from the Grok Bot audit is in 0.8.226. The repairs are not finished. | Being built |
| A quality pass of each layout, screen by screen, with long and empty data. | Next |
| Grok Bot: search looks further back. Dots: conversation header. | Next |
| Bring the remaining desktop layouts to iPhone and iPad. Dots has only its widgets there, with no screen of its own ([#11693](https://github.com/pulsatrixtechnologies/sagax/issues/11693)), and Claude Duet is not drawn on iPad ([#8713](https://github.com/pulsatrixtechnologies/sagax/issues/8713)). | Next |
| Point and chat from the floating mascot on Windows and Linux. It exists on the Mac only, and it has not been tried in the real Mac app ([#11705](https://github.com/pulsatrixtechnologies/sagax/issues/11705)). | Next |
| Dots: menu bar item ([#8716](https://github.com/pulsatrixtechnologies/sagax/issues/8716)). | Next |

### 2. Reliability

State: Being built. One fix per pull request, each with a test that fails
first. A defect that cannot be reproduced is closed with the evidence.

| Line | State |
|---|---|
| A key for a personal MCP server is kept only in the vault. | Being built |
| Engine fixes: model lists that wait for discovery. | Next |
| A list of possible defects from a review of comparable code, each checked by a failing test before any change. | Next |
| The list of known test failures on `main` is emptied, one test at a time. | Next |

### 3. Remote control of your computers

State: Being built.

| Line | State |
|---|---|
| A proof bench: the viewer, the server and the host agent exchange real frames and real input. | Being built |
| A Windows PC with nobody in front of it, lock screen and elevation prompts included. | Next |
| Fluid video with a still-image fallback, and quality you change during the session. | Next |
| Clipboard and sound; wake a sleeping machine. | Next |
| Signed host builds that update themselves. | Next |
| Stop a device's session from the phone. | Later |

### 4. A server that installs with a double-click

State: Being built. One system service installs, updates, backs up and
repairs the server, on macOS, Windows and Linux. No container, no terminal.
The screen designs are settled on study A: the [easy-install study
index](docs/mockups/easy-install/README.md) keeps the chosen images as the
reference for these screens ([install](docs/mockups/easy-install/install-A-fr-light.png),
[share](docs/mockups/easy-install/share-A-fr-light.png),
[print](docs/mockups/easy-install/print-A-fr-light.png) and the rest of the index).

| Line | State |
|---|---|
| A test bench that installs on disposable machines of each system. | Being built |
| Installers for macOS, Windows and Linux, and a prepared machine claimed from a link. | Next |
| Signed updates at night, with a return to the previous version when a check fails. | Next |
| Encrypted backups with a printable recovery sheet, to another device of yours or to managed storage. | Next |
| A health page with a few fixed repairs. | Next |
| Invitations by link and code, on the same network first, then anywhere through an encrypted relay. | Next |
| Every bot works in an isolated environment, never directly on the machine. | Next |
| An existing container or package install moves over with nothing lost. | Next |
| Choose when an update installs. | Later |

### 15. Library, projects and long histories

State: Being built.

| Line | State |
|---|---|
| The list of conversations moves from files to a database, with nothing you have today lost. | Being built |
| Renaming, pinning or reading a conversation saves that conversation only. | Being built |
| Archives leave search but keep their transcripts. | Next |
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

### 21. Conversation and navigation

State: Being built.

| Line | State |
|---|---|
| Contacts between two Sagax without an organization ([#10073](https://github.com/pulsatrixtechnologies/sagax/issues/10073)): the contact records, device keys and safety rules are on `main` ([#10522](https://github.com/pulsatrixtechnologies/sagax/pull/10522), [#10524](https://github.com/pulsatrixtechnologies/sagax/pull/10524), [#10600](https://github.com/pulsatrixtechnologies/sagax/pull/10600), [#10612](https://github.com/pulsatrixtechnologies/sagax/pull/10612)). The rules keep track of which device added which, even after a contact forgets a device in the chain ([#10693](https://github.com/pulsatrixtechnologies/sagax/pull/10693)). There is no screen yet. | Being built |
| Recents follow you between browsers; keyboard navigation in lists and pins. | Next |
| Quote a selection as a chip; import a conversation by drag and drop. | Next |
| A chat that is not saved, and a plain chat with a model without a bot. | Next |
| Search reaches formulas, and a truncated answer says so. | Next |
| A side question on the phone that does not interrupt the work. | Later |
| Attach a recording of part of your screen, with your voice, to a draft ([#9702](https://github.com/pulsatrixtechnologies/sagax/issues/9702)). The recording part is in 0.8.217; nothing in the app starts it yet. | Later |

### 25. iPhone, iPad and Apple Watch

State: Being built.

| Line | State |
|---|---|
| Match the desktop on iPad for notices, conversation history, cards and Settings. | Being built |
| The remaining iPad screens, measured pair by pair against the desktop. | Next |
| On the phone: grouped approvals, actions on what a message contains, scan a document, pick among your latest photos, a banner for a new reply. | Next |
| Pair a phone to a computer with the 12-character code. | Next |
| CarPlay and Apple Watch work end to end. | Next |
| Start a call from a watch complication; a home screen you compose with widgets. | Later |

### 27. Working through a server outage

State: Being built.

| Line | State |
|---|---|
| Use a local model during an outage even when no external provider is available. | Being built |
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
| Add controls in Settings to download and check a local model. | Next |
| Costs by project code. | Next |
| Publish a tool from a conversation, with its configuration kept on the server and its audience checked. | Next |
| A shared spreadsheet with formulas. | Later |
| Share your screen during a call; a two-way interpreter on one phone. | Later |

### 6. Engines and private data

State: Next.

| Line | State |
|---|---|
| Video goes to a model that accepts it. | Next |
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
| Answer an MCP form in the conversation. | Later |

### 8. Approvals and the vault

State: Next.

| Line | State |
|---|---|
| A plain "yes" approves only when a single request waits. | Next |
| Review every attachment before approving a message. | Next |
| A verification code is read only after you agree. | Next |
| An agent asks for the access it needs, and no other. | Next |
| Type a PIN or a key in a form outside the conversation; allow execution per shared device; generate a value for a published app. | Later |

### 10. Quotas and spending

State: Next.

| Line | State |
|---|---|
| A discreet view of what is left, weekly and on demand apart. | Next |
| Ask for a raise before the limit and follow the request. | Later |

### 11. Activity and logs

State: Next.

| Line | State |
|---|---|
| Scroll back in a log without being pulled to the bottom. | Next |
| Each active tool shown, then its final detail; shell output live. | Next |
| A fallback when a live connection is blocked. | Next |
| An audit by run; active sessions apart from recent ones, with the reason of a failure. | Later |
| A screen for the anonymous product counts ([#9201](https://github.com/pulsatrixtechnologies/sagax/issues/9201)). In 0.8.217, an administrator can only read them through the server, when product insights are on. | Next |

### 12. Machines and places

State: Next.

| Line | State |
|---|---|
| A folder restriction survives a restart, and errors show where they happen. | Next |
| One list of every machine the bots can reach. | Next |
| Run a shell block on the machine you choose; remove an offline runtime once it is drained. | Next |
| Command rights per account, a second check before a machine is trusted, shared machine tabs. | Later |

### 13. Routines and tasks

State: Next.

| Line | State |
|---|---|
| A routine restarted within fifteen minutes keeps its context. | Next |
| Edit routines and tools in conversation; explain incompatible settings. | Next |
| The task board loads by page; change a task's state from its trail; snooze or finish in one step. | Next |
| Move events and search tasks by description. | Later |

### 14. Delegation and the work queue

State: Next.

| Line | State |
|---|---|
| Stop a request while it is still preparing; put a goal on hold. | Next |
| See the remaining tasks and wait for a chosen agent. | Next |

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

Planned. Most lines here wait for a design choice before any code; themes 9
and 24 are listed here although their state is Next.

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

State: Next.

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
| [0.8.226](docs/releases/0.8.226.md) | 2027-01-02 | The Customize mode moves nothing when it opens and shows one small bar beside the chosen element; two lots of small desktop repairs, and the export of a long conversation takes all of it. Web, desktop and server only. |
| [0.8.225](docs/releases/0.8.225.md) | 2027-01-01 | Repairs a lost press on a moving sidebar row; the mascot's message field comes to the pointer, the Inbox opens as a full page and one tooltip serves the app. Web, desktop and server only. |
| [0.8.224](docs/releases/0.8.224.md) | 2027-01-01 | The floating mascot answers the pointer and starts point and chat on the Mac, changes on screen move instead of jumping, and bot turns can be limited. Web, desktop and server only. |
| [0.8.223](docs/releases/0.8.223.md) | 2027-01-01 | Both of two messages sent in a row are answered, bots read the iCloud calendars you select, MiniMax Code signs in from Settings and automatic replies in a room have a limit. Web, desktop and server only. |
| [0.8.222](docs/releases/0.8.222.md) | 2027-01-01 | Pre-release, replaced by 0.8.223, which repairs a regression it introduced: a message that failed could be given to the engine again. |
| [0.8.221](docs/releases/0.8.221.md) | 2027-01-01 | Repairs two defects delivered in 0.8.220, in rooms with several bots and after a Stop, and carries the changes merged since. Web, desktop and server only. |
| [0.8.220](docs/releases/0.8.220.md) | 2026-12-31 | Pages synced with a GitHub repository you choose, dictation without filler words, and reworked projects and achievements. Web, desktop and server only. |
| [0.8.219](docs/releases/0.8.219.md) | 2026-12-30 | A fix release for the server: a server with many conversations answers soon after a start. Web, desktop and server only. |
| [0.8.218](docs/releases/0.8.218.md) | 2026-12-30 | The desktop app starts again after a computer restart when the computer's network name changed, and Customize trays stay clear of the conversation. Carries everything in 0.8.217. Web, desktop and server only. |
| [0.8.217](docs/releases/0.8.217.md) | 2026-12-30 | Pre-release. Context and plan limits as rings, back and forward shortcuts, an unread filter, "My pins" and drawing together on a page. Web, desktop and server only. |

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
