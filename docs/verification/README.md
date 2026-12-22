# Verifying Sagax

Sagax has one development control surface: `pnpm control:omb`. It is a
thin command-line adapter over `scripts/mcp-server.ts`, so verification uses
the same URL validation, task pinning, bounded transcripts, wait states, and
redaction as external MCP clients.

## Launch

Start a fixture in one terminal:

```sh
node --experimental-strip-types scripts/control-omb.ts launch
```

Run the foreground launcher directly rather than through `pnpm`; this ensures
it receives Ctrl-C and can stop its child before removing the temporary data.

It gives the child a temporary data directory and home, chooses a free
harness/webhook port pair, installs only the repository's fake engine, prints
the URL, PID, data directory, and persistent log path, then stays attached to
that exact child. The parent shell and the user's Sagax data are
untouched. Only `FAKE_CLAUDE_*` variables cross from the launcher's
environment into that child, so a recipe can script the fake engine's mode,
replies and tool calls without writing a wrapper CLI. Live calls add one
exception: `SAGAX_OPENAI_LIVE_URL` crosses when it is a loopback
`http://127.0.0.1:PORT` (the fake GPT-Live that
`node --experimental-strip-types server/testing/fake-openai-live.ts` prints),
and `SAGAX_OPENAI_API_KEY` crosses only with it, so that key can only ever
reach the fake. `SAGAX_CONTENT_ENCRYPTION` crosses too: the fixture seals
transcripts by default, like a real server, and the test suite turns it off
for the checks that read the message database raw
([content encryption](../content-encryption.md)).

Pass the printed URL explicitly from a second terminal:

```sh
pnpm control:omb doctor --url http://127.0.0.1:PORT
```

Mutating commands refuse silent port discovery. This prevents a verification
recipe from sending messages to the user's running app by accident.

## Drive

Use only mapped, tested commands:

- [Chat turns](chat-turns.md)
- [Conversation context compaction](context-compaction.md)
- [Work summaries and engine hooks](digests.md)
- [OpenAI-compatible structured tools](openai-tools.md)
- [Per-bot tool selection and local-model checks](tool-selection.md)
- [OpenCode model variants through ACP](opencode-variants.md)
- [Bot setup, model scope, and file continuity](bot-continuity.md)
- [Reviewed Chief team setup and scoped deletion](team-setup.md)
- [Profile proposal and credential-card lifecycle](proposal-cards.md)
- [Full Access without duplicate approvals](full-access.md)
- [Blocking decisions as actionable cards](decisions-as-cards.md)
- [Exact command allowlist UI and saved rules](command-allowlist.md)
- [Peer approval denial, expiry, and cancellation](peer-approvals.md)
- [Approval notifications on the phone and the Watch](approval-notifications.md)
- [Waiting for an occupied desktop](computer-wait.md)
- [Chat UI, driven headlessly](chat-ui.md)
- [The light model menu](light-model-menu.md)
- [The composer's footer row](composer-footer.md)
- [Chat widgets](widgets.md)
- [Chat widgets: prompts to try with a real bot](widget-prompts.md)
- [Phone web app installation and safe areas](phone-web-app.md)
- [Welcome flow and guided tour](onboarding.md)
- [Channels](channels.md)
- [In-chat team coordination](room-coordination.md)
- [Chief access to additional teams](team-access.md)
- [Engines and Doctor](engines.md)
- [Cline engine and native loopback qualification](cline.md)
- [Claude coordination and turn-scoped tools](claude-tool-lifecycle.md)
- [Native Claude artifacts](claude-artifacts.md)
- [Codex bot instructions](codex-instructions.md)
- [Codex process reuse, lifecycle and latency](codex-warm-process.md)
- [Shared warm-resource caps and 50-person retention load](warm-resource-budget.md)
- [Codex browser routing and native search](codex-browser-routing.md)
- [Codex helper event isolation](codex-helpers.md)
- [Qwen model route selection](qwen-models.md)
- [Named engines: Mistral Vibe, Kiro CLI, Command Code, Devin](named-engines.md)
- [Team backups](team-backups.md)
- [Sharing a whole team](team-sharing.md)
- [The organization library](org-library.md)
- [Preset bots](presets.md)
- [Teams and shared instructions](teams.md)
- [Full workspace backups](workspace-backups.md)
- [Optional company cloud backups](company-backups.md)
- [Organization library: the desktop channel](desktop-library.md)
- [Fleet: many workspaces on one server](fleet.md)
- [Installations screen and the fleet agent](workspaces.md)
- [Hosted workspace sign-in and revocation](hosted-workspaces.md)
- [Sign in with Pulsatrix (Perspicax OpenID Connect)](perspicax-sign-in.md)
- [Slice 7: the Perspicax console admin API, the org audit and the "Open in Sagax" link](perspicax-sign-in.md#slice-7-the-sagax-console-in-perspicax)
- [Shared-workspace trust: loopback, card answerers, decision log](shared-workspace-trust.md)
- [Shared-workspace governance: bot visibility and admin activity](shared-workspace-governance.md)
- [Usage ledger](usage-ledger.md)
- [Bounded built-in tool results](tool-results.md)
- [Memory: recall, upkeep and the tidy-up](memory-layer.md)
- [Spend cap and sell prices](spend-cap.md)
- [Edition loading: every feature on, and the optional enterprise layer](enterprise-license.md)
- [Reliability qualification harness](qualification.md)
- [Owed validation after 0.8.22 (#1895): local automation vs device remainder](owed-0.8.22-validation.md)
- [Owner device runs: blind pairs, phone, inbound voice (#5536): the calendar and the rows](owner-device-runs.md)
- [Blind-pair harness (#5533): frozen grid, scripted pair, fixture judge](blind-pair-harness.md)
- [Fixture phone session: M-1 to M-4 on a simulated phone (#5534)](fixture-phone-session.md)
- [Inbound call synthetic harness (V-1 to V-4, #5535)](inbound-call-harness.md)

`control-omb ui` ([Chat UI, driven headlessly](chat-ui.md)) drives the real
renderer in a headless Chrome by accessible name, so composer sends, transcript
rows, tool chips and server feature flags are provable from the command line.
Other renderer-only behavior—Settings, sidebar drag-and-drop, the VM modal, the
built-in browser panel, and updater UI—is still not proven by the harness. Use
the relevant Electron/package smoke test and state that limitation. Add a map
entry only after the shared control surface can really drive it.

The [switchable local environments recipe](local-environments.md) verifies
creating, switching between and recovering named local environments by hand on
a packaged desktop install; the control surface cannot drive it, so it is not
in the map above.

The [MCP sign-in fixture](mcp-sign-in.md) checks remote sign-in, callback URL
paste-back, MCP tools and logout cancellation through the real settings panel
and a synthetic OAuth provider in a disposable workspace.

The [Whop fixture](whop.md) checks its one-click setup, cancellation, denied
consent, discovery failures, reconnect and disconnect using that same registry
and a synthetic provider, without accessing a real Whop account.

The [Connected Apps OAuth fixture](connected-apps-oauth.md) checks blocked-popup
recovery, safe authorization links and abandoned-account retries through real
renderer components and isolated HTTP routes.

The [desktop server connection smoke](desktop-server-connection.md) mounts the
real Settings connection component in disposable Electron windows.

The [server lookup line captures](server-lookup-line.md) shoot the connect
form's line under the address field in each of its states, both skins, beside
the mockups it was chosen from.

The [remote session card connection captures](remote-card-connection.md) shoot
the card's Connexion row in each of its states (direct, relayed, not measured),
both skins, from the isolated gallery with the real card.

The [failed-runs Inbox notice](inbox-notice-ack.md) proves closing the notice
acknowledges the counted runs on every device, keeps a routine that succeeded
since quiet, and brings back a different routine's failure, in the routines'
words.

The [bot panel opening captures](bot-panel-library-first.md) shoot the bot
panel opening on the Library tab headlessly, both skins and both languages,
beside the chosen mockup.

The [Projects captures](projects-place-and-pages.md) shoot the sidebar with the
switch off (today's, unchanged) and on, the Projects page, New project, a
project's page with its Instructions and Files cards, and a project's
conversation header, headlessly, both skins and both languages.
The [side panel reader captures](side-panel-reader.md) shoot, with the
side-panel switch on, a page and a live claude.ai artifact read in the bot
panel, the Library's claude.ai group and a failure state, before and after,
both skins and both languages.

The [optional organization connection smoke](organization-settings.md) checks
the real Settings panel and production desktop client against a synthetic
Admin server, including cancellation, revocation and unchanged normal startup.

The [embedded server recovery smoke](desktop-server-recovery.md) crashes real
Electron-owned fixture servers, verifies bounded recovery and private access,
and proves quit cancels recovery without replaying an interrupted fixture turn.

The [Tailscale discovery fixture](tailscale.md) checks standalone macOS CLI mode
and HTTP tailnet endpoint refresh without touching a real Tailscale installation.

The [external runtimes recipe](external-runtime.md) proves a bot's standing
comms capability from `external-runtimes.json` against a disposable server and
the fake engine: scope, on-demand token reads, `coordinate_bots` roots polled
through `assignment_status`, and immediate dispatch to a free teammate.

The [VPS recovery fixtures](vps-recovery.md) reproduce preview/startup contention
and Docker-over-SSH timeout cleanup without contacting a real server.

The [live browser fixture](browser-live.md) mounts the real Browser panel with
an explicitly selected native engine and Chrome in a disposable home, covering
watching, takeover, input, and profile switching.

The [local computer launch regression](local-computer-launch.md) starts the
host CUA gate through real Electron in a disposable home, without opening the
desktop app or controlling the user's computer.

The [remote desktop viewer fixture](desktop-viewer.md) checks the bundled
noVNC page, authenticated WebSocket proxy, desktop input, reconnect and logout
against an isolated server, synthetic desktop and VPS SSH forward.

The [bot settings fixture](bot-settings.md) checks profile saves, standing
instructions, history restore, skill/memory refresh, and stale-response isolation.

The [hosted Slack management fixture](hosted-slack-management.md) checks the
agent settings link to Admin: hosted-only availability, the member-readable
route module, and stale-response isolation.

The [chat and settings polish fixture](chat-polish.md) exercises attachment
galleries, opt-in video playback, persisted tool details, and responsive settings
through the real renderer in an isolated fake-engine workspace.

The [rich tables fixture](rich-tables.md) checks Markdown tables and message-scoped
CSV/TSV previews, large-file virtualization, sorting, search, export and keyboard
interaction in a disposable workspace.

The [recent files fixture](computer-files.md) mounts the Files panel with synthetic
digest rows and real message-scoped downloads from a disposable workspace.

The [Data viewer fixture](data.md) checks real DuckDB loading, querying, export,
restart persistence, result history and the full renderer's 100,000-row grid
in a disposable workspace with synthetic data.

The [people invitation fixture](people.md) checks hosted workspace sign-in,
roles and device revocation through the real HTTP API with a stubbed email
service. It does not drive the People settings UI through `control-omb`.

The [sidebar fixture](sidebar.md) checks archive and delete confirmations, their
default focus, keyboard wrapping and focus return against two disposable bots.

The [sidebar attention geometry fixture](sidebar-attention.md) measures the
Active Threads popover's width and inset at each expanded sidebar density in a
headless Electron window, including the compact-density case where the menu
used to cross the window's left edge and lose its title.

The [avatar provider fixture](avatar-providers.md) checks image-provider settings,
keyless local generation, saved-key handling, and safe errors with a local fake API.

The [independent threads fixture](threads.md) checks nested sidebar navigation,
per-thread models, simultaneous direct conversations and thread-scoped Stop.

The [mobile generated-image checks](mobile-generated-images.md) cover native image
attachments and message-scoped download authorization using isolated fixtures.

The [guarded external messages fixture](guarded-messages.md) checks atomic
branch and approval preconditions, retry receipts, and refusal to queue or
steer messages from external interfaces. It also verifies bounded request
lineage snapshots, Chief continuations and exact-execution Stop without
interrupting a newer request.

The [iOS thread checks](ios-threads.md) cover the native thread tree, folder
search and draft isolation using disposable simulators and an offline fixture.

The [iOS Local VM view](ios-local-vm.md) pairs a disposable simulator with an
isolated server, Mobile app sidecar and synthetic Local VM to check on-demand
stills and the per-device computer-access gate.

The [Android stream recovery checks](android-stream-recovery.md) exercise early
stream closure and fallback through disposable HTTP endpoints.

The [iOS transcript checks](ios-transcript.md) cover completed-turn folds,
Hidden activity, and compact webhook messages using bundled offline data.

The [iOS responsiveness checks](ios-responsiveness.md) exercise ordinary chat
typing and navigation during a synthetic busy-fleet stream, plus batched
delivery, compact off-main widget writes and bounded Markdown parse reuse.

The [approval notifications recipe](approval-notifications.md) runs the push
and CompanionCore contracts for per-ask ids, question choice buttons, and
silent `settled` / `notify-withdraw` removal, then lists the physical iPhone
and Apple Watch checklist for #1708. It does not claim a device pass.

The [Android thread checks](android-threads.md) cover the Compose thread tree,
local selection, draft isolation and installable preview APK.

The [Android server pairing checks](android-server-pairing.md) cover server QR
confirmation, manual codes, retries and saved-server identity validation.

The [Android transcript checks](android-transcript.md) cover completed-turn
folds, Hidden reasoning, and compact webhook messages through real Compose UI.

The [Android Live call checks](android-live-calls.md) cover the `/api/live/*`
client, the `live.call` frame, the call manager's state machine, the call bar,
and an emulator smoke against the fixture and the fake GPT-Live.
The [Live calls fixture](live-calls.md) checks the call id on spoken requests,
the one "call" row a finished call leaves, its generated title and the desktop's
record row, against the fake GPT-Live in a disposable workspace. `control-omb`
cannot start a call, so the recipe also calls the harness's own routes. It
proves no real audio, OpenAI key or phone.

The [right-to-left fixture](bidi.md) checks per-block direction in bot replies
and per-line direction in sent turns, with code pinned left-to-right.

The [routines fixture](routines.md) checks confirmed proposals, manual and
scheduled runs, central run logs, List/Calendar views, and bot-scoped routines
using the real renderer and an isolated fake-engine server.

The [interval restrictions recipe](interval-restrictions.md) checks weekday and
time-window limits on scheduled routines in that same disposable fixture.

The [server settings recipe](server-settings.md) checks browser provider sign-in
with an offline CLI and custom-domain validation without touching live accounts.

The [GitHub Copilot engine checks](copilot-engine.md) cover its ACP catalog,
model and effort selection, sign-in detection, and moving a bot between Claude
and Copilot with fake engines.

The [engine library fixture](engines-ui.md) checks onboarding and Settings cards,
responsive layouts, theme contrast, and status refreshes without losing drafts.

The [Claude account recipe](claude-account.md) checks sign-out, cancellation and
retry against an offline Claude CLI confined to a disposable home.

The [provider recovery recipe](provider-recovery.md) verifies real Grok image
transport and Claude authentication against loopback APIs, plus scoped thread
approvals and provider safety errors in an isolated desktop UI.

The [automatic recovery fixture](automatic-recovery.md) checks opt-in, one-shot
backup model dispatch after proven pre-prompt ACP failures, preserving the
conversation, approval level and Stop/new-message precedence.

The [skill approval lifecycle recipe](skill-approval-lifecycle.md) checks Deny,
missing staged records and active-thread deletion in two isolated app windows,
including the surviving conversation and sending again without deleting the bot.

The [Codex account recipe](codex-account.md) checks account switching against an
offline Codex CLI whose identity is synthetic and whose credential directory is empty.

The [ChatGPT plan recipe](chatgpt-plan.md) checks the separate official OAuth
flow, credential rotation, account ownership, and native Responses routing.

The [mention fixture](mentions.md) checks candidate selection, composer highlighting,
sent mentions, multiline scrolling and responsive wrapping in real chat views.

The [Group and Goal Local VM recipe](group-local-vm.md) checks per-speaker
desktop routing, cancellation, and computer authority cleanup.

## Evidence

The [persistence responsiveness benchmark](persistence-performance.md) measures
synthetic message/log bursts and history scans, with isolated chat, visibility
and packaged-worker checks. It is not a production capacity qualification.

The [backup responsiveness benchmark](backup-responsiveness.md) compares in-process
and worker exports using synthetic data, with isolated backup workflow checks.

The [Japanese desktop font recipe](japanese-desktop.md) checks real Firefox and
XFCE glyph rendering in disposable managed desktops, including fresh recreation.

The optional [Podman full-stack acceptance recipe](podman-self-hosting.md)
checks the Compose deployment with a fresh home, fake engine, and two desktops.
It includes workspace ownership, persistence, and proxy authentication checks.

The [Podman Firefox sandbox recipe](podman-firefox.md) checks the capability set a
managed desktop keeps so Firefox can start, with before/after acceptance evidence.

The [Hetzner launch record](hetzner-launch-2026-09-07.md) is a dated self-hosting
run on a disposable VPS: what passed, what was corrected, and what it does not prove.

The [connectors hub measures](connectors-hub-measures.md) record how each
provider CLI exposes the person's connectors, with the scrubbed captures that
`server/testing/connector-fixtures.test.ts` replays through the fakes.

The [connector live check](connectors-live.md) runs once per release on real
sign-ins and real engines; the connector matrix proves the same outcomes on
fakes at every pull request.

The [voice acceptance recipe](voice-acceptance.md) runs the 32-turn full-duplex
call on an isolated server. Pull-request CI gates the synthetic profile.
Release acceptance enforces the same gates against real providers.

The [backup voice row captures](backup-voice-row.md) shoot the voice settings'
backup row in each of its states, both skins, for the person and the bot
panels, beside the mockup it was built from.

Keep the JSON from `wait` and `messages`, the exact command sequence, and the
fixture's printed log path. Evidence must show both the action and the resulting
state. A green unit test alone does not prove a user workflow.

### Topic drawer on narrow screens

Compare the drawer at the same width and theme. Run
`pnpm exec vitest run src/components/TopicDrawer.dom.test.ts` for the interaction checks.

| Width | Theme | Before | After |
| --- | --- | --- | --- |
| 390 | light | [Before](topics/before/topics-390-light.png) | [After](topics/after/topics-390-light.png) |
| 390 | dark | [Before](topics/before/topics-390-dark.png) | [After](topics/after/topics-390-dark.png) |
| 430 | light | [Before](topics/before/topics-430-light.png) | [After](topics/after/topics-430-light.png) |
| 430 | dark | [Before](topics/before/topics-430-dark.png) | [After](topics/after/topics-430-dark.png) |

## Cleanup

Interrupt the `launch` process with Ctrl-C. It stops the exact child it owns and
removes only its temporary data directory. The server log remains at the
printed path. Never kill processes by name and never delete a broad temp root.

## Also

- [Claude cold prewarm](claude-cold-prewarm.md)
- [Connectors card patch past send](connectors-patch-defer.md)
- [Composer: the + menu, clamped inside the window](composer-plus-place.md)
- [Follow-up suggestions in the message box](composer-suggestions.md)
- [Hide bot avatars in the sidebar](sidebar-hide-avatars.md)
- [Cursor secondary monitors](cursor-secondary-monitors.md)
- [Fast decisions card: the name once, the Coming soon rows on the rules](fast-decisions-card.md)
- [Flow superseded tenants](flow-superseded.md)
- [Grok ACP cold start](grok-acp-cold-start.md)
- [HTTP MCP prewarm](http-mcp-prewarm.md)
- [Mtime prompt caches](mtime-prompt-cache.md)
- [Prompt diet](prompt-diet.md)
- [Quick bar: one compact bar, where the bar opened](quick-bar-one-bar.md)
- [Quick bar: pick at once, the bar as the picking pill](quick-bar-pick-pill.md)
- [Remote screen: the refused states (mockup B)](remote-screen-refused.md)
- [Remote session: the bar in the take-over window](remote-takeover-bar.md)
- [Remote session card: the statistics](remote-session-stats.md)
- [Routine smoke](routine-smoke.md)
- [Team isolation](teams-isolation-2045.md)
- [The usage pill stays in the message bar](usage-pill-stays.md)

## Test temporary files

Vitest global setup puts each run under its own `sagax-test-run-*` folder
and passes it to workers and children through `TMPDIR`, `TMP`, and `TEMP`.
Teardown removes that whole folder even when assertions fail. Individual
suites still close their processes and database handles before teardown.
The merge gate prunes abandoned run folders older than six hours, keeping
any whose owner PID still exists, and known legacy test-home prefixes.
Generic Playwright folders from older runs have no ownership marker and
are not swept; new Playwright children inherit the run's temp root.
Check the lifecycle with `node --test scripts/testing/test-temp.node-test.mjs`.
