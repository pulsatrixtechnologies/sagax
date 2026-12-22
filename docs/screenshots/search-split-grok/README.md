# The two searches of the Inspired by Grok Bot layout (#8696)

Headless captures (real Chrome, gallery `src/gallery/command-palette.html`,
French, DPR 2, synthetic bots and messages) of the palette, before and after
the change. `grok-*`: the layout `grok` with its theme, light
(`reference-light`) and dark (`reference-dark`). `default-*`: the default
Sagax layout, light (`pulsatrix-light`) and dark (`pulsatrix`).

- `*-palette-*`: what ⌘K opens, with no query.
- `*-search-*`: what ⌘⇧F opens (`chord=search`).
- `*-palette-hits-*`: ⌘K with a query that matches 30 messages (`hits=30`),
  scrolled to the end of the list.
- `*-palette-hits-older-after`: the same list after one use of the row that
  goes on into older messages.

Before, both layouts: ⌘⇧F opens the same palette as ⌘K, and the list of
messages stops at 12 with nothing to go further.
After, `grok`: ⌘⇧F lists the bots alone, and the messages end with a row
that reads the next page (12, then 23, then all 30, where the row goes away).
After, default layout: the same rows as before in every capture.

The rows and the field's words were read from the open dialog in the same
browser session.
