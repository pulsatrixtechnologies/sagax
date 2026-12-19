# Desktop window mockups for Inspired by Claude Duet

Mockups only. `INTERFACE_LAYOUTS` is not changed, and the running app is not changed. The pictures are the gallery `src/gallery/duet-desktop-mockups.html`, drawn with the app's own conversation, tab bar, tasks, library, sidebar, and composer, on the duet preset. Names in the pictures are synthetic.

`?proposal=current|a|b|c` and `&skin=duet-light|duet-dark`.

The phone layout stays as it is below the breakpoint. Nothing here picks a proposal for the product.

## Sources

Placement below is taken only from these public texts, read for this pass:

- Getting started: https://support.claude.com/en/articles/17631495-get-started-with-claude-duet
- Mac app: https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac
- Release note, 10 December 2026: https://claude.com/resources/articles/claude-duet-waitlist-lifted
- The parity inventory on issue #8478, which already marked the window's placement as unverified against the same help

No sentence, logo, or icon is copied from those pages.

## What the sources establish

- The Mac app is its own window. It uses the same account, the same chats, and the same tasks as the phone and the web. The Mac article does not say the window's chrome matches the phone.
- One main thread stays in one place. A person types there, or records a voice message. The app picks up where that thread left off.
- Separate channels exist for different topics, and they share memory. The release note says channels are where the work is discussed. No source says where that list sits.
- Tasks is a tab: active work, work saved for later, and history, with items that need input highlighted.
- Finished files from a larger job are reviewed and edited in their own tab. Sagax draws that third tab as Library today. These mockups keep the app's Library label. They do not rename it.
- A voice call starts from a control in the window.
- The add control can attach a file. On the Mac it can also attach a picture of another app's window.
- On the lower paid plans there is no model choice. On the higher plans, one other model or an effort level is chosen in Settings. That choice is not a catalog in the composer.

## Unverified

No cited source says any of the following. These mockups do not treat them as facts.

- What sits on the left, on the top, or on the right of the desktop window.
- Whether the reference uses a drawer at every width.
- Whether the tab bar sits under the composer, or anywhere else.
- Whether the thread is a narrow centred column.
- What changes between a wide window and a narrow window.
- A header of three round controls. A comment in this repo says the reference draws one. The help text does not.
- A "Chat" label on the tab bar. The help names the tasks tab and the finished-work tab. It does not name the first label.
- Colour values. The captures use this variant's light and dark skins. The help does not publish tokens.
- A recorded voice message versus the dictation control this composer already draws. The help describes a recorded voice message and a call. The pictures keep the composer's real voice controls.

## Breakpoint

A choice. The sources do not state a width.

Below 420px, the app already treats the window as a phone (`SIDEBAR_DRAWER_BELOW`). A, B, and C use that same line. Under it they draw today's phone layout and change nothing: a drawer, the round header, tabs under the composer, a centred column. The `break` pictures are 419px wide, the last phone width. 1000px and 1440px are both above that line, so both show the desktop proposal. 1000px is a narrower desktop window, not the phone.

## Current

Today's duet window at 1440x900, light and dark, so the proposals can be compared with it. Hidden drawer, round header, tabs under the composer, centred column. This is the app, not a claim about the reference.

## A

The proposal closest to what the sources establish. Every position is a choice, because no source places the pieces.

From a source:

- The open pane is the main thread, the app's real conversation.
- A channel list is on screen, so topics are not behind a drawer.
- Tasks and Library are the real tab bar, and that bar is not under the composer.
- The call control is the composer's real one.
- The model chip stays out of the composer, which is what the preset already does.
- The thread uses the width the window has left. A 760px cap is not in the sources, and it is the phone column this preset uses today.

Choices:

- The channel list is the left column, at the sidebar width the app already uses.
- The tab bar sits at the top of the thread.
- The round header is omitted, because that header is unverified.
- There is no bot roster and no model chip.
- The channel rows are gallery buttons. This app has no channel list yet. Choosing a row opens that row's conversation. Shared memory across channels is not drawn.
- Under 420px, today's phone layout.

## B

A, plus the two Sagax controls the reference does not keep in this window.

- The bot roster sits under the channels, in the same left column, using the app's avatars.
- The model control is the app's list chip, at the foot of that column.

Choice: that column is where those two cover the thread the least. They are not placed on the composer. Under 420px, today's phone layout, so neither extra is added on the phone.

## C

The smallest change to today's window. The round header and the centred column stay. From 420px up:

- The app's real sidebar stays in the flow, instead of a drawer.
- The real tab bar moves above the thread, so it is not under the composer.
- The round menu control is not drawn, because the list is already on screen.

Under 420px the drawer and the tab bar under the composer stay.

## Captures

| File | What it is |
|---|---|
| `current-1440-light.png`, `current-1440-dark.png` | Today's window at 1440x900 |
| `a-1440-*.png`, `b-1440-*.png`, `c-1440-*.png` | Wide desktop, 1440x900 |
| `a-1000-*.png`, `b-1000-*.png`, `c-1000-*.png` | Narrower desktop, 1000x900, still above the phone line |
| `a-break-*.png`, `b-break-*.png`, `c-break-*.png` | 419x900, today's phone layout |

`*` is `light` or `dark`, the variant's two skins.

## Reproduce

```
node scripts/capture/duet-desktop-mockups.mjs
```

Headless Chrome only. The script refuses port 5173 and stops the server it starts by that process id.
