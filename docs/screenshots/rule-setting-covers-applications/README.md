# The setting of a rule for outside requests, with its new label (#10703)

Settings > Permissions > Never ask, in the real app: the built UI served by a throwaway server with a played
engine, headless Chrome, invented bot and words. Taken by `scripts/capture/email-always-allow.ts` (its `rules`
scene), which fails on a label that is cut or out of the window. French, light (`daylight`) and dark (`midnight`),
at 390 and 1440 px.

Two rules kept in the app: on the first the person turned the setting on, the second is as every rule starts, off.
`before-` comes from origin/main, where the setting reads « Vaut aussi pour les demandes par courriel ou texto ».
`after-` comes from the branch, where it says what it now covers: « Vaut aussi pour les demandes par courriel, par
texto ou d'une application autorisée ». At 390 px the label takes three lines beside its switch, and is not cut.

- `before-rules-fr-daylight-390.png`
- `after-rules-fr-daylight-390.png`
- `before-rules-fr-daylight-1440.png`
- `after-rules-fr-daylight-1440.png`
- `before-rules-fr-midnight-390.png`
- `after-rules-fr-midnight-390.png`
- `before-rules-fr-midnight-1440.png`
- `after-rules-fr-midnight-1440.png`
