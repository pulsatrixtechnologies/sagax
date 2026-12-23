# Sidebar wait notice, before and after

Before/after captures for the fix that shows a wait's end notice in the
reader's language in the sidebar previews (#9918).

Every shot is the sidebar gallery (`src/gallery/sidebar.html`,
`?skin=<skin>&lang=fr&rooms=1&width=368`), drawn in headless Chrome at 1440
(the sidebar in the window) and 390 (the narrow window, the sidebar drawn
whole), themes `light` (daylight) and `dark` (pulsatrix).

- `docs/screenshots/sidebar-wait-notice/before/` is `main`: the gallery
  draws the sidebar it always drew, with no wait notice in any conversation.
  The rows are unchanged from what `main` shows today.
- `docs/screenshots/sidebar-wait-notice/after/` is this branch: the gallery
  grew a `waitnotice=1` parameter (this
  branch only) that ends the Atlas conversation and the Ops room
  conversation on a wait's notice exactly as the server stores it: the line
  the person sees is the server's English words ("the build: done. the
  build report is there now."), and the message carries the key and the
  values. On this branch the previews read the notice's key and values and
  draw the notice in the reader's language: "the build : c'est fait. the
  build report est là." on both rows. Every other row is unchanged. The
  label ("the build") stays as the person's own words, the way the
  conversation itself draws it.

On `main` the parameter does nothing: the notice's words are what a preview
shows (they come from the server's line), so the row would show the English
words however the language is set. That is the defect.

The capture script is `scripts/capture/sidebar-wait-notice.mjs`
(`node scripts/capture/sidebar-wait-notice.mjs --out DIR`), headless only.