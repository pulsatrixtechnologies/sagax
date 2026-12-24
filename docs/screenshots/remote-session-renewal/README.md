# Remote session renewal: the screen card and the take-over window, before and after

Headless Chrome captures of the two surfaces the renewal fix touches, 390 and
1440 px wide, French dark (pulsatrix) and English light (daylight).
`before/` is origin/main at capture time, `after/` is the fix branch. One
command writes both sides:
`node scripts/capture/remote-session-renewal.mjs --out DIR --tag <before|after>`.

The fix is behavioural: when a renewal replaces the session inside the take-over
window, the card's Stop, its screen poll, the shared session choice and a window
reopened on the card follow the replacement's identity. Nothing about the drawn
surface changes, so the pairs are expected to be identical, and they are.

- `screen-card-*`: the chat's screen card (the real `RemoteScreenCard`, drawn by
  the `remote-screen-refused` gallery in the states a session with no picture
  reaches: the denied Mac screen and the Wayland read-only screen).
- `takeover-window-*`: the take-over window the card opens (the
  `computer-screens` gallery, `modal=remote`: the window's bar, the screen and
  the Observation / control switch).

Pixel comparison of the eight pairs (`cmp` on the decoded pixels):

- identical, five pairs: `screen-card-fr-dark-1440`, `screen-card-fr-dark-390`,
  `screen-card-en-light-390`, `takeover-window-fr-dark-1440`,
  `takeover-window-en-light-1440`.
- same surface, one frame apart, three pairs: `screen-card-en-light-1440` (the
  pulsing status dot of the badge, caught at a different phase) and both
  `takeover-window-*-390` (the control switch's entry animation, caught
  mid-transition). Neither difference is on a line the fix touches; all three
  are animation phase, not layout.

Looked at by the implementing agent on 2026-12-24.