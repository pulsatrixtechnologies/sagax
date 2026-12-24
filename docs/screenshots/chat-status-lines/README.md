# Chat status lines (#10176)

Every capture listed here sits in `docs/screenshots/chat-status-lines/`.

Before/after captures of the conversation's status lines: localized durations,
lines that use the free width, 24 px controls, the quote pill in the light
themes. Each pair is the same gallery page and the same skin, language and
width: `before-` from `origin/main`, `after-` from the fix branch.

## Step rows: units, wrapping, contrast

The eight matrix shots — the step-rows gallery (`scripts/capture/step-rows.mjs`),
light (daylight) and dark (pulsatrix), French and English, 390 and 1440 px.

- `before-<light|dark>-<fr|en>-<390|1440>.png` and `after-<light|dark>-<fr|en>-<390|1440>.png`,
  all eight combinations (390 and 1440 px, light and dark, French and English)

What changes: durations read `42 s`, `1 m 05 s` (French `1 min 05 s`) instead
of glued `42s` / `1m 05s`; a long label stays whole and its target with the
duration drops to the second line as one piece (instead of the label
splitting around them, as the first 390 px pass did); the duration keeps full
contrast (no 80% opacity). At 1440 px every row stays on one line.

## Quote pill in the light themes

`skins-*` — the chat-bubbles gallery in the three light themes named by the
issue. Before: the pill inside the person's coloured bubble was cream text on
a cream pill (the bubble re-points every token to its own ink but the
composer's). After: the pill reads the inset, so it follows the surface and
stays readable.

- `before-sagax-light.png` / `after-sagax-light.png`
- `before-reference-light.png` / `after-reference-light.png`
- `before-dots-light.png` / `after-dots-light.png`

## Chevron alone under a full label (#10445)

At 390 px a plain status row whose label filled the line left the chevron
alone on the next line. `zoom-<before|after>-<fr|en>-390.png` crop the
coordination band of the step-rows gallery (light skin, device scale 2):
`zoom-before-fr-390.png`, `zoom-after-fr-390.png`, `zoom-before-en-390.png`,
`zoom-after-en-390.png`. Before, the chevron sits alone under « révision en
cours »; after, the last word carries the chevron and the two drop together
(« cours » and the chevron on the second line). English at 390 px keeps its
single line with the chevron after the last word, before and after alike.

`zoom-before-1440.png` and `zoom-after-1440.png` are the same crop at 1440 px,
byte-identical: the row stays on
one line with the chevron after the label, unchanged. The full 1440 px
captures differ only by text antialiasing where the label became two text
runs; the measured boxes are the same (label x/y and chevron x identical
within 0.1 px).
