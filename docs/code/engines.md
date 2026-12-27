# Engines, models and usage limits

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## Claude's model list is the account's own (#4973, 2026-11-19)

`server/drivers/claude/account-models.ts` reads `GET /v1/models` (paged) with
the engine's key, gateway token or Claude sign-in (`.credentials.json`, else
the macOS keychain item of that login folder), and on a sign-in Claude Code's
`additional_model_options` from `/api/claude_cli/bootstrap`. The rows keep
Anthropic's order and names, `max_input_tokens` as the context size and the
model's own effort levels; `STATIC_CLAUDE_MODELS` adds what it knows about a
row it names and serves only while nothing was read. A dated id whose
undated alias is written keeps the alias. An Anthropic-compatible host
(`ANTHROPIC_BASE_URL`) keeps the list it was given.

The instance reads it at start, at sign-in, on `refreshModels`, behind any
read older than 10 min (`CLAUDE_MODELS_TTL_MS`), and when a turn runs a model
the list does not name (`noteModelSeen`). On an organization server
`modelsForAccess` reads a person's own Claude sign-in or key, kept per
account for 10 min (`createKeyModelCatalogs`), and `viewerAccountModels`
passes a Claude sign-in as well as a key. `SAGAX_DISABLE_LIVE_MODEL_LISTS=1`
(set by the test setup) turns the reads off. Tests:
`server/drivers/claude/account-models.test.ts`,
`server/drivers/claude-catalog.test.ts`,
`server/index-leaves/viewerAccountModels.test.ts`.

## Each account says its models (M-20261119-015, #4996, 2026-11-19)

A person's accounts of one provider (several Claude sign-ins, each an engine
instance; several ChatGPT plans) each list their own models, read live with
that account (above). The menu still pools one model into one row
(`buildSections.ts`), and while the provider has two or more sign-ins of one
tool there, every row says its account (`row.account`: the name the person
gave it in Providers, else its address, else "Account N";
`shared/model-accounts.ts` `accountWords`), on the row, in the short list and
on the composer's chip. A model several accounts offer is drawn on the one a
pick takes (the one in use, else the bot's account) and the panel's
"Account" footer line moves it to another (`row.accountRows`). A model only
one of the connected sign-in accounts offers in its own list wears "Special
access" (`onlyAccountOffering`, read through the provider catalog's
`onlyAccount`, never from the rows shown now: a signed-out account kept for
the bot's model never makes the other account's models look exclusive). Codex and the ChatGPT plan are two tools of one
sign-in, never two accounts. The pick is `ModelSelection.instanceId` (the
account), and favorites stay `<engine>/<model>`.

Where the badge comes from: Anthropic's `/v1/models` rows carry no access
attribute (`id`, `display_name`, `created_at`, `max_input_tokens`,
`max_tokens`, `capabilities`, `line`, `lifecycle`, `deprecated_at`,
`retires_at`), and Claude Code's bootstrap answers `model_access: null` on an
account that lists Mythos as on one that does not; the account's plan names
(`organization_type`, `seat_tier`) say nothing about that access. So the badge
is the exclusivity, never a field and never a name.

`GET /api/me/providers/catalog` gives each model `accounts` (its provider's
account and key connections that list it) and `onlyAccount`; on an
organization server the person's own sign-in decides which accounts are
connected (`accountConnected`). The phone ports the rule
(`ios/Sources/CompanionCore/ModelMenu.swift` `namingAccounts`).

The same list says what each provider and connection does (#5742, `uses`:
`chat`, `images`, `speech`, `transcription`, `call`; `ProviderUse` in
`shared/provider-catalog.ts`). A vendor announces nothing, so one table there
says it by the way in (`PROVIDER_USES`: the xAI sign-in and key, the OpenAI
key, ElevenLabs, Fish; a ChatGPT plan or any vendor left out only chats;
a vendor's call stays xAI's alone). A server announces its models'
uses in `capabilities` on `/v1/models`: the OpenAI-protocol driver keeps the
non-chat ids in `ModelCatalog.uses` (never in `options`), and the person's
computer gives the same from the details its desktop sends
(`DesktopLocalModels.announced`), only while it is connected: a closed
computer is a provider of nothing. Announced speech is enough for that
computer or that declared server to serve a call, so a call can use the
provider's own voice settings. An image-only announcement, or a server that
announces nothing, does not add a call. What the organization pays for still
says nothing beyond chat until the admin gives its means to members. A key that runs no engine for whoever
pays for it (ElevenLabs, Fish, an OpenAI key with no OpenAI key engine, the
person's own while the organization's key runs their turns) is a connection
of its vendor that runs no model, so it never makes the vendor connected.
A non-blank deployment variable takes precedence over the stored organization
model key. An empty or whitespace-only variable leaves the stored key active. Sagax
resolves a named Perspicax model server with one user identifier per request.

The installation's ElevenLabs and Fish keys (config `tts`, the cloud plan's
included voice too) enter the same way, read where the voice reads them
(`installationVoiceKeys` in `server/index-leaves/voiceProviderKeys.ts`, under
the voice's per-person gate on an organization server). Each connection says
who pays (`payer`): one decision, `turnsPayer` of the person's verdict on the
engine (`myTurns`, `shared/org-engine-readiness.ts`), which Settings reads
too; the organization pays for its own servers and its installation keys.
What the organization pays for says nothing beyond chat until the admin gives
the organization's means to members, the voice's own grant
(`orgMeansForMembers`, M-20261128-333, D-20261130-023).
`providersFor(catalog, use)` reads the providers of one use in the list's
order, which is not an order to try them in. Settings > Providers reads
these `uses` off the served list (`GET /api/me/providers/catalog`,
`lineUses` in `src/lib/provider-rows.ts`), never works them out again: the
line of this computer and of a server ("1 model on this computer · Images ·
Voice · Listening"), and a key's or a sign-in's Advanced. While the list
loads, and from an older server whose list has no `uses`, a key line keeps
the words it had (what its vendor's key does, `PROVIDER_USES`). Settings
reads the list again only when a part of what it is built from changes
(`catalogInputs`), when the window comes back after a while, and after a
failure (`useServedCatalog`). `uses` and `payer` are more fields: an older
client reads past them. Tests: `shared/provider-catalog.test.ts`
(the table against the voice and image adapters, way by way),
`src/lib/provider-rows.test.ts`, `server/routes/provider-accounts.test.ts`.

A read that cannot be made (an access token past its life, which Claude Code
renews on its next turn; no network; a restart) serves the list that account
gave last (`accountModelsOrKept`, kept under
`providers/engine-models/accounts/<fingerprint>.json`), never the written
list, marked as that last read with the reason the refresh failed, so a model
only one account offers does not vanish. Nothing ever read leaves the picker
empty and the engine status says why. Automatic selection uses the reported
default and skips local rows. A turn moved to a
sibling account (#2106) moves only among the organization's accounts and the
payer's own (`accountsOpenTo`, the payer as `turnPayer` judges it, so the
owner's accounts when the owner pays for the people who write to the bot). Tests: `shared/model-accounts.test.ts`,
`shared/provider-catalog.test.ts`, `buildSections.providers.test.ts`,
`ModelPanel.test.ts`, `labels.test.ts`, `account-models.test.ts`,
`startup-model-catalog.test.ts`, `resolve-model-account.test.ts`,
`ios/Tests/CompanionCoreTests/ModelMenuTests.swift`.

The desktop model menu groups connection instances of a provider by the
provider-reported sign-in email in solo mode, or by the viewer's shared sign-in
reported by `/api/me/engines` on an organization server. The account has the
union of its models. A shared model uses an available route when another is
held. When routes use different payers, the account and model rows name the
payers, and each model route remains pickable. Coverage is in
`buildSections.providers.test.ts`.

## Switching between a person's accounts of one provider (#5014, 2026-11-19)

M-20261119-016, D-20261119-048, D-20261119-050. When a model is offered by
several of the person's connected accounts of one provider and no account is
forced on the model menu's Account line (`ModelSelection.accountPinned`, set
only by that line), the person's strategy for the provider picks the account:
High-water by default (a conversation keeps its account, for its prompt
cache, until 80 % of its 5-hour window, adjustable, or earlier when another
account is about to lose 30 % or more unused at a reset within the hour),
Most-free (a new conversation takes the account with the most left) or
Fill-up (the order of Providers). The weekly guard puts last an account using
its week faster than time passes. The setting is the person's own, per
provider, never per bot: `accountSwitchByProvider` on GET/PUT
`/api/me/models` (person settings, the installation's config when solo),
drawn under the Accounts list of Providers > a provider
(`src/components/settings/AccountSwitchRows.tsx`) with two accounts or more.

The rule is `server/usage/account-strategy.ts` (pure). The windows come from
what Sagax already reads (`server/usage/account-meter.ts`): the plan usage
report (`notePlanLimits`), Claude Code's `rate_limit_event` (the provider's
limit headers, the `account.rate-limit` runtime event) and a turn that
worked (`planWorked`); it never sends anything to open a window. High-water
plans with `server/usage/account-planner.ts` once the forecast
(`server/usage/usage-forecast.ts`, an EWMA per bot and UTC hour of the day of
the ledger's cost) has 7 days of history: a small linear program
(`server/usage/lp-simplex.ts`, dense simplex, Bland's rule, no dependency)
over the next 8 hours maximizes served demand, then quota used before a
reset would lose it, under each 5-hour window's and the week's room; only the
first hour's decision applies, cached per conversation for 5 minutes. It
falls back on the rule without history, without a known scale (points of the
window per unit of demand, learned between two readings), with no demand
expected, on a failed solve or past 50 ms.

`server/usage/account-switch-host.ts` joins them: isolation first (the
organization's accounts and the person's own, never another person's), then
the holds of the limit failover. It switches nothing while no account of the
pool has a reading yet (the conversation stays where it is), and never puts a
conversation on an account that bills each use (`billsEachUse`, the limit
failover's own rule). `limit-failover-host.ts` `beforeTurn` asks
it before a turn (instead of the old near-limit rotation) and moves the
conversation with `switchThread`; a limit's backup among the same provider's
accounts follows its ranking (`accountRank`, `pickLimitBackup` `rank`). Auto
asks it for the model it picked (`autoAccountFor`). The account taken and why
is `WireTask.accountPick`, said on the model chip's tooltip
(`src/lib/account-pick.ts`) and once in the Events lens (`runtime.notice`),
never a row or a banner in the chat. Tests: `account-strategy.test.ts`,
`account-planner.test.ts`, `lp-simplex.test.ts`, `account-meter.test.ts`,
`usage-forecast.test.ts`, `account-switch-host.test.ts`,
`limit-failover-host.test.ts` ("the account strategy before a turn"),
`model-switches.test.ts`, `shared/account-switch.test.ts`.

Learned routing sits on that pick (`server/usage/learned-routing.ts`). It is
each person's own switch, `learnedRouting` on GET/PUT `/api/me/models`
(person settings, the installation's config when solo), off until they turn
it on. There is no server environment variable for it. When it is on and the
record is deep enough, a contextual Thompson sampler may move the turn to
another account inside the planner's safe set. It never changes the model
the person chose. An unconfirmed paid key stays out, and a turn that acts as
someone stays on the credentials that consent lists. A settled turn calls
`record` (latency to the first token, tokens per second, an error, a rate
limit). The process passes its data directory, and the counts are
`usage/learned-routing.json`: counts only, never a prompt and never a key.
A stop is not recorded. Tests: `learned-routing.test.ts`,
`learned-routing-wire.test.ts`, `account-switch-host.test.ts`,
`turn-completed.test.ts`.

The message bar's plan limits (#5406, #10385) read the same pool: `limitServingPool`
(`server/usage/limit-failover.ts`) lists the engines `pickLimitBackup` may
pick, without the holds, and GET `/api/bots/<id>/auto-model` sends it as
`serves` (`LimitFailoverHost.servingPool`). With the takeover off
(`SAGAX_LIMIT_FAILOVER=0`) a model chosen by hand is served by its own engine
alone, and a sign-in refusal does not move it to another account of the
same person: the turn shows the reconnect line (D-20261206-037). Auto keeps
the pool, since its own pick skips a held engine (#5421).
The app lists the accounts behind them and takes "blocked" from the limit
report only (`src/lib/usage-pill.ts`, `src/lib/composer-meter.ts`); see
`docs/model-modes.md`.
Tests: `limit-failover.test.ts` ("limitServingPool"),
`limit-failover-host.test.ts`, `src/lib/usage-pill.test.ts`.

## One credential decision (#5180)

`shared/credential-resolver.ts` is the policy on top of the order each
caller already has. It does not reorder. Act as may use a personal account
or personal API key only when that person set
`allowPersonalCredentialWhenActingAs` (off by default). A fallback onto a
paid API key waits for `POST /api/me/credential-confirm`. Personal API keys
stay on unless `organization.personalKeys` is false. The proposed merged
order is `docs/credential-order.md` and is not applied. The turn records
the form on the thread (`credentialServed`) and an audit row
`credential.resolve` with no secret.

## An organization account pays a named bot's routines (D-20261207-039)

`resolveEngineAccess` asks `orgBotAccountStep` (`server/org/org-bot-accounts.ts`)
right after the installed, disabled-payer and personal-endpoint checks, before
the payer's subscription: a bot's own routine turn on an engine whose provider
has an account the organization named for that bot runs on it
(`via: "org-account"`, `orgBotAccount`), from the holder's login folder
(`materializeEngineAccess` hands the driver a `subscription` access whose
identity is `org-account:<id>`, so Claude, Codex, Grok Build and Kimi Code sign
in from that folder as from anyone's). The turn's recorded access stays
`org-account` (`orgTurnAccess` ranOn). The same account follows a hop only
from that bot's own unattended turn; a further hop copies what was carried,
and a hop that arrived with nothing does not take the caller's grants
(D-20261207-053). Webhooks and the bot's own wakes are that unattended turn
(D-20261207-054). When the account cannot serve, the plan is
`org_account_waiting`: the run is held and resumes when the account can
serve again, never on a personal account (D-20261207-043). A hop whose
engine is another provider waits the same way. A bot whose own engine has
an account also waits on any other engine, so a limit backup never spends
the owner's account. The bot's own turn on an engine of another provider
keeps today's payer. A person's chat turn never reaches it.
`resolveGovernedEngineAccess` leaves this step to the bare order.
Description: `docs/code/organization.md`, "An organization account for
bots' routines".

## MiniMax and Cline model lists (2026-11-22)

MiniMax documents an OpenAI-compatible `GET /v1/models` on the configured
base (the driver base already ends in `/v1`). `server/drivers/minimax-models.ts`
fetches it with the key the driver already resolves, caches the ids for 10
minutes. A failed or empty read keeps the last usable list for this account,
or the written list on a first read. Disabling live reads
(`SAGAX_DISABLE_LIVE_MODEL_LISTS=1`) selects the written list. A known id
keeps the context size from that written list. The key is not sent to a
non-loopback `http` URL, and a redirect is not followed.

Cline has no HTTP models endpoint. A session's ACP `models.availableModels`
is the live list (`server/drivers/acp/cline-models.ts`). The instance keeps it
for the account whose session reported it, and the single "Cline default (configured)" entry
remains until then. A model id from that list may be selected. Any other
id is still refused. Tests: `minimax-models.test.ts`, `minimax.test.ts`,
`cline-models.test.ts`, `cline.test.ts`.

## Claude sub-agent model (#2038)

Claude turns set `CLAUDE_CODE_SUBAGENT_MODEL` via
`resolveClaudeSubagentModel` (`shared/claude-subagent-model.ts`) in
`start-turn-dispatch.ts`. Priority: `Routine.subagentModel` (run snapshot,
`routineSubagentModelForTurn`), else `Routine.model` / `state.routineModel`,
else the bot's `modelSelection.fast` when `fast.instanceId` matches the
turn's engine. No blind default: a bot without a fast model keeps today's
behaviour (sub-agents inherit the CLI default). The main bot's reasoning
model is untouched. `subagentModel` is part of the Claude spawn contract.
Writes: POST/PATCH `/api/routines` `subagentModel` (null or "" clears) and
`subagent_model` on `propose_routine` / `propose_routine_action`. Tests:
`shared/claude-subagent-model.test.ts`, `routines.test.ts`, `claude.test.ts`.

## Codex retains one app-server per conversation (#1969, 2026-11-04)

`server/drivers/codex/sessions.ts` owns the per-instance, per-thread process
pool, with the shared `sessionIdlePolicy("CODEX")` (10 minutes by default).
The contract includes the person independently of the payer, bot, account,
model, effort, permissions, cwd, MCP mounts, command variables and stable
instructions. Changed volatile context and file-backed turn capabilities
reuse the process. Native Codex ignores instruction overrides on an already
loaded thread, so changed stable instructions require a new process.
`principalId` travels on direct and room turns even without an MCP mount.
`codex/lifecycle.ts` retires idle sessions on model, engine, ownership and
deletion changes. Stop, sign-out and disposal close the owned process tree.
A crash gets one replacement within the same logical turn; after ACK it
resumes native history with a continuation and received steps. Stop wins.
Tests: `codex.test.ts`, `codex/sessions.test.ts`, `codex/lifecycle.test.ts`.
Recipe and measurements: `docs/verification/codex-warm-process.md`.

## make_video runs on xAI's Videos API (2026-11-01)

`server/video/video-provider.ts` (wire), `video-generation.ts` (durable jobs),
`video-credentials.ts` (personal key, then the org key only with the
`xaiImage` grant, never a payer switch), `video-status.ts` (the one row per
job: progress, receipts, replaced by the MP4) and `routes/video-internal.ts`.
The journal is written before the billable POST and never holds prompts,
keys or signed URLs. Never resubmit an unacknowledged POST; retry resumes the
same request_id. Restart resumes pending/downloading only. Unknown poll
states stay pending. Tests: `server/video/video-*.test.ts` and the two
`video-generation*.e2e.test.ts` (loopback xAI stand-in, SIGKILL restart).
Evidence: `docs/plans/grok-convergence-media-evidence.md`.

## Bot models page (2026-11-01, #1675)

Settings > Models opens with **Bot models**: the person's own bots (no admin
gate for own bots), grouped by sidebar section. Each row edits engine/model
in place (same `ModelPicker` / `setModel` path as the bot panel), effort, who
pays, and shows backups plus a warning when the engine is signed out, expired
or unavailable. Bulk change selects a section or several bots, then confirms
a summary before writing. Defaults for new bots sit at the top on a solo
server. Works without a model turn. Org allowed-engines rules still apply.
DOM tests: `BotModelsSettings.dom.test.ts`. Captures:
`docs/screenshots/bot-models-page/`. iOS has no Models settings area yet, so
the page is desktop/web only.

## One flat model picker and dispatch preview (2026-10-30)

Lot 4 of "Providers, models and voice". The window and composer list active,
ready models by provider, without connection cards or nested provider menus.
A single Providers link opens Settings. The change is silent, with no scope notice, counter, extra CTA or notification.
The window previews the model and provider on hover or keyboard navigation and shows
actual configured recovery choices, including custom/local compatible endpoints.
It names the solo account; organization payers remain unconfirmed until a turn
plan is known, since the reader's account does not determine a shared bot or routine
payer. A model picked in a thread with
`updateBotDefault: true` updates the bot and clears every thread's old model
override atomically (`switchTaskModel`, matching renderer reducer). Each
thread keeps its permissions. Bot PATCH, reviewed defaults and native iOS picks
use the same rule. Low-level thread-only calls still work.

`GET /api/bots/:id/auto-model` also answers for a pinned bot: `auto` says
whether it is on, `chain` is the dispatch chain, `excluded` names candidate
exclusions and their reasons, and `backups` is configured startup recovery.
Another person's endpoint never appears. Disabled or refused base models
cannot sneak back into Auto's chain. Settings > Models shows these same
server diagnostics for a chosen bot (`AutoModelSettings`). Tests: model
picker interaction/Simple, model-health, model-auto, store, model-switches
and bot-continuity fixtures; headless composer turn smoke.

## Retired provider views and voice choice (2026-10-30)

Lot 5 removes the former Engines/Keys view, Voice engine, My voice keys and
Anthropic's every-Claude switch. Provider dialogs, CLI sign-ins and custom
CLI paths stay in Providers. Old Keys/Engines and personal-voice-key links
open Providers. Fish model, Chatterbox address/model and no-dashes remain
under Voice > Advanced; installation options require the installation right
because they configure the shared host, while the person's voice choice does
not. Calls, read aloud and voice notes use VoiceProviderSettings on solo and
organization servers. The first solo snapshot seeds `omb.voiceMode.v1` from
its installed provider and each bot's old voice; an existing preference,
including Auto, is never replaced. A paired Mac keeps its local voice choice.
Legacy `/api/tts` clients honor a synced personal preference when one exists.
Auto's voice picker saves the voice under the provider actually offered.
Its status and audio requests include the current choice, including Auto,
ahead of preference sync; the picker waits for that choice's resolution.
Reading status never saves a preference.
Shared-bot readers can still change their personal provider and voice.

A solo server retires `anthropic.everyClaudeBot` before serving: old paid
bot/thread/fast/default/recovery choices move to `claudeApi`, preserving
permissions, native cursors and custom endpoint credentials. Saved model-off
switches also apply to the moved account. The completion flag saves after the
bot references, so failures retry. New key writes mark separate API billing
immediately and never move subscription bots. The Anthropic key is injected
only into explicit API instances; custom CLI paths/config directories keep
an API counterpart prepared before the registry starts. Subscription
connectors keep their signed-in account.

`sagax_settings` keys `models.myProviderKey` and `models.myProviderServer`
read/write the same personal `/api/me/providers` routes, with metadata-only
reads and secret references supported. A missing route on an older server
shows the neutral server-update note without an admin error. An older
Perspicax missing the Link provider list/save routes gets an explicit
organization-server-update state. Existing remote keys and pending local
imports keep resolving; imports remain intact until acknowledged. Disabled
people or missing Links never use that fallback. Full personal provider and
endpoint management in an organization requires the Perspicax routes from
#674 (after 1.9.12); solo has no such dependency. Tests include
`retire-every-claude.test.ts` (real migrated first turn),
`voice-mode/providers.test.ts`, `tts/index.test.ts`, the Settings/Voice setup
and older-server tests, and the real renderer Azure-compatible journey in
`control-omb-ui.e2e.test.ts` (loopback provider, no real credentials).

## Personal provider accounts and one voice path (2026-10-30)

Lot 3 of "Providers, models and voice". A person manages all 17 personal
provider keys and their own OpenAI or Anthropic compatible servers directly
in Providers, without an admin (`GET /api/me/providers`,
`PUT/DELETE /api/me/providers/keys/:provider` and `/servers/:id`,
`server/routes/provider-accounts.ts`). Metadata alone returns. Organization
accounts are stored in Perspicax using the Link and subject tokens; solo
accounts use the server's existing provider config or `provider-keys.enc`.
Directory metadata reads reuse an existing routine delegation only; they
never start issuance while the person has no session, which would delay the
delegation from their next sign-in through an unnecessary retry backoff.
`ProviderAccounts` serializes imports per person and retires legacy encrypted
files only after every remote import is acknowledged. Imports preserve an
existing remote key. A deleted key cannot be reimported from an old file.

`PersonalProviderInstances` gives each person's compatible endpoint a stable
instance of its own. Its payer must own it, including when another person
chooses the same server id; no organization key falls back onto it. Anonymous
local endpoints also work. The shared OpenAI chat runtime handles both
protocols; `drivers/anthropic-compat.ts` translates Messages, tools, images,
usage and SSE while retaining the same approvals and tool loop. Its own
model catalog replaces the built-in seeds.

Voice-mode serves xAI, OpenAI, ElevenLabs, Fish, system voices and Chatterbox;
speech recognition stays xAI or OpenAI. `/api/tts/prepare`, `/voices` and
`/speak` delegate to this same pipeline. Each person's ElevenLabs and Fish
organization grants are separate (`elevenlabsVoice`, `fishVoice`), like
`xaiVoice`; their own key needs no grant. Fish streams 24 kHz PCM and installed
WAV voices convert to it. Live uses the existing OpenAI key: old `live.key`
is folded into `openai.key` when needed, and the retired Live key variable
is no longer read. The verification launcher forwards `SAGAX_OPENAI_API_KEY`
only with its fake loopback Live URL.

Tests: `provider-keys.test.ts`, `provider-accounts.test.ts`,
`routes/provider-accounts.test.ts`, `personal-provider-instances.test.ts`,
`drivers/anthropic-compat.test.ts`, `provider-accounts.e2e.test.ts`,
`provider-accounts-org.e2e.test.ts` (real two-person catalogs), the existing voice, credentials, Live and provider-row tests.

## Models switched one by one (2026-10-30)

Lot 2 of "Providers, models and voice". Each model has a stable id
`<engine>/<model>` (`shared/offered-models.ts` `modelKey`, only the first
slash splits) and a switch at two levels: the organization's
(`cfg.organization.disabledModels`, set in Perspicax through `POST
/api/org/admin/settings` `disabledModels`, off for everyone, admins
included) and the person's (`principals/<id>/person-settings.json`
`disabledModels` on an organization server, `cfg.disabledModels` on a solo
one; `GET/PUT /api/me/models`, `server/routes/model-switches.ts`; Settings >
Models > Active models, `ModelSwitchesSettings`). The app reads both in its
config (`disabledModels`, `myDisabledModels`): `offeredModels` (engines
first, then the models still on) is what `useOfferedInstances` answers, and
the picker's catalog drops a model off (the one picked stays visible). The
server refuses a model off by name (`modelSwitchRefusal`: 403 on a choice,
409 `model_turned_off` on a turn), keeps it out of Auto's and
`run_with_engine`'s candidates (the bot owner's switches), and moves a bot on
it to Auto on the same engine (`applyModelSwitches`). Tests:
`shared/offered-models.test.ts`, `server/routes/model-switches.test.ts`,
`server/org/org-admin-ops.test.ts`, `ModelSwitchesSettings.test.ts`. Native iOS
`ConfigStatus` carries both disabled lists into `ModelMenu.sections`; a
disabled model stays out of provider, current, search, favorite and follow-bot
rows. Auto's fast choices use the same switches: disabled choices are refused
on save and removed from stored bot/thread selections when switches change.
Covered by `ModelMenuTests` and `model-switches.e2e.test.ts` too.

#4329 lot 4: Active models folds by provider, never by engine. Its folds are
the providers of `shared/provider-catalog.ts` (`activeModelProviders` in
`ModelSwitchesSettings.tsx`), with the names and the order of the Providers
list and the model menu: OpenAI's two sign-ins and pi's or OpenCode's
`openai/...` rows are one "OpenAI", the xAI group is `XAI_GROUP_LABEL`, a
server added by address (pi's model servers included) is a fold of its own
name, OpenCode keeps only its own subscription models, and this computer's
models stay on Providers. A model sits once, under its canonical id; its one
switch writes the stored key of every engine that runs it
(`modelKeys`, `switchedModelKeys`), the storage format unchanged. It reads on
while one engine still offers it and greyed only when the organization turned
it off on every engine (`modelOfferAcross`).

#4329 lot 5: what runs a bot ("Runs with", the harness) is in the data. A bot
keeps an optional `harness` (a driver kind) beside its model; a person keeps a
default per provider, `harnessByProvider` on `GET/PUT /api/me/models` (person
settings on an organization server, `config.json` on a solo one; a provider
given `null` goes back to no default, and the owner's bots without a choice of
their own still on the engine it named go back to the recommended one). One resolver,
`server/models/resolve-harness.ts`, maps the connection in use and the chosen
engine to the instance that runs, through the matrix of
`shared/harness-matrix.ts` as the provider catalog states it: the bot's own
value, else the default for the model's provider, else the recommended engine
when the one in use cannot run that connection. It runs when the choice or the
bot's model is written (`PATCH /api/bots/:id` with `harness` or
`modelSelection`, `PATCH /api/bots/:id/model`, a conversation's pick with
`updateBotDefault`, a new default, which moves the owner's bots without a
choice of their own, and a new bot from the app, a bot's create call, a
room's create-bot or an import), never per turn: `instanceId` stays the routing key,
with that engine's own id for the model, and every conversation follows the
bot as on a model change. A pair the matrix does not offer is refused by name
(`model-access-refusals.ts`), a model the engine does not list too. With no
choice anywhere nothing is read and nothing moves: a bot made before this lot
runs on its vendor's own tool until someone chooses. Auto follows the same
order per candidate (`chosenRank` in `model-auto.ts`): after the bot's own
engine, a candidate on the bot's chosen engine, then one on the engine its
owner chose for that candidate's provider; a default never moves another
provider's candidates. A bot reads and changes
its own engine with the settings key `bot.harness` (and the default with
`models.harnessDefault`); a person's AI client with `update_agent_model`
`harness`, whose choices `list_agent_models` gives as `current.harnesses`.
Tests: `server/models/resolve-harness.test.ts` (the whole matrix),
`server/routes/model-switches.test.ts`, `server/models/model-auto.test.ts`,
`server/harness-choice.e2e.test.ts` (fake engines: the same conversation goes
on after the change, and a bot with no choice stays where it is).


## The summary model (D-20261212-085)

A person may choose, on the provider list (Settings > Models > Active models
and a provider's page), the model that writes summaries, chat titles and
follow-up suggestions. Until they choose, each stays on the bot's own model.
The choice is one stored setting, `summaryModel` (`readSummaryModel`,
`shared/mode-models.ts`; a person's explicit null is their reset, and a
person who never chose follows the installation's), read in one place
(`summaryModelOf` and `summaryModelFor`, `server/index-leaves/summary-tasks.ts`)
and saved through one route entry (PUT `/api/me/models`).

One answer decides which models may write a summary for a viewer:
`summaryChoiceRefusal` (`server/messages/summary-use.ts`). A model may write
when it is on the catalog that viewer sees, on an engine that is on and can
write a one-off text, assigned to the workspace, and not refused by provider
policy. Otherwise the answer is the sentence that says why. A refusal never
hands the text to another account.
- The list offered is every model that answer accepts
  (`summaryWritersForViewer`, `server/index-leaves/instancesForViewer.ts`).
  The server marks each of the viewer's rows from it, model by model
  (`summaryMarksOf`, `shared/summary-choice.ts`): `canWrite` says whether any
  of the engine's models may, and `summaryModels` names them when it is not
  all of them, so one refused model does not hide its neighbours and does
  not ride on them. The provider list (`summaryRowsOf`, the mark in
  `ProviderModels`) and the title control in the modes settings read those
  marks through one test (`rowModelWrites`, `summaryCatalogWriters`).
- The save asks it for the chosen model (`writerRefusal`, through
  `summaryTasks.route`).
- Every run asks it again for the stored choice: a title
  (`botTitleEngine`), the title after a first reply (`resolveTitleChoice`,
  `server/threads/owner-title-writer.ts`, through the host's
  `summaryModelFor` and `summaryWriterRefusal`, so it reads the same stored
  choice for the same owner as the others), follow-up suggestions
  (`draftSummaryFollowUps`) and a compaction (`summaryRefusal` in
  `server/side-jobs.ts`).
`server/index-leaves/summary-places.test.ts` walks those places on 32
generated combinations (on the catalog or not, the engine writes, only
chats, is off or is gone, assigned or not, refused by policy or not), with a
neighbour model on the same engine, and fails when one of them stops calling
the one answer.

## Settings > Providers (2026-10-30, redone 2026-11-14)

One page, section id `providers` (`src/components/settings/ProvidersSettings.tsx`).
Since #4329 lot 1 it is a short list a person with no IT knowledge can run:
one row per provider, in the order and under the names of the shared
providers (`shared/model-provider.ts`, the same as the model menu and Active
models: OpenAI's two sign-ins are one "OpenAI", the xAI group shows under
`XAI_GROUP_LABEL`, a server added by address under its own name, a server
for pi as a provider of its own, "This computer" when its models are on).
A row is one click target the whole row wide (#4376: one button under
the words, one hover, a chevron at the right) that opens the provider's
page: the logo, the name and ONE line in plain words ("Connected", "2
accounts connected", "Connected · your bots there too", "Sign in to use
it", "6 models on this computer", "Session expired, sign in again"). A
connected provider carries no button: signing out, disconnecting,
removing and turning off are on its page. The one button a row may carry
is the first step of a provider not connected yet (Sign in, Sign in
again, Add key, Turn on), over the row and never overlapping another.
"Add a provider" is the list's last row, drawn as a row. No second line,
no tool name, address or identifier on the first level. What the
organization pays for and a provider the admin turned off are hidden (they
still apply). The rows come from the stores as they are
(`src/lib/provider-rows.ts`, pure, tested in `provider-rows.test.ts`;
`useProviderList.ts`). Empty: one sentence and the Add button.

"Add a provider" is one list in two columns with a search: Sign in with
your account, Paste a key, Something else (Another server, Another server
for pi, This computer). A provider already connected is not in it. Pick,
then one step: a sign-in opens the provider's page on that account (its
sign-in card); a key is one field; Another server
is Name, Address, Key (optional), and on a solo server its Advanced holds
the server's own address and an Azure resource. That is the only way to
add a server.

A click on a row opens the provider's page, a settings sub-page
("Providers > OpenAI", `ProviderPage.tsx`, page id `providers.provider:<id>`),
in sections, each absent when it has nothing to show (#4376): Accounts (the
sign-ins only; each account is named, the person renames it in place, a
click on the name or its pencil, type, Enter: on a solo server the
engine's own name, `PATCH /api/instances/:id`, on an organization server
the person's own name for it, `PUT /api/me/engines/:id/name`, kept in
`account-names.json` and read by `instancesForViewer` and
`engineNameForPerson`, so the model menu and a bot's settings say it too;
its sign-in address and state under the name, one button, Sign in or Sign
out, opening the sign-in in place and keeping it mounted so sign-in
polling survives; Add another account at the end), Server (a server added
by address, its Remove), API key (its own section, never a row of
Accounts: whether a key is saved and its last four characters, Add,
Replace, Remove with its confirm; on a signed-in provider with no key yet,
the vendor's key as the second way to pay: the person's own key, or the
server's key row on a solo server), Your bots there (the xAI provider),
Runs with (absent until the engine choice exists, #4329 lot 5), Models
(the count line unfolds in place into one switch per model, a search from
12, the same switches and state as Active models, `useModelSwitches`), and
Advanced, folded each time the page opens. Advanced holds everything else:
who pays and where the key lives, voice and images, the key in the
organization console, a server's address and Edit, model list problems,
the account part of a connected account whose line has no button (check,
manage, Remove of a second Claude account), Copy the identifier, and once
per tool its update notice, its connectors sentence and its "CLI path and
updates" fold. This computer's
page holds its models settings; a pi server's page its models, Test, Edit
and Remove. Old card links (an engine's Advanced, this computer's models)
open the page that holds them now (`providerCardTarget` in
`src/lib/settings-sections.ts`). Other services (web search, memes, image
generation) and the page's own Advanced (cloud agent keys, claude.ai
connectors, the bots link) stay under the list. `GET /api/me/engines` says
where a person's own key lives (`keyWhere`: `perspicax` or `server`). Sign-in
and key links (`engines.keys`, `connections`, "Add in Providers") open
Providers (`CARD_HOME`, `MERGED` in `src/lib/settings-sections.ts`).

## Providers the admin turns off are off for everyone (2026-10-30)

Lot 0 of "Providers, models and voice" (the maintainer's decisions). What an
admin turns off in Perspicax (`allowedEngines`) is off for everyone, the
admin included, whoever pays: the #1098 exception (an engine outside the
list on the person's own subscription or key) now needs the organization
setting `ownAccountsOutsideList` (off by default; `GET/POST settings`,
Perspicax Model providers card, `cfg.organization`, reaches the app in its
config). With it on, such an engine is offered to a person whose own
account pays (`shared/offered-engines.ts` `engineOffer`, `ownAccountOnly`;
server `orgOfferedEngines`, `orgEngineAllowRefusal`, `orgEngineTurnRefusal`,
`applyOrgEngineAllowList`, `orgOwnAccountsOutsideList`) and the picker and
Settings > Models say "Allowed through your own account". Auto never picks
outside the list (`autoEnginesFor`). The admin is held to their own person
sheet for the organization's key (`serverEngineAllowedFor`: only the
server's own operator is exempt). An expired sign-in (#1533 / #1759 marker) no
longer pays: `resolveEngineAccess` skips it (`subscriptionExpired`) to the
person's key, then the organization's, else `no_access` `sign_in_expired`;
`GET /api/me/engines` answers `myTurns: "expired"`, never Ready
(`myTurnsReady`, shared/org-engine-readiness.ts), counted under Needs
setup. `#1759`: `signInExpiredCard` / `subscriptionSignInRefused`
(`server/engines/engine-access.ts`) also match Codex (`codexSignInRefused`,
`CODEX_SIGN_IN_EXPIRED`) and Grok ACP (`invalid_credentials`,
`inactive_subscription`) so the chat shows Reconnect and
`PrincipalEngineLogins.markExpired` sets Reconnexion requise, not a healthy
Connected. Tests: `server/engines/engine-access.test.ts`.
 The picker says "This choice applies to every thread of this bot."
(`data-model-scope`), lists an OpenAI-compatible server's own `/models`
rows on an organization server, and the person's computer models are
grafted only on engines that can run them (`desktopLocalModels.overlay`).
Named OpenAI-compatible servers: Settings > Models > Keys, "Add an
OpenAI-compatible server" (`OpenAiCompatServers`), each an engine
`compat-<id>` on its own key (`server/openai-compat-servers.ts`,
`openaiCompatServers` in config.json, `SAGAX_COMPAT_SERVER_API_KEY`),
`POST/PATCH/DELETE /api/instances/openai-compat-servers[/id]`
(`server/routes/openai-compat-servers.ts`). On an organization server
(#2054) a member adds, edits and removes their own (`ownerPrincipalId`);
a server with no owner is org-wide and an organization admin's only to
change; members never see each other's. Tests: `shared/offered-engines.test.ts`,
`shared/org-engine-readiness.test.ts`, `server/engines/engine-credentials.test.ts`,
`server/openai-compat-servers.test.ts`, `server/desktop/desktop-local-models.test.ts`,
`src/lib/model-payers.test.ts`, `ModelPicker.interaction.test.ts`, C5 in
`server/org/org-admin-console.e2e.test.ts`.

## Azure AI Foundry / Azure OpenAI (2026-10-30)

The OpenAI-compatible connection (`openaiCompat`) treats an Azure resource
URL (`*.openai.azure.com`, `*.services.ai.azure.com`,
`*.cognitiveservices.azure.com`, whatever path was pasted) as Azure
(`shared/azure-openai.ts`, `server/drivers/openai-compat.ts`): the engine
calls `{resource}/openai/v1` with the `api-key` header (`authHeaders` in
openai-chat.ts), its list is the resource's deployments (GET
`/openai/deployments?api-version=2022-12-01`, never `/openai/v1/models`,
which is the region's catalog of hundreds of undeployed models), each
deployment labelled by its name and kept unless the model under it is no
conversation model (embeddings, speech, images); #1688's gpt-4+/o-series
list is not applied to deployment names. Deployment rows are not `custom`,
so an organization server offers them (ModelPicker hides a server's custom
rows) and Auto can pick them. /responses is tried for a deployment of an
OpenAI model, chat completions otherwise. A list that fails sets
`models.issue` (`key-refused`, `bad-url`, `unreachable`, `azure-bad-url`,
`azure-no-deployments`), said in plain words in the picker
(`model.listIssue.*`) with a field to type a deployment by hand
(`openaiCompat.model`, `OpenAiCompatModel`). Settings has an "Azure AI
Foundry / Azure OpenAI" key row (`azureFoundry`, the same connection) and
the key test lists deployments. Tests: `server/drivers/openai-compat-azure.test.ts`.

## A usage limit is transparent (2026-10-29)

When a model or engine reaches its usage limit (or runs out of credits, or
hits a rate limit) the person sees nothing: the same turn goes on at once on
a model that works. Accounts of the same provider are a silent pool (#2192):
Sagax rotates to the next account (by the person's account strategy, #5014)
before trying another provider, and before the turn the strategy picks the
account (above). On Auto, `limit-failover-host.ts` (`failed`,
`auto`) skips the limited model until its reset (`autoRefuse`, and
`autoExcluded` for an engine-wide limit) and sends the message again; Auto
picks the next model. A chosen model moves to a backup as before. Either way
the next engine is told the steps the turn already took (`limitResumeText`,
`renewalPrompt` with `cause: "limit"`) so it never runs them again, the
failure row becomes a hidden `notice:` row, and the words go to the Events
lens (`limitFailoverRow`, a `runtime.notice`). An empty reply right after a
limit or provider error retries once on the next pool member
(`emptyReplyRetry`). Only when every account of every allowed engine is
spent does the chat say when it comes back (`waiting` / `exhausted`).
Stored `recovery:` switch rows are hidden too (`isHiddenStatusActivity`).
Test: `server/auto-limit-continue.e2e.test.ts` (fake CLI
`FAKE_CLAUDE_LIMIT_MID_TURN_FILE`), `server/usage/limit-failover-host.test.ts`
(account rotation).

## Both chat APIs read whole stream events

The chat completions reader and the Responses reader
(`server/drivers/openai-chat-completion.ts`) take a provider's stream through
`SseFrames` (`server/drivers/sse-frames.ts`), one event at a time, never one
line at a time: an event's `data:` lines are joined with newlines, and a line
may end with LF, CRLF or a lone CR. A JSON value sent over several `data:`
lines used to be a malformed frame (chat completions: "provider stream
contained a malformed completion frame"; Responses: "a malformed response
event"), and a stream of lone CRs was never read. A server that ends each
`data:` line with one newline and never sends a blank line still reads line
by line: an event ends as soon as its joined data is a whole JSON value or
`[DONE]`. What a closed stream leaves unfinished keeps its rule: only the
last piece may be incomplete, and a plain JSON body answered to a stream
request is still read as an error body. An `error:` line is not read by these
readers, as before. Tests: `server/drivers/sse-frames.test.ts`,
`server/drivers/openai-chat-sse-events.test.ts`.

## OpenAI's API runs on /v1/responses (2026-10-29)

The OpenAI instance (`openai-compat` with `catalog: "openai"`) sends a bot's
turns to `/v1/responses` (`server/drivers/openai-responses.ts`): function
tools, `reasoning.effort` for reasoning models only, stateless history
(`store: false`) with the encrypted reasoning echoed after a tool round.
`/chat/completions` stays the path for a model `/responses` does not serve,
and never carries `reasoning_effort`. The picker lists only conversation
models (`isOpenAIChatModel`, an allow list by family): audio, realtime,
speech, image, embedding, moderation and completion models never appear and
Auto never picks them. A model the provider refuses (`refusesModel`) leaves
the catalog (`DATA_DIR/refused-models.json`, durable across restarts, #1696)
and the same turn goes on at once on another model of that engine, with no
row in the chat (`session.model-fallback`, a `runtime.notice`). When no model
of that engine remains, the host moves the same turn to another engine the
person has (`limit-failover-host.ts`, `isEngineExhaustedRefusal`), as a usage
limit does (#1668); only when nothing else can answer does the turn end in
plain words (`noModelLeftMessage`). Tests:
`server/drivers/openai-responses.test.ts`, `server/models/refused-models.test.ts`,
`server/usage/limit-failover-host.test.ts`.

## Reasoning effort per turn (2026-11-22)

One function, `effortForTurn` (`server/turns/turn-effort.ts`), sets the
effort of a turn. A call turn of a bot whose effort nobody chose runs at
the lowest level the engine offers, "low" where it exists; an effort the
person chose stays on a call. A Grok HTTP background one-shot (a helper
or a permission review) runs at that lowest level, and a bot already set
below it keeps its own level; there, Codex with no saved effort stays
unset, so the next turn of its thread does not inherit that level.
A chat, the warm that prepares that chat, and a routine run use the saved
effort (a routine's own level wins). Grok's HTTP API is included: a chat,
warm or routine that saved nothing runs at high, that API's own default,
and the chat-completions body carries `reasoning_effort` for a model that
takes one (grok-4.5 stops at high; grok-4.6 and later take xhigh; an older
model sends no field). Other engines leave an unset chat effort unset.

Under plain Auto with no level pinned on the bot, the effort follows the
work turn by turn, as the model does (#5658, `effortForWork` in
`server/models/model-mode.ts`): low for a quick request, high for coding and
reasoning, medium otherwise, among the levels the picked model takes. That
is the saved effort of the turn, so it stands in for the defaults above. A
continuation keeps the level of the turn it continues, a live call keeps the
call's level, and a model of the person's own that announces no level gets
none. A pinned level and the levels of Fast, Expert and Heavy are unchanged.
A live Claude Code process takes the new level without a relaunch
(`apply_flag_settings`, beside `set_model`; `liveChange` in
`server/drivers/spawn-contract.ts`). Max, Ultracode and a CLI that refuses
start a new process. Grok Build gets no automatic level: its level is a
launch argument, so one that changed by turn would relaunch it each time.
Tests: `server/turns/turn-effort.test.ts`, `server/drivers/grok.test.ts`.

## A refused run goes on elsewhere, and says who refused (2026-11-02)

A routine run, a webhook run or a proactive wake whose turn a limit refused
never fails as "This bot's engine reached its usage limit" any more (a
Primary Bot relayed that as the bot being down while its own engine was
answering: the wake had run on its fast model, #1694, on another engine,
and the failover skipped it because the turn's model was not the thread's).
Before the run fails, `RoutineManager` asks the limit failover
(`usageLimit`, wired to `limitFailover.routineLimit`,
`server/usage/limit-failover-host.ts`), which reads the turn it saw dispatched:
the engine and model that really refused, the reset (said or estimated) and
who takes the run over: the conversation's own model when only a fast
detour refused, else a backup as for a person's message (`pickLimitBackup`
on `candidatesNow`), else Auto's next pick. The run then starts again at
once in its own thread, the same run with the same webhook event
(`takeOver`, `server/routines/routine-recovery.ts`: queued, `limitTakeover` the model
of its next start, at most `ROUTINE_LIMIT_TAKEOVERS` takeovers by another
engine, `engineTakeovers`: the one retry on the conversation's own model
after only its engine's quick model refused, `limitModelRetry`, does not
count), with no failure, notification or incident; `startTurn`
(`server/turns/start-turn-prepare-validate.ts`) moves its thread there and
skips the wake's fast pick (`limitFailover.takeOver`), and
`server/turns/start-turn-prompt.ts` notes a turn on a fast pick as a detour
(`LimitDispatch.detour`). The return is always recorded, at the
reset of the limit that moved it (`limitTakeoverUntil`) or a later hold:
a model-only refusal never leaves a conversation on the backup, the
person's own chat included (a wait's follow-up runs there). A run that
starts once that limit is over (it waited past the reset, its conversation
busy) moves nothing: never to the backup and straight back, two switches
that would replay its engine session. The engine's error row becomes the hidden
switch notice, and the run's status reads "Continued on another model
after a limit", never "Ran after the usage limit reset"
(`routines.retried.limitSwitched`). A quick model Sagax picked is not the
conversation's (`LimitDispatch.detour`, `RoutineUsageLimit.detour`,
`LimitFailoverLine.detour`): its lines say Sagax skips it for quick turns
until it resets, never that the run goes back to it nor to choose another
engine for the bot. A call turn on such a model goes again at once when a
limit refuses it (`turnFailed`, `detourFailed`), its conversation
untouched and no incident filed. A fast model Sagax picked on the
conversation's own engine (`LimitDispatch.detour`) holds only that model for
the payer (`refuseModel`, Auto's refusal memory), never the whole engine,
unless that engine's plan is spent. So does a refusal bound to one model
(Claude's `limitScope` "model": its extra-usage credits, its family's weekly
window) of any quick model Sagax picked, on any engine: nothing engine-wide,
but the next wake's or call's quick pick skips that model until the reset, as
the lines say, instead of picking it again (a call's message used to go back
onto it up to `MAX_RESENDS` times). An Auto conversation's call turn included
(`quickPicked`): its quick pick runs in place of Auto's own, so Auto's refusal
memory never sees it, even when it is the model Auto falls back to (Auto sent
the message again onto it up to six times). A takeover is not the run's one
automatic retry: its start carries the limit's note (`retried`) with
`takeoverRetried`, so a stall or an empty response on the engine that took
the run over, or a wait for a reset after it, still gets that retry
(`usedRetry`, `server/routines/routine-recovery.ts`); a restart's resume uses it.
When the engine that refused was itself standing in for the run's
conversation's own model (an earlier takeover, `homeOf`), the verdict names
that model's engine and its own reset (`RoutineUsageLimit.home`): the run
goes on elsewhere and back there at that reset, never to the backup that
refused; it goes back at once when that limit is over (`backHome`, even past
the two takeovers: it is no other engine; `takeOver` then ends the takeover
with no second line); with no taker it waits for the earlier real reset
under 12 h of the two (the bot's own engine on a tie, its next start naming
no takeover model, so `beforeTurn` brings the conversation back), else
fails with the bot's own engine and its reset. Sibling accounts of the same
provider are tried first (#2192, `pickLimitBackup`, `outOf` /
`autoExcluded`): a chat backup, `beforeTurn` and a run's takeover agree, and
the conversation's own engine is never a backup for its own refused model.
With no taker the words say why (`noTaker`: no other engine this person may
use, the two moves already made, or switching off with
`SAGAX_LIMIT_FAILOVER=0`); they advise choosing another engine for the bot
only when switching is off. A failed run's own error is those words (its
row, any tool reading runs); the engine's raw words stay in its thread.
Every line names the engine (its model on a detour) and gives the real
reset or says the engine gave none, in English or Quebec French ("2 nov. à
15 h 16") by the person's language and zone
(`server/routines/routine-limit-words.ts`); a rate limit is called one. The
thread's notice names a backup standing in (`LimitFailoverLine.home`,
`limitFailover.switchedStandIn`) and a return after its refusal
(`back` with `refused`, `limitFailover.backAfterLimit`); a person's message
(and a run left to `turnFailed`) says the same when that backup is refused,
or known to be held before the next turn (`beforeTurn`): the switch names
the backup at its limit and the engine it stood in for, never that engine
as the one that refused, and goes back there at that engine's own reset;
with nothing else to take it, the wait names both and the engine it waits
for (`waiting` or `waitingRoutine` with `home`,
`limitFailover.waitingStandIn`, `limitFailover.waitingRoutineStandIn`), the
bot owner's limit included (`limitFailover.ownerSwitchedStandIn`,
`limitFailover.ownerWaitingStandIn`). When the backup picked then is the
conversation's own engine (its hold ended before its return was due: within
the minute after its reset, or a turn on it worked since), the conversation
goes back to its own model at once, as a run does (`backHome`): its row is
forgotten and the line is `back` with `refused`, never "continuing on
Claude, back on Claude when it resets". A limit bound only to its own model
held nothing on that engine (`LimitFailover.modelOnly`, kept across a second
move): that engine is no backup until the row's reset (`ownModelHolds`, as
`routineBackup`), even when a turn on another of its models works.
Incidents and notification titles say "proactive wake" or "webhook run",
failed or waiting (`routineRunTitle`, `server/notify.ts`), never "scheduled
routine".

What Sagax holds is per payer and per engine, and as accurate as it knows.
Only a refusal Sagax saw holds an engine for a backup (chat, `beforeTurn`)
and a run's takeover. A plan window the person's own
usage report showed spent (J4, `GET /api/plan-usage` through
`announcePlanThresholds`, `spentPlanUntil`, read as `planLimitUntil`) is a
hint, since a report can be wrong: it never reads as spent while the row
shows extra usage or credit left (Claude's "Extra Usage", a "Credits"
line), it keeps Sagax's own picks off that engine until a turn on it works
again (`planWorked`, from `turnSucceeded`): the quick pick (a wake's or a
call's fast model, `autoExcluded(..., "quick")`), and since M-20261126-101
(#5403) Auto's and every mode's pick and the menu's preview
(`autoExcluded(..., "report")`, see `docs/model-modes.md`). While such an
entry is live the payer's limit clock reads the report again every 5 minutes
by itself (`server/usage/plan-report-watch.ts`), so it never waits for an app. A real refusal there that names no
reset is still held for the one-hour estimate, marked as one, and the engine
tried again after it, never until that window's reset: a top-up shows only in
a later report, which clears the hint and never a hold, so such a hold kept
the person's own conversation off that engine for days. A person's chosen
engine is still moved only after a real refusal. The engines' report
(`/api/limit-resets`) notes a refusal only when it holds the
whole engine (`refusalHoldsEngine`): never one bound to one model (its
extra-usage credits, its own weekly window), nor a fast model Sagax picked
on the conversation's own engine. A hold, and a takeover's return
(`LimitFailover.estimated`, `RoutineRun.limitTakeoverEstimated`), remember
when their time is only Sagax's estimate (`LimitFailoverStore.block` with
`estimated`, `holdOf`), and every switch or wait line then says the engine
gave no reset time instead of passing the estimate off as one
(`LimitFailoverLine.estimated`, `limitFailover.*NoReset`). A conversation a
backup standing in for its engine moved on goes back at its own engine's
reset, never at the later reset of that backup. Tests:
`server/usage/limit-failover-runs.test.ts`, `server/usage/limit-failover-runs.e2e.test.ts`
(a pinned bot's wake stays on its own engine, and a wake nothing could take with
its notification and incident, end to end),
`server/routines/routine-limit-words.test.ts`, `server/usage/limit-failover-host.test.ts`,
`server/routines/routine-recovery.test.ts`, `server/notify.test.ts`,
`server/peers/incidents.test.ts`, `server/usage/plan-usage.test.ts`,
`src/lib/limit-failover.test.ts`, `src/lib/routine-display.test.ts`.

## Auto picks the person's own turn by its words (2026-10-29)

A bot on Auto classifies the person's own message like a worker's task
(`classifyTask`) and runs it on the tier the words ask for
(`ORCHESTRATION_TIER`, server/models/model-auto.ts): a quick question on the fast
tier (the bot's fast model when set, else the engine's own, Haiku on Claude
Code), an image on a model that reads images, a long document or a big
paste on the largest context; reasoning, coding, tool-heavy and general work
stay on the strongest model. A refusal climbs the chain toward the strongest
model, never down. A turn that lands on another model than the thread's
last pick gets one activity line (`explainPick`, "Auto: ... for this quick
question, ..."); the chip and the picker's Auto row say it on the first turn
(`model.auto.why.quickTier|vision|long`). A pin always wins. Tests:
`server/models/model-auto.test.ts` ("the person's own turn runs on the tier its
words ask for").

## The decision model reads the kind of request for Auto (#8129, D-20261215-035)

The decision model's second job, `taskClass` (`server/decider/task-class.ts`,
`docs/decision-model.md`), says which class a request to a bot on Auto is,
in place of the keyword scores of `classifyTask`. The keywords stay: they are
the fallback for every failure (master switch off, job off, no key, the
1.5 s budget spent, an error, a class that was never offered).

- `classifyTask` stays synchronous. It takes the reading as
  `TaskInput.decidedClass` and uses it after its two measured classes and
  before the keyword scores: an attached image is still `vision` (with
  `pictures`) and a very large request still `large-context`, whatever was
  read. A reading with no threshold: an answer in time is followed
  (D-20261215-052).
- The question is asked by the asynchronous callers, before the pick, through
  `autoPickForTurn.readTaskClass` (`server/index-leaves/autoPickForTurn.ts`):
  `server/turns/start-turn-prepare-validate.ts` (a person's turn, a peer hop, a
  routine run) and `server/turns/group-member-turn.ts` (a room member's goal
  or handed-out work, before the prepare phase, which keeps no wait of its
  own). They pass the class back as `autoPickForTurn({ taskClass })`.
- `readTaskClass` returns nothing synchronously when no question goes out,
  so such a turn gains no wait: the decider or the job off, a pinned model,
  a mode the person chose for their own turn, a message the bot's photo
  model answers, a class that is a fact, no words, a request plain Auto
  hands to Heavy (`heavyWorthy`). The callers ask nothing
  for a continuation (it keeps `task.autoModel`) nor on a live call (the
  call keeps one model and a spoken line never waits).
- The synchronous callers keep the keywords: the preview of the next turn
  (`server/routes/bots-mutate-small.ts`), a routine's readiness check
  (`routineReadinessBot` in `server/index.ts`) and a call's line reading
  (`callLineReading`, `server/voice/voice-call-auto-model.ts`).
- The state sent is the request's words (attachment tags out, 8,000
  characters at most) and the bot's title. The decider log gets one row per
  call under the seam `taskClass`, without the words.
- A pick whose class was read carries `AutoPick.classifiedBy: "decider"`,
  kept on the task's record (`AutoModelRecord.classifiedBy`). `explainPick`
  adds one sentence to the existing activity line, and the renderer says it
  in the person's language where it draws the line itself
  (`withDecisionModelNote` in `src/lib/auto-model.ts`: the worker's activity
  row and the sentence of the Auto row, `model.auto.byDecisionModel`);
  `classifyTask` names the signal `decision model`. No new surface.
- Settings: the job's own switch under the room job
  (`src/components/DecisionModelSettings.tsx`, `decider.jobs.taskClass`; the
  iPad's card in `ios/App/Desktop/DesktopSettingsSections.swift`). Off by
  default (D-20261216-002): `deciderJobOn` reads this job as on only once
  `decider.jobs.taskClass` is stored as `true`, while the room job absent
  still reads as on; saving a key switches only the room job on. Cloud Pro's
  relay does not take this seam (`server/decider/relay.ts`): it runs with
  the person's own key, and with the included decisions only
  `describeDecider` leaves `jobs.taskClass` out, so neither screen draws the
  row (D-20261216-003). The desktop and web card is shown again on the
  models sub-page (`src/components/settings/settings-sub-pages.tsx`,
  D-20261216-004), so the switch is reachable there and on the iPad.

Tests: `server/decider/task-class.test.ts`, `server/models/model-auto.test.ts`
("a class the decision model read"),
`server/index-leaves/autoPickForTurn.task-class.test.ts`,
`server/turns/start-turn-prepare-validate.task-class.test.ts`,
`server/turns/group-member-turn.task-class.test.ts`,
`src/components/DecisionModelSettings.test.ts`, `src/lib/auto-model.test.ts`.

## A local decision model is a source of the decision model (#8129, D-20261215-039, D-20261215-050)

A fifth announced use, `decision`, joins chat, images, speech and
transcription: its capability on `/v1/models` is `systemone`
(`LOCAL_MODEL_CAPABILITIES` in `shared/local-model-engines.ts`, mirrored in
`electron/local-models.mjs`; `server/desktop/desktop-local-models.test.ts`
holds the two equal). It is the last entry of `USES` in
`shared/provider-catalog.ts` and no vendor's: only a declared server or this
computer announces it, through the one provider list (M-20261130-015).

- Transport: `/systemone` is a carried media path like the image and voice
  paths (`LOCAL_MEDIA_PATHS` on the desktop, `LOCAL_MEDIA_HTTP_PATHS` in
  `server/desktop/desktop-bridge.ts`, `CARRY` in
  `server/desktop/desktop-local-models.ts`). The proxy reads the use a path
  serves from `mediaUseOfPath` (`server/desktop/local-model-catalog.ts`) and
  forwards a request only to a model published for that use.
  `ProviderInstance.mediaEndpoint` takes any announced use.
- Sources: `createMediaSourcesFor` (`server/media/provider-sources.ts`)
  resolves them as it does images and voice. Two options are new:
  `everyModel` (one source per announced model, not the first only) and
  `installation` (asked for nobody in particular). Its `announced` is the
  synchronous core; the returned function adds the speech servers that need a
  network read. `server/index-leaves/imageProviders.ts` registers the
  decision model's resolver (`setDeciderLocalSources`,
  `server/decider/sources.ts`): on a solo installation the declared servers,
  this computer's and those of a computer another person shares with the
  owner; on an organization server its own servers only, under
  the same grant as its images and voice (`forPerson`), never a member's
  computer or own server.
- Backend: `server/decider/local.ts` posts to `<api>/systemone` through
  `askSystemOne` of `server/decider/jev.ts`, so the request builder and the
  strict validator are Jev's own; the request names the announced model.
  `DeciderProvider` is `"jev" | "local"`. `decider.provider: "local"` with
  `decider.source` (`id`, `model`, and `endpoint` for a computer's server)
  picks it; the address and the key are resolved on every call and never
  stored. Every computer's source has the provider id `computer`, so
  `endpoint` names the announcing server: the proxy's host id
  (`injectHostId`, carried by `mediaEndpoints` as `hostId`), never an address.
  `deciderSourcesFrom` (`server/decider/announced-sources.ts`) keeps one row
  per server when two proxy routes reach it, the server's own route first;
  `chosenLocalSource` compares the three fields, so a server that is gone is
  never replaced by another that announces the same model name. The grant
  kept is the chosen source's only (`keepDeciderSourceKey`). This computer's key is a grant of
  the local model proxy, read when a decision is made and kept between
  decisions (`deciderSourceKey`), issued again once refused.
- Fail open: a chosen source that is no longer announced makes
  `deciderAccount` null, so `deciderReady` is false and no call goes out; a
  Jev key or Cloud Pro's included token never stands in for it. The budget
  stays `DEFAULT_DECIDER_TIMEOUT_MS` (1.5 s, D-20261215-041) and the log row
  carries `provider: "local"`.
- Settings: `describeDecider` reports `provider`, `sources` (model and
  announcing server, never an address or a key; absent while none is
  announced and Jev is the source) and the chosen `source`. The card
  (`src/components/DecisionModelSettings.tsx`) draws the Source row with the
  voice settings' `PillSelect` only then; on a local source the key, Clear
  and the typesafe.ai link give way to a Test beside the menu. The iPad's
  card follows (`ios/App/Desktop/DesktopSettingsSections.swift`,
  `DesktopSettingsConfig.Decider.listedSources`). `deciderSavePatch` refuses
  a source that is not announced now and flips no switch; the Auto sorting
  job stays off until switched on whatever the source (D-20261216-002).

Tests: `server/decider/local-source.test.ts`,
`server/media/provider-sources.test.ts` ("a source for the whole
installation"), `shared/provider-catalog.test.ts` ("a decision model is a
use"), `server/desktop/desktop-local-models.test.ts` ("carries a decision
model's questions"), `electron/local-models.node-test.mjs`,
`src/components/DecisionModelSettings.test.ts` ("the source of the
decisions").

## A bot's photo model (D-20261212-017)

A bot's owner may choose the model that reads the photos a message carries
and writes that turn's answer (`WireBot.imageModelSelection`, an engine and
a model; absent: the bot's own model; D-20261212-048). The turn that answers
such a message runs on it, and only that turn: the conversation keeps the
model its owner picked, and every message with no picture runs as before.

Where it is set: Bot > Model, the "Photo model" row under the bot's model
(`PhotoModelRow` in `src/components/bot-settings/ModelSection.tsx`). It is the
bot's own model menu in its pick-only form (`ModelPicker` `choose`), over the
engines that announce pictures (`capabilities.images`). A model the server
has marked as not reading pictures is left out; a model the server says
nothing about stays, a model of the person's computer included. Its first
row puts the bot's own model back. A chosen model no engine offers now stays
named and says the bot's own model reads meanwhile. `sagax_settings` writes it as `bot.photoModel`. PATCH
`/api/bots/:id` `imageModelSelection` goes through the same check as the
bot's model (`checkedModelSelection`, then `checkedPhotoModel` in
`server/bots/photo-model.ts`): an engine this server does not have, one
that takes no pictures, or a model known not to read them is refused, null
clears it, and the model the bot already writes with keeps none. A member sets it on their own bot with no
permission key (`MEMBER_BOT_FIELDS`). An engine that is retired or an account
that leaves clears it (`server/store.ts`), and a bot package does not carry it.

How a turn takes it (`pickPhotoModel`, `server/models/model-auto.ts`): the
pictures counted are those of the message the turn answers
(`extractTurnImages`; a card's continuation answers the person's last
message, a warm-up and a compaction answer none). On Auto and under Fast,
Expert or Heavy the photo model is the turn's pick before the mode or the
words decide (`autoPickForTurn`'s `photos`), with Auto's own vision chain
behind it. The effort the person chose under Auto stays on that pick when
the photo model's engine accepts it, including when that engine is not the
bot's own. On a model the owner picked it is a detour of that turn
(`autoPickForTurn.photoDetour`, `state.photoPick`, the same
`LimitDispatch.detour` as a wake's fast model): a usage limit that refuses it
is the photo model's own, never the conversation's. The
engines it may land on are those Auto may move a turn to (`autoEnginesFor`):
the organization's and the person's rules, the approval level and the
workspace the other engine must keep, never an engine at its limit. A row the
catalogue never ranks counts, since the owner picked it by hand
(D-20261119-027). A row known not to read pictures is not used: the turn
runs as if none was set. While the photo model cannot run, the turn runs as
if none was set and the choice is kept. Each turn it takes says who answered,
in one line (`explainPick`, reason `photos`; in the person's language through
`photoModelLine`). A room member's turn does not run it yet, and the phone
and tablet settings do not show the row.

One test decides whether a model reads a picture (`shared/picture-read.ts`).
The engine must take pictures; then the model's row decides
(`modelReadsPictures`): a pictures flag the row announces wins, a row that
announces none follows the catalogue, and stays when the catalogue says
nothing. A model the engine does not list has no row, so its engine's answer
stands, except for a photo model, which must be listed and on an engine that
is up. `engineModelReadsPictures` asks that for one model,
`mainModelReadsPictures` for a bot's own model, `photoChoiceReadsPictures`
for its photo model, and `conversationAcceptsPicture` for a conversation
(its own model, or its photo model).

Three things decide which model that test is asked of, the same way in
every place:
- the thread. A conversation is judged on the model its thread runs on,
  which may be pinned apart from the bot's (`threadConversation`; the
  composer and the durable queue through `currentTaskBot`, a screen capture
  for the thread it lands in), never on the bot's default alone;
- the owner's list. The server reads a bot's rows from the list its owner is
  authorized to see (`instanceModelsForViewer`: the engine's rows, then that
  person's model servers and the models of their computer), the list the
  save checks a model against. The save, the published answers and the turn
  read it alike (`pictureSource` in `autoPickForTurn.ts`,
  `ownerPictureEngine`, `withOwnerPhotoRow`), so a model only its owner's
  list holds gets one answer;
- Auto. Under Auto the turn picks the model, so the engine alone never
  decides. A message that carries pictures takes only models that read them,
  on the tier asked, on every tier it falls back to and for the bot's own
  model at the end (`pickTier` with `pictures`). With no reader anywhere the
  turn runs on what it would otherwise take and its sentence says the
  pictures were not read (`noPictureReader`, `explainPick`). The answer
  published for a conversation under Auto is that same chain
  (`autoReadsPictures`) on the rows the turn may take on the bot's own engine
  (`autoRows`, `autoUnranked`: the owner's switches, the workspace's
  assignment, never a row Auto does not pick by itself). It is sent as
  `autoPictures` beside `picturesAccepted`, and the app's own test reads it
  (`mainModelReadsPictures`, its `auto` argument). A side that got no answer
  (an older server) asks the rows it holds for one Auto may pick that reads
  pictures.

Every place goes through it:
- the app: paste, send, drop, the durable queue and a failed send's retry
  (`composerImageTargetsSupport`, `src/lib/failed-send-retry.ts`), a screen
  capture (`src/lib/screen-capture-to-bot.ts`, on the thread it lands in),
  the settings row and the photo menu (`PhotoModelRow`). The list the app holds carries the
  catalogue's answer on each silent row (`withCatalogPictures` in
  `instancesForViewer`), so the app asks no catalogue;
- the server: the turn's photo pick and Auto's vision tier
  (`pickPhotoModel`, `modelForTier`), the save (`checkedPhotoModel`), and the
  answers it publishes for a client that holds no engine list
  (`server/models/picture-engines.ts`): `picturesAccepted` on a bot and on
  each of its threads, with `autoPictures` under Auto (`botPictureAnswers`,
  wired in `botWireViews.ts`), and a room's `memberImageSupport` per member
  bot, on the model it runs on (`roomMemberReadsPictures`). The host has one
  entry for them (`autoPickForTurn.pictures`). Only booleans are sent, never
  whose engine or which model;
- the phone and the tablet: a share and a send read the published answer
  (`PictureSupport`, `ios/Sources/CompanionCore/PictureSupport.swift` and
  `android/core/.../PictureSupport.kt`); the engine's own flag stands in only
  for an older computer that publishes none.
How a picture travels is another matter and is not this test: a driver
hands a picture over natively or as a note by its own table (`imageInput`),
and a running turn takes one only on an engine that steers pictures
(`steerImages`).
`shared/picture-read.test.ts` walks that list of places, and fails when any
other file reads an engine's pictures flag or the catalogue's vision fact.
`shared/picture-read.fixtures.ts` generates every combination of engine, row,
catalogue, Auto (alone, or with a row the catalogue ranks that reads
pictures) and photo model (3,528) with the expected answers written by
hand; `shared/picture-read.test.ts`, `server/models/picture-places.test.ts`
and `src/lib/failed-send-retry.photos.test.ts` check each place against them.
Tests:
`server/models/model-auto.photos.test.ts`,
`server/index-leaves/autoPickForTurn.photos.test.ts`,
`server/index-leaves/autoEnginesFor.photos.test.ts`,
`server/turns/start-turn-prepare-validate.photos.test.ts`,
`server/bots/photo-model.test.ts`,
`src/components/bot-settings/ModelSection.photos.dom.test.ts`,
`src/components/ModelPicker.tsx-parts/buildSections.photoModels.test.ts`,
`src/lib/auto-model.photos.test.ts`,
`src/lib/failed-send-retry.photos.test.ts`,
`ios/Tests/CompanionCoreTests/PictureSupportTests.swift`. Gallery:
`src/gallery/bot-photo-model.html` (`scripts/capture/bot-photo-model.mjs`).

## Run a part on another engine: run_with_engine (2026-10-28)

A bot may run one part of its work on another engine or model and get the
result back in the same turn (`run_with_engine`, server/run-with-engine.ts,
route `POST /api/internal/run-with-engine`). The part is the same bot, in a
fresh thread, for the same person: its speaker is the source turn's
(`peerSpeaker`), so the person's own sign-ins, keys and routine lineage
apply, and the thread keeps the bot's approval level and rules (a Custom
grant becomes Ask on another engine). It is not a road to a connector: a
bot reaches every connector of the person from its own turn
(`call_connector`, see "Connectors" below), and the same engine, model and
sign-in is never a relay (#3356). The engines offered are the
ones the payer may run here (`relayEnginesFor`): the organization's engine
list and the person's own credentials are the only limit. Not in a room, not
one hop away (`PEER_HOP_ABSENT_TOOLS`). A part still running after
`SAGAX_RUN_WITH_ENGINE_WAIT_MS` (5 min) is delivered later like a delegation.
A routine's verification step is one caller that waits on such a part: it
waits for the usage-limit failover turn, and is told which engine ran it.

Same day, the connection card: `open_connector_setup` opens the person's
own Grok or Claude account even when the bot's engine brings none
(`ownAccounts`), honors `via`, and reads the conversation's engine, not the
bot's default. A refusal tells the bot not to offer the card again. A part's
successful connector call proves the card of the conversation it came from.

## Grok's own connectors reach the person's Grok turn (2026-10-28)

Grok's grok.com connectors (Outlook, Microsoft Teams, Gmail, SharePoint)
are managed gateway connectors (`managed_gateway:`). Sagax forced
`GROK_MANAGED_MCP_GATEWAY_TOOLS_ENABLED=false` on every turn, so a person's
own Grok turn had none of them although Connections lists them. It is now
`true` on the person's own Grok sign-in on an organization turn without a
tool selection, and `false` everywhere else (`grokCloudConnectorEnv`). A
gateway call is a `use_tool` call to a server Sagax did not mount, so it
keeps its card below Full access (connector-ask.ts).

## Grok's gateway connectors are read by tool name (2026-10-28)

Measured on grok 1.0.46 and 1.0.70: with the gateway on, `_x.ai/mcp/list`
carries the grok.com connectors as ONE server, `managed_gateway:cursor`
(type `managedGateway`), beside `managed_gateway:tasks` (Automations). The
connector is in each tool name, already qualified for `use_tool`, with
`_XX` hex escapes: `cursor__user-Teams-list_5fchats___10`,
`cursor__user-Outlook-send_5fmail___12`,
`cursor__user-Outlook-calendar-create_5fcalendar_5fevent___21`. There is
no `microsoft_teams` or `outlook` server, so Sagax (looking for one) told
a turn that HAD Teams and Outlook "Connectable but not connected yet ...
you have NO tool", and a card never turned Connected.
- `shared/grok-cloud-connectors.ts` `grokGatewayToolConnector` reads the
  connector from a tool name (`decodeGrokGatewayName` for the escapes).
- `grok-tool-catalog.ts`: gateway tools are kept up to 256 characters
  (Grok's catalog keys; the 64 cap is only for function names), grouped by
  connector ("Connected on this xAI account through grok.com: Microsoft
  Teams (n tools, e.g. <exact name>)"), never offered as connectable, never
  shown as `<server>__<tool>`. A catalog with no gateway server at all says
  Grok returned no grok.com connector for this sign-in (one added under
  another xAI account or team workspace is not visible to it).
- What a person's own Grok sign-in brought is kept by its folder
  (`noteGrokAccountReach`, own-account organization turns only). The card
  says Connected on a gateway call to that connector or on a later catalog
  of that person that carries it; `open_connector_setup` posts no card for
  a connector the catalog already carries.
- `connectorWriteKind` decodes the escapes in gateway names and fails
  closed (`other-write`) on an unknown act of a known connector.
- Tests: `server/testing/grok-gateway-mcp-list.json` (the real answer's
  shape, trimmed), the fake CLI's `FAKE_ACP_MCP_LIST_FILE`, `acp.test.ts`,
  `grok-tool-catalog.test.ts`, `connector-setup.test.ts` (shared and route),
  `engine-connectors.test.ts`.

## Two Grok accounts per person, and the connector of another engine (2026-10-29)

A person may keep two grok.com sign-ins on an organization server: a
personal account (`principal_type` User in the CLI's login record) and a
team one (Team). Their grok.com connectors differ (Outlook and Teams on the
personal one, say). A grok process carries ONE sign-in, and its ACP (1.0.70)
has no way to call a gateway tool from outside the model (no `_x.ai/mcp/call`;
only `mcp/list`, `session/*`), so a second process mounted as an MCP server
would be a model prompt per tool call. Chosen instead: a second sign-in slot
reached through the relay.
- Slot: `principals/<id>/grok-2` (principal-engine-logins.ts `LoginSlot`
  "second"; `loginDir`, `signedIn`, `expired`, `start`... take the slot;
  routes `/api/me/engines/<id>/login/*?account=second`; `clearAll` clears
  both). The first slot pays the person's turns as before; the second never
  does on its own. `grokAccountIdentity` reads `principal_type` and `email`
  from `<home>/.grok/auth.json`, nothing else, for that person's own
  Providers page (`accounts` on GET /api/me/engines) and the labels.
- Reach: `probeGrokReach` (grok.ts) is a standalone `grok agent stdio` on
  the sign-in's home with the gateway on, initialize, authenticate
  (cached_token), session/new, `_x.ai/mcp/list` until settled, no prompt;
  about one second for 488 tools. `PrincipalEngineLogins.warmReach` runs it
  on sign-in and when a turn or Providers finds the reach unknown; the
  result is kept by folder (`noteGrokAccountReach`, now with `groups` and
  tool counts), the same key a turn on that sign-in writes. So Providers
  shows what each account brings, and the connector registry lists both
  sign-ins (see "Connectors").
- Which sign-in a turn runs on: `ModelSelection.account` ("second"), set only
  by the server: `turnSlotFor(bot, instance)` feeds `orgEngineInput`
  (`subscriptionSignedIn` on that slot), `orgTurnAccess` (`loginDir` on that
  slot, so `engineHome` is the other folder) and `accountConnectorInput`.
- run_with_engine: `relayEnginesFor` adds the payer's second sign-in as an
  engine of its own, `Grok (personal account)` / `Grok (team account)`
  (`relayAccountLabel`), id `grok#second`; `chooseRelayEngine` takes the
  label, "grok personal", "personal grok account" or the id; the family
  alone ("grok") stays the first sign-in. The part's thread carries
  `account`, so it runs on that folder with that account's gateway.
- open_connector_setup: a connector on either Grok account answers
  "already connected, call it with call_connector" (no card); with no account of the
  person's own at all and a Claude engine that takes a sign-in, the route
  posts the "Connect Claude" card (the #1545 sign_in access card) and tells
  the bot to say so in one sentence, instead of refusing in words.
- UI: Providers > Grok on an organization server draws one row per account
  (EngineConnect.tsx `GrokAccountRows`): what it is, its address,
  Connected or Connect a second Grok account, "Through grok.com: Microsoft
  Teams (36), Outlook (Exchange) (29)", Disconnect per row. MyEngineAccess
  takes `account`.
- Tests: principal-engine-logins, run-with-engine,
  harness-connectors, grok-tool-catalog, routes/connector-setup,
  EngineConnect. Verified on the real grok 1.0.70 with a copy of a personal
  sign-in: 488 gateway tools, Teams 36, Outlook 29, `principal_type` User.

## Grok's managed configs must be asked for (2026-10-30)

A person's Outlook and Teams, active on grok.com, never reached their Grok
turn: the bot said "Grok sees no connector on this turn" and offered connect
cards. Grok fetches the managed MCP configs only when
`GROK_MANAGED_MCPS_ENABLED=true` (`managed_mcps.enabled`, a pinned user
setting xAI now leaves unset); `GROK_MANAGED_MCP_GATEWAY_TOOLS_ENABLED=true`
alone lists no `managed_gateway:` server at all. Measured on grok 1.0.46
(organization server, team account) and 1.0.70 (personal account).
- `grokCloudConnectorEnv` sets both to `true` on the person's own sign-in
  on an organization turn without a tool selection, both `false` elsewhere;
  `probeGrokReach` uses the same values.
- A team account may bring one managed server per connector
  (`managed_gateway:outlook`, `:microsoft_teams`, `:outlook_calendar`)
  whose tool names carry no connector (`outlook__send_message`):
  `grokGatewayServerConnector` reads it from the server, Outlook Calendar
  counts as Outlook. Outward calls keep their card (`connectorWriteKind`
  reads `outlook__send_message`, `microsoft_teams__send_message`,
  `outlook_calendar__create_event` as outward).
- A Grok setup card names the account it goes on (`account` personal or
  team, from the sign-in's `principal_type`).
- Solo turns are unchanged (still off): in `default` mode Grok can call
  those servers with no card.
- Tests: `server/testing/grok-gateway-team-mcp-list.json`, the fake CLI
  (managed servers only with both variables), `acp.test.ts`,
  `grok-tool-catalog.test.ts`, `routes/connector-setup.test.ts`.

## Grok's account connectors on a solo server, with their card (2026-10-30)

The operator's own grok.com connectors (Outlook, Teams, Outlook Calendar)
now load on a solo server too ("Oui, avec carte, si le allow always est
respecté, et si je suis en bypass que ça ne le demande pas.").
- `accountConnectorsForTurn`: on a solo server the machine's Grok sign-in is
  the operator's (`own`), anyone else's turn `foreign`, as for Claude.
  `grokCloudConnectorEnv(toolScope, ownAccount)` no longer needs host tools
  withheld; a tool selection still turns them off.
- Measured on grok 1.0.70 (solo, 2026-10-30): a gateway `use_tool` call asks
  in `default` and `acceptEdits`, and runs unasked in `auto` (its
  classifier). So a turn that loads the connectors (`grokPermissionMode`)
  never runs Grok's `auto` or `bypassPermissions`: Edits keeps
  `acceptEdits`, Ask, Auto and Full run `default`, and `--no-leader` keeps
  the process's own environment. Every connector call reaches Sagax.
- Sagax answers at the bot's level (index.ts request.opened): a read of the
  person's own connector (`accountConnector` on the ask, from the session's
  own catalog; not outward) passes with no card at any level
  (`connector-read`); a write keeps its card at Ask, Edits and Auto, unless
  an Always allow rule covers it; Full access answers it with no card. An
  organization Refuser or Demander d'abord rule and the person's own deny or
  ask rule still come first, Full included. Unknown or unreadable: outward
  (connector-ask.ts), a card below Full.
- A gateway tool whose name is no plain `server__tool`
  (`cursor__user-Outlook-send_5fmail___12`) is named by its use_tool target
  (`mcpTool`), so rules and the outbound reading key on the real tool; and
  Approve for me (`owner-auto`) never answers what the outbound guard holds
  (`ownerVerdictOver`).
- Same on an organization server: Full there used to run Grok in
  `bypassPermissions`, so its connector calls skipped the organization's
  rules; it now asks Sagax, which answers Full with no card.
- Tests: the fake CLI's `gateway-call` mode, `acp.test.ts`,
  `server/grok-account-connectors.e2e.test.ts` (solo and organization: a
  read passes, a send at Ask and Auto shows its card, Always allow is kept,
  Full sends with no card).

## A bot's Grok sees only the MCP servers Sagax mounts (#2747, 2026-11-08)

A Grok bot inherited every MCP connector of the person's own tools: the
`[mcp_servers.*]` of `~/.grok/config.toml`, `~/.claude.json`,
`~/.cursor/mcp.json`, the project `.grok/config.toml` and `.mcp.json`, and
installed plugins' `.mcp.json` (production Perspicax tools on an operator's Mac).
`GROK_CONFIG` overlays cannot remove MCP tables, so each turn runs on an
isolated home (`server/drivers/acp/grok-mcp-isolation.ts`, from
`applyTurnEnv`, solo and organization alike):
- `<DATA_DIR>/engines/grok-isolated/<hash of the real home>/.grok` links every
  entry of the real home (login, `sessions`, caches, skills, trusted folders)
  except `config.toml`, `requirements.toml`, `installed-plugins`, `plugins`,
  `marketplace-cache` and the MCP credentials. `sessions` is made in the real
  home first, so a resume finds the session either way.
- `config.toml` is the real one without any `mcp_servers`, `plugins`,
  `marketplace` or `disabled_mcp_servers` table or key (models, effort and the
  `[model.slug]` written by `resolveTurnModel` stay). `requirements.toml` puts
  `enable_all_project_mcp_servers = false` ahead of the person's own policy.
- `GROK_AUTH_PATH` names the real `auth.json`, so a token refresh never
  forks the login; `GROK_CLAUDE_MCPS_ENABLED`, `GROK_CURSOR_MCPS_ENABLED` and
  `GROK_CODEX_MCPS_ENABLED` are `false`. The managed connectors keep
  `grokCloudConnectorEnv` (the person's own grok.com account only).
- The approval gate no longer falls back to Grok's own auto mode when a config
  declares MCP (`grokConfigDeclaresMcp` is gone): every MCP server of the turn
  is one Sagax mounts.
- Measured on grok 1.0.77 (2026-11-08), `_x.ai/mcp/list` after session/new
  with `agents` only: real home = 10 servers (4 config, 2 Cursor, vercel
  plugin, 2 managed, agents); isolated home with managed off = `agents` only.
- Tests: `server/drivers/acp/grok-mcp-isolation.test.ts`, `acp.test.ts`
  ("#2747: a bot's Grok never loads the person's own MCP servers").

## Settings > Models and voice (2026-10-14)

One page (`EnginesSettings.tsx`, section id `engines`) replaced Integrations
(`connections`) and Models and accounts. Keep these rules, covered by
`src/components/SettingsModal.modelsVoice.test.ts`,
`server/config.test.ts` ("Grok voice key migration") and
`electron/workspace-credentials.test.mjs`:

- Order: Auto in one line; Keys, one list of every key (model and voice:
  `settings/ProviderKeys.tsx` `MAIN_KEY_ROWS`), each "saved / none" with one
  action opening the key dialog, "Manage my keys in Perspicax" at its head on
  an organization server; Engines folded to "N ready"; Voice (the engine
  choice only), then image generation and the online computers.
- Rare keys (`MORE_KEY_ROWS`, the cloud coding agents' keys) sit under "More
  providers", folded; a saved one is always in the main list. Live calls and
  their limits sit under Voice > Advanced, folded. Folding never resets a value.
- Grok voice has no key of its own: it uses the xAI key (`xai.key`). A Grok
  voice key of an older build (`tts.xaiKey`, `SAGAX_XAI_VOICE_KEY`, the
  desktop's `xaiVoiceKey`) becomes the xAI key when none is saved, otherwise
  it is dropped; both are logged without the value (`migrateGrokVoiceKey`,
  `foldGrokVoiceKeyPatch`, `foldGrokVoiceCredential`). `GET /api/config`
  says which voice keys are saved in `tts.keys`, booleans only.
- Old links keep working: `connections` opens this page, or Connected apps
  (its own section, `connectedApps`) for the `connections.apps` card
  (`src/lib/settings-sections.ts`).
- No raw server or schema error reaches the screen
  (`src/lib/readable-error.ts`). The cloud agent keys file is a partial record
  (`z.partialRecord`): a file without `codex` is valid.

## Model picker

Two surfaces, one list (2026-10-12, after Cursor's composer menu):

- The composer's model menu lives in its + menu (2026-10-18): the
  row "Model › <model in use>" (`ComposerModelRow` in `ComposerControls.tsx`)
  opens it beside the + menu. The picker stays mounted in the composer
  without a chip (`ModelPicker` `inComposer headless`, driven through
  `menuControl`, reporting its label through `onChip`; a hidden
  `data-composer-model` carries the label for the Retro 98 status bar). A
  pick or Edit… closes both menus; Escape closes the model menu and gives
  the focus back to the row. The mascot's model chip opens it above the +.
  It is a compact menu, never the window: a search field on top
  (filters as one types, accents folded; arrow keys and Enter), Auto first
  with its check, the bot's model when the thread can follow it ("<bot>'s
  model", one row), the favorites, then one "Provider ›" row ("Fournisseur")
  whose list of engines replaces the root (Back returns), each engine
  opening its models beside it; a search lists every engine's matches flat
  (its own first, then the others the server allows; an engine to install,
  blocked by a policy, or on an organization server paid by nothing yet
  unless it is the bot's, stays in the window). Each row is the model's name, then muted
  what a pick runs it with (the effort kept on the same engine, the
  variant, Local). A pick applies at once and closes. Below: the effort as
  one compact line (Advanced), then "Edit…" ("Modifier…"), which opens the
  window. The desktop mascot's model chip opens the same menu.
- The model window (a modal like Settings, portalled to `<body>`, a bottom
  sheet on a narrow window, focus kept inside, Escape closes) opens only from
  the menu's Edit…, the sidebar's bot menu ("Model…", `openModelWindow` in
  `src/lib/model-window.ts`, drawn by `ModelWindowHost.tsx` in App), and the
  persona's Model tab (`contained`, `bot-settings/ModelSection.tsx`). Its
  rail lists Auto first (every allowed engine's models together, one line of
  help, the rest behind the info button, the reason of the last pick), then
  each provider with its status. An engine's mode shows its header,
  sign-in or setup card, the list always open (the same search, Cloud then
  Local), the effort and, on an organization server, the payer card.
- The list is `ModelMenu.tsx` (`ModelSearchList`, popover tokens in the
  menu, page tokens in the window); its rules are `src/lib/model-menu.ts`.
  Effort words are translated (`effortLabel`, `model.effortLevel.*`).
- Per-model efforts (2026-10-13): each catalog row carries the levels
  its model takes and its default (`effortLevels`, `defaultEffort`), copied
  from the engine: Grok's `initialize` `_meta.reasoningEfforts` (or
  `models_cache.json`; grok-4.5 has no X-High), Codex's `model/list`
  `supportedReasoningEfforts`, Claude Code's initialize
  `supportedEffortLevels` (written into `STATIC_CLAUDE_MODELS`: Haiku 4.5
  takes none), and an OpenAI-compatible server's own `/v1/models` row
  (`reasoning: { efforts: [...], default: "..." }`, read by
  `announcedModelEffortFacts`): the turn then names the person's level as
  `reasoning_effort`, a helper call (a title, a summary) runs at the lowest
  reasoning level, and a server that announces nothing is sent no effort.
  `[]` means no effort control. An omitted list inherits the driver's
  `capabilities.effortLevels` except for Persistent. Every surface reads them through
  `shared/model-capabilities.ts` only (iOS: `ModelEffort.swift`): Effort
  offers only those levels, Default names the model's own ("Default
  (High)"), a pick keeps a level the new model takes and otherwise drops
  it so the model's default runs, and the server does the same on a saved
  selection and at turn time (an older client is never refused).
- The composer menu (Advanced) ends with the settings of the model in use
  (`ModelMenuSettings.tsx`, Cursor's second panel): Fast when the model has
  a fast twin (`grok-4.7-build-fast`, folded into its model's row, which
  then reads "High Fast"), its context window (shown, not chosen: no engine
  lets Sagax pick it), Effort › and Model › (each a list over the whole
  menu; Escape, the left arrow or Back returns). Each row reads the effort a
  pick would run, the tooltip the whole name. Preview with recorded
  catalogs and screenshots: `scripts/verify/dev/verify-model-picker-ui.ts --shots DIR`
  (`PLAYWRIGHT_CHROMIUM` for a local Chromium).

Thread scope stays out of both. On an organization server the window shows
the speaker's engine card, the same minimal one as Settings
(the former `ModelPickerPayers.tsx`, removed in #3031, around `EngineConnect.tsx`, 2026-10-08): one "Pays
with" line from the server's `myTurns` (the order of
`server/engines/engine-credentials.ts`, never recomputed and no longer drawn as a
list; a routine thread shows the owner's credentials), one Connect button or
Connected with Disconnect, signing in their own subscription through
`/api/me/engines/<id>/login`, never the server's engine login; the server's
local models are not offered. Tests: `ModelPicker.interaction.test.ts`,
`ModelPicker.simple.test.ts`, `ModelMenu.test.ts`, `src/lib/model-menu.test.ts`,
`src/components/Sidebar.tsx-parts/BotContextMenu.model.test.ts`, `src/lib/model-payers.test.ts`; real
Electron: `scripts/verify/dev/verify-server-mode.ts` (org). iPad: `DesktopModelPicker`
lists every model, always open, under its search (no Suggested or Show all);
the composer menu, its model settings and the Auto mode are not ported there
yet (its effort pickers do offer only the model's own levels).

### Local models in the picker

Local rows (`host::model` inject ids, `local: true` on the option) show under
a Local group below the engine's own models, in Simple and Advanced
(`src/lib/local-models.ts`). Labels read "Splash: Harbor Swift" from
the server's `/v1/models` `name`; several ids under one name keep what tells
them apart ("... Flash Next Chat", "... Reasoner"; the id in parentheses when
they share no stem) and `context_length` becomes `contextWindow`.

- Which engines run them: `shared/local-model-engines.ts`. pi, Codex, Grok
  CLI, Kimi, Qwen, Droid, Hermes and OpenCode take an OpenAI-compatible base
  URL. Claude Code runs a loopback row (solo: the server answers
  `/v1/messages`, as Ollama, LM Studio and llama-server do) and a
  desktop row when the desktop's probe saw `/v1/messages` answer on that
  server (`anthropic: true` on the published endpoint and the option; else the
  row is left out). Any other engine keeps its own endpoint. #3294: the
  picker leaves out a local row the engine cannot run (never greyed); the
  model in use stays, with one line saying why, and
  `DesktopLocalModels.assertAvailable` refuses it at turn time.
- Solo: `server/drivers/local-inject.ts` `LOCAL_HOSTS` probes the same ports
  as the desktop (`shared/desktop-local-models.ts` `SEED_ENDPOINTS`).
- Organization server: only the person's own computer counts
  (`isDesktopModelId`); the server's own loopback models are never offered.
  The desktop probes every 15 s and publishes ids, labels and details, never
  URLs (`electron/desktop-bridge.mjs`). Own bots may use them by default
  (`expose` defaults on when the person never chose); `share` stays off until
  turned on. A failed probe is not cached.
- Claude Code on an organization server (`/v1/messages` through the desktop
  link). Scope, do not widen: the bridge forwards `POST /v1/messages` only to
  a loopback endpoint (127.0.0.1 or localhost, the allowlisted ports) that
  the desktop itself probed and published as speaking the Anthropic protocol
  (`probeAnthropicMessages` in `electron/local-models.mjs`: the catalog GET
  `/v1/models` already says the server is up. The messages check posts `{}`,
  with no model name and no max_tokens, so nothing is loaded and nothing is
  generated. 404, 405 and 501 mean the route is absent, cached one minute;
  any other definite answer means yes, cached 10 minutes. A timeout or
  another 5xx is no answer and keeps the last definite one, and a server
  that stops answering `/models` forgets it. The bridge probes all endpoints
  at once. The empty body is refused before a one-slot server queues it).
  The desktop re-checks that
  flag before it fetches (`executeLocalModel` `allowMessages`), and the server
  route refuses `/messages` for an unpublished endpoint or a GET. A path
  outside the allowlist is 404 whatever its query (`count_tokens?beta=true`);
  a refusal body is `DESKTOP_MODEL_REFUSED` (413: `DESKTOP_MODEL_TOO_LARGE`),
  a sentence that says what to do, since Claude Code prints it as
  "API Error: 400 ...". Own bots
  only, by the same rule as chat completions: another person needs `share`,
  which stays off by default. The injected key is the server's desktop grant
  token (`desktopModelApiKey`), never a real key; the base URL is the
  server's loopback proxy (`applyClaudeInject` strips `/v1`). Both chat
  protocols fit inline photos before queuing the request on the publishing
  computer. Each large photo is resized to at most 750,000 bytes using the
  model image fitter. Text and tools have room for eight UTF-8 bytes per
  published context token, with a 1 MB floor. The fitted request can use up
  to 32 MiB, also the text allowance for an unknown window, on a desktop
  that registered `localChatStream`; an older desktop takes 1 MB of chat,
  and a larger one is answered 413 with a sentence that asks to update Sagax
  on that computer. Each fitted photo is kept by its fingerprint, so a
  conversation's earlier photos are not resized again on every turn. Only
  the path and endpoint id are audited. The completion timeout is ten
  minutes.
  Streaming (#5922): a chat request carries `arguments.streamResponse`. When
  the computer's server answers `text/event-stream`, the desktop relays the
  bytes as they come, in blocks of at most 32 KB, on the bridge's existing
  `progress` route (`localModelChunk`: offset, status, base64 data), one
  block in flight at a time and each acknowledged before the next. The
  proxy writes each block to the engine as it arrives
  (`server/desktop/desktop-chat-stream.ts`), so Claude Code and the
  OpenAI-format engines see tokens as they are made. The final result names
  the bytes sent; a torn stream is closed as a transport error. An older
  desktop, or a server that answers JSON, still returns one body. A spoken
  answer (`/audio/speech`, #6652) streams the same way when the computer's
  server answers an audio type: each block names that type
  (`speechStreamType`) and the proxy answers in the first block's type, so a
  call's `POST /voice/stream` plays the first block at once. When the call
  stops listening, the next block is refused and the desktop cancels the
  computer's request.
  Which computer serves: the person's newest online computer that publishes
  this server; one that sleeps or is set to Never gives way to another
  online computer of theirs only if that one publishes the model asked for
  (a chat model one of their computers published is never sent to a
  computer that does not list it). A media request goes to the computer its
  grant named, or to another online one of theirs that publishes the same
  model for that use. An image, a spoken answer or a transcription names a
  model the server publishes for that use (`requestedModel` in
  `server/desktop/desktop-proxy-request.ts`); any other model is refused.
  Voices are not part of what a computer publishes: a request may name any
  voice of a server that publishes a voice model.
  Ask every time (D-20261202-014): it is met by the requests made in the
  name of the computer's owner, and a turn raises at most one card per
  computer, whatever the request (its chat requests, an image, a voice, a
  transcription): the turn's other requests wait on that
  answer, and a refusal holds for the turn. A meeting keeps one answer for
  all its clips. The answers belong to the turn (bot and conversation,
  `beginDeviceAskTurn` in `server/desktop/desktop-model-grant.ts`), never to
  a grant. A colleague the computer is shared with raises no card: sharing
  is the owner's agreement. When the owner pays for someone who writes to
  their bot, the owner's grant also raises no card on their computer:
  paying is the owner's agreement (D-20261203-022). When the owner writes
  to their own bot, Ask every time still raises a card for the turn.
  Never allow refuses everyone. A computer grant is issued when a source is
  tried (a turn, an image, a spoken answer, a clip), never on a status read
  nor when the sources are resolved. An unused media grant ends an hour
  after its last use.
- At the spending cap, voice from a local source keeps working through the
  person's own computer or a computer shared with them. Paid voice stays
  blocked (D-20261202-015, D-20261203-023).
- Images and voice of the person's computer (D-20261129-059, #5742 lot 2):
  the same `local_model` call also carries `POST /images/generations`,
  `POST /audio/speech`, `POST /audio/transcriptions` and `GET /voices`, and
  nothing else, to a published loopback base with the same key
  (`LOCAL_MEDIA_PATHS` in `electron/local-models.mjs`, `http_path` in
  `server/desktop/desktop-bridge.ts`). A transcription goes as its multipart
  body in base64 (`body_base64`, `content_type`, 3 MB of audio); an image or
  a spoken answer that comes back as `audio/*`, `image/*` or
  `application/octet-stream` returns as `bodyBase64`. Caps back: images
  12 MB, speech 8 MB, transcription and voices 1 MB; the result route reads
  16 MiB for a `local_model` job the desktop names in `x-sagax-bridge-job`,
  4 MB otherwise. Only a desktop that registered `localMedia` is sent a media
  call (`isLocalMediaOperation`); an older one gets none. The desktop runs
  `local_model` tasks (electron/desktop-bridge-local-tasks.mjs) beside its loop, `LOCAL_MODEL_CONCURRENCY` (4) at once,
  so a long local answer never holds its other actions, which still run one
  at a time.
- The image tool, avatars and banners try the person's available image computer
  first, including a computer already shared with that person. In solo, an
  explicit image provider takes precedence. A media grant names its requester
  and the computer it was issued for: the proxy serves it only on the
  endpoints that computer's owner publishes (that computer first, another
  online one of theirs when it sleeps), refuses it on anyone else's computer,
  and checks the share again at dispatch. A chat turn's grant names its
  requester only.
  Bot image requests carry the verified bot and thread so a device set to ask
  can request approval. A direct avatar request uses the person's own access.
  If the desktop disconnects or its model server can no longer serve the image
  operation (HTTP 404, 405, 501 or 503), the next connected provider can serve,
  and one line in Events says so (the bot does not repeat it). An image edit
  goes only to a provider that says it edits (`edits` on its credential); the
  computer and a compatible server say none. An answer's format is read from
  the answer (an image type is bytes, anything else is JSON), never from the
  provider's name. An organization's image key or model
  server uses its existing media grant; a person's own connection uses their
  own credentials.
- Refresh on open: the picker calls `refreshLocalModelsOnOpen` (10 s fresh
  window). Solo re-reads the engine's catalog; server mode calls
  `ogb.serverMode.refreshLocalModels()` (IPC `server-mode:refresh-local-models`,
  5 s fresh window in the bridge), then reloads `/api/instances`.
- Tests: `src/lib/local-models.test.ts`, `server/desktop/desktop-local-models.test.ts`,
  `server/drivers/local-inject.test.ts`, `electron/local-models.node-test.mjs`.

### Grok models and local models on Grok (2026-10-08)

- The Grok list comes from the engine: `probeGrokModels` spawns
  `grok agent --no-leader stdio`, reads `initialize` `_meta.modelState.
  availableModels` and stops it (no session, no prompt), cached 30 s; the
  picker re-reads it on open in solo. A CLI without `auth.json` in its Grok
  home is not asked (it lists only its bundled fallback). Fallbacks, in
  order: Grok's own `models_cache.json`, then `STATIC_GROK_MODELS`. Grok
  1.0.46 and 1.0.50 signed in offer grok-4.7, grok-4.7-build-fast (Grok 4.7
  Fast), grok-4.6 and grok-4.5. `[model.x]` blocks stay custom rows.
- Launch campaigns: Grok's remote settings can carry
  `campaigns: [{id: "grok-4.7-launch", models: {default: "grok-4.7"}}]`. Until
  dismissed in the Grok home's `campaigns_state.json`, every session/new runs
  that model whatever `-m` or the ACP profile asks (verified on 1.0.46 and
  1.0.50 in a fresh home, the state of every organization person). Profile
  turns (organization, narrowed native tools) never send set_model, so
  `dismissGrokModelCampaigns` writes the dismissal before each session/new
  (Grok rereads it per session).
- Local models on Grok: `ensureGrokInjectSlug` writes `[model."<host>-<model>"]`
  with `base_url` (solo: the loopback server; organization: the server's
  proxy for the person's computer, `/d/<desk id>/v1`) into the turn's Grok
  home, and the slug rides `-m` and the profile. Grok lists the block in the
  session's models, so it is accepted.
- The "does not offer" notice is for an id missing from the session's own
  list, shown once per conversation (`threadNotices` in `acp/core.ts`), not
  once per process. Real CLI check: a fresh Grok home on the subscription,
  picks grok-4.5, grok-4.6, a desk model; before the fix all three ran
  grok-4.7 with the notice, after it each ran as picked and the desk turn
  reached the fake model server.
- Tests: `server/drivers/acp/grok-catalog.test.ts`,
  `server/drivers/acp/tool-scope.test.ts` (campaign, local model, notice once).

## Auto model (2026-10-08)

`ModelSelection.auto: true` (design: `docs/plans/2026-10-08-auto-model.md`).
The selection's `instanceId` and `model` stay the bot's engine and fallback,
so any path or client that ignores Auto still runs a valid model; picking a
model in the chip clears it (a pin). Rules:

- Pure logic in `server/models/model-auto.ts` (`classifyTask`, `pickOrchestrationModel`,
  `pickWorkerModel`, `TIER_TABLE`): engines, model lists and catalogue facts
  come in as data. The table holds id patterns per engine family and tier,
  never ids; a pick is always a model the engine lists now and the models.dev
  catalogue knows (`ModelCatalogStore`, read with `fetchDisabled`, no fetch).
- Orchestration (a person's turn, an ordinary room round): the `top` tier
  (on Claude: Fable first, then Opus; the newest Fable by release date wins, Fable 5.2 since 2026-11-09) on the bot's own engine when the payer can use it, else on the next engine of
  `ENGINE_ORDER` (Claude, Codex, Grok Build, Gemini, Kimi, pi, then by id).
- Worker (a peer hop: `delegate_bot`, `ask_bot`, `start_thread`, a fresh
  `coordinate_bots` hop; a routine run; a parallel task a bot opens; a goal
  run step): the class of the work (text, attachment tags, the bot's title
  and soul) maps to a tier (`CLASS_TIER`). Continuations keep the thread's
  last pick (`task.autoModel`) while it can still run.
- Candidates (`autoEnginesFor` in `server/index.ts`): enabled, not changing,
  allowed by the managed policy and hosted models; organization mode: the
  payer can pay (`resolveEngineAccess`) and the engine withholds host tools;
  solo: the probe cache says signed in. Another engine also needs
  `modelSwitchNeedsAsk` false (Full and Custom stay on their engine) and
  `recoveryCapabilityError` empty. The bot's own engine counts while unknown.
- Refusals: a `TurnNotStartedError` climbs the chain once (`autoRetried`),
  then the automatic-recovery backup (its guard compares the thread's own
  selection, Auto included, not the pick), then the engine's own error. Only
  a real model refusal (`isModelRefusal`: unknown model, not available to
  this account, not permitted) is skipped for that payer for 30 minutes.
- Never picked: rows labelled "availability unverified"; variants unless
  nothing plainer is listed; an unconfined engine for a guest on a Cloud
  home. The pick is written to the task only once the turn is admitted.
- Keywords are Unicode-aware whole words (`words()` in model-auto.ts); a
  short request for writing goes to `general`, not `quick`.
- A viewer's own model pin on a shared bot drops the owner's Auto for them.
  A Primary Bot on Auto creates specialists on Auto (`create_bot` without a
  model, team setup creates: the card reads "Auto, on engine/model").
- Seen: the chip "Auto · model" (`src/lib/auto-model.ts`), the Auto row of
  the composer menu and the window's Auto mode with its sentence
  (`GET /api/bots/:id/auto-model`), the worker's status row
  and the delegation card (`Message.autoModel`), `check_delegation` receipts
  (`workerModel`), Settings > Model providers (one paragraph).

Tests: `server/models/model-auto.test.ts`, `server/auto-model.e2e.test.ts`,
`server/team/team-setup-requests.test.ts`, `shared/viewer-bot-overrides.test.ts`,
`src/lib/auto-model.test.ts`, `src/components/ModelPicker.interaction.test.ts`.

## Engine slash commands in the chat

Typing "/" in a conversation or a group lists Sagax's own commands and
the bot engine's (`shared/harness-commands.ts`, `server/harness-commands.ts`,
`src/components/ComposerCommandMenu.tsx`). Keep these rules, each covered by
`shared/harness-commands.test.ts`, `server/harness-commands.test.ts`,
`server/harness-commands.e2e.test.ts` or the driver tests:

- The engine lists them itself, without a model call, in the folder and
  isolation the bot's turns get (`ProviderInstance.listCommands`): Claude
  Code answers the stream-json `initialize` control request (built-ins,
  project commands and skills, plugin commands and skills, MCP prompts);
  Codex answers `skills/list`. `GET /api/bots/:id/harness-commands`
  (`?threadId`, `?refresh=1`) caches them per bot, engine and scope.
- A message whose first word is an engine command reaches the engine
  verbatim (no recall, reply or replay wrapper); Codex gets the skill's file
  with `$name`. Without a session to resume, the next turn still gets the
  replay. Peer hops and card continuations never run one.
- Sagax's commands (`goal`, `learn`, `setup`) win a name collision; the
  engine's is `/engine:<name>`. A listed command runs (#4450): a command
  Sagax manages runs the app's own action when picked or typed
  (`harnessCommandAppAction`): `/clear`, `/new`, `/reset` start a new
  conversation with the bot (the chat's New chat; not in a group),
  `/model`, `/effort`, `/fast` open its Model settings, `/permissions`,
  `/allowed-tools` its approvals, `/config`, `/settings` its settings, the
  same for a member on their own bot as for an admin. Any other command the
  chat cannot run (terminal-only, or managed without an equivalent) is not
  listed, and a typed one is refused at send (409). The phone lists and
  runs `/clear` (New topic) the same way.
- In a group (not a bot-to-bot channel, not a goal) a command is for ONE
  bot (`groupCommandTarget`): the bot the message starts by mentioning
  (`@Scout /compact ...`), else the lead when the group answers with one
  member. Only that bot answers (mentions in the arguments add nobody) and
  it gets the command verbatim, not the room context. Only a name that
  bot's engine lists narrows the responders: any other `/word` is an
  ordinary message, routed by its mentions. The "/" menu lists the
  commands under each bot's name (`?groupId=` on the route, which needs
  `channel.post` on the room: a read-only member is refused, since listing
  starts the engine); a group that names no single bot (everyone, Auto,
  mentions only) lists every active member, each with its share of the
  menu (`groupMenuLimitPerBot`), and a pick inserts `@Name /command`.
- On an organization server the list is the SPEAKER's
  (`harnessCommandAccount`): their own subscription's login directory
  (their user skills and plugins, Codex `CODEX_HOME`) and the claude.ai
  connectors their turn keeps. Cached per bot and person (the access
  identity) only where it changes the list; a key, the organization's or
  the server's access share the server's list (`commandListAccess` never
  carries a key). Live session additions are kept per bot and account.
  The client caches the lists per viewer (`src/lib/harness-commands.ts`):
  another person signing in to the same tab never sees the last one's.
  Covered end to end by `server/org/org-harness-commands.e2e.test.ts`.
- `scripts/smoke-harness-commands.ts` checks the real CLIs.

## Engine processes at boot share one limit (2026-10-13)

A restart used to start every engine at once: the engines' version, login
and model probes, then every routine that came due while the server was down
(each one a full engine process, an OpenCode ACP child near 550 MiB, kept
idle in the pool for ten minutes afterwards). On an organization server (5 GiB container) the
kernel OOM-killed engine children within two minutes of each start.
`server/engines/engine-start-gate.ts` bounds it. Keep these rules:

- During the first 5 minutes after start (`SAGAX_BOOT_ENGINE_WINDOW_MS`) at
  most 2 engine processes (`SAGAX_BOOT_ENGINE_SLOTS`, 0 = off) run at a time
  for boot work. Probes go before turns; queued work keeps draining at the
  limit after the window ends.
- Probes take a slot: `execCli` on a known engine CLI (`isEngineCli`), and the
  spawned catalog/status probes (OpenCode `acp`, Codex `app-server`, pi,
  Grok, Hermes, `claude auth status`). A new spawned probe of an engine CLI
  goes through `engineStartGate.run("probe", ...)` too.
- A routine run's turn (`automationSource`) takes a slot before `sendTurn`
  and holds it until `turn.completed`/`session.exited`; its idle process is
  then closed (`releaseWarmSession`) instead of idling ten minutes. A
  person's own turn, a voice call and peer or delegated turns never wait
  here (a parent waiting on its child must not deadlock the slots).
- Covered by `server/engines/engine-start-gate.test.ts`. Measured in a 5 GiB
  container with 16 overdue routines: peak 5.25 GB and 37 engine processes
  before, 1.40 GB and 3 after.
- After boot, routine turns keep a steady limit (`routineEngineGate`,
  `SAGAX_ROUTINE_ENGINE_SLOTS`, default 3 on a Linux server, 0 = off, off
  on the desktop app). Same rules, no window.

## Engines the app installed keep the tested version (2026-11-29, #5699)

D-20261115-054: an engine this app installed from Settings is updated by the
app itself, to the version this release was tested with, only while nothing
rolls on it, and with the copy that worked put back when the new one does
not start. `server/engines/engine-lock.ts`,
`server/engines/engine-tested-update.ts` (the pass) and
`server/engines/engine-tested-update-host.ts` (its typed wiring, the whole of
it: server/index.ts only creates it with `createEngineTestedUpdates(getLeafHost)`,
starts it once the server listens and stops it at shutdown, and lends the
parts it reads by their leaf host names, `ENGINE_TESTED_UPDATE_SERVER_NAMES`,
each checked against index.ts's leaf host by the host test):

- `engines.lock.json` is the one source of the tested version. The desktop app
  ships it among its resources (electron-builder.yml) and the server finds it
  through `SAGAX_RESOURCES_PATH`, like the browser engine and DuckDB: the
  packaged server is one bundle, `Resources/server/index.js`, so a path taken
  from the module's own place lands in `Contents/` there. A source checkout
  reads the repository root's copy, and `SAGAX_ENGINES_LOCK` overrides both. A
  server image needs it nowhere: that image installs its engines from it at
  build time (scripts/install-engines.mjs) and records the result in its
  manifest. With no lock there is no tested version and an install follows
  its source (`pkg@latest`, as before).
- `installNpmEngine(pkg, { version })` installs `npmInstallSpec(pkg, version)`:
  the tested version by default for a package the lock names (Settings'
  Install), `@latest` for one it does not. A person's own Update (Settings'
  Update, the chat's "Claude Code is too old") goes through `updateNpmEngine`:
  `pkg@>=<installed>`, which npm resolves to `latest`, never below the copy on
  disk. Two installs of the same version share one npm run; another version of
  the same package waits for the one running, so a rollback never merges into
  the install it undoes.
- Settings' Install takes the executable in `claudeUpdatesInFlight` (one
  install or update per executable, shared with the page's Update and the
  pass) and holds its instance in `providerInstancesChanging` while npm runs.
- The pass starts with the other background checks (first past 10 minutes,
  then hourly, spread) and touches an instance only when: this server's image
  does not own the engine (`selfCheckedEngine`, the same instances the page
  refuses with `engine_pinned`); the executable resolves inside the app's own
  npm prefix (`isAppInstalledCli`); the lock names an npm engine for that
  driver; no running turn holds that executable (`busyProviderSelections`, and
  one busy selection whose executable cannot be resolved holds every engine);
  Settings is not changing the engines. Two accounts on one install are
  decided once.
- For the whole install, check and rollback, every instance on that executable
  is held in `providerInstancesChanging` (`hold`), which turn start, the model
  pickers and Auto already respect, and busy is read again once they are held.
- The copy that runs is moved aside inside the prefix before the install
  (`setAsideNpmEngine`: the package folder and the commands npm wrote) and
  goes back in place when the install fails, whatever npm left, or when the new
  copy does not start (`--version`) or no longer answers a model it answered
  before (`probeInstanceModel`: the engine's status read, then one short
  one-shot answer, before and after). A reinstall of the old version from npm
  is only the way back when nothing could be kept (Windows holding the files).
  Without a kept copy, an install error is followed by a check that the copy
  still starts, and a rollback when it does not.
- An update the app was stopped in the middle of (killed, a crash, a power
  cut) leaves the kept copy in `<prefix>/.previous/`. At boot and at the start
  of every pass, `recoverInterruptedUpdates` settles it: when the copy in
  place is missing or does not start, the kept copy goes back
  (`keptNpmEngine`, read back from the disk); when it starts, the kept copy is
  let go. For the whole recovery of each engine, its executables are taken in
  `claudeUpdatesInFlight` (Settings' Install and the page's Update refuse
  meanwhile) and every instance of that engine is held, as an update takes
  them; Settings is read for each engine as it is taken and again right
  before the copy in place is replaced (the pass's own holds are not
  Settings': `HeldInstances.holders`).
- The model check is retried once after the update: one answer that went
  wrong is not a verdict. A usage limit or credit, a sign-in to renew, the
  network or an overloaded provider is "skipped", before the update as after
  it (`notTheEnginesFault`), and the whole probe, status read included, is
  under its 120 second cap.
- The model probe spends only the person's own account
  (M-20261128-333): `personalAccount` (`engineTestedUpdateHostOf`) excludes a
  Company account on a desktop linked to an organization and every account of
  an organization server. With no such account on the executable, `--version`
  alone decides: on an organization server, a new copy that starts but no
  longer answers a model is not put back. No admin setting allows the probe on
  an organization's account.
- A pre-warmed engine process (a conversation opened or typed in, a routine
  about to start) and a turn's engine while it starts count as busy like a
  running turn (`warmInstances`: `threadPrewarm` and `runningTurnEngines`).
- Holds on `providerInstancesChanging` are counted per holder
  (`HeldInstances`, server/engines/instance-holds.ts): Settings (PATCH
  /api/instances/:id, Install), a provider reload and the pass each release
  only their own, so a Settings write during the pass's npm run never lets a
  turn start on files npm is replacing.
- When nothing could be put back, the engine's row says so once, in the
  reader's language (`personWord`, keys `engines.testedUpdate.*`):
  `EngineUpdateNotices` replaces the row's unavailable reason
  (describeInstances, with the viewer instancesForViewer passes) until a read
  finds the engine available again.
- What the pass tried is kept in the data folder,
  `tools/engine-updates.json` (per npm package: the tested version, the
  version that ran, how it ended). A tested version that did not take on this
  machine is not tried again, this start or a later one, until the lock names
  another version. Settings' Install then asks npm for the version that ran
  before it (`versionBackHere`), not for the tested version that just failed.
  An npm run that failed for the network or the registry (offline, a name
  that does not resolve, a timeout, the registry limiting or failing:
  `networkOrRegistryFailure`, on `NpmRunError` only) is not kept: the next
  pass asks npm for that version again.
  Probes, model checks and installs take a probe slot on `engineStartGate`.
- A copy newer than the tested version is left alone: the app never takes a
  person's engine down a version by itself. Native and Python engines (grok,
  cursor, hermes) keep their driver's own installer, and an engine the lock
  does not name is left to Settings' Install as before.
- The lock itself moves forward (M-20261124-042):
  `.github/workflows/engines-lock-bump.yml`, every Monday and at every cut,
  runs `scripts/bump-engines-lock.mjs`, which installs and starts each newer
  npm release before writing it, runs the connector matrix on the moved lock,
  and uploads the proposal per group (connector hosts, other engines) as an
  artifact. The job that runs those releases only reads the repository; a
  separate job that runs none of their code keeps one issue, "Engines lock:
  versions to bump", with the version table and the artifacts' run; it only
  ever updates or closes an issue its own account opened. The job that runs
  the new releases keeps no package cache. Nothing is pushed and no pull
  request is opened by the workflow: a developer or an agent makes it with
  `node scripts/bump-engines-lock.mjs --apply <folder> --summary <file>`
  (docs/releasing.md), which checks each bump against the lock in the
  checkout and its integrity against the registry before writing it; the
  pull request body is that summary, rebuilt from the checkout and the
  registry.
- Covered by `server/engines/engine-tested-update.test.ts`,
  `server/engines/engine-tested-update-host.test.ts` (the wiring on a stand-in
  npm: which version is asked on a rollback, the kept copy, an update stopped
  in the middle, two starts, the hold, the row in French and English, the
  model probe on a desktop linked to an organization),
  `server/engines/claude-update.test.ts` (the person's Update asks npm for
  `pkg@>=<installed>`), `server/engines/instance-holds.test.ts`,
  `server/engines/engine-lock.test.ts`, `server/engines/engine-install.test.ts`,
  `server/index-leaves/describeInstances.test.ts`,
  `server/routes/instances.test.ts`, `scripts/bump-engines-lock.test.mjs`,
  `scripts/ci-workflow.test.ts` and `scripts/check-runner-labels.test.mjs`.

## Engine memory guard (2026-10-19)

A production organization server (5 GiB container) was OOM-killed four times on 2026-10-19:
the kernel's task lists showed 11 to 15 `claude` CLIs (~125 MiB each) and
133 to 174 Node MCP proxies (~21 MiB each, ~13 per Claude session), so about
400 MiB per live session, kept ten minutes after each turn with no bound;
the kernel then killed the server itself. `server/memory/engine-memory-guard.ts`:

- `IdleEnginePool`: at most `SAGAX_MAX_IDLE_ENGINE_SESSIONS` finished
  sessions stay warm (default 4 on a Linux server, unbounded on desktop);
  the oldest idle one closes through `releaseWarmSession`. A running turn or
  a live call's process is never closed.
- `MemoryWatch` (cgroup v2/v1 working set, inactive file cache excluded, every `SAGAX_MEMORY_WATCH_MS`, 15 s): at
  `SAGAX_MEMORY_HIGH_RATIO` (0.75) closes every idle session; at
  `SAGAX_MEMORY_CRITICAL_RATIO` (0.88) logs `[memory] ALERT critical` and
  holds new routine turns (max 10 min); logs `[memory] ALERT kernel
  OOM-killed` on a new `oom_kill` and a `[memory] used ...` line every 5 min.
- Engines and all their descendants get `oom_score_adj`
  `SAGAX_CHILD_OOM_SCORE_ADJ` (500; `spawnCli` plus a sweep each tick), so an
  OOM kill takes one engine (one turn), not the server.

## Usage limits: automatic backup engine (2026-10-19)

A backup engine takes the turn when one runs out, and the turn returns
after the reset. The reset is always read against the clock passed in.
Adapted to the rule: no card, the turn continues at once.

- A failed turn whose cause is a usage limit (`limitKindOf` in
  `server/usage/limit-reset-time.ts`: the shared `quota` class, a spent balance,
  a driver's `quota` stop, or a 429 the driver gave up on) blocks that
  engine for that payer (`autoPayerKey`) until its reset: the engine's own
  time (`runtime.error.limitResetsAt`, from Claude's `rate_limit_info`;
  Retry-After, "try again in", an ISO or epoch reset, Codex's "try again
  at 5:23 PM"), else a prudent estimate (1 h, 15 min for a 429).
- The person's own message (request origin `user`) is sent again at once on
  a backup, in the same thread, the message not duplicated
  (`server/usage/limit-failover-host.ts`). The engine's error row becomes one
  `recovery:` line carrying `tool.limitFailover`, which the app draws in the
  reader's language (`limitFailover.*` keys, `src/lib/limit-failover.ts`).
- Candidates are `autoEnginesFor` (the same filter Auto uses): enabled,
  organization policy and `allowedEngines`, sign-ins and keys of this
  speaker (`resolveEngineAccess`), approval mode, tools the thread needs.
  Same-provider accounts rotate first (`limitBackupAllowed`, #2192), keeping
  the current model where offered. A same-provider account with a spent plan
  is skipped. The bot's backups, the default model of new bots, and the
  catalog follow in that order. Engines blocked for this
  payer are skipped: no ping-pong, at most 3 takeovers per message.
- A refusal bound to one model and to extra-usage credits (Claude's
  `limitScope` "model") moves quietly: another model of the same account in
  catalog order, else the person's own accounts of that provider, never the
  organization's means, no card and no notification (`pickLimitBackup` with
  `modelScope`). Every model this message already met is skipped on every
  account it moves to (`LimitFailover.skippedModels`, 2026-12-03, #6015): a
  model refused once is never tried again on the next account, so each model
  is tried once and the credit line comes when they are all used up. Nothing
  says which models a plan includes: the person's plan report names the
  windows it tracks per model (`PlanModelUsage`), never a list of the plan's
  models nor an order of them, so the catalog order stands.
- Only the thread moves (`switchTaskModel`, `rewound`), never the bot. The
  failover is kept in `DATA_DIR/limit-failovers.json`; the first turn after
  the reset plus `AFTER_RESET_MS` goes back to the engine the thread started
  on, with one line. A thread someone moved since is left alone.
- No backup: the line says the message is sent again at the reset, and it
  is, once. A routine run, a webhook run or a proactive wake goes on at once
  on the backup, else waits for a reset under 12 h or fails with the
  engine's reset (2026-11-02, "A refused run goes on elsewhere" above).
  A direct peer turn takes the same backup. Its requester waits for the
  replacement turn to answer and receives the refusal if no backup starts.
- Auto threads are left to Auto. Off with `SAGAX_LIMIT_FAILOVER=0`: no move
  at all, including the silent move of a sign-in refusal onto another
  account of the same person. That refusal shows the single reconnect line
  and the turn stays (D-20261206-037). With the switch on, that silent move
  stays (D-20261203-015). Tests:
  `server/usage/limit-reset-time.test.ts`, `server/usage/limit-failover.test.ts`,
  `server/usage/limit-failover-host.test.ts`, `src/lib/limit-failover.test.ts`,
  `server/usage/limit-failover.e2e.test.ts` (fake engines, the reset shortened by
  `SAGAX_TEST_LIMIT_AFTER_RESET_MS`, read only when HOME is the data dir).

## Engine parity: approvals decide in Sagax on every engine (2026-10-19)

Decision: whatever the provider (Grok, Claude, Codex, Gemini, Kimi, pi, local
models), a bot behaves the same. Approve for me never hands the decision to
an engine's own classifier when Sagax can hold the call: Claude runs
Auto-accept edits plus a fixed allowlist (#797), and Grok Auto runs the
Sagax approval gate by default (`server/drivers/acp/grok-approval-gate.ts`,
opt-out `{"off": [botId]}` or `{"bots": "none"}` in
`DATA_DIR/grok-approval-gate.json`). Every call that reaches Sagax goes
through the same `request.opened` path (owner setup #820, member rules
#776-#812, safety review, security keys), whatever the engine.

## A local model's window keeps room for its reply (D-20261212-016)

A model served on this machine or network (`localModel`) announces its window
(#6574). Before each request of a turn, `server/drivers/chat-reply-room.ts`
estimates the prompt (the server's own `prompt_tokens` for the turn's previous
request plus the new messages, figures counted at a token per digit) and, when
it leaves the reply less than its room (the larger of 8k tokens and 15% of the
window, at most a quarter of it and 32k), cuts it with `smallerResend`'s steps:
tool output the model already read, then earlier history, and the newest
round's output last. A reply the window cut off (`finish_reason: "length"`, a
call or an answer) runs nothing: the prompt is shortened, the model is asked to
write in smaller parts, once per step, and a second cut in a row ends the turn
on the cut line of `shared/provider-reply-cut.ts`. A server that cancels a
reply because its shared cache filled is asked again after a backoff, and no
finished tool runs twice. The request never goes to another provider, and
requests to one server are not queued one at a time here: a busy server says
so itself (#5933) and serves interactive work first (#5928). Tests:
`openai-chat-reply-room.test.ts`, `chat-size-limit.test.ts`.

## Antigravity does not hold a turn open to wait (D-20261212-016)

Antigravity keeps its turn open while a timer or a background command of its
own still runs, and the turn then ends at the silence guard. Every Antigravity
prompt ends with `ANTIGRAVITY_WAIT_NOTE` (`AcpSupport.promptNote`, a last text
block of `session/prompt`): no timer or sleep inside the turn, stop background
commands before replying, book the follow-up (wait_until, check_back, a
routine) and end the turn. Its open connection is not always a model request
(`quietConnection: "unknown"`), so the quiet notice and the stuck message say a
connection is open (model, timer or background command) instead of naming the
model; every other ACP engine keeps its words. The note lowers the risk; it
cannot make the engine end its turn. Tests: `quiet-status.test.ts`,
`antigravity.test.ts`.

## Codex Persistent effort

Codex Persistent effort requires an explicit model catalog announcement. Use `modelEffortLevels` and `effortForModel` when reading a refreshed catalog.
If the model stops offering Persistent, the picker and compact editor hide
the saved level and use the model default. The display rule lives in
`displayedEffort` in `src/lib/effort-pick.ts`.
