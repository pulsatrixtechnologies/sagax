# Composer focus edge proof (#7016)

Headless Chrome captures of the real composer pill (COMPOSER_PILL +
MentionTextarea, `scripts/capture/composer-focus-ring.mjs` on the
`src/gallery/composer-focus-ring` gallery), at 2x, light (pulsatrix-light)
and dark (pulsatrix). `before-*` comes from the base commit e75543cc5c
(main at the time of the review); `after-*` from the PR head.

- `*-idle-*.webp`: resting edge. `before` 12% ink, `after` 5% ink light and
  22% ink dark (hairline 12% + the theme's +/- 7%/10% step).
- `*-click-*.webp`: the pill while the caret is in the field. `before` shows
  the old 45% ink edge; `after` one step above the resting hairline, no
  second stroke.

The capture script asserts in both trees that the textarea keeps
`outline: none` and the pill keeps `data-tour="composer"` (report.json).
