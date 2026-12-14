# Bots working together

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## Collecting replies in a direct chat (#4828)

Fresh teammate requests enter the runtime queue even when the sender has
filled its thread slots. The sender's thread limit bounds concurrent peer
starts. Each recipient still passes its own admission and access checks.
A direct send with `reply: "resume"` participates in the requesting turn's
batch and keeps its send receipt. One-way sends keep their own results.

The requester reviews the collected results in its original conversation.
After 15 minutes with an outstanding answer, the runtime posts one partial
report there, including which teammates have yet to answer. This uses the
stored assignments and works even while the conversation is busy. Late
answers still reach the requester. If its review fails, the server can
publish the collected answers directly or update the existing partial report.

## Peer receipts never name a teammate made private (2026-11-02)

Isolation between people. A bot record is patched in place, so a teammate
read before an approval card or a wait already carries its new name after
it. Every receipt, `toBotName`, message, chip and report written after a
wait reads the name at that moment, and only while the sender can still
reach the teammate: `receiptName` (`server/peers/peer-delivery.ts`, canReachPeer)
for ask_bot, delegate_bot and coordinate_bots; `teammateNameFor`
(`server/index.ts`, the route check that withholds a result) for the
report chip, the "Resumed with" chip and notification, and the resume's
report names. A receipt then keeps only the `botId` the caller sent (no
`botName`; the renderer falls back to the id); a person-facing chip says
"Teammate". After an approval, `delegateOnRuntime` and coordinate_bots check
the route again before any thread or work touches the teammate (ask_bot did
until lot 3 moved it onto the runtime, 0.8.24). Never name a peer from a
record read before an await. Tests: `server/routes/internal-bot-chat.test.ts`,
`server/peers/peer-delivery.test.ts`, `server/peers/peer-approval.e2e.test.ts`,
`server/direct-coordination.e2e.test.ts` (withheld report) and
`server/org/org-sharing.e2e.test.ts` S3-13 (two people).

## Peer completion: done_when and no ack-as-done (2026-10-30, #1818)

`coordinate_bots` accepts optional `done_when`. Structured clauses the harness
checks: `tool:ask_choice` (or native question tools), `first_line:PASS|FAIL`
(combine with `; `). Unmet, or a mode:work progress-only acknowledgement with
no tools, settles `failed(incomplete)`, not `completed`, so the caller can
`rework`. Decision-card work queued behind a busy hub expires in 15 minutes
(`decisionCardQueueMs`) with a clear detail; receipts say when the teammate is
busy. Roots (the requester's own turn) are not subject to the ack heuristic.
Contract: `docs/runtime-contract.md`; tests: `server/runtime/done-when.test.ts`,
`server/runtime/runtime.test.ts` (#1818 cases).

## Which bots a bot reaches: one person's, whatever the section (2026-11-09)

Owner decision: every bot reaches every visible bot of the same person,
whatever the sidebar section, and never a bot of another person. One
function decides, `canAccessBot` in `server/peers/peer-roster.ts`
(`sameOwnerBots`, the effective owners index.ts installs through
`setSameOwner`), read through `canReachPeer` by `list_bots`,
`list_room_targets`, the roster, @mention and name resolution and every
send route (`coordinate_bots`, threads, delegation dispatch, room handoffs
and room posts).

- Unset `peers`: every visible bot of the person, all sections. An
  explicit `peers` list still narrows it (an empty list reaches nobody but
  the person's Primary Bot, #1098); it never widens past the person.
- Nothing widens it to another person: not `SAGAX_OPEN_TEAMS=1` (now only
  team setup and incident routing, `canAccessTeam`), not
  `managed_sections` (`coordinatorSupervises` also needs the same person),
  not a `peers` entry, not a share or a manage level (`primaryCovers` stays
  a setup rule). Before this, a bot shared with a person was reachable by
  that person's bots, and a Primary Bot reached another person's bot it may
  manage; both are gone. A room the people made together carries work only
  between its members, and only on that room's thread (2026-12-07, #6688).
  A direct thread, another room, a confidential thread and a bot that is
  not a member stay refused. The recipient runs its own turn there: its
  model, tools and permissions. It does not receive the sender's memory,
  files, connectors or computer. An explicit `peers` list still narrows
  that, as it does everywhere else.
- A bot with no recorded owner (a server bot) is the local operator's
  (`effectiveBotOwner`): it reaches and is reached by the operator's bots
  only. A solo server installs no owner check: every bot is the one
  person's, so every visible bot is reachable whatever its section.
- Tests: `server/peers/peer-roster.test.ts` (2026-11-09 block),
  `server/peers/peer-scope.test.ts`.

## A bot's own turn in a group two people made (M-20261207-060)

A group people built together may hold bots of two people (each person puts
their own bots in, `isOwnBotsChange`). A person asking their bot there hands
no work to anyone, so the bot answers in that group.

- The runtime checks every live row on each tick (`coordinatorValidate`), the
  bot's own turn (a root) included. A root answers to `roomRootProblem`
  (`server/index-leaves/roomHandoffProblem.ts`): the bot, the room's thread,
  its seat. `roomHandoffProblem` is the rule for work one bot hands
  another. Inside the group, on its thread, a member may hand work to
  another member, including another person's bot (2026-12-07, #6688). The
  work and the result stay in the group. An edge that leaves (a direct
  thread, another room, a confidential thread, a bot that is not a member)
  is still refused. Before, the root was judged by `roomHandoffProblem` and
  refused ("Destination room includes another person's bot") while its
  engine turn went on, and that same refusal blocked every hand-off out of
  the group, including one that stayed in it.
- A route refusal is the bot's to read, never the person's. The sender's own
  place refused (`coordinate_bots`, `list_room_targets`, `delegate_bot`):
  the tool result says why, and to answer the person itself or tell them in
  one plain sentence what it could not do (`ownPlaceRefusal`,
  `server/peers/peer-delivery.ts`). A refused root writes no failed-turn row
  (`report` in index.ts), and a failed-turn row whose cause is a route
  refusal (`shared/route-refusals.ts`, stored by an older server) is not
  drawn (`shared/failure-dedup.ts`, iOS `FailureDedup.swift`).
- Tests: `server/org/org-two-people-room.e2e.test.ts`,
  `server/index-leaves/roomHandoffProblem.test.ts`,
  `shared/failure-dedup.test.ts`, `shared/route-refusals.test.ts`.

## Which bots a bot reaches (organization server, 2026-10-06)

Superseded for messaging by the person rule above: a share no longer lets
another person's bot message a bot. Work that stays inside a group the
people made together is the 2026-12-07 rule, not this section.
`orgPeerInScope` still says which bots the owner sees.

Owner report: a member's bots kept naming a bot ("Nova") the member
could not see. Why: once sections became personal, `bot.section` stayed
empty for everyone, so the section rule of `reachablePeers`
(`server/peers/peer-roster.ts`) put every person's bots in one "General" team.
Each bot's roster, `list_bots`, @mentions, `ask_bot`, `delegate_bot` and
peer threads reached the whole organization. Keep these rules, covered by
`server/peers/peer-scope.test.ts`, `server/peers/incidents.test.ts` and S3-12 in
`server/org/org-sharing.e2e.test.ts`:

- On an organization server a bot reaches only its owner's bots and the
  bots shared with that owner (any level, `botLevel`), the bots the owner
  sees in the sidebar (`orgPeerInScope` in `server/peers/peer-scope.ts`,
  installed by index.ts through `setPeerScope`). It is the owner's, not the
  speaker's, and it is not symmetric: sharing a bot with Bob opens it to
  Bob's bots, never Bob's bots to it.
- Every peer path checks it: `canReachPeer` (roster, `list_bots`, names,
  results withheld when access changed), the direct routes next to their
  `canAccessTeam` check, team setup's bot list and the delegation dispatch
  (`dropIfUnreachable`). A new peer route checks `peerInScope` too.
- Rooms, as this section stated them in 2026-10-06: members were added by
  people, so bots of different owners worked together in a room the sender
  belonged to. The current rule is the 2026-12-07 one above (members, this
  room's thread only). A direct thread, another room and a bot that is not
  a member stay refused, and `list_room_targets` lists a destination only
  when `roomHandoffProblem` admits it.
- A failure report goes to a Primary Bot of the person whose conversation
  the run failed in, never the first Primary Bot of the organization: the
  failing bot's owner for their own thread (`chiefForBot` with
  `primaryBotSameOwner`), and for a thread of a person the bot is shared
  with, that person's own Primary Bot (`chiefForPerson`), else the incident
  notification to them. The bot's owner hears nothing of another person's
  conversation (D-20261210-003; `server/index-leaves/reportIncident.ts`,
  tests `reportIncident.test.ts` and `server/peers/incidents-shared-bot.e2e.test.ts`).
  Room reports follow the admitted message's author. Automation follows
  the person it runs for if they can read the room, otherwise all current
  readers. A departed author gets no report (D-20261212-007).
  That Primary Bot's `retry_thread` on a bot of another person is still
  refused by the person rule (`canAccessBot`), so its report, read through
  that same rule, asks for no retry: it tells the person that the run failed
  in their conversation with the bot and that they can ask again there
  (D-20261210-012). Where the rule accepts the retry, the report is unchanged.
- `orgPeerInScope` refuses an empty owner, but index.ts never passes one:
  `effectiveBotOwner` gives a bot with no recorded owner to the local
  operator, so such a bot is in the operator's scope, not shut out.
- A solo server sets no scope and is unchanged.
