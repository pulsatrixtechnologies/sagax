# Approval card height, before and after

Before/after captures for the fix that keeps the floating approval card
only as tall as what it shows (#10344): the opaque band that grew above the
"Review pending approval" row is gone.

Every shot is the interface-layouts gallery
(`src/gallery/interface-layouts.html`, `?screen=chat&lang=fr&card=approval`
with the transcript scrolled to the top, so the floating copy takes over),
a conversation with one open tool approval ("Write a time entry") drawn in
headless Chrome. Widths 390, 900 and 1440; light (daylight) and dark
(pulsatrix); layouts `sagax` (the default), `claude`, `grok` and `dots`.
`before/` is `main`, `after/` is this branch. The attached pairs are the
ones where the band showed: the default layout at 390 and 1440 in both
themes, the Claude layout at 1440, and the Dots layout at 390.

File names: `chat-<layout>-<theme>-<width>.png`.

What the images show:

- `before/chat-sagax-light-390.png`, `before/chat-sagax-dark-390.png`: the
  default layout at phone width: a tall empty band sits above the "Voir
  l'approbation en attente" row and hides the bubble behind it, with only
  the jump pill in its middle.
- `after/chat-sagax-light-390.png`, `after/chat-sagax-dark-390.png`: the
  card starts at its own row; the bubble and the jump pill stay clear of
  it.
- `before/chat-claude-dark-1440.png`: the Claude layout at 1440 shows the
  same band above the card. `after/chat-claude-dark-1440.png`: no band.
- `before/chat-dots-light-390.png`: a short band above the card in the Dots
  layout at phone width. `after/chat-dots-light-390.png`: no band.