# Chat and the one conversation

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## What one send can carry (2026-12-02, #5954)

- A chat send is one JSON POST, and a send route reads that body whole: at most
  `SEND_BODY_MAX_BYTES` (1,000,000 bytes) in `shared/send-body-limit.ts`, which is
  also the default limit of `readBody` (`server/harness/http.ts`). Past it the
  route answers 413 with the code `body_too_large`; `server/request/request-error.ts`
  lists the codes a client may see, and `src/lib/server-error-text.ts` words the
  request-size refusal in the reader's language (`serverError.bodyTooLarge`).
  The same code applies to other routes that use `readBody`.
- Text folded into the words (a paste chip, a dropped text file with no disk
  path) may take `INLINE_TEXT_MAX_BYTES`: half the body, in whole KiB, because
  JSON escapes each newline (a wall of short lines weighs about twice what it
  is) and the same body still carries the words typed with it. The composer's
  test is `pastedTextNeedsFile`; past it `pastedTextFile` hands the text to the
  durable upload a picked file already takes (`src/lib/attachment-uploads.ts`),
  so a 35,000-line log travels as `<attached-file path=... name="pasted text.txt" />`,
  the bot opens all of it, and the request stays small. Under the ceiling a
  paste still folds into `<pasted-text>` as before. Tests:
  `shared/send-body-limit.test.ts`, `server/composer-attachments.test.ts`.
- A refused send puts the words back in the box and says why there, in the
  composer's own notice line (`useComposerSend`). For `body_too_large`, that notice
  suggests attaching long text as a file. A new send clears the notice.
  `send` and `sendGroup` hand `(reason, failure)` to `onError` and show the
  transcript notice only when the caller leaves the refusal unhandled. Tests:
  `src/state/send-refusal.test.ts`, `src/components/send-key.test.ts`.

## Links in a person's words (2026-12-28, #10566)

- A web address pasted over selected words makes them one Markdown link, in one
  undo (`Composer.tsx-parts/useComposerSend.ts`). `pasteLinkEdit`
  (`src/lib/paste-link.ts`) leaves the native paste in code, inside a typed
  address and on an image. Over the words of a link it replaces the address.
  Test: `src/components/Composer.pasteLink.test.ts`.
- The bubble draws the link and shows every other character as typed. Where no
  link is drawn (titles, the waiting row, the quick bar, the pinned banner, a
  reply or a quote, a call's transcript), `webLinksAsLabels`
  (`shared/plain-text.ts`) reads it as its words. Copy keeps the text as
  sent, address included, in the bubble and in a call's transcript
  (`SpokenLine.source`, `src/lib/voice-call-transcript.ts`; test:
  `src/components/VoiceCallCard.dom.test.ts`). A search snippet
  reads a line as its bubble does: `drawnWords` (`shared/peer-line.ts`) says
  Markdown or as typed, from the same `peerLine` the bubble uses
  (`server/messages/message-search-query.ts`, plain and sealed rows). A match
  found only in a link destination shows the matching address with the term
  highlighted. Hidden peer notes stay hidden. Test cases: `typed-search.vectors.json` and, one per kind of line, also drawn by
  the real bubbles, `line-kinds.vectors.json` (both in `server/messages/`).

## Projects: a project's pages and conversations (2026-12-17, #8195)

The Projects personalization (M-20261216-012, off by default, row in Settings >
Appearance > Sidebar) gives projects like the reference design: a folder of a
bot's threads that carries a project (`project` on the folder record,
`shared/wire-projects.ts`). The switch stays hidden until its lot wires
`projectPlaces` to `projects` in `src/lib/personalize-preferences.ts`.
While the switch is on:

- the sidebar shows a Projects section under the pinned tiles, one row per
  project with its grey place line (`src/components/projects/SidebarProjects.tsx`,
  D-20261216-053, D-20261216-037), and the thread tree and the thread picker put
  the same line under a project folder;
- a project's row takes the form of the bot rows beside it: the tile at the
  portrait's size, the same height, states and three dots. In a layout whose
  rows are the name and the date (`conversationRows`), the second line shows
  only while the project waits on the person; the count and the place stay in
  the tooltip (#11369);
- a right click, the menu key, Shift+F10 or a long press on the row opens Edit,
  Change where it lives and Delete (`ProjectActions.tsx`, shared with the
  project's page), then Customize. `data-long-press-menu` asks the long press
  for the row's own menu where the platform sends none (iOS). Tab and Shift+Tab
  close that menu and give the row its focus back (`tabReturns`);
- the section folds like the others, remembered in the same list;
- the Projects page (activeView `projects`, action `showProjects`) is a grid of
  cards; New project is one window with the place as a radio list; a project's
  page has "Start a conversation" and its conversations on the left, the Place,
  Instructions and Files cards on the right (D-20261216-054 to D-20261216-056);
- in the Grok Bot layout (`projectPages: "conversation"` in
  `src/lib/interface-layout.ts`) the same two pages are drawn as conversations of
  the layout (D-20261220-109, D-20261220-113, #11368): the floating head with
  round controls, the project's welcome over the message box, its place,
  instructions and files as chips, the last two edited in the panel on the right,
  and the list as rows (`ProjectConversationPage.tsx`, `ProjectsPage.tsx`). Each
  element is in a Customize zone (`projectHead`, `projectPage`, `projectFacts`,
  `projectDetails`, `projectList`); the other layouts keep the pages above;
- a project's conversation shows "Nimbus ›" before its title in the header, a
  click back to the project's page (D-20261216-057);
- with one conversation (threads off), a project's conversation is its own: the
  thread carries `inProject`, so `shared/single-stream.ts` never counts it as a
  segment (routine reports, peers and AI clients never land there) and
  `openBotThread` opens it on its own (D-20261216-058 B); with the switch off it
  is reached only in thread mode or by turning the switch back on.

What the turn receives and where it starts: `docs/bot-workspace.md` (the
`project` and `project-files` parts) and `docs/code/computers.md`.

## Cards a bot writes: one question per control (#4490, 2026-11-16)

- `shared/card-rules.ts` reads every card a bot asks: ask_choice (`shared/options-card.ts`
  `askChoiceRefusal`, applied to the bot's own call only in `server/routes/internal-memory.ts`
  through `server/approvals/card-refusal-turns.ts`; a card the server writes itself is never
  refused) and every engine's own question tool (`nativeChoiceMismatch` in
  `server/runtime-events/request-opened-present.ts`). A card that breaks a rule is refused,
  nothing is drawn, and the bot reads `Card refused (rule ...)` with how to ask again and an
  example call; it asks again in the same turn. An engine's own question is answered with that
  text (a set: its first question), never answered for the person under Full access. One
  refusal per turn: the next bad card of the same turn, or one that cannot be sent back to its
  engine, is shown as asked. An optional row left empty answers `(left empty)`.
- Exact checks: the lengths in `CARD_LIMITS` (a single question 1500 characters, a form's
  context 500, a row 240) and the shape of a form or a checklist (kinds, 2-8 options for a
  choice, none for the other kinds, 2-20 items, 1-3 actions). Heuristics: question marks that
  end a sentence outside quoted text (3 in one text, 2 in a row, or 2 listed lines ending with
  one that are not the card's own choices), "for each ... say" over 3 items or more, 3 listed
  lines with words that ask the person to pick (an imperative, "all checked", "which ones",
  "Post selected"; never "I checked" or "the selected backup"), a quoted answer to give or two
  short "X Y sends ..." actions of two words or more that are not controls on the card.
  `shared/card-rules.fixtures.ts` holds the probed good and bad inputs.
- ask_choice takes `questions` (a form: a row per thing to decide, `kind` choice, multi, yes_no,
  duration, time, date, number, text or long_text) or `items` with `actions` (a checklist). Both
  are always raised as a real question card (`raiseHarnessQuestion`, `askTitle` as its title)
  and are a decision, never answered for the person. The answer comes back per row
  (`Q: row` / `A: answer`; a duration as `N min`, yes / no as `yes` / `no`), a checklist adds
  `Q: Action` / `A: <button>`.
- `src/components/QuestionForm.tsx` draws them (from `QuestionCard` when `isFormCard`): title,
  one line of context, then (#4910) one question per step (a chip bar, a numbered answer list with
  an "Other, specify" row, Back / Next, a review, Submit) or the checklist's buttons; a follow-up
  row with `when: {question, option}` shows only under that answer (`followUpParent`,
  `formSteps`, `formRowsShown` in `shared/ask-question.ts`; an old card's optional text row after
  a choice row hangs under it, always shown, and a row its answer never asked is not sent); a
  long list scrolls inside the card; Esc folds the pinned card; the settled card shows each row's answer and the button
  pressed. Gallery `src/gallery/question-forms.html`, captures `scripts/capture/question-forms.mjs`; the wizard: `src/gallery/pinned-card.html?case=form-wizard` (and `form-wizard-old`), captures `scripts/capture/question-wizard.mjs`.
  iOS FormCard wizard captures (#5608): `-store-preview -form-cards-preview -form-cards-wizard-step 0`.
  The index is 0-based (`1` is the second step). With no `-form-cards-until`, the chat opens on `f-kinds`,
  one step, not the stacked form and not the roster. `-open-first` still opens the first bot and waits
  until the roster has one. A checklist stays stacked. Another card: add `-form-cards-until <id> -form-cards-alone`.
- The two cards the owner was shown are rebuilt in `shared/card-rules.fixtures.ts` (invented words).

## Background threads stay out of thread mode (#2015, 2026-11-05)

`shared/background-threads.ts` (vectors in `background-threads.vectors.json`,
same cases in CompanionCore `BotTask.isBackground`) is the one rule: routine
runs, results threads, hand-offs (`work`/`pair`), threads a bot opened and
AI-client conversations (`agent`, #291 `hidden`) are background, unless a
person wrote there (`WireTask.personWrote`, from `askedAt`; never for
`agent`). Background threads never show in the bot's one conversation
(unified chat: see "One conversation: THE rule"; the owner's rule of 2026-11-05, #2098). `server/threads/background-sweep.ts` archives finished idle background
threads at start and every 10 min (`SAGAX_BACKGROUND_ARCHIVE_IDLE_MIN`, 30):
never deleted, never one a person wrote in, at work, held, pinned,
confidential or on screen; `autoArchived` marks it and a person's write
restores it. A direct work thread closes once answered, whatever the answer;
an AI client's conversation is archived once await_turn collects its reply.
Scenario: `server/threads/background-sweep.test.ts`. Captures:
`scripts/capture/background-threads.mjs`.

## Traces between bots in a bot's chat (#3581, 2026-11-11)

Every trace between bots is the one quiet names line (`NamesLine` in
`src/components/BotNamesLine.tsx`), in both directions, never the quoted
request: "Asked [faces]" / "Messaged [faces]" for what this bot sent (a
`send_to_bot` receipt joins the Messaged line, `messagedChip`; its state is
the line's tail only when it failed or waits on the person), and "Asked by",
"Message from", "Answer from" for what came in (`src/lib/incoming-line.ts`,
drawn by `IncomingLine` in `src/components/HandoffRow.tsx`): a received
hand-off, a surfaced notice, an answer whose receipt is above the page, and
every stored copy of a background reply from a teammate or an AI client
(`relayVia` `teammate` or `mcp`, written before or after the change; the
server still writes the AI client's copy in the shape the released apps
draw). A run folds into one line, one name per party and "N requests" when
there are more requests than names; a name opens that party's exchanges of
the line, newest first, in the bot-to-bot sheet (a stored copy's request and
reply; a thread's live transcript, one at a time). Two or more teammates'
replies relayed for one request are one step row each (`relayedFrom`), one
stays the bubble. Every card of a chat has the approval card's width.
Quiet mode has no screen left. Tests: `src/lib/incoming-line.test.ts`,
`src/components/ChatView.ask-line.test.ts`,
`src/components/HandoffRow.incoming.dom.test.ts`,
`src/components/chat-rows.guard.test.ts`.

## A result that needs the person reaches the person (2026-11-05, #2014)

A bot's turn that ends outside the person's own conversation with it (a
hand-off, a thread another bot opened, a one-way notice, a routine run's
task after its run ended) and carries a structured signal for the person
(`shared/person-attention.ts`: a `[HUMAIN]`/`[HUMAN]`/`[NEEDS_HUMAN]` item
line, a `needs_human` array in a JSON block, `NEEDS INPUT:`, `RUN_STATUS:
failed|partial`) posts ONE card into the person's conversation with that bot
(`server/turns/person-attention-relay.ts`, called from index.ts
turn.completed): `WireMessage.attention` on a text row, its items with
`Open ticket` (ConnectWise link from `SAGAX_CW_SITE` or the thread's own
CW cards), `Open run` (the run in the bot's one conversation, never a
side panel); the conversation turns unread and a
`needs-you` notification rings (desktop and phone). Never guessed from
words, never in the person's own conversation, once per source message.
A routine run that is still active reports through its own card instead:
`routineReportOutcome` is never quiet with such items, `routineRunReportable`
posts them whatever `postResults` says, and the routine.run row carries
`attention` (RoutineRunCard draws the items). One result, one card, one ring: a run
whose card is already in the chat takes the items on that card (a late
resume included, `onRunCard`), never a second card; the standalone card is
only for a result that reached no card there (a hand-off, another bot's
thread). A routine run's task resumed
after the run ended puts the bot's answer onto the run's own card
(`mirrorLateRunReply` patches the routine.run row, `Message.lateRunReplyOf`
keeps it once), or posts it as any routine result when the run has no card
in the chat (#3581). Desktop
`src/components/AttentionCard.tsx`, iOS `AttentionCardView.swift`.
A failed tool call always carries words: the Claude driver reads
`tool_use_result` when the content block is empty, else `emptyFailureNote`;
the Perspicax relay fills an empty `isError` result from `structuredContent`
or a sentence (`withFailureWords`). Tests: `shared/person-attention.test.ts`,
`server/turns/person-attention-relay.test.ts`,
`server/person-attention.e2e.test.ts`,
`server/drivers/claude/stream-content.test.ts`. Captures
`node scripts/capture/needs-you-card.mjs`.

## Attachments delivered by a bot

`attach_file` updates its own text message as the authorized source is
copied into the chat attachment store. The text carries the filename and
state for clients that read only the message. The desktop and phone reuse
the conversation's gallery for the completed file. A transient copy error
can be retried by the person who started that turn while the same turn
capability remains live. The client supplies the message ID. The server
reuses the original source checks for that file.

## Native resumable attachments (2026-10-31)

The iOS composer and Share extension use `CompanionCore/AttachmentUpload.swift`
against the existing authenticated `phase=status|chunk|commit|cancel` routes.
Keep each attachment UUID through retry, validate durable offsets and receipts,
and send cleanup from an independent Task with the original connection. The
server decides whether a committed file is still referenced. Native drafts and
upload states live in `Session`, keyed by connection/thread; pending or failed
chips hold Send, and removal also forgets an obsolete failed-send retry.
`AttachmentTransferJournal.swift` persists protected files, draft text,
offsets, receipts and accepted send envelopes. App Group shares hand off via
`AppShared/SagaxSharedTransfers.swift`; the containing app resumes on foreground.
Use a cross-process lease and cancellation tombstone. Replays preserve the
exact body, SendOptions and sendId, including reply/page/busy routing. Never
restore a total 90-second upload deadline or purge durable jobs with temporary
ShareInbox copies. Picker files are app-owned protected copies. Two
transfers each read at most 4 MiB. Preserve 32 items, the 200 MiB image aggregate,
32/90 MiB shared/solo images, 250 MiB ordinary files and 1 GiB videos.
Transient failures (network, 408/409/425/429, 5xx) retry in place after
1/3/8 s, re-reading the durable offset; local file changes and definitive
4xx refusals do not. A refused outbox delivery is removed (server cancel
sent, composer draft kept) rather than replayed. `SagaxTransferActivity`
holds an expiring-activity assertion (app and extension) while a transfer
runs; past it, the journal resumes on foreground or reconnect.
Quick Look uses message-scoped URLSession disk downloads; automatic thumbnails
keep their separate buffered ceiling. Tests: `AttachmentUploadTests`,
`MessageAttachmentsTests`, `ShareClientTests`, `DemoFilesTests`. Evidence and
physical limits: `docs/plans/grok-convergence-media-evidence.md` (iOS section).

## A reply shows as it is written (2026-10-29)

Settings > Appearance > Conversation > "Show replies as they are written"
(`sagax.streamReplies.v1`, "on" | "off", absent is on; a person's preference
for all their bots, synced through `shared/user-preferences.ts`; a bot sets
it with `sagax_settings` `appearance.streamReplies`, no new tool). The
engines already streamed (Claude Code `--include-partial-messages`, Codex,
Pi, ACP, OpenAI chat and Responses) and the server already sent every
`content.delta` (bus merge 50 ms, `runtime` frame); the desktop and web
stopped at the render: the store buffered the text per frame and nothing
drew it. Now `LiveReply` (`src/components/LiveReply.tsx`, in `ChatView` and
`GroupView` above `TurnPresence`) draws the thread's in-flight text in a bot
bubble: only it re-renders per frame; the Markdown is cut into finished
blocks and the growing one (`src/lib/live-markdown-blocks.ts`), each block
its own memoized `ChatMarkdown`, so a token parses only the last block; an
open fence renders as code. The bottom follow (`useBottomFollowResize`)
keeps up through the transcript's resize. The settled message replaces it
in the same commit, without the pop-in (`liveShown`); `TurnPresence` hides
while the words are on screen. Off: nothing drawn, the reply comes whole.
A reply with a table or a chart keeps its blocks to the reading width
(`keepsReadingWidth`, `.chat-wide`, 704 px) from the first one drawn, so nothing
narrows or moves when a table follows or when the reply is done; measured by
`scripts/testing/chat-block-widths-ui.e2e.test.ts` (#10845).
iOS already drew it (`ChatLiveTail`); it now follows the same key
(`SidebarPrefs.streamReplies`, Appearance and desktop settings). Tests:
`src/components/LiveReply.dom.test.ts`, `src/lib/live-markdown-blocks.test.ts`,
`server/streaming-reply.e2e.test.ts` (fake CLI deltas end to end),
`PersonPreferencesTests`. Captures `node scripts/capture/live-reply.mjs`.

Writing in progress (D-20261209-004). A bot producing a real piece of writing
(a document, an article, an email draft) may declare its phases with
`show_widget {type:"Card",presentation:"writing",phases:[{label,state}]}`
(`shared/writing-phases.ts`). Nothing is stored: the server
(`server/widgets/writing-phases.ts`) stamps when it first saw a phase active
and done and sends a live `writing.phases` runtime event; the store
(`src/lib/writing-live.ts`) keeps it until `turn.started` or `turn.completed`,
and `LiveReply` draws `LiveWritingPhases` at the top of its bubble: the bot's
phases, a duration only for a phase seen from start to end, the time the active
phase has run on this page, and the words received. No bar, no percentage, no
phase guessed from a silence or a length: a reply that declares nothing keeps
the plain bubble, and Stop is the working line's, as before. Clients that do
not know the event (iPhone, iPad, older web) show the plain live bubble. Tests:
`shared/writing-phases.test.ts`, `server/widgets/writing-phases.test.ts`,
`src/components/LiveReply.writing.dom.test.ts`,
`src/state/store/fold-live-frame.writing.dom.test.ts`. Captures:
`node scripts/capture/live-reply.mjs` (`?shot=writing`).

## A reply is never an error (2026-10-29)

A bot's reply always reads as a reply, its Markdown whole. Claude Code can
flag a turn as an error after it answered in full; its `result` then holds
the reply. The driver keeps that reply as the answer (`resultRepeatsReply`,
`server/drivers/claude.ts`): the turn completes and the flag goes to the
Events lens as a `runtime.notice`, never to `claudeResultError` as a cause.
Rows stored before that ("error: <the reply>", or a requester's account that
starts with it) are not drawn: `repeatedFailureIds` (`shared/failure-dedup.ts`,
iOS `FailureDedup`) leaves out a failed row whose cause only repeats a bot
reply of the thread (`failedTurnRepeatsReply`). The red card stays for a real
failure without a reply. A usage limit in its plural words ("You have reached
your usage limits") reads as one (`USAGE_LIMIT`), so the limit failover takes
the turn instead of a raw "HTTP 400" card. Gallery
`src/gallery/reply-flagged-error.html`, captures
`node scripts/capture/reply-flagged-error.mjs`.

## The task sheet, redone (2026-10-29)

The window that opens on a sub-agent, a parallel task or a run
(`ActivityDetailModal`, `ActivityDetailPane`) reads top down: the head, what
waits on the person, then the body. Its pieces are reusable components
under `src/components/task/`, each pure (props in, no fetching), so the
routine run detail and any other sheet of work draw from the same ones.

- `TaskStatusHeader`: the bot's pill (mascot, name), the title, one line in
  plain words (`taskStatusWords`): "Working · Reading clients.csv · 4m so
  far", "Waiting for your approval", "Finished · in 12m". The step is
  named by the working line's table (`currentTaskStep`,
  `shared/working-step.ts`; the plain step name when the table only knows
  "a tool"). Stop and Open conversation sit at the right of the head.
- `WaitingOnYou`: an approval or a question the task, or one of its
  sub-agents, waits on, with its answers: the conversation's own cards
  (`PendingApprovalBox`, `OptionCard`), read off the waiting threads by
  `useWaitingCards` (`src/lib/use-waiting-cards.ts`, `waitingSources`).
  A run that waits without a readable card shows what it asks and opens
  its conversation. Never more than half the sheet; it scrolls on its own.
- `ActivityStepGroups` over `groupActivitySteps`
  (`src/lib/activity-step-groups.ts`): the same step repeated back to back
  reads once with a count ("×12"), a running step, a sub-agent's step or a
  failure never merges in, the place a step ran is marked once and then
  only when it changes, one disclosure per group with every call inside.
  Rows are the chat's `StepRow`: no dot per row, shimmer while it runs,
  the danger tone only on a failure.
- `SubagentList` (`sortSubagents`): mascot, title, state and step, time;
  the waiting one first and marked.
- `TaskFacts` (`taskFacts`): started, ended, duration, started by, bot,
  engine, paid with and the files touched, folded under Details; closed, it
  names who started it and the engine. Nothing of the old facts card is gone.
- `TaskComposer`: the message into a running task, drawn like the chat's
  composer, at the bottom of the summary column.
- Gallery `src/gallery/task-sheet.html` (a long run of the same action, a
  question, four sub-agents of which one waits on an approval); captures
  `node scripts/capture/task-sheet.mjs` (desktop and narrow, light and
  dark). iOS: `BotActivityDetailView` follows the same order (head with
  Stop and Open conversation, "Waiting on you", sub-agents sorted by
  `BotActivitySubagents`, steps grouped by `BotActivityStepGroup`, facts
  folded under Details, the steer box last), both in CompanionCore.

## The working line names the step (2026-10-29)

While a tool call runs, the line under the transcript names the step in
plain words: "Reading your email", "Opening Chrome", "Searching the web",
"Running scrape.py", "Writing a file". Once the step has been quiet for a
minute it adds "last output 2 min ago". Nothing was taken off the line: the
mascot, the dots and the elapsed time stay, and between calls it still reads
Thinking.

- One table, `shared/working-step.ts` (`workingStepFor`), maps a call to a
  key and a short detail, whatever the engine: Claude Code's `Bash` with its
  command, Codex's command line as the name, an ACP agent's own title, an
  OpenAI-compatible function with JSON arguments, MCP mail, calendar, Teams,
  browser, computer and file tools. Same key, same words on every engine.
- The detail is only a file name, an app, a web host or a program (`python
  scrape.py --key x` gives `scrape.py`), never arguments, queries or paths.
  `server/working-step.ts` runs it through the redaction; a detail the
  redaction touches is dropped.
- The server sets `tool.step` on the activity row at `item.started`
  (`server/index.ts`). Older clients ignore it. The desktop words it in
  `src/lib/working-step.ts` (`chat.step.*` in every locale) through
  `liveActivityPhrases`, so the sidebar's working label follows; the phone
  in `ios/App/Features/Chat/WorkingStepText.swift` (String Catalog) from
  `WorkingStepLine.current` in CompanionCore.
- The quiet time counts from the step's row (`currentWorkingStep(...).since`):
  any later output would be a newer row or streaming text, which takes the
  line over.
- End to end: `server/working-step.e2e.test.ts` (fake engine holds a call,
  the event stream carries the step, the turn ends and the line names
  nothing). Captures: `node scripts/capture/working-step.mjs`.
- Stop (D-20261204-015, #6316): the chat bar has no Stop. `TurnPresence`
  draws `TurnStopButton` after the timer while the line thinks, and the row
  takes the pointer (`group/turn pointer-events-auto`, the dock lets none
  through). It shows on hover or keyboard focus, always under `touch:`.
  While the reply streams as its bubble (`LiveReply`), the line steps aside
  and a row with only the Stop (`data-turn-stop-only`) stays where the line
  was, the whole band revealing it, so the turn can be stopped until it
  ends, as the bar's circle allowed; the phone draws the Stop under the
  streaming bubble. It
  sends `interruptTurnAction` (`Composer.tsx-parts/useComposerQueue.ts`), the
  composer's own interrupt that Escape and a typed "stop" use: the bot chat
  (`ChatViewShell`), a room (`GroupRoomTranscriptPane`) and a page's docked
  bar (`PageBotStatus`). The coding chat keeps its one Stop in its header. The
  phone draws `SmallStopGlyph` beside `ChatLiveTail`'s working line at all
  times (`ChatView.workingLineStop`, the + sheet's Interrupt request).
  Captures: `node scripts/capture/chat-bar-stop.mjs --out <dir>`.

## Split view: several conversations in one window (#1504, 2026-10-28)

- `src/lib/split-view.ts` (layout tree, pure edits, stored copy) and
  `src/components/SplitWorkspace.tsx` (rendering, drop marker, handles).
  App.tsx wraps the main view in `SplitWorkspace`; not split, it renders
  the main view alone. The tree's leaves are sections; one is always the
  main chat (`MAIN_LEAF_ID`, driven by the sidebar selection, never closes).
  A split lays its children in a row or a column with shares (`sizes`).
- Making a section: drag a bot, a group or a thread row of the sidebar
  (payload `application/x-sagax-split`, every row is draggable now) onto
  the conversation area. Near the window's edge (36 px): a section along
  that whole edge. Near a section's edge: a section beside that one. A
  section's middle: it shows the dragged one instead (the main chat's
  middle opens it there). Or Split right / Split down in the "..." menu
  (`ExportTranscriptMenu` `onSplit`): the conversation beside the main chat.
- A bot section is `ChatView` with `side`, a group section `GroupView`
  with `pane` (own header, no calls, no ⌘F, no window banners, no group
  panel), each over its own copy of the thread (`useSideTranscript`), with
  its own composer. Without a threadId it follows the conversation's open
  thread; a thread row (or Split with threads shown) pins one. On screen in
  a section marks it read; the main selection is untouched. Header: Open in
  the main conversation, Close. The handle between two sections resizes
  them (pointer or arrow keys, at least 12 % each).
- The layout is this device's (`sagax.splitView.layout.v1`, try/catch, a
  damaged copy opens whole), not a synced preference: it depends on the
  screen. Below md only the main chat shows; the layout stays.
- Every section's header, a bot's and a group's, is the main chat's
  `BotHeaderPill` (mascot or member faces, name, chevron; ChatView or
  GroupView builds it, `SideChat.header` takes it, `SideChat.panel` drives
  it), centered at the top of the section as in a normal chat; Open in main
  and Close stay in the corner. Its click opens that bot's panel (Activity,
  Library) or that group's panel with `toggleSettings` `owner:
  { leafId, botId }` or `{ leafId, groupId }` (`AppState.panelOwner`): the
  main selection does not move. The panel always opens at the window's
  right edge, wherever the section sits: App.tsx draws the bot's
  (`useBotPanelBot`), a group section's GroupView portals its GroupPanel
  into App's `[data-split-panel-slot]`, past the content frame. One panel
  at a time: the slot is shared, so a section's pill takes it from the main
  chat's and the other sections' (their pills read closed), the main pill
  (`owner: null`) takes it back, a link naming a bot other than the owner
  gives it back to the main chat, a link without a bot (from inside the
  panel) stays with the owner. Closing the panel clears the owner (the
  `reducer` wrapper); closing the section or showing another conversation
  in it closes its panel (SplitWorkspace effect).
- Tests: `src/lib/split-view.test.ts`, `SplitWorkspace.test.ts`,
  `SplitWorkspace.panel.dom.test.ts` (pill centered in every bot and group
  section, panel at the right edge, one panel), `src/state/panel-owner.reducer.test.ts`,
  `ExportTranscriptMenu.test.ts`, `GroupView.test.ts` (pane case).
  Captures: `docs/screenshots/split-view/` (pill and panel:
  `scripts/testing/capture-split-panel.ts`).

## An AI client talks to a bot as another agent (2026-10-29)

A person's AI client over MCP (`send_prompt`, `sagax_send` through
Perspicax) is not the person typing: its turns go to its own conversation
with the bot, drawn like a bot-to-bot one ("<client> ⇆ <bot>", neutral
icon), never into the person's chat, and nothing in it notifies them
(push, watch, banner, sound, red dot) except an approval or a question,
which reaches every device, phones and watches included (#1984,
2026-11-04). One rule, one place: `shared/agent-conversation.ts`
(opener `{ kind: "agent", botId: "agent:<slug>", name }`, the notification
rule); `agentConversationFor` in server/index.ts opens or reuses it per bot,
person and client; the name is the `client_name` Perspicax signs into the
member assertion. The turn still runs as the person. Tests:
`shared/agent-conversation.test.ts`, `server/org/org-member-api.e2e.test.ts`
(M1, M6, M7), `src/components/BotConversations.sheet.test.ts`, iOS
`BotConversationsTests`.

## Shopping cards, order tracking, subscription templates (2026-10-29)

Decision (reference app 0.78 parity, the maintainer): the bot shows products as cards,
follows the order to the door, and offers subscription templates. The
person's Primary Bot does everything on request, payments included; the
bot's approval level is the only barrier (no "a human must click" case).

- Widgets (`shared/widget.ts`): `Carousel` (1 to 8 `Product`, in stock
  first, stable) and `Product` {title, src, price, compareAtPrice,
  currency, store (or seller), rating, reviews, badges (3), inStock, url,
  delivery, buyLabel, buyAction}. The parser writes a Product's children
  itself (whatever the bot put there is replaced): its `Image`, a primary
  `Button` Buy now (`buy_now` with title, price, currency, store, url; off
  when out of stock) and View (`open_url`, on the device). A product's
  buttons are always named after it ("Buy now: <title>"), here and in iOS
  `ChatWidgetRules.actions`. Renderers: desktop
  `src/components/widget/WidgetProduct.tsx`, iOS
  `ios/App/Features/Chat/Widget/ChatWidgetProduct.swift`; an older client
  draws the picture and the buttons. `show_widget` describes them; a press
  arrives as the person's message and the bot then opens the page and calls
  `request_purchase`. Sample `shopping` (`shared/widget-samples.ts`, phone
  fixtures regenerated by `scripts/gen-widget-fixtures.ts`).
- Full approves a purchase at once (`fillResolverFor` option `autoApprove`,
  wired in the browser route from `approvalModeForTurn`): the card shows
  "Allowed" via "Full access". Below Full the card asks as before. A
  person whose security key guards purchases (`purchase.allow`) keeps the
  card: the key is physical.
- Order tracking (`shared/order-tracking.ts`): `record_purchase` takes
  `tracking` and starts every non-flight order at `ordered`;
  `update_order_tracking` (browser tool beside it) moves it (ordered,
  shipped, in_transit, out_for_delivery, delivered, exception; carrier,
  number, url, eta, note), by order number among the bot's orders for this
  person or the latest of the conversation. The purchase card (its own
  conversation) draws four steps (`OrderTrackingView`, desktop and iOS).
  As the bot declared it, never read by Sagax from a page.
- Follow-up (`server/order-follow-ups.ts`, `order-follow-ups.json`, 0600):
  the routine `record_purchase` starts. Every 10 min the due orders wake
  the bot in the purchase's conversation (`outbound.orderFollowUp`); its
  `update_order_tracking` sets the next check (`check_again_hours`, 24 by
  default, 1 to 168); unanswered, it asks again a day later; delivered, or
  30 days after the order, it stops.
- Subscription templates: role `subscriptions` (`src/lib/bot-roles.ts`,
  `shared/bot-wizard.ts` kit, iOS `WizardRole.subscriptions`,
  `NewBotOptions`) with three routines: `trial-watch` (a free trial
  cancelled before it bills, daily), `unused-subscriptions` (weekly) and
  `renewal-prices` (weekly). The bot cancels once the person says so.
- Tests: `shared/widget.test.ts` (products), `shared/order-tracking.test.ts`,
  `server/order-follow-ups.test.ts`, `business/server/outbound/credential-vault.orders.test.ts`,
  iOS `ChatWidgetTests` (fixtures). Gallery: `src/gallery/chat-widgets.html?only=shopping`,
  `src/gallery/outbound-cards.html?only=purchase`.

## The person can always write (2026-10-29)

The composer's box is never disabled by a pending approval: the card waits
in the chat (PendingApprovalBox), the placeholder says it stays open, and a
message sent past it goes out as any message to a working bot (steered in at
the turn's next safe point, routed or queued by the server, never a 409).
The one lock left is a thread's page on its way after a switch
(`Bot.awaitingThreadSnapshot`), bounded to `SNAPSHOT_LOCK_MAX_MS` (8 s) by
`useBoundedLock` (src/lib/composer-lock.ts): a page that never lands (a
server restart, a dropped fetch) gives the box back by itself. The other
states only refuse the send and keep the draft: a certain "no" from the
server (shared/send-state.ts, one line with the one thing to do, asked again
every 15 s and on focus; never with Auto), an attachment still uploading, a
dictation in progress. Tests: `src/components/Composer.approvalOpen.test.ts`,
`src/lib/composer-lock.test.ts`.

## Widgets check themselves before they show (2026-10-19)

Decision: "Le bot doit être capable de se contre-valider et de l'ajuster
dynamiquement quand il le construit." A bot passes the HTML of a ```widget
fence to `check_widget` (`server/drivers/agents-widget-tools.ts`) before it
shows it; the system prompt says so (`WIDGET_SELF_CHECK_PROMPT`).

- `server/widgets/widget-check.ts` renders the chat's own document
  (`buildWidgetDocument`, iframe sandboxed to allow-scripts) at 720 and 360
  px, light and dark, and `server/widgets/widget-check-audit.ts` reports: JS errors,
  horizontal scroll, overflow, clipped, overlapping or crushed text, hidden or
  covered controls, contrast below 3:1, targets under 24 px with a neighbour
  (or under 12 px). The bot gets the list plus a small JPEG as the tool result.
- Three checks per turn (thread + generation); a fourth is refused without a
  render, and the same HTML again costs nothing. After the third failure the
  bot shows its best version in a ```widget-imperfect fence; the chat draws it
  with a discreet "Affichage imparfait".
- One warm headless Chrome over a CDP pipe (no port, no window), closed after
  3 idle minutes, never started while `memoryWatch` is high or critical (#804),
  OOM score 900, 20 s deadline per check, at most 4 checks waiting. No
  network at all (closed proxy, loopback included, plus Fetch interception):
  a widget that navigates its frame away is reported, never audited. Chrome: `SAGAX_WIDGET_CHECK_CHROME` (`off` disables), then
  `AGENT_BROWSER_EXECUTABLE_PATH`, the desktop bundle, a Playwright headless
  shell. Never the person's browser. No Chrome: the tool says "unavailable".
- Tests: `server/widgets/widget-check.test.ts` (fixtures in
  `server/testing/widget-check-fixtures/`, broken ones must fail, healthy ones
  must pass with no defect).

## AI clients' conversations are hidden; reading clears everywhere (2026-10-11, #291)

- An AI client writing through the member API (Pulsatrix `sagax_send`,
  any actor but the Sagax console) uses its own **hidden** conversation
  with the bot (`task.hidden`, `server/org/org-member-routes.ts`): never in the
  person's sidebar, previews, typing dots, unread, badge or notifications,
  and it never moves their selected conversation. It stays reachable from
  the bot's Activity panel and links. The server drops hidden tasks from
  every bot projection unless that thread is the one selected
  (`listedTasks`, `shownBotActivity`, `notify()`), so older clients benefit
  without a rebuild; web and iOS filter too (`taskHiddenFromSidebar`,
  `BotTask.isHiddenFromPerson`). Earlier `newThread` conversations from the
  admin activity log were hidden once at startup (`hideEarlierAgentThreads`,
  marker `agent-threads-hidden.v1`). A card waiting in a hidden
  conversation is answered by the AI client (`sagax_approve`), not shown
  to the person.
- What a ping costs (measured by `server/ai-client-turn-context.e2e.test.ts`,
  `AI_CLIENT_CONTEXT_REPORT=<file>` writes the figures): the engine reads a
  conversation's whole history again every turn, plus the system prompt and
  tool schemas. `send_prompt` from a person's AI client therefore opens a
  fresh hidden conversation by default (about 5 100 tokens instead of 9 300
  after a few jobs); it continues one only when the caller passes
  `thread_id` (one of its own). Bots calling `send_prompt` keep one
  conversation per pair, and a confined turn's requests one of their own
  (`server/index-leaves/botRequestConversation.ts`). `sagax_send` continues the hidden thread unless
  `newThread: true`, and honours a `threadId` as given: the one `sagax_bots`
  lists is the person's own visible conversation.
- A conversation that buzzed the phones and is then read anywhere sends
  each phone one silent `read` push; the phone withdraws its banner and
  recounts the badge, and withdraws settled bot banners whenever its unread
  count drops (`docs/ios-push.md`).

## Chat parity leftovers (2026-10-21)

- A visualization (`ArtifactFrame`) says when a script fails and when it
  has not reported a size within 10 seconds. Full screen opens that frame
  over the app. Widgets still appear only when the person asks (#876).
- Cancel reply removes a message that is still only on screen. Once the
  POST has started, the chat says it is already being sent.
- An archived thread shows "Showing saved messages" until dismissed.
- Email drafts can be turned off per bot (`emailDrafts: false`, Permissions).
  The prompt drops the email fence and `POST /email-drafts` answers 409
  `email_drafts_off`. A draft card says who it was created for.
- A goal card in a room with more than one goal says "Goal n of total",
  lists the earlier goals, and can show the full goal text. Its steps come
  from started member turns and the coordinator's standing plan. A measured
  duration covers one started turn through its return. The active card's Stop
  carries the goal run ID through the room interrupt. The message text keeps
  the step list for clients without the card.
- Always allow on a send card (email draft, a plain message send, or
  ask_bot / delegate_bot) adds that recipient to the bot's allowed list.
  It does not replace the Permissions list screen.

## Composer: one bar in Simple and Advanced (2026-10-08)

the decision: the chat bar is the same in both modes, and it is the
Advanced one. `src/components/Composer.tsx` reads no interface mode. Keep
these rules, covered by `src/components/ChatView.controls.test.ts` ("renders
the same composer row in Simple and Advanced mode"),
`src/components/ApprovalModeSelector.simple.test.ts` and
`src/components/ModelPicker.simple.test.ts`:

- One row: the + menu, the message field, voice and send. The + menu holds
  attach, teach, voice note, the modes, then this conversation's rows: Model
  (the model in use, effort included, at the row's end), the approval level
  and its full menu (a warning sign for Full access, the command allowlist
  for an owner or admin). No "where the bot works" chip, no model chip and
  no emoji button in the bar (2026-10-18); no approval chip or cards in
  Simple.
- The slash menu lists the same commands in both modes.
- Guards stay where they are, whatever the mode: the Full access and local
  Auto warnings, the packaged-desktop rule for Full and Custom, the
  organization's Full access switch.
- Simple still hides settings sections, bot panel sections and the model
  picker's engine controls (`src/lib/interface-visibility.ts`,
  `ModelPicker.tsx`). Bot settings in Simple keep the two stacked approval
  choices (`ApprovalModeSelector` with `wide`).

The Message bar choice in Appearance > Conversation (Compact and
Expanded) is shared by Pulsatrix, Studio and Atelier; in the Expanded
bar the controls sit below the field.

## Coding chat: a coding task opens where the chat is (2026-11-03)

Decision (maintainer): a row of Details > Coding no longer opens the task sheet in the
side panel. It opens as a chat over the chat column (`AppState.codingChat`,
actions `openCodingChat` / `closeCodingChat`, drawn by ChatView like
`routineRunSheet`; a routine run, another bot or a closing panel closes it),
the same family as the routine run sheet, drawn for development
(`src/components/coding/CodingChat.tsx`, pure reading in
`src/lib/coding-chat.ts`, UX in `docs/design/ux-reference-grokbot-cursor.md`
2.24). Source: the task's own thread (`useSideTranscript`: the messages'
`tool.input` / `tool.output` previews) and its activity entry (polled every
3 s while it runs, and 30 s after a follow-up; a reload keeps the screen).
A task without a readable thread (a cloud agent, a private run) shows the
entry's steps. Commands are terminal blocks with test counts (vitest, jest,
pytest, cargo, go, node:test, mocha); Edit / MultiEdit / Write, apply_patch
and Codex file changes are diffs per file (`git diff` output too); reads are
file chips. A file edit's arguments keep up to `EDIT_PREVIEW_MAX` (24,000)
characters (`inputPreviewMax`, server/tools/tool-summary.ts) so a modest
edit is not cut in half. Paths read relative to the task's folder, else as
their last two segments; UUIDs are masked. Continue posts to
`/api/bots/:id/messages` with the task's `threadId` (`busyMode: "steer"`
while it runs). Launched coding agents and the history deep link open it
too; routine runs and sub-agents keep their own sheets. Tests:
`src/lib/coding-chat.test.ts`, `src/components/coding/CodingChat.dom.test.ts`,
`ActivitySection.coding.dom.test.ts`. Captures: `node
scripts/capture/coding-chat.mjs` (gallery `src/gallery/coding-chat.html`).

## Parallel tasks (sending while the bot works, 2026-10-02)

A message sent to a busy 1:1 conversation carries `busyMode`
(`shared/parallel-tasks.ts`): `steer` joins the running turn (live steer or
the queue), `after` waits in the queue, `parallel` runs it as its own task.
A send that names no mode joins the running turn (the API, relays, older
builds). Since 2026-10-18 nobody is asked (the bot orchestrates); see
"Busy sends: the bot routes them" below.

On a call (#4216), a whole spoken line is routed by `callBusyMode`
(`server/busy-routing.ts`): a new request starts beside the running work as
a parallel task (its own request row, task card and result, outside the
call card), a correction or follow-up steers (the typed-send steer hints
except "also", plus short lines that narrow the running request or point
back at it: "only the urgent ones", "make it shorter"), a request that
needs the running result waits; past the bot's parallel limit it waits too
(the receipt carries `reason: "capacity"`) and the call says so. Typed
messages keep their own routing; a typed line could opt in by sending
`busyMode: "parallel"`, which the route already takes.

## Busy sends: the bot routes them (2026-10-18)

Decision: "Le message est livré au bot tout de suite et le bot (orchestrateur)
décide." No chooser any more, desktop or iOS (`BusySendChooser` and the
iOS `BusySendChooserView` are gone, so are the personal `sagax.busySend.v1`
default and the bot editor's busy-send row; `busySend` is still stored,
exported and read by older builds, no client reads it). Rules, covered by
`server/busy-routing.test.ts`, `server/busy-routing.e2e.test.ts`,
`src/components/Composer.busySend.test.ts`,
`server/drivers/agents-catalog-route-message.test.ts` and the iOS
`ComposerSendTests`:

- The apps send `routeWhileBusy: true` (a field an older server ignores,
  so it steers as before) when the 1:1 conversation is busy and not on a
  call; `busyMode: "auto"` means the same. The server reads it as
  `BusySendRequest` `auto`; guarded relays and voice calls stay `steer`;
  a thread that is itself a parallel task, a routine run or a room never
  routes (`autoRoutableThread`) and joins the running turn.
- Engine that steers live: the words are steered in behind a short note
  (`orchestratedSteerText`: "[Sent while you work · route <handle> ...]",
  the handle is the steer id). THREADS_PROMPT (`server/system-prompt.ts`)
  tells the bot: a precision or a correction, use it now; an independent
  request, `route_message` `parallel` (it becomes a parallel task, the
  person's row turned into its request line, no second row,
  `startParallelTask` `existingRequestId`, `parallelOf.routed`); a request
  that needs the current result or the same files or records,
  `route_message` `after` (the row stays, a queue item with
  `existingMessageId` starts the next turn on that row, no pending chip,
  and the bot says so in one line). `handoffs.routedAway` keeps a routed
  message from being offered again as unseen.
- `route_message` (agents MCP, `threads:route`, tier own, member scope
  conversation) is offered only in a person's 1:1 turn
  (`SAGAX_ROUTE_MESSAGES`, depth 0, `autoRoutableThread`); its internal
  route (`server/routes/route-message-internal.ts`) re-checks depth, the
  bot and the thread the words were steered into (`RoutableSteers`, in
  memory, 6 h), and is idempotent per handle.
- Engine that cannot steer, or a refused steer (images, a pending computer
  choice, someone else's words on an organization server): the server
  routes (`classifyWithoutSteer`): the rule (`classifyBusySend`: a short
  correction or a dependency or a file or record named by the running
  request too means `after`) decides what it is sure of, else the bot's
  tool-free model (`busyClassifyEngine`, same gates as a segment digest,
  6 s), else the queue (2026-11-01: was `parallel`; an engine with no
  one-shot model, Grok over ACP, gave the bot no say and every unsure line
  became a second session answering beside the running turn). Never an
  error, never a chooser. A turn being
  stopped keeps the words for the next turn, as before. Log lines start
  with `[busy-route]`.
- One line per resource: a parallel task may name the files or records it
  writes (`route_message` `resources`, `parallelOf.resources`); it waits
  while a pending task asked before it, or a running one, names the same
  key (`parallelResourceBlocked`, in `parallelBlocked` and at start), then
  the drain starts it. Worktrees already keep two tasks off the same files.
- Unchanged: approvals and security keys, confidential threads (a parallel
  task of a confidential conversation is confidential and its owner's), the
  per-person limit (`threads.maxParallelPerPerson`, default 3), Stop on each
  task, its card in the conversation.

- A parallel task is a thread of the same bot (`TaskRecord.parallelOf`,
  never a TASK_PATCH_FIELD): its own engine session, the conversation's
  model, approval level and owner (private threads), the asker's payer
  (trigger and speaker of the send). Its first prompt is a brief
  (`parallelBrief`): who asked, recent lines of the conversation as context,
  never another parallel request.
- Working folder: a worktree of the conversation's git repository on
  `sagax/parallel-<id>` (`prepareParallelWorkspace`, under
  `DATA_DIR/parallel-worktrees`); otherwise its own private task folder,
  reading the conversation's project folder only. Two turns never share a
  folder (the workspace resource refuses the second).
- The conversation shows the request line (`parallelTask.role: request`),
  a live card (`card`: state from the task's busy/activity, Stop, Open) and,
  when the first turn settles, the answer as a reply to the request
  (`result`, `settleParallelTask`, once: `reportedAt`). In the unified chat
  (#3581) the live card is one step row (`StepRow`, "Working in the
  background", the title, the elapsed time, Stop) and draws nothing once the
  task ended; the answer to the person's request is the whole bubble under
  its quote; the answer of a task the bot opened itself (no `replyToId`) is
  one step row with its first sentence (`reportBrief(text, "start")`) that
  unfolds to the whole answer. A coding job is the chat's compact card
  (`CodingJobCard` on `AskCard`), "Details" opening the coding chat. Later turns in the
  task's own thread stay there. Settling leaves the thread open:
  `closedBy` stays absent until `close_thread` or the person's own action.
- Limits: `threads.maxParallelPerPerson` (default 3) running per person per
  bot; more queue (`parallelTaskBlocked` in the drain), past twice the
  limit waiting a send answers 409 `parallel_limit`. The bot's thread limit
  still applies. A task of a task is refused (`parallel_nested`).
- Stop one: `POST /api/bots/:id/parallel/:threadId/stop` (client scope,
  thread.post), or Stop in its thread; either reads as stopped.
- Approvals stay in the task's thread and are answered there; the
  conversation's approval stepper lists them tagged with the task
  (`useParallelApprovals`, `Pending.threadId`), and its cancel stops that
  task only.
- The bot may fork itself: `start_thread` with `report_back: true` on itself.
- Org: `task.parallel_start` and `task.parallel_settle` in the admin
  activity log. Routines are unaffected (no busyMode).
- Activity lists a parallel task once (its own entry, `parallel: true`) and
  as a child of its conversation. The detail names steps in words
  (`src/lib/activity-steps.ts`, reusing the approval naming), keeps the raw
  id under Technical details, nests a Claude sub-agent's calls under its
  Agent step (`tool.parentItemId` from `parent_tool_use_id`) with its
  request and report, and a running task takes a message (steer). Claude's
  own sub-agents cannot be steered or stopped apart from their turn.

## Single stream when threads are off (2026-10-17)

With Show threads off, a bot is one continuous conversation; each topic runs
in its own engine context (`docs/single-stream-orchestration.md`). Rules,
none optional:

- A segment is a thread a person had with the bot (`shared/single-stream.ts`
  `isStreamSegment`): never a routine run, hidden AI-client conversation,
  confidential thread, bot-opened thread or parallel task. Segments are the
  threads themselves: nothing is copied, so switching threads on and off is
  the whole migration.
- The client's send says `singleStream` (`singleStreamTurnField`); the server
  marks the thread `streamSegment` (server-private) or clears it on `false`;
  `POST .../tasks { stream: true }` is "New topic". Never mark a non-segment;
  `makeTaskConfidential` drops the mark and `segmentDigest`;
  `makeThreadConfidential` forgets the engine sessions of the bot's other
  conversations that carried the topic (`carriedThreads`: the prompt's
  blocks, automatic recall, `session_search`, `session_read`,
  `recall_topic`) and starts the bot's next turn in each room fresh; a
  carrier busy at that moment is marked (`forgetSessionsAtNextTurn`) and its
  sessions are forgotten again when its next turn's setup starts (#4407).
- A person's turn in a marked segment gets the "Earlier topics" block
  (volatile section `stream`, at most 6,000 chars, newest 8 with digests)
  and `recall_topic` (`SAGAX_SINGLE_STREAM`, permission `topics:recall`).
  Candidates always go through `streamCandidates` (privateRecallFilter, Cloud
  home owner filter); a new path that reads segments must use it too.
- Digests are extractive and free by default; the bot's `generateText`
  writes at most one model digest per stream turn, in the background, and
  one when a new topic starts. Both are redacted.
- Desktop (`src/lib/single-stream.ts`, `ChatView` `StreamEarlierTopics`):
  the bot opens at its newest segment (`botOpensTo`); earlier topics sit
  folded behind one "Earlier topics" line once the live one is read back to
  its start (since 2026-10-18, section "Fresh topic on return"); opened, the
  previous one loads at once, older ones on scroll or click, each under a
  "New topic" divider; a
  link or search hit in an earlier topic opens the stream and loads back to
  it at once (`isEarlierSegment`, `useSegmentTranscript` with `around`), a
  notification opens the stream and the activity pill points at the topic;
  once drawn, earlier topics stay mounted for that live topic
  (`useStreamAnchor` keeps the reader still as they grow); ⌘F searches the
  newest 20 topics. An earlier topic is read in place (its own rows context, drawn
  busy: no edit, regenerate or version switch); Reply quotes it into the
  live composer as a citation. New topic: the header button
  (`data-new-topic`) and the bot row menu. Threads outside the stream
  (confidential, bot-opened, hidden) open alone with the way back.
- Tests: `shared/single-stream.test.ts`, `server/streams/single-stream.test.ts`,
  `server/streams/single-stream.e2e.test.ts`, PT-5 in
  `server/org/org-private-threads.e2e.test.ts`,
  `server/drivers/agents-catalog-single-stream.test.ts`,
  `src/lib/single-stream.test.ts`, `src/components/ChatView.stream.test.ts`,
  `src/lib/use-segment-transcript.test.ts`.

## One conversation: THE rule (2026-10-28)

The maintainer, 2026-10-28, after several fixes that did not hold: with threads
hidden a bot is ONE continuous conversation, as in the reference design (one
transcript per bot; "threads" there are tasks opened beside it). The rule is
`shared/single-stream.ts` and nowhere else: `conversationThread(tasks)` is
the newest open segment (never a routine run, a results thread, a hidden
AI-client conversation, a confidential thread, a bot-opened thread, a
parallel task, an archived or closed thread). Cases in
`shared/single-stream.vectors.json`, run by `shared/single-stream.test.ts`
and `ios/Tests/CompanionCoreTests/SingleStreamTests.swift`.

- Server: `conversationThreadFor(bot, person)` (`server/index.ts`) is the
  only reader. It feeds `WireBot.mainThreadId` (per viewer on an organization
  server, `server/threads/thread-privacy.ts`), `personMainThread`,
  `agentUnifiedThread` (`send_prompt`, `sagax_send`), `peerThreadFor`
  (`ask_bot`, `delegate_bot`, asides), a routine's report
  (`resolveResultsThread`; a run whose destination is gone reports there
  too, `syncRoutineRunToSource`), a webhook's post (`resolvePostThread`), a
  call that names no thread (voice `target`), a send without a thread
  (`routeThreadId`), and the Primary Bot's incident answer (mirrored into
  its conversation at turn end, `incidentsReport`). `server/threads/main-thread.ts`
  delegates to it. A webhook's run works in its own task like a scheduled
  run (never the live chat); a run's task is tagged `routineRunId` at
  creation; a turn continuation is a bot-opened job; a legacy "<name> ·
  Results" thread is marked `routineResults` when met. Do not add a thread
  chooser of your own: call `conversationThreadFor`.
- Desktop: `botOpensTo` reads the server's `mainThreadId` first, else
  `streamHomeThread` (the same rule); `openBotThread` is THE gate for every
  way into a thread (notification, chip, link, search hit, activity row,
  routine run, a bot's remote command): an earlier topic scrolls the one
  conversation back (`focusMessage` with `segment`), a thread outside the
  stream opens in the main chat area, never in a side panel beside it
  (unified chat: see "One conversation: THE rule"; the owner's rule of 2026-11-05, #2098). With
  threads hidden the window follows the conversation (a newer topic from
  another device or a reconnect), `newTask` creates a stream topic, and
  `ChatView` draws one timeline: the earlier topics above the live one as
  soon as it is read back (no fold, no empty screen), under quiet time
  dividers, history loading upward.
- Phone: `CompanionCore/SingleStream.swift` mirrors the rule; home is the
  server's `mainThreadId`, else the newest segment; sends carry
  `singleStream`; a thread outside the stream opens in a sheet beside.

## Fresh topic on return (single stream, 2026-10-18; invisible since 2026-10-28)

Decision: coming back to a bot's conversation after a while starts a fresh
engine context; the bot keeps everything (the "Earlier topics" digest and
`recall_topic`). An automatic return stays invisible on screen (timeline
unchanged). An asked-for "New topic" (header pencil) clears the chat to the
empty greeting; "Back to the previous topic" drops the draft and restores
the covered topic; nothing is deleted. Rules, none optional (`shared/fresh-topic.ts`, desktop
`src/lib/fresh-topic.ts`, iOS `ios/Sources/CompanionCore/FreshTopic.swift`
and `ios/App/Session+FreshTopic.swift`; shared cases in
`shared/fresh-topic.vectors.json`, run by both test suites):

- Only with threads hidden and only over a stream segment. A fresh topic
  when the topic the bot opens to has been quiet longer than the threshold
  (Settings > Appearance > Conversation "New topic on return", synced key
  `sagax.freshTopicAfter.v1`, default 4 h, 0 never), or the person comes
  back after leaving the bot or the app (window hidden or blurred, app in
  the background, app closed) for longer than that. A person who left less
  than the threshold ago stays in the topic they just read, however old.
- Never over a live topic: a turn running, an approval or a question
  waiting, an unread answer, teammates working, queued messages, or a topic
  nobody wrote in yet. An automatic draft gives way the moment the topic
  under it comes alive (desktop ChatView effect).
- The fresh topic is a draft on the client (`AppState.freshTopic`,
  `Session.freshTopics`): the server creates it (`POST .../tasks { stream:
  true }`) with the first message, then the message goes there
  (`sendsToFreshTopic`, the store's send effect; `Session.send`). No empty
  topics pile up. New topic (header button, bot row menu) is a draft too.
- Only a "return" asks the rule: `openBot` and `openBotConversationActions`
  (desktop rows, palette, ⌘1 to 9, launch, the window coming back);
  `Session.returning(to:)` on iOS (home rows, iPad sidebar). A notification,
  a link, a search hit or `openBotThread` opens its own thread and clears a
  draft (`focusMessage` drops the draft of the bot that owns the thread).
- On screen: the earlier topics of the live topic load upward once it is
  read back. An asked-for New topic clears the view to the empty greeting
  with "Back to the previous topic" (`FreshTopicDivider` /
  `FreshTopicHeader`); scrolling up does not reveal the covered topic in
  the same view. An automatic fresh topic shows nothing. ⌘F still searches
  the covered topic and the earlier ones.
- New chat sticks (maintainer 2026-11-02, desktop): an asked-for New topic
  (`auto: false`) is the bot's current conversation until the person sends,
  Back, or opens the covered topic by name. Opening the bot itself (rows,
  palette, links to the bot, team map, launch, the follow effect) clears
  only an automatic draft (`keepAsked`), a return after a while never turns
  it into an automatic one, and it is kept on this device
  (`sagax.newChat.v1`) through a reload while it still covers the newest
  segment. Repeated clicks reuse the one draft; an empty newest topic is
  reused as it is. The topic its first message creates, or that empty one,
  opens on its own (`sagax.newChatTopics.v1`, `startedByNewChat`): reading
  it back does not draw the earlier topics above it; a link, a search hit
  or the activity pill still does.
- Tests: `shared/fresh-topic.test.ts`, `src/lib/fresh-topic.test.ts`,
  `src/components/ChatView.stream.test.ts`, `src/components/thread-home.test.ts`,
  `src/state/store/new-chat.test.ts`, `src/components/ChatView.new-chat.dom.test.ts`,
  `server/fresh-topic.e2e.test.ts`, `ios/Tests/CompanionCoreTests/FreshTopicTests.swift`.

## Single stream is the default (thread mode off, 2026-10-17)

Thread mode (Settings > Appearance > Conversation threads: One conversation,
in the header, or in the sidebar) is OFF for a person who never set it (the maintainer,
2026-10-17: "this will be the default mode"; before that it was on). Off is
the single stream: one conversation per bot (section "Single stream when
threads are off" below). The preference is the renderer's `omb-show-threads`
in localStorage (`src/lib/thread-preferences.ts`, `SHOW_THREADS_DEFAULT =
false`, covered by `src/lib/thread-preferences.test.ts`); on an organization
server it travels as a synced key (`shared/user-preferences.ts`,
`/api/me/preferences`), where an absent key means unset. The server holds no
default of its own, so the renderer fallback is the single source of truth.
The switch writes "1" or "0"; unset (key missing, storage unreadable, no
storage) is off, "1" is on, any other stored value is off, so whoever turned
threads on keeps them. Do not seed the key at first run or in onboarding;
leave it unset. The phone apps share the default (`SidebarPrefs.showThreadsDefault
= false`) and the rule (section "One conversation: THE rule").

Inspired by Claude lists the conversations themselves, as its reference does,
so there a click on one always opens it, whatever that choice (#10941,
2026-12-26). The layout says so (`ownConversations`,
`src/lib/interface-layout.ts`) and `thread-preferences.ts` reads threads as
shown while it is worn; nothing is written, the stored choice and every other
layout stay as they were, and Settings does not offer the choice there.

## Opening a thread: the first frame (2026-12-18, #8325)

A thread, a bot or a room opens at its latest message (`use-transcript-viewport.ts`
re-arms bottom-follow on every owner and thread change; no place is kept per
thread). The rows are virtualized (`VirtualRow.tsx`): the tail meant to fill
the pane and a half draws at once, the rows above hold a placeholder until the
scroller brings them near.

- That tail is counted first from remembered and estimated heights
  (`eagerTailStart`), then measured before the frame is painted and widened
  until its drawn rows really cover the pane and a half (`useFilledEagerTail`,
  called by `MessagesList` with the transcript's scroller). An item that draws
  no row (a hidden step) and a short row count like a tall one in the
  estimate: without the measure the first frame drew a few rows over a pane of
  placeholders, and the conversation filled and shifted row by row after the
  click.
- A row drawn in the frame its placeholder was committed in takes its own box
  at once (`frameTime` in `VirtualRow`): the box held through one commit
  (#7337) is for a placeholder that was on screen.
- Covered by `scripts/testing/thread-select-scroll-ui.e2e.test.ts` (every
  painted frame after a thread is selected: at the bottom, no placeholder on
  screen, no row moving), `src/components/VirtualRow.tail.dom.test.ts` and
  `src/components/VirtualRow.scroll.dom.test.ts`.

## The floating waiting strip and the cards of the thread (#8533)

The composer floats its waiting card (a pinned question, the approval
reminder and the cards it holds) over the end of the transcript without moving
it (`ComposerWaitingOverlay.tsx`). Its room is one spacer after the log
in `ChatViewShell` and `GroupRoomTranscriptPane`, as tall as the strip; the
log's own pad stays the dock's.

- An approval is answered in its card in the thread; the strip holds it only
  while its buttons are off screen or covered (`approval-visibility.ts`). The
  strip counts as a cover like anything else, except where the card is clear
  of it and, for a reader at rest (the pane is unscrolled, or the end of the
  log is flush with the pane), in two cases: the strip just grew and the pane
  is about to move the card clear of it, or the strip holds nothing but cards
  that are free without it.
- An answer of the thread counts as in reach only above the dock: the ground
  the dock draws around the message box takes no pointer, so a hit test alone
  reads through it (#10936).
- A reader can scroll back to a rest, where nothing moves. A card under the
  strip there goes to the strip (#8393): it is never held nowhere.
- A card the strip holds is handed back only when nothing covers the place it
  falls to once the strip and its room are gone. Without that, a notice over
  the card made the strip come and go on every frame.
- When the strip grows over a card still answered in the thread, the pane
  moves by what covers that card, inside the spacer's room
  (`useWaitingCardsClear`). With no such card (a pinned question alone), or for
  a reader who scrolled away, nothing moves.
- The viewport's scroll padding counts the strip, so the reminder's jump to a
  card lands above it.
- Covered by `src/components/ChatView.pinned-once.dom.test.ts` ("the floating
  strip and the cards that wait in the thread") and
  `src/components/chat-phone-layout.test.ts`.

## Declarative chat widgets (show_widget, ported from upstream 2026-10-14)

A bot shows a card, list, form, table or chart with the agents tool
`show_widget` (and replaces it with `update_widget`): message kind `widget`,
a JSON tree in ChatKit's format, normalised once by `shared/widget.ts`
(`parseWidgetInput`) and stored by `server/widgets/chat-widgets.ts`. The spec is
`docs/superpowers/specs/2026-10-13-chat-widgets-design.md`. The files keep
upstream's paths, names and data format so the next upstream sync merges:
do not rename them or invent another format. Sagax keeps the send route
inline in `server/index.ts` (upstream has `server/routes/bot-messages.ts`),
so a press (`widgetAction` on `POST /api/bots/:id/messages`) is handled
there.

- A generic press or a submitted form is the person's next message, a reply to the
  widget row. A write it leads to still goes through the bot's approval cards
  (`WIDGET_APPROVAL_PROMPT`).
- A comparison of answers (D-20261209-005) is `run_with_engine` with `also: [{engine, model?}]`
  (1 to 3 more), asked for by the person only. `POST /api/internal/compare-engines`
  (`server/routes/internal-rooms-compare.ts`) opens one thread of the bot per run, draws one
  card (`presentation:"comparison"`, `shared/widget-comparison.ts`) and fills each column as its
  run settles: state, answer, wall-clock duration and the cost the engine declared (absent when
  none). Prefer and Stop are presses answered by `server/widgets/comparison.ts` through
  `widgetAction`, starting no turn. Prefer keeps that answer: it becomes the row's text, which the
  next turns read, the card settles, the other answers fold and stay readable, and runs still
  going are stopped. A client with no card reads that text. Gallery: `rich-answers.html?only=comparison`.
- A code proposal uses `show_widget` with `{type:"Card", presentation:"code_change", path, before, after, caption?}`.
  The path is relative to the direct conversation's project folder on the host.
  The server verifies that `before` matches once, builds the unified diff, and
  saves the proposal with a text fallback. `update_widget` can revise a pending
  proposal in place. Apply checks the saved file version and performs the
  replacement. Reject settles the same row. Neither action starts a turn.
  The desktop and iOS cards reuse the Coding diff. Gallery example in
  `src/gallery/rich-answers.html`.
- #4440: a widget the person could never answer is refused to the bot with
  one sentence (`widgetAnswerProblem` in `shared/widget.ts`, checked when
  `server/widgets/chat-widgets.ts` stores a tree): a Button with no
  `onClickAction` (one written under another key is dropped by the reader,
  and the button drew disabled), or fields with nothing that sends them. A
  display card with no field and no button stays fine.
- No script and no network: unknown node types and props are refused or
  dropped, images are https only behind "Load image", `open_url` opens only
  http(s) on a press, and a `Markdown` node renders with
  `<ChatMarkdown inert>` (an HTML ```widget, ```artifact or ```cw fence shows
  as code; a YouTube link stays a link).
- The existing ```cw, ```widget (HTML, `WidgetFrame`), ```artifact and
  YouTube renderers are unchanged and separate.
- Phones: iOS draws them (`ios/App/Features/Chat/Widget/`: `ChatWidgetCard`
  owns the form and the press, `ChatWidgetNodes` and `ChatWidgetFields` every
  node; the shared readers are `ios/Sources/CompanionCore/ChatWidget.swift`).
  A press posts `widgetAction` on the same send route; Swift Charts, SF
  Symbols, system pickers; images wait behind "Load image"; a Markdown node is
  inert (`MarkdownText(inert: true)`). In a room, or with no tree to draw, the
  row shows its text. Tests: `ChatWidgetTests` (against the server's own
  fixtures, regenerated with
  `node --experimental-strip-types scripts/gen-widget-fixtures.ts ios/Tests/CompanionCoreTests/Fixtures`)
  and `ChatWidgetsUITests` (`PARITY_WIDGETS=1 node ios/parity/fixture-server.mjs`).
  Android shows the row's text fallback.

Reusable card: `src/components/widget/WidgetCardFrame.tsx` draws the same
surface, width steps (`size` sm/md/lg/full), header, problem line and footer
as a widget, around any content, inside a `MessageBoundary` that falls back
to `fallbackText`. The MCP Apps host (a `ui://` resource in a sandboxed
iframe) should render in it (`flush` for an edge-to-edge iframe) rather than
build its own bubble. Gallery: `src/gallery/chat-widgets.html`
(`npx vite --config vite.gallery.config.ts`, then
`/src/gallery/chat-widgets.html?skin=<id>&lang=<code>&only=<sample>&narrow=1`).

## Follow-up suggestions

A chat turn may end its reply with a `<next>` block containing up to
three next requests. The runtime filters the block out of streamed and stored
text. The conversation renders the choices from the completed reply's
`followUpSuggestions` field. The Appearance > Conversation preference is on
by default and the next send's prompt reads the sender's choice.

The existing `WidgetSuggestions` component draws the reply's chips. Selecting
one sends it at once as the person's next message, in a bot's conversation
and in a room; the draft in the message box is left as it is, and a choice is
sent only once. A later send hides the previous choices.

- A click sends the whole text, so a chip shows the whole text: a long choice
  wraps on several lines, is never cut and never scrolls sideways; under
  640px the choices stack. One line draws the same pill as before.
- The send is built in one place, `followUpSend` (`src/lib/follow-up-composer.tsx`):
  the fields the message box sends for plain text, with its own send id, and
  chat mode in a room. The chat view, the room view and the gallery use it.
- One rule decides where suggestions apply, `followUpUnavailable`
  (`src/lib/follow-up-composer.tsx`): working, read-only or a preview, and a
  send queued behind each block. The conversation, the room and, next, the
  empty message box ask it, so the three never drift (M-20261216-012, off by
  default). `followUpBoxChoices` gives the message box the newest finished
  reply's choices, three at most and none after the person's own message;
  `stepFollowUp` steps through them and stops at the ends.
- Tab in the empty message box sends the first shown choice, exactly as a
  click on it does (`sendFirstFollowUp`, called by `useComposerKeyDown`). With
  text or a file in the box, a modifier held, or no choice shown, Tab moves
  focus as before. The keyboard shortcuts sheet lists it, and the group of
  chips says it to a screen reader.
- With the personal "Show follow-up suggestions in the message box" switch
  (M-20261216-012, lot L2b, off by default) on, the chips leave the
  conversation and the empty message box shows the first suggestion in grey
  with a 1/N counter and the arrows. Tab, or a click, puts it in the box as
  the person's draft with the caret at the end, never sends (Enter sends;
  D-20261216-035, D-20261216-036). A typed letter hides it, emptying the box
  brings it back, Escape hides it for that reply in memory only.
  `ComposerSuggestion` (`src/components/Composer.tsx-parts/`) draws it and
  registers the fill and the hide for the keydown handler; the conversation,
  the room and the box read the one switch through the personalize registry
  (`src/lib/personalize-preferences.ts`). Off, the chips and the Tab that
  sends stay exactly as they were. Gallery:
  `src/gallery/composer-suggestions.html`.
- A send says whether its words left the message box (`fromMessageBox` on
  the `send` action). Cancelling a message that has not left yet puts the
  words back in the box only then; a cancelled suggestion is just removed and
  the draft and its files stay (`src/lib/send-cancel.ts`).

The gallery at `src/gallery/follow-up-suggestions.html` uses the production
ChatView, with `skin`, `lang`, `running`, `without`, `long` (one short and two
long choices), `suggestions=off` and `motion=off` to verify its states.

## Views in the chat only on request (2026-10-20)

Decision: « je veux pas de widget qui pop dans le chat pour aucune raison ».
One rule, `shared/requested-views.ts` (`askedForView`): a view a tool result
would add on its own appears only when the person's message of that turn
asked for that kind of view; views the bot writes itself follow the same rule
through the prompt. Approval, connection and credential cards and attachments
the person asked for are not views.

- ConnectWise tool row widget: `cwToolRowWidget` needs a view tool
  (`cw_psa_show_*`) AND an ask ("view"). `slimMessage` strips the widget of
  any other stored row, for every client.
- Video players from a tool's output (Glitcho `list_followed`, any
  `sagaxVideo`/`url` JSON): `videoMessagesFromTool` needs an ask ("video").
  "is she live?", "play her", "watch", "en direct" count as a video ask
  (2026-11-06).
- Video cards the bot writes (2026-11-06): one `video` code fence holding
  `{"sagaxVideos":[{"kind":"live"|"vod","url":"https://.../index.m3u8",
  "title","streamer","format"?:"hls"|"mp4"}]}` (`RICH_OUTPUT_PROMPT`). The
  server (`videoMessagesFromText`, `server/runtime-events/preamble.ts`) takes
  it out of the reply and adds a proxied player row; the same envelope in a
  `json` fence, an unlabeled fence or bare JSON is accepted too
  (`extractSagaxVideoBlocks`, `fenceBareSagaxVideos`). `ChatMarkdown` draws a
  fence still in the text as the player (`SagaxVideoFenceView`); invalid JSON
  or no URL shows a note with the link, never raw JSON; a stream that fails to
  play keeps an "Open in new tab" link.
- Video player parity (2026-11-06): optional, backward-compatible fields
  `id`, `avatarUrl`, `category` (alias `game`), `tags`, `startedAt` (alias
  `started_at`, uptime), `recording` (REC badge), `chapters`
  `[{startMs,title}]`, `channelUrl`, `expiresAt` (ms; `wireVideoFromEmit`
  also reads a share link's `exp` param). `VideoPlayerWidget`: live DVR
  scrubber with "Back to live", VOD drag scrub with chapter marks, ±10 s,
  quality menu (hls.js levels) and zoom/pan, expand (top-layer popover),
  PiP, keyboard map and resume position (`video-player-state.ts`), stall
  recovery with backoff. An expired link (401/403/410 or `expiresAt`) shows
  "Request a new link", which sends the bot a message asking for a fresh
  link (`onRequestRefresh`). Gallery `?expanded=1`; captures
  `scripts/capture/video-widgets.mjs`.
- Settled screenshot at the end of a computer turn, drawn whole: needs an
  ask ("screen"); the live screen panel is unchanged.
- A direct turn that acted on a screen and was not asked leaves its last frame
  as one `finalCapture` row instead (#9883): a thumbnail that opens the image,
  never a preview line, hidden by Customize (Message details). A repeated
  frame adds nothing; an asked screenshot of the same screen takes the row's
  place. Rows keep their pixels under a limit of their own, so they never
  push out an asked screenshot. Rooms settle no capture; iOS and Android do
  not draw the row.
- Video and screen rows the server lets through carry `requested: true`;
  web (ChatView, GroupView) and iOS (`MessageRow`) draw only those, so older
  rows stay hidden.
- Prompt (`RICH_OUTPUT_PROMPT`, `WIDGET_PROMPT`): chart, csv, widget and cw
  fences, show_widget and an inline YouTube player only when asked
  or when the request cannot be answered without one; show_widget forms only
  to book, schedule or pick, never to display data.
- Sagax renders no MCP Apps `ui://` resource itself: nothing to gate there.
- Captures: `docs/screenshots/views-on-request/` (before, after).

### ConnectWise views on demand only (2026-10-20)

- A ConnectWise tool row draws its widget (`CwWidgetView`, iOS
  `CwWidgetCard`) only for a Perspicax view tool `cw_psa_show_<view>`
  (`isCwViewTool`, `cwToolRowWidget`, `shownCwWidget`; iOS
  `CwWidgets.isViewTool`). Perspicax serves those tools only when the
  profile's "Vues interactives" is on (Perspicax #386). Every other read or
  write (`cw_psa_query`, `find_*`, `*_write`) is an ordinary row and the bot
  answers in prose or a short list; a table only under the one table rule
  (`TABLE_RULE`, `shared/output-style.ts`, #3293). Rows stored earlier keep a `widget` field
  and still draw as rows.
- The bot writes a ```cw fence only when the person explicitly asks for an
  interactive view (`CW_FENCE_PROMPT`, `server/system-prompt.ts`).
- Test: `server/widgets/cw-widget-actions.test.ts`, `server/cw-widgets.e2e.test.ts`.

## Conversation events: routines turned on or off, Connections (2026-10-15)

- A turn that turns routines on or off leaves ONE line per action and per
  turn in that conversation, "Disabled · 5 routines" (kind `routines`,
  `routineToggle`, `server/routines/routine-chat-events.ts`). It is written from
  `RoutineManager.update` (`onEnabledChanged`) when the change names its
  conversation: a routine card (its request), its Undo, or the person's own
  switch while the routine's bot conversation is open (the client sends
  `x-sagax-conversation`; the server keeps it only for that bot's thread the
  person may read). The console, a deleted bot and the calendar write none.
  It is a stored row (stays after a reload), never model context, a receipt
  for previews (`src/lib/receipts.ts`). Every read and live frame keeps only
  the routines the viewer can see (`routineSeenBy`); a line with none of
  theirs is not sent, and the fallback text never names a routine.
- The Capabilities page opens with the apps a conversation needs first
  (`pluginsFocusApps`, section "needed").

## Bot reactions to the person's message (2026-10-18)

Decision: "make sure the bots use, when needed, reactions to the user message".
`react_to_message` and `remove_reaction` (docs/messages-reactions.md) are in
every engine's agents catalogue and in rooms. Keep:

- The emoji is one of `BOT_REACTIONS` (`shared/reactions.ts`, schema `enum`,
  route refusal `reaction_emoji`); a person's picker is not limited.
- `REACTION_PROMPT` is its own system prompt part: sparingly, never instead
  of an answer, never a reaction plus a sentence that says the same thing.
- A reply that only repeats the reaction (same emoji, or a bare aside such
  as "*(no further text needed)*") is not written (`echoesOwnReaction`).
- On a live voice call: no tools, no guidance, route `reaction_call`.
- Tests: `shared/reactions.test.ts`, `server/drivers/agents-catalog-reactions.test.ts`,
  `server/bot-reactions.e2e.test.ts` (idempotence, list, confidential thread,
  echo).

## Replies without em or en dashes (2026-10-26, #1208)

The final text of a bot reply is cleaned in `pushAssistantText`
(`dashFreeReply`, `server/index.ts`) by `replaceDashes`
(`shared/voice-dashes.ts`): a range word between two times, dates or tight
numbers, a colon after a list label, a comma elsewhere; code, inline code and
links stay as they are; tool calls and reasoning never go through it. The
setting is the person's own (`sagax.voiceDashes.v1`, Settings > Models and
voice > Voice), on by default for French. A solo server cannot read the
browser's choice, so it follows the server language there.

## How a bot's reply bubble is drawn (2026-11-17, #4485, #4486)

Two personal toggles in Settings > Appearance > Conversation, both leaving the
reference look for a person who touches nothing (`src/lib/bot-reply-bubbles.ts`,
the one class a bot's reply asks for in `Bubble`, `RoomTextMessage` and
`LiveReply`):
- Show bot replies in bubbles (`sagax.botReplyBubbles.v1`, on by default,
  `appearance.botReplyBubbles` for the settings tool). Off removes the fill
  and the horizontal padding of a bot's reply, settled or streaming, in a
  direct conversation and in a room. Its sentences stay separate messages,
  never folded under the working line. Human messages and structured cards
  keep their presentation.
- Accent on bot bubbles (`sagax.botBubble.v1`, "1" is on, off by default,
  `appearance.botBubbleAccent`). On tints only the bot's own reply bubble
  (class `bot-reply-accent`, `src/styles.css`) with the accent; another
  person's message in a room and every other surface on the grey keep it. It is
  one synced key with the phone, which draws the same 14 % tint
  (`ios/Sources/CompanionCore/BotBubble.swift`, `BubbleColor.botReply`) in a
  chat and in a room, and reads Show bot replies in bubbles too.

Cite on a selected passage sends a nonempty comment directly in the current
conversation, with the selected passage as a citation (#4487). An empty
comment and the quote shortcut still add a draft attachment. Opening the
editor freezes the captured selection before focus moves. A failed send
restores its words and citation alongside the current draft.

Local absolute file and directory links offer the existing file-manager
reveal action directly (#4483), without first attempting a download. On
macOS it reads Show in Finder, on Windows Show in Explorer. The native
bridge validates the path and reports a missing target. For a cited local
file, the existing file menu adds Save a copy after reveal. Right-click,
the Menu key and Shift+F10 open it. Escape restores focus to the file.
The desktop bridge checks availability on each opening. Folders and
missing files omit Save a copy. The system dialog lets the person choose
the destination. Cancellation is silent and copying onto the source or a
hard link leaves its bytes intact. See the [menu captures](../mockups/save-copy/).
The same pair of actions is
on the organization server's page drawn by this desktop app (#5018,
`revealInFolder` in `BUNDLED_EXTRA`); a paired remote client keeps using
server file access instead of opening a server path locally.

## Record links in a bot's reply (2026-11-16, #4507)

After the dashes, `pushAssistantText` passes the final text through
`recordLinksInReply` (`server/index.ts`, `server/perspicax/record-links.ts`):
a record link (`sagax://record/{product}/{kind}/{id}`) that does not parse
becomes its text (one whose product or kind the person's list does not hold
stays: its card says why); a plain number is linked only when the records
the turn's own person read in that conversation (the person the turn was
started for, `PerspicaxMcp.turnOf`, never a later speaker) hold that
exact id for exactly one product and kind (`linkSeenRecords` in
`shared/record-cards.ts`), never by a pattern. Only text outside code, math,
links (with or without a title), images and addresses changes; an id of
fewer than five digits only after `#` or the kind's name; `481516-1` is not
an id; the link text keeps what the bot wrote; a second pass changes nothing.

Every kind gets its chip, not only the ones with a number (M-20261129-034):
a record's name (a board, a company, a contact, a member, an agreement, a
record of any other product) is linked too when a tool result of that same
turn named it (`SeenRecord.current`, the generation `turnOf` gives) and no
other record of the turn has that name. A name read in an earlier turn is
never linked by the server, and a number that is no record's id stays text.

Storage and delivery: the store (`server/store.ts`, `splitRecordText`) keeps
a bot message's `text` free of any record address and the linked words in
`recordText`. Every client and every surface reads `text`; only a client
that draws record links reads `recordText` (`recordTextOf`, which falls back
to `text` when the words changed since). Nothing that leaves the chat carries
the address: a text (`smsReplyBody`), a mail draft (`normalizeDraftForSend`),
speech (`speakable`), a push or reach-me line (`markdownToPlainText`), a
message to another bot, a room, an agent or a person, a call, a connector
call, an outside API request, a prompt to an outside engine or vendor and a
published page all reduce a link to its label (`withoutRecordLinks`). One
rule decides which tools strip (`shared/record-link-tools.ts`), read by the
agents dispatcher (`callTool` in `server/drivers/agents-call.ts`) and the
Claude CLI permission proxy (whose card shows the input that runs); every
catalog tool of every profile is in its leave list or its keep list
(`server/drivers/record-link-tools.test.ts` fails on a tool in neither), and
an unlisted tool is stripped at run time. Files, skills, artifacts, memory,
widgets' HTML, code, a connector's file content (a path with its content, or
a files list) and the CLI's own Edit, Write, MultiEdit, NotebookEdit and Bash
keep their words byte for byte. The Perspicax relay strips every console
call.
Streamed text holds back only a part that could still become a record link
(from a `[` or a `sagax:`, 256 characters and 1.5 s at most, released at once
when it cannot be one) and sends it without the address
(`SseRuntimeDeltaCoalescer`, `streamRecordText`). Not covered: a tool an
engine runs itself without asking (a connector mounted in the harness under
Full access or the CLI's own rules, an ACP or Codex engine's own tools, whose
permission answer cannot rewrite the input); there the relay line, "chat reply
only", is the only protection. A message keeps the link only, never a
record's content.
