# Reading in the bot panel: pages and claude.ai artifacts

M-20261216-012, lots L1b, L1d and L1e, with the side-panel switch on
(Settings > Appearance > More appearance > Sidebar, off by default), the
chosen mockups of the 2026-12-16 round (E1 option A, E2 option A):

- A page opened from the chat card, the Library or the palette reads inside
  the bot panel as a pushed page beside the conversation, which stays
  mounted and usable (D-20261216-033). It is the same page reader, with one
  bar: Back first (the Library list, or the panel's tab), the page's options
  and X last (closes the panel). Escape goes back. The panel widens while it
  reads; the person's own width comes back.
- A claude.ai artifact's Open reads its live page there (D-20261216-034): the
  widget sandbox (`allow-scripts` only, never `allow-same-origin`) with a
  policy open to https images, styles, fonts and scripts and closed to fetch,
  frames and forms (D-20261216-039), under one thin bar: title, open
  comments, Open in browser, Request a Sagax copy, X.
- Another account, no Claude connection, a read error or a page over the cap
  draws the chat card's own states (consent card, Reconnect line, summary
  with Try again and Open in browser), never an empty frame.
- The Library lists the bot's claude.ai artifacts for this person in a group
  of its own at the top; a click reads one in the panel.

The one decision is `sidePanelReady` in `src/lib/open-page.ts`: switch on, a
window at least 1024 px wide and a side host for the bot (its main
conversation, or its drawn panel). A page of another bot, a narrow window or
no conversation of the bot on screen keep the path from before. Off, pages
open over the conversation (D-20261209-041), the card's Open goes to the
browser and the Library has no claude.ai group.

Reproduce (headless, no window opens; the server is a fetch stub in the
gallery and no claude.ai request leaves): `node scripts/capture/side-panel-reader.mjs`.

## Before (switch off)

The Library as today, the card's Open goes to the browser:
[light fr](assets/side-panel-reader/before-light-fr.png),
[light en](assets/side-panel-reader/before-light-en.png),
[dark fr](assets/side-panel-reader/before-dark-fr.png),
[dark en](assets/side-panel-reader/before-dark-en.png).

## After (switch on)

1. A page read in the panel:
   [light fr](assets/side-panel-reader/page-light-fr.png),
   [light en](assets/side-panel-reader/page-light-en.png),
   [dark fr](assets/side-panel-reader/page-dark-fr.png),
   [dark en](assets/side-panel-reader/page-dark-en.png).
2. A claude.ai artifact read live, with its thin bar:
   [light fr](assets/side-panel-reader/claude-light-fr.png),
   [light en](assets/side-panel-reader/claude-light-en.png),
   [dark fr](assets/side-panel-reader/claude-dark-fr.png),
   [dark en](assets/side-panel-reader/claude-dark-en.png).
3. The Library with the claude.ai artifacts on top:
   [light fr](assets/side-panel-reader/library-light-fr.png),
   [light en](assets/side-panel-reader/library-light-en.png),
   [dark fr](assets/side-panel-reader/library-dark-fr.png),
   [dark en](assets/side-panel-reader/library-dark-en.png).
4. A failure (a read error: the summary, Try again, Open in browser):
   [light fr](assets/side-panel-reader/failure-light-fr.png),
   [light en](assets/side-panel-reader/failure-light-en.png),
   [dark fr](assets/side-panel-reader/failure-dark-fr.png),
   [dark en](assets/side-panel-reader/failure-dark-en.png).

Tests: `src/lib/open-page.side.test.ts` (the decision, one reading at a time,
the panel closing closes its reading),
`src/components/bot-settings/PanelPageReader.dom.test.ts` (a Library click
reads in the panel, Back, Escape, X, the artifact in the same place, the
panel opening for a reading),
`src/components/ClaudeArtifactPanelView.dom.test.ts` (the sandbox and its
policy, the thin bar, every failure state, the card's Open off and on) and
`src/components/bot-settings/LibraryTab.claude.dom.test.ts` (the group only
with the switch on, at the top, a click reads it).
`src/components/bot-settings/LibraryTab.page-click.dom.test.ts`,
`src/components/artifacts/ArtifactsHost.dom.test.ts` and
`src/components/ClaudeArtifactCard.dom.test.ts` stay green with the switch off.
