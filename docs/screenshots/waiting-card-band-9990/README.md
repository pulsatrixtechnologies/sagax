# The band a waiting card fades the thread into, before and after

Before/after captures for the fix that stops a blurred strip of the message
from staying visible beside a waiting question card (#9990).

Every shot is the interface-layouts gallery (`src/gallery/interface-layouts.html`,
`?screen=chat&lang=fr&card=question`), a conversation with one open question
("Which site do I migrate first?") and enough messages to scroll, drawn in
headless Chrome at 390x844 and, for the default layout, at 1440x900. File names:
`chat-<layout>-<theme>-<width>.png`, layouts `sagax` (the default), `claude`,
`grok` and `dots`, themes `light` (daylight) and `dark` (pulsatrix). `before/`
is `main`, `after/` is this branch. No real person data.

What each image shows:

- `before/chat-sagax-light-390.png`, `before/chat-sagax-dark-390.png`: on
  `main`, the 48 px band above the pinned card was three quarters opaque, so
  the blur's smear of the message showed through it: a grey strip right above
  the card's top edge, where the last bubble of the conversation sits.
- `after/chat-sagax-light-390.png`, `after/chat-sagax-dark-390.png`: the band
  now carries the thread's own colour outright and still fades out toward the
  thread, so the message ends cleanly above the card with no blurred remainder.
- `before/chat-claude-light-390.png`, `before/chat-grok-light-390.png`,
  `before/chat-dots-light-390.png` and their `after/` pairs: the same band in
  the other three layouts, the same strip on `main` and the same clean fade
  after. Nothing else in those shots moves.
- `before/chat-sagax-light-1440.png`, `before/chat-sagax-dark-1440.png` and
  their `after/` pairs: at 1440 the conversation's last bubble sits above the
  band, so the strip was not visible there; the shots are the same before and
  after, the band's own 40 px of blur the only pixels that differ.