# The accent of a 1:1 conversation on the reference design's theme (#8695)

Headless captures (real Chrome, never a visible window, DPR 2, English, reduced
motion) taken by `scripts/capture/chat-accent.mjs`: the gallery
`src/gallery/interface-layouts.html` with `layout=grok`, `card=question` and
`color=blue|orange`, and the rows gallery `src/gallery/personalize-rows.html`.
`before/` is the tree this branch starts from, `after/` is this branch.
`capture.json` in each folder holds the colours the browser computed.

| Shot | Before | After, accent `bot` (default) | After, accent `black` |
| --- | --- | --- | --- |
| light, blue bot | bubble `#2573e4`, card `#ffffff` | bubble and card `#2573e4`, white ink 4.51:1 | bubble and card `#1c1c1c`, white ink 17.04:1 |
| light, orange bot | bubble `#b65f15`, card `#ffffff` | bubble and card `#b65f15`, white ink 4.53:1 | bubble and card `#1c1c1c` |
| dark, blue bot | bubble `#3b3b3b` (fixed grey), card `#1f1f1f` | bubble and card `#2573e4`, white ink 4.51:1 | bubble and card `#3b3b3b`, white ink 11.2:1 |
| dark, orange bot | bubble `#3b3b3b` (fixed grey), card `#1f1f1f` | bubble and card `#b65f15`, white ink 4.53:1 | bubble and card `#3b3b3b` |

The weakest text measured inside the card, against the surface it sits on, is
4.51:1 (accent `bot`) and 6.9:1 (accent `black`).

`settings-reference-light.png` and `settings-reference-dark.png` show the row
"Accent for messages and cards"; `settings-pulsatrix.png` shows the same group
on the default skin, where the row is not drawn.

The default layout (`chat-default-dark.png` on `pulsatrix`, `chat-default-light.png`
on `daylight`) is byte-identical before and after, with the accent set to
`black` on the after side.
