# Sagax roadmap

What is being done in Sagax, what is about to ship, and what comes after.
This page is the detail behind the
[roadmap overview in the README](README.md#what-is-on-the-roadmap): the same
themes, in the same order, with the same states.

Last updated: 2026-12-27.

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
| Shipping now | Merged on `main`, in no release yet. The release date is still open. |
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

The latest stable release is [0.8.216](docs/releases/0.8.216.md). It fixes
how you confirm routine changes and how Sagax handles calls and texts.
[0.8.215](docs/releases/0.8.215.md) made the Sagax theme the default,
added Apple Watch support and put each project next to its bot.
The [changes on main](#shipping-now) below have not reached a release yet.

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
| 24 | [Creation and media](#24-creation-and-media) | Later | Annotate an image and prepare a presentation from a conversation. | [#9230](https://github.com/pulsatrixtechnologies/sagax/issues/9230) |
| 25 | [iPhone, iPad and Apple Watch](#25-iphone-ipad-and-apple-watch) | Being built | The iPad like the desktop; the phone and the watch for the essentials. | [#9952](https://github.com/pulsatrixtechnologies/sagax/issues/9952) |
| 26 | [Everyday cards and purchases](#26-everyday-cards-and-purchases) | Later | Compare offers, confirm a purchase, find the receipt. | [#9231](https://github.com/pulsatrixtechnologies/sagax/issues/9231) |
| 27 | [Working through a server outage](#27-working-through-a-server-outage) | Being built | A bot answers on a local model while the organization server is down. | [#9232](https://github.com/pulsatrixtechnologies/sagax/issues/9232) |
| 28 | [Total customization](#28-total-customization) | Next | Place every element where you want it; the theme follows everywhere. | [#9233](https://github.com/pulsatrixtechnologies/sagax/issues/9233) |

Release coordination ([#9208](https://github.com/pulsatrixtechnologies/sagax/issues/9208)),
maintenance ([#9953](https://github.com/pulsatrixtechnologies/sagax/issues/9953))
and documentation ([#9235](https://github.com/pulsatrixtechnologies/sagax/issues/9235)) span multiple themes.

The [everyday work tracker](https://github.com/pulsatrixtechnologies/sagax/issues/9382) groups related batches across
[voice and capture](https://github.com/pulsatrixtechnologies/sagax/issues/9652), [models and plan usage](https://github.com/pulsatrixtechnologies/sagax/issues/9654),
[tools and access](https://github.com/pulsatrixtechnologies/sagax/issues/9656), [collaboration](https://github.com/pulsatrixtechnologies/sagax/issues/9659),
[automation](https://github.com/pulsatrixtechnologies/sagax/issues/9661), [memory and files](https://github.com/pulsatrixtechnologies/sagax/issues/9664),
[navigation and widgets](https://github.com/pulsatrixtechnologies/sagax/issues/9666) and [computers](https://github.com/pulsatrixtechnologies/sagax/issues/9668).
Separate trackers cover [opening projects](https://github.com/pulsatrixtechnologies/sagax/issues/9354) and
[browsing and editing bot knowledge](https://github.com/pulsatrixtechnologies/sagax/issues/9361).

## Shipping now

Merged on `main` since 0.8.216. These changes are still unreleased.

Behind the scenes, the server entry file is
being split into smaller modules ([#10485](https://github.com/pulsatrixtechnologies/sagax/pull/10485), [#10507](https://github.com/pulsatrixtechnologies/sagax/pull/10507), [#10547](https://github.com/pulsatrixtechnologies/sagax/pull/10547)).

| Line | Theme |
|---|---|
| By default, a request that arrives by email or text waits for your approval before it installs or writes anything ([#10067](https://github.com/pulsatrixtechnologies/sagax/pull/10067)), and a request quoted from a text or a call opens a card in the app ([#10413](https://github.com/pulsatrixtechnologies/sagax/pull/10413)). | 8 |
| When your bot acts on an email or text, your bot asks before it sends a message to a colleague, changes how a page refreshes or deletes the page ([#10740](https://github.com/pulsatrixtechnologies/sagax/pull/10740)). | 8 |
| A rule you turn on for outside requests also covers an application you authorized ([#10729](https://github.com/pulsatrixtechnologies/sagax/pull/10729)). Choose "Always" for a routine requested by text and the same request from the same number goes through without another card ([#10722](https://github.com/pulsatrixtechnologies/sagax/pull/10722)). Both rule cards mention authorized applications ([#10833](https://github.com/pulsatrixtechnologies/sagax/pull/10833)). In Settings, a new approval for creating one specific routine shows its name ([#10868](https://github.com/pulsatrixtechnologies/sagax/pull/10868)). | 8 |
| A member who can only use a shared bot needs the owner's approval to change its rules ([#10469](https://github.com/pulsatrixtechnologies/sagax/pull/10469)). The request reaches the owner in their current conversation and the answer comes back in the member's conversation ([#10872](https://github.com/pulsatrixtechnologies/sagax/pull/10872)). | 8 |
| Question and approval cards: a question card never loses an answer already chosen ([#10528](https://github.com/pulsatrixtechnologies/sagax/pull/10528)), approval cards fit, read in the app's language and keep the focus ([#10532](https://github.com/pulsatrixtechnologies/sagax/pull/10532)), and saying no works or says why ([#10537](https://github.com/pulsatrixtechnologies/sagax/pull/10537)). | 8 |
| A pinned multiple-choice question counts your selections beside Send ([#10739](https://github.com/pulsatrixtechnologies/sagax/pull/10739)). With reduced motion, an approval you can answer in the conversation stays there ([#10718](https://github.com/pulsatrixtechnologies/sagax/pull/10718)). After you answer, the command wraps between words and the label for hidden text follows the app's language ([#10708](https://github.com/pulsatrixtechnologies/sagax/pull/10708)). | 8 |
| Expand a long message before approving it. For a page, check the source, settings and refresh interval ([#10882](https://github.com/pulsatrixtechnologies/sagax/pull/10882)). The receipt records what you saw when you answered ([#10715](https://github.com/pulsatrixtechnologies/sagax/pull/10715)). | 8 |
| Messages left at a public phone line follow the same approval rules as incoming email ([#10731](https://github.com/pulsatrixtechnologies/sagax/pull/10731)). These rules apply even when the bot has Full access ([#10945](https://github.com/pulsatrixtechnologies/sagax/pull/10945)). | 8 |
| When a call or meeting includes an outside speaker, your bot asks before acting on the summary ([#10940](https://github.com/pulsatrixtechnologies/sagax/pull/10940)). A bot responding to a calendar event or a GitHub notification asks before each write or send ([#10946](https://github.com/pulsatrixtechnologies/sagax/pull/10946)). | 8 |
| An approval card is never left under the waiting strip ([#8394](https://github.com/pulsatrixtechnologies/sagax/pull/8394)). | 2 |
| A stale sign-in file no longer overrides an engine's own sign-out ([#10660](https://github.com/pulsatrixtechnologies/sagax/pull/10660)). | 2 |
| A finished ACP answer stays in the conversation if its receipt cannot be saved, and a weekly or monthly OpenCode limit lets another model take over ([#10711](https://github.com/pulsatrixtechnologies/sagax/pull/10711)). | 2 |
| A conversation branch appears once it is saved. If Sagax cannot check what a delegated task already did, it asks you to check before trying again ([#10712](https://github.com/pulsatrixtechnologies/sagax/pull/10712)). | 2 |
| On Windows, Sagax stays open if the update cannot start. The installer waits for the app to close and lets you retry ([#10837](https://github.com/pulsatrixtechnologies/sagax/pull/10837)). | 2 |
| Sagax tells you when it cannot read the list of paired phones. The live view sends a signal while the bot's browser is busy to keep the connection open ([#10837](https://github.com/pulsatrixtechnologies/sagax/pull/10837)). | 2 |
| A webhook reaches the server through its public tunnel ([#10837](https://github.com/pulsatrixtechnologies/sagax/pull/10837)). | 2 |
| When the provider leaves out the context size, the meter uses the published limit for a recognized Claude model. Claude Code still controls which sizes you can choose ([#10840](https://github.com/pulsatrixtechnologies/sagax/pull/10840), [#10854](https://github.com/pulsatrixtechnologies/sagax/pull/10854)). A failed OpenCode version check runs again on the next turn ([#10841](https://github.com/pulsatrixtechnologies/sagax/pull/10841)). | 6 |
| A downloaded local model appears as ready even when the computer adds the `latest` tag to its name ([#10976](https://github.com/pulsatrixtechnologies/sagax/pull/10976)). Sign in to MiniMax Code without a terminal ([#11028](https://github.com/pulsatrixtechnologies/sagax/pull/11028)). | 6 |
| When a local model promises to act but uses no tool, Sagax asks it once more ([#10968](https://github.com/pulsatrixtechnologies/sagax/pull/10968)). For photos, Auto chooses from the effort levels the model supports ([#11011](https://github.com/pulsatrixtechnologies/sagax/pull/11011)). | 6 |
| Under Auto, the reasoning effort can change as the work changes ([#11000](https://github.com/pulsatrixtechnologies/sagax/pull/11000)). Grok Build keeps its own default ([#11006](https://github.com/pulsatrixtechnologies/sagax/pull/11006)). | 6 |
| Message bar: the context and the plan limits as rings, with a panel ([#10417](https://github.com/pulsatrixtechnologies/sagax/pull/10417), closed issue [#10385](https://github.com/pulsatrixtechnologies/sagax/issues/10385)). | 21 |
| Back and forward between conversations and pages with shortcuts ([#10038](https://github.com/pulsatrixtechnologies/sagax/pull/10038)). | 21 |
| Open a file beside a conversation and you keep your place, even at the bottom. Back and Forward stay in the open window. Tables keep their width and screen readers name them by their first column. Text is easier to read on mid-tone backgrounds ([#10732](https://github.com/pulsatrixtechnologies/sagax/pull/10732)). | 21 |
| Start a new topic from the sidebar, find documents from earlier topics with @ and open Projects from the command palette ([#10733](https://github.com/pulsatrixtechnologies/sagax/pull/10733)). A search keeps the matching text in view ([#10780](https://github.com/pulsatrixtechnologies/sagax/pull/10780)). | 21 |
| Chat cards show long choices in full and name the one you picked. On touch screens, tools sit above an HTML widget, and you can restart a widget that stops on an error ([#10761](https://github.com/pulsatrixtechnologies/sagax/pull/10761)). | 21 |
| Dismiss a warning in a running widget without losing what you typed. Folded lists show each choice in full and quiz answers keep their colours ([#10880](https://github.com/pulsatrixtechnologies/sagax/pull/10880)). | 21 |
| The animated bots in the sidebar use less processing time while idle ([#10817](https://github.com/pulsatrixtechnologies/sagax/pull/10817)). | 21 |
| Video titles have room for two lines on narrow cards ([#10727](https://github.com/pulsatrixtechnologies/sagax/pull/10727)). The player menu scrolls so you can reach every control ([#10806](https://github.com/pulsatrixtechnologies/sagax/pull/10806)). | 21 |
| Start pointing from the app menu ([#10925](https://github.com/pulsatrixtechnologies/sagax/pull/10925)) or find the shortcut in the message box ([#10926](https://github.com/pulsatrixtechnologies/sagax/pull/10926)). Record part of a screen with your microphone commentary ([#11037](https://github.com/pulsatrixtechnologies/sagax/pull/11037)). | 21 |
| Android shows the app name in chat and on waiting messages ([#11038](https://github.com/pulsatrixtechnologies/sagax/pull/11038)). If a website blocks your network, Sagax reports the block before trying a CAPTCHA ([#10911](https://github.com/pulsatrixtechnologies/sagax/pull/10911)). | 21 |
| See when a run ended below its last message ([#10919](https://github.com/pulsatrixtechnologies/sagax/pull/10919)). Document links show the file name and the topic it came from ([#10812](https://github.com/pulsatrixtechnologies/sagax/pull/10812)). | 21 |
| Focus on pinned conversations and return from a full-window page ([#11023](https://github.com/pulsatrixtechnologies/sagax/pull/11023)). Bot and group previews leave out internal notices ([#11025](https://github.com/pulsatrixtechnologies/sagax/pull/11025)). | 21 |
| On a phone, chart labels and diagram text fit the conversation ([#10738](https://github.com/pulsatrixtechnologies/sagax/pull/10738), [#10980](https://github.com/pulsatrixtechnologies/sagax/pull/10980)). Mermaid diagrams render in every app language ([#10913](https://github.com/pulsatrixtechnologies/sagax/pull/10913)). | 21 |
| Move or hide message, video and diagram tools, and align suggestions below a reply to the left or right or hide them ([#10727](https://github.com/pulsatrixtechnologies/sagax/pull/10727)). When you restore the defaults, the confirmation stays above the list of hidden items ([#10806](https://github.com/pulsatrixtechnologies/sagax/pull/10806)). | 28 |
| Pages, widgets and canvases follow your theme ([#10984](https://github.com/pulsatrixtechnologies/sagax/pull/10984)). | 28 |
| On iPhone, the Duet layout puts your primary bot at the top of the conversation. You can choose which controls appear in Customize ([#11070](https://github.com/pulsatrixtechnologies/sagax/pull/11070)). | 1 |
| Inspired by Grok Bot. The floating approval shows as a compact line ([#10525](https://github.com/pulsatrixtechnologies/sagax/pull/10525)), and a neutral round button jumps to the latest message ([#10534](https://github.com/pulsatrixtechnologies/sagax/pull/10534)). | 1 |
| In the layout inspired by Claude, the home tiles now match the light theme ([#10992](https://github.com/pulsatrixtechnologies/sagax/pull/10992)). In the list layout, narrow windows still show the avatar, name and date ([#10939](https://github.com/pulsatrixtechnologies/sagax/pull/10939)). | 1 |
| Inspired by Claude. The bot name stays whole in the header ([#10527](https://github.com/pulsatrixtechnologies/sagax/pull/10527)), short code blocks keep their label and tools ([#10529](https://github.com/pulsatrixtechnologies/sagax/pull/10529)), and the two folder rows of the icon rail are told apart ([#10531](https://github.com/pulsatrixtechnologies/sagax/pull/10531)). | 1 |
| Inspired by Dots. The rail's places are reachable and movable on narrow windows ([#10517](https://github.com/pulsatrixtechnologies/sagax/pull/10517)), a long shortcut label wraps ([#10515](https://github.com/pulsatrixtechnologies/sagax/pull/10515)), and the work review sheet no longer shows one focus ring around it ([#10520](https://github.com/pulsatrixtechnologies/sagax/pull/10520)). | 1 |
| In the layout inspired by Dots, switch layouts with a shortcut and assign one to search past chats ([#10916](https://github.com/pulsatrixtechnologies/sagax/pull/10916)). In the layout inspired by Grok Bot, code and table tools float over the content ([#10906](https://github.com/pulsatrixtechnologies/sagax/pull/10906)). | 1 |
| iPhone and iPad: the missing conversation content, the conversation screen, offline states, more of the interface in French, one skin for every screen, system menus and a choice of app icon ([#10614](https://github.com/pulsatrixtechnologies/sagax/pull/10614)). On iPhone, the weekly run count has its label again and the French wording matches the desktop for Find and Always allow ([#10706](https://github.com/pulsatrixtechnologies/sagax/pull/10706)). Some text still appears in English ([#10620](https://github.com/pulsatrixtechnologies/sagax/issues/10620)). | 25 |
| On iPhone and iPad, open a temporary remote session or control an enrolled computer in the app. On iPad, the bot panels, routines and message bar work in portrait and landscape ([#11070](https://github.com/pulsatrixtechnologies/sagax/pull/11070)). | 25 |
| Pin a comparison from a bot as an iPhone widget or show it on your Mac through iPhone widgets. Tap a row to open the original message. If a refresh fails, you can still see the last values and their time ([#11052](https://github.com/pulsatrixtechnologies/sagax/pull/11052)). | 25 |
| iPhone and iPad: a call runs on the voice provider you chose ([#10225](https://github.com/pulsatrixtechnologies/sagax/pull/10225)). | 23 |
| Listen to a draft before sending it ([#10923](https://github.com/pulsatrixtechnologies/sagax/pull/10923)). Bots without a voice of their own use your default voice ([#10917](https://github.com/pulsatrixtechnologies/sagax/pull/10917)). | 23 |
| A computer that joined with the remote access app is controlled through the app's own stream, with consent each time ([#10054](https://github.com/pulsatrixtechnologies/sagax/pull/10054)). A remote session comes back after a server restart ([#10502](https://github.com/pulsatrixtechnologies/sagax/pull/10502)). | 3 |
| Remote control: the whole path is exercised end to end with generated screen images ([#10523](https://github.com/pulsatrixtechnologies/sagax/pull/10523)). | 3 |
| On Mac, Sagax asks for Accessibility and Screen Recording when you retry computer control and skips both prompts at startup ([#10704](https://github.com/pulsatrixtechnologies/sagax/pull/10704)). | 3 |
| After a bot uses a computer or browser, select Final screen in the conversation to see the last screenshot at full size ([#10920](https://github.com/pulsatrixtechnologies/sagax/pull/10920)). | 3 |
| Open a remote session from a one-time link without opening a browser ([#10918](https://github.com/pulsatrixtechnologies/sagax/pull/10918)). On Mac and Linux, the session card offers Take control and explains what to do if access is refused ([#11035](https://github.com/pulsatrixtechnologies/sagax/pull/11035)). On Mac, Select All and Copy run once even if the system misses a key release ([#11053](https://github.com/pulsatrixtechnologies/sagax/pull/11053)). | 3 |
| The server packaged with its own runtime ([#9172](https://github.com/pulsatrixtechnologies/sagax/pull/9172)). | 4 |
| A half-finished MCP sign-in resumes ([#10112](https://github.com/pulsatrixtechnologies/sagax/pull/10112)), and a result over the size limit no longer drops the connection ([#10117](https://github.com/pulsatrixtechnologies/sagax/pull/10117)). | 7 |
| In My connections, choose where your personal MCP server runs. It can run on this computer, on a computer you enrolled or on your private network ([#10955](https://github.com/pulsatrixtechnologies/sagax/pull/10955)). | 7 |
| Routine cards count missed runs and let you choose where a routine runs ([#10021](https://github.com/pulsatrixtechnologies/sagax/pull/10021)); a team's routine schedules can be exported ([#10104](https://github.com/pulsatrixtechnologies/sagax/pull/10104)). | 13 |
| A routine tells you why it is waiting in the app's language ([#10691](https://github.com/pulsatrixtechnologies/sagax/pull/10691)). A retry notice explains when the model went quiet ([#10712](https://github.com/pulsatrixtechnologies/sagax/pull/10712)). | 13 |
| The routine calendar shows pending waits and scheduled follow-ups ([#10932](https://github.com/pulsatrixtechnologies/sagax/pull/10932)). Sagax explains why a routine created through a saved approval runs without saved logins or keys ([#10879](https://github.com/pulsatrixtechnologies/sagax/pull/10879)). | 13 |
| A bot's project folder follows it from one computer to another ([#10122](https://github.com/pulsatrixtechnologies/sagax/pull/10122)). | 12 |
| When your computer goes to sleep, the server keeps the files your bot was writing. They come back when you reconnect, beside any file of the same name ([#10742](https://github.com/pulsatrixtechnologies/sagax/pull/10742)). Files with reserved Windows device names stay on the server and appear in the report ([#10865](https://github.com/pulsatrixtechnologies/sagax/pull/10865)). | 12 |
| Share a folder with one private desktop for reading only ([#10929](https://github.com/pulsatrixtechnologies/sagax/pull/10929)). If you decline to take back files after sleep, Sagax asks again the next time the computer wakes ([#10927](https://github.com/pulsatrixtechnologies/sagax/pull/10927)). | 12 |
| A bot follows up on a quiet conversation ([#9585](https://github.com/pulsatrixtechnologies/sagax/pull/9585)). | 14 |
| A teammate's report goes back to the request that started the work, even if you asked another question in the meantime ([#10847](https://github.com/pulsatrixtechnologies/sagax/pull/10847)). | 14 |
| The inbox keeps requests to sign in or provide a key or saved login in view until you close them ([#10934](https://github.com/pulsatrixtechnologies/sagax/pull/10934)). When a conversation has just one open request, you can mark it as handled ([#10921](https://github.com/pulsatrixtechnologies/sagax/pull/10921)). | 14 |
| Use `/swarm` to share a request among several bots. The existing `/burst` command still works ([#10928](https://github.com/pulsatrixtechnologies/sagax/pull/10928)). | 14 |
| Plugin site marks come from your server, not from a favicon service ([#10466](https://github.com/pulsatrixtechnologies/sagax/pull/10466), [#10498](https://github.com/pulsatrixtechnologies/sagax/pull/10498)). | 16 |
| You can recover a skill folder missing from your bot's list ([#10737](https://github.com/pulsatrixtechnologies/sagax/pull/10737)). A handwritten skill keeps the line breaks around indented text and its description fits on one line ([#10737](https://github.com/pulsatrixtechnologies/sagax/pull/10737), [#10888](https://github.com/pulsatrixtechnologies/sagax/pull/10888)). | 16 |
| When editing several bots at once, pressing Escape during text composition leaves the window open ([#10737](https://github.com/pulsatrixtechnologies/sagax/pull/10737)). | 16 |
| Ask your lead bot to turn an approved skill on or off for one teammate ([#10912](https://github.com/pulsatrixtechnologies/sagax/pull/10912)). | 16 |
| Link a Telegram group to a team ([#10110](https://github.com/pulsatrixtechnologies/sagax/pull/10110)); no screen yet, ask your bot. | 18 |
| Authorize an outside application to act for you in one team, with the actions you choose ([#10118](https://github.com/pulsatrixtechnologies/sagax/pull/10118)). | 9 |
| If account deletion stops halfway through, Sagax can finish it on the next attempt or at startup ([#10811](https://github.com/pulsatrixtechnologies/sagax/pull/10811)). | 9 |
| Your bot knows whether you have permission for defensive security work and can tell you where an administrator grants it ([#10716](https://github.com/pulsatrixtechnologies/sagax/pull/10716)). | 9 |
| Open the Shared board on a page to draw with other editors. Select strokes and compare a bot's proposed edits with the original before you accept or reject them ([#11022](https://github.com/pulsatrixtechnologies/sagax/pull/11022)). | 5 |
| Sync selected pages with a personal GitHub repository and review conflicting edits before choosing which version to keep ([#10954](https://github.com/pulsatrixtechnologies/sagax/pull/10954)). | 20 |
| Ask your bot how much you or your team have spent and whether you are likely to exceed the monthly limit. People with permission can see totals for the whole organization ([#10924](https://github.com/pulsatrixtechnologies/sagax/pull/10924)). | 10 |
| Administrators can see anonymous counts of how people use Sagax ([#10966](https://github.com/pulsatrixtechnologies/sagax/pull/10966)). | 11 |
| Connect a personal iCloud calendar or revoke access ([#10915](https://github.com/pulsatrixtechnologies/sagax/pull/10915)). | 17 |
| Settings tabs and voice controls fit a phone screen ([#10751](https://github.com/pulsatrixtechnologies/sagax/pull/10751)). Usage figures fit narrow cards and touch controls in Settings and bot profiles are easier to hit ([#10891](https://github.com/pulsatrixtechnologies/sagax/pull/10891)). | 22 |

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
| A quality pass of each layout, screen by screen, with long and empty data. | Next |
| Grok Bot: search looks further back. Claude: composer menu, model change and voice control. Dots: conversation header and sidebar grouped by task and thread. | Next |
| Bring the remaining desktop layouts to iPhone and iPad. | Next |
| Dots: menu bar item, home widget and watch face. | Later |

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
| Clipboard, screen choice and sound; wake a sleeping machine. | Next |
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

### 12. Machines and places

State: Being built.

| Line | State |
|---|---|
| After sleep, avoid a second copy of an identical file and keep your answer to a pending approval across a restart ([#10808](https://github.com/pulsatrixtechnologies/sagax/issues/10808)). | Being built |
| A folder restriction survives a restart, and errors show where they happen. | Next |
| One list of every machine the bots can reach. | Next |
| Run a shell block on the machine you choose; remove an offline runtime once it is drained. | Next |
| Command rights per account, a second check before a machine is trusted, shared machine tabs. | Later |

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
| [0.8.216](docs/releases/0.8.216.md) | 2026-12-23 | A fix release: cards and routines, calls and texts, and outside content that loads only when you ask. |
| [0.8.215](docs/releases/0.8.215.md) | 2026-12-22 | The Sagax theme as the default, Apple Watch, filters in the command palette and each project with its bot. |
| [0.8.214](docs/releases/0.8.214.md) | 2026-12-21 | Pre-release. A compact message bar, movable Projects and the conversation visible during calls. |
| [0.8.213](docs/releases/0.8.213.md) | 2026-12-20 | Pre-release. Choose a computer for a task, copy folders between computers and keep chatting privately during an outage with a reachable model. Sagax flags unavailable organization tools. |
| [0.8.212](docs/releases/0.8.212.md) | 2026-12-18 | Interface presets: five layouts, each with its theme, picked in a click. Projects show where they live, the bot panel reads pages, and a conversation on a local model picks up faster. |
| [0.8.211](docs/releases/0.8.211.md) | 2026-12-17 | Four personalization options, all off by default, a take-over bar on the remote session, and a secret typed in a card that comes back to its bot by name. |
| [0.8.210](docs/releases/0.8.210.md) | 2026-12-16 | On Mac, the point layer follows the reference design, and a bot set to send without asking really sends without a card, for its own turns only. |
| [0.8.209](docs/releases/0.8.209.md) | 2026-12-15 | Provider accounts can be removed and come back, a computer's models show with no account on their engine, and that computer's voice can be the backup voice. |
| [0.8.208](docs/releases/0.8.208.md) | 2026-12-15 | Fixes a data loss of 0.8.205 to 0.8.207, where restoring a backup could bring back an old bot list and drop newer bots and conversations. |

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
