# `:has()` restyle, before and after (post-merge check of the selector rename)

The selector rename (#10180 item 1, merged without a capture) promised no change of appearance.
This folder is the check: the same gallery pages captured on the merge's parent commit
(`9f120516c7`, before) and on `main` with the rename (`721248a6be`, after), headless Chrome,
each pair byte-compared, and every pair that differed looked at by eye.

**Result: no surface moved.** Every difference found was run noise, not the rename:

- clocks and relative timestamps ("Today 1:29" vs "1:31", "3:53 · 12" vs "3:49"),
- the memory graph is a force simulation: node positions differ between any two runs of the
  same tree,
- sub-pixel dithering on gradients and mascots (same order of magnitude as two runs of the
  same tree, measured with a repeat capture),
- two captures caught a cold-Vite first paint (one blank frame, one editor mid-render);
  both re-ran clean on both trees.

## Surfaces compared

| Surface | Capture script | Themes and widths |
|---|---|---|
| Sidebar head row over the sidebar, rail, drawer | `sidebar-rail.mjs` | light + dark, 1338/700/480/390 |
| Dots list head (`data-sidebar-head-row`) | `interface-layouts.mjs --only dots` | light + dark, fr + en, chat and home |
| Chat `main` under the content card | `page-chat-real.mjs` | light + dark, 1440 and 390 |
| Person profile `main` | `person-profile.mjs` | light, en (byte-identical) |
| My profile `main`, blocks, journal | `my-profile.mjs` | light + dark, 390/700/1280 |
| Routines page `main` | `routines-page.mjs` | light + dark, fr + en, 320-1920 |
| Published pages and project pages | `projects-place-and-pages.mjs` | light + dark, fr + en |
| Remote sessions `main` and logs modal | `remote-sessions-page.mjs` | light + dark, fr + en, 390/1024/1440 |
| Bot profile `main`, tabs, share popover | `bot-profile.mjs` | light + dark, every tab |
| Memory manager `main`, note editor, map | `memory-manager.mjs` | light + dark |
| Team map `main` | `team-map-computers.mjs` | light + dark, 420/1280 |
| Exchange time span beside a bubble | `bot-exchange-sheet.mjs` | light + dark, narrow/medium/wide |
| Voice column (voice review state lives here) | `listening-chat.mjs` | light + dark, fr + en, 1280 and phone |
| Group room transcript (presence host) | `room-thread-menu.mjs` | light + dark |

The finished-work preview and the mac-inset code-run header have no gallery that draws them in
the state the rules read; their attributes were checked in the DOM instead (the dialog carries
`data-work-preview` itself, the run header is the rule's only direct child).

## The six pairs below

Representative of the table above: the sidebar head row, the chat at both widths, the Dots
list head, the exchange time span and the voice column. `before-*` is the merge parent,
`after-*` is `main`. The pairs are raw captures: where a pair differs, the difference is the
clock or dithering described above.

Refs #10180