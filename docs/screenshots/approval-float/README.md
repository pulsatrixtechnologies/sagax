# Floating approval card at phone width (#10228)

The reader scrolled up: the transcript's own approval card is off screen and
`ApprovalReminder` floats its copy over the composer. Headless Chrome,
invented data, gallery `src/gallery/approval-float.html`, captured with
`scripts/capture/approval-float.mjs`.

`before/` is `origin/main`, `after/` is the fix. At 390 px the three answers
now list one per row with **Allow once** on top (`before-daylight-fr-390.png`
vs `after-daylight-fr-390.png`); at 1440 px the row is unchanged
(`before-daylight-fr-1440.png` vs `after-daylight-fr-1440.png`). Every shot's
capture log checks that no answer is clipped by the card's edge.

- `before-daylight-fr-390.png`, `before-daylight-en-390.png`
- `before-midnight-fr-390.png`, `before-midnight-en-390.png`
- `before-daylight-fr-1440.png`, `before-midnight-fr-1440.png`
- `after-daylight-fr-390.png`, `after-daylight-en-390.png`
- `after-midnight-fr-390.png`, `after-midnight-en-390.png`
- `after-daylight-fr-1440.png`, `after-midnight-fr-1440.png`

The countdown fix (the card now counts down to the wait the engine armed,
15 minutes, not the inbox policy's seven days) is server-side and proven by
`server/runtime-events/request-opened-expires.test.ts`; the gallery card
carries no expiry, so no shot shows a countdown.