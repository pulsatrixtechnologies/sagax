# Chat block tools on a touch screen (#10175, part 4)

Before/after captures at 390 px with a touch context (headless Chrome,
`hasTouch`), one pair per interface layout, produced by
`scripts/capture/block-tools-touch-10175.mjs` from the gallery
`src/gallery/interface-layouts.html` with its `blocks=1` parameter (a short
code block and a table on synthetic data).

`before-*` comes from `origin/main` at the time of the run: the code and
table tools that the Grok layout reveals on mouse hover are invisible and
untappable on a touch screen, which sends no hover. `after-*` comes from the
fix branch: the tools stay in their row on every touch screen. The other
layouts show the same tools all the time and are unchanged.