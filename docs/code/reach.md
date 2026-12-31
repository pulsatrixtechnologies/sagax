# Reaching the person: mail, phone and notifications

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## Approval notifications on the phone and the watch (2026-10-29)

One notification per ask, updated and withdrawn in place; the buttons always
there; the question first.

- Id: an approval or a question is its own notification,
  `sagax.r.<thread>.<request>` (`collapseId` in server/push/payload.ts,
  `PushCollapse.identifier` on iOS, the same string for a push and a local
  banner). The conversation's next line keeps `sagax.t.<thread>` and never
  replaces an ask (it used to, and took its buttons away). The push hub's
  grace queue is keyed the same way.
- Withdrawn everywhere: any card patched answered, dismissed or expired, by
  any path (engine, safety hold, a bot's ask, the console) calls
  `withdrawApprovalNotice` once (store `message.patch`): `notify-withdraw`
  to every client (iOS reads it too), and `pushHub.noteSettled(thread,
  request)` sends that ask's devices an alert push under the ask's own
  collapse id (`buildSettledRequest`, passive, no sound, `kind: settled`):
  the Notification Service Extension takes the ask down on the phone and the
  watch and shows nothing. Never the whole conversation.
- Buttons: Allow once and Deny; a question's own choices
  (`Notification.choices`, push `choices`) up to `NotificationChoices.limit`
  (4), past it three and Open; their category is made and registered by the
  extension (or the app, for a local banner) before the banner shows
  (`NotificationCategories`, CompanionCore). The extension always keeps the
  category it chose after `updating(from:)`.
- Answer from a banner or the watch: `NotificationApprovalRunner` (shared
  keychain, in the background); then one quiet line in the conversation's
  place ("Allowed: …", "Answer sent: …"), or a plain banner when it did not
  go through. All in the app's catalog (en, fr, pt-BR).
- Look: title is the bot's name, nothing added; the body says the plain
  question first (`Notification.ask`), then the detail; no subtitle.
  Approvals are priority 10 and time-sensitive. The in-app island
  (`NeedsYouIsland`) sizes to its content (small face, name, question,
  answers never cut off). The Live Activity has no alert of its own (the
  notification is the one buzz) and a `.small` layout for the watch.
- MCP: a conversation an AI client holds (outside agent or hidden) rings a
  phone or a watch for an approval or a question (#1984, 2026-11-04).
- "Needs you" is the server's, shared by every device: a settled card
  (any path) moves its conversation off `waiting-on-you` once no card is
  open there (`settleWaitingActivity`); iOS counts a card it still holds as
  open only while the server says the conversation waits
  (`serverStoppedWaiting`, Updates, island, widgets, banners, badge) and
  reads the server again when it comes back to the front with a kept stream
  (`resyncOnForeground`). Tests: `server/needs-you-settled.e2e.test.ts`,
  iOS `NeedsYouFollowsServerTests`.
- Tests: `server/push/*.test.ts`, `server/notify.test.ts`, iOS
  `ApprovalNotificationTests`. Recipe and physical checklist (still open):
  `docs/verification/approval-notifications.md` (#1708). Simulator and unit
  green are not a device pass.

## Bot email address: Perspicax relay (2026-10-21)

Decision 2026-10-21 (B21, iOS CO5): option 1 of the #943 design note.
Each bot of an organization server has its own address,
`<name>@<inbound domain>`, given and received by Perspicax (the domain, the
inbound provider, MX and the safety rules live there). Mail only wakes a
routine. Wire contract v2 of 2026-10-21 (Perspicax <-> Sagax, Perspicax
#419). Rules, none optional,
covered by `server/mail/bot-inbound-mail.test.ts`,
`server/mail/bot-mail-addresses.test.ts`, `server/routes/bot-inbound-mail.test.ts`,
`server/auth/oidc-rp.test.ts`, `server/org/org-member-api.e2e.test.ts` (M10),
`src/components/bot-settings/BotEmailAddress.test.ts`,
`src/components/TypedTriggers.test.ts` and iOS `BotInboundMailTests`:

- Delivery: `POST /api/org/inbound-mail` (`server/mail/bot-inbound-mail.ts`),
  answered before the session gate and loopback trust, next to the member
  API. The only credential is a console assertion (typ
  `pulsabot-console+jwt`, at most 120 s, single-use `jti`, `aud` this
  server's public origin, `server_id` when linked) whose `act.sub` is
  `perspicax-mail` and whose `body_sha256` claim is the lowercase hex
  SHA-256 of the exact body bytes (compared in constant time with the body
  read; missing or different: 401). That actor is accepted HERE ONLY: the admin API
  (console only) and the member API (`ORG_MEMBER_ASSERTION_ACTORS`) refuse
  it. Order: 401 `unauthorized` (assertion, replay, body digest, solo
  server), 400 `invalid` (body not the contract's, no 64-hex `dedupeKey`,
  over 256 KiB), 404 `no_bot`, 403
  `not_owner` (assertion `sub` is not the owner's Perspicax user id, or the
  bot has no Perspicax owner), 403 `owner_inactive`. Every answer carries
  `X-Sagax-Mail-Api: 1`.
- Then delivery splits on the To address (`shared/routine-mail-alias.ts`
  `planMailDelivery`, 2026-11-01 / reference design 0.71):
  - `name+tag@`: only enabled, unsuspended routines of that bot with
    `mailAlias === tag` wake (`wakeRoutine` → `enqueueWebhook` with a
    synthetic `mail-tag:<routineId>` id, confined like S2). Other bots'
    routines with the same tag never wake. Botmail typed triggers stay
    quiet. No matching routine: `reason: "no_trigger"` and proactive may
    take it.
  - plain `name@`: every ENABLED typed trigger of source `botmail` on that
    bot goes through `WebhookManager.ingest(id, event, dedupeKey)` as
    before. Tag-bound routines do not wake on the plain address.
  Filters, dedupe on Perspicax's `dedupeKey` (the Message-ID is shown, never
  the key), the per-trigger rate, the unfinished-runs cap and the fence are
  the typed triggers' own. 202 `{triggers, delivered, duplicate, ignored,
  reason?: "no_trigger"}`; 429 `rate_limited` only when every target refused
  on its rate. A paused bot's triggers (`disableForBot`) receive nothing.
  Settings: `BotEmailAddress` lists tag routing rows (copy tagged address,
  open the routine). Outbound: unrequested mail sends force a draft card
  (`email-draft-required`); person-asked mail in the owner's turn follows
  Ask / Auto / Full. Attachments stay on the draft. Tests use a fake
  capture mailer (no real send).
- Dedupe window (second review, 2026-10-22): the keys live in the typed
  triggers' delivery ring (`MAX_DELIVERIES`, 2000, in server/triggers/webhooks.ts),
  ONE ring for every trigger of the server, kept in `webhooks.json`. A
  retry of the same mail is caught while its key is among the last 2000
  deliveries of all triggers; past that (a busy server, hours later) a
  retry would run again. Perspicax keeps its own one-hour memory by
  `dedupeKey` and does not re-count a retry. A per-trigger ring was judged
  not worth it here (it changes the persisted shape every trigger shares).
- Source `botmail` (`shared/trigger-sources.ts`, label "Bot email", fr
  "Courriel du bot"; the Outlook `email` source is a different thing):
  `secretMode: "relay"`, no secret and no endpoint. Create and PATCH refuse
  a signing secret, rotate refuses, `/sources/<endpointId>` always answers
  401 for it, the create answer has no `sourceSetup`. Filters: `sender`
  exact or `*` glob on the bare address only, `subject` CONTAINS
  (case-insensitive, `containsFilters`), `keyword` over subject and text.
- Confined runs (S2): a run woken by any typed source that brings something from
  outside (`sourceConfinesRuns` in `shared/trigger-sources.ts`: bot email, bot
  phone, Outlook, the calendar, GitHub and the others, one the server does not
  know included, D-20261226-006) is confined like a
  guest's turn (`botmailConfined` in server/index.ts, `botmailRunConfined`
  in server/mail/bot-inbound-mail.ts): no shell or WebFetch (`guestConfined`,
  Claude `--restricted`), no rule the owner saved and no kept card answers
  for it, no self-apply. Its level is Ask below Full access; at Full access
  the person's choice covers such a run too (#4226,
  `server/approvals/turn-level.ts`): the run keeps the bot's level for what
  this server decides, but for three things. Writing to a colleague
  (`message_person`, `message_user`, `post_to_room` where somebody else reads
  the room), attaching a file from outside the bot's folder and placing a call
  ask the person on one card, once or always, on every engine since the server
  asks it itself (`reachOutAnswer` in
  `server/request-pipeline/unproven-action.ts`, D-20261226-003). A call is
  asked where every call is placed (`callAnswer` there, called by
  `business/server/outbound/outbound-calls.ts`), so `place_phone_call`,
  `phone_call_owner` and the connector's `voice_call` draw the same card, whose
  answer holds for each, and a number the person always lets the bot call in
  their own turns answers none of them; the engine's own ask of `voice_call` in such a turn
  goes on without one (`callAsksItself`). They ask even
  where the owner's own routine runs at the Full access they confirmed, and in
  the work that run hands on (`botmailConfined.reachAsks`); only the trigger's
  full tools switch says otherwise. An "always" there is that very request, or
  the whole tool by email. Claude Code runs a confined turn in Ask, whatever the
  level (`server/drivers/claude/turn-prepare-args.ts`), so what that engine asks
  itself is a card. Tests: `server/mail/full-access-reach.e2e.test.ts`,
  `server/mail/outside-calls.e2e.test.ts`.
  An engine that cannot run confined refuses the run. The trigger's owner
  may opt in with `source.allowFullTools` (off by default, a switch with a
  warning in the trigger editor). A webhook run whose trigger is gone is
  confined (fail closed). The `perspicax` source, the person's own server, and
  a plain webhook, whose caller holds the token its owner made, keep the bot's
  usual tools. An "always" kept on the card of an event answers that very
  request from that kind of event only (`channelOf`: the runs at work, the run
  that handed the work on, those since the person's last request there, or the
  conversation it was opened from; several kinds are one of their own, and what
  cannot be told is that conversation's alone), and offers no choice for the
  whole tool. Tests: `server/triggers/outside-triggers.e2e.test.ts`.
- A message left at a phone line's public reception (a caller who is on no
  list, `server/bots/public-reception.ts`) is confined the same way
  (D-20261222-003): the turn that tells the person about it
  (`setOff({ confined: true })` in `server/mail/inbound-area.ts`), the row
  that holds the caller's words, the card, drawn by the bot or by the server
  when no turn could start, and the turn that answers that card. The
  person's own words there open an ordinary turn again. On a bot
  whose engine cannot run confined, no turn runs: the caller's words stay and
  the server draws the card (`PublicReceptionTurns.deliver`), dated after the
  moment its conversation went on confined (`drawServerCard`). While that
  card waits there, the person's own line is refused with what waits and the
  way out (`confined_card_engine`, in the app's language by
  `src/lib/server-error-text.ts`); once the card is put away, her words open
  an ordinary turn. On a real server:
  `server/bots/public-reception.e2e.test.ts`.
- Confinement is the conversation's (`server/index-leaves/botmailConfined.ts`,
  the one place the rule is written): a conversation is confined while a
  confined run is at work or waiting on it, or while a card written or
  rewritten there meanwhile (a question, an approval, a sign-in request)
  still waits. Every turn there is then confined, the owner's own included,
  and gets no grant of the owner's. What a confined turn draws for the person
  to act on is marked by the store as it is written (`message.confinedTurn`,
  through `Store.confinedMark`), and answering it gives a confined turn,
  whatever became of the run that drew it. What an answer is comes from the
  client: `typed: true` on a send says the person wrote the words (the
  message box, the voice, a text message, a notification's reply; web, iOS
  and Android), `typed: false` is any other send (a button, a suggestion, a
  task, a player, a record), and the server's own sends for a pressed card
  say false. A press on a card or a widget is read by what it replies to;
  one that names nothing is confined when a confined turn wrote there since
  the last line that opened an ordinary turn. A client that does not say is
  read by the reply target and by the words of the suggested replies alone.
  From the answer (`message.confinedFrom`, or the line that carries it) the
  conversation stays confined until a turn opens there on a new request (a
  press is never one), after the bot has written something since. A card put
  away with no answer answers nothing: cancelled, expired, or skipped with
  the app's own control (`card.skipped`). Admission
  takes the verdict once and saves it on the line that opens the turn
  (`message.confinedOpening`: true, false, `"held"` when only the run or the
  card that holds the conversation confines it, `"run"` on that run's own
  line); the same line resumed, retried or sent again with the same words
  takes it back, except the run's own line sent again by the person. Lines
  are read on the branch shown. Words that join the turn under way, a page a
  button opened on the device, a parallel task's request line or a teammate's
  aside lift nothing. An answer to what a confined turn drew joins no ordinary
  turn under way (`botmailConfined.mayJoin`, asked by the send route, the
  direct send and both « Steer » routes): it waits for its own. What decides
  is how the turn under way runs (`guestDrivenTurns`), not its conversation.
  A line that joins is written once the engine has taken its words; until then
  the rule reads it as already written (`botmailConfined.joining`, called by
  those same four places before they hand the words over).
  What a confined turn starts is confined: a parallel
  task (`task.parallelOf.confined`), the result of a tool it left at work,
  the bot's own look into an email routine that keeps failing
  (`task.openedBy.confined`).
- Whose words a line at the person's role is, is kept on the line
  (`message.provenance`): `person`, a client of theirs sent it; `handed`, a bot
  or this server wrote it for a request that was theirs; `unproven`, a text, a
  call known by its number, or what a bot wrote for one, however many hand it
  on. Every writer says it (`server/messages/written-by.ts`;
  `scripts/testing/line-provenance.guard.test.mjs` fails on one that does not),
  the turn that opens on the line settles it (`botmailConfined.opening`), and
  `ownWords` alone reads it. What `act` writes in the person's name takes it
  from the turn that asks (`botmailConfined.writes`, carried by the
  `x-sagax-bot-act` header). A line written before this is read by its marks.
- What a turn makes that acts later (a routine it makes or rewrites, a wait, a
  webhook, a subscription, a queued line, a scheduled message, a calendar entry,
  a parallel task, a room's goal) keeps where it comes from the same way, and gives it to what it
  starts (`server/messages/work-source.ts`; `SAVED` in the guard above lists
  them). A routine is the person's again once they save its instructions.
- Their yes to a card that says it whole makes it their word, for that content:
  the card of a routine (proposed, or made or rewritten by `act`), of a room's
  goal or of a message posted in a room later (`yesMakesItTheirs`). Another
  rewrite by an unproven turn asks again. A card that only lists what is sent,
  that masks a secret or that holds a character nobody sees does not; what an
  event carries into a run never does. Nor does a yes given where only the start
  of the card is shown (a text, a call, their bot's list of cards) when it says
  more than that (`shownOfCard`), nor a rule of their own turns that answers a
  text too (`OwnerRule.outside`): it lets the act through and showed them none
  of it.
- Such a card says how many characters its yes covers (`card.wholeText`), and an
  answer given in an app says it showed them (`shown` in the body of
  `/respond`): the watch and the person's AI client have it whole and always do;
  the web and desktop card writes it whole and says so once every line of it was
  on screen, wherever the card is drawn (`wholeTextShown` in
  `src/lib/request-review.ts`), so a text longer than what is in view, answered
  with no scroll, is not said shown. That is measured before the answer leaves:
  the pointer or the focus reaching the answers looks at the words, and a yes
  that comes while a line stands in sight uncounted waits for its two frames
  (`answerWhenCounted`). While some of it is still out of view once the page is
  still, the card says by its answers that "Always allow" will keep no rule
  (`KeepsNoRule`), also when all of it is past an edge of the window and the
  answers are what is left on screen, and no answer is taken away; the receipt,
  the line under a confirmed routine's schedule and the one left in the Inbox
  tray then say whether a rule was kept (`card.ruleKept`, `RuleReceipt.tsx`). Without it the yes is taken once, as before
  the answer said anything, and makes none of it their word: what it makes keeps its mark
  and asks as it runs, and no "always" is kept from it (`cardNotRead`), that
  request or the whole tool by email: so for an app that does not say it. A
  place that may show less offers Allow only when it draws all of it, and opens
  the chat otherwise: the mascot's tray and the voice of a call (`readInChat`),
  the phones' updates sheet, island, widgets and car (`readBeforeAnswer`). A new
  one asks the same rule.
- A press on what a turn drew that works from what came in from outside (an
  event's run) is no one's word, whatever the button reads: the message keeps it
  (`fromOutside`), shown in another conversation too (`pressesOutside` in
  `server/index-leaves/botmailConfined.ts`). What the person types is theirs.
- A line that also carries what came in from outside keeps the person's part
  apart (`message.own`): a routine's instructions, beside what the event that
  started it says. `personsText` is what a quote is looked for in. An event that
  does not say which part is theirs has none (`enqueueWebhook`). What a bot wrote
  in one run and reads again later (its report, its note on a goal, its problems,
  what it does after a wait) is never theirs (`runPrompt`; `WRITTEN_BY_THE_BOT`
  in the guard above).
- The card of `act` says what will happen, for every route and screen command
  (`actCard` in `server/approvals/aimed-answer.ts`).
- A turn no gesture of the person started follows what set it off, and
  `botmailConfined.setOff({ threadId, runs, messages, confined })` is the one
  place that decides: the bot's wake on a failed run, the incident report to
  the Primary Bot, the check of waiting cards, the look into a failing
  routine, a part of the work on another engine (run_with_engine, a
  comparison, a Heavy expert) and what comes back from it, a teammate's
  notice or room post, a reply that wakes its sender, a run started again
  after a usage limit, a request sent with `send_prompt` and the turn its
  answer wakes (`startAgentPrompt.ts`, `agentReplyWakes.ts`), a call that
  wakes the bot once it ended (`dispatchSecretResume.ts`). The answer rides on whatever starts it (`confined` on
  the turn's options, the queued line, `task.openedBy`, the run, the
  proactive event), and is saved on the line that opens the turn. The
  incident reports, the card checks and the `send_prompt` requests
  (`botRequestConversation.ts`: one for each sender and person, a thread a bot
  opened) that are confined have a conversation of their own, so the others
  keep their tools. A turn that goes on with the
  one before it (« do not finish until », a goal, a restart, an unfinished
  turn, a computer that is free again) asks `botmailConfined.goesOn`. A new start is listed in
  `server/index-leaves/server-starts.guard.test.ts`, which fails until it is.
- What a turn leaves on the server that starts runs later keeps whose it is:
  each line of HEARTBEAT.md (`HeartbeatManager.written`, told by
  `onMemoryChange` which turns may have written it), each published claude.ai
  page (`TrackedArtifact.confined`). The routine's check says so of each run
  (`RoutinePrecheckVerdict.confined`), so the person's own lines and pages in
  the same routine run as usual. `server/index-leaves/turn-outputs.guard.test.ts`
  lists every internal route and every tool of the agents' API with what
  becomes of a confined turn there; a new one fails it until it is.
- What a confined turn installs or writes for later turns waits for the
  person's yes on a card (`server/approvals/confined-writes.ts`): a service and
  its skill, a tool server (`add_mcp_server`), the bot's, the group's and the
  person's memory, the daily log, the rules, the documents (HEARTBEAT.md
  included, whose approved lines still start confined runs), the title of a
  room thread and what a page refreshes itself with (`save_artifact` or
  `update_artifact` with a source or an interval; the page's document is
  written at once). So do what it writes to a person of the organization
  with `message_user` and the page it deletes (`delete_page`). The yes carries
  out exactly what was asked, kept in
  `confined-writes.json` until then, a server's address, command, arguments and
  keys sealed with the vault key, and that file in no backup. Nothing
  is saved anywhere else before the yes, so a refusal, a skip, a Stop or the
  card's age leaves nothing and a server's name stays free. The answer starts no
  turn, so the card holds no run (`noHold`), and a waiting one confines the
  conversation as any card of a confined turn. A skill keeps its own review card,
  which says where it comes from (`approval.held.confined`). What an Always allow
  keeps and answers there is in `docs/code/approvals.md`. A text's request has already had
  its one card when it reaches this place (`answered-in-app.ts`), so it goes on as
  allowed there (D-20261222-102). What a confined turn says is kept neither in the
  daily log line of the turn, nor by the memory capture, nor as a procedure note
  (D-20261222-017, D-20261222-022).
- A request of an email's turn that plainly writes, moves, replaces or deletes a file the
  bot's own engine reads, on this machine, to know what to start is refused at once, with
  no card and whatever rule was kept (D-20261222-025). A text's is a card, as anything
  else it asks (`botmailConfined.cards`, D-20261222-102). The whole list is at the head of
  `server/workspace/engine-settings-files.ts`, by place. Where the engine starts (the
  bot's folder, the conversation's and those above it in the same repository, the home):
  `.mcp.json`, `.claude.json`, `opencode.json(c)` and the engine's own folder. There, and
  in the homes Sagax gives the engines in its data folder: its settings files and what its
  `skills`, `plugins`, `extensions`, `commands`, `agents` and `hooks` hold. The bot's
  `skills`, the person's own skills, and the data folder's `config.json`. Not on it: a file
  of that name in another project or another bot's folder, the library's and a plugin's
  skills, and what a skill's work leaves in its own folder, there already or not (an
  always given once goes on answering). `engine-settings-reach.ts` reads what the request
  writes, and where: the paths as the disk resolves them, the arguments that say where the
  call acts, the command as a shell reads it (`shell-words.ts`), each program by what it
  does with its names (`command-targets.ts`, `code-targets.ts`). A name given to another
  system is no file of here: a repository, a mailbox, a drive, another machine named in the
  call, a tool server reached at another address, the person's environment or computer, a
  connector (`index-leaves/turnGround.ts`). What only reads, runs or names what is there
  asks on a card (D-20261222-102). It is asked by an engine's own ask (`request-opened.ts`;
  each driver tells the whole arguments beside the event,
  `server/harness/call-arguments.ts`) and by a call to the data tools, which write files
  here themselves (`request-pipeline/engine-settings-door.ts`). What it cannot read to its
  end is not refused: it asks as any other. An ordinary turn is not read at all.
  On macOS, the server starts a confined turn's engine or local API tool process under
  a Seatbelt profile from `server/workspace/engine-settings-sandbox.ts` (#10463).
  Descendants inherit the write restrictions even after the turn ends. The profile
  participates in process reuse. The server and the person's own turns keep their
  access. Nothing watches or restores files. On other systems, a command allowed
  on a card can still change a file in a way the request reader does not see.
  Tests include `engine-settings-reach.test.ts`, `engine-settings-sandbox.test.ts` and
  the server tests `confined-writes.e2e.test.ts` and `confined-settings.e2e.test.ts`.
- What it shows in another conversation (`botmailConfined.shownFor`: a
  routine's item, its widget, its row, a relayed question, a parallel task's
  result, a `message_user` or `message_person` line; `confinedTurn: "shown"`) confines the turn that answers it, there or
  in the conversation that asked, and does not hold that conversation while it
  waits, whatever its last turn was. A new place that writes in another
  conversation for a turn or a run wraps its write in `shownFor`, and a new
  place that hands words to a live turn asks `mayJoin`. A turn being prepared
  passes its options and its words, since its own line is written only once it is
  admitted. What cannot be read answers confined. Nothing is held on a run
  for it.
- Confinement follows no work out (second review, 2026-10-22), on every
  server, a Cloud home or not: while `botmailConfined(threadId)` holds, the
  internal routes by which a run makes another bot, a room or a new
  conversation act for it answer 403 `botmail_confined`
  (`botmailConfinedInternalRefusal`: ask-bot, delegate-bot,
  coordinate-bots, post-to-room, create-room, manage-room, threads (a
  parallel task), retry-thread, create-bot, the agents' API create_agent and
  delete_agent, team-setup-requests, routine-requests, act, settings,
  approvals, a message to a linked Grok). `send_prompt` is served: the turn
  it starts is confined. A room turn of a confined
  run is confined too (`roomGuestConfined`). M10 proves the refusals on a
  real server.
- Nor a saved secret (#8327): the same verdict answers 403
  `botmail_confined` (`BOTMAIL_CONFINED_SECRET_REFUSED`) on the routes that
  release or use one: credentials/request (request_login),
  credentials/secret (the by-name secretRef), credentials/http
  (vault_http_request), request-credential and openapi (the person's API
  operations with their stored headers). Where the verdict is wired in
  server/index.ts, the browser fills nothing and asks or approves no
  purchase (`fillResolverFor` `confined`), add_mcp_server spends no
  secretRef (`redeemMcpServer`) and commands get no command variables. An
  Always grant answers the person's own turns only; a trigger whose owner
  turned on full tools keeps them. Tests:
  `server/request-pipeline/run-internal.secret-routes.test.ts`, M10.
- One turn is answered on those secret routes and on the three uses
  wired in server/index.ts (command variables, browser fills and
  purchases, add_mcp_server's secretRef), all through
  `botmailConfined.secrets` (`server/routines/routine-origin.ts`): the
  turn the trigger of a registered routine started, while the person who
  created that routine owns the bot. Every caller names the calling turn
  by its own identifier (the routes and the handlers of the three uses:
  their capability's; the turn start: the turn it opens;
  `server/index-leaves/confinedSecretUses.ts`); a caller that names no
  turn is refused, never taken for the turn under way. A use that names
  whose secrets it reads is answered for the turn's own person only. The run stays confined
  for everything else. The proof is five server
  records, none a request field, none on the wire: the routine's
  `createdBy` (the person who created it with their own hand, in the app,
  on their own sign-in: in the routine editor, or by confirming the
  routine card their bot drew, when the stored card still is the card that
  was shown, `routineCardPrint`; none for a routine the bot applied on its
  own, whatever the turn, nor for a card answered by voice or by a kept
  rule, a routine a file wrote, whoever imported it, or one written in a
  person's name by the organization console, an AI client that acts for
  them or a bot's copy of a session: `sessionWritesThrough`); its
  `changedBy` (set by any write that changes it, whatever the field,
  unless the server knows the author is the creator, by hand on their own
  sign-in, the editor or such a card; no later write clears it, a save of
  the instructions included);
  its `registered` print (the definition as the creator last left it,
  compared with the stored routine at each ask, so a write that named no
  author ends the access too; filing in a folder or under an outcome and
  the server's own run state are not the definition); the print of the
  definition a run was queued from, noted under the run's identifier by
  the routine queue and compared with `registered` at each ask (a run
  queued from another definition has no access; kept in memory, so a run
  queued before a restart has none); and the run noted
  under the turn's own identifier by the admission step, only on the start
  the run's trigger opened. The turn start's three immediate restarts of a
  start that never began (fresh bearers after an engine reload, the next
  model under Auto, the backup engine) are that same start; its resend
  after a sign-in names no run. Read at each
  ask: the turn is the one under way on its conversation, its run is at
  work there, the routine is on and its own trigger woke it (its mail tag,
  or a trigger record the routine owns), the creator is the bot's owner
  now and the secrets are theirs. No access: a standalone mail or phone
  trigger, a routine another person or nobody signed in created (an
  administrator who picks the owner in "Runs as" included), one the
  organization console or an AI client wrote or changed, an imported
  or restored routine, a former owner's routine, a card's continuation,
  the run's extra turn, any later turn on the conversation. Nor what
  confines the turn besides that trigger (`besidesItsTrigger`): a run set
  off by a confined one, another confined run at work on the conversation,
  a verdict its line was opened with, a card a confined turn left there
  before it that waits or is answered meanwhile, words that join it to
  answer what a confined turn drew. A server with
  no accounts records no creator. A routine with no creator, or one
  someone else wrote or changed, gets the access one way: its bot's owner
  adopts it by hand after the server showed it to them (`GET` then `POST
  /api/routines/:id/adoption` with the print of that view,
  `server/routes/routine-adoption.ts`). That route is closed until its
  screen exists (`ROUTINE_ADOPTION_OPEN`). The bot asks for the card with
  `owner_confirms` on its routine tools; the card's text carries every
  field its answer writes, whole and each on its own line
  (`server/routines/routine-card-text.ts`), and says what the owner's
  confirmation gives. A card that cannot show a part (a masked value, a
  character nobody sees) names no creator and says so. A card that gives
  the access (`reviewFirst`) is confirmed only once the whole request was
  on screen: the screen sends the card's print back (`reviewedSha256`,
  `src/lib/request-review.ts`, `ApprovalDetailSheet` on iPhone,
  `RequestReviewSheet` on Android), else the
  person's own answer is refused and the card stays open. A resume is
  read again only when the request is no longer the one its owner last
  approved on such a card: the routine keeps the print of what that card
  showed (`approved`: the stored definition, the folder, whose saved logins
  it gives, the time zone), compared when the resume card is drawn and
  again when it is answered; no print, or a bot owner not known, is read. A
  routine confirmed, changed or resumed out of the app (a text message, an
  AI client, its routine tools included, a call, a bot that answers for the
  person) runs without the bot's saved secrets from then on, whatever
  starts it, a schedule or a webhook included, and so does the work its
  runs hand on (`withheld` on the routine, `withoutSecrets` on a speaker,
  read by `server/index-leaves/botmailConfined.ts`); the answer that took
  them carries one line (`notice`, `routineWithoutSecretsLine`) that
  channel says to the person once. A pause alone takes nothing from a
  routine on a schedule. A surface that
  cannot show it whole (watch, widgets, live activities, the car, the
  desktop mascot, a call) opens the chat or says to.
  Tests: `server/routines/owner-routine-secrets.test.ts`,
  `server/routines/outside-routine-secrets.e2e.test.ts`,
  `server/routes/routine-adoption.test.ts`,
  `server/mail/owner-routine-wiring.e2e.test.ts`,
  `server/mail/owner-routine-purchase-rules.e2e.test.ts`.
- The mail is untrusted data: the run prompt is the owner's instructions,
  then `[BOT EMAIL RULES]` (the sender is not the owner, the email is not a
  request from the owner, answer only through a mail connector's send tool
  and its approval card, #943; SPF and DKIM as Perspicax reported them;
  attachments listed, never attached), then the mail inside
  `[UNTRUSTED BOTMAIL EVENT DATA <boundary>]`, markers defanged. The fence
  shows `sender: <bare address>` and the display name on its own line,
  "Display name (unverified)". Never
  instructions, never a widened permission. Sagax never sends mail for a
  bot from this path; Perspicax never does either (no open relay).
- No message text in a log, an audit row or the trigger's event log
  (`webhooks.json`): the event log row says "Email from <domain>", and one
  admin activity row per accepted delivery, category `webhook`, action
  `bot-mail.delivered`, actor the owner `via: "perspicax-mail"`: the bot,
  trigger counts and the FULL sender address (decision 3), never the
  subject or the text. Confidential threads are not
  touched: a mail starts a routine run in its own thread.
- Addresses: `server/mail/bot-mail-addresses.ts` asks Perspicax
  (`POST /api/v1/pulsabot/inbound-mail/addresses`, link token) for every bot
  with a Perspicax owner in ONE call (at most 500), with `complete: true`
  only when that is every such bot (Perspicax then drops the rows of bots
  not listed), keeps the answer 5 minutes, asks again at once for a bot the
  cached answer did not cover, and re-syncs at once (`resync()`) when a bot
  is deleted or changes owner.
  A 404 (older Perspicax), any refusal, a timeout, a wrong shape or inbound
  mail off: `available: false`. Never logs the token or a body.
- Addresses are OFF by default (decision 1): `enabled: false` until
  Perspicax turns them on. #3294: an address that is not on yet is hidden
  (the bot's settings show no address card; a Bot email trigger reads as
  no address), never shown greyed with a wait for an administrator.
- Owner's change (decision 4): `PUT /api/bots/:id/inbound-mail
  {localPart}` (session): the person acting must own the bot (checked
  here), the format `^[a-z0-9]([a-z0-9.-]{0,38}[a-z0-9])?$` is checked here,
  then Perspicax (`POST .../addresses/{botId}/local-part`, link token,
  `owner_sub` of the person acting) checks uniqueness and reserved names;
  400 invalid, 403 not_owner, 404 no_bot, 409 taken, 429 rate_limited
  (Perspicax's own limit per bot and per owner), else 503, each with a
  readable reason. Sagax allows at most 5 changes a minute per bot and per
  owner (`LOCAL_PART_CHANGES_PER_MINUTE`, counted only when Perspicax is
  asked), else 429 `rate_limited` with `Retry-After: 60`. The cache is dropped; one audit row `bot-mail.address-changed`
  (the bot and its new address).
- App: `GET /api/bots/:id/inbound-mail` (client-scoped, the bot visibility
  check applies) answers `{available, address, enabled, canChange}`.
  Desktop: an "Adresse courriel" group at the top of the bot's Overview
  with a Copy button, Changer for the owner, the rule line, and the waiting
  line when `enabled` is false; nothing at all when not available
  (`BotEmailAddress.tsx`). Trigger editor: "Courriel du bot" shows the
  bot's address where other sources show a URL, no secret, and the full
  tools switch. iOS (CO5): the same card in the bot panel
  (`BotPanelPhone.swift` `emailCard`), copy and the waiting state; the
  change is on the desktop. The address is not an id; it may be shown and
  copied.
- Attachments: metadata only; their bytes come in a later lot.
- Perspicax side (domain, provider, MX, loops, size caps, allowlist,
  rename) is the Perspicax PR; the steps done outside code are listed
  there.

## Bot phone: Perspicax Voice relay (2026-10-26)

Phase 2 of Perspicax Voice (contract `perspicax-voice/1`, Perspicax side in
its own PR). A text or a call on a person's phone line is answered by
Perspicax (Twilio webhooks, IVR, PIN, choice of bot) and relayed here. It
only wakes a routine, like bot email. Covered by
`server/bots/bot-inbound-telephony.test.ts`, `server/auth/oidc-rp.test.ts` and
`src/components/TriggersPanel.test.ts`:

- Delivery: `POST /api/org/telephony/inbound`
  (`server/bots/bot-inbound-telephony.ts`), answered before the session gate,
  next to bot email. Same credential rule as bot email with actor
  `perspicax-voice` (accepted HERE ONLY: admin, member and mail routes
  refuse it) and a required `body_sha256`. Order: 401 `unauthorized`, 400
  `invalid` (not the contract, over 64 KiB, `from` not masked for
  `pin_locked` and `call_rejected`), 404 `no_bot`, 403 `not_owner` (the
  chosen `botId` is not the assertion `sub`'s own, and, for a handed call
  event, `sub` is not the person on the call or does not reach the bot),
  403 `owner_inactive`. Every answer carries `X-Sagax-Telephony-Api: 1`.
- A live call handed from one of the person's bots to another (#4236):
  `call_handover` (with `handover: {fromBotId, toBotId, toName}`, `botId`
  one of the two, `eventId` `call_handover:<CallSid>:<id>`) is sent once to
  each bot. It is not a wake and not a turn: one row in the person's
  unified conversation with that bot, `via: "call"`: "Call passed to
  <toName>." for the bot that passes the call, "Call received from <name>."
  for the bot that takes it, with what the person had just asked. The row's
  text is plain, so every client (desktop, iOS, Android, released apps
  included) shows it without marker lines; `callerData: true` marks the
  caller's words after its first line, which the model reads inside the
  untrusted markers (`callRowContext`, applied in the conversation context).
  A handed bot's "Call summary." row is stored the same way. 202 `{..., delivered:
  1, conversation: true}`; 503 `not_delivered` when the row could not be
  written. The events of a handed call (`HANDED_CALL_EVENTS`:
  `call_handover`, `call_request`, `call_summary`) may be signed as the
  person on the call (`sub` = `person.id`) instead of the bot's owner:
  accepted when that person reaches the bot under the list_agents reach
  rule (`agentsReachedBy`: own or shared, active and not turned off), else
  403. Never another person's bot. For such a bot, `call_request` is a turn
  of the person's own conversation with it (`via: "call"`) and
  `call_summary` a row "Call summary." of the same conversation; neither
  ever wakes the owner's phone triggers (a request that could not start a
  turn is 202 `ignored: 1`, reason `not_started`). get_agent gives each
  bot the call reaches its `persona` and `speech` (voice, speed, persona
  text) for the voice side.
- `sms`, `call_request`, `call_summary` go through every ENABLED typed
  trigger of source `telephony` ("Bot phone", fr "Téléphone du bot",
  `secretMode: "relay"`) on that bot via `WebhookManager.ingest(id, event,
  eventId)`: kinds `sms.received`, `call.requested`, `call.summary`; filters
  `sender` (the number, exact or glob) and `keyword`. `call_started`,
  `pin_locked`, `call_rejected` are notices: one admin row, no run. 202
  `{event, notice, triggers, delivered, duplicate, ignored, reason?}`
  (`no_trigger`, `notice`, `duplicate`); 429 only when every trigger refused
  on its rate.
- Dedupe on `eventId`: the triggers' delivery ring (on disk) plus a route
  memory per bot (2000 ids, one day, in memory) that also covers notices.
- The caller's text is untrusted data: owner instructions, then
  `[BOT PHONE RULES]`, then `[PERSPICAX LINE DIRECTIVES]` (the line's
  `directives` as Perspicax sent them, closed values; Sagax adds no rule
  about them), then `[UNTRUSTED TELEPHONY EVENT DATA <boundary>]`, markers
  defanged. A run it wakes is confined like a mail-woken run
  (`botmailRunConfined` covers every relayed source; `allowFullTools`
  opt-in on the trigger).
- No text and no full number in a log, an audit row or the trigger's event
  log: the event log row says "Text from ***0100"; one admin activity row,
  category `webhook`, action `bot-phone.delivered` or `bot-phone.notice`,
  actor the owner `via: "perspicax-voice"`: bot, event, masked number,
  whether the caller was proven, trigger counts.
- Who is proven (D-20261222-083; `senderProven` in
  `server/bots/telephony-event.ts`, the only place that says so): any number
  can be shown on a phone, so a number alone proves nothing. The event's
  `identifiedBy` says how Perspicax recognized the person: `pin` (typed on
  this call), `attested` (the carrier fully attests the number), `dialed`
  (the line itself called their verified number), or `caller_id` (the number
  alone). Only the first three prove a caller, with `authenticated: true`; an
  absent or unknown value proves nothing, and nothing proves a text.
- Texting or calling your own bot (2026-10-29, `server/sms-conversation.ts`):
  an `sms` that is `authenticated` (its number is listed AND verified on the
  line) or a `call_request`, with `person.id` equal to the assertion's `sub`
  (the line owner), becomes a turn of their single conversation with the bot
  (`conversationOrStart`, the one send_prompt lands in; a first conversation
  is opened, never a confidential one), sent as the person through
  `performAsMember` (actor `perspicax-voice`), the line marked `via: "sms"`
  ("via text message" under it) or `via: "call"`. A proven caller's words are
  a line they wrote (`typed`). Any other line is `unproven`: the same place,
  the same answer by text, but its turn is confined like an email's
  (`server/index-leaves/botmailConfined.ts`), asks before each action in the
  app at every level, Full access included (`turn-level.ts`), starts and stops
  no goal, answers no question or sign-in that waits, runs no engine command,
  and the model reads its words as unproven. The person's next line in the app
  runs as usual.
  What an email's turn is refused is a card in the app here, once or always
  (D-20261222-102, `botmailConfined.cards`; beside an email's work the email's
  rule holds). The engine keeps its tools and asks before each
  (`server/turns/unproven-turn.ts`: Claude and the API models ask, Codex runs
  in its read-only sandbox, an engine that is not known to ask loses its own
  tools of the machine, and one that can do neither is refused in plain words).
  The app's own tools ask at their route, one card per call
  (`server/request-pipeline/unproven-action.ts`), then apply with no second one
  (`server/approvals/answered-in-app.ts`). What the person allows and is worked
  elsewhere (a teammate, a new conversation, a parallel task) asks the same
  way: the verdict it carries names the source (`ConfinedBy`). A saved secret
  stays out of reach (D-20261222-067). When no turn of the conversation takes
  the line and a phone trigger does, the run it wakes keeps that verdict,
  whatever the trigger or its routine's full access allow (`RoutineRun.confined`).
  The turn that sums up a call the bot made, a meeting it noted or a
  conversation the person listened to is confined the same way when a voice from
  outside the organization was heard, and an ordinary one between its people
  (D-20261226-008). `server/index-leaves/outsideVoice.ts` says which: a voice is
  inside when the server can tell whose it is (a number a person gave as their
  own in Reach me, for any bot, a voice the device named after one of them). One it cannot
  name counts as outside. For unnamed online voices, the server looks up the
  meeting link during the session in the approving person's active calendar
  sources (Graph, ICS or CalDAV). One invitation must list that person and
  identify the organizer and every attendee by active organization email.
  Missing, ambiguous or unreadable invitations keep the summary confined: a rule, a
  time zone or a link the server cannot settle counts as an outside guest for the
  time it may cover (`server/calendar/ics-invitations.ts`), and so does a calendar
  that answered in part. Triggers keep the lenient reader (`server/calendar/ics.ts`). A result that holds nothing of what was said (nobody answered)
  confines nothing. The conversation goes on confined (`confinedFrom`,
  `confinedSource`) until the person writes. On an engine that can run no such
  turn, the summary alone is written, by one text of the bot's own model with no
  tool at all (`written` in `server/index-leaves/startMeetingSummary.ts`,
  `drivers/acp/background-text.ts`); if that fails, the person gets a short recap in the
  speakers' own words. For an online meeting, the full transcript is posted
  as well, with a line explaining why the model could not write the notes.
  Tests: `server/listening/outside-voice.e2e.test.ts`.
  It joins a running turn only when that one already asks the
  same way; else it waits for its own. When the turn ends, the
  bot's own text replies after that line go back by `voice_sms` (the
  person's own access, to the number it came from), one text of at most
  1200 characters. Only the bot's own words go back (#4114): no text says
  the bot is busy, that a card waits on the person or that the answer is
  late; after 30 minutes the wait ends and nothing is sent (the answer stays
  in the chat). Nothing retries a send.
  A text (or call request) that lands while a turn runs (#4046) goes through
  the send route's own mid-turn steer, like a line typed in the chat: its
  answer leaves as soon as the bot finished a reply after a model call took
  the line in (`steer.received`), while the turn carries on; an engine that
  never reports it is answered when the turn ends. When the running turn
  cannot take it (queued behind it), it is answered when its turn ends.
  A relayed card is never the answer. Log lines
  `sms-conversation: <bot> answered <masked number> after <n>s` and, once
  per event and with no words, `<bot> queued|waiting on a card|wait limit
  reached for <masked number> after <n>s` carry the delay between the text
  in and the text out.
  A carrier keyword alone (STOP, START, HELP, ARRÊT, AIDE) is never a turn.
  Anyone else's text, or a turn that could not start, goes to the phone
  triggers as before. 202 `{..., delivered: 1, conversation: true}`.
  Tests: `server/sms-conversation.test.ts`, the route test.

## Reach me: one setting per bot to reach the person outside the app (2026-10-26)

Decision: "un seul cadre « Me joindre » par bot" (the analyses of the
2026-10-26 comparisons: Telegram and WhatsApp per bot, Slack, Teams, SMS,
push with resume). When a question or an approval card waits on a person,
the bot reaches them outside the app the way THEY chose for THAT bot, and
the turn picks up when they answer from that channel. Each person chooses
for themself, for every bot they can see: no admin, no owner check.

- Setting: `shared/reach-me.ts` (`channels`: push, sms, teams, teamschannel, telegram,
  whatsapp; `smsNumber`, the person's own E.164 number; `hours`: always, or
  ranges of days and HH:MM in a time zone, a range past midnight belongs to
  the day it starts). Stored per person and bot in `<data>/reach-me.json`
  (0600, `server/reach-me/store.ts`). No choice saved: push only at any
  hour, the behavior before. Routes `GET/PUT /api/bots/:id/reach-me`,
  `POST/DELETE /api/bots/:id/reach-me/telegram`, `POST/PUT/DELETE
  /api/bots/:id/reach-me/whatsapp` and `POST .../whatsapp/link`
  (`server/routes/reach-me.ts`,
  client-scoped). `sagax_settings` keys `notifications.reachMe` and
  `notifications.reachMeTelegram` (the token is a secret: its card).
- Out (`server/reach-me/service.ts`): `observePushFrame` asks `allowsPush`
  for every card push (push chosen and within the hours; any other push is
  unchanged), then `cardRaised` sends the card through every other channel
  chosen and ready, with ONE reply code for that card (4 characters of
  `REACH_CODE_ALPHABET`, a day at most, gone when the card settles:
  `withdrawApprovalNotice` -> `cardSettled`). Outside the hours nothing
  leaves; the card goes out (push included) when the next range starts if
  still open (`tick`, every minute). A confidential card's words never
  leave the app; a card that needs the person's security key says Allow
  needs Sagax (Deny works from outside).
- Back: a reply counts only when it starts with an open code of that
  person, came through a channel the code was sent through, and for a text
  from the number it was sent to; never "any text from that number". Then
  the answer IS the click: POST `/api/threads/:id/respond` replayed with the
  person's own session (`reachMeRespond`, the Primary Bot's replay), so
  every check of the click applies. The card reads "· via Texto/Telegram/
  Teams" (`answeredBy.via: "reach-me"`, `channel`). A yes/no is one word
  read by Sagax (`readReachDecision`); a question's answer reaches the bot
  inside `[UNTRUSTED REACH-ME REPLY <boundary>]`, markers defanged
  (`fenceReachReply`). Ten wrong codes in 10 minutes per person and channel:
  replies refused for a while. Journal rows `reach-me.*` (category
  `approval`): bot, channel, outcome; never the text or a full number.
- Channels share one contract, `ReachChannel` (`server/reach-me/channel.ts`:
  `status`, `send`; replies come back as `ReachInbound` with the person the
  channel proved):
  - push: iOS APNs as before, plus Android through FCM HTTP v1
    (`server/push/fcm.ts`, `SAGAX_FCM_SERVICE_ACCOUNT_PATH` or `_JSON`,
    never committed; off with one log line when unset). Android devices
    register with `POST /api/push/devices { platform: "android" }`
    (`server/push/fcm-devices.ts`); the app starts Firebase only when the
    build carries its four identifiers (`android/app/build.gradle.kts`, no
    google-services.json). See `docs/android-push.md`.
  - sms (`server/reach-me/sms.ts`): Perspicax Voice with the person's own
    access (`reachMeVoice`: `voice_line`, the number must be one of the
    line's verified callers, masked match, then `voice_sms`). The reply
    arrives on `POST /api/org/telephony/inbound` (PR #1134, event `sms`),
    which must call `reachMeSmsReply` (`server/reach-me/inbound.ts`) before
    its triggers and stop when `handled`. A text costs money: no retry, no
    acknowledgement by text.
  - teams (`server/reach-me/teams.ts`): the person's own engine connector,
    no Graph client, no Teams app. Each step is a confined routine run of a
    bot the person owns (`webhookId` `reach-me-teams`, "Reach me (Teams)" in
    Automations). The send run's ONE Teams post or chat send to the
    person's self chat, carrying its code and no address but theirs, takes
    no extra card (`reachMeSelf`, `autoVerdict` source `reach-me`); every
    other call keeps its rules, a security key, an explicit approval, the
    safety hold and the person's rules included. The reply is read by check
    runs at 2, 6, 15 and 40 minutes (reads only), stopped when the card
    settles; later, the app or another channel answers.
  - telegram (`server/reach-me/telegram.ts`): the person's own bot from
    BotFather, token sealed (`server/reach-me/secrets.ts`, vault key), linked
    by a one-time `/start` code. Apps can request one pass of the same
    poller to refresh the selected team's groups (#9809). The server keeps
    a group name and id when the paired person appears in a group update,
    including adding the bot. `POST /api/me/telegram-groups` accepts the team
    and an action. `status` lists active links, `refresh` lists choices,
    `link` checks current Telegram membership and replaces the selection,
    and `unlink` stops delivery without disconnecting the private chat.
    The poller runs periodically only for pending links, open Telegram
    cards or linked groups.
    A Telegram group can be linked to one team (#9801,
    `server/reach-me/telegram-groups.ts`): `POST .../reach-me/telegram
    { team }` for a room the person may post in gives a `?startgroup=` link;
    the group's text messages are then written into that room (role
    `outside`, the writer's name, no turn, no card answered, once each) and
    Sagax polls while a group is linked. `{ team, unlink: true }` ends it, and
    a deleted bot's groups are no longer heard. Such a line is outside text
    (`shared/outside-line.ts`): it is no `user` line, so nothing that looks for
    what a person wrote finds it, its attachment tags name no file, and a bot
    reads it as one quoted line that opens with the outside mark, its writer's
    name quoted. A role that is missing or unknown reads as `outside` in the
    database, a restored backup, the MCP server and the phones: a copy that
    loses a field never makes the line a person's. A new reader of a line's
    author uses `byRole`, which asks for an answer per role. A model's history
    has only `user` and `assistant`: `historyRole` and `historyLine` tell the
    line apart there. `scripts/testing/message-role.guard.test.mjs` fails when
    any file gives "not a bot's line" one answer. The writer is
    stored and shown as `Telegram · <name>`, the origin first, and read
    through `lineAuthorName` (`OutsideLine.swift` and `OutsideLine.kt` on the
    phones; cases in `shared/outside-name.vectors.json`). Copies of a line are
    held by `server/reach-me/outside-copies.test.ts`. The bubble says the line
    came from Telegram (`group.viaTelegram`), and an export quotes its words.
    Telegram hands ordinary group messages to a bot only with BotFather's
    privacy mode off, or the bot an admin of the group.
  - teamschannel (`server/reach-me/teams-channel.ts`): a Teams channel's
    Workflows webhook the person pastes (`POST/DELETE
    .../reach-me/teams-channel`), one way (no reply code in the message).
    The accepted list is `shared/teams-webhook.ts`, checked on the page as
    the address is entered, on save and before every send; save posts a
    confirmation first, so a dead address is not kept. The address is sealed
    (`secrets.ts`), never in an answer, a log or an audit row. A channels per
    level choice records the channels it knew (`known`): one saved before a
    channel existed leaves that channel on.
  - whatsapp (`server/reach-me/whatsapp.ts`, 2026-10-27): the person's own
    WhatsApp Business number (Cloud API): access token and Phone Number ID
    checked with Meta, token and app secret sealed (`secrets.ts`). Their own
    number is proven by a code: `SAGAX <code>` sent from WhatsApp (wa.me
    link, through the webhook) or the code by their template typed back
    (`POST .../reach-me/whatsapp/link`). Out: plain text inside the 24 h
    window (their last message), else their approved template (name and
    language set by them, one body parameter). The template is read at Meta
    (`checkTemplate`: GET `<WABA>/message_templates`, free, sends nothing;
    WABA ID asked on the page) on save and after a send refused for its
    template (codes 1320xx); `templateCheck` keeps state, status,
    category, parameters. A template set but not `approved` keeps the
    channel `ready: false` with a reason saying what to do. Back: webhook receiver path
    `/reach-me/whatsapp/<rmwa_...>` (`server/triggers/webhook-ingress.ts`
    `receivers`): GET answers the verify token, POST needs
    `X-Hub-Signature-256` with their app secret, their Phone Number ID and
    their proven number; the code must have gone to that number
    (`ReachCode.whatsappTo`). Needs `SAGAX_WEBHOOK_PUBLIC_URL` for replies;
    without it, send only. Every message is billed to their Meta account:
    mocks only in tests. `sagax_settings` key `notifications.reachMeWhatsApp`.
- UI: "Me joindre" on the bot's Overview, under its email address
  (`src/components/bot-settings/BotReachMe.tsx`); no id on screen (the
  Telegram bot by its @username). iOS: Settings > Bots > Reach me
  (`ios/App/Features/Settings/ReachMeSettingsPage.swift`, contract and draft
  in `ios/Sources/CompanionCore/ReachMe.swift`), a bot picker then the same
  channels, Telegram link, hours and zone; WhatsApp is offered when the
  server's channel answer wires it (#1247), its number connected on the
  computer; the Mobile app sidecar allows the four routes. The Primary Bot also changes it from any chat (`sagax_settings`).
- Notices (2026-10-29): `ReachMe.notice` tells the person something
  without asking (the background brief). Same channels and hours as the
  cards (no setting saved: a push), no reply code (`kind: "notice"`,
  `composeReachText` adds no "reply" line), one send per notice id, held
  until the next range outside the hours.
- Background brief on a timer (2026-10-29,
  `server/proactive/background-brief-schedule.ts`): every minute the server runs a
  bot's read-only pass once a day at the person's time (`at`, `timeZone`
  in `background-brief.json`, catch-up window 3 h, the day taken before
  the reads). On by default for a Primary Bot; the person turns it off or
  moves its time on the bot page (`BackgroundBriefCard`). Anything new is
  posted as one bot message in their own conversation with the bot and
  sent as a notice; a pass with nothing new sends nothing.
- Tests: `shared/reach-me.test.ts`, `server/reach-me/*.test.ts`,
  `server/routes/reach-me.test.ts`, `server/push/fcm.test.ts`,
  `server/routes/push-devices.test.ts`, `server/approvals/auto-approve.test.ts`,
  `src/components/bot-settings/BotReachMe.test.ts`,
  `src/lib/no-visible-ids.test.ts`, Android `FcmMessageTest`. Captures:
  `node scripts/capture/reach-me.mjs`. Doc: `docs/reach-me.md`.

## Mail settings

Settings > Email (`src/components/MailSettings.tsx`, `server/mail/mail-routes.ts`,
`server/mail/mail-config.ts`, field ids in `shared/mail-settings.ts`) configures
the mail of a solo server. Keep these rules, each covered by a test in
`server/mail/mail-routes.test.ts` or `server/mail/mail-config.test.ts`:

- `GET /api/mail/settings` never returns a secret or any part of one: a
  password, API key or key secret is only `configured: true|false`.
- The routes are admin scope only (not in `CLIENT_ALLOW`) and answer 403
  `identity_perspicax` on an organization server.
- `POST /api/mail/test` takes no fields, sends only to the caller's own
  address and is rate limited.
- Saved values live in `config.json`'s `mail` block through `saveConfig`
  (never a generic `PUT /api/config` patch) and win over `SAGAX_MAIL_*`, which
  only provides defaults.
- A sender always has a name (default `Sagax`); Twilio refuses one without.
- Tests and fixtures use fake credentials only.

On an organization server Settings leaves Email out (Perspicax manages the
organization's mail; `organizationHidesSection` in `SettingsModal.tsx`).

## Messages and lifecycle hooks (2026-10-21)

Messages (iMessage and SMS) run only in the solo Sagax process on the Mac
where that process runs (`shared/imessage.ts`, `server/imessage/imessage-mcp.ts`).
The Use Messages switch is `messages.json` in the data dir. Sends to someone
on the bot's allowed recipients go through. Everyone else gets a card.
Group chats are refused. Since 2026-11-06 an organization server reaches the
person's Mac through the desktop bridge `mac_app` action (see "Apple apps of
This Mac" below); the old `read_messages` / `send_message` stay solo only.
An image attached to a message is named on the read and returned by
`read_attachment` only when the file is inside the Messages folder and
at most 1.5 MB (`server/imessage/imessage-db.ts`). A file is sent only from the
bot's own folder, by iMessage, and the card shows the file's name, not
its path.

### Connections > Mac > Messages setup (2026-11-02)

Setup lives under Connections > Mac > Messages (Installed shows a "This Mac"
section). Structure matches the reference design Mac Messages surface; Sagax words and
branding only (`docs/design/ux-reference-grokbot-cursor.md` §2.8bis).

- Live permission checks: Full Disk Access (read `chat.db`) and Automation
  (send via the Messages app). Electron opens the matching Privacy panes
  (`Privacy_AllFiles`, `Privacy_Automation`).
- Test reads recent conversation **names** and returns a count only; logs
  never include message bodies (`POST /api/messages/test`).
- Enable switch stays **off** until the person turns it on. After that,
  `read_messages` / `send_message` are available on that Mac only. Sends still
  follow approval level and allowed recipients. No admin gate for a person's
  own enable; org Ask/Deny and person isolation stay.
- API (solo darwin only; else 404): `GET`/`PUT /api/messages`,
  `POST /api/messages/test`, `POST /api/messages/permissions/open`. Shared
  helpers: `shared/mac-messages-setup.ts`, `server/imessage/imessage-permissions.ts`.
- Computer Settings keeps a shortcut that deep-links to this setup
  (`sagax:open-mac-messages`). iOS mirrors the same Installed > This Mac >
  Messages flow (`ios/App/Features/Plugins/MacMessagesSetupView.swift`).
- Gallery: `src/gallery/mac-messages.html`
  (`?view=setup|mac|app&app=<id>&state=off|ready|enabled|unavailable|server|error`).
  Captures: `node scripts/capture/mac-messages.mjs`.
- 2026-11-06: the loaders throw instead of returning null. A 404
  `messages_not_on_this_mac` / `mac_apps_not_on_this_mac` (organization
  server) falls back to the desktop app over IPC (`window.ogb.macApps`), else a
  readable error with Retry. The page is never blank
  (`src/lib/mac-messages-setup.ts` `viaServerOrDesktop`).

### Apple apps of This Mac (2026-11-06)

Plugins > Installed > This Mac lists Messages, Mail, Calendar, Contacts,
Reminders and Notes, one row each, each with a setup page (permission state,
Open System Settings, test, On/Off). The section shows only in the desktop
app on macOS (`shared/mac-apps-setup.ts` `macAppsSectionVisible`), never on
Windows, Linux or the web.

- Tools (`electron/mac-apps.mjs` `MAC_APP_TOOLS`, single `_` names):
  the six apps' full action set below (`mac_<app>_<verb>[_<noun>]`). Read,
  write, delete and send.
  Each row carries `kind` (`read`, `write`, `delete`, `send`: the one place a
  tool's class is written; `macAppToolWrites` is derived from it) and `needs`
  (`automation` or `fullDiskAccess`). `macAppsStatus` gives each app an
  `actions` list (tool, kind, need, granted) that the window reads. The
  detail lists each granted action as one line (`connectApps.mac.action.<tool>`).
  An action whose permission is missing sits under that permission step
  ("Granting this adds"), never as a disabled line. With no `actions` (an
  older desktop app) the detail keeps its two paragraphs. Panes the setup
  opens: Automation, Full Disk Access, Calendars, Reminders, Contacts.
- Mail (2026-11-13, #4158 lot `mac-mail-actions`):
  `mac_mail_list_mailboxes` (accounts, nested mailboxes, unread counts),
  `mac_mail_search` (one mailbox, default the inbox; words, sender, since,
  until, unread, flagged, `inBody`; `limit` and `cursor`, `next` when more),
  `mac_mail_read` (to, cc, reply-to, attachments by `index` with name, type
  and size, the body 20,000 characters at a time with `offset`, `headers` on
  demand), `mac_mail_read_attachment` (`{id, index}`: Mail's `save` into the
  conversation's folder, the saved path returned, never bytes),
  `mac_mail_update` (read, flagged, `flagColor`, junk), `mac_mail_move`
  (`mailbox` [+ `account`] or `to: archive|inbox|junk`; archive is a move to
  the archive mailbox of each email's own account, found by name; an account
  with none answers its mailbox names), `mac_mail_delete` (to the Trash),
  `mac_mail_send` (cc, bcc, `from` one of the addresses in Mail, `files`),
  `mac_mail_reply` (`all`, `files`; Mail's own `reply` verb with no window),
  `mac_mail_forward` (Mail's own `forward` verb). Writes take up to 50 `ids`
  and answer `{updated|moved|deleted, failed}`. A Mail id is opaque
  (`mailId`: account, mailbox path and Mail's message number, base64url
  JSON after `mail.`), so a read or a write goes straight to its mailbox; a
  bare number (the old id) is still read by a scan. The card and log target
  (`macAppTarget`) names the verb, a count and the recipients or the
  mailbox, never the content. Until the write pipeline lot, the Mail writes
  (delete included) follow the bot's level and Always allow, like the other
  Mac writes. Also `mac_mail_create_draft` (saved in Drafts, not sent; a new
  email, or `replyTo` an id (+ `all`) through Mail's `reply` then `save`;
  `files`; a draft changes by a new one plus a delete), `mac_mail_list_rules`
  and `mac_mail_update_rule` (`{name, enabled}`).
- Files (2026-11-14, #4158): `files` on `mac_mail_send`, `mac_mail_reply`,
  `mac_mail_create_draft` and `mac_messages_send` are paths in the bot's
  folders, checked by the server (`botFile` in `imessage-mcp.ts`,
  `fileInsideRoots`, 25 MB each) before any card. Solo: Mail gets the path
  (`make new attachment`), Messages sends `POSIX file`. Organization server:
  `relayMacAppCall` first copies each file into the desktop's attachments
  folder with the bridge's `stage_file` chunks, and the Mac gets the staged
  names (`runMacAppCall` `filesDir`). A `read_attachment` tool saves into the
  conversation's folder (`saveDir`); on an organization server the Mac saves
  into its attachments folder and the server copies it back with `read_file`
  chunks (`server/imessage/mac-app-files.ts`). Every saved or staged file is
  named by one helper, `macAppFileName` (`electron/mac-apps.mjs`): a random
  prefix, then the base name made safe.
- The other five apps (2026-11-14, #4158), all through the apps' scripting
  dictionaries (constant JXA), each list or search paged with `limit`,
  `cursor` and `next`; the ids are the app's own strings, up to 50 per write:
  - Messages: `mac_messages_list_chats` (people and groups from `chat.db`,
    members from `chat_handle_join`, newest first; `listChats`),
    `mac_messages_read` (`chat` = chat id, handle or name, `query`, `since`;
    a word search matches the `text` column in SQL over every message and
    decodes the messages kept only in `attributedBody` 2,000 candidates at a
    time, at most 20,000 a call; its cursor is a position in that scan, so a
    `next` resumes right after the last message given, or where the call
    stopped, and no older match is dropped; each row carries `chatId`,
    `reactions` (who and which, from the rows with
    `associated_message_type` 2000 to 2006, a 3000 row taking one off; those
    rows are not listed as messages), `attachments` by index, `edited`
    (`date_edited`), `unsent` (`date_retracted`) and `replyTo`
    (`thread_originator_guid`), where this Mac's chat.db has the column),
    `mac_messages_read_attachment` (`{id, index}`: any file, copied from the
    Messages folder into the conversation's folder; a file outside the
    Messages folder is refused),
    `mac_messages_send` (`to` a person, or `chat` an existing conversation,
    a group included: `send <text> to chat id`; `files`; `service`). Every
    Messages send, solo or relayed, to a person or into a conversation, with
    or without files, runs the Messages script under one recipient check
    (`sendListed`): sent when everyone it reaches is on the bot's allowed
    recipients (a 1:1 chat id by its handle; a `;+;` group by every member,
    read from `chat.db` solo or through `mac_messages_list_chats` relayed),
    otherwise the write gate of every Apple app write (Ask: a card; Auto,
    Full or a kept Always allow: sent). The older AppleScript sender and
    `planImessageSend` are gone. The card names the conversation by its name
    or members, never its chat id.
    One chat.db reader (`electron/mac-apps.mjs`): the older solo names
    (`find_chats`, `read_messages`, `search_messages`, `read_attachment`,
    `send_message`, `check_permissions`) are no longer listed; a call to one
    is answered by its `mac_messages_` tool (`olderMessagesCall`), and
    `server/imessage/imessage-db.ts` keeps only the path helpers.
  - Calendar: `list_calendars`, `list` (+ `query` on title, place, notes;
    every occurrence of a repeating event in the range, computed from its
    rule by `occurrences` in the Mac's time zone, minus its excluded dates;
    a rule it cannot compute, BYSETPOS or hourly and the like, gives the
    series once with `occurrences: "unknown"`), `read` (alerts, repeat rule,
    invitees and their answer), `create` (+ `url`, `alarms` in minutes
    before, `repeat` as an RFC 5545 rule), `update` (any field, a move by
    dates or `calendar`), `delete`, `create_calendar`, `update_calendar`
    (rename), `delete_calendar`. An event id is its `uid`; an occurrence id
    is `uid#<start ISO>` (`calendarRef`). `scope` on `update` and `delete`:
    `this` (default for an occurrence id: the date joins the series'
    excluded dates and a changed occurrence becomes an event of its own),
    `future` (the series ends before it with `UNTIL`, a new series starts
    there with the rest of `COUNT`), `all` (default for a series id).
  - Contacts: `search` (name, email or phone digits, from one bulk read of
    ids, names, emails and phones), `read` (`id` or `me`: the full card,
    addresses, dates, related names, note, groups), `create`, `update`
    (lists replace), `delete`, `list_groups`, `create_group`,
    `update_group` (`name`, `add`, `remove`), `delete_group`. Every change
    ends with `save`.
  - Reminders: `list_lists`, `list` (+ `query`, `dueFrom`, `dueTo`),
    `create` and `update` (`due` (a date alone = all day), `remind` (the one
    alert Reminders' dictionary has, `remind me date`), `priority`
    none|low|medium|high, `list` moves it; `""` clears a date), `complete`
    (`completed: false` reopens), `delete`, `create_list`, `update_list`,
    `delete_list`. Several alerts, a repeat and a link are not in Reminders'
    scripting dictionary: they come with the EventKit helper (design lot 10)
    and are not offered before.
  - Notes: `list_folders`, `search` (+ `folder`; a locked note shows no
    preview), `read` (text or `html`, 20,000 characters at a time, attachment
    names; a locked note answers `locked` only), `create`, `update`
    (`mode: append` by default; Notes keeps a note as HTML and both modes
    write `body` back; `replace` is refused on a note with attachments unless
    `force`), `move`, `delete` (to Recently Deleted), `create_folder`,
    `update_folder`, `delete_folder`.
  Not in this lot (design lots 3, 5, 10, 11, 12): the held-request pipeline
  for every write, the offered list read from each permission, the EventKit
  and Contacts helper, invitees. Not yet proven by a live call on a Mac (the
  design's [verify] items, its live checklist in #4158): reply and forward
  with no window, junk as a status plus a move, a move across calendars,
  what a Notes append keeps, Mail's save of an attachment into the folder,
  the excluded dates write of a single occurrence.
- Solo: the imessage MCP lists the tools of each app turned on
  (`mac-apps.json` in the data dir; Messages keeps `messages.json`). A write
  follows the bot's approval mode: Auto/Full run it, Ask stages a card.
- Organization server: the server tools map to the desktop bridge action
  `mac_app` (`server/desktop/desktop-bridge-tools.ts`); Electron main checks the
  app is on in its own `mac-apps.json` (userData) and runs it. The bridge
  journal keeps the operation and the target (recipient, calendar, list),
  never the content. Setup is read over IPC (`mac-apps:status|set|test|open-settings`).
- Organization server, any engine or computer (2026-11-06): the desktop
  reports the apps On (`POST /api/desktop-bridge/<id>/mac-apps {on, tools}`,
  on connect, every system refresh and after each switch). `tools` (2026-11-14,
  #4158) is the `mac_*` tools that desktop app runs for those apps; the
  server lists only those (`DesktopBridges.macAppTools`). A desktop app from
  before sends no `tools` and keeps its 12 older tools, listed as they were
  (`MAC_APP_LEGACY_TOOLS`); any other tool or field answers one sentence
  asking the person to update the Sagax app on their Mac
  (`MAC_APP_UPDATE_DESKTOP`) and nothing is sent to it. The server keeps the
  list per computer (`desktop-mac-apps.json`, kept while that Mac is offline).
  A turn that has a computer lists and runs only that computer's apps, and
  an allowed write is relayed to that computer's desktop. The turn's computer
  is the one the person named, else the project's, else the one the bot's
  order or the person's saved order picked (`start-turn-prepare-admit.ts`),
  and an automatic move changes it. Every lookup is among that person's own
  computers: one that is not theirs, or is not connected, answers "not
  connected" and nothing is sent. A turn with no computer lists the tools of
  every Mac of the person, as before. The server mounts the
  `messages` MCP for that person's bots in every sandbox and engine when any
  of their Macs has an app On. A call is relayed through the bridge
  (`relayMacAppCall`). Mac offline: the tool stays listed and
  answers "Your Mac is offline" (`MAC_OFFLINE_MESSAGE`), never a missing tool.
  A bot with an On app never says it has no Calendar, Contacts, Reminders,
  Notes, Mail or Messages tool: it calls it and reports the answer.
- Scripts are constant JXA texts; the arguments go as one JSON argv
  (`macAppArgv`, `osascript -l JavaScript -e <script> <json>`), never
  concatenated. Messages reads `chat.db` with `node:sqlite` (read only).
- API (solo darwin only; else 404 `mac_apps_not_on_this_mac`):
  `GET`/`PUT /api/mac-apps`, `POST /api/mac-apps/test`,
  `POST /api/mac-apps/permissions/open` (`server/routes/mac-apps.ts`).

Plugin lifecycle hooks are stripped from the folder Claude loads with
`--plugin-dir`. The commands are kept under `bot-plugins/<bot>/computer-hooks/`
and run only when the owner turns them on, on the bot's computer (sandbox,
the person's PC, or the solo machine). They never run in the Sagax server
process and never on an organization server's own host
(`server/hooks/lifecycle-hooks.ts`).

## iOS communication notifications (2026-10-11)

A closed-app APNs push from a bot (or a person) is an iOS Communication
Notification: the banner names the bot and shows its avatar, not the Sagax
app icon (`docs/ios-push.md`). The server sets `aps.mutable-content` and
`senderName` / `senderId` / `avatarUrl`; the Notification Service Extension
(`ios/NotificationService`) downloads the avatar with the pairing bearer and
donates `INSendMessageIntent`. The App ID `ca.pulsatrix.sagax` and the
extension App ID `ca.pulsatrix.sagax.notification` need the Communication
Notifications capability in the Apple Developer portal. Tests:
`server/push/payload.test.ts`, `server/push/frames.test.ts`,
`ios/Tests/CompanionCoreTests/PushTests.swift`.

While the Sagax app is in front, APNs must not banner or sound: the live
stream already showed the line. `userNotificationCenter(_:willPresent:)`
returns `[]` when the app is active. The phone names its APNs token on
`GET /api/events` (`x-sagax-push-token`); the hub skips that device and
still pushes the person's other phones. Tests: `server/push/hub.test.ts`,
`server/push/devices.test.ts`,
`ios/Tests/CompanionCoreTests/PeoplePresenceTests.swift`.
