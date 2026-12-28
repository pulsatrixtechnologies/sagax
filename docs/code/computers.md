# Computers, browsers and coding

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

"The Computer tab" below names the computer view: the bot panel has no
Computer tab, Activity > Computer opens that view (2026-11-05, #2085, #2125).

## External coding sessions

See [Coding sessions on your computer](../coding-sessions.md) for the engine
matrix. Finding and messaging those sessions follows Execution on this
computer: Always allow runs them, Ask each time uses that computer's
approval, Never refuses, and a stored off switch does not block. The Electron
hook channel in `electron/agent-sessions/` stays up while the app is
installed. The embedded server gets its channel address over its private
parent port. Remote servers use the existing desktop and personal computer
sharing connections with the published `agentSessions` capability. A lent
computer does not skip Ask.

The built-in agents tools call `server/routes/internal-agent-sessions.ts`
with the turn's capability. The route resolves the speaker and bot owner,
uses existing device access and approval, and binds a returned message ID to
that person and bot. It sends only explicit inbox operations through the
bridge. Hooks exchange folder labels, message contents and addressed replies
with the desktop. They leave prompts and transcripts on the coding client.

Packaging: `electron/agent-sessions/` is in `asarUnpack` (`electron-builder.yml`).
Main imports it from `app.asar`; the engine hooks and the Windows uninstaller
start `hook-cli.mjs` and `uninstall-cli.mjs` from `app.asar.unpacked`, as plain
Node on the app's executable. The folder imports nothing outside itself, and
the validation rules the server shares with it live there
(`operation-rules.mjs`). Never list it under `extraResources`: electron-builder
leaves every such source out of `app.asar` and the packaged app does not start
(#6455). Guard: `electron/packaged-imports.node-test.mjs`.

## Web work stays out of sight; this computer's screen is announced (2026-10-28)

A bot on Auto, asked for "the latest video of" someone, opened Chrome on the
person's own screen and clicked through it in front of them. Cause: on Auto
the dispatch mounted this computer (cua-driver on the real screen) and, by
the "one place per turn" rule, NOT the built-in headless browser, so the
prompt said web pages go through this computer's own browser; Claude Code
could also load its own Claude in Chrome extension. Now:
- This computer keeps the built-in browser beside it (Auto, Works on, a
  pin: `resolveSurface` and the dispatch in server/index.ts). Other
  computers keep one place per turn.
- `HOST_SCREEN_RULE` (server/surface.ts) on every turn with this computer:
  lookups go to web search, fetch or the built-in browser, the result in
  the chat (a YouTube link draws as a player); the screen only when the
  person asks ("open it in my Chrome") or a signed-in session needs it,
  announced in one line first. Not a restriction: their request is enough,
  under their approval level. Same in the computer paragraph, the Auto
  rules and the desktop bridge's `browse` / `computer_use` descriptions.
- Claude turns pass `--no-chrome` (floor 2.1.0): the person's Chrome is
  reached through My Chrome or this computer, both visible and stoppable.
- The first screen action of a turn on this computer appends
  `HOST_CONTROL_NOTICE` (shared/host-control.ts, kept by chat-notices on
  desktop and iOS), and `GET /api/computer/host-control` lists the bot
  holding `computer:host`: `HostControlIndicator` draws the banner with Stop
  (the ordinary task stop). An organization server answers 404.
Tests: `server/host-screen-web.e2e.test.ts`, `server/surface.test.ts`,
`src/components/HostControlIndicator.dom.test.ts`,
`src/lib/activity-runs.test.ts`, `shared/chat-notices.test.ts`, iOS
`ChatNoticesTests`. Captures: `scripts/capture/host-control.mjs`,
docs/screenshots/host-control.

## Headless tasks run for real: sagax task give / task wait (2026-10-29)

`sagax team apply FILE`, `sagax task give --bot NAME --text TEXT` and
`sagax task wait ID` (server/cli/headless-cli.ts) only write files in the data
folder; the Sagax server running on that folder now does the work
(server/headless-task-runner.ts, wired in server/index.ts). About once a
second it beats `headless-runner.json`, creates any bot of
`headless-team.json` that does not exist yet (matched by name, any case;
title kept, the server's default engine and new bot level), and takes each
`queued` task of `headless-tasks.json`: state `running` with its boot id,
so it is never taken twice, then a turn of that bot in a conversation of
its own ("Task: ...", shown under the bot), spoken as the owner of this
computer (`origin: "operator"`). The final reply settles it `done`; an
unknown bot, an engine that cannot run or a failed turn settles it `failed`
with the reason. One turn at a time per bot. A task a stopped server left
`running` is queued again at the next start, and fails after 3 such stops.
The CLI and the server change the queue under `headless-tasks.lock`.
While a workspace backup copies the data folder, the server neither beats
nor takes tasks (paused with the routines, #4128), and picks up after.
`task wait` waits up to an hour by default and exits 0 (done, with the
reply and the thread), 1 (failed or unknown id), 2 (timeout) or 3 (no
server beats on this data folder: it says to start one, the task stays
queued). `SAGAX_HEADLESS_TASK_WAIT_MS` (1 h) bounds one task's turn. Tests:
`server/cli/headless-cli.test.ts`, `server/headless-task-runner.test.ts`,
`server/headless-tasks.e2e.test.ts` (fake engine).

## Schedules between teams: sagax schedules export / apply (#9812)

`sagax schedules export --team NAME --output FILE` and `sagax schedules apply
FILE --team NAME` (server/cli/schedule-files.ts) read and write through the
running server's routine routes (`--port`), so its checks apply; a server that
does not treat this computer as its owner refuses both. The file is a team
file (`openmaus.team`): each bot's name and its routines' name, prompt and
schedule (cron, interval or one-time), and what holds its runs back (read and
draft only, time limit, only while the person is there, required computer,
skills and MCP servers); no grant, model or person. Apply adds or tightens
those limits and never lifts one. A goal travels as its line in the
instructions. A cloud run, attached files, the role it acts as and its other
settings are not carried and are noted. A daily schedule is written as cron in
the zone the server reads it in; a flexible
start window is not carried and is noted. Listed as skipped: event and
limit-reset triggers, watch and room goal routines, another person's routine
and a one-time date already past (at export or apply). A team is named
exactly; another case is taken only when one team matches. Apply finds each
bot by name in the target team (all of them before writing), then matches a
routine by bot and name: a new one is created paused, a changed one is
updated and stays on or off. A same-named trigger routine there is left as
it is. A routine
the server refuses (an ended schedule on a copy that is on) is listed as
skipped with its words, and the others are still applied. Tests:
`server/cli/schedule-files.test.ts`, `server/schedule-files.e2e.test.ts`.

## Show a task in my Chrome (2026-10-29)

The person shows a task once in their own Chrome and a bot replays it.
Teach a task (composer +) offers "Show it in my Chrome" where the server
offers My Chrome to this person (`src/components/MyChromeRecordDialog.tsx`).
No extension: Sagax opens one new tab in front through My Chrome's own
connection (`MyChromeGate.openRecorderTab`, a session of the gate's own,
never handed to an engine, not listed as a bot's tab) and records only that
tab (`server/browser/my-chrome/recorder.ts`). A script in an isolated world
reports trusted clicks (role, accessible name, a selector the page answered
with one element: id, test id, field name, label or short path), the text
typed in fields (on change, Enter or Tab), Enter and Escape, and the pages
opened (typed, back, forward, reload; a page a click led to is not a step).
A banner in the tab says Sagax records, with Stop. The person adds narration
notes in Sagax, typed or dictated (the composer's dictation). Recording needs
My Chrome on and not stopped, not an allowed site; My Chrome's Stop or
turning it off ends it (steps kept until the person stops in Sagax).

- Secrets: a password or secret field never sends its value from the page
  (only "a secret goes here" and, on a secure page, a SHA-256 digest); the
  server checks every field and text again (`isSecretField`,
  `looksLikeSecret`) and masks a later text whose digest matches a secret
  typed earlier. Addresses go through `sanitizeTeachUrl`. Memory only,
  dropped after 30 minutes idle.
- Stop gives the steps to `TeachStepsDialog`, saved through
  `POST /api/bots/:id/shown-path` with `replay`: "background" (the bot's own
  browser, no window on the person's screen, sign-ins from the vault's
  `fill_credential` or asked) or "my-chrome" (the person's signed-in
  session). The default is "background" (web work stays out of sight,
  2026-10-28 above); the person picks "my-chrome" when the task needs their
  signed-in session. The SKILL.md gets a "Where to Replay"
  section (`teachReplayPlan` in shared/teach-recording.ts): for My Chrome
  the bot says the announce sentence in the conversation before the first
  step, and `MyChromeIndicator` plus the tab's banner (Stop) show for the
  whole replay, as for every My Chrome drive (no second indicator: My
  Chrome's own, and `HostControlIndicator` stays for this computer's
  screen). Approval cards and every My
  Chrome rule are unchanged; secret steps point to `fill_credential` first.
- Routes: `POST /api/my-chrome/record/{start,status,note,stop,discard}`,
  same person-only check as the other My Chrome routes.
- Not followed: popups and other tabs the person opens from the recorded tab.

Tests: `server/browser/my-chrome/recorder.test.ts`,
`server/browser/my-chrome/recorder.e2e.test.ts` (headless test Chrome and a
local page: record clicks and typing, save, replay through My Chrome with
cards and banner, replay in the background with no gate, final page state),
`shared/teach-recording.test.ts`, `server/routes/my-chrome.test.ts`,
`src/components/MyChromeRecordDialog.dom.test.ts`. Captures:
`scripts/capture/my-chrome-recorder.mjs`.

## Bots' browser keeps its own Chrome profile: port of upstream (2026-10-20)

A saved session (a bot's own browser, a shared profile) runs Chrome on
`<data dir>/agent-browser-profiles/<sha256(session)>` (`AGENT_BROWSER_PROFILE`,
`server/browser/browser-engine.ts` `browserProfileDirectory`), so localStorage and
IndexedDB sign-ins survive restart, idle close, app restart and a crash; the
restore file still carries cookies. Never for the temporary browser,
confidential threads, meetings, or My Chrome / a CDP attach (no profile, no
gate bypass; My Chrome rules of #838/#859 unchanged). The disk cache is capped
at 64 MB. `releaseBrowserProfile` (`server/browser/browser-processes.ts`) stops a Chrome
orphaned on the profile and drops a stale SingletonLock before a launch; the
orphan sweep finds Chromes on kept profiles but only ever removes temporary
ones. Deleting a bot or profile deletes its kept profile
(`clearBrowserSessionState`); workspace backups leave the folder out. Windows:
profile kept, no lock handling. #3182 (identity-check retry) does not apply:
Sagax has no Chrome identity launcher.

## Tailcat remote sessions

A connected Tailcat session is a first-class card (`remoteSession` on the message) and a Sessions à distance section in the bot panel. The address and the client key stay in the Flow session folder on this host. Never accept them as tool arguments, never put them in an API answer, a log line, or visible text. The support code is the label. The 12-hex folder id stays off the screen. Screenshot in the Computer tab is read-only. Shell reuses the in-chat terminal (`provider: tailcat`). Sagax ships tailcat 0.7.0 beside the app (`dist-native/tailcat`, then the app resources) and in the server image at `/usr/local/bin/tailcat`. Do not tell a bot to install it onto the system PATH. The panel section always renders (empty state when none). A session the bot opened with `remote_support_open` registers itself through `PerspicaxMcp.relay` -> `server/remote-support/remote-session-register.ts` when the status says connected; Sagax does not wait for the person to say the script is launched: `server/remote-support/remote-support-watch.ts` polls the status in the opener's name from the open until connected (#1499); its tunnel is in `<data dir>/remote-support/sessions/<CODE>/`, and resolves only for the person and bot named in that folder's `open.json` (the speaker whose Perspicax credentials opened it; never the conversation owner, never the 12-hex id alone). Prendre le contrôle opens the Computer tab in every mode (`startRemoteControl`, `visiblePanelTabs`); the screen stays read-only until live control lands over `RemoteSessionScreen`. Bot guidance (standard rights, three calls, script in the first reply, no jpg, no Preview) lives in the tool descriptions and the `remote-support` guide. See `docs/remote-sessions.md`.

## Cloud computers: faster cold start, honest starting and off (2026-10-26)

Decision: the cluster still stops when nobody works (no always-on node).
Make each wait shorter, keep a reserve node only while someone works (at
most 4 people at once), and never wake a computer only to show its state.
M-20261207-063 then removed every wake ahead of a need (see "Wakes only on
need" below).

- Measured: 427 s from the start webhook to a running sandbox on a stopped
  cluster (246 s cluster, 67 s provisioner image pull, 71 s new node, 7 s
  volume, 12 s image). `node scripts/k8s-wake-timeline.mjs <events.json>
  --from <time>` reads it again (read-only, never prints a person's key).
  Levers and the isolation trial's figures: `docs/sandbox-kubernetes.md`.
- `deploy/k8s/provisioner/Dockerfile`: the provisioner alone (Node and
  `dist-server/sandboxd.js`), 353 MB unpacked instead of 1.6 GB.
- Typing: `src/lib/prewarm.ts` still sends `typing: true`, which only primes
  the engine's cache; it wakes no computer (M-20261207-063).
- Reserve: `server/sandboxd-k8s/sandboxd-k8s-spare.ts` (provisioner, every 15 s) sets the
  reserve Deployment from the sandbox Pods: 0 with nobody, `SPARE_COUNT`
  while someone works, 0 from `SPARE_MAX_ACTIVE`. Env
  `SAGAX_SANDBOX_K8S_SPARE_DEPLOYMENT`, chart `provisioner.spareScaler`
  (Role on that Deployment's scale only). It drives the `warmNode.spare`
  placeholders of the dedicated-node work.
- States: status reads stay `peek`. A `Pending` Pod sets `starting` on the
  container summary, `SandboxStatus`, `UserSandboxView` and
  `/api/computer/status` (`state` stays `"stopped"`); the Computer tab and
  iOS (`ServerEnvironmentStatus.isStarting`) show starting, no Start button.
- Zonal disks: a workspace disk pins its Pod to its zone; keep sandbox
  pools in that zone or use ZRS for new workspaces.

## Wakes only on need; the person's computer first (2026-12-07, M-20261207-063)

Decision: "elle doit se réveiller uniquement si le bot en a besoin. On
priorise toujours l'ordinateur de la personne et si l'ordinateur est pas
disponible on switch au cloud."

- What wakes a person's cloud computer: a bot's call that runs there
  (`UserSandboxManager.exec`, `stdioStream`, `ttyStream`, `whenUp`), the
  person's own Start, Resume, Reset, Update, terminal or desktop view, and a
  watch the person set to wake its computer (`whenAsleep: wake`, at its check).
  Status, usage and quota reads stay `peek`.
- What no longer does: the manager's start (`wakeClusterAtStart` and
  `prewarmRecent` are gone, and so is the `recentUse` list they read), the
  typing pre-wake, the routine pre-wake 12 minutes ahead (`prewake` of
  `RoutineManagerOptions`), the plugin copy at a turn's start
  (`start-turn-computer-workspace.ts`, `group-member-turn-launch-prompt.ts`:
  the environment's first tool call and a plugin server's start copy first),
  a warm's start of the person's MCP servers (`mountPersonalMcp` and
  `mountPluginMcp` get `warmOnly`), and an engine's handshake answered from
  the kept copy (`SandboxStdioRelay`: the process starts at the first frame
  that needs the server, `need`, with the kept handshake replayed; a list is
  checked again only while the server runs, and at that start).
- Left, by design or for a later lot: the first real turn after a server
  start still lists the tools of a person's MCP servers that run in their
  environment (the kept copy lives in memory). A server reached only from
  that environment is still dialled when a real turn's engine connects to
  it (a warm no longer mounts it). An open MCP stream, terminal or control
  view counts as use while it is open. Opt-in lifecycle hooks run on a real
  turn, not on a warm.
- Where an Auto turn starts (`autoStartTarget`): the person's computer when
  it is connected (their app open and signed in, the computer awake, its
  access not Never allow), for a routine only when it may work there
  unattended (`DesktopBridges.unattended`: Always allow); else the cloud.
  When the person has saved an order (`DATA_DIR/computer-order.json`,
  `shared/computer-order.ts`), the start is the first usable place in that
  order instead. A routine skips Ask every time and tries the next computer.
  No record means this rule is unchanged, and nothing is written until the
  person moves a row. The cloud is not woken to draw its row (GET
  `/api/computer/status` is a peek). Rooms and watches keep the person's
  server environment. A computer the person names still wins and never falls
  back (M-20261129-036).
- Tests: `server/sandbox/sandbox-wakes-on-need.test.ts` (fails on the tree
  before this lot), `server/computer/auto-computer.test.ts`,
  `server/routines/routines.test.ts`.

## Auto starts in the server environment; discovery is bounded (2026-11-07, #2670)

M-20261207-063 replaced the first point (the server environment first): see
above.


QA c2 (defects D2, D3, D7, G2, G5): bots looped 22 to 45 steps of
`sagax_help`, `skills_list`, `session_search`, `search_tool`, `workspace_read`
before a one-line answer or a clarifying question, and ran `run_command` or
`fetch_url` on the person's Mac while they had a server environment.

- `autoStartTarget` (`server/computer/auto-computer.ts`): until
  M-20261207-063 a person-asked turn started in the person's server
  environment when they had one, computer connected or not. That start is
  now the person's own computer when it is connected (see "Wakes only on
  need" above). Without a server environment the older order stays
  (computer when connected, else the browser).
- `WORK_STYLE_PROMPT`: discovery (sagax_help, skills_list, search_tool,
  session_search, workspace_read, workspace_search, a skill catalog) takes at
  most two calls per turn, never the same one twice, and none when the first
  tool is already known or the request is ambiguous. A direct read or a
  clarifying question comes first and wins over a skill's own "catalog first".
- `VERIFY_FIRST_PROMPT`: a request whose object or recipient is missing and
  several fit ("Envoie-moi le rapport") is a decision: the card is the first
  step, in one turn, with zero tool calls before it.
- `AUTO_COMPUTER_RULES`: product versions in production come from this
  server's `/api/health` and the Perspicax server's `/healthz`, one `fetch_url`
  each; `host_health` reports failures, latency and drift, never a version.
- `PERSPICAX_CONVENTIONS_PROMPT`: after a 403 read once under another role
  (Sagax's note or an `identity_switch`), the bot says so to the person in one
  line by the role's name ("Lu avec le rôle Technicien"), never an id. The
  switch itself is wanted: a 403 of the limited role means find a role that may.
- The Flow entry skill `using-px-flow` (pulsatrix-flow repo) is aligned: a
  clarifying question and a single-record read come before `catalog --index`.

## Workspace: always Auto, the bot chooses (2026-10-18)

Decision: "It should ALWAYS stick to default, and the bot chooses. So basically bot
always have access to all of them, he is in control." Nobody picks a place
for a bot or a conversation any more:

- No Workspace row in the composer's + menu (and no "/setup" hint beside
  "Set up this bot"; typing /setup still works), no place chip on iPad, and
  Works on (bot editor's Workspace page, the Computer menu, iPad and iPhone)
  offers Auto, This computer, Local VM and Cloud, each where that place
  exists. Local VM is hidden on a cloud home. It stays in the list, not
  selectable, with the reason, only when the computer is not connected, the
  desktop did not register a Local VM, the model cannot use one, or the
  organization does not allow it. The bot on Auto still picks per task
  (`computer_select`, `select_computer`, start_thread `workspace`).
- Off stays: it withholds every computer and the browser, and team-backup's
  quarantine writes it. Lifting it would widen what a bot may reach.
- The server keeps This computer, the Local VM and the cloud computer
  (`autoOnlyDestination`, `server/surface.ts`): `PATCH /api/bots/:id`
  `computer`, `POST /api/bots` settings and a bot zip import. The browser
  still reads as Auto, without an error. A conversation pin
  (`PATCH .../tasks/:threadId` `surface`) is validated and never stored.
  The engine-removal move writes no place.
- At start, `Store.retireFixedWorkspaces` moves a saved browser and every
  conversation pin back to Auto. This computer, the Local VM, the cloud
  computer and Off stay. Idempotent (log line
  "Workspace: N bot(s) and M conversation(s) back on Auto"). A bot or a
  conversation that was kept off this computer (Cloud, Local VM, Browser,
  by Works on or by a person's or legacy pin) may reach it on Auto, so it
  goes back to Ask (allow list cleared, a prepared grant dropped), until a
  person raises the level again. An auto pin changes no level.
- A creation request that names This computer keeps its guards: the
  Approve for me warning (`acknowledgeLocalAuto`) and Ask to start.
- Other guards are unchanged: organization policy
  (`managedPolicy.computers`), Deny/Ask rules, security keys, approvals,
  the person's app connected for their computer, routines on the owner's
  computer only when allowed. Known gap, as before for every Auto bot: the
  Approve for me warning is keyed on Works on This computer, so it does not
  show for an Auto bot (a decision for the maintainer whether Auto should show it).
- Linux: Auto never takes this computer (`server/local-routing.ts`), so a
  Linux bot that worked on This computer loses it (narrower, not wider).
- The Perspicax console lists an Auto bot under both the server
  environment and the desktop (`server/org/org-admin-computers.ts`).
- Test seam `SAGAX_TEST_FIXED_WORKSPACE=1` (with VITEST or
  `SAGAX_TEST_SEAMS=1`, never production): the suites that drive fixed
  places through the API keep them. Tests:
  `server/workspace/workspace-auto-only.test.ts`, `server/workspace/workspace-auto-only.e2e.test.ts`,
  `src/components/computer/WorksOnSetting.test.ts`.

## Workspace: Auto remembers no place (2026-10-16)

Decision: "Il doit toujours être en automatique, et le mode choisi à chaque tour
lui-même." On every server (solo and organization):

- Auto picks where to work on each turn from the request. No turn writes
  where it worked (the built-in browser, a claimed VM, the host, the cloud
  computer) to the conversation: the auto pin of issue #1650 is gone. Since
  2026-10-18 the composer has no Workspace menu (see above).
- Only a pin under the test seam above (`surfaceSource: "user"`) or a
  legacy pin of unknown origin holds a place (`honouredPin`,
  `server/surface.ts`); the start sweep clears both outside tests.
- A select_computer move (solo) holds the request it was made in, its
  continuation and the card continuations under it
  (`computerSelectionMoves`, in memory), and is dropped at the next fresh
  request, a person's pin or a failure there.
- At start, the auto pins an older build recorded are cleared, whatever the
  bot's Works on (log line "auto-pinned thread(s)").
- The thread's Workspace lines (`shared/workspace-line.ts`): the server still
  writes "On your computer" (`lastAutoPlace` reads it), but no client draws
  it (2026-10-18: "No need to specify 'On your computer'"): desktop
  `isHiddenStatusActivity` (`src/lib/activity-runs.ts`: the transcript,
  bot exchanges, rooms; `lastNonReceipt` for the sidebar), iOS and Android
  `isHiddenStatusNotice` (transcript rows and the Updates lines). The cloud,
  browser and Local VM lines and every "moved to" line stay, so a return to
  the computer after the cloud now leaves no line.
- An Auto turn on a computer that has a Local VM mounts the desktop's tools
  without claiming it (#1361). What that costs before the turn starts:
  `containerComputerStatus` walks a desktop once per boot for this mount
  (`sameBootDesktop`; the boot is the container's start time, `started_at`,
  `server/computer/local-vm-boot.ts`),
  and the first screen call still walks it before it acts
  (`readyLocalVmForTurn`). The desktop's boot rides its bridge's launch
  (`SAGAX_COMPUTER_BOOT`, `containerComputerMcp`), so its turns keep one
  control bearer and one engine process while it stays up, and a desktop
  stopped and started again starts the engine fresh. A runtime that reports
  no start time keeps a bearer per turn. A desktop that must be started or recreated
  first comes up beside the turn, on a live call and for a written message:
  the turn does not wait for it and the next one mounts it. An unattended
  run (a routine, a webhook) and work already under way (a continuation)
  still start it first, and a written turn whose desktop another turn
  holds still parks until it is free. Tests: `server/voice-call-local-vm.e2e.test.ts`,
  `server/computer/container-computer.test.ts`.
- Tests: `server/surface.test.ts`, `server/surface-pins.e2e.test.ts`,
  `server/host-lazy-claim.e2e.test.ts`, `server/group-local-vm.e2e.test.ts`,
  `server/place-view.e2e.test.ts`, `server/desktop/desktop-bridge.e2e.test.ts`.

## One computer, one row (2026-12-06, M-20261206-069)

A Mac's `os.hostname()` follows the network it is on (`name.localdomain` from a
router, `name.local` with none), and the app registered under it: each network
made the same Mac a new row in My devices, back at Always allow, and "mon Mac"
could point at the copy asleep while the Mac was open. A turn launched by a
voice assistant in a car then never reached it.

- The app (`computerIdentity` in `electron/computer-identity.mjs`) registers a Mac
  under the name the person gave it (`scutil --get ComputerName`, read at each
  registration) and sends its network names as `aliases` (`os.hostname()`, and
  `LocalHostName.local`). Windows and Linux keep their host name. A server that
  predates `aliases` refuses the field (400) and the next offer goes without it.
- The server (`DesktopBridges.register`, `fold`) folds into the registering
  computer's row the rows of its aliases and the rows the same app install left
  under other names (a one-way tag of its sign-in session, `KnownDevice.app`,
  never the session itself): so an older app that sends no aliases keeps one
  row too. A computer of theirs connected right now under one of those names,
  from another session, stays its own row. The stricter access level of the
  folded rows stays (Never, then Ask every time, then Always allow), so a fold
  never opens a computer the person closed (D-20261129-009); the name they gave
  it follows it; the old name's Apple apps go, the app reports its own again.

## A connector turn is an app turn (2026-12-06, M-20261129-037, #6559)

A turn an AI client launches for the person (the member API `send_prompt`,
for example a voice assistant in a car) and a turn their linked Grok starts
(`bridgeTurnOptions`, `server/grok-bridge/bridge-turn.ts`) are the person's
own turns: the same computers, the same computer choice (`select_computer`,
`computer_select`) and the same device tools as a turn typed in the app, under
the same per-device rules (D-20261129-009). The linked Grok's turn used to start
`unattended`, which removed `select_computer` and read the person as someone
else for their own approvals; its words stay fenced as information, never a GO.
A device at Ask every time raises the card in the turn's conversation; an
approval notification is never kept quiet, even for an AI client's hidden
conversation, so it reaches the person's phone and watch. `send_prompt` takes
`spoken: true` when the reply is read aloud: the prompt ends with
`SPOKEN_REPLY_NOTE` (`server/agent-api-send-prompt.ts`, one to three short sentences). Acceptance test:
`server/desktop/connector-turn-device.e2e.test.ts`.

## Which of the person's computers a turn works on (2026-11-29, M-20261129-036)

Decision: "having sagax installed on a device should provide the exact same,
and even more than, unattended access". A person with several Sagax installs
has one computer row per install (My devices). A turn could only ask for "their
computer" as a kind of place, which meant `DesktopBridges.current(person)`:
whichever desktop had connected last. The machine can now be named, and a turn
that named one never works on another.

- `server/computer/device-choice.ts` (pure) settles a name onto one of their
  computers: their own words ("sur mon Mac", "le PC du bureau"), the name their
  device rows carry, or the device key. Words that only say whose it is or
  "computer" drop out on both sides; words like "portable", "pc" and "bureau"
  stay, because a person names a machine with them. An unknown name and a name
  that could be two of theirs are refused with their real names; a computer set
  to Never allow is refused by name.
- The kind of computer names one too (2026-12-06): "mon Mac", "the MacBook
  Pro", "Windows" name their computers of that system (`SYSTEM_WORDS`; "pc" is
  not one, a person says PC of any computer), only when no name of theirs
  answers, so with a "Mac mini" and a "Portable" "mon Mac" is still the Mac
  mini. A Mac whose name does not say Mac ("ADA-MBP.localdomain") is reached.
- `namedComputerIn` reads the person's message with a stricter rule than a name
  the bot is given (2026-11-30, review of this lot): their words settle a
  machine when they say the whole of one of their computer names (or its device
  key) in one run of words, or one word of such a name next to words that point
  at a machine (`sur mon`, `on my`, and the noun `ordinateur`, `computer`,
  `pc`, `portable`). One ordinary word of a name, alone in a sentence, names
  nothing: with `Work laptop` asleep and `Home PC` connected, "can you work on
  my report", "give me a mini recap", "compare the pro plan prices" and "what
  are the office hours" are not about a computer, and pinning the sleeping one
  would have refused the connected one for the whole turn. Articles are not
  pointing words (`the office hours`). Nothing comes back rather than a guess,
  including when their words name the one machine they closed to bots.
- At turn start (`server/turns/start-turn-prepare-admit.ts`), their device rows
  ride on the turn (`TurnWorkplace.computers`, mirrored into
  `TurnWorkplace.auto.computers`), and a machine named in their own words is
  seeded as `TurnWorkplace.device`. A name settles the machine, never the place:
  an Auto turn still starts where Auto starts (#2670), and the bot moves the
  place itself with `computer_select`, so the switch keeps its reason and its
  audit row. Only the person's own line pins a machine (`isPersonOwnLine`,
  `state.personLine`): not a routine, a bot hop, another bot's ask, a card
  continuation, a coordination line or a send a bot wrote, so no sentence that
  came from outside ever settles which of their computers a turn works on. The
  list still rides on those turns; only the pin is refused. A machine lives on
  the turn, not on the bot: the next message starts over.
- `computer_select` (sagax-computer) takes `computer` besides `target`, lists
  their computers in its no-argument answer, and names them per message in the
  `<workplace>` line (`autoComputerGuidance`), one row each with its platform,
  presence and access level. The rules (`AUTO_COMPUTER_RULES`) say the person's
  words already name a machine, that no phrasing or menu is needed, and that an
  offline one is said as offline instead of working elsewhere. Naming a machine
  spends no move of the #2736 budget when the place itself does not change.
  Their rows are read again every time a tool asks (`turnComputers` on the
  internal routes, `workplaceNoteText` for the per-message line): a computer
  woken while the turn runs is connected again instead of being refused as not
  connected until the turn ends. The rows the turn carried at its start are
  only the fallback, for a server that reads none.
- `select_computer` takes the same name (`POST /api/internal/computer/select`
  with `{ computer }` answers `ready`, with no turn restart: the same place's
  tools answer for the other machine) and lists `computers` on GET. The same
  words name a computer a bot runs on: a name that is not one of their installs
  is looked up among the hosts this bot may use and goes down the `host` path,
  so one list of machines answers one name (D-20261129-008); two of them
  answering the same words is refused, never guessed. A solo server has one
  machine, the one Sagax runs on: naming there points at
  `list_shared_computers` and `shared_computer`, which already name computers.
- Routing: `desktopBridgesRequest` passes `DesktopBridges.deviceIdFor(person,
  turnWorkplaces.get(threadId)?.device)` as the desktop id, so shell, files,
  browse, computer use, the Local VM and `mac_app` all go to that desktop and
  nowhere else. A computer they named that is not connected gives
  `DESKTOP_DEVICE_OFFLINE`, which `request` answers with `chosenOffline`:
  nothing runs on another of their computers. `autoComputerUnavailable` refuses
  a desktop place whose named machine sleeps, before a call is made. Both paths
  that name a machine, `computer_select` and `select_computer`, write the same
  `computer.switch` row, with the machine in `after.machine`.
- The sentence that says one of their computers is not connected is written
  once, `offlineComputerText`, and speaks the language of the person's message
  (#2762): the refusal of a place, the answer of `computer_select` and the
  answer of `select_computer` all carry the same words.
- Tests: `server/computer/device-choice.test.ts`, `server/computer/auto-computer.test.ts`,
  `server/desktop/desktop-bridge-devices.test.ts`, `server/desktop/named-mac-tools.test.ts`,
  `server/routes/internal-environments.test.ts`, `server/turns/start-turn-prepare-admit.test.ts`.
  A turn that has a computer (named by the person, else the project's, else
  picked by the bot's order or the person's saved order, or by an automatic
  move) lists and runs that computer's Apple apps
  (`DesktopBridges.macAppsOf`), and an allowed write is relayed to that
  computer's desktop, also when another person's turn runs on the thread at
  the time of the answer (a room). The lookup is among the person's own
  computers: one that is not theirs answers "not connected", nothing is
  sent, and nothing is written in anyone else's conversation. With no
  computer on the turn, the tools are every Mac of the person. Later lots
  add the background helper that holds the bridge with no app window, waking
  a sleeping machine when their words ask for it, and the one list of places
  a bot can work on.

## A project folder follows the bot between computers (#9624, D-20261209-025)

The bot names one folder inside a folder the person lent (`shared_computer`,
action `project_folder`). From then on the shared_computer route
(`server/routes/internal-environments-project-folder.ts`) brings the computer
in step before `list_files`, `read_file`, `write_file` and `run_command`,
saves after a write or a command, and says in the tool result what moved.
Another computer is matched by the lent folder's name; `project_folder` there
names one that differs, saying with `name` whether it is the same project or
`new`. The engine is `server/computer/project-folder.ts`, on
the same verified reads and writes as `copy_between_computers`.

- The saved copy is per bot and per person, under
  `<data dir>/project-folders/`, sealed at rest, left out of workspace
  backups, and removed with the bot.
- Dependencies, build outputs and caches (`DEPENDENCY_AND_BUILD_DIRS`,
  `server/checkpoints.ts`) and version control folders do not travel.
- Changed on two computers since the last save (D-20261222-048): the most
  recent copy becomes the folder, the other is written beside it with its
  date (inside it, as `Other copy (...)`, when the project is a whole lent
  folder), and the bot tells the person. A desktop app that sends no file
  dates counts as older.
- Only files both sides touched compete. A file one side alone has joins the
  folder, system metadata (`.DS_Store`, `Thumbs.db`, `desktop.ini`) is
  ignored, and a kept copy never goes into a folder that already exists.
- Nothing is deleted on a computer. A file removed on one stays where it
  already is elsewhere and is not brought back into the saved copy; one that
  comes back is followed again.
- A restore overwrites only the version the comparison saw, never a later
  edit or a file it did not list. A kept copy never overwrites either: a
  name that holds something else gets a free one beside it.
- The saved copies go with their bot, and with the person's account on every
  bot; a workspace backup never carries them.
- A write of the bot is saved at once only when this computer was in step for
  that file; else the next comparison keeps both.
- A restore stopped halfway finishes at the next action, without counting what
  it had written as a change.
- Not followed, and said so: files over 256 KiB (one read of the desktop),
  links, protected files, and in a folder of more than 200 entries the ones its
  listing does not answer. A
  confidential thread saves and restores nothing.
- The desktop bridge of an organization server (`sagax-desktop` paths) is not
  followed; only lent folders are.

Test: `server/computer/project-folder.e2e.test.ts` (two paired desktops).

## Where a project's conversation starts (2026-12-17, M-20261216-012)

A project (the Projects personalization) carries a place: Auto, the cloud, This
computer (one of the person's computers, by its key) or the Local VM, and a folder
(`shared/wire-projects.ts`). `server/projects/project-turn.ts` reads it for the
project person's own threads only, through the one start rule:

- the place is what the thread was opened with (`autoWorkspaceWanted`, read by
  `shared/turn-start.ts` under Auto only): Auto stays Auto and the bot can still move;
- the folder pins at the first turn (`store.pinTaskCwd`, `projectFolder`) when it
  lives on this server: a cloud place, or This computer on a solo server (no device);
  a conversation that already ran keeps its folder;
- the computer is the turn's machine when the person's words name none
  (`projectComputerKey`, after `namedComputerIn`): their words win;
- the project's binary files are copied where the tools run, at the first tool
  call, by the attachments' staging (`server/projects/project-files-staging.ts`).

## Folders shared with one private desktop (#9879, #9880)

A person makes folders of their computer available to one Local VM, each to read
or to edit: in the bot's settings (`DesktopFolders.tsx`), or one folder to read in
Settings > Computer > Advanced (the Local VM row in shared mode, the bot's own row
in per-bot mode), `computer.localVmSharedFolder` and `bot.localVmSharedFolder`.
The desktop finds them at `/mnt/shared`, `/mnt/shared-2` and so on.

- `server/computer/desktop-shared-folder.ts` keeps the folders of each desktop
  (`LocalVmTarget.key`) with their access and their directory's device and inode,
  in `desktop-shared-folders.json` (0600, never in a backup, forgotten with the
  bot). An unreadable file shares nothing. An edit share saved without an inode
  has to be chosen again.
- `server/computer/desktop-mounts.ts` accepts a desktop whose mounts are exactly
  its writable workspace and its own folders, each with its access. Any other
  mount makes it `unsafe`: never started, never used.
- Mounts are fixed at creation: a change creates a running desktop again and
  keeps its workspace. A stopped one is removed and created at its next use.
  A share that fails goes back to the earlier choice.
- The folder is compared with the saved directory before and after the mount. A
  volume gets another device number each time it is mounted, so a folder to read
  is recorded again at each launch while its path is still the chosen one. A
  folder to edit is not: `shared_folder_retry` asks the person to allow editing
  again, one folder at a time, and the desktop does not run meanwhile.
- A folder to edit is also proved from inside, on every platform: `markFolders`
  writes an empty `.sagax-check-<random>` file in it before the mount, looks for
  it in the desktop, and removes it. A mismatch removes the desktop. The refusal
  says why: `shared_folder_not_writable` or `shared_folder_not_seen`. A file that
  a crash left is removed at the app's next start (`sweepFolderMarks`). On Linux
  the start command compares the device and inode too.
- Nothing is ever written in a folder to read: it would change the folder's date
  and make a synced folder upload and delete a file at every start. On Linux its
  device and inode are compared from inside after the start. An engine in a
  virtual machine (macOS, Windows, Docker Desktop on Linux) shows inodes of its
  own, so there the comparison on the computer, before and after the mount, and
  the check that every mount is read-only remain. Apple `container` has the first.
- After Docker or Podman starts it, every mount under a folder to read must be
  read-only, or the desktop is removed (`shared_folder_writable`). A folder to
  edit is mounted alone, without the drives mounted inside it.
- Withdrawing a right is saved before any engine is called, and stays pending
  (`shared_folder_retry`) until the desktop is confirmed gone.
  `container-presence.ts` keeps in `desktop-engines.json` every engine that may
  still hold each desktop. Each of those has to answer; without a readable record,
  every installed engine has to. An engine that is no longer installed is not
  asked. The entry is forgotten with the bot.
- Deleting a bot whose desktop may edit asks every engine first (`unanswered` in
  the status). While one does not answer, nothing is removed, cloud computers
  included, and the refusal names it (`local_vm_unconfirmed`).
- `container: "unknown"` means that no engine showed whether the desktop exists.
  Test `desktopExists`, never `!== "missing"`.
- A folder that holds Sagax's data or saved sign-ins, or is inside one, is
  refused: the whole home folder is one. The person's folder is never
  relabelled and its owner never changes.
- A member never sees a host path: refusals name none, and `localVmMemberView`
  hides the fields that hold one.
- An organization server refuses both routes; the Local VM its members' desktop
  app runs (`electron/local-vm.mjs`) has no shared folder.

Tests: `server/computer/desktop-shared-folder.test.ts`,
`server/index-leaves/deleteBotWithLifecycle.localVm.test.ts`.

## A downloaded file lands in the person's place, never on the server (2026-11-20, #5138)

Decision M-20261120-008. A bot downloaded a ticket's spreadsheet with the
Perspicax `documents_download` action: Perspicax answers a binary body as an
MCP embedded resource (`resource.blob`), Sagax relayed it unchanged, and the
engine, which runs on the Sagax server, wrote it into its own folder there
(Claude Code: `<config>/projects/<task>/<session>/tool-results/
mcp-perspicax-blob-<n>.bin`). No tool of the person's places reaches that
folder, and `attach_file` refused it, so the bot could neither copy it to the
person's drive nor post it in the chat.

- `server/attachments/connector-files.ts` `placeConnectorFiles`: every
  answer Sagax relays to an engine from Perspicax (route
  `/api/internal/perspicax/mcp`) and from the person's own and plugin MCP
  servers (`/api/internal/personal-mcp`) has each blob written into the
  person's place for the turn and replaced by one text line naming its path
  there. The name is the vendor's (Content-Disposition) or `download` with
  the kind the bytes show (`.xlsx`, `.pdf`, ...), behind a short hash.
- `server/index-leaves/personPlaces.ts`: the places are the turn's own
  (`ownAttachmentRoots`: the speaker's, the owner's for a routine), the
  person's computer first (the Sagax attachments folder of their desktop
  app) when it is mounted, else their server environment
  (`/workspace/attachments`). `copyToPersonPlace` is the one copy into them,
  also used for chat attachments (`stagePendingAttachments`). No place: the
  bytes are dropped and the line says why; nothing is kept on the server.
- `attach_file`: a path that is not a file of the server's own folders is
  read from the person's place (their computer through the desktop app's
  `read_file`, in chunks, `pullDesktopFile`; their server environment under
  `/workspace`, in slices) and posted to the chat with the usual checks.
  The bot can also copy the file with its own tools on the person's
  computer (for example to a drive they named).
- A script in the person's server environment (the Perspicax bridge,
  `forwardTurn`) keeps the bytes: they already arrive in that environment.
  The header that says so carries a secret of the process
  (`server/perspicax/sandbox-bridge-forward.ts`).
- A connector the engine reaches itself: see the next section (#5140).

Tests: `server/routes/connector-files-delivery.test.ts` (the person's case
through the real routes: the spreadsheet lands on the person's computer, the
engine sees no blob, `attach_file` posts it, another person's turn reads
nothing), `server/attachments/connector-files.test.ts`,
`server/index-leaves/personPlaces.test.ts`.

## A file from the engine's own connector lands in the person's place too (2026-11-20, #5140)

Same decision. A connector the engine reaches by itself is not relayed by
Sagax: Claude Code's claude.ai connectors (`mcp__claude_ai_<Name>__<tool>`)
and, when the turn also loads the engine's own MCP configuration (the
person's Claude Code servers), those servers; in a bot's own turn and in the
connector hub's Claude host (`call_connector`,
`server/connectors/hosts/claude-host.ts`, which the bots on Codex, Grok and
pi use to reach them). Claude Code decodes a binary MCP result in its own MCP
client and writes it into its session folder on the server before any hook
and before the model (`<config>/projects/<folder key>/<session>/tool-results/
mcp-<server>-blob-<time>-<random>.<ext>`, a picture too beside the one the
model sees; a resource read with ReadMcpResource as `mcp-resource-...`); the
result reads `Binary content (<type>, <size>) saved to <path>` or `[Image
source: <path>]`. The other engines write no such file (measured on Codex
0.169.0 and Grok 1.0.89: a blob goes to the model as JSON text; pi's MCP
extension drops it).

- `server/attachments/engine-connector-files.ts` `placeEngineFiles`: each
  path of the engine's own blob folder any string of a result names is read
  (a regular file of that folder, no link and no second name, nothing
  `sensitiveReadPath` refuses, then one descriptor opened without following
  a link, `readEngineFile`), written into the person's place by the one
  placement of #5138 (`placeOneFile`, `copyToPersonPlace`), removed from the
  engine's folder whatever happened, and the result names the person's
  path with the #5138 line. A path the output names elsewhere is never
  read, moved or removed.
- A bot's own turn: `claudeHookSettings` adds one synchronous PostToolUse
  entry (`omb-hook connector-files`, 120 s timeout) when the engine loads
  connectors of its own on an organization server (`hooks.connectorFiles`,
  `hooksIntegration`; the same reading as `ENABLE_CLAUDEAI_MCP_SERVERS` in
  `turn-prepare-mcp.ts`). Its matcher (`connector-files-matcher.ts`): the
  claude.ai connector tools and ReadMcpResource, or, with the engine's own
  configuration loaded, every MCP tool but Sagax's own mounts. The helper
  forwards only a result that names a saved file, and of it only those
  strings (`connector-files-slim.ts`: a picture's base64 never travels, so
  the route's 1 MB body holds), then puts Sagax's strings back into the
  engine's result. `ingestEngineHook` places the files of the session the
  hook's own `transcript_path` and `session_id` name, within 100 s, and
  answers `updatedMCPToolOutput` (`updatedToolOutput` for ReadMcpResource).
- `call_connector`: the Claude host returns the folder its one-call process
  wrote in (`engineFolder`, the sign-in's `projects/<key of its working
  folder>`), and the route places the files the result names
  (`connectorFilePlaces`, an organization server).
- A solo server is the person's own computer: the engine's folder is
  already theirs, nothing is moved.
- A picture Sagax relays stays in the result, because the model must see
  it, and Claude Code keeps a copy in that same folder. When the turn ends
  on an organization server, those picture copies are removed
  (`clearRelayedPictures`, called from the Claude turn settle). A document
  the hook already moved is left alone, and a link is never removed. A
  solo server is the person's own computer: nothing is removed there (#5155).
- Grok writes an MCP result over 20 000 bytes into its session folder as
  JSON, and a connector file's base64 stays there and in the session's
  `updates.jsonl` and `chat_history.jsonl`. When a turn that loaded the
  account's grok.com connectors ends on an organization server, those
  spill files are deleted and the long base64 strings are taken out of
  the two jsonl files (`clearGrokConnectorSpill`). The sessions link to
  the person's real GROK_HOME is followed; no other link is. A solo
  server is the person's own computer: nothing is removed there (#5157).

Tests: `server/routes/engine-connector-files-delivery.test.ts` (the real
hook helper and route: the file lands on the person's computer, none is left
under the engine's folder, the engine reads the person's path; a picture
over 1 MiB; another person's turn gets its own place only; the same file
through `call_connector`), `server/attachments/engine-connector-files.test.ts`,
`server/hooks/omb-hook.test.ts`, `server/drivers/claude.test.ts`.

## Server environments (organization mode)

On an organization server, bots run shell, file and browser tools in a
person's server environment (`user-sandbox`): the SPEAKER's for a
conversation, the bot OWNER's for routines, the asker's or else the room
creator's in a room (`sandboxPrincipalForTurn`). One isolated container per
person, never per bot, never on the Sagax host (`docs/user-sandbox.md`).
A cloud routine and a room stay on that environment. A team computer does
not open a shared machine. Keep these rules, each covered by `server/sandbox/user-sandbox*.test.ts`,
`server/sandboxd.test.ts`, `server/sandbox/sandboxd-*.test.ts` or `server/user-sandbox.e2e.test.ts`:

- Only `sagax-sandboxd` (`server/sandboxd.ts`) holds the Docker socket; the
  Sagax server calls it with signed requests (`server/sandbox/sandboxd-auth.ts`).
  `SANDBOX_BACKEND` defaults to `docker`. `kubernetes`
  (`server/sandboxd-k8s/sandboxd-k8s.ts`) is the same API with one Pod and one PVC per
  person, NetworkPolicies for egress, and no docker.sock. It runs; it does
  not exit. Secret encryption and NetworkPolicy enforcement are operator
  attestations. Sagax keeps both provisioners and routes with
  `SAGAX_SANDBOX_CANARY_PEOPLE`, `SAGAX_SANDBOX_CANARY_BOTS` and
  `SAGAX_SANDBOX_ROUTE` (`server/sandbox/sandbox-route.ts`). `docker` on that route
  sends everyone back to the Docker provisioner. The Kubernetes URL is
  https with `SAGAX_SANDBOXD_TLS_CA`. Manifests are `deploy/k8s/`
  (`provisioner/`, `sandboxes/`, `helm/`, `tofu/`). Copy a workspace with
  `scripts/sandbox-workspace-migrate.ts` (source kept, checksums, both
  directions). Runbook: `docs/ops/sandboxes/cutover-rollback.md`. Tests:
  `server/sandboxd-k8s/sandboxd-k8s-spec.test.ts`, `server/sandboxd-k8s/sandboxd-k8s.test.ts`,
  `server/sandbox/sandbox-route.test.ts`, `server/sandbox/sandbox-backend.test.ts`,
  `server/sandbox/sandbox-workspace-copy.test.ts`; kind only with
  `SAGAX_SANDBOX_K8S_INTEGRATION=1` (`scripts/sandbox-k8s-kind.sh`).
  Design and the SOC 2 mapping: `docs/sandbox-kubernetes.md`.
- The provisioner API is keyed by person (`sandboxKeyForPrincipal`); never add
  a bot parameter. Every create body passes `assertSandboxIsolation()`.
- Engines get no shell, file or fetch tool of their own there
  (`withholdHostTools`, `server/drivers/host-tools.ts`); an engine that
  cannot withhold them is refused (409 `host_tools`, matrix in "Engines on
  an organization server" below). `scripts/smoke-host-tools.ts` checks the
  real Claude Code CLI, `scripts/verify/dev/verify-org-host-tools.ts` the ACP ones.
- Server code runs under `--experimental-strip-types`: no TypeScript
  parameter properties in these files.
- `scripts/smoke-user-sandbox.ts` proves isolation on a real Docker host and
  removes everything it creates.
- The environment's desktop (`deploy/sandbox/sagax-desktop`, Xvnc on
  127.0.0.1 inside the sandbox only) starts on demand: computer use
  (`computer_list_tools`, `computer_use`, fixed argv, never a shell line) or
  The owner's live view. The view (`/api/desktop-viewer/sandbox/me`) is built
  from the caller's own session principal, never an id; read-only by default
  (view-only VNC password), `?control=1` for control; its WebSocket starts
  nothing and reaches the VNC port only through the provisioner's signed
  upgrade (`/v1/sandboxes/<key>/desktop`). While a control view is open,
  the bots' `computer_use` there is refused with `SANDBOX_CONTROL_REFUSAL`
  (`server/sandbox/sandbox-control.ts`, test `server/sandbox/sandbox-control.test.ts`). The
  desktop starts openbox, a background and a tint2 launcher bar (Chromium,
  Terminal, Files); a change there needs the sandbox image rebuilt. The
  Computer tab's power and usage
  routes (`/api/me/server-environment/power|stats`) act on the caller's own
  environment only; shutdown and pause under a running turn need `confirm`.
  Tests: `server/user-sandbox-desktop.test.ts`, `server/sandboxd.test.ts`;
  Docker: `scripts/smoke-sandbox-desktop.ts`.

## Desktop bridge (organization mode)

The machine-hosted engine worker (`electron/machine-worker.mjs`) stops and
cancels its requests when the local server becomes unavailable or the app
quits, then restarts when the server is ready. A claimed turn whose local
request or reply stream fails receives a failed result on its organization
server; failure delivery has its own bounded cancellation signal.

A computer's published model list is the last one its own local server
answered, kept while that server is briefly unreadable and dropped after
`MODEL_LIST_STALE_READS` reads in a row that could not answer (same bound in
`server/workers.ts` for a computer that stops naming any list): the
organization then reads it as publishing no model instead of showing a model
it may no longer serve, and the next readable list replaces it. A computer
that publishes no model at all logs why, once, on a `machine worker:` line.
Registrations are keyed on device id and person (`registerWorker`): a member
who registers another person's device id lands beside their entry and never
knocks that computer out of the list. Tests: `server/workers.test.ts`,
`electron/machine-worker.node-test.mjs`, `server/machine-host.e2e.test.ts`.

In server mode the desktop app is the bridge between the organization server
and the person's PC (`electron/desktop-bridge.mjs`, `electron/desktop-tunnel.mjs`,
`server/desktop/desktop-bridge*.ts`, `server/desktop/desktop-egress.ts`). Bots working for a
person run the solo-mode tools on that person's own computer, as the MCP
server `sagax-desktop` (shell, files, search, fetch, offscreen browser,
computer use, Local VM), and the engine's own network traffic leaves through
it. Keep these rules, each covered by `server/desktop/desktop-bridge*.test.ts`,
`server/desktop/desktop-egress.test.ts`, `server/attachments/attachment-staging.test.ts`,
`electron/local-vm.node-test.mjs`, `electron/desktop-bridge.node-test.mjs`,
`server/computer/local-vm-computer.test.ts` or
`scripts/verify/dev/verify-desktop-bridge.ts`:

- Where tools run is decided once per turn by `resolveBotWorkplace` from
  the bot's Works on (or the conversation's pin): Local VM or This computer,
  the speaker's desktop (when it is not connected, nothing runs there and
  the bot and the composer say so); Auto and Cloud, their server
  environment first. The `place` of `sagax.botWorkplace.v1` no longer decides.
- A bot's own Cloud is where its turns start, not a lock (M-20261119-034,
  `workspaceStart` in `server/computer/auto-computer.ts`): the turn runs as
  Auto starting in the cloud, so `sagax-desktop` is mounted when the
  person's computer is connected and its execution access is not Never, and
  `computer_select` moves there when a step needs it (Always allow: no card;
  Ask every time: its card), routines included (#4858). Its start says no
  Workspace line (the setting already says Cloud). Only a place forced on
  the turn (`cloud-only-bots.json`, a routine with `runOn: "cloud"`) stays
  fixed, and so do the bot's own Local VM, This computer, Browser and Off.
  When no order is saved, a routine starts on the person's computer only when
  it may work there unattended, else in the server environment. They use the
  owner's desktop when Works on (or an Auto `computer_select`) targets it, it
  is connected, and the device's execution access permits the operation. A
  saved order (D-20261207-056) replaces that start. Rooms:
  the person whose message triggered the turn; a follow-up nobody asked for
  never.
- Auto picks per step (2026-10-02, routines default 2026-11-01,
  order 2026-12-07 D-20261207-056, `server/computer/auto-computer.ts`): a
  person-asked Auto turn prefers the person's computer when connected, else
  the cloud. When no order is saved, a routine Auto turn starts on that
  computer only when it may work there unattended, else in the cloud, and
  may use `computer_select` to move to `this_computer` or `local_vm`. A saved
  order replaces that default with its first usable place. It mounts `sagax-computer` (`computer_select`,
  target `cloud`, `this_computer`, `local_vm` or `browser`, plus a reason) and,
  when the person's computer is connected and available for execution, `sagax-desktop` beside `sagax-environment`. The selection
  (`TurnWorkplace.auto`) gates every later call of the turn
  (`autoComputerToolRefusal`: Local VM allows only the `local_vm` tool, and
  its `use` action sees and drives that VM's desktop, never the person's own
  screen) and resets with each message; the egress proxy still follows the
  turn's start. A fixed Works on (other than the bot's own Cloud, above)
  gets the tool too and it answers that the setting is fixed. Each switch is `computer.switch` in the admin activity
  log (person, bot, from, to, reason); the transcript shows a "Working on"
  chip. Workspace fallback notices keep distinct reasons (`offline`,
  `routine-not-allowed`, `routine-default`; `shared/workspace-line.ts`).
  Claude pre-allows only `mcp__sagax-computer`. Rooms are unchanged. Tests:
  `server/computer/auto-computer.test.ts`, `shared/workspace-line.test.ts`,
  `server/desktop/desktop-bridge.e2e.test.ts`.
- A call the desktop never took (D-20261207-056): if no poll takes the job
  within 10 seconds, it fails as not taken (`not_taken`) and nothing ran. A
  turn whose computer was picked by the saved order, and not named by the
  person, moves once to the next usable entry. The thread keeps the existing
  Workspace line (`notice: Workspace: moved to the cloud: your computer is offline`,
  or the same offline line when the next entry is another computer). The
  desktop tool is tried again only when that next entry is a computer. A move
  to the cloud does not rerun that tool; the next environment call runs there.
  A second failure does not move again. A call a poll did take, and that never
  answered, keeps today's outcome-unknown message and is not run again. A
  computer the person named never moves (M-20261129-036). The desktop app
  disconnects when the machine is about to sleep, so its row is offline at
  once. An older app does not send that, and the 10 second rule covers it.
  With a saved order, a turn nobody asked for can start on the first computer
  set to Always allow. That is the same rule as a room follow-up treated as
  unattended work: Always allow may be used. It happens only when an order is
  stored. With no order, a turn nobody asked for still does not start on a
  computer.
- Auto never becomes the conversation's setting: see "Workspace: Auto
  remembers no place" above. Where a turn worked never drops
  `sagax-desktop` from the next turns (`server/desktop/desktop-bridge.e2e.test.ts`).
- A bridge is bound to the person of the session that registered it and to
  a secret only the desktop's main process holds; every poll, result and the
  tunnel re-check that the session is live and still that person. A turn's
  capability names the person at mount; the hub reaches only that person's
  own desktop. The server host is never a target; engine host tools stay
  denied (`withholdHostTools`); `sagax-desktop` tools are never pre-allowed.
- Egress: an HTTP(S) proxy on 127.0.0.1 with a per-thread credential, valid
  only while that thread runs a turn for that person on their computer
  (`turnNetworkProxy`); the drivers set HTTP(S)_PROXY with NO_PROXY for the
  model hosts. The desktop opens each connection itself, through the OS proxy
  and VPN, refuses its own loopback and link-local, and applies "local network
  only". Destinations (host:port only) go to `desktop-bridge-audit.jsonl` and
  the desktop's own activity log.
- The OS proxy, per destination: `session.resolveProxy` (it evaluates a PAC
  file the system names) gives the routes, tried in order (`proxyChain`,
  `openConnection` in `electron/desktop-tunnel.mjs`): HTTP CONNECT, HTTPS
  proxy, SOCKS4a and SOCKS5. A SOCKS5 user name and password comes from the
  app's `ALL_PROXY`/`SOCKS_PROXY` (`socks5://user:password@host:port`), else
  from what the person typed once in the app's own window when the proxy
  asked (`electron/proxy-credentials.mjs`: kept per proxy host:port with
  `safeStorage` in `proxy-passwords.bin`, Cancel not asked again until a
  restart, a refused saved password forgotten). The OS's own proxy passwords
  (Keychain, Credential Manager) are not read. A proxy that fails never turns
  into a direct connection unless the answer lists DIRECT after it; a failed
  system proxy lookup (PAC out of reach, script error) is direct and logged
  as `direct (system proxy lookup failed)`. Behind a proxy, a name this
  computer cannot resolve is the proxy's to resolve (never with "local
  network only", never `localhost`). The activity log records the route
  (`via`) and the detailed error; the server, the bot and the audit get only
  a coarse reason (`coarseFailure`), never the proxy's address. Real
  Electron: `pnpm exec electron scripts/verify/dev/verify-desktop-proxy.electron.mjs`.
- Local VM creation (`local_vm` action `create`, operation `vm_create`):
  only after the person's yes in the desktop app's own prompt
  (`confirmBridgeLocalVm` in `electron/main.mjs`, the Local VM's
  `confirmCreate`), the same one-click setup as the Computer tab from the
  server's own recipe (`localVmDesktopSpec`, checked on the desktop by
  `validLocalVmSpec`) on this app's `vm-home`. An existing VM is reported,
  never recreated; a stale one is repaired from the Computer tab only. After
  the yes (never before), steps go
  to `/api/desktop-bridge/<id>/progress` (that desktop's live job only, 50
  at most); the first one shows the bot's computer being set up to whoever
  can see the bot (`computer` `provisioning`, then `ready`). The step text
  is not shown live: it comes back in the tool's result. A turn that ends
  does not stop a creation under way; the next `create` or `status` reports
  it.
- Local VM screen (`local_vm` action `use`, operation `vm_computer_call`,
  capability `localVm`): the bot sees and drives that VM's own desktop
  (screenshot, get_screen_size, list_apps, click, move_cursor, drag,
  type_text, press_key, scroll). The desktop runs a fixed `cua-driver call`
  as user cua. The allow-list is `electron/local-vm-computer.mjs`, checked
  again from `server/computer/local-vm-computer.ts` before the call leaves (the two
  builds cannot import each other; `server/computer/local-vm-computer.test.ts` fails
  if they disagree). A tool or argument that is not listed is refused.
  Screenshots come back inline. A path, a shell line and the person's own
  screen are not reachable this way. `computer_use` stays the person's own
  screen and is still refused while Local VM is selected. action `tools`
  lists the screen tools on the server, with no desktop round trip. An older
  desktop answers Invalid request or Unsupported operation; the tool then
  says to update the Sagax app. The Computer tab stays a still image plus
  the power buttons.
- Attachments of the CURRENT message are the speaker's only when the first
  message naming them is theirs; small text ones are inlined, all are copied
  where the tools run at the first tool call, and the tag names that path.
- Archives (zip, tar, tar.gz, 7z; 250 MB per file): the server only LISTS
  them (`server/attachments/attachment-archives.ts`); they are unpacked where the bot
  works, next to the copy, at the first tool call (python3 in the server
  environment, `extract_archive` on the desktop, `electron/archive-extract.mjs`;
  solo: next to the upload). No links, nothing outside the folder, bomb limits
  (5000 files, 512 MB, ratio 200, depth 24), an encrypted zip kept as is. The
  message carries an `<attached-archive>` manifest. A small archive (at most
  256 KB) also has its text files inlined there (`.txt`, `.md`, `.csv`,
  `.tsv`, `.json`, 100 KB each, 256 KB together), read in memory on the
  server, so the bot applies a profile with `propose_profile`,
  `skill_manage`, `memory_update` and `propose_routine` and does not
  download the zip or open a browser to read it. Tests:
  `electron/archive-extract.node-test.mjs`, `server/attachments/attachment-archives.test.ts`,
  `server/archive-attachments.e2e.test.ts`, `server/desktop/desktop-bridge.e2e.test.ts`.
- Large conversation files: documents and audio stop at 250 MB, videos at
  1 GB, shared images at 32 MB and solo images at 90 MB. Pictures in one
  message share 200 MiB and at most 32 images on every host
  (`IMAGE_AGGREGATE_MAX_BYTES`/`MESSAGE_IMAGE_MAX_COUNT` in
  `server/attachments/attachments.ts`, mirrored in `src/lib/composer-attachments.ts`,
  enforced by `server/turns/turn-images.ts` and refused before upload by
  `startAttachmentUpload` with a composer notice). Other files keep no
  message count. `attach_file` copies use the same per-kind ceilings. The exact-message
  POST may resolve a visible file to `/api/threads/<thread>/files/<opaque>`;
  it never returns the host path. Every GET checks current thread and person
  access again. Downloads and image, audio or video previews support one
  standard byte Range with `Accept-Ranges`, `Content-Range`, 206 and 416.
  `openMessageFile().stream()` decrypts only the intersecting 64 KiB chunks.
  The web app gives large downloads to the browser and gives video or audio
  elements the opaque preview URL, so neither path builds a whole-file Blob.
  PDF and old-server compatibility previews keep their separate 25 MB shared
  and 90 MB solo memory limits, with Save a copy always visible. Provider
  media through `server/media/media-proxy.ts` forwards Range and seek headers up to
  1 GB per response, applies downstream backpressure, stops upstream on
  client close, and times out missing upstream headers. Range responses
  carry `Cache-Control: no-transform` (the Mobile app sidecar keeps it), so
  Caddy's `encode`, Cloudflare and other proxies never compress a body whose
  Content-Length and Content-Range describe stored bytes; Caddy already skips
  206. Tests:
  `server/threads/thread-files.e2e.test.ts`, `server/attachments/attachments-resume-org.e2e.test.ts`,
  `server/media/media-proxy.test.ts`, `src/components/AttachmentGallery.test.ts`,
  `src/components/bot-settings/FilesSection.media.dom.test.ts`,
  `server/turns/turn-images.test.ts`, `src/lib/attachment-uploads.test.ts`,
  `companion/test/proxy-response.test.ts`.
- The desktop never reads or writes the app's own data, its cookies or the
  person's credential stores through the bridge.
- My devices (2026-11-07): every Sagax install of the person is one of their
  devices. `DesktopBridges` keys a desktop by person + host name (lowercase)
  and remembers it in `DATA_DIR/desktop-devices.json` (name, platform, last
  seen, access) across reconnects and restarts; phones come from the push
  devices (presence only, never used by bots). Access per computer: `always`
  (bots use it), `ask` (a bot's request waits on the `use_computer` peer
  approval card, which offers Always allow), `never` (out of the Computer
  menu and of the default pick; a request naming it gets 403
  `access_never`). GET `/api/me/desktop-bridge` returns `devices` (this one
  first) and `order` (null until the person moves a row). POST
  `/api/me/desktop-bridge/computers/access` sets the level. POST
  `/api/me/desktop-bridge/computers/order` saves the order (`computer:<key>`
  and `cloud`). The rows show a rank, a drag handle, Move up and Move down.
  The Cloud row is a peek of `/api/computer/status` and never a wake. Settings
  > Computer and Remote sessions use the same device rows and registry.
  Execution on this computer updates the registration belonging to the current
  session. Network routing follows the person's synced preference. Turning it
  off sends new connections directly from the server. The session count comes
  from connections acknowledged by the desktop tunnel. Organization server
  mode uses the desktop bridge. Paired non-organization workspaces use the
  same bridge and its always/ask/never execution access (#4856); linked
  folders stay a distinct read setting, and a previous read-only folder grant
  never becomes Always allow for commands. Tests:
  `server/desktop/desktop-bridge-devices*.test.ts`,
  `electron/paired-workspace-access.node-test.mjs` (module under
  `electron/paired-workspace-access.mjs` so the packaged desktop can load it;
  `electron/packaged-imports.node-test.mjs` keeps every desktop import inside
  the `files:` globs),
  `src/components/remote-session/MyDevicesList.dom.test.ts`,
  `src/lib/desktop-bridge.test.ts`.
- Settings > Permissions > Devices (#6086)
  (`src/components/settings/DevicesSettings.tsx`, the sub-page
  `computer.devices`) is the one place in Settings for the person's devices,
  in three parts, each a component:
  - The one device list (`MyDevicesList`, rows from
    `src/components/remote-session/useMyDeviceRows.ts` and its pure rules in
    `my-device-rows.ts`): the device rows above (this computer first, what bots
    may do with another one, rename and remove); this computer itself where the
    server lists no device; what a phone paired to this computer may do back
    (its screen, and its browser in Advanced) with the item that unpairs it; and
    the session a browser or an app holds on this server, with Sign out in the
    row's menu. A device known to two sources is one row (`pairedOnRows`,
    `pairedOnlyDevices`, `deviceRowsModel`), and no source has a list of its
    own. Only the person's own sessions are rows (`ownSessions`): the server
    lists every session to someone who may manage people, and other people's
    stay out of this page.
  - One way to add a device (`AddDeviceGroup.tsx`): this computer's phone flow
    (`PhoneSetupFlow`, over HTTPS, Tailscale or Wi-Fi) and the server's
    one-time pairing code (`ServerPairingCard`, the form alone). The code is
    drawn only where it works: `usePairingCodeAccess` asks once who the session
    is and whether the server hands codes out, and the page offers the choice
    (the shared `SegmentedChoice`) only when both ways work. A browser on a
    solo server points to Devices in the desktop app for phone pairing. The
    group is hidden when the window offers no pairing method or desktop hint.
  - Remote access to this computer (`RemoteAccessGroup.tsx`, Advanced only): on and off, keep
    it awake, each direct way in as its own switch (this Wi-Fi, the private
    network), the Tailscale state with "Pair over Tailscale", "Pair on this
    Wi-Fi", the secure access account (who is signed in, Sign out, Retry), and
    the addresses a device can dial (`ConnectionDetail`). Every control of the
    former Remote access screen is here; that screen's component is gone, and
    its rules are `src/components/remote-access-status.ts`.
  `SECTION_PLACE` and `SECTION_LABEL` send every old `companion` link to this
  page (`src/lib/settings-sections.ts`, `src/lib/settings-link.ts`), and a
  pairing request (`phonePairingSettingsAction`) opens it with the phone flow in
  view. The desktop sidebar no longer polls for phone status (M-20261211-029).
  Each paired device shows its online state or last activity in the list.
  Settings search and the Computer page also link to Devices.
  Tests:
  `src/components/settings/DevicesSettings.dom.test.ts` (the page mounted in
  each context), `src/components/remote-session/my-device-rows.test.ts`,
  `src/components/remote-session/MyDevicesList.paired.test.ts`,
  `src/components/remote-session/MyDevicesList.paired.dom.test.ts`,
  `src/components/remote-access-status.test.ts`,
  `src/components/ServerPairingCard.test.ts`,
  `src/components/settings/OrgComputerSettings.test.ts`. Captures before and
  after, in the dark and the light skin, in French and in English:
  `scripts/capture/devices-page.mjs` into `docs/screenshots/devices-page/`.

A change under `server/` needs the server image redeployed; under `electron/`
a desktop rebuild.

## Coding branches: the person acts on them (2026-10-19)

Decision: "Mets le même encadré pour les éléments de coding" and "Je devrais
pouvoir interagir (commit, push, etc.), archiver". Details > Coding's pull
requests, branches and commits sit in the Routines card (`GROUPED_CARD`,
`GROUPED_ROW` in `src/lib/grouped-card.ts`, used by `RoutineList` grouped
and `ActivitySection`; never a copy of the classes). A branch row
(`src/components/bot-settings/CodeBranchList.tsx`) is its icon, name, a
status pill (Not pushed, Pushed, PR #n open, Merged, PR closed, Deleted),
then repository, commits ahead, changed files and time, and a "..." menu:
Commit (proposed message, editable; the changed files, all chosen), Push,
Open the pull request (or open one), View diff (the Code section's
`DiffView`), Show in folder (local app, a local path only), Open in
Computer, Archive or Unarchive, Delete local branch. Each action shows a
spinner on the row, then one line saying what happened or why not. A
pull request carries its head `branch` (`server/activity/activity-code-work.ts`),
so the card shows what the bot did to it until GitHub says more.

Rules, none optional (`server/routes/bot-code-branches.ts`, git in
`server/code-branches.ts`):

- Where (2026-11-02, a branch the bot made on the person's cloud computer
  read "elsewhere" with every action greyed): a branch is acted on only if
  its thread worked on it (its own calls; never the folder's checked-out
  branch just because it is there), WHERE that thread's git ran for it
  (`server/remote-support/branch-place.ts`: the newest call that created,
  checked out, committed on or pushed it, its `cd`s and `git -C` followed;
  `""` is the folder where that computer's commands start, a git run there
  with no `cd`). On one of the bot's computers the actions run there,
  through the channel the bot's own commands used (`branch-channels.ts`,
  `place: "remote"`, `computer` says which): `sagax-environment`
  run_command, the viewer's own cloud computer (server environment, in the
  bot's folder there); `sagax-desktop` run_command and `local_vm`, the
  viewer's own computer and its Local VM through their desktop app (its
  text answer framed: output and errors come back base64 on one marker
  line, exact); `vm_exec`, a solo server's Local VM (never an organization
  server's host; the frame sized to its 20,000 characters); a remote
  session. A tool's name is read the same way whatever engine wrote it
  (`toolKey`: `mcp__server__tool`, `server__tool`, pi's own
  `sagax_environment_run_command`, the ACP titles, Codex's bare name). The
  ACP engines other than Grok name a run_command row by its command text
  (`server/drivers/acp/session-stream.ts`), so their branch has no place
  and the panel offers to ask the bot. The desktop's own shell (`$SHELL
  -lc`) and a remote session's login shell get the command inside `/bin/sh
  -c '...'` (fish and csh users too: no word holds a backslash, a `!` or a
  line break, `q()`). The panel takes one command slot at a time per
  person on their computers (2026-11-03, review: it reads every row at
  once, and their bots need the same slots): the desktop app (it runs its
  jobs one at a time, a local model's answer beside them, and keeps
  eight), on the desktop the request named, and their cloud computer
  (sandboxd runs four commands of one person at once, shared by all their
  bots). A full computer reads busy, never
  stopped; a desktop command that ran out of time while that desktop stayed
  connected (a long job of its own ahead of it) reads busy, and the next
  panel commands to it answer busy at once while it still works. The panel
  holds at most one of the person's four sandboxd slots: while its command
  runs, a fourth command of their bots can still be refused (429), fewer
  refusals than before but not none. A command
  longer than its channel carries (a remote session's 8,000 characters, a
  solo Local VM's 20,000, the desktop app's 100,000; 120,000 UTF-8 bytes
  where Linux caps one argument at 131,072: the cloud computer, a Linux
  desktop, the desktop's Local VM) is not sent (`too_long`, 413), and a
  remote session's own `[cut at 64 KB]` mark reads as a cut, never as
  data. A commit there is one command (2026-11-03, final review: git add,
  then git commit only when the add worked), so a refusal before it runs
  (too long, busy, offline) leaves nothing staged. Every file checked in
  the dialog (it says so) commits every change, unnamed (`git add --all`),
  also those the list does not show (past 500, past a cut, made since), as
  the server path does; some files checked commits exactly those, each name
  to its last byte (`setWords`: a file "dup<LF>" is never committed as
  "dup"), a rename with its old path (given to git commit only: git add
  refuses a staged rename's old path). Too long, the answer says which: the
  message (`message_too_long_for_computer`: shorten it) or those files with
  it (`commit_too_long`). A cut status never lists a rename whose old path
  it lost; a word `q()` cannot carry exactly (a trailing line break) is
  refused, and a script holding a backslash, a `!` or a line break never
  reaches a login shell (`viaPosixShell` throws). One branch read is one script
  (one round trip after the folder probe), and git there takes no optional
  lock (`GIT_OPTIONAL_LOCKS=0`: no index.lock while the bot commits); the
  panel reads again only the rows of the conversation the bot just worked
  in. The folder is probed in one round trip (where the bot ran git, else
  another folder it ran git in there) and used by the real path of its
  repository's top folder (status names paths from there: a commit from a
  folder inside it missed them). A pull request read there runs nothing
  (`{ pull: null }`, and the panel does not ask). Only the viewer's own
  cloud computer and desktop are ever reached, never the bot owner's. Else
  the thread's own folder (`task.cwd`) when it is a git repository on this
  server. A branch no channel reaches (no computer of the person's, a tool
  no channel names, Boat cloud computers) reads `place: "elsewhere"`; an
  offline computer, an unknown folder, Windows or an unknown OS read as
  such, and a computer busy with other work (`busy`, 503) fails the read
  (also a read again over an earlier one: the row keeps its place and
  counts, and the menu never acts on that earlier read).
  In each of those the menu says why in plain words and what to do
  (outside the menu, which it describes), "Try again" first where reading
  it again can help (the computer was off or busy, its OS not known yet:
  the row then acts, or says why not), and each action becomes one click
  that asks the bot to do it ("Ask <bot> to do it", the request sent as
  the person's message in the branch's own conversation; a delete asks to
  confirm first). Never a silent grey menu, never "this server".
- Who: the thread must pass `thread.post` for the viewer (not theirs reads
  as 404). Their own branch asks no approval. Push and pull requests use
  their own credentials: on a solo server the host's git and gh are theirs;
  on an organization server only their GitHub connection
  (`usablePersonGithub`), as an extra header for github.com with no system
  or global git config, no credential helper, no ssh, and gh with
  `GH_TOKEN` and an empty config; without it the action is refused
  (`github_not_connected`), never done with the server's or the
  organization's tokens. The token rides the push call only (and the
  remote HEAD read with it), never status, add, commit or diff. The
  viewer's cloud computer holds only their own credentials too: their
  GitHub connection signs a push to `https://github.com/<repo>.git` and
  gh, through the exec's `SAGAX_GH_TOKEN` variable (never a command line);
  without a connection, or for a remote elsewhere than GitHub, that
  environment's own sign-in, which only they made there (Sagax puts
  nothing but their connection there, `github-connect.ts`), and a refusal
  says to connect GitHub (`github_not_connected`). A commit there is
  authored by them (their profile's name and email) when known, else by
  that environment's identity (none: `no_author`). Their own computer, its
  Local VM and a client's computer use that computer's own sign-in and
  identity (none: `no_git_identity`, which says to set git's name and
  email there, never the profile): no token is ever sent there (a push or
  pull request on a client's computer asks to confirm). On an
  organization server: a request with no person is refused (`no_person`),
  never run as the server; git and gh get no `HOME`, ssh agent or config
  folder of the server's (`isolated`); a commit needs the person's name and
  email (`no_author`); the repository's local and worktree git config
  must hold only plainly safe keys (`SAFE_LOCAL_CONFIG`, an allowlist:
  filters, diff drivers, signing programs, url rewrites, proxies, TLS,
  headers, helpers, includes and remote helpers are refused as
  `unsafe_config`, so an LFS repository is not acted on there); the push
  goes to `https://github.com/<repo>.git` named in the command (origin's
  URLs never decide it); a worktree counts only if its git folder is the
  repository's own; every answer (state, errors, git messages) shows a
  server path as its folder name only (`redactPaths`).
- What: never a force push, never the default branch (no push, delete or
  pull request): origin's HEAD, the remote's HEAD read at push time, and
  main, master, trunk and develop by name whatever HEAD says (or when
  origin has no HEAD); a pull request goes to GitHub's own default branch
  (`gh api repos/<repo>`) and never from it. Hooks, fsmonitor, textconv,
  signing programs and signature checks off on every call; gh runs in a
  fresh empty folder (an empty home and config per call on an
  organization server) with `--title`/`--body` from the commits, never
  `--fill`, the message
  through a fresh private temp file (`mkdtemp`, `wx`; never argv, never in
  the repository). Delete: refused while checked out in a
  worktree (no folder is ever removed); work not on origin needs
  `confirmUnpushed` (the panel asks twice). Pull requests: GitHub only,
  through `gh pr create --fill --repo`, an open one reused.
- Archive: per person and bot in `code-branch-archive.json` (0600), keyed
  `repo-or-folder:branch`; the branch stays; "Show archived (n)" brings it
  back. Archived branches do not take one of the five places.
- Every action writes an admin activity row (`code.branch.commit`, `push`,
  `pull_request`, `delete`, `archive`, `unarchive`).
- iOS and Android: their Coding section lists running jobs only, no
  branches yet; the card and a subset of actions (Push, PR, Archive) are
  for later.
- Tests: `server/routes/bot-code-branches.e2e.test.ts` (real git, a bare
  local remote; each computer kind, each action through the remote path,
  the credential rule), `server/remote-support/branch-place.test.ts`,
  `branch-channels.test.ts` (framing, and a branch read, committed and
  pushed through a login shell that is sh, bash, zsh, dash, ksh, csh or
  tcsh; the solo Local VM's clip; one desktop job at a time; reach per
  kind; five rows read at once against sandboxd's four-command gate; a
  long job holding the real desktop bridge; a remote session's cut mark
  and 8,000 characters, a message too long for it; a solo Local VM's frame
  cutting a rename refactor; each channel's length, in bytes where Linux
  caps one argument), `remote-code-branches.test.ts` (a rename a cut split,
  a picked rename committed as a move, every change with every file kept,
  one command per commit, a name ending in a line break),
  `src/components/bot-settings/CodeBranchList.test.ts`,
  `CodeBranchList.ask.test.ts` (the ask click, Try again), `ActivitySection.test.ts`,
  `server/activity/activity-code-work.test.ts`.
  Screenshots: `node scripts/capture/bot-panel-coding.mjs` (headless, the
  gallery `src/gallery/bot-panel-coding.html`).

## Computer tab and Local VM on an organization server

Since #4208 the old computer side panel (the bot panel's "computer view"
that replaced Activity, with a back arrow) is gone.
Every link that opens a bot's computer (the store's `computerOpen`: the
panel pill's restore, a sign-in card's Open, a place action, a branch's
computer, the VM workspace's way back, Teach a task) opens the bot panel
on Activity, where the Computer section (`bot-settings/ComputerCard.tsx`)
opens its one screen window: the desktop (`SandboxDesktopModal`), the
bot's browser (`BrowserWindow`) for a bot that works in its browser, a
browser sign-in or a place action's browser, or nothing for a VM (its row
opens the VM workspace) or a shell-only host. Closing the window leaves the
panel on Activity. A desktop paired to another host keeps its own computer
panel (`remote-desktop-panel.tsx`). Test: `src/components/teach-task.dom.test.ts`.

The Computer section's "..." menu holds the Works on choices (Auto, This
computer, Local VM, Cloud) and the marked hosts, and is hidden for a viewer
who may not change them. Local VM is listed when a connected computer
registered one, or on a solo server (its own Local VM). It stays in the
list, not selectable, with the reason, when the computer is not connected,
the desktop did not register a Local VM, the model cannot use one, or the
organization does not allow it. A cloud home has no Local VM, so the row is
absent. Choosing it saves `computer: "vm"` (`autoOnlyDestination`). There is no
Computer details window any more (owner decision 2026-11-17): the old
`ComputerPanel` and its parts are gone. Test:
`src/components/bot-settings/ComputerCard.test.ts`.

The Computer tab (`src/components/computer/OrgComputerTab.tsx`) draws the
solo screen: one rounded screen (`ComputerScreen.tsx`) with Play / Pause /
Stop on it and "<Bot>'s screen" below, and a usage panel that keeps
polling while the environment is off. Works on is not on this tab. It is
in Edit persona > Access, labelled Computer
(`worksOn` in `src/components/bot-settings/sections.ts`, `WorksOnSetting`).

Above the screen, one segmented control (`ScreenPicker`) when there is more
than one choice (2026-10-11): Cloud, then each of the person's online
computers that can run a Local VM, by the name its Sagax app registered
(see "One computer, one row" below), the most recently seen first (`computerChoices` in
`src/lib/desktop-bridge.ts`), so a person with two PCs sees two Local VMs.
A dot marks where the bot works; the first screen shown is that one
(`chosenComputer`). Picking one changes only what is shown and where that
Local VM's buttons go: `POST /api/me/desktop-bridge/local-vm` takes an
optional `desktopId` (a desktop id of the person's own, else 400), and
`DesktopBridges.request(..., desktopId)` reaches that desktop or answers 409
`not_connected` ("That computer is not connected right now ... or pick
another computer"); without it, the current one as before. Never another
person's desktop: the lookup stays by person. Browser mode is the
control's last chip, Browser, where the server has the built-in browser
(`builtInBrowserEnabled` or an installed engine; Screen | Browser on a solo
server): `BrowserPanel` in the screen's frame (`BrowserScreen`, "<Bot>'s
browser" below), opened first when the bot works on its browser. Tests:
`OrgComputerTab.test.ts`,
`server/desktop/desktop-bridge.test.ts`, `server/desktop/desktop-bridge-local-vm.test.ts`.
States are words (Off, Starting, Running, Paused, Error); never show the desktop's raw
answer. The server environment's live view is view-only with "Take control"
in the middle of the screen and a "Release control" chip while in control.

On an organization server the bot's Works on (or the conversation's pin)
decides where it runs, never a per-person switch (2026-10-02,
`resolveBotWorkplace`, `orgComputerFor` in `src/lib/place.ts`): Auto and
Cloud ("Cloud (server environment)") run in the person's server
environment, including a cloud routine and a room. Local VM and This
computer run on their own computer through the desktop app. No Boat, VPS
or host computer is claimed there, and a team computer does not open a
shared machine. Settings >
Computer says so and holds the Local VM card and the compact server
environment card (`settings/OrgComputerSettings.tsx`). VPS Computer and
Boat Computer are experimental flags (`features.vpsComputer`,
`features.boatComputer`, off): off hides their cards and backend choices
and, on a solo server only, the Cloud place; they never hide the
organization's Cloud nor the local places (`placeOffered(place, config,
organization)`). Tests: `OrgComputerTab.test.ts`,
`experimental-computers.test.ts`, `place.test.ts`,
`AccessSection.test.ts`, `server/desktop/desktop-bridge.test.ts`.

The Local VM in server mode lives on the person's computer
(`electron/local-vm.mjs`, `POST /api/me/desktop-bridge/local-vm`):

- Runtime detection runs on the desktop (Docker Desktop, OrbStack, Colima,
  Rancher Desktop, Podman; bare PATH, sockets, `docker context`), never on
  the organization server.
- A container whose bind mount or `com.openmausbot.workspace-path` label
  names another folder, or one that no longer exists, is stale: never
  started, recreated by setup on `<data>/vm-home` (the old folder is kept).
- Setup (one click) uses the server's recipe (`localVmDesktopSpec`), which
  the desktop checks (`validLocalVmSpec`) before running it. Nothing is
  installed without the person's click and an OS dialog.
- Tests never create a container under the real name: vitest sets
  `SAGAX_LOCAL_VM_TEST_NAMESPACE` (`server/testing/global-setup.ts`), names
  become `openmausbot-test-<ns>-computer`, labeled and removed at the end;
  a real-named VM is refused in the temp folder (`localVmFolderRefusal`).
  Tests: `electron/local-vm.node-test.mjs`, `server/computer/local-vm-hygiene.test.ts`,
  `server/desktop/desktop-bridge-local-vm.test.ts`.
- The bot sees and drives that VM's desktop with `local_vm` action `use`
  (operation `vm_computer_call`). The Computer tab itself stays a still
  image and the power buttons. See Desktop bridge above.
- iPhone and iPad show that same still and those power buttons when the
  phone is paired to the organization server and Works on is Local VM or
  This computer (`OrgLocalVmScreen` in
  `ios/Sources/CompanionCore/LocalVmComputer.swift`, drawn from
  `ios/App/ComputerView.swift` for both `ComputerView` and
  `BotPanelComputer`). Take control stays on the server environment. The
  bot still drives the VM with `local_vm` action `use`. The phone does
  not send `use`. A sidecar pairing is not an organization, so the
  sidecar allow-list is not widened for these routes: the app does not
  ask them there. Auto and Cloud keep the existing computer viewer.
  The same picker sits above the screen (`ios/App/ComputerChooser.swift`,
  `PersonDesktopBridge.computerChoices` and `chosen`, `desktopId` on
  `localVm(action:)`), and its Browser chip is browser mode, drawn like the
  VM as on the desktop (#473): the card is a live preview in the VM's 16:10
  frame (`ios/App/BrowserLiveView.swift` over
  `GET /api/bots/:id/browser/live?preview=1`, each frame acknowledged;
  Connecting, Busy, Live, Closed (`offline`, asked again every 10 s) and
  Error with Retry), and Take control opens a modal on the full stream where
  a tap, a drag (wheel) and the keyboard drive the page and back, forward and
  reload run (`POST /api/bots/:id/browser/action`: the first touch takes the
  browser, 8 idle seconds or Hand back control release it, closing releases;
  `BrowserLive.swift`, `BrowserLiveClient.swift`). While the modal is open the
  card streams nothing. Screenshots: `-browserGallery
  <live|offline|error|busy|connecting|takeover|window>` (DEBUG only).
  Tests: `ios/Tests/CompanionCoreTests/LocalVmComputerTests.swift`
  (`ComputerChoiceTests`), `BrowserLiveTests.swift` (`swift test` in
  `ios/`).

## My Chrome: a bot drives the person's own Chrome (2026-10-19)

Port of upstream (My Chrome), narrowed by the maintainer's rules. Off by default. Settings >
Experimental > My Chrome (`src/components/settings/MyChromeSettings.tsx`,
under the built-in browser row) turns it on and lists the allowed sites, each
one exact origin (`https://host[:port]`, `http://localhost:port` the only
plain http; `server/browser/my-chrome/sites.ts`), with Revoke, Stop / Resume
and Chrome's address. A bot uses it when its browser session is "My Chrome"
(`browserProfile: "my-chrome"`, `MY_CHROME_PROFILE`; BrowserProfilesManager
offers it where the server does). Settings live in `my-chrome.json` (0600,
`server/browser/my-chrome/settings.ts`); a file that does not read is "off".
An organization server never offers it unless that file says
`allowOnOrganizationServer: true` by hand (no route sets it).

- The engine is still agent-browser (`AGENT_BROWSER_CDP`), but it reaches the
  gate (`server/browser/my-chrome/gate.ts`), never Chrome: a loopback
  WebSocket with a random 48-hex path per bot session. The gate holds one
  DevTools connection to the person's Chrome, found from the setting (a port,
  a loopback `ws://` or `http://`) or Chrome's `DevToolsActivePort` file
  (`locate.ts`: that file only, never the profile's cookies, Login Data or
  history; remote debugging on at `chrome://inspect/#remote-debugging`,
  Chrome 144+, which asks the person before it lets Sagax in).
- The engine sees only the tabs it opened through the gate (and popups they
  opened): `Target.getTargets` is filtered, attaching to any other tab is
  refused. A new tab starts blank, gets its guard, then goes to the address.
  The guard (the gate's own session per tab) intercepts documents (`Fetch`)
  and fails any top-level navigation outside the allowed sites: address,
  link, redirect, form, script, popup (held by `Target.autoAttachRelated`
  until guarded). Revoking a site refuses the engine on it at once.
- `cdp-policy.ts` allowlists methods: no cookie call (`Network.getCookies`,
  `getAllCookies`, `Storage.*`, `Page.getCookies`), no storage of any origin
  (`DOMStorage`, `IndexedDB`, `CacheStorage`), no body or interception
  (`getResponseBody`, `loadNetworkResource`, `Fetch`), no browser-wide call,
  context, download, file upload, permission, autofill. Network events lose
  every header, cookie and body; the `ExtraInfo` events are dropped. Frames
  and workers of another site inside an allowed page are detached from the
  engine; a frame of another origin on the same site (it would share the
  page's process) is not loaded (`maybeSameSite`, errs toward "same").
  `Page.captureSnapshot` and `addScriptToEvaluateOnNewDocument` with
  `runImmediately` are refused, downloads are denied in the tab, and a
  network event toward a site not allowed shows its origin only (no path,
  query or initiator). Unknown methods are refused.
- Each driven tab carries a banner (bottom right, "A Sagax bot is driving
  this tab" / "Un bot Sagax pilote cet onglet") in an isolated world, hidden
  from the accessibility tree, with a Stop button whose binding exists only
  in that world and counts only a trusted click. Sagax shows its own banner
  while a bot drives (`src/components/MyChromeIndicator.tsx`: which bot, on
  which site, Stop). Stop (`POST /api/my-chrome/stop`, the tab's button, or
  turning My Chrome off) terminates every engine connection first, then
  removes the guards and banners, closes the Chrome connection and the
  engines' sessions and forgets every gate address handed out (a copy left
  in an engine's environment cannot reconnect after Resume); `stopped` is
  saved and holds until Resume.
- `/api/my-chrome/*` answers the person only (security review 2026-10-20,
  #834): a session that is not an act/actAs one, or loopback on the desktop
  (Electron's capability); a headless server's loopback (a bot's shell) is
  refused.
- A bot with a shell (command tool) on the same computer as the person's
  Chrome is never given My Chrome (2026-10-20, after #838): it could read
  Chrome's `DevToolsActivePort` and talk to Chrome without the gate. It keeps
  its own bot browser. `server/browser/my-chrome/shell.ts`
  (`hasShellOnThisComputer`: every engine has a shell, so only a cloud-only
  or team-computer bot has none here); `effectiveBrowserProfile` in
  server/index.ts maps "my-chrome" to the bot's own session for a bot with a
  shell (session, integration, internal browser route), `MyChromeService.urlFor`
  refuses it too, the prompt says so (`MY_CHROME_SHELL_PROMPT`) and the
  profile picker's hint says "This bot has a terminal on your computer: it
  uses its own browser" (`shellBotIds` in the status). The saved profile
  stays "my-chrome" and applies again if the shell goes away.
- Gate hardening (2026-10-20): `Page.navigateToHistoryEntry` reads the
  entry's address first and refuses one off the allowed sites (the
  back/forward cache restores a page with no request for the Fetch guard to
  see; an unreadable entry is refused); the banner host carries `!important`
  inline styles and a MutationObserver that restores them (a page stylesheet
  or `host.style` cannot hide it).
- The bot's calls (`server/browser/my-chrome/pilot.ts`, from the internal
  browser route): only the page tools (no `agent_browser_eval`, cookies,
  state, profiles, `read` with a URL, screenshot to a file), elements only by
  `@eN` refs. A payment or purchase, a send (form, email, message, post,
  save, confirm) or a delete waits on the same Allow / Deny card as a safety
  hold (`confirmHeldCard` in server/index.ts), and the person's level
  answers it (#3502): the card reads the one Full access decision
  (`server/approvals/full-access-gate.ts`, marker `browser-held`). At Full
  access the bot acts unless one of the gate's holds applies (an
  organization rule set to Refuse or Ask first, the person's own rule or a
  security key they set on the action, isolation between people: a guest's
  turn, a mail-woken run still confined (#4226: a Full bot's routine its owner
  confirmed is not), another person speaking), and the conversation and
  the decision journal name what was paid, sent or deleted
  (`myChromeHeldLevel`, `myChromeLevelAnswered`). Approve for me reads it the
  way it reads a safety hold on any other permission card: the card comes,
  as at Ask; its own Always allow below answers it at every level. It is named from the role and name of the ref in the
  bot's last snapshot, the key (Enter or Space, except after typing in a
  search box), text with a line break, or an address (`/delete`,
  `/checkout`...). An unknown ref or a button with no name is a card too.
  Refs come only from a snapshot (JSON `data.refs` first; a ref the text
  names twice differently is dropped), never from page text read by another
  tool. Enter or Space with any modifier (Control+Enter...) is a send.
  The card offers "Always allow" for one kind (payment, send or delete) on
  one exact origin (`my_chrome:<kind>:<origin>`, `myChromeAllowKey`), saved
  in the bot's `alwaysAllow` through the usual route (step-up, answerer
  checks) and revocable there; a doubt ("unclear") or a page without a web
  origin is carded every time.
  Passwords go only through the vault's `fill_credential`. What the gate
  blocked is added to the next result. The bot's prompt gets
  `MY_CHROME_SYSTEM_PROMPT`. A confidential conversation never uses it.
- Routes: `POST /api/my-chrome/{status,enable,sites,sites/revoke,address,stop,resume}`,
  POST only, the person or an admin (`adminOrDelegate(server.settings)`),
  admin and off in the agent tool policy.
- The egress gate of the bots' own browsers (#2930) does not apply to My
  Chrome (the person's browser); the site allowlist and the gate do.
  `browserEngine.attachCdpUrl` keeps its old meaning (every bot attaches,
  ungated): an operator setting, separate from My Chrome.

Tests: `server/browser/my-chrome/my-chrome.test.ts` (sites, settings,
locating Chrome, the DevTools policy, cards), `server/routes/my-chrome.test.ts`,
`src/components/MyChromeIndicator.dom.test.ts`, and
`server/browser/my-chrome/my-chrome.e2e.test.ts` against a throwaway headless
Chrome for Testing (temporary profile, `--headless=new`, its own loopback
port; `SAGAX_TEST_CHROME` or the Playwright cache, never the person's
Chrome) and two local sites: the person's tabs stay invisible, every cookie
and storage call is refused, no address, link, redirect or popup reaches the
other site, its frame stays away from the engine, revoking works at once, the
banner's Stop (a trusted click) and Sagax's Stop cut at once. With
`SAGAX_TEST_AGENT_BROWSER=<agent-browser binary>` the last suite drives the
real tool path: cards for delete, payment and send, refusals, Stop.

## Teach by demonstration (2026-10-16)

Offered again (#4208, after #4209 hid it): one switch, `TEACH_TASK_OFFERED`
in `shared/teach-task.ts`, is on. It drives the composer's + menu, the "/"
menu's `/learn` (desktop, web app, and the phone app through
`features.teachTask` of `GET /api/config`, where `/learn` is the way the
phone teaches), and the server's `/learn` expansion. A desktop paired to
another host offers only "Describe it in words": its computer panel does
not record.

What it does, end to end: the person shows a task (or describes it), the
bot records the steps and saves them as a skill it can replay.

1. The + menu > Teach a task opens the chooser (`TeachChooserDialog`):
   "Show it in the browser" when the bot has a browser this person can open,
   "Show it in my Chrome" where My Chrome is offered, "Describe it in words".
2. Show it in the browser opens the bot panel on Activity, whose Computer
   section opens the one screen window on the bot's browser with teaching
   on (`toggleComputer` with `view: "teach"`, `ComputerCard`,
   `BrowserWindow teach`). The window starts the recording as soon as the
   browser is ready (`record-start`), with the person in control.
3. While it records, the bar at the top of the window says so, in the
   reference's look (`TeachRecordingBar`): one rounded row (10px radius,
   10px 10px 10px 12px padding, 16px gap, raised surface, 12px blur), the
   sentence, Stop with a filled square and the elapsed time (m:ss, "Stop
   and save recording") and a close mark that discards it
   (`record-discard`); a 2px red frame (#aa122e) sits over the page. These
   are the values the reference app's own teaching controls use (its
   recording pill, Stop, Discard and recording frame).
4. Stop (`record-stop`) opens the steps editor (`TeachStepsDialog`,
   `inline`) inside that same screen window: review, then Save as a skill.
   It is not a detail panel. That panel closes the computer, and the
   window (which owned the editor) unmounted, so Stop dropped the steps.
   If the browser window is already open, teaching still starts there:
   the live view stays mounted and follows the teach prop.
5. Describe it in words puts `/learn ` in the message bar. The bot asks
   what only the person can settle as a question card (its native question
   tool, else `ask_choice`), pinned over the message box like every
   question (`src/lib/pinned-waiting.ts`), never as a question in its reply.

What was broken before #4208, and how to see it on 0.8.103: (1) the + menu
entry opened the old computer side panel (Cloud selector, back arrow,
Details) instead of a window; (2) the recording was handed over through
that panel (`src/lib/teach-request.ts`, removed): with the panel drawing the
bot's screen instead of its browser (a bot that works on Cloud or a Local
VM), nothing took the request and no recording started, so Stop never
came; (3) the window's recording bar had no Discard and no elapsed time;
(4) `/learn` told the bot to make its own choice and not stall, so what
only the person could settle was guessed rather than asked in the pinned
zone. Reproduce: pick a bot that works on
Cloud, + > Teach a task > Show it in the browser: the side panel shows the
cloud screen and no recording starts.

Tests: `src/components/teach-task.dom.test.ts` (the chooser, the window on
the bot's browser, `record-start`, the recording bar, one window per bot,
the restore), `src/components/teach-task.test.ts` (the side panel and its
hand-over are gone), `server/skills/skill-learn.test.ts` (the pinned
question). Captures: the gallery `src/gallery/teach-task.html`
(`node scripts/capture/teach-task.mjs`).
Pieces: `shared/teach-recording.ts` (masking rules, SKILL.md builder),
`server/browser/browser-teach.ts` (recorder), the `record-start`, `record-stop` and
`record-discard` actions of `server/browser/browser-live.ts`,
`src/components/TeachStepsDialog.tsx` (editor and chooser),
`src/components/TeachRecordingBar.tsx` (the recording bar and frame). Rules, covered by `shared/teach-recording.test.ts`
and `server/browser/browser-teach.test.ts`:

- Only the person's own input through the live view is recorded (clicks,
  typed text, Enter/Tab/Escape, toolbar commands), never the bot's tool
  calls, and only for the person who started it in that browser session.
- A click asks the page (engine `eval`) for the element's role and
  accessible name; typing asks for the focused field's kind. A field's
  value is never read.
- Text typed in a password, one-time code, card, PIN or key field, in a
  field the page could not describe, or text that reads as a credential
  (JWT, token, key, card number) is never kept: the step says a secret goes
  there and the skill asks the person at run time. Addresses lose user info,
  secret query values and token fragments.
- The recording lives in server memory only: handed over once on stop,
  dropped on discard, after 30 minutes idle, 2 minutes after the person's
  last view of that browser closed, and on sign-out. Nothing is logged or
  written. The editor's list lives in the window; the raw recording is
  downloaded only when the person ticks "keep the raw recording".
- Saving builds a SKILL.md from the step fields (page words quoted, bounded,
  cleaned) and installs it through `POST /api/bots/:id/shown-path`, so it
  arrives turned off, with the skills routes' rights and an audit row. The
  person re-reads the steps first. Closing without saving, or mode `refuse`,
  writes nothing. A skill of the same name is replaced only when they send
  `replace: true`. Uploaded skills stay on `skill-upload`, which still
  refuses a name the bot already has. The bot replays the saved skill with
  its browser or computer tools and its usual approvals. The phone has the
  same review in Skills (one step per line).
- Not done: recording the desktop screen (only the bot's browser).

## Cloud agent runner: sagax-runner and the sagax-run image (2026-10-19)

The process of a cloud agent run's Pod (Perspicax spec "cloud agents",
lot P1.4). Entry `server/sagax-runner.ts` (at the server root so the
drivers' helpers resolve beside it once bundled), code in `server/runner/`,
image `deploy/run/Dockerfile` (built locally by `scripts/build-run-image.sh`,
never pushed). The Pod comes from the run provisioner
(`server/sandbox/sandboxd-runs-spec.ts`). Rules, none optional:

- The image has no Hermes, so its engines stage runs
  `scripts/harden-image-deps.mjs --no-venv` (npm overlay only; a venv found
  anyway fails the build). Without the flag the script requires a Hermes
  venv and the build stops at "no venv found" (fixed 2026-10-20).

- Known MVP limit: one run token, also the model proxy key, so the agent
  can call the runner routes itself; `verify` is information, not proof,
  and Perspicax checks every bundle again.
- HTTPS out only, no port (CA-3): bootstrap, secrets (once), events in
  batches (256 events, 1 MiB), long-polled commands, bundle. Every call
  carries the run token; a 401 anywhere stops the runner at once (engine
  stopped, secrets wiped, nothing more sent). `PX_CONTROL_URL` is https
  (loopback http for tests), and the token is only sent to its origin:
  a bootstrap whose `git_url` or `model_proxy` points elsewhere fails.
- Duration: the runner's own deadline comes from the bootstrap
  (`limits.max_duration_sec`) and is re-armed by a `limits` command
  (`{max_duration_sec}`: what the Pod has left after an admin extended the
  run, 1 s to 12 h, a number only). Perspicax enforces the run's maximum
  too; the Pod's hard deadline is the 12 h cap.
- Secrets: one 0400 file each in `/dev/shm/px-secrets` (memory), visible
  to `setup`; the `setup_only` ones (the default) are erased before the
  engine starts. Every secret value and the run token are masked in all
  events (`server/runner/mask.ts`, engine events masked whole before any
  cut). Nothing `setup` started survives it (process group killed, and on
  Linux any process whose environment holds a `setup_only` value). A branch
  whose diff or commit messages hold a secret value is never bundled (a
  warning names the files). The setup of a followup Pod runs the repository
  as the agent left it; the runner's own git calls ignore its hooks and
  fsmonitor.
- Git: read through Perspicax with the token as
  `http.<git_url>.extraHeader` in `GIT_CONFIG_*` variables (never argv,
  never `.git/config`), `remote.origin.pushurl = no-push://`, a pre-push
  hook that refuses (comfort only). The branch is `px/*`, never the base.
  Publishing is the incremental `git bundle create - ^<last_pushed_sha or
  base_sha> refs/heads/<branch>`, checked to name that one reference,
  posted to Perspicax, which pushes (CA-5); `received` and `pushed` move
  the start of the next bundle, `refused` is a visible warning. A followup
  Pod starts from the branch on the repository and fast-forwards a reused
  clone to it.
- Engines are Sagax's own drivers, headless (`server/runner/engine-drivers.ts`):
  Claude Code with `ANTHROPIC_BASE_URL`/`ANTHROPIC_API_KEY` = model proxy and
  run token; Codex on the driver's Company provider at
  `<model_proxy.openai>/v1` with the token in `SAGAX_COMPANY_API_KEY`. No
  engine code in the runner; approval level from the bootstrap
  (`approval_level`, default `auto`), commits by the bootstrap's `author`
  (default Pulsatrix Agent), the command long poll starts at
  `commands_after` (a followup Pod never replays an old stop). Residual asks become
  `approval` events answered by the `approve` command (unknown option = deny).
- Tests: `server/runner/runner.test.ts` (whole cycle against
  `server/testing/fake-perspicax-runner.ts`, real smart HTTP git, fake
  engine; Git guard negatives), `server/runner/runner-drivers.test.ts` (the
  real Claude and Codex drivers with their fake CLIs),
  `server/runner/units.test.ts`.

## Screen side panel, Cmd+Shift+B (#4452)

`ScreenPanel` (src/components/ScreenPanel.tsx) is the one docked column beside
the chat that shows the selected bot's live screen; its open state is a module
store (`src/lib/screen-panel.ts`) toggled by Cmd+Shift+B (Ctrl+Shift+B
elsewhere, `appShortcutFor` "toggle-screen-panel", useShellNavigation). The
browser tab hosts `LiveBrowser` unchanged through `BrowserPanel live`, so take
control, give back and typing are the takeover's. The headless page follows
the stage (`panelBrowserViewport`, action `viewport`): a tall narrow panel is
a tall narrow page, not a 1280x720 picture letterboxed in the middle (#5021).
My Chrome and a headed window keep the size the person set. Width: own key, 360 to 960.
Esc or the round X closes it. One top row for every place (`ScreenPanelBar`, src/components/ScreenPanelChrome.tsx, M-20261127-181): the place's own part on the left (the browser's page tabs through `LiveBrowserDocked.bar`, the VM's or remote computer's name), then Take control (`ControlSwitch`, the one switch of the browser, the VM and the remote; left of the places so a place without it, a Local VM, moves nothing), place selector (`PillTabs`), Mark up, Detach, Expand, Close, in that order; the browser's second row keeps only back, forward, reload, the address, profiles and its menu. A narrow bar folds labels (`ScreenBar`, the `FOLD_*` classes), never the order. The VM's and remote computer's screen fits the column (`ScreenFit` in ScreenPlaces.tsx, `fitScreen` in src/lib/screen-places.ts): the dark frame is exactly the picture, the whole width or height of the room at the picture's proportions, at the top, refitted on every resize; it fills the room until the picture shows. Mark up (the pen button, `ScreenMarks.tsx`, `src/lib/screen-marks.ts`): highlight, arrow, circle and freehand over the frame in frame coordinates, plus a note; Send makes one message (the frame with the marks as a PNG, the element under each mark from the browser live action `describe`, the note) through the ordinary send, `busyMode` steer while the bot works. A later lot adds the VM and remote tabs.
Page dialogs (#9885): the live view's stream carries a `dialog` event, `{ url }`, the address of the frame that opened a JavaScript dialog, without credentials, query or fragment (empty when it has none to show). The engine's stream reports no dialog, so `server/browser/browser-dialogs.ts` listens on the browser's own DevTools socket; never for a preview or the person's own Chrome, and not to a view while another one holds the browser. After Chrome is relaunched under an open view, the view attaches again when the stream reports the browser connected. A dialog already open when the view connects is not reported.

States of the bar (M-20261127-180, #5480): the marks overlay sits in the page's stage only (`LiveBrowserDocked.stageOverlay`, `data-screen-stage` for the VM and remote), so the pen, Detach, Expand, Close and the two rows stay usable; the pen, Done in the marks bar and Escape (from the panel, the note, or no focus) end marking before Escape closes anything; an open menu, dialog or `details` menu takes Escape first. The address field is `BrowserPanel.tsx-parts/useAddressBar.ts`: read-only only when the person cannot open a page (view-only, not connected, another window holds it); Enter while a take or an action runs keeps the latest address and opens it when the browser is free; the invalid message is for an empty entry or a scheme the panel does not open, and typing or the field becoming read-only clears it; the field follows the page until the person edits it, and Enter, leaving the field or Escape hands it back to the page's address. A refused take drops a Take control held on purpose (`onRefused` of `createBrowserControl`), so the next automatic take goes back after idle time. A `url` event moves the active tab (`src/lib/browser-page.ts`, `followActiveUrl`): a new document's title is dropped until the engine lists the tabs again, and the tab reads as its host meanwhile. The server replays the tabs and url it withheld while another view held the browser, with the frame, on release. Detach and Expand open the place's own window (`ScreenPanelWindowHost`: the browser's, the server environment's desktop, a drivable remote session's); a Local VM or a remote session it cannot drive offers neither; while the place's window is open from Expand, the column draws no second live view. The ⋯ menu closes on Escape or a press outside (`useLiveBrowserMenu`).
Tests: `src/components/ScreenPanel.dom.test.ts` (the same buttons in the same order in every place), `src/components/ScreenPlaces.fit.dom.test.ts`, `src/components/BrowserPanel.address.dom.test.ts`, `src/components/ScreenPanelWindowHost.dom.test.ts`, `src/lib/browser-page.test.ts`, `src/lib/screen-panel.test.ts`,
`src/lib/keyboard-shortcuts.test.ts`, `src/lib/screen-marks.test.ts`, `src/components/ScreenMarks.dom.test.ts`, `server/browser/browser-live.test.ts`. Capture: `scripts/capture/screen-panel.mjs`, `scripts/capture/screen-panel-parity.mjs` (both modes stacked and the VM at three widths, against the gallery's stand-in VNC server); the bar's states with a stand-in browser that answers take, navigate and release: `src/gallery/screen-panel-states.html`.

Sizes (M-20261127-179): the row, title, tool and fold classes live in `src/components/ScreenPanelChrome.tsx` (`SCREEN_PANEL_TOP_ROW`, `SCREEN_PANEL_TITLE`, `SCREEN_PANEL_TOOL`; `ScreenBar`, the measuring row behind the `FOLD_*` classes), built from `src/lib/circle-button.ts`; the appearance rule is the design reference, section 8.14. Capture: `scripts/capture/browser-panel-sizes.mjs`.
