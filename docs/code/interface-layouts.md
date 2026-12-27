# Interface layouts: the Dots layout

A layout (`src/lib/interface-layout.ts`) dresses and places existing components,
never copies one (2026-12-17, #8296). Each layout says, per slot of the
window, which look that slot wears; a component reads its own slot through
`useInterfaceLayout()`, never a condition on a layout's name. This page keeps
the Dots layout's detail that `AGENTS.md` points to; the rule lines stay there.

## Left column: icon rail and list (2026-12-17, #8343)

- The Dots layout's left column is the icon rail (`src/components/IconRail.tsx`)
  beside the sidebar's own list in its tight lines
  (`src/components/DotsList.tsx`), the rail carrying `left: "rail"`.
- A phone keeps the drawer: small screens do not take the rail.

## Top bar: thread head and Call (2026-12-17, #8353)

- Under the Dots layout the dot heads its thread inside the top bar
  (`top: "threadHead"`), never over the thread's first line.
- Call is in that top bar, so the composer box keeps the mic alone
  (`composer.voice: "bar"`): the voice conversation is the top bar's Call.

## Next layout: Cmd/Ctrl+Shift+B (2026-12-26, #8717)

- In the Dots layout only, Cmd/Ctrl+Shift+B wears the next layout of
  `INTERFACE_LAYOUT_IDS` (D-20261226-016): the layout alone, never its theme or
  other settings. The bot's screen keeps its button. From the next layout the
  chord is that layout's own again; the way back is Settings > General > More appearance.
- The press that switched answers once: its repeats, still held, are swallowed
  (`src/App.tsx-parts/useDotsChords.ts`).

## Search past chats: an assigned chord (2026-12-26, #8717)

- It has no default chord. The keyboard shortcuts sheet of the Dots layout
  has a row where the person assigns one with Cmd or Ctrl; a chord another
  row, text editing or the browser uses is refused. It and the next-layout
  chord answer with the bot panel open, not under a window. Kept on this computer (`src/lib/past-chats-chord.ts`,
  `sagax_settings` `appearance.pastChatsChord`).
- The chord opens the palette on past messages alone (scope `chats`).

## Empty conversation (2026-12-20, #8714)

The `meet` slot shows a dated greeting using the conversation's reply style.
It suggests next steps for the current project, falls back to the bot's role,
then offers to plan a first step. The greeting follows the profile and project
as they load. It lives only in the empty view, so it never writes a turn or
blocks the composer. Advanced mode keeps inline rename on the greeting's name.

## Composer: the voice conversation and a draft (2026-12-19, #8694)

- Under the Grok Bot layout the voice conversation's button is drawn only
  while the box is empty (`composer.voiceWithDraft: "emptyOnly"`). Once the
  draft holds words or a chip, dictation stays (the mic and its arrow) and
  Send takes the seat. Every other layout keeps both (`"kept"`).

## Bot panel: profile card (2026-12-17, #8359)

- Under the Dots layout the bot's panel is the profile card
  (`src/components/DotsProfileCard.tsx`, `panel: "card"`), built from the
  panel's own parts.
- A reading never goes to the card; a page keeps its window.

## Empty conversation

- A Dots conversation with nothing in it yet opens on a new bot's first
  screen, not the default greeting.