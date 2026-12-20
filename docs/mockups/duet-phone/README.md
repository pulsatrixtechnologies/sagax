# Duet on a phone

Choose a direction independently for each surface. These are static gallery studies with synthetic data. They use the Duet preset, its two skins and the existing phone shell. The controls illustrate destinations. They do not record sound, start jobs, share memory or edit files.

**Viewport assumption.** The product selects the phone layout below 420 CSS pixels. The 390 captures use that behavior. At 430 the gallery alone substitutes 431 for the sidebar media query and hides the browser window dots so the same phone components render at the actual 430 CSS pixels. Current at 430 is a projection of today's phone UI. A regular browser at that width falls back to the default layout.

## Evidence

The [getting started guide](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) describes the following behavior. It does not provide a measured phone layout. The drawer, round header, bottom tabs, typography, icons and spacing here come from Sagax or are design choices.

| Issue | Established by the guide | Unverified on phone |
| --- | --- | --- |
| #8707 | The main conversation stays available. Separate topic channels use the same memory. | How to open the list, how it is ordered and whether memory has a visible label. |
| #8708 | Tasks gathers active, deferred and past work. Requests for input stand out. Adding or accepting work starts it immediately. Decisions and completions return to the main conversation. | Section order, row actions, badges and how the return message looks. |
| #8709 | Larger assignments produce editable files for review in the Make tab. | Tab position, grouping, file previews and editor placement. |
| #8711 | Chat accepts typed messages and audio recordings. The [Mac guide](https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac) documents a separate call control and Control-Command-T on Mac. | Recording gesture, playback, dictation menus, call placement and any phone shortcut. |

## Design choices and implementation cost

The first column describes Sagax today. A follows the documented behavior. B adds routes to Sagax features. C reuses the closest available pieces and leaves the gaps identified below. All three keep Sagax's Library label for the third tab.

| Surface | Current | A | B | C |
| --- | --- | --- | --- | --- |
| Topics | Menu opens the bot drawer. | Pin the main conversation above a shared topic list in the drawer. Build topic creation, selection and memory scope for one agent. | Add workspace links below A. Route them to the existing bot, room and archive views. | Expose existing thread selection and creation in the drawer. Add a main-thread shortcut. Shared recall would still need verification. |
| Tasks | The existing view derives rows from threads, approvals, routines and suggestions. Only history has data here. | Put a decision first. Build shared task state, immediate start on add or accept, deferred work and main-chat updates. | Keep A and link to approvals and routines. Route Reply to the original request and rows to their conversations. | Place shortcuts above TasksView. Start in chat and link to saved threads. This needs shortcut wiring and leaves automatic updates and shared task state unresolved. |
| Finished work | Library opens the primary collection and My apps. | Lead with an excerpt and one review action. Build a completed-output index, preview and editor handoff. | Add routes from A to the full collection and My apps. | Put the latest completed attachment above LayoutLibraryView. Find it in the conversation and open the existing viewer. Editing depends on file support. |
| Voice | The composer offers dictation, its menu and a live call. | Show recorded audio before sending. Connect recording to a playback, discard and send row. | Keep that row alongside the existing microphone settings, dictation and call controls. Add separate audio draft state. | Restore an entry for the existing voice note recorder in the plus menu. The isolated action above the composer represents that menu item. No new preview. |

## Compare

Each row links to Current, A, B and C in that order. Open a PNG for native resolution.

| Surface | 390 × 844 light | 390 × 844 dark | 430 × 932 light | 430 × 932 dark |
| --- | --- | --- | --- | --- |
| Topics | [Current](topics-current-390-light.png) · [A](topics-a-390-light.png) · [B](topics-b-390-light.png) · [C](topics-c-390-light.png) | [Current](topics-current-390-dark.png) · [A](topics-a-390-dark.png) · [B](topics-b-390-dark.png) · [C](topics-c-390-dark.png) | [Current](topics-current-430-light.png) · [A](topics-a-430-light.png) · [B](topics-b-430-light.png) · [C](topics-c-430-light.png) | [Current](topics-current-430-dark.png) · [A](topics-a-430-dark.png) · [B](topics-b-430-dark.png) · [C](topics-c-430-dark.png) |
| Tasks | [Current](tasks-current-390-light.png) · [A](tasks-a-390-light.png) · [B](tasks-b-390-light.png) · [C](tasks-c-390-light.png) | [Current](tasks-current-390-dark.png) · [A](tasks-a-390-dark.png) · [B](tasks-b-390-dark.png) · [C](tasks-c-390-dark.png) | [Current](tasks-current-430-light.png) · [A](tasks-a-430-light.png) · [B](tasks-b-430-light.png) · [C](tasks-c-430-light.png) | [Current](tasks-current-430-dark.png) · [A](tasks-a-430-dark.png) · [B](tasks-b-430-dark.png) · [C](tasks-c-430-dark.png) |
| Work | [Current](work-current-390-light.png) · [A](work-a-390-light.png) · [B](work-b-390-light.png) · [C](work-c-390-light.png) | [Current](work-current-390-dark.png) · [A](work-a-390-dark.png) · [B](work-b-390-dark.png) · [C](work-c-390-dark.png) | [Current](work-current-430-light.png) · [A](work-a-430-light.png) · [B](work-b-430-light.png) · [C](work-c-430-light.png) | [Current](work-current-430-dark.png) · [A](work-a-430-dark.png) · [B](work-b-430-dark.png) · [C](work-c-430-dark.png) |
| Voice | [Current](voice-current-390-light.png) · [A](voice-a-390-light.png) · [B](voice-b-390-light.png) · [C](voice-c-390-light.png) | [Current](voice-current-390-dark.png) · [A](voice-a-390-dark.png) · [B](voice-b-390-dark.png) · [C](voice-c-390-dark.png) | [Current](voice-current-430-light.png) · [A](voice-a-430-light.png) · [B](voice-b-430-light.png) · [C](voice-c-430-light.png) | [Current](voice-current-430-dark.png) · [A](voice-a-430-dark.png) · [B](voice-b-430-dark.png) · [C](voice-c-430-dark.png) |

Run `node scripts/capture/duet-phone-mockups.mjs` from the repository root. It starts the isolated Vite gallery on port 5689 and closes headless Chrome and the spawned server after capture. For a single study use `src/gallery/duet-phone-mockups.html?screen=voice&proposal=b&skin=duet-dark` with the corresponding phone viewport.
