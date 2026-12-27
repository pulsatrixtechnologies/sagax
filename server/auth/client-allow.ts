// The route table of a `client` session (what it may call), kept apart from the
// auth resolver in request-auth.ts.
import { CLIENT_MEMORY_ROUTES } from "./client-memory-routes.ts";
import { CLIENT_APPROVAL_ROUTES } from "./client-approval-routes.ts";
import { CLIENT_DESKTOP_BRIDGE_ROUTES } from "./client-desktop-bridge-routes.ts";
import { CLIENT_SESSION_ROUTES } from "./client-session-routes.ts";
import type { ClientRoute } from "./client-route-types.ts";

export type { ClientFeature, ClientFeatures, ClientRoute } from "./client-route-types.ts";

export const CLIENT_ALLOW: ReadonlyArray<ClientRoute> = [
  ...CLIENT_SESSION_ROUTES,
  // in-app feedback (#2618, #3299, server/routes/feedback.ts): the session
  // person's own reports, started from /feedback in a chat. Token config stays admin.
  { methods: ["GET"], path: /^\/api\/feedback$/ },
  { methods: ["POST"], path: /^\/api\/insights\/events$/ },
  // own preferences (organization server; the handler answers the session's person only)
  { methods: ["GET", "PUT", "PATCH"], path: /^\/api\/me\/preferences$/ },
  // Content between people (server/routes/moderation.ts, App Store 1.2): the
  // person's own blocked people and terms acceptance (the handler answers the
  // session's person only), and a report on a message of a thread they read
  // (the thread gates run first). The reports list stays admin.
  { methods: ["GET", "POST"], path: /^\/api\/me\/blocks$/ },
  { methods: ["DELETE"], path: /^\/api\/me\/blocks\/[^/]{1,600}$/ },
  { methods: ["GET", "POST"], path: /^\/api\/me\/terms$/ },
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/report$/ },
  // own model, effort and notification choices for a bot this person does not own
  { methods: ["GET"], path: /^\/api\/me\/bot-overrides$/ },
  { methods: ["PUT"], path: /^\/api\/me\/bot-overrides\/[\w-]+$/ },
  // the desktop's look on a personal computer, for the phone's "Same as my computer"
  { methods: ["GET", "PUT"], path: /^\/api\/me\/appearance$/ },
  // #2695: the person's own signal budget and quiet hours on a personal computer
  { methods: ["GET", "PUT"], path: /^\/api\/me\/signals$/ },
  // #3423: the person's own proactive choices (which watch domains, on which
  // of their bots); the handler answers the session's person only
  { methods: ["GET", "PUT"], path: /^\/api\/me\/proactive$/ },
  // own photo on an organization server (server/routes/me-avatar.ts): written
  // to Perspicax with the session person's own sign-in token, never anyone else's
  { methods: ["PUT", "DELETE"], path: /^\/api\/me\/avatar$/ },
  // #3424: own About me and what one's own bots learned about one
  // (server/routes/bot-memory.ts): the session person's alone, never another's
  { methods: ["GET", "PUT"], path: /^\/api\/me\/about-me$/ },
  { methods: ["GET"], path: /^\/api\/profile\/learned$/ },
  { methods: ["POST"], path: /^\/api\/profile\/learned\/[\w-]+\/remove$/ },
  // own achievements (server/routes/achievements.ts: the session's person only),
  // and colleagues' points (shared unless that person stored public false)
  { methods: ["GET"], path: /^\/api\/me\/achievements$/ },
  { methods: ["POST"], path: /^\/api\/me\/achievements\/events$/ },
  { methods: ["PUT"], path: /^\/api\/me\/achievements\/settings$/ },
  { methods: ["GET"], path: /^\/api\/achievements\/public$/ },
  // own profile figures (server/routes/profile-summary.ts: the session's person only, read only)
  { methods: ["GET"], path: /^\/api\/me\/profile-summary$/ },
  // own phone tools (server/routes/phone-tools.ts: the session's person and
  // this device only; a bot's session is refused by the handler)
  // own device settings (#1545, server/routes/device-settings.ts: the session's
  // person only; answers from that person's own app, never a bot's)
  { methods: ["GET"], path: /^\/api\/me\/device-settings\/requests$/ },
  { methods: ["POST"], path: /^\/api\/me\/device-settings\/requests\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/me\/device-settings\/apply$/ },
  { methods: ["POST"], path: /^\/api\/me\/phone-tools\/device$/ },
  { methods: ["GET"], path: /^\/api\/me\/phone-tools\/requests$/ },
  { methods: ["POST"], path: /^\/api\/me\/phone-tools\/requests\/[\w-]+$/ },
  { methods: ["GET", "DELETE"], path: /^\/api\/me\/phone-tools\/grants$/ },
  // "Scanner avec l'iPhone" from the person's own computer (the handler refuses a bot or a phone)
  { methods: ["GET", "POST"], path: /^\/api\/me\/phone-tools\/card-scan$/ },
  { methods: ["POST"], path: /^\/api\/me\/phone-tools\/card-scan\/[\w-]+\/wait$/ },
  { methods: ["DELETE"], path: /^\/api\/me\/phone-tools\/card-scan\/[\w-]+$/ },
  // People's custom labels (server/routes/person-labels.ts): everyone reads
  // them; the handler lets a person change their own, an organization admin
  // anyone's and a team manager their team's people.
  { methods: ["GET"], path: /^\/api\/people\/labels$/ },
  { methods: ["PUT"], path: /^\/api\/people\/pr_[0-9a-f-]{36}\/label$/ },
  // The bot settings of the phone's Settings sheet (auto-review default, time
  // zone): the person's own on an organization server; on a solo server the
  // handler lets only the owner change the server's.
  { methods: ["GET", "PUT"], path: /^\/api\/settings\/bot$/ },
  // Delete my account (organization server: the handler deletes only the
  // session's own person; a solo server answers 400 personal_server).
  { methods: ["DELETE"], path: /^\/api\/me$/ },
  // Sign in again right before that deletion (2026-10-18): the handler opens
  // a ticket for the session's own person only.
  { methods: ["POST"], path: /^\/api\/me\/reauth$/ },
  // The phone's Bot Computer screen: one route for the person's own
  // computer (their server environment, or this computer's local container,
  // which the handler keeps to the owner).
  { methods: ["GET"], path: /^\/api\/computer\/status$/ },
  // the live view and capture of a bot's own cloud computer: the handler
  // lets only that bot's owner (or this computer's own person) through
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/computer\/(?:join|screenshot)$/ },
  // the bot panel's Computer row thumbnail: the handler keeps a person's own
  // capture to them and the bot's computer captures to who may see it
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/computer\/thumbnail$/ },
  // Computer tab: attach enrolled unattended hosts to a bot the person edits.
  // Handler enforces person isolation (own hosts only) in remote-bot-hosts.ts.
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]{1,80}\/remote-hosts$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]{1,80}\/remote-hosts\/(h_[0-9a-f]{32})$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]{1,80}\/remote-hosts\/(h_[0-9a-f]{32})\/open$/ },
  // Computers panel: the person's own enrolled hosts, an install code to add
  // one (Unattended Remote Control) and placing one on their own team.
  // Handler enforces person isolation in routes/remote-hosts.ts.
  { methods: ["GET"], path: /^\/api\/remote-hosts$/ },
  { methods: ["POST"], path: /^\/api\/remote-hosts\/code$/ },
  { methods: ["PUT"], path: /^\/api\/remote-hosts\/h_[0-9a-f]{32}\/team$/ },
  { methods: ["POST"], path: /^\/api\/computer\/(?:update|reset)$/ },
  // Its scheduled update, read and set from the phone (parity R7, O2). The
  // handler (routes/computer-care.ts) keys it to the person's own computer.
  // The disk saver stays admin.
  { methods: ["GET", "PUT"], path: /^\/api\/computer\/maintenance$/ },
  // In-chat terminal: list shell-capable resources and manage the person's own sessions.
  { methods: ["GET"], path: /^\/api\/terminal\/resources$/ },
  { methods: ["GET", "POST"], path: /^\/api\/terminal\/sessions\/[\w-]+(?:\/(?:bot-input|close))?$/ },
  // The usage card the person asked for (server/routes/resource-usage.ts): the
  // handler answers the person who asked only.
  { methods: ["GET", "POST"], path: /^\/api\/resource-usage\/ru_[a-f0-9]{18}(?:\/(?:live|resume|pause))?$/ },
  // "Connect Microsoft Teams" card (server/routes/connector-setup.ts): the
  // handler answers the person the card is for only.
  { methods: ["POST"], path: /^\/api\/connector-setup\/cs_[a-f0-9]{18}\/check$/ },
  // Plugin catalog (reads: names, descriptions, icons; no secrets), incl. a
  // domain's own site mark (#10462). Installing one changes the server's MCP
  // servers: an admin or this computer's own person only (clientSessionIsComputerOwner).
  { methods: ["GET"], path: /^\/api\/plugins\/(?:search|installed|icon)$/ },
  { methods: ["POST"], path: /^\/api\/plugins\/install$/ },
  { methods: ["POST"], path: /^\/api\/auth\/stream-ticket$/ },
  { methods: ["POST"], path: /^\/api\/auth\/logout$/ },
  // Own outbound desktop connector, additionally bound to a private secret.
  // Only honoured while features.sharedComputers is on (see requiredScope):
  // with the feature off these paths are as unlisted as any other, so a
  // client session is refused exactly the way an unknown route refuses it.
  { methods: ["POST"], path: /^\/api\/shared-computers\/(?:connect|[\w-]+\/(?:poll|lease|result|disconnect))$/, feature: "sharedComputers" },
  ...CLIENT_DESKTOP_BRIDGE_ROUTES,
  { methods: ["GET", "PUT"], path: /^\/api\/me\/local-models$/ },
  // GAP-5a (#9211): the person's local model downloads: GET lists them, POST starts one.
  { methods: ["GET", "POST"], path: /^\/api\/me\/local-models\/pull$/ },
  // Organization server (SAGAX_IDENTITY=perspicax): a member pairs their own
  // phone or computer. The handler binds the code to the member's person and
  // clamps its scopes to the session's own.
  { methods: ["POST"], path: /^\/api\/auth\/pairing$/, feature: "orgPairing" },
  // What this person has lent (owner-scoped status, no secrets). Same gate.
  { methods: ["GET"], path: /^\/api\/shared-computers$/, feature: "sharedComputers" },
  // Inline video widgets: YouTube transcripts. Proxied media
  // (/api/media/proxy/<token>) is answered before this gate: its signed token
  // is the authorization (server/routes/media-widgets.ts).
  { methods: ["POST"], path: /^\/api\/youtube\/transcript$/ },
  // liveness, identity, the stream
  { methods: ["GET"], path: /^\/api\/health$/ },
  { methods: ["GET"], path: /^\/api\/edition$/ },
  { methods: ["GET"], path: /^\/api\/brand$/ },
  { methods: ["GET"], path: /^\/api\/events$/ },
  // reads: fleet, transcripts, search (no secrets in any of these)
  { methods: ["GET"], path: /^\/api\/bots$/ },
  { methods: ["GET"], path: /^\/api\/team-map$/ },
  // Team board (#3409): the person's own kanban of their coding teams
  { methods: ["GET"], path: /^\/api\/team-board$/ },
  // The engines catalogue the model picker and the chat header read. A
  // non-admin session gets clientInstanceView(): engine names, models,
  // capabilities and availability, never the host's CLI paths, install
  // commands, sign-in state or account addresses. Changing engines stays admin.
  // An organization server lists it under orgDirectory below instead, with
  // a member's copy (memberInstanceView in server/index.ts).
  { methods: ["GET"], path: /^\/api\/instances$/, feature: "serverCatalogue" },
  // a link into the organisation's Admin: identifiers only, and Admin authorizes its own visitor
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/slack-management$/ },
  // the bot's own email address from the Perspicax relay (an address, no id, no secret)
  // and its owner's change of it (PUT: the handler checks the owner)
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/inbound-mail$/ },
  // #4250: what the viewer can watch in their products (URIs and names, read
  // with the viewer's own sign-in), for the routine editor
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/watchable-resources$/ },
  // "Me joindre": the person's own channels and hours for this bot (each
  // person chooses for themself, no admin); Telegram's token is write only
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/reach-me$/ },
  { methods: ["POST", "DELETE"], path: /^\/api\/(?:bots\/[\w-]+\/reach-me\/telegram|me\/telegram-groups)$/ },
  { methods: ["POST", "PUT", "DELETE"], path: /^\/api\/bots\/[\w-]+\/reach-me\/whatsapp$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/reach-me\/whatsapp\/link$/ },
  // Watch and take over the bot's saved browser. The handler checks the
  // viewer may use the bot. Install and restart stay admin.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/browser\/live$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/browser\/action$/ },
  { methods: ["GET"], path: /^\/api\/search$/ },
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/messages$/ },
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/image$/ },
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/export$/ },
  // POST downloads a file a message shares; GET ?preview=1&ref=N streams the
  // image a bot's Markdown renders at that offset (MarkdownImagePreview). The
  // handler grants both from the message itself, the same check for both.
  { methods: ["POST", "GET"], path: /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/file$/ },
  // the source of a media link the message shows, asked at Play (server/media/message-media-link.ts)
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/media$/ },
  // a conversation's files (the bot panel's Files tab): the list and one file by id
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/files$/ },
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/files\/[a-f0-9]{24}$/ },
  // pin or unpin a file of the conversation (the Library tab); kept on the server
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/files\/[a-f0-9]{24}\/pin$/ },
  // what a bot is doing (the bot panel's Coding list): narrowed to the
  // viewer's own threads and the routines they may see (routes/bot-activity.ts)
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/activity(?:\/item)?$/ },
  // The Coding branches in the bot panel (server/routes/bot-code-branches.ts):
  // the person's own threads only (thread.post), their own credentials.
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/code\/(?:branch(?:\/(?:diff|pull|commit|push|pr|delete))?|branches\/archived)$/ },
  // Cloud coding agents (server/routes/cloud-agents.ts): reads for any bot
  // the viewer may see; writes use the session person's encrypted provider keys.
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/cloud-agents(?:\/[\w-]+(?:\/(?:follow-up|cancel|archive|artifacts|transcript))?)?$/ },
  { methods: ["GET", "PUT", "DELETE", "POST"], path: /^\/api\/me\/cloud-agent-providers(?:\/(?:cursor|claude|codex)(?:\/test)?)?$/ },
  // The person's own web search provider and key (server/routes/web-search.ts,
  // 2026-10-26): theirs on an organization server, no admin right; the key is
  // never answered back.
  { methods: ["GET", "PUT", "DELETE", "POST"], path: /^\/api\/me\/web-search(?:\/test)?$/ },
  // The person's own research runs (server/routes/research.ts, deep research
  // lot 2): list, read, stop and drop their own, no admin right; another
  // person's session reads an empty list.
  { methods: ["GET", "POST", "DELETE"], path: /^\/api\/me\/research(?:\/[\w-]+(?:\/stop)?)?$/ },
  // Memes (#2121): the person's Tenor/GIPHY key (never answered back) and the
  // search / materialize proxy used by the Memes picker.
  { methods: ["GET", "PUT", "DELETE"], path: /^\/api\/me\/memes$/ },
  { methods: ["GET"], path: /^\/api\/memes\/(?:search|trending)$/ },
  { methods: ["POST"], path: /^\/api\/memes\/materialize$/ },
  // The person's own Experimental switches and display preferences
  // (server/routes/person-settings.ts) and own voice keys
  // (server/routes/person-voice-keys.ts), #1098: theirs, no admin right;
  // a key is never answered back.
  { methods: ["GET", "PATCH"], path: /^\/api\/me\/experimental$/ },
  { methods: ["GET"], path: /^\/api\/me\/voice-keys$/ },
  { methods: ["PUT", "DELETE"], path: /^\/api\/me\/voice-keys\/(?:elevenlabs|fish|xai|openai)$/ },
  { methods: ["GET"], path: /^\/api\/me\/providers$/ },
  { methods: ["PUT", "DELETE"], path: /^\/api\/me\/providers\/(?:keys|servers)\/[^/]{1,100}$/ },
  // The person's visit signature (server/routes/web-bot-auth.ts): on unless
  // they turn it off. No admin right. The private key is never answered.
  { methods: ["GET", "PUT"], path: /^\/api\/me\/web-bot-auth$/ },
  // Linked Grok (#2193): the person's own webhook URL and sealed key.
  // No admin right. The key is never answered back.
  { methods: ["GET", "PUT", "DELETE", "POST"], path: /^\/api\/me\/grok-bridge(?:\/(?:test|dead|leases))?$/ },
  // Connect apps > Tailscale: the person's bot computer joins their tailnet.
  { methods: ["GET", "DELETE"], path: /^\/api\/me\/tailscale$/ },
  { methods: ["POST"], path: /^\/api\/me\/tailscale\/(setup|join|refresh|disconnect)$/ },
  // The person's own OpenAPI document and iCloud calendar (server/host/person-own-routes.ts).
  // Their bots only. No admin right. Header values and the password are never answered.
  { methods: ["GET", "PUT", "DELETE"], path: /^\/api\/me\/(?:openapi|icloud-calendar(?:\/credentials)?)$/ },
  // The person's YAML workflows (server/routes/workflows.ts). No admin right.
  // Steps do not start a model turn. An approval waits for their answer.
  { methods: ["GET", "PUT"], path: /^\/api\/me\/workflows$/ },
  { methods: ["DELETE", "POST"], path: /^\/api\/me\/workflows\/[a-z][a-z0-9-]{0,40}(?:\/run)?$/ },
  { methods: ["GET"], path: /^\/api\/me\/workflows\/runs\/wf_[a-f0-9]{16}$/ },
  { methods: ["POST"], path: /^\/api\/me\/workflows\/runs\/wf_[a-f0-9]{16}\/answer$/ },
  // The local health report (server/routes/health-report.ts). The scanner
  // is a separate process. No admin right.
  { methods: ["GET"], path: /^\/api\/me\/health-report$/ },
  // The Code section (server/routes/code.ts): the person's own Perspicax
  // runs, called with their own sign-in token; Perspicax decides the rest.
  { methods: ["GET", "POST"], path: /^\/api\/code\/(?:status|environments|runs(?:\/[A-Za-z0-9_-]{1,80}(?:\/(?:events|stream|read|followup|approve|stop|archive|diff|commits|files))?)?)$/ },
  // chat, one to one
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/messages$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/messages\/[\w-]+\/edit$/ },
  // 2026-10-30: a person's answer to a proactive proposal in their own
  // conversation (the handler checks they may write there)
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/proactive\/[\w-]+(?:\/feedback)?$/ },
  // 2026-11-05 (visible roles, server/routes/perspicax-roles.ts): an "Agit
  // comme" card answered in the person's own thread, and the bot owner's
  // "Toujours ainsi" rules; the handlers check the thread and the owner
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/cards\/[\w-]+\/role-transition$/ },
  { methods: ["GET", "DELETE"], path: /^\/api\/bots\/[\w-]+\/roles\/rules$/ },
  // the composer's role picker: the signed-in person's own held roles (live identity_switch)
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/roles\/held$/ },
  // the routine editor's "Au nom de" coverage (server/routes/routine-role-coverage.ts):
  // the run-as person's live roles; the handler checks the routine
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/roles\/routine-coverage$/ },
  // batch 5: the bot panel's Roles tab (the person's own graph and refusals)
  // and "Envoyer à l'admin" (a Sagax message to the admins, never a CW write)
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/roles$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/roles\/missing\/send$/ },
  // pre-warm the engine of a conversation the person opened (server/threads/thread-prewarm.ts)
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/warm$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/active-branch$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/compact$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/interrupt$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/read$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/queue\/[\w-]+$/ },
  // stop one parallel task (shared/parallel-tasks.ts); the handler checks the thread is theirs
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/parallel\/[\w-]+\/stop$/ },
  // Steer a queued message into the running turn: the cancel's guards, plus
  // the send's (the viewer's own thread; a Cloud guest only in a thread it
  // started). It never starts a turn or changes a setting.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/queue\/[\w-]+\/steer$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/tasks$/ },
  { methods: ["POST", "PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/tasks\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/tasks\/[\w-]+\/title$/ }, // Regenerate title: a rename by the bot's own engine
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/tasks\/[\w-]+\/compact$/ }, // #5367: compact this conversation (person's own bot)
  { methods: ["PATCH"], path: /^\/api\/bots\/[\w-]+\/profile$/ },
  // A bot's own parallel conversations, automatic recovery and tool access
  // (server/routes/bot-runtime-settings.ts, bots.behaviour / bots.tools; an
  // admin-tier grant stays an admin's), and its organization accounts
  // (bot-org-accounts.ts, D-20261207-044): the bot's owner or an admin.
  { methods: ["GET", "PATCH"], path: /^\/api\/bots\/[\w-]+\/(?:runtime-settings|org-accounts)$/ },
  // #1137: a group's override of who pays for one bot
  // (server/routes/group-bot-payer.ts): the bot's owner or an admin.
  { methods: ["PUT"], path: /^\/api\/groups\/[\w-]+\/bot-payer$/ },
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/tool-grants$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/tool-grants\/tg_[\w-]+\/revoke$/ },
  // 2026-10-26: the person's own tool access (server/routes/my-tool-grants.ts),
  // always the caller's own; a scope past their environment stays an admin's
  { methods: ["GET", "POST"], path: /^\/api\/me\/tool-grants$/ },
  // Import preference lines onto the person's own primary bot. The handler
  // checks the bot. Not the agent import, and not an admin route.
  { methods: ["POST"], path: /^\/api\/me\/preference-import\/(?:preview|apply)$/ },
  { methods: ["POST"], path: /^\/api\/me\/tool-grants\/tg_[\w-]+\/revoke$/ },
  { methods: ["PATCH"], path: /^\/api\/bots\/[\w-]+$/ }, // display fields only, or the owner's own bot: see clientBotPatchViolation
  // iOS parity (docs/ios-companion.md): the owner's (or an admin's) picture
  // generation, and the bot profile's Links, Media and Files tabs. The
  // handlers check the owner and narrow the threads to the viewer's own.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/avatar\/generate$/ },
  // Bot banner generation (same owner gate as avatar; #5585 rebase onto main).
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/banner\/generate$/ },
  // Shape avatar geometry JSON via the bot's text model (fallback presets).
  // Handler checks the owner; never an admin-only gate on the person's own bot.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/shape-avatar\/generate$/ },
  // #1098: a bot's outbound allowance and today's count (Sending on your
  // behalf), for the owner who sets it; the handler checks the owner.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/outbound$/ },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/(?:links|files)$/ },
  // artifacts (server/routes/artifacts.ts): the route checks the bot and,
  // on a shared server, that the artifact is this person's
  { methods: ["GET"], path: /^\/api\/artifacts$/ },
  { methods: ["POST"], path: /^\/api\/artifacts\/watch$/ },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/artifacts(?:\/art_[\w-]+\/thumbnail)?$/ }, // the list, and one's still for My apps
  { methods: ["GET", "PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/artifacts\/art_[\w-]+$/ },
  // The person's task list for a bot they use (server/routes/bot-task-list.ts).
  // Not an organization setting. The handler keeps another person's list out.
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/task-list$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/task-list\/task_[\w-]+\/(?:advance|complete|resume|reopen)$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/task-list\/task_[\w-]+$/ },
  // The person's background brief for a bot they own (server/routes/background-brief.ts).
  // The handler refuses anyone but the bot's person. Not an admin route.
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/background-brief$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/background-brief\/pass$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/background-brief\/[\w-]+\/(?:reject|keep|feedback)$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/artifacts\/art_[\w-]+\/refresh$/ },
  // claude.ai artifacts (server/routes/claude-artifacts.ts, #2018): every
  // call runs through the session person's own Claude account
  { methods: ["GET"], path: /^\/api\/claude-artifacts\/(?:summary|comments|page|tracked)$/ },
  { methods: ["POST"], path: /^\/api\/claude-artifacts\/(?:comments\/(?:reply|resolve)|copy)$/ },
  // Share as Template: a single-bot package without secrets (owner or admin).
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/export$/ },
  // The bot's standing instructions for the profile's Instructions row
  // (owner or admin, checked in the handler).
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/soul$/ },
  // The bot workspace (server/routes/bot-workspace.ts): the Files list, a
  // download, RULES.md and docs/<name>.md read, save, delete and rename,
  // and create / upload / move / delete for any file or folder in the bot
  // folder. Same gate as the Soul edit, checked in the handler: owner (or
  // edit grant) or admin; a person who may only use shared bots is refused.
  // MEMORY.md and memory/ are the memory routes below.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/workspace(?:\/(?:download|count))?$/ },
  { methods: ["GET", "PUT", "DELETE"], path: /^\/api\/bots\/[\w-]+\/workspace\/file$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/workspace\/(?:docs\/rename|mkdir|touch|rename|upload|rules|docs)$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/workspace\/entry$/ },
  // 2026-10-26: the bot's memory (server/routes/bot-memory.ts):
  // MEMORY.md, memory/ topics, the journal and its revert, upkeep and tidy.
  // Same gate as the Soul edit, checked in the handler: a member keeps the
  // memory of their own bots without an admin.
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/memory(?:\/source)?$/ },
  { methods: ["GET", "PUT", "DELETE"], path: /^\/api\/bots\/[\w-]+\/memory\/file$/ },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/memory\/(?:journal|upkeep|semantic)$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/memory\/(?:journal\/[\w-]+\/revert|tidy|rename|import)$/ },
  // 2026-10-26: the bot's change history, its SOUL.md undo and a
  // version restore: the owner (or an edit grant) or an admin, checked in
  // the handlers.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/history$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/history\/(?:rollback|restore)$/ },
  // 2026-11-06: the bot's analytics (server/routes/bot-analytics.ts); the
  // handler narrows a plain member to their own turns.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/analytics$/ },
  // #2698: its proactivity metrics (server/routes/proactive-metrics.ts); the
  // handler answers the owner, an edit grant or an admin only.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/proactive-metrics$/ },
  // The rule sets (server/routes/bot-rules.ts): list, add, rename, switch,
  // reorder, save a set's text, delete. Same gate as the Soul edit, checked
  // in the handler.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/rules$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/rules\/sets$/ },
  { methods: ["PUT"], path: /^\/api\/bots\/[\w-]+\/rules\/order$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/rules\/sets\/[a-z0-9-]+$/ },
  { methods: ["PUT"], path: /^\/api\/bots\/[\w-]+\/rules\/sets\/[a-z0-9-]+\/text$/ },
  { methods: ["POST", "DELETE"], path: /^\/api\/bots\/[\w-]+\/primary$/ }, // the person's own bot only: the handler checks the owner
  // What the bot does, can reach and won't do (the profile's "What this bot
  // does"): the handler lets a client session read it for a bot it owns.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/overview$/ },
  // the prompt preview of a bot the session owns (the handler checks the owner)
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/system-prompt$/ },
  // the presets New bot offers: a person who creates bots starts from one
  // (read only; removing one stays admin)
  { methods: ["GET"], path: /^\/api\/bot-presets$/ },
  // A bot's saved command rules: its owner (or this computer's own person)
  // reads and removes them; adding one stays admin (the handler decides).
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/command-allowlist$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/command-allowlist\/[\w-]+$/ },
  // An organization member's own bots: the handler requires a member or
  // admin role, limits the fields (memberBotFieldViolation) and, for a
  // delete, that the session owns the bot.
  { methods: ["POST"], path: /^\/api\/bots$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/direct-grants$/ },
  // The owner removes a person's grant (server/auth/direct-grants.ts checks ownership)
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/direct-grants\/pr_[0-9a-f-]{36}$/ },
  // approvals and cards
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/respond$/ },
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/respond$/ },
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/undo$/ }, // whoever may answer the card: see the handler
  // the Approvals screen (server/routes/approvals-inbox.ts): the person's own
  // cards, answered with the same refusals as /respond, once, never remembered
  { methods: ["GET"], path: /^\/api\/approvals$/ },
  { methods: ["POST"], path: /^\/api\/approvals\/bulk$/ },
  // #3471: a "needs you" card of the person's own conversation marked
  // handled, or skipped (`skip: true`); the handler keeps it to their cards
  { methods: ["POST"], path: /^\/api\/approvals\/handled$/ },
  { methods: ["POST"], path: /^\/api\/approvals\/ignored$/ },
  // 2026-10-26: the Journal of the person's own bots and "Tester cette
  // règle" (read only, nothing saved); the handler keeps it to their bots
  { methods: ["GET"], path: /^\/api\/approvals\/journal$/ },
  { methods: ["POST"], path: /^\/api\/approvals\/journal\/test$/ },
  // a ConnectWise widget's change: an approval card for whoever may answer it (server/widgets/cw-widget-actions.ts)
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/cw-actions$/ },
  // an email draft's Send: an approval card for the bot's owner, then the send
  // once they allow it (server/mail/email-draft-send.ts)
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/email-drafts$/ },
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/email-drafts\/[\w-]+$/ },
  // an X draft card's Post, Discard and state (server/routes/x-posts.ts, #4638):
  // the same check as an email draft, the bot owner's act (#4781)
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/x-posts\/(post|discard)$/ },
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/x-posts\/[\w-]{1,80}\/[\w-]{1,64}$/ },
  // #4894: the X account a draft card shows the bot posting as
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/x-account$/ },
  // published-pages.ts checks page ownership. A bot's shell never publishes.
  { methods: ["GET"], path: /^\/api\/pages$/ },
  // page-session checks edit access on upgrade and ownership on reset.
  { methods: ["GET", "DELETE"], path: /^\/api\/pages\/[\w-]+\/session$/ },
  { methods: ["GET", "POST"], path: /^\/api\/pages\/[\w-]+\/board$/ },
  { methods: ["GET", "PATCH", "DELETE"], path: /^\/api\/pages\/[\w-]+$/ },
  { methods: ["PUT"], path: /^\/api\/pages\/(?:look|sync)$/, feature: "orgDirectory" },
  { methods: ["PATCH"], path: /^\/api\/pages\/sync\/[\w-]+$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/pages\/sync\/(?:all|[\w-]+\/resolve)$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/pages\/[\w-]+\/versions\/\d+$/ },
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/(?:publish|decline|revoke)$/ },
  { methods: ["POST"], path: /^\/api\/pages\/samples\/[a-z0-9-]+\/copy$/ }, // #6381: a starter app copied as the person's own private draft
  // The person's own share, and a person-marked page stays out of rooms and groups (published-pages.ts). Not an admin route.
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/(?:share|place)$/ },
  // #3413: a page's capability bridge, called by its wrapper with the reader's own session (server/routes/page-data.ts):
  // what the version declares, the reader's own data from a declared source, who reads; for the session's person only.
  { methods: ["GET"], path: /^\/api\/pages\/[\w-]+\/(?:capabilities|viewer|data\/[\w-]+)$/ },
  // #6378: Refresh now on the person's own app (the handler: its person only, never a bot's act copy)
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/data-refresh$/ },
  // Only the reader may answer a data read card. The handler refuses a bot's act copy.
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/data-approvals\/[\w-]+$/ },
  // "Always allow this site" on a page's link card: the reader's own (the
  // handler refuses a bot's act copy), read, kept or forgotten
  { methods: ["GET", "POST", "DELETE"], path: /^\/api\/pages\/[\w-]+\/link-approvals$/ },
  // #3413 lot 3: a page's store, for its reader (server/routes/page-cap-calls.ts:
  // the declaration, the reader's role and the isolation rules on every call)
  { methods: ["GET", "POST", "PUT", "DELETE"], path: /^\/api\/pages\/[\w-]+\/store\/[a-z][a-z0-9_-]{0,39}(?:\/[A-Za-z0-9_-]{1,64})?$/ },
  // lot 5: the files a page's readers add (the handler keeps each reader to their own)
  { methods: ["GET", "POST", "DELETE"], path: /^\/api\/pages\/[\w-]+\/files(?:\/[A-Za-z0-9_-]{16,40})?$/ },
  // lot 6: a version the page proposes, for its person and editors (checked there)
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/proposals$/ },
  // lot 7: a page calls the reader's own connector (declaration, Deny and
  // Ask first, the reader's level and click checked there)
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/connector$/ },
  // lot 4: a page's question to a model, on the reader's own account (checked there); [D-20261209-043] its actions: the owner, the published version and the consent (checked there)
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/(?:model|actions\/(?:read|run|status))$/ },
  { methods: ["PATCH"], path: /^\/api\/bots\/[\w-]+\/cards\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/secret-cards\/[\w-]+\/(?:resume|dismiss)$/ },
  // #4185: a product key card's Save. The handler lets through only the
  // person the card was raised for, and writes with their own sign-in.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/secret-cards\/[\w-]+\/product-key$/ },
  // #4185: the person's own Perspicax products (server/routes/person-products.ts):
  // every call acts as the session's person with their own sign-in token.
  { methods: ["GET"], path: /^\/api\/me\/perspicax\/products(?:\/[^/]{1,256})?$/ },
  { methods: ["PUT", "DELETE"], path: /^\/api\/me\/perspicax\/products\/[^/]{1,256}\/key$/ },
  { methods: ["POST"], path: /^\/api\/me\/perspicax\/products\/[^/]{1,256}\/test$/ },
  // #4507: the card of a record a bot's message links to, read as the
  // session's person with their own sign-in (server/routes/record-cards.ts);
  // only the organization's Refuse and Ask first rules apply there.
  { methods: ["GET"], path: /^\/api\/me\/records\/[^/]{1,128}\/[^/]{1,128}\/[^/]{1,300}$/ },
  // #4857: the ticket card's tabs and inline field changes, read and written
  // the same way, as the person with their own sign-in
  { methods: ["GET", "POST"], path: /^\/api\/me\/records\/[^/]{1,128}\/[^/]{1,128}\/[^/]{1,300}\/detail$/ },
  // A sign-in card's Done or Cancel. The bot's browser itself stays admin
  // scope: it can hold the owner's signed-in sessions.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/sign-in-cards\/[\w-]+\/(?:done|cancel)$/ },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/connector-cards\/[\w-]+\/status$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/connector-cards\/[\w-]+\/(?:resume|dismiss)$/ },
  // Connect the app a card asks for (iOS parity S2). It signs an account into
  // the server's own connected apps, so the handler lets through only the
  // bot's owner on a personal server or this computer's own person
  // (clientSessionIsComputerOwner), never on an organization server.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/connector-cards\/[\w-]+\/authorize$/ },
  // Chat app connector calls from show_html (#5485 / D-20261127-013): the
  // viewer's own session on a bot thread they can read; same class as page
  // connectors. Omitted from CLIENT_ALLOW when #5485 landed; route-scopes
  // fails without these two.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/apps\/[\w-]+\/connector$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/apps\/[\w-]+\/approvals\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/always-allow$/ }, // must match a pending card
  ...CLIENT_APPROVAL_ROUTES,
  // 2026-10-16: a person's own custom auto-review rules; the handler keeps
  // them to the person and never to a bot's act copy of a session.
  { methods: ["GET", "POST"], path: /^\/api\/custom-rules$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/custom-rules\/[\w-]+$/ },
  // 2026-10-16: a person's own security keys and the approvals that need
  // one (server/routes/security-keys.ts); always the caller's own.
  { methods: ["GET"], path: /^\/api\/security-keys$/ },
  { methods: ["PUT"], path: /^\/api\/security-keys\/classes$/ },
  { methods: ["POST"], path: /^\/api\/security-keys\/(?:register|begin)$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/security-keys\/[A-Za-z0-9_-]{1,1400}$/ },
  // rooms
  { methods: ["GET", "POST"], path: /^\/api\/groups$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/messages$/ },
  // #1480, #1786: a person listed in a group leaves it on their own. The
  // handler (planGroupLeave) names who leaves from the session, never the
  // body, and refuses anyone who is not listed.
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/leave$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/interrupt$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/members\/[\w-]+\/compact$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/read$/ },
  { methods: ["DELETE"], path: /^\/api\/groups\/[\w-]+\/queue\/[\w-]+$/ },
  // the room's steer: refused to a read-only member, as posting is
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/queue\/[\w-]+\/steer$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/tasks$/ },
  { methods: ["POST", "PATCH", "DELETE"], path: /^\/api\/groups\/[\w-]+\/tasks\/[\w-]+$/ },
  // Only the bot's owner or an admin organizes its folders, a project's content its person only (group-folders.ts: both people of a direct chat).
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/projects$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/projects\/[\w-]+$/ },
  { methods: ["GET", "PUT", "POST", "DELETE"], path: /^\/api\/bots\/[\w-]+\/projects\/[\w-]+\/(?:content|instructions|files)$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/projects$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/groups\/[\w-]+\/projects\/[\w-]+$/ },
  { methods: ["PATCH"], path: /^\/api\/groups\/[\w-]+$/ }, // display fields only: see clientGroupPatchViolation
  // Room members can read the plan. The handler checks visibility and posting rights before saving.
  { methods: ["GET", "POST"], path: /^\/api\/groups\/[\w-]+\/plan$/ },
  // a group's shared memory: its people read, its owner edits (server/routes/group-memory.ts)
  { methods: ["GET", "PUT"], path: /^\/api\/groups\/[\w-]+\/memory$/ },
  // a direct conversation with another person of the organization (server/people/people-dms.ts)
  { methods: ["POST"], path: /^\/api\/people-dms$/ },
  // Shake that person's Sagax (server/routes/nudges.ts). The handler checks
  // the person and the 5 minute cooldown.
  { methods: ["POST"], path: /^\/api\/nudges$/ },
  // Who of the organization is online, away or offline, and this app's
  // heartbeat (server/routes/presence.ts). The handler answers a person of
  // the directory only: not a service account, not another issuer.
  { methods: ["GET"], path: /^\/api\/org\/presence$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/presence\/heartbeat$/, feature: "orgDirectory" },
  // This person's phones for APNs pushes (server/routes/push-devices.ts):
  // register, list (tokens masked) and remove their own devices only.
  { methods: ["GET", "POST", "DELETE"], path: /^\/api\/push\/devices$/ },
  // Organization server: a group's owner deletes it (server/groups/group-ownership.ts);
  // the route refuses a client session anywhere else.
  { methods: ["DELETE"], path: /^\/api\/groups\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/reactions$/ },
  { methods: ["POST"], path: /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/attachment-retry$/ },
  // read receipts: the positions a person may see, and their own (server/messages/read-receipts.ts)
  { methods: ["GET", "POST"], path: /^\/api\/threads\/[\w-]+\/read$/ },
  // attachments
  { methods: ["POST"], path: /^\/api\/attachments$/ },
  { methods: ["GET"], path: /^\/api\/attachments\/[\w.-]+$/ },
  { methods: ["POST"], path: /^\/api\/files$/ },
  // voice: labels and audio, never the key
  { methods: ["GET"], path: /^\/api\/tts\/voices$/ },
  { methods: ["POST"], path: /^\/api\/tts\/prepare$/ },
  { methods: ["POST"], path: /^\/api\/tts\/speak$/ },
  // voice mode (server/voice/voice-mode.ts): the speaker's own turn on a bot they may use; never the key
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/voice\/(?:status|voices|listen|speech|realtime)$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/voice\/(?:prepare|speak|transcribe|stream|call)$/ },
  // #4100: listening to a conversation (server/routes/listening.ts): the
  // person's own sessions in their conversation with a bot they may use;
  // a session answers only to the person who started it
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/listening$/ },
  { methods: ["GET"], path: /^\/api\/listening\/ls_[a-f0-9]{20}$/ },
  { methods: ["POST"], path: /^\/api\/listening\/ls_[a-f0-9]{20}\/(?:lines|stop)$/ },
  // the person's own providers, a provider's voices and the voice test (Settings > Voice, 2026-10-29)
  { methods: ["GET"], path: /^\/api\/voice\/(?:status|voices)$/ },
  { methods: ["POST"], path: /^\/api\/voice\/speak$/ },
  // routines: a scheduled message; the input carries no cwd or permission field
  { methods: ["GET"], path: /^\/api\/routines$/ },
  // the routine modal's "Runs as" choices (server/routines/routine-run-as.ts)
  { methods: ["GET"], path: /^\/api\/routines\/run-as-options$/ },
  { methods: ["POST"], path: /^\/api\/routines$/ },
  { methods: ["GET", "PATCH", "DELETE"], path: /^\/api\/routines\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/routines\/[\w-]+\/(?:run|check)$/ },
  // Adopting a routine (server/routes/routine-adoption.ts): the bot's owner
  // takes a routine as their own, on their own sign-in in the app. The
  // handler answers only that owner (never an act-as session, a bot, or
  // anyone else), so a person adopts a routine of their own bot without an
  // administrator.
  { methods: ["GET", "POST"], path: /^\/api\/routines\/[\w-]+\/adoption$/ },
  // #4558: the person's own "always" answers on a routine's cards
  // (routes/routine-always-choices.ts): the handler answers only the
  // routine's person, anyone else (an admin included) gets 404
  { methods: ["GET"], path: /^\/api\/routines\/[\w-]{1,128}\/always-choices$/ },
  { methods: ["DELETE"], path: /^\/api\/routines\/[\w-]{1,128}\/always-choices\/[0-9a-f]{16}$/ },
  // "Check now" of "Only when something changes" (#1202): one reading, no
  // model, nothing kept; the handler applies the same rights as saving a
  // routine of that bot, so a member checks their own watch without an admin
  { methods: ["POST"], path: /^\/api\/routines\/watch-check$/ },
  // Routine folders (routes/routine-folders.ts): the handler applies the
  // same rights as changing a routine of that bot, so a member arranges
  // their own bot's folders without an admin (2026-10-28)
  { methods: ["POST"], path: /^\/api\/routines\/folders$/ },
  // Routine outcomes (#4098): group routines under a named result; the
  // handler applies the same right as changing the bot's routines
  { methods: ["POST"], path: /^\/api\/routines\/outcomes$/ },
  // Several routines of one bot on, off or deleted at once (server/routine-bulk.ts,
  // 2026-10-29): each one with the same rights as its own PATCH or DELETE
  { methods: ["POST"], path: /^\/api\/routines\/bulk$/ },
  // Limit-reset automations (routes/limit-resets.ts): the person's own engines
  // and bots. Continue and after-reset go through routine submit / defer; a
  // member uses them in their sandbox without an admin right. Release is
  // "Try again now" on the person's own engine (upstream #5199).
  { methods: ["GET"], path: /^\/api\/limit-resets$/ },
  { methods: ["POST"], path: /^\/api\/limit-resets\/(?:continue|after-reset|release)$/ },
  // "Only when I'm here" (routes/routine-away.ts): the page's beat, the
  // person's own state, and dismissing their report (the route checks whose)
  // "Create a Team Bot from this conversation" (routes/team-bot-from-thread.ts):
  // reading the conversation and changing the new bot are checked there
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/team-bot-(?:draft|carry)$/ },
  // The bot creation wizard's draft (routes/bot-wizard.ts): the bot's
  // owner's, checked there; a member runs it alone (2026-10-26)
  { methods: ["GET"], path: /^\/api\/bot-wizard(?:\/kits)?$/ },
  { methods: ["GET", "PUT", "PATCH", "DELETE"], path: /^\/api\/bot-wizard\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/bot-wizard\/[\w-]+\/(?:soul|finish)$/ },
  { methods: ["POST"], path: /^\/api\/routines\/away\/beat$/ },
  { methods: ["GET"], path: /^\/api\/routines\/away$/ },
  { methods: ["POST"], path: /^\/api\/routines\/[\w-]+\/away-seen$/ },
  { methods: ["POST"], path: /^\/api\/routine-runs\/[\w-]+\/(?:cancel|seen)$/ },
  { methods: ["POST"], path: /^\/api\/routine-runs\/seen-all$/ },
  { methods: ["DELETE"], path: /^\/api\/routine-runs$/ },
  // Scheduled calls (#1482): the handler shows a member the calls of the bots
  // they can see and lets them manage those of the bots they may run
  { methods: ["GET", "POST"], path: /^\/api\/calendar-calls$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/calendar-calls\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/calendar-calls\/[\w-]+\/room$/ },
  // Webhooks are a bot feature its owner uses: a webhook runs a task on the
  // bot's own computer (This computer or its cloud computer), never on the
  // shared organization server, so creating or managing one is client scope
  // like a routine. Server-side, webhookDelegateRefusal keeps a member off an
  // admin's bot and off a Microsoft trigger, and the create handler refuses a
  // non-admin a run target on the shared server (server/exec-target.ts
  // webhookExecTargetAdminOnly). 2026-10-22 a normal user must be able
  // to use this basic bot feature without the server-settings right.
  { methods: ["GET"], path: /^\/api\/webhooks$/ },
  { methods: ["POST"], path: /^\/api\/webhooks$/ },
  { methods: ["POST"], path: /^\/api\/webhooks\/[\w-]+\/(?:rotate|test|reveal)$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/webhooks\/[\w-]+$/ },
  // configured-or-not booleans; the handler strips the few identifying fields for clients
  { methods: ["GET"], path: /^\/api\/config$/ },
  // Accepting an invite is how a person who is not yet a member joins a
  // solo server's sign-in list. Issuing invites stays admin (owner/admin in
  // the handler); an organization server refuses them before the gate.
  { methods: ["POST"], path: /^\/api\/org\/invites\/[^/]+\/accept$/ },
  // The organization (Perspicax on an organization server; a solo server
  // answers 404 no_organization).
  { methods: ["GET"], path: /^\/api\/org$/ },
  // Organization server (SAGAX_IDENTITY=perspicax): the people a bot owner may
  // share with, from the Perspicax directory. Names, logins and addresses
  // only. PATCH /api/org/settings stays admin.
  { methods: ["GET"], path: /^\/api\/org\/directory$/, feature: "orgDirectory" },
  // a person's Perspicax avatar (the "You" row, room members, pickers; on a
  // personal computer, its owner's only, server/people/owner-identity.ts)
  { methods: ["GET"], path: /^\/api\/people\/[\w-]{1,80}\/avatar$/ },
  // a person's panel Library: files of the rooms the viewer shares with them (server/routes/person-library.ts)
  { methods: ["GET"], path: /^\/api\/people\/[\w-]{1,80}\/library$/ },
  // Organization server, slice 4: a bot's grants (user or team, with a
  // level). server/bots/bot-grants.ts decides who may read and change them (the
  // owner, manage holders, organization admins, team managers).
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/grants$/, feature: "orgDirectory" },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/grants\/(?:(?:user%3A|user:)pr_[0-9a-f-]{36}|(?:team%3A|team:)[0-9A-Za-z]{1,64})$/i, feature: "orgDirectory" },
  // A person's own connections (server/routes/person-connections.ts): their
  // GitHub account and their own MCP servers, the session's person only.
  { methods: ["GET"], path: /^\/api\/me\/connections$/, feature: "orgDirectory" },
  // Lot 5: canonical person capability store (connections stays as alias).
  { methods: ["GET"], path: /^\/api\/me\/capabilities$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/installation\/capabilities$/, feature: "orgDirectory" },
  // #5180: which credential form serves which aspect (Settings > Providers >
  // What serves what). The handler answers the session's person only.
  { methods: ["GET"], path: /^\/api\/me\/credential-serves$/ },
  // #5180: confirm a paid API key fallback for this conversation
  { methods: ["POST"], path: /^\/api\/me\/credential-confirm$/ },
  // The person's own credential vault (server/routes/credential-vault.ts):
  // the session's own vault only. Reads are POSTs (a loopback GET needs no
  // desktop capability); no answer carries a value.
  { methods: ["POST"], path: /^\/api\/me\/credentials(?:\/(?:list|import|export|wallets|onepassword\/(?:items|import)))?$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/me\/credentials\/[a-z0-9]{8,40}$/ },
  { methods: ["POST"], path: /^\/api\/me\/credentials\/[a-z0-9]{8,40}\/(?:notes|grants|reveal)$/ },
  { methods: ["POST"], path: /^\/api\/me\/credentials\/purchases$/ },
  { methods: ["POST"], path: /^\/api\/me\/credentials\/purchases\/pay_[a-f0-9]{16}\/answer$/ },
  // a phone call card (business/server/outbound-calls-routes.ts): the person's own answer
  { methods: ["POST"], path: /^\/api\/me\/phone-calls$/ },
  { methods: ["POST"], path: /^\/api\/me\/phone-calls\/call_[a-f0-9]{16}\/answer$/ },
  { methods: ["DELETE"], path: /^\/api\/me\/credentials\/[a-z0-9]{8,40}\/grants\/[\w-]{1,128}$/ },
  // A bot's login request card: the handler checks the card is the caller's.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/vault-cards\/[\w-]+\/(?:grant|dismiss|onepassword)$/ },
  ...CLIENT_MEMORY_ROUTES,
  { methods: ["POST"], path: /^\/api\/me\/github\/(?:device|token)$/, feature: "orgDirectory" },
  { methods: ["DELETE"], path: /^\/api\/me\/github$/, feature: "orgDirectory" },
  // the one list of GitHub credentials (server/routes/github-credentials.ts):
  // the person's own, no admin; the organization's need an admin (handler)
  { methods: ["GET", "POST"], path: /^\/api\/me\/github\/credentials$/, feature: "orgDirectory" },
  // the installation's MCP servers, read only: a person who does not manage
  // them gets each name, kind and state for their own bot's MCP choice
  // (the handler strips commands, URLs and every key name)
  { methods: ["GET"], path: /^\/api\/mcp\/servers$/ },
  { methods: ["POST"], path: /^\/api\/me\/mcp\/servers$/, feature: "orgDirectory" },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/me\/mcp\/servers\/[a-z][a-z0-9_-]{0,31}$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/me\/mcp\/servers\/[a-z][a-z0-9_-]{0,31}\/oauth\/(?:start|disconnect)$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/skills$/, feature: "orgDirectory" },
  // A bot's skills (Library) and Claude Code plugins (Capabilities, that
  // bot's scope): the handlers let a
  // person who may use the bot read them and its owner or a manager change them.
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/skills$/, feature: "orgDirectory" },
  // Person-UI skill editor: GET payload, PUT save (re-signs), POST review
  // Accept/Revert, GET supporting files. Handlers check owner/manager rights.
  { methods: ["GET", "PUT", "PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/skills\/[a-z0-9-]+$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/skills\/[a-z0-9-]+\/(?:share|unshare|review)$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/skills\/[a-z0-9-]+\/files$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/skills\/orphans\/[a-z0-9-]+\/recover$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/skill-template$/, feature: "orgDirectory" },
  // Skills > Upload (server/routes/bot-skill-upload.ts): same rights as the
  // skills routes, checked in the handler.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/skill-upload$/, feature: "orgDirectory" },
  // A path shown once (server/routes/shown-path.ts): same rights as skills.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/shown-path$/, feature: "orgDirectory" },
  // A bot's capabilities (server/routes/bot-capabilities.ts): the one
  // resolved list, read by a person who may use the bot (checked in the handler).
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/capabilities$/, feature: "orgDirectory" },
  // #3091: a bot's own setup, changed by its owner or a manager (checked in
  // the handlers): its plugin lifecycle hooks (they run on the bot's own
  // computer, server/routes/lifecycle-hooks.ts) and its library skills.
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/lifecycle-hooks$/, feature: "orgDirectory" },
  { methods: ["PUT"], path: /^\/api\/bots\/[\w-]+\/skills-library$/, feature: "orgDirectory" },
  // Personal plugins use the same installer; the route binds "me" to the
  // signed-in principal, never a caller-supplied person or bot id.
  { methods: ["GET"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins$/, feature: "orgDirectory" },
  { methods: ["POST", "DELETE"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins\/marketplaces(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:\/update)?)?$/, feature: "orgDirectory" },
  { methods: ["PUT", "DELETE"], path: /^\/api\/bots\/[\w-]+\/plugins\/marketplaces\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/token$/, feature: "orgDirectory" },
  // the credential of the one list a marketplace picks on this bot (owner or manager)
  { methods: ["PUT"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins\/marketplaces\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/credential$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins\/install$/, feature: "orgDirectory" },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:@|%40)[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, feature: "orgDirectory" },
  // what an installed plugin holds, read only (the Contents tab of its page)
  { methods: ["GET"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:@|%40)[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/files$/, feature: "orgDirectory" },
  // a plugin's configuration values (server/plugins/plugin-config.ts)
  { methods: ["PUT"], path: /^\/api\/(?:bots\/[\w-]+|me)\/plugins\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:@|%40)[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/config$/, feature: "orgDirectory" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], path: /^\/api\/me\/skills-library(?:\/[a-z0-9-]+)?$/, feature: "orgDirectory" },
  // #4504: the person's own updates (server/routes/capability-updates.ts):
  // the session's person only, no admin
  { methods: ["GET", "POST"], path: /^\/api\/me\/capability-updates$/, feature: "orgDirectory" },
  // what the organization offers or requires, as the person sees it: their own switch, and the files of what is on for them (read only)
  { methods: ["GET"], path: /^\/api\/me\/org-capabilities$/, feature: "orgDirectory" },
  { methods: ["PUT"], path: /^\/api\/me\/org-capabilities\/[^/]{1,200}$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/me\/org-capabilities\/[^/]{1,200}\/files$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/me\/skills-library\/[a-z0-9-]+\/review$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/me\/skills-library\/[a-z0-9-]+\/files$/, feature: "orgDirectory" },
  // Slice 5: the Perspicax MCP profiles a bot mounts. server/bots/bot-perspicax.ts
  // decides (use reads, edit changes, adding needs holding the profile).
  { methods: ["GET", "PUT"], path: /^\/api\/bots\/[\w-]+\/perspicax$/, feature: "orgDirectory" },
  // The bots whose sharing the caller administers (never their messages).
  { methods: ["GET"], path: /^\/api\/org\/bots$/, feature: "orgDirectory" },
  // Sidebar sections as channels (server/rooms/section-channels.ts checks the rights).
  { methods: ["GET", "POST"], path: /^\/api\/org\/sections$/, feature: "orgDirectory" },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/org\/sections\/(?:sec_[0-9a-f-]{36}|general)$/, feature: "orgDirectory" },
  { methods: ["PUT"], path: /^\/api\/org\/sections\/(?:sec_[0-9a-f-]{36}|general)\/(?:members|bots)$/, feature: "orgDirectory" },
  // #2045: a member creates, renames, fills and deletes their own teams. The
  // route answers only with the caller's teams and files only their own bots.
  { methods: ["GET", "POST", "PATCH", "PUT", "DELETE"], path: /^\/api\/sidebar-sections$/, feature: "orgDirectory" },
  // I2: a team's model and computer. The handler answers only on the
  // caller's own teams; each bot then follows through its own PATCH.
  { methods: ["GET", "PUT"], path: /^\/api\/team-defaults$/ },
  // A person's own engines: what their own turns run on, and their own
  // subscription sign-in (server/engines/principal-engine-logins.ts).
  { methods: ["GET"], path: /^\/api\/me\/engines$/, feature: "orgDirectory" },
  // On an organization server this legacy form writes the person's own
  // Perspicax key, without changing the shared engine configuration.
  { methods: ["GET", "POST"], path: /^\/api\/instances\/[\w.-]+\/api-key$/, feature: "orgDirectory" },
  // A person's own usage ledger and their own per-job traces
  // (server/routes/usage.ts, 2026-10-15 / 2026-10-23): the handler keeps the
  // caller's own turns only, never another person's; the whole ledger and the
  // whole-ledger traces (/api/usage, /api/usage/traces) stay admin or usage.view.
  { methods: ["GET"], path: /^\/api\/me\/usage(?:\/traces|\/stats)?$/ },
  // The person's own monthly spend limit: anyone signed in reads it; changing
  // it stays admin scope (server/routes/usage.ts).
  { methods: ["GET"], path: /^\/api\/me\/spend-cap$/ },
  // #3091: the person's own usage measure switch (server/routes/usage-meter.ts:
  // the session's person only, nothing leaves this server).
  { methods: ["GET", "PUT"], path: /^\/api\/me\/usage-meter$/ },
  { methods: ["POST"], path: /^\/api\/me\/usage-meter\/events$/ },
  // A person's own plan windows (5-hour, weekly) read from their own
  // subscription logins only (server/usage/plan-usage.ts orgPlanAccounts). On a
  // solo server this path stays admin.
  { methods: ["GET"], path: /^\/api\/plan-usage(?:\/history)?$/, feature: "orgDirectory" },
  // The server's engines and models: a member's copy drops the server account. Changes stay admin.
  { methods: ["GET"], path: /^\/api\/instances$/, feature: "orgDirectory" },
  // The caller's own server environment (user-sandbox): status and reset.
  { methods: ["GET"], path: /^\/api\/me\/server-environment$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/me\/server-environment\/reset$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/me\/server-environment\/(?:update|power)$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/me\/server-environment\/stats$/, feature: "orgDirectory" },
  // The caller's own server environment desktop (routes/desktop-viewer.ts).
  { methods: ["GET"], path: /^\/api\/desktop-viewer\/sandbox\/me(?:\/websockify)?$/, feature: "orgDirectory" },
  // 2026-10-26: a bot's VPS desktop is its owner's; the target's allows decides.
  { methods: ["GET"], path: /^\/api\/desktop-viewer\/vps\/[\w-]+(?:\/websockify)?$/ },
  // A bot's own per-bot Local VM screen. Shared, pool, run, stop and remove stay an administrator's.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/local-computer$/, owner: "bot" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/local-computer\/(?:start|screenshot|join)$/, owner: "bot" },
  { methods: ["GET"], path: /^\/api\/desktop-viewer\/local\/bot-[a-f0-9]{64}(?:\/websockify)?$/ },
  { methods: ["POST"], path: /^\/api\/me\/engines\/[\w.-]+\/login\/(?:start|complete|cancel|sign-out)$/, feature: "orgDirectory" },
  { methods: ["GET"], path: /^\/api\/me\/engines\/[\w.-]+\/login\/status$/, feature: "orgDirectory" },
  // #4376, #4415: the person names one of their accounts, or takes one off their own list.
  { methods: ["PUT"], path: /^\/api\/me\/engines\/[\w.-]+\/name$/, feature: "orgDirectory" },
  { methods: ["DELETE"], path: /^\/api\/me\/engines\/[\w.-]+$/, feature: "orgDirectory" },
  // M-20261215-004: the person puts an account they took off their own list
  // back on it (Add a provider), their own write like the DELETE above.
  { methods: ["POST"], path: /^\/api\/me\/engines\/[\w.-]+\/restore$/, feature: "orgDirectory" },
  // #4918: where each of the person's own bots on that account goes if they
  // remove it or sign out of it
  { methods: ["GET"], path: /^\/api\/me\/engines\/[\w.-]+\/moves$/, feature: "orgDirectory" },
  // #4435: a person adds an account of their own beside a provider's first
  // one (theirs alone, server/engines/account-owner.ts); no administrator
  { methods: ["POST"], path: /^\/api\/instances\/(?:claude|chatgpt|antigravity)-accounts$/, feature: "orgDirectory" },
  // The caller's own claude.ai connectors (server/harness-connectors.ts):
  // names and statuses of their own account only. The admin switch
  // (PUT /api/harness-connectors/settings) stays admin.
  { methods: ["GET"], path: /^\/api\/me\/harness-connectors$/ },
  // The engine's own slash commands for a bot the caller may use
  // (server/harness-commands.ts): names, descriptions and hints only.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/harness-commands$/ },
  // Slice 6: the caller's own routine delegation (allow, status, revoke).
  { methods: ["GET"], path: /^\/api\/org\/routine-delegation$/, feature: "orgDirectory" },
  // Browse Bots (server/routes/bot-catalog.ts): the viewer's own, shared and
  // published bots, read only; publishing (owner or organization admin,
  // featuring admin only) and importing a copy are checked in the handler.
  { methods: ["GET"], path: /^\/api\/bot-catalog(?:\/[\w-]+)?$/ },
  { methods: ["PUT"], path: /^\/api\/bot-catalog\/[\w-]+\/listing$/ },
  { methods: ["POST"], path: /^\/api\/bot-catalog\/[\w-]+\/import$/ },
  // The public card of a bot shared on x.ai (server/routes/team-library-grok.ts):
  // it only reads x.ai and creates nothing, so anyone signed in may use it
  // to import their own agent (src/components/AgentImport.tsx).
  { methods: ["POST"], path: /^\/api\/team-library\/grok$/ },
  // The xAI Bot Marketplace (server/routes/xai-marketplace.ts): its public
  // list and one bot's page, read from x.ai and kept a few hours; creates nothing.
  { methods: ["GET"], path: /^\/api\/team-library\/xai(?:\/bots\/[a-z0-9][a-z0-9-]{0,79})?$/ },
  // A bot as one zip (server/routes/bot-zip.ts): export needs owner or
  // manage, import the right to create bots; both checked in the handler.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/export\.zip$/ },
  { methods: ["POST"], path: /^\/api\/bots\/import\/(?:upload|[0-9a-f-]{36}(?:\/preview)?)$/ },
  // An x.ai bot's export reply made into a package on the server and staged
  // (the phone's agent import); GET is the export prompt. Same rights as upload.
  { methods: ["GET", "POST"], path: /^\/api\/bots\/import\/agent$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/import\/[0-9a-f-]{36}$/ },
  // 2026-10-26: a team file imported for oneself. The handler requires the
  // right to create bots, makes every bot the caller's with a member's
  // defaults, and keeps a server folder, visibility and a backup restore
  // an admin's. The organization library's Add stays admin.
  { methods: ["POST"], path: /^\/api\/teams\/import$/ },
  // #2045: a person exports their own team (handler packs only their bots
  // and section id). Organization library publish stays admin inside the
  // handler when the body asks for it.
  { methods: ["POST"], path: /^\/api\/teams\/export$/ },
  // Slice 8: a person copies their own bots from a solo Sagax (the handler
  // checks the session, the caller's right to create bots and the copy).
  { methods: ["POST"], path: /^\/api\/org\/import$/, feature: "orgDirectory" },
  // A member's machine checks in as a worker. The handler binds it to the session user.
  // Pull and cancel stay on that session: registering does not run the queued turns.
  { methods: ["GET", "POST"], path: /^\/api\/workers$/ },
  { methods: ["POST"], path: /^\/api\/workers\/[\w-]+\/pull$/ },
  { methods: ["POST"], path: /^\/api\/workers\/[\w-]+\/drop$/ },
  { methods: ["POST"], path: /^\/api\/workers\/queue\/[\w-]+\/cancel$/ },
  { methods: ["GET", "POST"], path: /^\/api\/workers\/[\w-]+\/turns\/[\w.-]+$/ },

  // #4471: a person's own actions that fell to admin scope only because
  // nobody had listed them. Each handler acts for the session's person, or
  // `owner: "bot"` has the gate check the bot is theirs.
  // A secret request card of the person's own conversation: a value kept
  // behind the card (file or reference delivery), a key saved in Settings,
  // or the paired phone's sealed entry. The handler checks the caller may
  // write in that conversation (server/routes/bot-secret-cards.ts).
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/secret-cards\/[\w-]+\/(?:save|provided|provide)$/ },
  // A login request card the person answers by signing in themselves in the
  // bot's browser; the handler checks the card was made for them.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/vault-cards\/[\w-]+\/(?:self-start|self-status|signed-in)$/ },
  // Their own bot's offline brief (#8776: Settings reads the brief this computer
  // keeps; the handler checks memory access), and their one-time answer to a
  // returned offline proposal (#8605: the handler checks they may answer in the
  // bot's conversation).
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/offline-brief$/, owner: "bot" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/offline-proposals(?:\/[\w-]+\/(?:accept|decline))?$/, owner: "bot" },
  // The rest of the person's own vault: payment settings and past purchases.
  { methods: ["POST", "PATCH"], path: /^\/api\/me\/credentials\/payments$/ },
  { methods: ["POST"], path: /^\/api\/me\/credentials\/purchases\/history$/ },
  // Their own GitHub account and MCP servers (server/routes/person-connections.ts).
  { methods: ["GET", "POST"], path: /^\/api\/me\/github$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/me\/mcp\/servers\/import$/, feature: "orgDirectory" },
  // Their own plugins and capabilities (server/routes/bot-plugins.ts binds
  // "me" to the session's person).
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], path: /^\/api\/me\/plugins(?:\/.*)?$/, feature: "orgDirectory" },
  // Their own model accounts: the providers they may add, an account's
  // models, their own model servers.
  { methods: ["GET"], path: /^\/api\/me\/providers\/catalog$/ },
  { methods: ["GET"], path: /^\/api\/me\/engines\/[\w.-]+\/models$/, feature: "orgDirectory" },
  { methods: ["GET", "POST", "PATCH", "DELETE"], path: /^\/api\/me\/pi-model-servers(?:\/(?:(?:sx-[a-f0-9]{10}(?:\/test)?)|refresh))?$/ },
  // Their own phone call: hang up, take it over, hear the recording.
  { methods: ["POST"], path: /^\/api\/me\/phone-calls\/call_[a-f0-9]{16}\/hangup$/ },
  { methods: ["POST"], path: /^\/api\/me\/phone-calls\/call_[a-f0-9]{16}\/takeover$/ },
  { methods: ["GET"], path: /^\/api\/me\/phone-calls\/call_[a-f0-9]{16}\/recording$/ },
  // Their own enrolled computers as bot computers (host-computers.ts: that person's hosts on bots
  // they own), what bots may do on one, and the remote support sessions of their conversations
  // (remote-sessions.ts with its POST-only latency ping, remote-control.ts, remote-session-files.ts).
  { methods: ["GET"], path: /^\/api\/host-computers$/ },
  { methods: ["PATCH"], path: /^\/api\/host-computers\/h_[0-9a-f]{32}$/ },
  { methods: ["GET", "PUT", "DELETE"], path: /^\/api\/bots\/[\w-]{1,80}\/host-computer$/ },
  { methods: ["GET"], path: /^\/api\/remote-hosts\/h_[0-9a-f]{32}\/access$/ },
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]{1,80}\/remote-sessions(?:\/[a-f0-9]{12}(?:\/(?:close|focus|shell|upload|download|screen|os|ls|control))?)?$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]{1,80}\/remote-sessions\/[a-f0-9]{12}\/(?:latency|resume|link)$/ },
  // Their bot's computer: its state, who drives it, the viewer, typing into
  // it and teaching it (the handlers check the person may drive it).
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/computer$/, owner: "bot" },
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/computer\/control$/, owner: "bot" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/computer\/viewer-close$/, owner: "bot" },
  { methods: ["GET", "POST", "PUT"], path: /^\/api\/bots\/[\w-]+\/computer\/(?:input|clipboard|teach)$/ },
  // Their bot's browser network log.
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/browser\/network$/, owner: "bot" },
  // Signed-in sites of their own bot's browser (the handler refuses another
  // person's bot and a shared browser profile, server/routes/browser-sites.ts).
  { methods: ["GET"], path: /^\/api\/browser-sites$/ },
  { methods: ["POST"], path: /^\/api\/browser-sites\/sign-out$/ },
  // "My Chrome" (the handler answers a viewer it is not offered to quietly).
  { methods: ["POST"], path: /^\/api\/my-chrome\/[\w-]+$/ },
  // Their own desktop app's tunnel and in-chat terminal (desktop-bridge-routes.ts
  // binds them to the person's desktop secret).
  { methods: ["GET", "POST"], path: /^\/api\/desktop-bridge\/[0-9a-f-]{36}\/(?:tunnel|terminal\/[a-f0-9]{48})$/ },
  // Their own terminal session's socket.
  { methods: ["GET"], path: /^\/api\/terminal\/sessions\/[\w-]+\/ws$/ },
  // Their bot's setup: the model (ownerSettingsForbidden), its shared vault
  // (mayManage), data (each person's own scope), event subscriptions
  // (seesAll), a direct grant (direct-grants.ts), memory review (the lending
  // owner), skill history (botSkillsRefusal: a restore needs the owner or a
  // manager), the temporary pin (mayPin). SOUL.md file proposals and a saved
  // recipe have no check of their own: `owner: "bot"`.
  { methods: ["PATCH"], path: /^\/api\/bots\/[\w-]+\/model$/ },
  // "Switch them too" after the bot's model changed: every conversation of
  // the bot follows it, so only the bot's owner (the gate checks it)
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/threads\/follow-model$/, owner: "bot" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/credentials(?:\/(?:list|[a-z0-9]{8,40}))?$/ },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/data(?:\/.*)?$/ },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], path: /^\/api\/bots\/[\w-]+\/event-subscriptions(?:\/[\w-]+(?:\/test)?)?$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/direct-grants\/[^/]+$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/memory\/reviewed$/ },
  // #5019: preview where added soul text will go, and sort the editor's draft when it is left
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/soul\/(?:apply-file|discard-file|preview|settle)$/, owner: "bot" },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/skills\/[a-z0-9-]+\/history$/, feature: "orgDirectory" },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/skills\/[a-z0-9-]+\/history\/restore$/, feature: "orgDirectory" },
  { methods: ["PUT"], path: /^\/api\/bots\/[\w-]+\/temporary-pin$/ },
  { methods: ["DELETE"], path: /^\/api\/bots\/[\w-]+\/saved-steps\/[^/]+$/, owner: "bot" },
  // Using a bot: which model the next turn runs on, whether a message can be
  // sent now, a request of their own conversation, a terminal card folded, a
  // meeting card's Leave, the team work a reader may see, a pull of their
  // branch. The send state's Fix changes the Codex account the bot's turns
  // run on (the owner's), so only the owner: `owner: "bot"`.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/auto-model$/ },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/send-state$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/send-state\/fix$/, owner: "bot" },

  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/requests\/[A-Za-z0-9_-]{16,80}$/ },
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/requests\/[A-Za-z0-9_-]{16,80}\/interrupt$/ },
  { methods: ["PATCH"], path: /^\/api\/bots\/[\w-]+\/terminal-embeds\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/meetings\/[\w-]+$/ },
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/team-work$/ },
  // clearing the finished or named rows of a bot's team work is the reader's own
  // view of a bot they can see (the handler resolves the bot for the caller and
  // clears for that viewer only)
  { methods: ["POST"], path: /^\/api\/bots\/[\w-]+\/team-work\/clear$/ },
  { methods: ["GET", "POST"], path: /^\/api\/bots\/[\w-]+\/code\/pull$/ },
  // A conversation's live events, an archive's contents, a room's held bot.
  { methods: ["GET"], path: /^\/api\/threads\/[\w-]+\/events$/ },
  { methods: ["GET"], path: /^\/api\/attachments\/[\w.-]+\/manifest$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/holds$/ },
  // Their own cards: what waited while they were away, read.
  { methods: ["POST"], path: /^\/api\/approvals\/held\/read$/ },
  // Their own auto-review rules page reads the organization's policy.
  { methods: ["GET"], path: /^\/api\/custom-rules\/policy$/ },
  // A security key step for their own bot's approval mode.
  { methods: ["POST"], path: /^\/api\/security-keys\/approval-mode$/ },
  // Their own published pages: comments, reader comments, annotations, the
  // shared state, versions, invitations and their own design systems
  // (server/routes/published-pages.ts checks the owner or reader on every call).
  { methods: ["GET", "POST"], path: /^\/api\/pages\/[\w-]+\/(?:comments|threads)$/ },
  { methods: ["DELETE"], path: /^\/api\/pages\/[\w-]+\/(?:comments|threads|reader-comments)\/[\w-]+$/ },
  { methods: ["GET"], path: /^\/api\/pages\/[\w-]+\/(?:reader-comments|live)$/ },
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/reader-comments\/[\w-]+\/approve$/ },
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/(?:invite|versions)$/ },
  { methods: ["PUT", "DELETE"], path: /^\/api\/pages\/[\w-]+\/state$/ },
  { methods: ["PUT"], path: /^\/api\/pages\/[\w-]+\/state\/lock$/ },
  { methods: ["POST"], path: /^\/api\/pages\/[\w-]+\/threads\/[\w-]+\/(?:replies|resolve|accept|decline)$/ },
  { methods: ["DELETE"], path: /^\/api\/pages\/[\w-]+\/threads\/[\w-]+\/replies\/[\w-]+$/ },
  { methods: ["GET"], path: /^\/api\/pages\/[\w-]+\/versions\/\d+\/(?:source|export)$/ },
  { methods: ["DELETE"], path: /^\/api\/pages\/design-systems\/own-[a-z0-9-]+$/ },
  // the person's scheduled sends, their own alone (server/index-leaves/scheduledSendRoutes.ts, D-20261213-034 lot 2)
  { methods: ["GET"], path: /^\/api\/scheduled-sends$/ },
  { methods: ["GET"], path: /^\/api\/scheduled-sends\/journal$/ },
  { methods: ["POST"], path: /^\/api\/scheduled-sends\/[\w-]+\/cancel$/ },
  { methods: ["POST"], path: /^\/api\/groups\/[\w-]+\/scheduled-messages$/ }, // posted later (#9810), under the send route's own posting rule
];
