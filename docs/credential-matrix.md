# Credential matrix

One place to see which form serves which aspect (#5180). The table in
code is `shared/credential-matrix.ts`. It does not resolve a key. Each
resolver keeps its own order (`docs/credential-order.md`).

| Form | Text | Image | Realtime | Speech | Phone line | Connectors |
| --- | --- | --- | --- | --- | --- | --- |
| Personal account | `subscription` | `grok-account` | `grok-account` | `grok-account` | `grok-account` | own account connectors |
| Organization account | `org-account` (Grok; any sign-in engine for a named bot's routines) | `org-account` | `org-account` | `org-account` | `org-account` | own account connectors (never for a named bot's routines) |
| Personal API key | `speaker-key` | `perspicax-key` | `voice-key`, `perspicax-key` | same | same, when paid fallback is permitted | hub, not account connectors |
| Organization API key | `org-key` | `org-key` | `org-key` | `org-key` | `org-key`, when paid fallback is permitted | hub, not account connectors |

Realtime, speech and the phone line share `resolveVoiceKeys`. The app
asks before a paid key. The phone line passes `phoneLine` and keeps
accounts for call fallback. A paid key enters that list only when the
person permitted the paid fallback (same setting as the in-app voice).

Live surfaces stay the ones that already exist. Turn access names the
text form of a turn. `GET /api/bots/<id>/voice/status` names the voice
list. `GET /api/me/credential-serves` reuses those resolver verdicts
(and `personImageCredentials`) and never invents a second order. Its
block of Settings > Account > Connected accounts ("What serves what", `WhatServesWhat.tsx`)
is hidden since #5987 (the owner, 2026-11-30); the route and the
component stay.

An account an administrator named for some bots (D-20261207-039) pays
those bots' unattended text turns and the hops that work starts
(D-20261207-053, D-20261207-054): their voice and images keep the order
above (M-20261128-331), a person's chat turn is unchanged, and the
holder's own connectors are never mounted for them.

Video generation (`server/video/video-credentials.ts`) is not one of
these six aspects. It still takes an API key only.

Proof: `server/credentials/credential-matrix.test.ts`.
