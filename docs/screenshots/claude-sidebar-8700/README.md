# Claude sidebar, #8700

The interface-layouts gallery mounts AppSidebar and ChatView with synthetic conversations. Chrome ran headless in French (Canada), at 1x and 900 CSS pixels high. The gallery used the Claude layout, Projects on, chat open and page closed. The light skin is daylight and the dark skin is pulsatrix. At 390 px the drawer was opened with its button. These are web viewport sizes.

| Width | Theme | Base | Changed |
| --- | --- | --- | --- |
| 390 | Light | [before-390-light.png](before-390-light.png) | [after-390-light.png](after-390-light.png) |
| 390 | Dark | [before-390-dark.png](before-390-dark.png) | [after-390-dark.png](after-390-dark.png) |
| 1440 | Light | [before-1440-light.png](before-1440-light.png) | [after-1440-light.png](after-1440-light.png) |
| 1440 | Dark | [before-1440-dark.png](before-1440-dark.png) | [after-1440-dark.png](after-1440-dark.png) |

The base has one Create choice. The changed column has Project, Document, Presentation and Design. Each choice measures 234 by 36 px at the default sidebar width. The three added rows move Pinned and Recents down 114 px. The destination list and account remain anchored at the bottom.

The Library plus appears on hover, keyboard focus or touch. Use it to create a section or pin a connected app. Drag a conversation to the heading or use Move to section in its menu. A section holds references to existing items. Removing it leaves those items available in their original lists.
