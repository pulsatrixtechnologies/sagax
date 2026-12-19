# Total customization: the model

The owner's instruction (M-20261129-028): « every page, every element...
literally everything needs to be personalisable », including the person's
own bots adjusting the UI for them, and the same custom theme for the app.
This note is the model the eleven lots of #5728 build on. The customize
mode that exists today (D-20261127-004: zones of movable and hideable
components) is extended, never replaced by a second system; the zone
model becomes the special case where every element keeps its page and
order.

Two decisions shape it (cards of 2026-11-29, which replace the
zone-by-zone scope of D-20261127-004):

- D-20261129-005, « les deux, au choix »: a 12-column magnetic grid by
  default, drag an element anywhere and pull its edges for width and
  height, plus a per-page « free position » switch for pixel placement
  with overlap allowed.
- D-20261129-006, « aperçu, puis appliquer »: a bot shows a preview of a
  layout or theme change first; the person touches Apply to keep it.

## Page map

Every surface is a page with a stable English id, never reused, never
renamed once shipped: `chat`, `shell`, `bot`, `settings`, `work`,
`windows`, `surfaces`, `phone`. A page owns an area map (its header, its
side, its body); an element belongs to exactly one page area. The map is
the vocabulary both the app and the bot tools use, so an element never
moves to a page it was not designed for.

## Element specs and ids

One `ElementSpec` per element: id `<page>.<area>.<element>`, its page,
area, `labelKey` (English and French), `fixed` (chrome that never moves
or hides), `hideable`, a default `Rect`, and `min` / `max` sizes. The
registry covers every element listed in the inventory of the app. The v1
ids of today map onto it one to one and none is lost
(`composerBar.plus` to `chat.composer.plus`, `botPage.tab:general` to
`bot.page.tab:general`, and the rest); the generated `docs/ui-schema.md`
is the enumeration the bot tools read.

## Layout document

A versioned document per person, like `sagax.uiLayout.v1` today, grown
to hold per page: each element's placement (grid cells or pixels),
hidden set, z-order, and the page's free-position switch. Every applied
change appends a version, so undo is history, not guesswork, and a bot
change can be compared with what ran before.

## Grid

A page is a 12-column magnetic grid with row heights keyed to content.
Dragging moves an element and snaps it to the grid; pulling an edge sets
its width and height in cells, clamped to its `min` / `max`. Because
placement is in cells, not pixels, a layout holds when the window
changes size, on desktop, Web and iPad. The per-page « free position »
switch turns the same document into pixel placement: elements float
where they are dropped and may overlap, exactly as on a desktop.

## Theme document

One theme document per person, applied app-wide: colours, type, spacing,
corner radii, the skins and accents the app already ships, and the
person's own values. The theme is the same document a bot edits, so «
un clone de telle app » (a look cloned from any reference app, a
character theme, a club of bots) is one artifact the person can keep,
share, or hand back to a bot.

## Bot tools

The person's own bots adjust the UI through the same registry: a tool
lists the element ids and the current layout document, proposes a change
as a diff, shows a preview of the pages it touches, and writes nothing
until the person touches Apply (D-20261129-006). The applied change is
one version of the layout or theme document, with the bot's message in
its history, and the person undoes it from history like any other
change.

## Phone

The `phone` page runs the same model on a narrow canvas: the same
registry and ids, the grid reflows to the phone's columns, and the
person's layout document keeps the phone's own page entries apart from
the desktop's. A theme change is device-free; a free-position page falls
back to the grid on the phone unless its own phone entries say
otherwise.

## Lot 1

This lot lands the model (`docs/design/total-customization.md`), the
generated schema doc (`docs/ui-schema.md`, `pnpm gen:ui-schema`, guarded
by `src/lib/ui-layout/registry.doc.test.ts`), the schema module and id
migration, and the `data-ui-id` stamps on the first surfaces. No visible
change: the app draws exactly as before.