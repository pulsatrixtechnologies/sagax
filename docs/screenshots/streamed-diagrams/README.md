# A diagram in a streaming reply

Each strip shows the introduction, the open Mermaid fence and the drawing, in that order. Headless Chrome, French, 900 CSS pixels high. The desktop strips are scaled down. The screenshots show the default layout.

| Viewport | Theme | Main | With the change |
| --- | --- | --- | --- |
| 390 | Light | [before-light-390.png](before-light-390.png) | [after-light-390.png](after-light-390.png) |
| 390 | Dark | [before-dark-390.png](before-dark-390.png) | [after-dark-390.png](after-dark-390.png) |
| 1440 | Light | [before-light-1440.png](before-light-1440.png) | [after-light-1440.png](after-light-1440.png) |
| 1440 | Dark | [before-dark-1440.png](before-dark-1440.png) | [after-dark-1440.png](after-dark-1440.png) |

## Reproduction

Use the interface layouts gallery with ChatView, a closed side page and StreamingPreview on the selected thread. Send “Voici les étapes.”, append a blank line and the open fence below, then append its closing line. Measure the live bubble after each update. The first packet has no hint that a diagram will follow.

```mermaid
flowchart TD
 A[Début] --> B[Copie] --> C[Test] --> D[Envoi] --> E[Fin]
```

The main baseline is 1e22770010e0. At 390 px the bubble grew from 278.5 to 565.4 px as the drawing replaced the placeholder. At 1440 px it grew from 439.8 to 513.4 px. With the change, the height holds at 712.4 and 660.4 px respectively across that replacement. These measurements compare the live reply before and after drawing, excluding the final switch to the stored message.

The introduction still starts at prose width when the diagram has yet to arrive. The first rich block opens progressively and the conversation follows it when pinned. The canvas keeps the inline height limit, so a short diagram has extra space around it. Reopening a stored conversation uses natural sizing.

Across the four layouts (Sagax, Grok Bot, Claude and Dots), both themes and both widths, all 16 height differences were zero. The top edge still moved 5 to 7 px between samples with automatic following active. On the phone the introduction scrolls above the visible area as the slot opens. The strips show the whole drawing.
