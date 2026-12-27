# Settings and bot profile at phone and desktop widths (#10776)

These comparisons document the initial legend and profile tab changes.
The Account and Usage controls pictured here predate the touch corrections.
Copy now stays within the email row. Usage choices keep a visible height of
20 px inside a 44 px touch target. On narrow cards the expanded ranking
puts the name above its figures.

Each PNG stacks three unscaled crops from headless Chrome at the named viewport
width. They show the Usage breakdown, Account identity and bot profile tabs.
Both sides use emulated touch, reduced motion and a device scale factor of one.
The Settings and bot profile galleries use fictional data. For these captures,
the three-engine Usage fixture supplies each engine's sample cost as
`apiCostUsd` so the legend includes billed amounts. The language parameter is
`fr` or `de`. Untranslated labels use the catalog fallback.

At 320, 390 and 1440 px the legend uses one, two and three columns respectively.
The count and percentage stay together. The separator and price move to the
next line as a unit when space runs out. At 1440 px in French the first two
prices wrap and the third stays beside the percentage.

| Layout | Language | Theme | Width | Before | After |
| --- | --- | --- | ---: | --- | --- |
| sagax | fr | light | 320 | [before-sagax-fr-light-320.png](before-sagax-fr-light-320.png) | [after-sagax-fr-light-320.png](after-sagax-fr-light-320.png) |
| sagax | fr | light | 390 | [before-sagax-fr-light-390.png](before-sagax-fr-light-390.png) | [after-sagax-fr-light-390.png](after-sagax-fr-light-390.png) |
| sagax | fr | light | 1440 | [before-sagax-fr-light-1440.png](before-sagax-fr-light-1440.png) | [after-sagax-fr-light-1440.png](after-sagax-fr-light-1440.png) |
| sagax | fr | dark | 320 | [before-sagax-fr-dark-320.png](before-sagax-fr-dark-320.png) | [after-sagax-fr-dark-320.png](after-sagax-fr-dark-320.png) |
| sagax | fr | dark | 390 | [before-sagax-fr-dark-390.png](before-sagax-fr-dark-390.png) | [after-sagax-fr-dark-390.png](after-sagax-fr-dark-390.png) |
| sagax | fr | dark | 1440 | [before-sagax-fr-dark-1440.png](before-sagax-fr-dark-1440.png) | [after-sagax-fr-dark-1440.png](after-sagax-fr-dark-1440.png) |
| sagax | de | light | 320 | [before-sagax-de-light-320.png](before-sagax-de-light-320.png) | [after-sagax-de-light-320.png](after-sagax-de-light-320.png) |
| sagax | de | light | 390 | [before-sagax-de-light-390.png](before-sagax-de-light-390.png) | [after-sagax-de-light-390.png](after-sagax-de-light-390.png) |
| sagax | de | light | 1440 | [before-sagax-de-light-1440.png](before-sagax-de-light-1440.png) | [after-sagax-de-light-1440.png](after-sagax-de-light-1440.png) |
| sagax | de | dark | 320 | [before-sagax-de-dark-320.png](before-sagax-de-dark-320.png) | [after-sagax-de-dark-320.png](after-sagax-de-dark-320.png) |
| sagax | de | dark | 390 | [before-sagax-de-dark-390.png](before-sagax-de-dark-390.png) | [after-sagax-de-dark-390.png](after-sagax-de-dark-390.png) |
| sagax | de | dark | 1440 | [before-sagax-de-dark-1440.png](before-sagax-de-dark-1440.png) | [after-sagax-de-dark-1440.png](after-sagax-de-dark-1440.png) |
| claude | fr | light | 320 | [before-claude-fr-light-320.png](before-claude-fr-light-320.png) | [after-claude-fr-light-320.png](after-claude-fr-light-320.png) |
| claude | fr | light | 390 | [before-claude-fr-light-390.png](before-claude-fr-light-390.png) | [after-claude-fr-light-390.png](after-claude-fr-light-390.png) |
| claude | fr | light | 1440 | [before-claude-fr-light-1440.png](before-claude-fr-light-1440.png) | [after-claude-fr-light-1440.png](after-claude-fr-light-1440.png) |
| claude | fr | dark | 320 | [before-claude-fr-dark-320.png](before-claude-fr-dark-320.png) | [after-claude-fr-dark-320.png](after-claude-fr-dark-320.png) |
| claude | fr | dark | 390 | [before-claude-fr-dark-390.png](before-claude-fr-dark-390.png) | [after-claude-fr-dark-390.png](after-claude-fr-dark-390.png) |
| claude | fr | dark | 1440 | [before-claude-fr-dark-1440.png](before-claude-fr-dark-1440.png) | [after-claude-fr-dark-1440.png](after-claude-fr-dark-1440.png) |
| claude | de | light | 320 | [before-claude-de-light-320.png](before-claude-de-light-320.png) | [after-claude-de-light-320.png](after-claude-de-light-320.png) |
| claude | de | light | 390 | [before-claude-de-light-390.png](before-claude-de-light-390.png) | [after-claude-de-light-390.png](after-claude-de-light-390.png) |
| claude | de | light | 1440 | [before-claude-de-light-1440.png](before-claude-de-light-1440.png) | [after-claude-de-light-1440.png](after-claude-de-light-1440.png) |
| claude | de | dark | 320 | [before-claude-de-dark-320.png](before-claude-de-dark-320.png) | [after-claude-de-dark-320.png](after-claude-de-dark-320.png) |
| claude | de | dark | 390 | [before-claude-de-dark-390.png](before-claude-de-dark-390.png) | [after-claude-de-dark-390.png](after-claude-de-dark-390.png) |
| claude | de | dark | 1440 | [before-claude-de-dark-1440.png](before-claude-de-dark-1440.png) | [after-claude-de-dark-1440.png](after-claude-de-dark-1440.png) |
| grok | fr | light | 320 | [before-grok-fr-light-320.png](before-grok-fr-light-320.png) | [after-grok-fr-light-320.png](after-grok-fr-light-320.png) |
| grok | fr | light | 390 | [before-grok-fr-light-390.png](before-grok-fr-light-390.png) | [after-grok-fr-light-390.png](after-grok-fr-light-390.png) |
| grok | fr | light | 1440 | [before-grok-fr-light-1440.png](before-grok-fr-light-1440.png) | [after-grok-fr-light-1440.png](after-grok-fr-light-1440.png) |
| grok | fr | dark | 320 | [before-grok-fr-dark-320.png](before-grok-fr-dark-320.png) | [after-grok-fr-dark-320.png](after-grok-fr-dark-320.png) |
| grok | fr | dark | 390 | [before-grok-fr-dark-390.png](before-grok-fr-dark-390.png) | [after-grok-fr-dark-390.png](after-grok-fr-dark-390.png) |
| grok | fr | dark | 1440 | [before-grok-fr-dark-1440.png](before-grok-fr-dark-1440.png) | [after-grok-fr-dark-1440.png](after-grok-fr-dark-1440.png) |
| grok | de | light | 320 | [before-grok-de-light-320.png](before-grok-de-light-320.png) | [after-grok-de-light-320.png](after-grok-de-light-320.png) |
| grok | de | light | 390 | [before-grok-de-light-390.png](before-grok-de-light-390.png) | [after-grok-de-light-390.png](after-grok-de-light-390.png) |
| grok | de | light | 1440 | [before-grok-de-light-1440.png](before-grok-de-light-1440.png) | [after-grok-de-light-1440.png](after-grok-de-light-1440.png) |
| grok | de | dark | 320 | [before-grok-de-dark-320.png](before-grok-de-dark-320.png) | [after-grok-de-dark-320.png](after-grok-de-dark-320.png) |
| grok | de | dark | 390 | [before-grok-de-dark-390.png](before-grok-de-dark-390.png) | [after-grok-de-dark-390.png](after-grok-de-dark-390.png) |
| grok | de | dark | 1440 | [before-grok-de-dark-1440.png](before-grok-de-dark-1440.png) | [after-grok-de-dark-1440.png](after-grok-de-dark-1440.png) |
| dots | fr | light | 320 | [before-dots-fr-light-320.png](before-dots-fr-light-320.png) | [after-dots-fr-light-320.png](after-dots-fr-light-320.png) |
| dots | fr | light | 390 | [before-dots-fr-light-390.png](before-dots-fr-light-390.png) | [after-dots-fr-light-390.png](after-dots-fr-light-390.png) |
| dots | fr | light | 1440 | [before-dots-fr-light-1440.png](before-dots-fr-light-1440.png) | [after-dots-fr-light-1440.png](after-dots-fr-light-1440.png) |
| dots | fr | dark | 320 | [before-dots-fr-dark-320.png](before-dots-fr-dark-320.png) | [after-dots-fr-dark-320.png](after-dots-fr-dark-320.png) |
| dots | fr | dark | 390 | [before-dots-fr-dark-390.png](before-dots-fr-dark-390.png) | [after-dots-fr-dark-390.png](after-dots-fr-dark-390.png) |
| dots | fr | dark | 1440 | [before-dots-fr-dark-1440.png](before-dots-fr-dark-1440.png) | [after-dots-fr-dark-1440.png](after-dots-fr-dark-1440.png) |
| dots | de | light | 320 | [before-dots-de-light-320.png](before-dots-de-light-320.png) | [after-dots-de-light-320.png](after-dots-de-light-320.png) |
| dots | de | light | 390 | [before-dots-de-light-390.png](before-dots-de-light-390.png) | [after-dots-de-light-390.png](after-dots-de-light-390.png) |
| dots | de | light | 1440 | [before-dots-de-light-1440.png](before-dots-de-light-1440.png) | [after-dots-de-light-1440.png](after-dots-de-light-1440.png) |
| dots | de | dark | 320 | [before-dots-de-dark-320.png](before-dots-de-dark-320.png) | [after-dots-de-dark-320.png](after-dots-de-dark-320.png) |
| dots | de | dark | 390 | [before-dots-de-dark-390.png](before-dots-de-dark-390.png) | [after-dots-de-dark-390.png](after-dots-de-dark-390.png) |
| dots | de | dark | 1440 | [before-dots-de-dark-1440.png](before-dots-de-dark-1440.png) | [after-dots-de-dark-1440.png](after-dots-de-dark-1440.png) |
