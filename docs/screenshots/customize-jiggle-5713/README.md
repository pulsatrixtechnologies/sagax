# Customize mode tremble, before and after (issue #5713, PR #5726)

Proof media for M-20261129-027: the Customize mode tremble softened to the iPhone home-screen edit pose.
Captured headless (Chrome, `channel: chrome`) against the gallery `src/gallery/ui-customize.html`, French
UI, `customize=1`, light skin `daylight` and dark skin `pulsatrix`.

This folder, `docs/screenshots/customize-jiggle-5713`, holds:

| File | What it shows |
|---|---|
| `composer-before-light.png`, `composer-after-light.png` | The message bar in Customize mode, frozen mid-pose, before and after |
| `composer-before-dark.png`, `composer-after-dark.png` | The same, dark skin |
| `sidebar-before-light.png`, `sidebar-after-light.png` | The sidebar zone in Customize mode, before and after |
| `sidebar-before-dark.png`, `sidebar-after-dark.png` | The same, dark skin |
| `held-before-composer-light.png`, `held-after-composer-light.png` | The element in hand in the message bar: a 2.8 degree lean before, a lift with a soft shadow after |
| `held-before-sidebar-light.png`, `held-after-sidebar-light.png` | The element in hand in the sidebar |
| `reduced-after-composer-light.png`, `reduced-after-sidebar-light.png` | `prefers-reduced-motion: reduce`, capture freeze removed: no tremble, a dashed outline only |
| `motion-after-composer-000ms.png`, `motion-after-composer-070ms.png`, `motion-after-composer-140ms.png`, `motion-after-composer-210ms.png` | Four moments of one cycle, after the change, each element in its own phase |
| `motion-before-composer-000ms.png`, `motion-before-composer-070ms.png`, `motion-before-composer-140ms.png`, `motion-before-composer-210ms.png` | The same four moments before the change |
| `loop-after-composer.mp4`, `loop-before-composer.mp4` | One cycle of the message bar, twelve moments, played at its real period (2 s loop) |
| `loop-after-sidebar.mp4`, `loop-before-sidebar.mp4` | The same for the sidebar, dark skin |

The motion frames and the loops are deterministic: the harness unfreezes the gallery pose, then pauses each
element and holds it at a chosen moment of its own cycle through a negative `animation-delay`. Nothing
personal is in these frames: the gallery draws synthetic bots (Ada, Nimbus, Cryptic) and synthetic usage.
