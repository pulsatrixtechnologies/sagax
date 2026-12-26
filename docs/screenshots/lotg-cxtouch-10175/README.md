# Code and table headers in Grok Bot (#10175)

The French chat fixture in `src/gallery/interface-layouts.html` uses
`layout=grok&screen=chat&lang=fr&blocks=1`. Headless Chrome captured the
same reply at rest, with the pointer outside the blocks on desktop.

| Viewport and input | Skin | Before | After |
| --- | --- | --- | --- |
| 1440 × 850, mouse | Light | [Before](before-grok-1440-daylight.png) | [After](after-grok-1440-daylight.png) |
| 1440 × 850, mouse | Dark | [Before](before-grok-1440-pulsatrix.png) | [After](after-grok-1440-pulsatrix.png) |
| 390 × 850, touch | Light | [Before](before-grok-390-daylight.png) | [After](after-grok-390-daylight.png) |
| 390 × 850, touch | Dark | [Before](before-grok-390-pulsatrix.png) | [After](after-grok-390-pulsatrix.png) |

The desktop blocks previously reserved a blank 40 px margin for hidden tools.
The language and row count now stay in the header. The actions appear on hover
or keyboard focus. On touch screens the actions remain visible.
