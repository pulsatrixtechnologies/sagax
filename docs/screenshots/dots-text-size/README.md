# Dots text size step icons (#10222)

Headless Chrome, gallery `src/gallery/settings-pages.html`, Settings > Appearance,
row Text size, Dots light and Dots dark, English and French, viewports 390 and
1440 (device pixel ratio 2).

Before: each step is a 30px pill that keeps 14px of inline padding, so the
minus and the plus draw 2px wide.

After: the same pills keep no inline padding, and both marks draw at 14px.
Reset still uses the padded text pill. The other themes are unchanged.

| Viewport | Theme | Language | Before | After |
|---|---|---|---|---|
| 390 | light | en | [before](before/before-text-size-390-light-en.png) | [after](after/after-text-size-390-light-en.png) |
| 390 | light | fr | [before](before/before-text-size-390-light-fr.png) | [after](after/after-text-size-390-light-fr.png) |
| 390 | dark | en | [before](before/before-text-size-390-dark-en.png) | [after](after/after-text-size-390-dark-en.png) |
| 390 | dark | fr | [before](before/before-text-size-390-dark-fr.png) | [after](after/after-text-size-390-dark-fr.png) |
| 1440 | light | en | [before](before/before-text-size-1440-light-en.png) | [after](after/after-text-size-1440-light-en.png) |
| 1440 | light | fr | [before](before/before-text-size-1440-light-fr.png) | [after](after/after-text-size-1440-light-fr.png) |
| 1440 | dark | en | [before](before/before-text-size-1440-dark-en.png) | [after](after/after-text-size-1440-dark-en.png) |
| 1440 | dark | fr | [before](before/before-text-size-1440-dark-fr.png) | [after](after/after-text-size-1440-dark-fr.png) |
