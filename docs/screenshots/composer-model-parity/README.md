# The model control per layout (#8693, #8710)

Headless captures (real Chrome, gallery `src/gallery/interface-layouts.html`,
`screen=chat`, French, DPR 2) of the message box with its + menu open, before
and after the change. Each layout wears its whole preset, in its own theme,
light and dark. `-narrow` is a 760 px window, where a box folds its model chip
into the + menu.

Before: the grok layout draws the model chip in the bar (a Model row in
the + menu when narrow); the duet layout draws a Model row in the +
menu.
After: neither layout draws a model control in the box or in its + menu.
The default Sagax layout (chip in the bar, Model row when narrow) and the Dots
layout (Model row in the + menu) are the same before and after.

`access-*`: where the bot's model stays in these two layouts. The bots list's
menu on a bot still offers Edit bot (`access-*-bot-menu.png`, the drawer in the
duet layout), and the bot's page still holds its Model section
(`access-*-bot-page-model.png`, gallery `src/gallery/bot-profile.html`,
`section=model`, under the same layout and theme).

What was read from the open menu in the same browser session (visible model
chip, + menu items, visible Model row):

```
grok   before: chip, [attach, gif, listen], no row    narrow: no chip, Model row
grok   after:  no chip, [attach, gif, listen], no row  narrow: the same
duet   before: no chip, [attach, gif, listen], Model row
duet   after:  no chip, [attach, gif, listen], no row
sagax  before and after: chip, [attach, gif, listen], no row    narrow: no chip, Model row
dots   before and after: no chip, [attach, gif, listen], Model row
```
