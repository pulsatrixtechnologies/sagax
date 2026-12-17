# Quick bar: one compact bar, where the bar opened

There is one Quick bar on the Mac: the compact bar of the point layer (the bot's
avatar, the field, the mic and the voice button). The shortcut, the tray, the
app menu, the Settings guide and the relaunch resume all open it, the large bar
is gone, and the point layer and the voice stay in it (D-20261217-018). It opens
where the large bar opened, never in a corner (D-20261217-017): on the screen
under the pointer, centred, a quarter down its work area. While the point layer
is up the same bar is drawn in the same frame, so it does not move when the
layer comes and goes.

- `electron/quick-bar.mjs`: `barPlace` is the place the bar opens at (the large
  bar's rules); the window is 544 wide, the compact bar at its widest (440 at
  112.5 %) with its frame of 24.
- `electron/quick-bar-point.mjs`: the layer sends the bar's frame inside it
  (`picking.bar`), the hidden window's own place when it is on the layer's
  screen, else `barPlace` for that screen.
- `src/components/quick-bar/CompactBar.tsx`: the one bar, drawn by
  `QuickPanel.tsx` (the Quick bar's window) and `PickOverlay.tsx` (the layer).

## The captures

Headless Chrome on the gallery (`src/gallery/quick-bar.html`), a synthetic
screen of 1440 x 900 with a 25 px menu bar:
`node scripts/capture/quick-bar-one-bar.mjs`. The script prints where the bar
is drawn: after the shortcut and over the point layer it is at the same pixels
(left 482, top 259, middle 720), the place the large bar opened at.

| Before: the shortcut's large bar | Now: the shortcut opens the compact bar there |
| --- | --- |
| ![The large bar the shortcut opened](../screenshots/quick-bar-pick-pill/quick-bar-open-dark.png) | ![The compact bar after the shortcut, dark skin](../screenshots/quick-bar-one-bar/bar-dark.png) |
| | ![The compact bar after the shortcut, light skin](../screenshots/quick-bar-one-bar/bar-light.png) |

| Before: the point layer's bar in the corner | Now: the point layer keeps the bar at the same place |
| --- | --- |
| ![The point layer with its bar in the bottom right corner](../screenshots/quick-bar-pick-pill/point-overlay-rest-dark.png) | ![The point layer with the bar where the Quick bar opens, dark skin](../screenshots/quick-bar-one-bar/layer-dark.png) |
| | ![The point layer with the bar where the Quick bar opens, light skin](../screenshots/quick-bar-one-bar/layer-light.png) |

| A pick and the answer under the bar | A call: the bar's row and the call's tools under it |
| --- | --- |
| ![The compact bar with a pick chip and the answer under it](../screenshots/quick-bar-one-bar/answer-dark.png) | ![The compact bar in a call with settings, writing and minimize under it](../screenshots/quick-bar-one-bar/call-dark.png) |

## What the large bar carried, and where it is now

| The large bar | Now |
| --- | --- |
| Opened by Option Space, the tray (its entry and each bot), the app menu, the Settings guide and the relaunch resume | The same entries, all through `toggle()`, open the compact bar's window |
| Its place: the pointer's screen, centred, a quarter down; the floating guide near the bottom; a dragged place kept for the opening, inside the screens | The same rules (`barPlace`, the `size` handler, `drag`); the window is narrower, and the layer draws the bar at the window's place |
| The bot list from the avatar, Tab to the next bot; a click in the field closes it; no list during a call | The compact bar's avatar opens the list under the bar; Tab, and Shift+Tab as on the layer; a click in the field closes it; a call closes it, so no choice switches the bot mid-call |
| The field, its placeholder (`barPlaceholder`), Enter and the send arrow | The compact bar's field, which fits its words or placeholder (280 to 440) |
| The picks as removable chips | Inside the compact bar above its row, the bar at its widest |
| Why a pick gave nothing | Under the bar |
| The permission guide and its two lists | Under the bar, unchanged |
| Picking at once on opening | Unchanged |
| The answer, its waiting and error lines, Open in the app, close | Under the bar, at the bar's width |
| Dictation: tap or hold, ⌘D, stop, cancel, send at once, the words kept | The bar's listening row (wave, Listening or Transcribing, stop, send at once); Escape cancels; the mic stays mounted so a hold or ⌘D still stops it; the words come back in the field |
| While the mic listens: the words in the field as they come, the time in its chip | The listening row shows the words as they come (the newest in sight), else Listening or Transcribing, and the time while it records, on the layer too |
| A voice failure and its way out (System Settings, xAI key, own key, retry) | Under the bar, unchanged |
| The voice button | In the compact bar, unchanged |
| The call row: phase, mute, hang up, interrupt by the avatar, the call's time, its live level dots | The bar's listening row (wave, phase, mute, hang up); the avatar interrupts while the bot speaks, else minimizes; the time is in its tooltip; the wave follows the call's live levels and the mic's meter |
| Push to talk, the call's settings (voices, preview, enrollment, hold), writing during the call, the note with Try again, Minimize | Under the bar (`CallTools`) |
| The folded call at the top of the screen, Expand | Unchanged (`FoldedCall`), back to where the bar was |
| Dragging the bar by its body, the window following the content's height | Unchanged, on the bar's frame |

Removed: the large bar's own row (the 728 px field), its call row, its
dictation chip, the layer's own copy of the bar and its corner place. Every
text the large bar read is still read by the compact bar, its tools or the
rest of the app, so no locale key is left unread.

## Checks

```sh
node --test electron/quick-bar.node-test.mjs electron/quick-bar-point.node-test.mjs
pnpm exec vitest run src/components/quick-bar
```

The window opens at the large bar's place from every entry, the layer draws
the bar at the window's place (and at the bar's place on another screen), the
Quick bar's window draws the compact bar with the bot list and the answer under
it (closed by a click in the field and by a call), the dictation keeps its send
at once and its cancel and shows its words and its time, and the wave follows
the voice's own levels. The scenes are
fixtures, so the captures qualify the drawn bar and its place, not a live
screen.
