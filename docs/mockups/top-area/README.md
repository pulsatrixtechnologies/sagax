# Desktop top area

Studies for #7966. Pick a column for each preset. Each cell pairs the **open** view above the **closed** view. Open an image for the full 1440 x 900 window. All conversations and profiles are fictional.

**Drag legend.** A thin dashed outline marks a clear span for moving the window. The marks follow the header's drag regions, excluding controls and their reserved space. Gaps under 48 px are omitted. The outlines are annotations and would disappear in the app. Chrome shows the Windows layout using a platform hint. Native dragging, double-click and focus behavior remain untested.

## What each column would take

| Current | A | B | C |
| --- | --- | --- | --- |
| Baseline only. The caption sits above the actions. The panel X can land directly below the window X. | Add a 28 px drag strip with the three window buttons at its right. Give panel visibility to one control in the conversation. Secondary actions leave the top row. | Build A plus a Tools menu for the displaced Sagax actions. Keep the same panel control. | Keep one row. Use an opaque caption background and reserve its width on whichever pane touches the right edge. Remove the extra panel X or profile shortcut and align the remaining actions. |

A and B trade 28 px of conversation height for a continuous drag target. C preserves height but needs a narrow-window fallback. The only X in the proposals closes the window. Implementation would need to preserve Escape, return focus to the opener and update its accessible name and expanded state. These stills do not implement commands or menus.

## Sagax

The default has no external reference. **Current** centers the identity pill and offers both the panel icon and an X. **A** keeps the identity and adds a text toggle at the conversation's right edge. Hide details becomes Details when the column folds. **B** adds Tools for sharing, transcript export and follow-up actions. **C** keeps the existing panel icon between privacy and the menu, with the editor gear clear of the caption. The toggle follows the conversation edge as it expands. **Unverified** at smaller widths is whether the text toggle can stay visible beside long titles.

| Top area | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Light | [![Sagax current open light](sagax-current-open-1440-light.png)](sagax-current-open-1440-light.png)<br>[![Sagax current closed light](sagax-current-closed-1440-light.png)](sagax-current-closed-1440-light.png) | [![Sagax a open light](sagax-a-open-1440-light.png)](sagax-a-open-1440-light.png)<br>[![Sagax a closed light](sagax-a-closed-1440-light.png)](sagax-a-closed-1440-light.png) | [![Sagax b open light](sagax-b-open-1440-light.png)](sagax-b-open-1440-light.png)<br>[![Sagax b closed light](sagax-b-closed-1440-light.png)](sagax-b-closed-1440-light.png) | [![Sagax c open light](sagax-c-open-1440-light.png)](sagax-c-open-1440-light.png)<br>[![Sagax c closed light](sagax-c-closed-1440-light.png)](sagax-c-closed-1440-light.png) |
| Dark | [![Sagax current open dark](sagax-current-open-1440-dark.png)](sagax-current-open-1440-dark.png)<br>[![Sagax current closed dark](sagax-current-closed-1440-dark.png)](sagax-current-closed-1440-dark.png) | [![Sagax a open dark](sagax-a-open-1440-dark.png)](sagax-a-open-1440-dark.png)<br>[![Sagax a closed dark](sagax-a-closed-1440-dark.png)](sagax-a-closed-1440-dark.png) | [![Sagax b open dark](sagax-b-open-1440-dark.png)](sagax-b-open-1440-dark.png)<br>[![Sagax b closed dark](sagax-b-closed-1440-dark.png)](sagax-b-closed-1440-dark.png) | [![Sagax c open dark](sagax-c-open-1440-dark.png)](sagax-c-open-1440-dark.png)<br>[![Sagax c closed dark](sagax-c-closed-1440-dark.png)](sagax-c-closed-1440-dark.png) |

## Grok Bot

The [collaboration guide](https://docs.grok.com/grok-bot/chat-and-collaboration) documents visit history, conversation details and a group name at the top that leads to details. **Unverified** for a single bot are the exact title shape, visible history buttons, gear location and panel dismissal.

**Current** puts a gear in the conversation and another beside the panel X. **A** gives history two buttons on the left and adapts the existing centered identity. The right-edge collapse icon turns back into the preset's gear when closed. The gear inside the panel edits the profile. **B** adds Tools for privacy, export and follow-up actions. **C** keeps the conversation gear as the toggle in both states and separates the editor gear from the window controls. Visible arrows and the switch of glyph are design choices.

| Top area | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Light | [![Grok Bot current open light](grok-current-open-1440-light.png)](grok-current-open-1440-light.png)<br>[![Grok Bot current closed light](grok-current-closed-1440-light.png)](grok-current-closed-1440-light.png) | [![Grok Bot a open light](grok-a-open-1440-light.png)](grok-a-open-1440-light.png)<br>[![Grok Bot a closed light](grok-a-closed-1440-light.png)](grok-a-closed-1440-light.png) | [![Grok Bot b open light](grok-b-open-1440-light.png)](grok-b-open-1440-light.png)<br>[![Grok Bot b closed light](grok-b-closed-1440-light.png)](grok-b-closed-1440-light.png) | [![Grok Bot c open light](grok-c-open-1440-light.png)](grok-c-open-1440-light.png)<br>[![Grok Bot c closed light](grok-c-closed-1440-light.png)](grok-c-closed-1440-light.png) |
| Dark | [![Grok Bot current open dark](grok-current-open-1440-dark.png)](grok-current-open-1440-dark.png)<br>[![Grok Bot current closed dark](grok-current-closed-1440-dark.png)](grok-current-closed-1440-dark.png) | [![Grok Bot a open dark](grok-a-open-1440-dark.png)](grok-a-open-1440-dark.png)<br>[![Grok Bot a closed dark](grok-a-closed-1440-dark.png)](grok-a-closed-1440-dark.png) | [![Grok Bot b open dark](grok-b-open-1440-dark.png)](grok-b-open-1440-dark.png)<br>[![Grok Bot b closed dark](grok-b-closed-1440-dark.png)](grok-b-closed-1440-dark.png) | [![Grok Bot c open dark](grok-c-open-1440-dark.png)](grok-c-open-1440-dark.png)<br>[![Grok Bot c closed dark](grok-c-closed-1440-dark.png)](grok-c-closed-1440-dark.png) |

## Claude

The [appearance guide](https://support.claude.com/en/articles/8887527-customizing-your-appearance-settings) puts the sidebar switch at top left. The [navigation guide](https://support.claude.com/en/articles/18694317-get-started-with-the-new-look-in-claude) places sharing at upper right and in the menu by the title. **Unverified** are the breadcrumb format, a bot panel equivalent and the precise caption and drag geometry.

**Current** already has the sidebar switch, breadcrumb menu and sharing pill marked Private. **A** keeps those paths and changes the panel icon next to sharing to point toward collapse or expansion. **B** adds Tools for Sagax follow-ups, bot export and transcript actions, which would move out of the title menu. **C** leaves the title menu intact and uses the existing panel icon beside Private for both states. In all three the switch stays at the conversation's right edge.

| Top area | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Light | [![Claude current open light](claude-current-open-1440-light.png)](claude-current-open-1440-light.png)<br>[![Claude current closed light](claude-current-closed-1440-light.png)](claude-current-closed-1440-light.png) | [![Claude a open light](claude-a-open-1440-light.png)](claude-a-open-1440-light.png)<br>[![Claude a closed light](claude-a-closed-1440-light.png)](claude-a-closed-1440-light.png) | [![Claude b open light](claude-b-open-1440-light.png)](claude-b-open-1440-light.png)<br>[![Claude b closed light](claude-b-closed-1440-light.png)](claude-b-closed-1440-light.png) | [![Claude c open light](claude-c-open-1440-light.png)](claude-c-open-1440-light.png)<br>[![Claude c closed light](claude-c-closed-1440-light.png)](claude-c-closed-1440-light.png) |
| Dark | [![Claude current open dark](claude-current-open-1440-dark.png)](claude-current-open-1440-dark.png)<br>[![Claude current closed dark](claude-current-closed-1440-dark.png)](claude-current-closed-1440-dark.png) | [![Claude a open dark](claude-a-open-1440-dark.png)](claude-a-open-1440-dark.png)<br>[![Claude a closed dark](claude-a-closed-1440-dark.png)](claude-a-closed-1440-dark.png) | [![Claude b open dark](claude-b-open-1440-dark.png)](claude-b-open-1440-dark.png)<br>[![Claude b closed dark](claude-b-closed-1440-dark.png)](claude-b-closed-1440-dark.png) | [![Claude c open dark](claude-c-open-1440-dark.png)](claude-c-open-1440-dark.png)<br>[![Claude c closed dark](claude-c-closed-1440-dark.png)](claude-c-closed-1440-dark.png) |

## Dots

The [controls guide](https://learn.chatgpt.com/docs/dots/controls) identifies the avatar at the top as the desktop route into Activity. **Unverified** are the card's position, whether selecting again closes it and which other buttons share the row.

**Current** floats a profile card and offers both the avatar and a profile icon. The screen button is a separate action. **A** uses the avatar alone to open or dismiss the card. A focus-colour ring indicates open. Reserve a column for the card so it cannot obscure messages. The avatar recenters when the column closes. **B** adds Tools for call, screen and transcript actions. **C** removes the duplicate profile icon, keeps the floating card and retains the menu, call and screen controls. The avatar remains in place.

| Top area | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Light | [![Dots current open light](dots-current-open-1440-light.png)](dots-current-open-1440-light.png)<br>[![Dots current closed light](dots-current-closed-1440-light.png)](dots-current-closed-1440-light.png) | [![Dots a open light](dots-a-open-1440-light.png)](dots-a-open-1440-light.png)<br>[![Dots a closed light](dots-a-closed-1440-light.png)](dots-a-closed-1440-light.png) | [![Dots b open light](dots-b-open-1440-light.png)](dots-b-open-1440-light.png)<br>[![Dots b closed light](dots-b-closed-1440-light.png)](dots-b-closed-1440-light.png) | [![Dots c open light](dots-c-open-1440-light.png)](dots-c-open-1440-light.png)<br>[![Dots c closed light](dots-c-closed-1440-light.png)](dots-c-closed-1440-light.png) |
| Dark | [![Dots current open dark](dots-current-open-1440-dark.png)](dots-current-open-1440-dark.png)<br>[![Dots current closed dark](dots-current-closed-1440-dark.png)](dots-current-closed-1440-dark.png) | [![Dots a open dark](dots-a-open-1440-dark.png)](dots-a-open-1440-dark.png)<br>[![Dots a closed dark](dots-a-closed-1440-dark.png)](dots-a-closed-1440-dark.png) | [![Dots b open dark](dots-b-open-1440-dark.png)](dots-b-open-1440-dark.png)<br>[![Dots b closed dark](dots-b-closed-1440-dark.png)](dots-b-closed-1440-dark.png) | [![Dots c open dark](dots-c-open-1440-dark.png)](dots-c-open-1440-dark.png)<br>[![Dots c closed dark](dots-c-closed-1440-dark.png)](dots-c-closed-1440-dark.png) |

## Reproduce

Run `node scripts/capture/top-area-mockups.mjs` with the existing dependencies. The script runs headless Chrome, checks skin, preset, panel presence, drag marks and viewport overflow, and stops its own gallery server. Use `--only grok-b-open` to capture one pair of themes.

The gallery mounts AppSidebar, LayoutFrame, ChatView, BotSettingsDialog and WindowCaptionButtons with a synthetic store. Layout changes live only in this gallery. Duet is hidden on desktop.
