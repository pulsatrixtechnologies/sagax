# The Grok Bot layout: the voice conversation and a draft (#8694)

Headless captures (real Chrome, gallery `src/gallery/interface-layouts.html`,
French, 1440 x 900 at DPR 2), cropped to the message box, light
(`reference-light`) and dark (`reference-dark`). "Before" is `main` at the
branch point, "after" this branch; the same text was typed in both.

`grok-*-empty`: the empty box. Dictation with its arrow, then the voice
conversation. The same file before and after.

`grok-*-text-before`: with text, the voice conversation stayed between
dictation and Send.

`grok-*-text-after`: with text, dictation with its arrow, then Send. The
voice conversation is gone until the box is empty again. Read in the same
browser session, the box's buttons: the + menu, dictation, its arrow, Send.

`default-*-text`, `claude-light-text`, `duet-light-text`: the default Sagax
layout and the two other layouts that draw both buttons, with the same text.
Each crop is byte for byte the same before and after, so one file is kept.

The gallery has no voice set up, so dictation and the voice conversation
are drawn in their "needs a voice" state; their place is the same.

Cited captures in this folder (`docs/screenshots/grok-voice-8694`):

- `claude-light-text.png`
- `default-dark-text.png`
- `default-light-text.png`
- `duet-light-text.png`
- `grok-dark-empty.png`
- `grok-dark-text-after.png`
- `grok-dark-text-before.png`
- `grok-light-empty.png`
- `grok-light-text-after.png`
- `grok-light-text-before.png`
