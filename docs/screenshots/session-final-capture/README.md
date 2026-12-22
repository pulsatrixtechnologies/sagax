# Session final capture (#9883)

The end of a session that worked on a screen, through the real ChatView
(gallery `session-final-capture`, captured with
`node scripts/capture/session-final-capture.mjs`, Playwright with Chrome,
headless):

- `before-dark.png` / `after-dark.png`: the thread's one final-capture row
  with its thumbnail.
- `before-dark-open.png` / `after-dark-open.png`: the full image opened in
  the viewer after clicking the row.

`before` is origin/main, `after` is the change; the screens are identical
(the change is server-side: the row now joins the conversation after every
session that worked on a screen, not only when a screenshot was asked for).