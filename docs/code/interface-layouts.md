# Interface layouts: the Dots layout

A layout (`src/lib/interface-layout.ts`) dresses and places existing components,
never copies one (2026-12-17, #8296). Each layout says, per slot of the
window, which look that slot wears; a component reads its own slot through
`useInterfaceLayout()`, never a condition on a layout's name. This page keeps
the Dots layout's detail that `AGENTS.md` points to; the rule lines stay there.

## Left column: icon rail and list (2026-12-17, #8343)

- The Dots layout's left column is the icon rail (`src/components/IconRail.tsx`)
  beside the sidebar's own list in its tight lines
  (`src/components/DotsList.tsx`), the rail carrying `left: "rail"`.
- A phone keeps the drawer: small screens do not take the rail.

## Top bar: thread head and Call (2026-12-17, #8353)

- Under the Dots layout the dot heads its thread inside the top bar
  (`top: "threadHead"`), never over the thread's first line.
- Call is in that top bar, so the composer box keeps the mic alone
  (`composer.voice: "bar"`): the voice conversation is the top bar's Call.

## Next layout: Cmd/Ctrl+Shift+B (2026-12-26, #8717)

- In the Dots layout only, Cmd/Ctrl+Shift+B wears the next layout of
  `INTERFACE_LAYOUT_IDS` (D-20261226-016): the layout alone, never its theme or
  other settings. The bot's screen keeps its button. From the next layout the
  chord is that layout's own again; the way back is Settings > General > More appearance.
- The press that switched answers once: its repeats, still held, are swallowed
  (`src/App.tsx-parts/useDotsChords.ts`).

## Search past chats: an assigned chord (2026-12-26, #8717)

- It has no default chord. The keyboard shortcuts sheet of the Dots layout
  has a row where the person assigns one with Cmd or Ctrl; a chord another
  row, text editing or the browser uses is refused. It and the next-layout
  chord answer with the bot panel open, not under a window. Kept on this computer (`src/lib/past-chats-chord.ts`,
  `sagax_settings` `appearance.pastChatsChord`).
- The chord opens the palette on past messages alone (scope `chats`).

## Empty conversation (2026-12-20, #8714)

The `meet` slot shows a dated greeting using the conversation's reply style.
It suggests next steps for the current project, falls back to the bot's role,
then offers to plan a first step. The greeting follows the profile and project
as they load. It lives only in the empty view, so it never writes a turn or
blocks the composer. Advanced mode keeps inline rename on the greeting's name.

## Composer: the voice conversation and a draft (2026-12-19, #8694)

- Under the Grok Bot layout the voice conversation's button is drawn only
  while the box is empty (`composer.voiceWithDraft: "emptyOnly"`). Once the
  draft holds words or a chip, dictation stays (the mic and its arrow) and
  Send takes the seat. Every other layout keeps both (`"kept"`).

## Bot panel: profile card (2026-12-17, #8359)

- Under the Dots layout the bot's panel is the profile card
  (`src/components/DotsProfileCard.tsx`, `panel: "card"`), built from the
  panel's own parts.
- A reading never goes to the card; a page keeps its window.

## Empty conversation

- A Dots conversation with nothing in it yet opens on a new bot's first
  screen, not the default greeting.

## Duet, the iPhone's own layout (2026-12-24, #9616)

- Duet lives in the native iPhone app only (`ios/App/Duet`): the web and the
  desktop store the choice and wear their default (`PHONE_SKINS`), and so does
  the iPad (`ThemeSelection.withoutDuet`, `ThemeStore.offersDuet`).
- It is a skin family like the others (`duet-dark`, `duet-light`, Auto) that
  also changes the first screen: `ChatListView` draws `DuetShell`, the Primary
  Bot's own `ChatView` with the list's sections as a drawer behind it. The
  rows, menus and folds are the home's; only their look changes.
- `DuetGate` is the one door. Nothing changes before a Primary Bot is chosen:
  the role is saved first, the look follows, and a failed save leaves both.
  The same page (`DuetPrimaryPage`) changes the bot later and asks who replaces
  it when it was deleted or archived. Duet never picks a bot by itself.
- Leaving Duet wears the look the person had before it
  (`ThemeStore.leaveDuet`, `companion.prefs.theme.beforeDuet`).
- The conversation is gone behind the clock and the header [D-20261222-032]:
  the ground is whole down to the header's lower edge, under the bot's round
  and the capsule, and the thread comes back within the 22 points under it
  (`DuetStatusFade`; measures and test in `DuetHeaderGround`).
- In the conversation, a long reply is a full-width card and a short one hugs
  its words (`DuetBubble`); the rows stay the app's own (`TextBubble`,
  `StreamingBubble`, `ChatLiveTail`).
- The message bar stands over the places (conversation, tasks, pages,
  computer). Reading back folds the places into one round and brings the
  message bar down beside it (`DuetPlaces`, `DuetFieldFold`); the room both
  take never changes, so the text does not move. While the bot works and
  nothing is typed, the bar's round is the Stop, and the working line shows
  none.
- The thread rests at one place [M-20261222-002]. It is laid out at least as
  tall as the room it has, its rows at the foot of it (`duetThreadRoom`, in
  the frame that already gives it its width): the scroll view never holds a
  short thread down itself. It did so with the free room counted twice each
  time the screen was drawn again, and a thread shorter than its room came
  down by that room at launch, when the + card opened and after a sheet. A
  followed thread within a point of its end is put on it
  (`BottomFollow.settlesAtEnd`, `TranscriptScrollPin.settleOffset`): the
  scroll view's own update and a scroll to the newest row end a pixel or two
  apart. Both in Duet only. Held by `ios/UITests/DuetThreadRestUITests.swift`
  (by taps: launches in a row, the + card, a sheet, a turn of the phone),
  `TranscriptSettleTests` and `ios/AppTests/BottomFollowSettleTests.swift`.
- The other layouts open the system's menu from the message bar's + and from
  the home's apps button. Duet's apps button opens the same system menu
  (`HomeAppsMenuItems`); its + keeps the layout's own card in two steps
  (`duetPlusButton`, `duetPlusSheet`, `DuetBar.swift`), drawn in the overlay
  the conversation's screen already has, never one more level above a row.
  The model's button stands in Duet's message bar as in the others.
- What waits wears one calm card (`DuetCards.swift`): an approval says what the
  bot wants and writes the request itself under it, whole and in view (the
  command, the path, the address, the card's own text: `DuetApprovalRules.request`,
  the same text the dock of every other look prints; a long one scrolls in its
  block, it is never folded). Details only keeps the tool, the expiry, the full
  request and the "Always allow" choices. A yes says the card's text was shown
  (`OptionCard.wholeText`) only when the card drew all of it
  (`DuetApprovalRules.showsWhole`). A question lists its answers without letters
  and folds into one line once answered. The decisions are `ApprovalDockRules`'
  and `AskQuestionAnswer`'s, never copied.
- An empty conversation opens with the bot speaking first (`DuetGreeting`); its
  lines send themselves as the person's message.
- A call with the Primary Bot is a page (`DuetCallStage`), drawn from one
  progress; a room keeps the call bar. The way in is a spring; the way out is
  the same spring read from the clock (`DuetRules.callReturn`), because a
  hang-up is the conversation's busiest moment. `DuetCallScene` keeps the
  header, the message bar and the places in their call state until the bot
  leaves the middle of the screen; they come back while it travels up and the
  header's round stays empty until it lands. The drawer lists the bot's
  threads for a person who turned them on (`DuetTopics`).
- Customize lists every part of Duet in zones of the shared layout document,
  which the other clients keep as stored: the top (`UILayout.Zone.duetHeader`:
  menu, topics and development buttons, bot, apps, account, each drawn at its
  own place, `UILayout.duetRuns`), the places (`.duetPlaces`), the call's
  rounds (`.duetCall`), the drawer's sections (`.duetDrawer`) and the parts
  that are only shown or hidden (`.duetParts`: dictation, working pill, AI
  note, empty conversation card, call menu, the drawer's search and settings).
  Every round of the call page can be hidden, the one that hangs up included (`duetCallButtons`).
- Every part hides, except the last way back to Customize that is still on
  screen [D-20261225-004, #10681]: the + and the places (touch and hold), the
  apps, the account and the drawer's Settings (Settings > Appearance), listed
  in `UILayout.duetWays`. The model's button is not one of them: it is drawn
  only for a person who may change the model. In Duet's editor the switch of
  the last one is off and one line says why (`UILayout.isLastDuetWay`,
  `toggle(_:_:keepingDuetWay:)`, `UILayoutEditor`). The other looks keep their
  home and its account button: their editor hides the + as before. A stored
  layout with every way hidden (saved under another look, or by another
  client) is drawn in Duet with its + (`UILayout.drawnInDuet`,
  `SidebarPrefsModel.uiLayout`).
- Duet's face follows the person's text size (`SkinPalette.textScale`).
- The first screen's conversation stands in a hosting controller of its own
  (`DuetDetached`, #5159): a row is laid out no deeper than in a pushed
  conversation. Adding or removing it makes the home's navigation stack build
  its root again, so under open Settings the swap between the home and Duet's
  first screen waits for Settings to close (`ChatListView.drawsDuet`): the
  look changes at the tap, and Settings keep the page the person is on.
- A call on the first screen ends when that screen stops being the bot's
  conversation: another conversation over it, Duet left, or the role handed
  to another bot (`DuetRules.leftFirstScreen`).
- Tests: `ios/Tests/CompanionCoreTests/DuetLayoutTests.swift`; by taps,
  `ios/UITests/DuetSettingsUITests.swift` (Settings keep their page when Duet
  is picked or left in Appearance), `ios/UITests/DuetPlacesUITests.swift`
  (the places open the computer, the tasks and the pages, and come back) and
  `ios/UITests/DuetCustomizeUITests.swift` (every part asked to hide, saved,
  read back after the app starts again: one way to Customize is left). The
  rule of the last way: `ios/Tests/CompanionCoreTests/UILayoutDuetWayTests.swift`.

## The reference layout on the iPhone and the iPad (2026-12-26, #9671)

- The native app wears it as a skin family (`SkinFamilyID.grok`), like Duet,
  with the desktop's own ids (`reference-dark`, `reference-light`): "Same as my
  computer" wears it too. `Theme.isGrok` gives a view its measures
  (`ios/App/GrokLook`); no component is copied and the other looks keep theirs.
- A bot is "name · role" on one line in the list, the title and the field.
- The message bar is one row: +, field, microphone, then the call or Send, in
  the bot's colour. The + opens a card of four rows (photo, camera, scan,
  file); its last, quiet row holds every other action, the model included.
- The iPad's pill holds the same buttons and opens the same card; its model
  chip is in that card's last row.
- Customize moves and hides every button of the bar, the microphone included
  (`UILayout.Zone.grokBar`). Until it is edited, that bar follows the shared
  `composerBar`.
- Customize also moves and hides the rows of the + card (`grokCard`) and the
  search filters (`grokSearch`), and hides the round buttons of the home, the
  conversation's menu and the iPad's search filters (`grokParts`). The account
  button always stays: Settings, then Appearance, leads back to Customize.
- A table is a card of the thread between the reply's bubbles; a table or a
  block with no name has no toolbar: a long press opens its tools, and a
  pointer shows them over the block on the iPad (`GrokBlocks.swift`).
- Approvals open on the review mode as rows, Appearance on tiles, and a
  confirmation is an alert with two equal buttons, red only for a deletion
  (`GrokSettings.swift`). Routine rows each have their switch.
- A thread shorter than its room is laid out as tall as it (`duetThreadRoom`,
  as in Duet): the scroll view no longer moves it when the screen redraws.
- Tests: `ios/Tests/CompanionCoreTests/GrokLookTests.swift`,
  `ios/UITests/GrokLookUITests.swift`.
