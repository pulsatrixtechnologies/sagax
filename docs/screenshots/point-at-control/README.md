# Point at a named control on a secondary display

Headless captures for a live check that a uniquely named control is aimed at the center of its frame.

Before, nothing points at Save draft. After, the arrow tip is on the center of that control, in light and in dark. These pictures are diagrams of that alignment, not a photograph of a desktop.

On a connected secondary display whose scale is greater than 1, the overlay was placed at the bounds planned for that center. The window bounds matched the plan. The drawing check sampled the overlay's own frame, not the desktop, and the pixel matched the arrow. The overlay was kept fully transparent, so it was not left visible. The reply was: Pointer drawn on the display to the right of the main display.

No connected display had a negative origin during this check. Aiming on a negative origin stays covered by `electron/point-at-control.test.mjs`.

| Shot | File |
| --- | --- |
| Before, light | `before-light.png` |
| After, light | `after-light.png` |
| Before, dark | `before-dark.png` |
| After, dark | `after-dark.png` |
| Overlay frame from the live placement | `arrow-frame.png` |
