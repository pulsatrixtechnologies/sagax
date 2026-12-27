# Focus-pins import order, before and after (#11044)

The change moves `@import "./styles/focus-pins.css"` in `src/styles.css` ahead
of the skin family sheets, which `src/styles.css` holds last. `focus-pins.css`
holds unscoped layout rules, not a skin, and no selector overlaps the family
sheets, so the move changes no cascade: every before/after pair below must be,
and is, pixel-identical (checked with `cmp`).

The captures are the real app on a disposable fake-engine fixture (invented
bots and messages, never a real account), headless Chrome, Studio dark
(`midnight`), English, 2x, reduced motion. "before" is `origin/main`, "after"
is this PR's head; both runs share one fixture server, so the messages and
their times are the same in both. Captured with
`scripts/testing/capture-focus-pins.ts`.

| Surface | 390 px | 1440 px |
| --- | --- | --- |
| Chat column, focus rail active (rail toggle top right, header bar hidden, column padded) | [before](before-chat-focus-rail-390.png) / [after](after-chat-focus-rail-390.png) | [before](before-chat-focus-rail-1440.png) / [after](after-chat-focus-rail-1440.png) |
| Split layout (three sections: bot, main chat, group) | [before](before-split-390.png) / [after](after-split-390.png) | [before](before-split-1440.png) / [after](after-split-1440.png) |
| Split layout with the focus rail active | [before](before-split-focus-rail-390.png) / [after](after-split-focus-rail-390.png) | [before](before-split-focus-rail-1440.png) / [after](after-split-focus-rail-1440.png) |
| Normal chat, header bar visible | [before](before-chat-normal-390.png) / [after](after-chat-normal-390.png) | [before](before-chat-normal-1440.png) / [after](after-chat-normal-1440.png) |

Two looks that are meant to repeat:

- At 390 px the split's other sections collapse to the main chat by design
  (`max-md:hidden` in `SplitWorkspace.tsx`), so `split-390` shows the collapsed
  state, the same in both trees.
- With the focus rail active, the split's other sections are hidden and the
  main chat takes the whole row, so `split-focus-rail` looks like
  `chat-focus-rail`. The header bar (`data-chat-header-bar`) is the surface
  the rule hides: visible in the normal row, hidden in the two focus rows.