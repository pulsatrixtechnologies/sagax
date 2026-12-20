# Approval clearance, before and after

Before/after captures for the fix that keeps the floating approval card
(its header chip and its panel) clear of the message text (#8631).

Every shot is the interface-layouts gallery (`src/gallery/interface-layouts.html`,
`?screen=chat&lang=fr&card=approval`), a conversation with one open tool
approval ("Write a time entry") and enough messages to scroll, drawn in
headless Chrome at 1440x900. The `card=approval` parameter (added in this
branch) puts the same open approval card in the synthetic conversation the
gallery already draws.

File names: `chat-<layout>-<theme>.png`, layouts `grok`, `claude`, `duet`,
`dots` and `sagax` (the default), themes `light` (daylight) and `dark`
(pulsatrix). `after/` is this branch, `before/` is `main`.

What each image shows:

- `before/chat-grok-light.png`, `before/chat-grok-dark.png`: on `main`, the
  "Voir l'approbation en attente" chip and the approval panel sit on top of
  the last bot bubble ("Le billet 44 est fermé, rien d'autre à faire."),
  which is cut in two by the chip; the panel also covers the right part of
  the message row. Buttons (Refuser / Permettre une fois) are not cut.
  "Toujours permettre" is not offered on this card.
- `before/chat-claude-light.png`, `before/chat-claude-dark.png`: same overlap
  in the Claude layout, with the page pane open beside the conversation: the
  chip cuts the "Le billet 44 est fermé, rien..." bubble and the panel sits
  over the message area. Buttons intact, no "Toujours permettre".
- `before/chat-duet-light.png`, `before/chat-duet-dark.png`: the Duet layout
  draws the chief-of-staff conversation (Nova), which holds no messages and
  no approval; the approval card never appears here, before or after.
- `before/chat-dots-light.png`, `before/chat-dots-dark.png`: same overlap as
  grok: the chip cuts the last bot bubble and the panel covers the message
  row. Buttons intact, no "Toujours permettre".
- `before/chat-sagax-light.png`, `before/chat-sagax-dark.png`: the default
  layout, same overlap: chip over the last bubble, panel over the message
  row. Buttons intact, no "Toujours permettre".
- `after/chat-grok-light.png`, `after/chat-grok-dark.png`: on this branch the
  card starts at its "Voir l'approbation en attente" chip row, no empty band
  above it; the "Aller au plus récent" pill stays a button of the thread,
  floating just above the card. Refuser / Toujours permettre / Permettre une
  fois are all fully visible (the gallery card carries the owner rule a real
  card carries, so Always allow is offered).
- `after/chat-claude-light.png`, `after/chat-claude-dark.png`: same clearance
  in the Claude layout with the page pane open: the card starts at its chip
  row, the pill floats above it, buttons intact.
- `after/chat-duet-light.png`, `after/chat-duet-dark.png`: unchanged Duet
  chief-of-staff conversation, no approval drawn (same as before).
- `after/chat-dots-light.png`, `after/chat-dots-dark.png`: same clearance as
  grok in the Dots layout: last bubble clear of the card, buttons intact.
- `after/chat-sagax-light.png`, `after/chat-sagax-dark.png`: the default
  layout, same clearance: nothing covered, buttons intact.

In every image the "Approval needed" badge on the Atlas row of the sidebar
(the pending-approval mark) is visible and does not cover any text.