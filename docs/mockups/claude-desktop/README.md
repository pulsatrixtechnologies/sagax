# Inspired by Claude: sidebar and quick entry

Gallery study for #8700 and #8705. Compare each row from left to right at 1440 x 900. All examples are static, with invented content. No global keys, capture permissions, microphone, clipboard or insertion into another app are active.

## Light

| Screen | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Sidebar | [![sidebar current light](sidebar-current-1440-light.png)](sidebar-current-1440-light.png) | [![sidebar a light](sidebar-a-1440-light.png)](sidebar-a-1440-light.png) | [![sidebar b light](sidebar-b-1440-light.png)](sidebar-b-1440-light.png) | [![sidebar c light](sidebar-c-1440-light.png)](sidebar-c-1440-light.png) |
| Entry | [![entry current light](entry-current-1440-light.png)](entry-current-1440-light.png) | [![entry a light](entry-a-1440-light.png)](entry-a-1440-light.png) | [![entry b light](entry-b-1440-light.png)](entry-b-1440-light.png) | [![entry c light](entry-c-1440-light.png)](entry-c-1440-light.png) |
| Write | [![write current light](write-current-1440-light.png)](write-current-1440-light.png) | [![write a light](write-a-1440-light.png)](write-a-1440-light.png) | [![write b light](write-b-1440-light.png)](write-b-1440-light.png) | [![write c light](write-c-1440-light.png)](write-c-1440-light.png) |
| Settings | [![settings current light](settings-current-1440-light.png)](settings-current-1440-light.png) | [![settings a light](settings-a-1440-light.png)](settings-a-1440-light.png) | [![settings b light](settings-b-1440-light.png)](settings-b-1440-light.png) | [![settings c light](settings-c-1440-light.png)](settings-c-1440-light.png) |

## Dark

| Screen | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Sidebar | [![sidebar current dark](sidebar-current-1440-dark.png)](sidebar-current-1440-dark.png) | [![sidebar a dark](sidebar-a-1440-dark.png)](sidebar-a-1440-dark.png) | [![sidebar b dark](sidebar-b-1440-dark.png)](sidebar-b-1440-dark.png) | [![sidebar c dark](sidebar-c-1440-dark.png)](sidebar-c-1440-dark.png) |
| Entry | [![entry current dark](entry-current-1440-dark.png)](entry-current-1440-dark.png) | [![entry a dark](entry-a-1440-dark.png)](entry-a-1440-dark.png) | [![entry b dark](entry-b-1440-dark.png)](entry-b-1440-dark.png) | [![entry c dark](entry-c-1440-dark.png)](entry-c-1440-dark.png) |
| Write | [![write current dark](write-current-1440-dark.png)](write-current-1440-dark.png) | [![write a dark](write-a-1440-dark.png)](write-a-1440-dark.png) | [![write b dark](write-b-1440-dark.png)](write-b-1440-dark.png) | [![write c dark](write-c-1440-dark.png)](write-c-1440-dark.png) |
| Settings | [![settings current dark](settings-current-1440-dark.png)](settings-current-1440-dark.png) | [![settings a dark](settings-a-1440-dark.png)](settings-a-1440-dark.png) | [![settings b dark](settings-b-1440-dark.png)](settings-b-1440-dark.png) | [![settings c dark](settings-c-1440-dark.png)](settings-c-1440-dark.png) |

## Sidebar (#8700)

The [navigation guide](https://support.claude.com/en/articles/18694317-get-started-with-the-new-look-in-claude) puts conversation creation first. The next control starts a project, document, slide deck or design. Chat menus and the library's add control pin chats and connected apps respectively. Dragging or using an item's menu groups work under custom headings. Recent chats cover a day or the latest items, with week and lifetime filters. Expand once for more, then open the full library. Projects may have a row or a library tab. The library contains conversations and created files. Explore collects plugins, connectors, skills and scheduled work. Search sits at the bottom. The lower-left account menu offers the previous appearance.

The [appearance guide](https://support.claude.com/en/articles/8887527-customizing-your-appearance-settings) confirms a top-left toggle. **Unverified** details include the closed width, exact position of Explore, spacing, glyphs and popover geometry. Hiding the entire column on close follows #8700. The stills show it open.

Current uses AppSidebar, LayoutFrame and ChatView. Search comes second. Recents use calendar groups and collapse leaves a rail.

* **A** follows the documented groups, showing creation options inline and choosing a separate projects row and Explore above search. It needs a creation menu, mixed pins, movable sections, filtered history, library and exploration destinations, full collapse and an account switch.
* **B** keeps A and reserves the header for mode and inbox access. The expanded tools group retains the team map, My apps (the pages route), routines and capabilities. Its menu would also need access to workspace pins and updates.
* **C** rearranges SidebarPlaces and RecentThreads, moving search down and linking existing project, library and capability views. It needs route wiring and leaves creation, mixed sections, filters and the account switch for later.

## Desktop (#8705)

[Quick entry](https://support.claude.com/en/articles/12626668-use-quick-entry-with-claude-desktop-on-mac) opens a chat field over the foreground app on double Option. A conversation selector exposes five recent chats. Dragging a region or choosing a window attaches context. Caps Lock toggles live transcription once enabled, initially off. Return or the arrow sends. Desktop settings allow Option plus Space, custom bindings or disabling either shortcut.

[Quick write](https://support.claude.com/en/articles/18981055-use-quick-write-in-claude-desktop) works at the current insertion point outside chat history. Hold right Command for dictation, both right Command and right Option for a spoken request, or right Option for a typed request. Release to finish. Escape cancels. Short results can go straight into the field. Longer answers may have a preview. Selection supports edits. Dictation falls back to the clipboard without a target.

Desktop settings enable writing, change or disable individual keys, and configure cleanup, vocabulary, model and excluded apps. **Unverified** details include placement, dimensions, preview actions and settings grouping. The editor, wording and positioning are illustrative. Both current editor shots intentionally show the same unchanged document. The current shortcut sheet shows window commands, including in-chat dictation.

| View | A | B | C |
| --- | --- | --- | --- |
| Entry | Use a floating field with the documented voice and context affordances. Build a native overlay, recent selector, capture and transcription. | Keep those paths and embed Composer for Sagax attachments and model access. Adapt its focus and session handling. | Host Composer alone in a small window. Add a global launcher and defer contextual capture and recent selection. |
| Write | Present a longer draft near the caret. Build a target-aware preview and insertion path with cancellation. | Add an explicit handoff to Sagax requiring a draft transfer. Ordinary writing stays outside chat. | Reuse SettingRow for a copyable result. Build a clipboard handoff first. This misses direct insertion. |
| Settings | Group the documented keys by destination. Build editable bindings, opt-ins and app exclusions. | Keep A and link the existing in-window dictation shortcut alongside them. | Use existing switches for fixed defaults. Persist enablement and defer custom bindings. |

All desktop proposals need native shortcut registration and permission handling. The settings stills assume a configured session. The entry hint illustrates optional dictation.

## Reproduce

Run `node scripts/capture/claude-desktop-mockups.mjs` with Chrome available. Filter with `--only write-b`. The gallery accepts `screen=sidebar|entry|write|settings`, `proposal=current|a|b|c` and `skin=claude-light|claude-dark`.
