# Customize-mode conversation header, before and after (#9989)

Before/after captures of the fix that keeps the conversation header's
title, drag handles and icons in their own room while Customize mode is
open.

Every shot is the chat gallery (`src/gallery/chat-under-pill.html`,
`?bot=1&customize=1&lang=en`), a one-to-one conversation with Customize
mode open on the header, drawn in headless Chrome at 390 and 1440 px wide,
light and dark. Before the fix the title pill drew over the share chip
and the panel button at narrow widths; after, the title takes a second
header row when there is no readable room beside the controls, and each
control keeps its own space.

| Shot | File |
| --- | --- |
| 390 px, light, before | `before-light-390.png` |
| 390 px, light, after | `after-light-390.png` |
| 390 px, dark, before | `before-dark-390.png` |
| 390 px, dark, after | `after-dark-390.png` |
| 1440 px, light, before | `before-light-1440.png` |
| 1440 px, light, after | `after-light-1440.png` |
| 1440 px, dark, before | `before-dark-1440.png` |
| 1440 px, dark, after | `after-dark-1440.png` |

At 1440 px the header keeps one row before and after, so those two pairs
are byte-identical: the fix changes nothing where there is room.
