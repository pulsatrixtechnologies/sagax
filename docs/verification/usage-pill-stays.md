# The usage pill stays in the message bar (#8292)

The usage pill (after the model choice, setting `appearance.usagePillInBar`, on
by default) used to vanish from the message bar, leaving only the model picker,
the voice button, + and send. The pill now stays visible and shows a clear
unavailable or loading state instead of disappearing when the usage data cannot
be read.

Since #10385 the pill is two rings (`docs/model-modes.md`): the scene and the
script below draw the plan's ring, held to the same rule by
`src/components/ComposerMeter.stays.dom.test.ts`; the captures show the pill of
the day.

`src/gallery/usage-pill-stays.html` is the headless scene: the bar as it opens,
then another conversation opened while Claude limits the plan read (HTTP 429),
and the pill's detail then.

## The captures

Headless Chrome (`scripts/capture/usage-pill-stays.mjs`, folder
`docs/screenshots/usage-pill-stays`), pulsatrix skin, English.

| Step | Before (#8292) | After |
| --- | --- | --- |
| Bar as it opens | ![Before, bar as it opens](../screenshots/usage-pill-stays/before-first.png) | ![After, bar as it opens](../screenshots/usage-pill-stays/after-first.png) |
| Another conversation opened | | ![After, another conversation opened](../screenshots/usage-pill-stays/after-switch.png) |
| The pill's detail under a 429 | | ![After, the pill's detail under a 429](../screenshots/usage-pill-stays/after-switch-detail.png) |

The script prints whether the ring is in the bar and what it says at each step.

## Checks

```sh
node scripts/capture/usage-pill-stays.mjs --prefix after
```