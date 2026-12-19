# Attachment ceilings in the Grok Bot layout (#8699)

Headless captures (real Chrome, gallery `src/gallery/interface-layouts.html`,
`screen=chat`, 1440 x 900, DPR 2) of the message box, before and after the
change, in the Grok Bot layout (light `daylight` and dark `pulsatrix`) and in
the default Sagax layout (same two themes). Every name is synthetic.

- `*-count-*`: the draft holds 20 files, then one more file is picked.
- `*-image-*`: one image of 26 MB is picked in an empty draft.

Before (grok): the 21st file and the 26 MB image are both taken.
After (grok): the 21st file is refused with the notice "A message can hold at
most 20 attachments.", the image with "An image can be at most 25 MB.", each
after the file's name, and no chip is added.
Default layout: the 21st file and the 26 MB image are taken, before and after.

The notice text and the count of chips were read from the page in the same
browser session. The gallery has no server, so a chip that was taken shows the
gallery's own failed upload; that is the same before and after.
