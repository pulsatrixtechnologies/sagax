# Save a copy on desktop

Open [the gallery](index.html) in a browser. It follows the system theme.
The file and message menus open and close. The example actions are inert.

| Placement | Benefit | Trade-off |
| --- | --- | --- |
| A. Two buttons beside each file | Reveal and Save a copy are both one step away. | Buttons can wrap in a narrow conversation. |
| B. One file button with a menu | Keeps the actions attached to the file. | Both actions take an extra step. |
| C. Save a copy in the message menu | Leaves the current line intact. | A message with multiple files needs a file choice. |

A is implemented for review. The owner chooses the placement before merge, followed by UX review.

| Theme | Previous layout | Implemented A | A, B and C |
| --- | --- | --- | --- |
| Light | [Before](before-light.png) | [After](after-light.png) | [Gallery](gallery-light.png) |
| Dark | [Before](before-dark.png) | [After](after-dark.png) | [Gallery](gallery-dark.png) |

Headless Chrome rendered the actual LocalFileLink with a simulated desktop bridge
for the before and after captures. The 1024 px gallery illustrates the three
placements. Append `?before` for the previous layout in the mockup.
