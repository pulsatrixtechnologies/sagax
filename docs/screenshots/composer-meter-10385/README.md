# The message bar's context and plan rings (#10385)

The real app on an isolated fixture server, in headless Chrome, with invented bots,
accounts and figures: the plan report, the limit report, who can serve and the
last turn's sizes are answered in the browser. Images whose size is narrower than
the window show the message bar alone.

`docs/model-modes.md` describes the two rings; `src/gallery/composer-meter-redesign.html`
draws the same states without a server.

## Before: the usage pill

| Image | What it shows | Window | Theme | Language |
| --- | --- | --- | --- | --- |
| [`before-claude-rest-900.webp`](before-claude-rest-900.webp) | Inspired by Claude, at rest, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`before-sagax-rest-900.webp`](before-sagax-rest-900.webp) | Sagax, at rest, context at 58%, plan at 44% | 900 x 720 | light | French |
| [`before-grok-rest-900.webp`](before-grok-rest-900.webp) | Inspired by Grok Bot, at rest, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`before-dots-rest-900.webp`](before-dots-rest-900.webp) | Inspired by Dots, at rest, context at 58%, plan at 44% | 900 x 720 | light | French |
| [`before-claude-rest-1440.webp`](before-claude-rest-1440.webp) | Inspired by Claude, at rest, context at 58%, plan at 44% | 1440 x 780 | dark | French |
| [`before-sagax-rest-620.webp`](before-sagax-rest-620.webp) | Sagax, at rest, context at 58%, plan at 44% | 620 x 780 | dark | English |
| [`before-grok-rest-390.webp`](before-grok-rest-390.webp) | Inspired by Grok Bot, at rest, context at 58%, plan at 44% | 390 x 780 | light | English |
| [`before-dots-rest-390.webp`](before-dots-rest-390.webp) | Inspired by Dots, at rest, context at 58%, plan at 44% | 390 x 780 | dark | French |
| [`before-claude-open.webp`](before-claude-open.webp) | Inspired by Claude, detail open, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`before-sagax-accounts.webp`](before-sagax-accounts.webp) | Sagax, detail open, three accounts, one at its limit, one with no session limit | 900 x 720 | light | French |
| [`before-grok-context-high.webp`](before-grok-context-high.webp) | Inspired by Grok Bot, detail open, context at 92% | 900 x 720 | dark | French |
| [`before-dots-plan-back.webp`](before-dots-plan-back.webp) | Inspired by Dots, detail open, plan at 100%, with its return | 900 x 720 | light | French |

## After: Inspired by Claude

| Image | What it shows | Window | Theme | Language |
| --- | --- | --- | --- | --- |
| [`claude-rest-1440.webp`](claude-rest-1440.webp) | at rest, context at 58%, plan at 44% | 1440 x 780 | dark | French |
| [`claude-rest-900.webp`](claude-rest-900.webp) | at rest, context at 58%, plan at 44% | 900 x 780 | light | French |
| [`claude-rest-620.webp`](claude-rest-620.webp) | at rest, context at 58%, plan at 44% | 620 x 780 | dark | English |
| [`claude-rest-390.webp`](claude-rest-390.webp) | at rest, context at 58%, plan at 44% | 390 x 780 | light | English |
| [`claude-hover.webp`](claude-hover.webp) | hover, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`claude-open.webp`](claude-open.webp) | panel open, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`claude-plan.webp`](claude-plan.webp) | plan open, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`claude-phone-context.webp`](claude-phone-context.webp) | panel open, context at 58%, plan at 44% | 390 x 780 | light | French |
| [`claude-phone-plan.webp`](claude-phone-plan.webp) | plan open, context at 58%, plan at 44% | 390 x 780 | dark | French |
| [`claude-context-low.webp`](claude-context-low.webp) | panel open, context at 16% | 900 x 720 | light | English |
| [`claude-context-warn.webp`](claude-context-warn.webp) | panel open, context at 78% | 900 x 720 | dark | French |
| [`claude-context-high.webp`](claude-context-high.webp) | panel open, context at 92% | 900 x 720 | light | French |
| [`claude-context-full.webp`](claude-context-full.webp) | panel open, context at 100% | 900 x 720 | dark | English |
| [`claude-plan-back.webp`](claude-plan-back.webp) | plan open, plan at 100%, with its return | 900 x 720 | dark | French |
| [`claude-plan-held.webp`](claude-plan-held.webp) | plan open, refused by the provider, room left | 900 x 720 | light | French |
| [`claude-accounts.webp`](claude-accounts.webp) | plan open, three accounts, one at its limit, one with no session limit | 900 x 720 | dark | English |
| [`claude-none.webp`](claude-none.webp) | panel open, no data | 900 x 720 | light | French |
| [`claude-relay.webp`](claude-relay.webp) | plan open, the serving account at its limit, another takes over (not named) | 900 x 720 | light | French |
| [`claude-phone-accounts.webp`](claude-phone-accounts.webp) | plan open, three accounts, one at its limit, one with no session limit | 390 x 780 | dark | French |
| [`words-claude-390.webp`](words-claude-390.webp) | at rest, context at 100% | 390 x 780 | dark | French |
| [`relay-hover-claude.webp`](relay-hover-claude.webp) | hover, the serving account at its limit, another takes over (not named) | 900 x 720 | dark | French |
| [`short-claude.webp`](short-claude.webp) | panel open, context at 58%, plan at 44% | 900 x 600 | dark | French |
| [`servers-claude.webp`](servers-claude.webp) | MCP servers open, context at 58%, plan at 44% | 900 x 720 | light | French |
| [`select-claude.webp`](select-claude.webp) | auto-compact point, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`customize-claude.webp`](customize-claude.webp) | Customize mode | 900 x 600 | dark | French |
| [`customize-claude-context-hidden.webp`](customize-claude-context-hidden.webp) | context hidden, saved | 900 x 600 | dark | French |
| [`customize-claude-context-moved.webp`](customize-claude-context-moved.webp) | context moved into the box with the arrows, saved | 900 x 600 | dark | French |
| [`customize-claude-untouched.webp`](customize-claude-untouched.webp) | saved without a move, plan open | 900 x 600 | dark | French |
| [`saved-above-claude.webp`](saved-above-claude.webp) | a layout saved with the pill above the box | 900 x 600 | light | French |
| [`motion-claude-50ms.webp`](motion-claude-50ms.webp) | opening at 50 ms | 900 x 720 | dark | French |
| [`motion-claude-120ms.webp`](motion-claude-120ms.webp) | opening at 120 ms | 900 x 720 | dark | French |
| [`claude-unread.webp`](claude-unread.webp) | plan open, three accounts, two with no figure | 900 x 720 | dark | French |
| [`claude-reading.webp`](claude-reading.webp) | plan open, the plan report still being read | 900 x 720 | dark | French |
| [`claude-failed.webp`](claude-failed.webp) | plan open, the plan report could not be read | 900 x 720 | dark | French |
| [`claude-failed-again.webp`](claude-failed-again.webp) | the same, after Try again | 900 x 720 | dark | French |
| [`claude-phone-unread.webp`](claude-phone-unread.webp) | plan open, three accounts, two with no figure | 390 x 780 | light | English |
| [`plan-hidden-stopped-claude.webp`](plan-hidden-stopped-claude.webp) | context open, plan hidden in the Customize mode, every account stopped: the actions | 900 x 720 | dark | French |
| [`plan-off-stopped-claude.webp`](plan-off-stopped-claude.webp) | plan open, off in Settings, every account stopped | 900 x 720 | light | French |
| [`saved-left-claude-customize.webp`](saved-left-claude-customize.webp) | Customize mode, a layout saved with the pill left of the field | 900 x 600 | dark | French |
| [`saved-left-claude.webp`](saved-left-claude.webp) | the same, saved with nothing moved | 900 x 600 | dark | French |
| [`saved-left-claude-voice-moved.webp`](saved-left-claude-voice-moved.webp) | the same, voice moved, saved | 900 x 600 | dark | French |

## After: Sagax

| Image | What it shows | Window | Theme | Language |
| --- | --- | --- | --- | --- |
| [`sagax-rest-1440.webp`](sagax-rest-1440.webp) | at rest, context at 58%, plan at 44% | 1440 x 780 | dark | French |
| [`sagax-rest-900.webp`](sagax-rest-900.webp) | at rest, context at 58%, plan at 44% | 900 x 780 | light | French |
| [`sagax-rest-620.webp`](sagax-rest-620.webp) | at rest, context at 58%, plan at 44% | 620 x 780 | dark | English |
| [`sagax-rest-390.webp`](sagax-rest-390.webp) | at rest, context at 58%, plan at 44% | 390 x 780 | light | English |
| [`sagax-hover.webp`](sagax-hover.webp) | hover, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`sagax-open.webp`](sagax-open.webp) | panel open, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`sagax-details.webp`](sagax-details.webp) | details open, context at 58%, plan at 44% | 900 x 720 | light | French |
| [`sagax-phone-open.webp`](sagax-phone-open.webp) | panel open, context at 58%, plan at 44% | 390 x 780 | light | French |
| [`sagax-phone-details.webp`](sagax-phone-details.webp) | details open, context at 58%, plan at 44% | 390 x 780 | dark | French |
| [`sagax-context-low.webp`](sagax-context-low.webp) | panel open, context at 16% | 900 x 720 | light | English |
| [`sagax-context-warn.webp`](sagax-context-warn.webp) | panel open, context at 78% | 900 x 720 | dark | French |
| [`sagax-context-high.webp`](sagax-context-high.webp) | panel open, context at 92% | 900 x 720 | light | French |
| [`sagax-context-full.webp`](sagax-context-full.webp) | panel open, context at 100% | 900 x 720 | dark | English |
| [`sagax-plan-back.webp`](sagax-plan-back.webp) | panel open, plan at 100%, with its return | 900 x 720 | dark | French |
| [`sagax-plan-held.webp`](sagax-plan-held.webp) | panel open, refused by the provider, room left | 900 x 720 | light | French |
| [`sagax-accounts.webp`](sagax-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 900 x 720 | dark | English |
| [`sagax-none.webp`](sagax-none.webp) | panel open, no data | 900 x 720 | light | French |
| [`sagax-relay.webp`](sagax-relay.webp) | panel open, the serving account at its limit, another takes over (not named) | 900 x 720 | light | French |
| [`sagax-phone-accounts.webp`](sagax-phone-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 390 x 780 | light | French |
| [`words-sagax-1440.webp`](words-sagax-1440.webp) | at rest, context at 92% | 1440 x 780 | dark | French |
| [`words-sagax-1100.webp`](words-sagax-1100.webp) | at rest, context at 100% | 1100 x 780 | light | French |
| [`words-sagax-390.webp`](words-sagax-390.webp) | at rest, context at 100% | 390 x 780 | dark | French |
| [`relay-hover-sagax.webp`](relay-hover-sagax.webp) | hover, the serving account at its limit, another takes over (not named) | 900 x 720 | light | French |
| [`short-sagax-details.webp`](short-sagax-details.webp) | details open, three accounts, one at its limit, one with no session limit | 900 x 600 | dark | French |
| [`customize-sagax.webp`](customize-sagax.webp) | Customize mode | 900 x 600 | light | French |
| [`customize-sagax-plan-hidden.webp`](customize-sagax-plan-hidden.webp) | plan hidden, saved, panel open | 900 x 600 | light | French |
| [`customize-sagax-context-hidden.webp`](customize-sagax-context-hidden.webp) | context hidden, saved, panel open | 900 x 600 | light | French |
| [`customize-sagax-plan-moved.webp`](customize-sagax-plan-moved.webp) | plan moved left of the field, saved | 900 x 600 | light | French |
| [`saved-left-sagax.webp`](saved-left-sagax.webp) | a layout saved with the pill left of the field | 900 x 600 | dark | French |
| [`settings-off-sagax.webp`](settings-off-sagax.webp) | plan limits off in Settings | 900 x 600 | dark | French |
| [`motion-open-50ms.webp`](motion-open-50ms.webp) | opening at 50 ms | 900 x 720 | dark | French |
| [`motion-open-120ms.webp`](motion-open-120ms.webp) | opening at 120 ms | 900 x 720 | dark | French |
| [`motion-details-40ms.webp`](motion-details-40ms.webp) | Show details at 40 ms | 900 x 720 | dark | French |
| [`motion-details-110ms.webp`](motion-details-110ms.webp) | Show details at 110 ms | 900 x 720 | dark | French |
| [`sagax-phone-failed.webp`](sagax-phone-failed.webp) | panel open, the plan report could not be read | 390 x 780 | dark | English |
| [`plan-hidden-stopped-sagax.webp`](plan-hidden-stopped-sagax.webp) | panel open, plan hidden in the Customize mode, every account stopped: the actions | 900 x 720 | light | French |
| [`sagax-unread.webp`](sagax-unread.webp) | panel open, three accounts, two with no figure | 900 x 720 | light | French |
| [`sagax-reading.webp`](sagax-reading.webp) | panel open, the plan report still being read | 900 x 720 | light | French |
| [`sagax-failed.webp`](sagax-failed.webp) | panel open, the plan report could not be read | 900 x 720 | light | French |

## After: Inspired by Grok Bot

| Image | What it shows | Window | Theme | Language |
| --- | --- | --- | --- | --- |
| [`grok-rest-1440.webp`](grok-rest-1440.webp) | at rest, context at 58%, plan at 44% | 1440 x 780 | dark | French |
| [`grok-rest-900.webp`](grok-rest-900.webp) | at rest, context at 58%, plan at 44% | 900 x 780 | light | French |
| [`grok-rest-620.webp`](grok-rest-620.webp) | at rest, context at 58%, plan at 44% | 620 x 780 | dark | English |
| [`grok-rest-390.webp`](grok-rest-390.webp) | at rest, context at 58%, plan at 44% | 390 x 780 | light | English |
| [`grok-hover.webp`](grok-hover.webp) | hover, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`grok-open.webp`](grok-open.webp) | panel open, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`grok-details.webp`](grok-details.webp) | details open, context at 58%, plan at 44% | 900 x 720 | light | French |
| [`grok-phone-open.webp`](grok-phone-open.webp) | panel open, context at 58%, plan at 44% | 390 x 780 | light | French |
| [`grok-phone-details.webp`](grok-phone-details.webp) | details open, context at 58%, plan at 44% | 390 x 780 | dark | French |
| [`grok-context-low.webp`](grok-context-low.webp) | panel open, context at 16% | 900 x 720 | light | English |
| [`grok-context-warn.webp`](grok-context-warn.webp) | panel open, context at 78% | 900 x 720 | dark | French |
| [`grok-context-high.webp`](grok-context-high.webp) | panel open, context at 92% | 900 x 720 | light | French |
| [`grok-context-full.webp`](grok-context-full.webp) | panel open, context at 100% | 900 x 720 | dark | English |
| [`grok-plan-back.webp`](grok-plan-back.webp) | panel open, plan at 100%, with its return | 900 x 720 | dark | French |
| [`grok-plan-held.webp`](grok-plan-held.webp) | panel open, refused by the provider, room left | 900 x 720 | light | French |
| [`grok-accounts.webp`](grok-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 900 x 720 | dark | English |
| [`grok-none.webp`](grok-none.webp) | panel open, no data | 900 x 720 | light | French |
| [`grok-relay.webp`](grok-relay.webp) | panel open, the serving account at its limit, another takes over (not named) | 900 x 720 | light | French |
| [`grok-phone-accounts.webp`](grok-phone-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 390 x 780 | dark | French |
| [`words-grok-900.webp`](words-grok-900.webp) | at rest, plan at 100%, with its return | 900 x 780 | dark | French |
| [`words-grok-390.webp`](words-grok-390.webp) | at rest, context at 92% | 390 x 780 | light | French |
| [`short-grok-accounts.webp`](short-grok-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 900 x 600 | light | French |
| [`saved-below-grok.webp`](saved-below-grok.webp) | a layout saved with the pill under the box | 900 x 600 | dark | French |
| [`settings-context-off-grok.webp`](settings-context-off-grok.webp) | context off in Settings | 900 x 600 | light | French |
| [`grok-unread.webp`](grok-unread.webp) | panel open, three accounts, two with no figure | 900 x 720 | dark | French |
| [`grok-reading.webp`](grok-reading.webp) | panel open, the plan report still being read | 900 x 720 | dark | French |
| [`grok-failed.webp`](grok-failed.webp) | panel open, the plan report could not be read | 900 x 720 | dark | French |

## After: Inspired by Dots

| Image | What it shows | Window | Theme | Language |
| --- | --- | --- | --- | --- |
| [`dots-rest-1440.webp`](dots-rest-1440.webp) | at rest, context at 58%, plan at 44% | 1440 x 780 | dark | French |
| [`dots-rest-900.webp`](dots-rest-900.webp) | at rest, context at 58%, plan at 44% | 900 x 780 | light | French |
| [`dots-rest-620.webp`](dots-rest-620.webp) | at rest, context at 58%, plan at 44% | 620 x 780 | dark | English |
| [`dots-rest-390.webp`](dots-rest-390.webp) | at rest, context at 58%, plan at 44% | 390 x 780 | light | English |
| [`dots-hover.webp`](dots-hover.webp) | hover, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`dots-open.webp`](dots-open.webp) | panel open, context at 58%, plan at 44% | 900 x 720 | dark | French |
| [`dots-details.webp`](dots-details.webp) | details open, context at 58%, plan at 44% | 900 x 720 | light | French |
| [`dots-phone-open.webp`](dots-phone-open.webp) | panel open, context at 58%, plan at 44% | 390 x 780 | light | French |
| [`dots-phone-details.webp`](dots-phone-details.webp) | details open, context at 58%, plan at 44% | 390 x 780 | dark | French |
| [`dots-context-low.webp`](dots-context-low.webp) | panel open, context at 16% | 900 x 720 | light | English |
| [`dots-context-warn.webp`](dots-context-warn.webp) | panel open, context at 78% | 900 x 720 | dark | French |
| [`dots-context-high.webp`](dots-context-high.webp) | panel open, context at 92% | 900 x 720 | light | French |
| [`dots-context-full.webp`](dots-context-full.webp) | panel open, context at 100% | 900 x 720 | dark | English |
| [`dots-plan-back.webp`](dots-plan-back.webp) | panel open, plan at 100%, with its return | 900 x 720 | dark | French |
| [`dots-plan-held.webp`](dots-plan-held.webp) | panel open, refused by the provider, room left | 900 x 720 | light | French |
| [`dots-accounts.webp`](dots-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 900 x 720 | dark | English |
| [`dots-none.webp`](dots-none.webp) | panel open, no data | 900 x 720 | light | French |
| [`dots-relay.webp`](dots-relay.webp) | panel open, the serving account at its limit, another takes over (not named) | 900 x 720 | light | French |
| [`dots-phone-accounts.webp`](dots-phone-accounts.webp) | panel open, three accounts, one at its limit, one with no session limit | 390 x 780 | light | French |
| [`words-dots-900.webp`](words-dots-900.webp) | at rest, plan at 91% | 900 x 780 | light | French |
| [`words-dots-390.webp`](words-dots-390.webp) | at rest, context at 92% | 390 x 780 | light | English |
| [`short-dots-details.webp`](short-dots-details.webp) | details open, context at 92% | 900 x 600 | light | English |
| [`saved-hidden-dots.webp`](saved-hidden-dots.webp) | a layout saved with the pill hidden | 900 x 600 | light | French |
| [`dots-unread.webp`](dots-unread.webp) | panel open, three accounts, two with no figure | 900 x 720 | light | French |
| [`dots-reading.webp`](dots-reading.webp) | panel open, the plan report still being read | 900 x 720 | light | French |
| [`dots-failed.webp`](dots-failed.webp) | panel open, the plan report could not be read | 900 x 720 | light | French |

## #10552: the plan's row out of the bar, before and after

The gallery page `src/gallery/composer-meter-redesign.html` draws these states without a
server, and `scripts/capture/composer-meter-places.mjs` serves it in headless Chrome at
phone and desktop widths. Each shot records the rows it holds in `notes.json`
(`before-notes.json` for the pair), so the empty band is a number as well as a picture.
`before-*` is the head of the PR before the fix, the unprefixed shots after it. The
settings the gallery writes are the ones Settings > Appearance and the customize mode
write: the plan's saved place, its limits switch, and a hidden bar item.

The review's defect: with the switch off and the plan saved above the box, the row over
it was drawn empty, a 28 px band; saved below, the row under it was the same. After the
fix neither row is drawn where nothing stands in it.

| Image | What it shows | Window | Theme | Language |
| --- | --- | --- | --- | --- |
| [`before-switch-off-above-390.webp`](before-switch-off-above-390.webp) | the plan saved above the box, limits switched off: an empty 28 px band over the box | 390 x 780 | light | French |
| [`switch-off-above-390.webp`](switch-off-above-390.webp) | the same after the fix: no row over the box | 390 x 780 | light | French |
| [`before-switch-off-above-1440.webp`](before-switch-off-above-1440.webp) | the plan saved above the box, limits switched off: an empty 28 px band over the box | 1440 x 780 | light | French |
| [`switch-off-above-1440.webp`](switch-off-above-1440.webp) | the same after the fix: no row over the box | 1440 x 780 | light | French |
| [`before-plan-hidden-above-390.webp`](before-plan-hidden-above-390.webp) | the plan saved above the box and hidden from the bar: nothing drawn, before and after alike | 390 x 780 | light | French |
| [`plan-hidden-above-390.webp`](plan-hidden-above-390.webp) | the same after the fix | 390 x 780 | light | French |
| [`before-plan-hidden-above-1440.webp`](before-plan-hidden-above-1440.webp) | the plan saved above the box and hidden from the bar: nothing drawn, before and after alike | 1440 x 780 | light | French |
| [`plan-hidden-above-1440.webp`](plan-hidden-above-1440.webp) | the same after the fix | 1440 x 780 | light | French |
| [`before-switch-off-below-390.webp`](before-switch-off-below-390.webp) | the plan saved under the box, limits switched off: an empty 28 px band under the box | 390 x 780 | light | French |
| [`switch-off-below-390.webp`](switch-off-below-390.webp) | the same after the fix: no row under the box | 390 x 780 | light | French |
| [`before-switch-off-below-1440.webp`](before-switch-off-below-1440.webp) | the plan saved under the box, limits switched off: an empty 28 px band under the box | 1440 x 780 | light | French |
| [`switch-off-below-1440.webp`](switch-off-below-1440.webp) | the same after the fix: no row under the box | 1440 x 780 | light | French |
