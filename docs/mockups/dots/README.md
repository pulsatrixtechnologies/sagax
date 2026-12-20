# Inspired by Dots · Desktop studies

Refs #8714, #8715, #8719. Pick a column independently for each row. The examples follow one imaginary exhibition. These are static states at 1440 × 900. The controls illustrate destinations and do not perform actions.

## Evidence and limits

- **#8714** The [controls guide](https://learn.chatgpt.com/docs/dots/controls) takes the top avatar to activity. Individual and continuing work lead to a summary and dated events. Schedules can be edited. Pausing affects the main job only. Resume continues it. Deleting the entire assistant requires irreversible confirmation. The [profile guide](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) also routes the name or portrait to a profile with pencil editing. [Naming](https://learn.chatgpt.com/docs/dots) changes the handle. The [channel guide](https://learn.chatgpt.com/docs/dots/channels) covers calls, email and texting. [Device access](https://learn.chatgpt.com/docs/dots/computers-and-apps) covers granting and revoking access and taking over a session. [First use](https://learn.chatgpt.com/docs/dots/getting-started) allows conversation while contextual suggestions arrive. **Unverified** whether review and profile share one card, its geometry and how suggestions appear. The precise portrait options come from [#8714](https://github.com/pulsatrixtechnologies/sagax/issues/8714) and remain unverified in the current guide.
- **#8715** The [controls guide](https://learn.chatgpt.com/docs/dots/controls) puts local work in the connected computer's sidebar. [Cloud work](https://learn.chatgpt.com/docs/dots/computers-and-apps) gets separate conversations while the main exchange continues. [Getting started](https://learn.chatgpt.com/docs/dots/getting-started) supports continuing an existing request. **Unverified** where cloud rows sit, their order and whether they replace the people list.
- **#8719** The [annotation guide](https://learn.chatgpt.com/docs/dots/computers-and-apps) describes a desktop browser toolbar selection followed by a comment and submission. For PDF, document, slides or spreadsheet, the region and comment are sent inside the viewer. **Unverified** selection style, placement of the note and viewer geometry.

## Compare

Current uses the existing profile card for both head routes. Both region baselines show the existing conversation with its attachment entry because neither marked state exists. The PDF represents the supported file categories in the issue.

| Surface | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Review | [light](review-current-light.png) · [dark](review-current-dark.png) | [light](review-a-light.png) · [dark](review-a-dark.png) | [light](review-b-light.png) · [dark](review-b-dark.png) | [light](review-c-light.png) · [dark](review-c-dark.png) |
| Profile | [light](profile-current-light.png) · [dark](profile-current-dark.png) | [light](profile-a-light.png) · [dark](profile-a-dark.png) | [light](profile-b-light.png) · [dark](profile-b-dark.png) | [light](profile-c-light.png) · [dark](profile-c-dark.png) |
| Welcome | [light](welcome-current-light.png) · [dark](welcome-current-dark.png) | [light](welcome-a-light.png) · [dark](welcome-a-dark.png) | [light](welcome-b-light.png) · [dark](welcome-b-dark.png) | [light](welcome-c-light.png) · [dark](welcome-c-dark.png) |
| Sidebar | [light](sidebar-current-light.png) · [dark](sidebar-current-dark.png) | [light](sidebar-a-light.png) · [dark](sidebar-a-dark.png) | [light](sidebar-b-light.png) · [dark](sidebar-b-dark.png) | [light](sidebar-c-light.png) · [dark](sidebar-c-dark.png) |
| Browser | [light](browser-current-light.png) · [dark](browser-current-dark.png) | [light](browser-a-light.png) · [dark](browser-a-dark.png) | [light](browser-b-light.png) · [dark](browser-b-dark.png) | [light](browser-c-light.png) · [dark](browser-c-dark.png) |
| File | [light](file-current-light.png) · [dark](file-current-dark.png) | [light](file-a-light.png) · [dark](file-a-dark.png) | [light](file-b-light.png) · [dark](file-b-dark.png) | [light](file-c-light.png) · [dark](file-c-dark.png) |

## Choices and work required

Each column uses the app's preset, skins and sidebar pieces. The chat is the real ChatView and LayoutFrame. Current opens DotsProfileCard directly. The proposed panels, lists and exhibition content are gallery fixtures. All positions and groupings below are proposals.

| Screen | A · Follow the documented action | B · Keep Sagax tools close | C · Smallest change |
| --- | --- | --- | --- |
| Review | Route the portrait to a work pane. Build the dated detail, schedule editor and main job controls. | Add the same review to a shared pane with Profile, Library and persona settings. Build tab routing. | Add a selected activity and schedule shortcut to the floating card. Reuse recent work for the rest. |
| Profile | Route the name to a separate profile. Build portrait editing, handle updates, channel setup, session handoff and deletion confirmation. | Use the same controls in the shared pane with existing Library and settings destinations. | Extend the floating card with compact links. Wire existing settings and add missing portrait, channel and access flows. |
| Welcome | Render the suggestion as a first message. Build context-aware generation without blocking input. | Add a second message pointing to existing call and attachment controls. Requires onboarding copy and timing. | Feed a contextual line into the existing description slot. Needs a transient suggestion, no saved profile edit. |
| Sidebar | Replace the roster with local and cloud groups. Build device filtering, status and thread navigation. | Keep the roster and folds alongside both groups. Add grouped navigation and preserve selection. | Show one recent entry per group below the roster. Feed the existing list from both work sources. |
| Browser | Use a full working area with a toolbar mark and a note below the page. Build region capture, comment and send. | Dock that viewer beside live chat to retain calls and attachments. Add split sizing. | Add a compact note row to the browser pane. Reuse send styling and implement selection coordinates and delivery. |
| File | Select inside a full document viewer. Build page-aware selection, comment and send. | Dock the same viewer alongside the conversation. Preserve the file and page when focus changes. | Add a single note row to the preview. Still needs region mapping for each format and a send action. |

The review shows a running job. A paused job would offer resume. The pencil, schedule, device and deletion controls show entry points only. The proposed marks send a region with its note independently of whole-file attachment.

## Reproduce

Run `node scripts/capture/dots-mockups.mjs` from the repository root. Use `--only profile-b-dark` for a single capture. The gallery accepts `?screen=profile&proposal=b&skin=dots-dark`. All examples use synthetic data.
