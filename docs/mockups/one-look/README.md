# One appearance choice

The owner chooses A or B before merge, followed by UX review. The comparison shows the controls that change. Mode stays on General and the colour row stays below the grid.

| Version | Light | Dark |
| --- | --- | --- |
| Before, three overlapping choices | ![Before](before-light.png) | ![Before](before-dark.png) |
| A, one grid with the existing previews | ![A](a-light.png) | ![A](a-dark.png) |
| B, separate headings for Sagax and inspired looks | ![B](b-light.png) | ![B](b-dark.png) |

Open `src/gallery/one-look.html?view=a` or `?view=b` on the gallery server. Run `node scripts/capture/one-look.mjs` to refresh the proposals. The before images preserve the original desktop controls.
