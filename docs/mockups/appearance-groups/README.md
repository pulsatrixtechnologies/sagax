# Finding appearance settings

Start with **A** for a first usability test. Someone looking for larger text sees a destination before scrolling. B saves a step for four choices but hides the other destinations. C works best when someone can point to a control without knowing its name.

| Study | First view | Detail | What shipping it would require |
| --- | --- | --- | --- |
| Current controls | [Light](before-light.png) / [Dark](before-dark.png) | General and its subpage shown together for comparison | Existing single grid, with the General shortcuts above it |
| A. By task | [Light](a-light.png) / [Dark](a-dark.png) | [Conversation](a-detail-light.png) / [Dark](a-detail-dark.png) | Six destinations with stable links. Move history to the bot panel and expose the sidebar options alongside the list they change. |
| B. By frequency | [Light](b-light.png) / [Dark](b-dark.png) | [Expanded](b-detail-light.png) / [Dark](b-detail-dark.png) | Keep look, mode, text size and font at the top. Open the remaining groups on search or deep link. Validate these four choices with people who use the app. Their frequency is a hypothesis. |
| C. By location | [Light](c-light.png) / [Dark](c-dark.png) | [Message bar](c-detail-light.png) / [Dark](c-detail-dark.png) | Derive each highlighted region from the current layout and screen size. Keep text labels. Include the system bar only on supported desktop clients. |

## Shared decisions

Each look still applies its layout and associated preferences. A dependent control disappears when its parent no longer applies. Keep placement and shape directly below usage. Keep the order arrows in the button editor and give visibility to one switch. In production, reconcile an existing hidden usage button with that switch. Show the narrower work thread option only when thread lists are enabled and the broader bot thread option is off.

These studies reuse AppearanceSettings, AppearanceThemeRows, the real skin picker and settings controls. The French language pill is a gallery fixture. The baseline combines two surfaces. The CSS ordering and automatic expansion of customization are for comparison only. Production needs matching DOM and keyboard order, localized headings, search targets and a shared visibility rule for each row. Check the account and system shape preferences against their renderers before shipping. The native tray glyph stays fixed.

## Reproduce

Run `node scripts/capture/appearance-groups-mockups.mjs` with Chrome and Playwright available. The script visits each group in a fresh web context for each study and scheme, checks for duplicate or missing rows across studies, and toggles four parent switches. The screenshots use a 1280 x 800 viewport. They show the first screen and a selected detail. The remaining rows can be reached in the gallery. Desktop bridges, alternate layouts and server writes are outside this capture fixture.
