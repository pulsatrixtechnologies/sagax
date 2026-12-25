# Issue #10232: screen fixes, before and after

Headless Chrome captures of the released-defect screens, 390 and 1440 px wide,
light (daylight) and dark (pulsatrix), French and English.
`docs/screenshots/issue-10232-screen-fixes/before/` is origin/main at capture
time, `docs/screenshots/issue-10232-screen-fixes/after/` is the fix branch.

- `pill-*`: Settings > Permissions, Review mode with no default set (gallery
  parameter `nodefault=1`). Before: the closed pill is empty (arrow only).
  After: it reads "Choose a default" / « Choisir un mode par défaut ».
- `micfocus-*`: the message box's microphone button under keyboard focus.
  Before: the focus outline shows as four corner marks (the folding slot's
  clip cropped it). After: a whole ring.
- `waiting-*`: the floating approval card over the composer (Claude layout).
  The status line between the card and the box is no longer blurred to
  half opacity; it hides instead. The line only renders during a live turn or
  with fresh page text, which the gallery cannot seed, so these two scenes are
  pixel-identical apart from the clock: they show the dock region the rule
  touches and that nothing else moved.
- `customize-*`: customize mode (Grok Bot layout). Before: the trays cover the
  message box and the account row. After: the shell reserves the trays' height,
  they cover nothing.
- `routines-list-1024-thumb-at-list-edge.png`: the Routines list at 1024 px
  with a routine open, scrolled. Issue item 3 (the drawn scrollbar crossing
  the middle of the list) does not reproduce on main: the thumb sits at the
  list's own right edge. Captured from the routines gallery with the overlay
  scrollbars installed.
