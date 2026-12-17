# Session card statistics

The remote session card carries a Statistics fold like Computer details
(mockup A, chosen 2026-12-16): folded it shows one short line, the real fps
and the throughput; open it lists the six numbers of plan 4b: frames sent,
throughput, real fps, dropped frames, consents and duration. The fold is
absent until the session's screen streamed once.

The numbers are counted on the Sagax server while live control streams
(`server/remote-support/remote-control-stats.ts`): frames and bytes out to
the viewer, the frames a backed-up viewer's socket made the server drop, and
the control grants. They ride on the session view
(`RemoteSessionView.stats`), so the chat card and the Remote sessions panel
read the same aggregation, and the bot's `publish_remote_session` answer
carries the same numbers as one redacted line.

## The captures

Headless (Playwright, Chrome channel, no window), the real card from
`src/testing/remote-stats.tsx` on demo data, folded and open, in the light
and the dark skin.

| Folded | Open |
| --- | --- |
| ![Statistics fold, closed, light skin](../screenshots/remote-session-stats/stats-folded-light.png) | ![Statistics fold, open, light skin](../screenshots/remote-session-stats/stats-open-light.png) |
| ![Statistics fold, closed, dark skin](../screenshots/remote-session-stats/stats-folded-dark.png) | ![Statistics fold, open, dark skin](../screenshots/remote-session-stats/stats-open-dark.png) |