# Quick bar: pick at once, the bar as the picking pill

Opening the Quick bar on a Mac starts picking from another app at once when the
permission allows it: the same action the Pick button used to send, once per
opening. The Pick button is gone, without the permission the card shows as
before, and platforms without picking are unchanged. The key hints went with it:
the Tab and Esc chips of the bar and the key-cap guide lines of the point layer
are no longer drawn, while the keys keep working. What the bar shows while
picking is the bar's own pill, so the person can type into it and send, and the
picks travel with the message.

`src/components/quick-bar/QuickPanel.tsx` and
`src/components/quick-bar/PickOverlay.tsx` draw the bar and the pill; the one
placeholder both read comes from `src/components/quick-bar/placeholder.ts`, and
the point layer is `electron/quick-bar-point.mjs`.

## The captures

Headless gallery scenes, `src/gallery/quick-bar.tsx` for the bar and
`src/gallery/point-overlay.tsx` for the point layer, in the dark and the light
skin, beside the reference mockup A of the point layer (D-20261215-017).

| Reference, mockup A | Bar right after opening |
| --- | --- |
| ![Reference mockup A of the point layer](../screenshots/quick-bar-pick-pill/reference-mockup-a.png) | ![Bar right after opening, dark skin](../screenshots/quick-bar-pick-pill/quick-bar-open-dark.png) |
| | ![Bar right after opening, light skin](../screenshots/quick-bar-pick-pill/quick-bar-open-light.png) |

| One pick | While typing |
| --- | --- |
| ![Bar with one pick, dark skin](../screenshots/quick-bar-pick-pill/quick-bar-picks-dark.png) | ![Bar while typing, dark skin](../screenshots/quick-bar-pick-pill/quick-bar-typing-dark.png) |
| ![Bar with one pick, light skin](../screenshots/quick-bar-pick-pill/quick-bar-picks-light.png) | ![Bar while typing, light skin](../screenshots/quick-bar-pick-pill/quick-bar-typing-light.png) |

| Point layer at rest | Point layer with one pick |
| --- | --- |
| ![Point layer at rest, dark skin](../screenshots/quick-bar-pick-pill/point-overlay-rest-dark.png) | ![Point layer with one pick, dark skin](../screenshots/quick-bar-pick-pill/point-overlay-picked-dark.png) |
| ![Point layer at rest, light skin](../screenshots/quick-bar-pick-pill/point-overlay-rest-light.png) | ![Point layer with one pick, light skin](../screenshots/quick-bar-pick-pill/point-overlay-picked-light.png) |

## Checks

```sh
pnpm exec vitest run src/components/quick-bar/QuickPanel.dom.test.ts \
  src/components/quick-bar/PickOverlay.dom.test.ts src/components/quick-bar/pointOverlay.test.ts
```

The bar and the overlay tests cover the opening that starts picking, the field
that stays typeable while picking, the picks travelling with the message, and
the point layer without its key-cap guide lines. The scenes are fixtures with a
synthetic view, so the captures qualify the drawn bar and layer, not a live
screen capture session.