# Capabilities: plugins, skills, MCP servers and connectors

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## Updates of skills, plugins and connectors; a bot manages them (#4504)

One service knows, for each installed skill, plugin and connector of a
person, whether its source has a newer version, and updates one item or all
of them (`server/capabilities/capability-updates.ts`, the three kinds in
`capability-update-providers.ts`, wired in `server/index.ts`).

- Sources: a plugin follows its marketplace (the existing background pull,
  `MarketplaceBackgroundRefresh.runNow`, and `pluginUpdateAvailable`; notes
  from the plugin's `CHANGELOG.md` section); a skill imported from GitHub
  follows the commits on its folder (`latestFolderCommits`, with the
  person's GitHub access); a command connector pinned to a package version
  (`npx pkg@1.2.3`, `uvx pkg==1.2.3`) follows npm or PyPI. A remote
  connector, an unpinned package and a hand-written skill have nothing to
  update. A source out of reach changes nothing and shows no error.
- Checks: past five minutes after start, then every six hours, and a read
  of the list starts one when the last is older than 30 minutes (plugins
  and skills: six hours); never during a turn, never awaited by a read.
  GitHub: the check reads through the server's wrapper
  (`githubSkillFetch`, without its bare retry), and keeps one budget per
  credential really used (`githubBudgetKey`; no token is one budget for the
  whole server). A rate limit (thrown `rate_limited`, a 429, or a 403 with
  retry-after) pauses that budget until its reset, and a budget stops at 20
  requests left in the hour, kept for the person's own imports. A source read with one person's access is known to
  that person only. A source never reached is `updateUnknown` (no mark; an
  update answers unknown).
- Routes: `GET /api/me/capability-updates` (items and count) and `POST`
  `{keys}` or `{all: true}` (one result per item: updated, current, or
  failed with the reason; a failure keeps the installed version). The
  session's person only, no admin; `apps.ownIntegrations` as for every own
  change. The installed items of the lists the page reads carry
  `updateKey`, `installedVersion`, `availableVersion`, `updateAvailable` and
  `updateNotes` (and `updateUnknown`). A live frame `capability.updates`
  (the count of the person's own GET) goes to that person only
  (`capabilityUpdatesFrameAllowed` in `sseFrameFor`), and only when their
  list changed.
- What the organization declares (imposed or offered, a pinned version) is
  listed with `organization` and `canUpdate: false`: its console decides.
  A person's own item is always theirs to remove or turn off, whatever its
  name (an offered or preset skill an organization package put on a bot
  too). The organization's own item is switched by `PUT
  /api/me/org-capabilities/:id`, whose one verdict is `orgCapabilityLock`
  (imposed stays on); a bot replays that route
  (`capabilities.organization`) and gets its answer.
- A bot's hand: `capabilities.updates` (get lists, set updates),
  `capabilities.organization` ({id or key, enabled}),
  `bot.plugin` (`me: true` for the person's own plugin), `bot.skill`
  (`remove: true`, `me: true`), `bot.skillImport` (`me: true`),
  `connections.mcpServer` and `connections.mcpServerRemove`, and target
  `all` on any bot key for every bot of the person speaking (never another
  person's). The same routes as the page; no card of their own.
- A plugin's version may declare an action it needs from the person (#6409,
  D-20261206-008): its entry in the marketplace manifest
  (`.claude-plugin/marketplace.json`) carries
  `requiresAction: { kind, text, opens, appliesTo }`, read with
  `shared/plugin-action.ts`. `kind` is `"reconnect"`, `"permission"` or
  `"setting"`; `text` is one short sentence (at most 200 characters) that
  says what to do; `opens` is `"page"` (the plugin's page) or an https
  address (its connection or setting); `appliesTo` names the one version
  that needs it, or `"*"` (absent: every version). A declaration that is not
  one (another kind, no text, an address that is not https) raises nothing.
  The card is plain text, never Markdown: the text loses the characters that
  make a link, a picture, code, emphasis, math or a table, and the ampersand
  (a character reference such as `&#58;` would be drawn as the colon it
  names), and a text that holds an address (`://`, `www.`) is refused. The
  plugin's name, the card's title, loses the same characters and its address
  is broken up. `opens` is read with `manifestUrl(value, true)`
  (`shared/manifest-url.ts`: https, no credentials, normalized, at most 500
  characters as written and once normalized); one with a space, a
  newline or more text after it, or one the chat would draw as a picture or
  a player, is refused. The address sits alone on its line as its own link.
  An organization plugin never raises the card (its version is the
  console's), and an installation update raises it for the manager who ran
  it only.
  The listing carries an installed plugin's `requiresAction`; the update
  provider reads it against the version the update lands on
  (`pluginUpdateAction`), so a declaration for another version raises
  nothing. After the update, the service raises it once per person and per
  plugin version (`actionCards`, `capability-updates.ts`) as one keyed
  ask_choice card in the person's conversation with their bot, through the
  item card path of the action-required items (`syncItemCardsIn`,
  `server/turns/person-item-cards.ts`): titled with the plugin's name, it
  says the version and what to do, with the address as its own link. It holds
  no turn, so it waits with the other cards (Today, the pinned row). Its
  dismissal is the card's own, per person: "Done" or "Not for me" clears it,
  and the same plugin version never raises it again.
- Tests: `server/capabilities/capability-updates.test.ts`,
  `shared/plugin-action.test.ts`, `src/components/PluginActionCard.dom.test.ts`,
  `server/routes/capability-updates.test.ts`,
  `server/settings-actions.capabilities.test.ts`,
  `server/skills/skill-update.test.ts`, and the update fields in
  `server/bots/bot-plugins.test.ts`, `server/skills/personal-skills.test.ts`,
  `server/routes/bots-content.test.ts`.

## MCP after a cold cloud start (2026-11-04)

Turn setup can preopen Perspicax before the person's cloud environment is
ready. If its idle session expires before the engine's first `initialize`,
`PerspicaxMcp.relayFrame` reopens once through the entry's single flight and
returns the fresh initialize result with the engine's request id. Reopening
retains the same person, bot and generation, clears the old catalogue and
restores a selected role. It never replays a tool call. Regression:
`server/perspicax/perspicax-mcp.test.ts`.

## Skills follow the dispatched engine (#1987, 2026-11-04)

Real turns project the scoped inventory into their private task folder's
native skill directories (`server/skills/turn-skill-links.ts`), including
organization Flow, personal and bot plugins on a limit backup. Claude keeps
its native plugin loader; other file engines project the same selected
plugin files even when rows were marked native under a Claude primary.
Organization turns await the selected plugin copies in the person's
environment before dispatch, on every engine. Readiness resolves the thread
override and Auto choice for both the engine and skill probes
(`server/routines/routine-readiness-target.ts`). Previews and receipts
remain reads. Regressions: `turn-skill-links.test.ts` and
`start-turn-computer-workspace.test.ts` (temporary files and fake dispatch).

## Agents catalog budget (#1703, 2026-11-01)

The agents `tools/list` wire is pinned and size-budgeted by
`server/drivers/agents-catalog-wire.test.ts`. Default listing stays the full
catalog (Grok, Codex and Pi discover by name, #1314). Measured provider
limits: 128 tools per request (chat-completions), 160_000 UTF-8 bytes soft
ceiling for an agents listing (`AGENTS_CATALOG_BYTES_SOFT_CEILING`). The +2%
ratchet around `BUDGET_BASELINE` still catches accidental growth; raise the
baseline on purpose when a tool lands, do not shorten descriptions only to
squeeze under the old cap.

Past a chat-completions provider's limit, `mountChatTools`
(`server/drivers/chat-mcp-tools.ts`) lists the highest tiers and defers the
rest behind `tool_search` and `tool_call`, so no server is left without its
tools. A limit under two tools has room for neither a tool nor those two:
the mount ends the turn with the reason ("The model's limit of 1 tool leaves
this turn none of its 3 tools, and no room to search them") instead of
running it with no tool. No shipped driver sets a limit
that low (`PROVIDER_TOOL_LIMITS`, 128). Test:
`server/drivers/chat-mcp-tools.test.ts`.

Growth path: `SAGAX_CATALOG_GROUPS=1` lists the chat-turn core plus
`list_tool_groups`, `load_tool_group` and `use_tool`
(`server/drivers/agents-catalog-budget.ts`). Every other tool stays reachable
by group. Claude already has deferred rare tools and the find_tool bridge;
Codex merges families. Prefer groups or an existing lazy path before cutting
copy. Margin per profile is printed by the wire-size tests.

## A local model's compact list (#1276, #5927)

A local model reads the whole request before its first token, so it gets
the compact prompt (`usesCompactPrompt`, `server/context/compact-prompt.ts`):
Pi on a local host's model, and an engine that answers a model server of this
machine or network (`ProviderInstance.localModel`, the "Another server" chat
engine). The agents server lists the heart of a chat turn (the tools Claude
Code loads up front for a bot with no recorded use, the chat-turn core plus
the bot's own pins once its use is known) and `search_tools`,
`describe_tool`, `call_tool`; a big catalog of the bot's own servers lists
only the tools its person's bots use, behind its gate's search
(`compactGateSearch`). Pi mounts it in `buildMcpServers`, the chat engines in
`chatMcpServers` (`server/drivers/chat-mcp-servers.ts`), both through
`server/drivers/compact-mounts.ts`; a call through `call_tool` is read as the
tool it runs on both. A bot or server set to `localPrompt: "full"` keeps the
whole list. Measured on a one-word turn (#5927): 128 tools and 44,218 prompt
tokens before, 42 tools and 18,863 after.

## Tools a bot leaves out of its next conversations (#4527, lots A and B)

Use is counted on every engine under one id per tool, `<server>/<tool>`
(`toolIdOf`, `stepToolId` in `shared/searched-tool-call.ts`): Claude Code's
`mcp__<server>__<tool>`, the ACP engines' `<server>__<tool>`, the agents
tools of the chat engines and Muse Code (`agents_<tool>`), Pi's gateway
call, and the id an engine writes on the step when its title leaves the
server out (`tool` of `item.started`: Codex, the chat engines, Pi's own
extension). A renamed Sagax tool counts as its current name. A built-in
tool and a finding tool (`search_tools`, `call_tool`, `use_tool`,
`tool_search`) are not counted; a call through one counts as the tool it
runs. The bus hands each call to `toolKeepSteps`; a call belongs to the
engine turn that made it, bound to its bot and person by the dispatch
(`toolKeepBindTurn`), so the members of a room never mix their use.

The rule and its store are `server/tools/tool-keep.ts`, one file per bot and
person (tool ids and integers only, removed with the bot). A session is one
conversation of one bot and person until a compaction or a context renewal;
a prompt is one turn started in it. A tool
is left out when it went unused over 10 prompts across at least 2 sessions,
or over 5 sessions, unless it is never pruned (the chat-turn core, approvals
and cards, memory, the finding tools, the Perspicax bridge's core, what a
routine run called, what the tool selection, the session's prompt or a rule
names, the live-call tools on a call). A bot with fewer than 2 sessions of its own evidence keeps the
default listing. The verdict is decided at a session's first turn and kept
for the whole session, so a conversation's tool list never changes under
its prompt cache. It replaced the "20 calls, 12 most used" verdict and no
longer borrows the use of the owner's other bots. Today it feeds the
compact prompt and Claude Code's deferral; lot C applies `leftOut` to every
engine's listing.

A tool is named by a text when the text writes its id in any spelling
(`crm/list_deals`, `mcp__crm__list_deals`), its compound name as a whole
token (`list_deals`, never inside `list_deals_v2`), or a one-word name as
code (`` `deals` ``): a common word of a sentence keeps nothing listed. The
texts are the system prompt, the turn's own text (a routine's instruction
lives there), and the organization's and the person's rules. A tool named
on a later turn of a session comes back from that turn on, for the rest of
the session; the other left out tools stay as the session froze them.

### Lot C: every engine's listing (`server/tools/tool-keep-listing.ts`)

- Claude Code keeps its native tool search (every name listed, rare schemas
  deferred, the session's compact pins loaded); a compact prompt (Pi on a
  local model, a chat-completions engine on a model server of this network)
  keeps its compact listing; the external runtime's 9-tool profile is never
  pruned.
- Codex, the ACP engines, Muse Code, Pi on a cloud model and the
  chat-completions engines get `SAGAX_COMPACT_TOOLS` with core `kept`: the
  agents proxy lists every tool but the session's left out ones, plus
  `search_tools`, `describe_tool` and `call_tool`; Codex still lists each
  family of what stays as one tool. A left out tool runs in the same turn
  through `call_tool`, through the proxy's same guard, and every layer reads
  that call as the tool it runs: Codex (`directoryMounts`), the ACP step and
  permission ask (`agentsSearchedCall`, so an organization Refuse or Ask
  first rule on the tool applies), the chat engines (`searchable`), Pi
  (`searched`), Muse Code (`prefixedToolId`), and the MCP gate under a tool
  selection (`SAGAX_GATE_DIRECTORY`). A bot in Full access is not asked, as
  for a listed call.
- What a turn offers is recorded with its session (`toolKeepOffered`, only
  the tools the bot does not know yet), so a tool never called is counted
  as unused. A room turn passes its conversation's compaction record. Pi's
  own compaction ends a session (`contextRenewed`), as a context renewal
  does on Claude Code, Codex and the ACP engines.
- Lot D, connector servers (a server the person added, the Perspicax
  account): on the same engines the turn carries
  `integrations.connectorsKept` (`keptConnectors`), and each connector's MCP
  gate gets a kept listing (`SAGAX_GATE_SEARCH` with `leftOut`,
  `server/mcp/mcp-gate-search.ts`): every tool listed whole but the left out
  ones, which stay behind the gate's own `search_tools` / `call_tool`. A
  catalog under the floor (12 tools, 14,000 characters) and a URL catalog
  the remote proxy already searches stay as they were; the Codex account
  bridge keeps its pins. A connector's call_tool is read as the tool it runs
  on every engine (`searchedServerCall`; ACP and Muse Code allow it for the
  session for that tool only). Grok keeps its own tool search for
  connectors. Each gate notes the names its server offered
  (`SAGAX_GATE_OFFERED`, a file in the bot's tool keep folder), and the next
  turn records them as offered (`offerConnectorCatalogs`), so a connector
  tool the bot never calls is counted as unused. A searched gate starts
  from its kept tool list (#4394) as a relayed one does.
- The saving is pinned by `server/drivers/agents-catalog-kept.test.ts`
  (agents) and `server/mcp-gate.test.ts` (connectors).

### Lot E: the person's side

The tool selection card (Settings > Developer > Per bot) shows one more row,
"Not listed up front", only when the bot left something out for the person
reading: each tool with its human label (the id in the tooltip), Left out or
Always listed, a switch that keeps it listed always, and "Bring all back".
Read through `toolKeep` of `GET /api/bots/:id/capabilities`, changed through
`PATCH /api/bots/:id` with `{ toolKeep: ... }` alone, and by the bots through
`sagax_settings` key `bot.toolsLeftOut`
(`server/tools/tool-keep-person.ts`). Each person changes their own list only;
no administrator is involved. A change takes effect at the bot's next
conversation: a running conversation keeps the list its session started
with, so its prompt cache is never broken; meanwhile every tool is one
search away. Nothing is said in the chat when a tool is left out.

## Scoped skill discovery and API plugin delivery (2026-10-31)

The turn, preview, Capabilities `promptIndex` and `skills_list` share
`scopedSkillInventory` and `server/skills/skill-discovery.ts`. The prompt renders
it per capability (`server/capabilities/capability-prompt.ts`, lot 3: 4,000 bytes and 30
full entries each, whole files only; past that budget every enabled reference
is still named with its route, never dropped, #3295). An index (an engine that reads
a reference by name) shares one 4,000-byte budget between its capabilities, at least
1,000 bytes each (#4215); whole files keep one budget per capability. Native Claude
plugins stay native.
`skills_list` reads independently of skill authoring and pages by stable
scoped identity. Never restore the plugin scanner's silent 40-file cutoff.
Keep disabled descriptions and staged gists out of discovery, and derive
Me from the turn speaker.
API engines always receive the whole files in their prompt within the same
per-capability budget (Q8 C, say then fill, 2026-11-01), read through the
same checks as `workspace_read`: with both retrieval tools allowed they are
named by alias and the tools reach the rest; tools off, they are named by
file name and the prompt is all they get. File engines keep path delivery.
Preserve native file paths separately from aliases. The
organization's Flow reaches every engine (lot 3). Plugin hooks and LSP stay
out of non-Claude discovery; say so rather than claiming they execute.
The live plugin scan stays bounded per turn; durable metadata under
`DATA_DIR/plugin-metadata/` (built on install/update/config, dropped on
remove; a file or directory stamp change is a miss) keeps references beyond
that bound discoverable through `skills_list`. A miss uses the bounded scan,
is partial only when that scan stopped early, and queues one rebuild after
the turn; never rebuild inside the turn. `workspace_read` uses the same
selected plugin folders as discovery (Flow included on every engine). A partial or unreadable inventory is explicit in the
prompt, list and receipt.
`workspace_read` also resolves exact `skill-library/<name>/SKILL.md` and
`plugins/<name>/...` aliases, rechecking the current enabled assignment,
integrity and shadow winner. Engine switch and failover keep the same
selected skill bytes and per-person dependencies when the backup engine can
use the same retrieval tools.
Contract, preserved strengths and subsequent lots:
[`docs/plans/2026-10-31-grok-convergence.md`](../plans/2026-10-31-grok-convergence.md).
Lot 2 evidence: [`docs/plans/grok-convergence-engines-evidence.md`](../plans/grok-convergence-engines-evidence.md).

## Capabilities: one word for what a bot receives (2026-10-30)

The owner chose one notion for everything a bot receives on top of its
engine: a **capability** (fr « capacité »): a plugin, a skill, an MCP server,
a connector of an engine account, a Perspicax Role, Pulsatrix Flow. The page
that was Connections / Connecter des applications / Connected apps / Apps is
**Capabilities** (fr « Capacités ») everywhere: sidebar pill, palette, title,
iOS, server errors, the bot's prompt lines, sagax_help and the docs site
(`apps/docs/content/docs/connected-apps/`, path kept). Words, shared with
Perspicax (`docs/design/lexique.md` there):

- Source: where a capability comes from (a Git marketplace, Perspicax, the
  person's engine account, a file of the person, the Sagax catalog). The
  Sources tab lists marketplaces.
- Scope: This bot, Me, Organization (fr Ce bot, Moi, Organisation). Today
  the toggle names these three scopes. Me is the default; a bot panel
  opens This bot. Organization is offered to the installation manager.
- State: available, installed, on, to connect, update offered, set by the
  organization, offered by the organization, not served by this engine.
- Never « plugiciel »: a plugin is a plugin in both languages.

Rules kept by `src/locales/words.test.ts` ("names the Capabilities page and
no retired tab"): no English string says Connections, Connected apps,
Plugins →, Manage > Advanced, > Manage or Managed on Grok; no French string
says Connecter des applications, Applications connectées, plugiciel, Gérer >
Avancé or Géré dans Grok. A text that sends the person somewhere names a tab
that exists: Capabilities > Discover, Installed, Providers, Pages, Sources.
Grok's cloud connectors are listed from Grok's own catalog and say « Non
vérifiable » (Sagax cannot check them). `plugins.claudeOnly` says what a
non-Claude engine really gets (skills, commands and agents, the
organization's Flow included, in the prompt index on a file engine; on Grok
and API engines, when skills_list and workspace_read are allowed, whole
files in the prompt and those tools for the rest; hooks/LSP stay on Claude).

## Capabilities: personal references and complete plugins (lot 2, 2026-10-30)

`PersonCapabilities` (`server/people/person-connections.ts`, legacy export
`PersonConnections`) keeps MCP, GitHub, plugin records/config values and
skill references in `principals/<pid>/capabilities.enc`. Its first read
migrates `connections.enc` only if the new file is absent. A corrupt new
file never falls back or overwrites it; an empty new file never revives
old connections. Keep the existing file/AAD compatibility tests.

- `BotPlugins` uses the same installer and update calculation for bot and
  Me; `personalPluginStorage` encrypts Me records and namespaces credential
  picks by person. `/api/me/plugins` and `/api/me/skills-library` derive
  the person only from the session (solo: the local operator), never from
  a query/body id. Me and a bot's owner manage their own scope without an
  admin permission. Sharing a marketplace remains organization impact.
  Skill commands resolve the actual local operator in solo mode and the
  active speaker in organization mode, without an owner fallback.
- `selectPluginScopes` chooses current folders Organization > Me > Bot.
  `scopedPluginFolders` and `scopedPluginMcp` feed execution and the receipt.
  Missing copies claim no name. Bot-private installs stay in their owner's
  environment when another person speaks through a shared bot.
  `workspace_read` resolves these same folders for the active turn's speaker,
  including Me skills. Organization prompts publish the copied sandbox paths
  (`/workspace/sagax-plugins/<name>` and `/workspace/sagax-capability-skills/me`);
  only these exact mounts have absolute aliases in `workspace_read`. An
  unselected mount cannot fall back to a stale workspace copy.
- #4082: a plugin's skill, command and agent text that names
  `${CLAUDE_PLUGIN_ROOT}` or `${CLAUDE_PLUGIN_DATA}` names the environment's
  paths when the turn's commands run there (`/workspace/sagax-plugins/<name>`
  and `/workspace/sagax-plugin-data/<name>`). Every engine reads plugin text
  on the server, from a turn copy so rewritten (`plugin-agent-tools.ts`):
  Claude loads it with `--plugin-dir`, and `turnPluginFolders.ts` hands it to
  `workspace_read`, to the whole skills an engine without files receives and
  to the native skill links of file engines. The copy synced into the
  environment carries the same text, so a command that reads a skill file
  there sees the same paths (`sandbox-plugins.ts`, which also makes the data
  folder). Hook commands use the same rewrite (`lifecycle-hooks.ts`).
- MCP declarations are private execution data, stripped from native plugin
  folders and public lists/packages, then mounted separately. Commands
  cross `sagax-stdio` into the turn person's environment on org servers;
  solo uses the actual installed root. The per-frame relay revalidates
  the current install. Existing namespace, environment, address and MCP
  policies apply. Keep bin files needed by those sandbox commands.
- `InstallationPlugins` restores complete sanitized copies from the old
  marketplace records at startup and after install/update. It serves
  agents, commands and skills to file engines; newly declared commands
  use the same sandbox relay. MCP already mapped into config keeps its
  switches, bot selections and OAuth: the complete copy cannot bypass
  those settings. Reinstall is Update, rather than an already-installed
  409; transient concurrent-update conflicts remain meaningful.
- Skills library defaults on. `PersonalSkills` owns one verified source
  referenced by all the person's bots. A saved Me skill is reviewed by
  the person; a changed-on-disk or disabled file is not indexed. The same
  source supports explicit /name commands. Me names replace lower-scope
  bot prompt entries and managed native links without changing that
  bot's stored switch; imposed org skills win. The per-capability index
  and its consolidated budget follow in lot 3.
- For a private guide or companion file, `workspace_read` checks the turn's
  current assignment, enabled state and package contents on the server.
  A saved path stops working when access ends or its revision is retired.
  The bot can read the guide while its computer is offline. Steps that use
  that computer still require it. At the next environment sync, the server
  checks the personal library marker and refreshes an older copy.
- Validation: `capabilities-scopes.e2e.test.ts` drives the real HTTP routes
  for two bots and all three plugin scopes; personal-skills, plugin scope,
  install, receipt, integrity and native-link tests cover isolation.

## Built-in plugins: REA (2026-11-06)

Sagax ships plugins of its own, on for every bot. The first is REA
(https://github.com/morluto/rea, MIT, npm `rea-agents`): reverse
engineering of binaries, .NET assemblies, APKs and JS/Electron bundles,
plus runtime observation.

- One constant: `shared/builtin-plugins.ts` (`REA_VERSION`, `REA_PLUGIN`).
  The desktop uses `npx -y rea-agents@<REA_VERSION> mcp`. The sandbox runs
  the version and Node runtime baked into `/opt/sagax/rea` by
  `deploy/sandbox/Dockerfile`, outside the mounted workspace. Both use
  `REA_MCP_INPUT_SCHEMA_PROFILE=compact` and leave
  `REA_MCP_OUTPUT_SCHEMA_PROFILE` unset (#3181). When bumping REA, check the
  Node requirement and NOTICE, and rebuild the image to run the offline
  MCP startup smoke test.
- Never interactive: `npx -y` and `npm_config_yes` answer npm, the update
  notifier is off, and the Hopper first-run demo/license dialog is a macOS
  window REA waits for a bounded time (`REA_HOPPER_DEMO_DIALOG_TIMEOUT_MS`,
  10 s) before the tool call answers an error. Sagax never runs
  `rea-agents setup`: the mount is Sagax's own, no harness config changes.
- On by default: `WireBot.builtinPlugins[id] === false` is the only off.
  A bot saved before a built-in existed has no entry and has it on (no data
  migration). PATCH `builtinPlugins` takes known ids with booleans
  (`parseBuiltinPluginsPatch`), merged into the bot's map; permission
  `bots.behaviour`; settings action `bot.builtinPlugins`; zip `settings`.
- Mounts: `scopedPluginMcp` appends `builtinPluginMcp(bot)` last (an
  installed server keeps its name), as scope `bot`, key `builtin:<id>`, so
  `mountPluginMcp` mounts it like any plugin server: on the desktop as is,
  on an organization through `personalStdioIntegration` in the person's
  sandbox (whose relay re-resolves the same entry).
- Missing runtime: on the desktop `builtinRuntimeMissing` looks `npx` up
  on PATH (cached 60 s). Missing: no mount, and the row keeps its place
  with reason `needs_runtime` ("Needs Node.js 22.23 or later"). An
  organization does not check: the sandbox relay answers the error.
- The list: `resolveBotCapabilities` adds one `plugin:bot:builtin:<id>` row
  (`builtin: <id>`, source Sagax with the version); the pluginMcp loop turns
  it on with its mounts. Plugins > Installed draws the icon chip, the
  translated description (`capabilities.builtin.<id>.description`) and a
  switch (`onToggleBuiltin`: updateBot, flush, reload). There is no
  Capabilities tab in the bot panel (2026-11-01): `CapabilitiesTab` is the
  list Plugins > Installed draws.
- Tests: `shared/builtin-plugins.test.ts`,
  `server/capabilities/builtin-plugin-mounts.test.ts` (spawn mocked),
  `server/capabilities/capabilities.test.ts`,
  `src/components/bot-settings/CapabilitiesTab.test.ts`. Gallery:
  `bot-capabilities.html?rea=on|off|missing`.

## The person's organization products, per bot (#4359)

- On a server linked to Perspicax, the This bot scope lists the bot owner's
  products (the Me scope's list, `personProducts.list` as that person, the
  ones not `not_served`) as rows of form `product`, key
  `product:bot:<id>`, scope `bot`, with the bot's own switch. The window
  writes it like a built-in's (`botSwitchPatch`, one bot PATCH).
- On by default: `WireBot.products[id] === false` is the only off, so no bot
  loses a product by the upgrade. PATCH `products` takes product ids with
  booleans (`parseBotProductsPatch`), merged into the bot's map; permission
  `bots.behaviour`; settings action `bot.products`.
- Enforced on the server in `PerspicaxMcp.relay`, the one path of every
  engine frame and native call (`bot-products-filter.ts`): an off product's
  tools leave tools/list and api_search, a call of one (or api_describe,
  api_lookup, an api_plan step on it) is refused before Perspicax with the
  sentence that offers to turn it on, api_list marks it `off_for_this_bot`.
  A tool's product is the longest known id its name starts with, then `_`.
- A family (api_list `group`, several products sharing `<group>_query`,
  `_write`, `_action` and task tools) is resolved per call with Perspicax's
  own mapping: api_describe of the call's `resource` or `action` gives its
  `api`, of a task tool its `target` (kept per bot with api_list). A task
  tool of an off product leaves tools/list; the shared tools leave it only
  when every product of the family is off. A Flow action (`flow_action`) or
  routine (`flow_run`) is resolved by Perspicax's own card of it (`flow`
  describe: an action's tools and products, a routine's steps) and refused
  only when it reaches an off product, in a family or not.
- An `identity` sweep (alone or as an api_plan step) skips the off products:
  they leave its `apis`, which is filled with the bot's other known products
  when the call names none; a call naming only off products is refused, and
  an answer row (`matches`, `lookups`, `errors`) of an off product is dropped.
- Not covered: a Perspicax agent run (`agent_run_start`, an
  `agent_automation_*`) runs on Perspicax under the person's own grants, not
  under this bot's switches.
- A solo server, another person's bot or a list that cannot be read: no row.

## Plugin skills follow the products the bot is served (D-20261119-087, #5105)

- The marketplace's one plugin holds skills ranged by product. A product
  skill names its product and the api_list ids it needs in its SKILL.md
  frontmatter (`metadata.product`, `metadata.apis`, ids separated by spaces;
  `readSkillMetadata`, `shared/skill-md.ts`). A skill without
  `metadata.product` is the platform's and always stays.
- A bot is served every API id its last api_list lists and every family
  (`group`) with a listed member, less the products turned off for it
  (`botProductsOff`, #4359). A product skill stays when every API it names is
  served; one that names none, when its product id is
  (`server/plugins/product-skills.ts`).
- One place: `scopedPluginFolders` (`server/index-leaves/scopedPluginFolders.ts`).
  A folder holding a skill the bot is not served is given as a copy without
  that `skills/<name>/` folder (`pluginFolderCopy`,
  `server/plugins/plugin-folder-copy.ts`, the same copy the Claude role and
  environment rewrites use), under `<data>/engine-policies/plugin-skills/`.
  So Claude's `--plugin-dir`, the skills index, `skills_list` and
  `workspace_read` of the other engines, the native skill links of file
  engines and the copy in the person's environment all read the same skills.
  The copy's `installed` names the installed folder wherever an install is
  matched by its folder (`installedPluginDir`: `pluginFolderCapability`,
  `scopedPluginMcp`, the bot's Plugins list).
- What is served is the api_list `PerspicaxMcp` already reads per bot for the
  product names (`servedApis`), no call of its own. The turn prepare
  (`apiListForTurn`, `perspicaxTurnPrepare.ts`) waits for it, at most 4 s,
  when none was read for the bot yet or when the turn's tools/list differs
  from the one of the last read (a product given or taken away); otherwise
  it is read beside the turn every 30 minutes as before. A switch of the bot
  applies at the next selection.
- The answer is also kept per tools/list (4 per bot, 30 minutes): a bot that
  alternates between two roles takes back the answer of the role it returns
  to, with no read. A read that failed, or did not answer within the wait,
  is kept 60 s for that tools/list: until then no turn reads it again or
  waits for it (#5325).
- Unknown (a solo server, no read yet, or a read that did not answer): the
  folders stay as installed. No card, no setting, no init.
- Tests: `server/index-leaves/scopedPluginFolders.test.ts` (every engine,
  the platform skill, a product taken away and given back),
  `server/plugins/product-skills.test.ts`, `server/perspicax/perspicax-mcp.test.ts`
  (`apiListForTurn`).

## Capabilities: one resolved list per bot (lot 1a, 2026-10-30)

One server function says, for ONE bot and ITS engine, everything the bot
receives on top of its engine, read from today's stores with nothing
migrated and nothing a turn mounts changed: `resolveBotCapabilities`
(`server/capabilities/capabilities.ts`), served by `GET /api/bots/:id/capabilities`
(`server/routes/bot-capabilities.ts`, member scope `orgDirectory`, the
handler checks `viewerBotLevel`; `?engine=<instanceId>` previews another
engine), by the console admin API's `GET bots/{id}/capabilities`
(`server/org/org-admin-bots.ts`, lot 1d: the same list for the console person,
manager in reach or the owner by `own-bot`, `docs/org-admin-api.md`) and by
the main bot's `sagax_settings` get `bot.capabilities` (read only).
Every screen reads this list (Capabilities > Installed in the
bot's scope, the iPhone, the Perspicax console's bot
sheet). Keep these rules, covered by `server/capabilities/capabilities.test.ts`,
`shared/capabilities.test.ts` and `server/routes/bot-capabilities.test.ts`:

- The contract is `shared/capabilities.ts` (`Capability`, `BotCapabilities`):
  form (plugin, skill, mcp, connector, role, flow), source, scope (bot, me,
  organization, installation, account), state (on, off, to_connect,
  imposed, not_held, not_served, reserved, unverifiable), `reason`, what the
  engine receives (`engine`) and the MCP names it mounts (`mounts`). The
  desktop, iOS and the console read these field names: add fields, never
  rename one without saying so in the PR. Names are readable
  (`shared/readable-name.ts`, moved from `src/lib/installed-model.ts`);
  `key` is stable and never shown; no id in a name.
- One engine matrix, `engineReceipt` (shared/capabilities.ts), for the
  resolver and the texts: Claude loads plugins whole (`--plugin-dir`:
  native); other engines with files read plugin skills, commands and
  agents through the turn's per-capability file index; engines without
  files (`ENGINES_WITHOUT_FILES`, which `supportsWorkspaceFiles` reads)
  always receive whole instruction files from the same selected scopes
  (`server/capabilities/capability-prompt.ts`, Q8 C): named by alias with those tools
  for the rest when `skills_list` and `workspace_read` are allowed
  (`skillDiscovery`), by file name when the tools are off. The organization's Flow reaches every
  engine through this contract (lot 3). MCP is `mounted` by an
  engine with files, `proxied` by Sagax for one without, `none` without
  `customMcp`.
- An installed plugin record is historical, not proof of ownership. Fold
  an installation MCP server or library skill into a plugin only when its
  current `source` matches the marketplace and exactly one record claims
  that name. A replacement or an ambiguous claim keeps its own row, with
  one mount. Read library provenance even while the library is off. Flow
  name priority follows the actual bot folders passed to Claude, never an
  enabled record whose copy is missing.
- The list and the turn use the same functions (`server/turns/turn-mounts.ts`):
  `engineServerMcp` and `serverMcpAsPerson` (this installation's servers,
  `engineMcpServers` / `mcpServersAsPerson`), `personalMcpPrecheck` (the
  person's own servers, `mountPersonalMcp`), `turnPluginDirs` and
  `turnPluginPromptDirs` (`pluginDirsFor`, `turnCapabilityPrompt`). The fixed
  `perspicax` account mount is added by the turn and capabilities paths. The
  test "a turn mounts exactly what the list says" checks, for Claude, Codex
  and Grok, that the MCP names and plugin folders a turn gets equal the
  list's capabilities that are on (or imposed) and received. Change one,
  change both through these functions.
- The viewer stands in for the speaker of a turn: their own MCP servers,
  their GitHub connection, the Roles they hold (`not_held` otherwise, C-5).
- What used to be silent is a row with a reason: a personal server whose
  name another server of the turn has (`name_taken`, C-18), an
  installation server a command on an organization server (`host_command`),
  refused by the policy, left out of the bot's own list, waiting for
  GitHub; a plugin "Everyone" whose library skills reach no bot
  (`library_off`, `not_assigned`, C-2); the organization's Flow held back
  (`guard_off`). An installation server that needs a sign-in is still
  mounted (state on, `connect.reason: sign_in`); a personal one is not
  (`to_connect`). A plugin "Everyone" folds its servers into its row.
- `promptIndex` reports the exact prompt bytes, file count and omissions
  per capability (`Capability.promptIndex`) and in aggregate, from
  `capabilityPrompt` fed by `scopedSkillInventory`: 4,000 bytes and 30
  full entries per capability, whole instruction files for chat engines, paths
  for file engines, never a cut file; references past the budget are listed
  by name with their route (`named`), never dropped (#3295). Oversized files
  do not prevent smaller files or another capability from being served.
  Preview and receipts do not touch native links.
- Linked Flow has one row `flow:organization:pulsatrix-flow`, combining
  product and tenant instructions and the installed signed pack digest.
  An official GitHub `pulsatrix-flow@pulsatrix` installation is an alias,
  never a second mount and never a way around the organization's Flow switch.
- Grok's account connectors are a static catalog: `unverifiable`, never
  "connected".

## Personal capability storage (lot 2, 2026-10-30)

`PersonCapabilities` (`server/people/person-connections.ts`, also exported under
the existing `PersonConnections` name) owns one encrypted
`principals/<pid>/capabilities.enc`: MCP servers, GitHub, installed plugin
state, plugin configuration and assigned library skills. Existing connection
routes use that same store. The first successful read of `connections.enc`
writes version 2 atomically and keeps the encrypted original for recovery.
An existing new file always wins, including an empty document; a corrupt
new file is never replaced from the legacy copy. A store that cannot be
decrypted is never overwritten. #4155: a `capabilities.enc` that holds
legacy-sealed bytes (the lot 5 start copies `connections.enc` there) opens as
the legacy document and is sealed again. When the store does not open with the
key there is, the GitHub status says so (`code: "store_sealed"`) and Connect
GitHub again keeps the old file beside as `capabilities.enc.unreadable-<ms>`
and saves the new account in a new store; with no key this launch
(`code: "store_unavailable"`) the account is kept and Connect is not offered;
when that key is the desktop's own (its saved keys could not be read, which only
this app's local page can see), the card offers the existing Reset saved keys.
Every surface reads that one verdict: the Sources row says the saved account
cannot be read, and the GitHub plugin's server row is `github: "unreadable"`
(never `missing`), whose detail points to the GitHub plugin's page. A
vault key file that cannot be read is never replaced by a new key; one that
holds no key is kept beside as `mcp-oauth.key.invalid-<ms>`.
The cause that repeated after each update (#4155): a device-flow sign-in
through a GitHub App (an `Iv1.` client id, organization override or
`SAGAX_GITHUB_CLIENT_ID`) gets a user token that ends after 8 hours plus a
refresh token, and Sagax kept only the token, so the account showed "GitHub
refused this token" within hours. The connection now keeps `refreshToken`,
`expiresAt`, `refreshTokenExpiresAt` and the app's `clientId`;
`GithubConnect` renews the token 10 minutes before its end (a timer, set for
every saved connection at each start), before a status probe or a turn's
environment sync, and once after a 401, then saves it and puts it in the
person's environment like a new sign-in. A refresh finished after a
disconnect or a new sign-in never writes over it. An OAuth App's token does
not expire and is stored as before.

Plugin records share `server/capabilities/capability-plugin-state.ts`. `BotPlugins` takes
an optional scoped storage adapter; `personalPluginStorage`
(`server/plugins/person-plugins.ts`) keeps its state and values encrypted and its
source files under that person's `capability-plugins/`. It writes no
plaintext `state.json` or `config.json`. Credential selections use a
`person:` namespace so a person and a bot with the same id cannot share a
selection. Forgetting that scope removes plugins and their values while
preserving the person's other capabilities and GitHub connection.

## Capabilities: three config stores (lot 5, 2026-11-01)

Eleven legacy capability config files become three stores. Inventory and
deprecation window: `shared/capability-stores.ts`
(`CAPABILITY_STORE_INVENTORY`, `CAPABILITY_ROUTE_DEPRECATION` until
2027-11-01). Design and file map: `docs/migration/capabilities-stores.md`.

- Bot: `bot-capabilities/<botId>/capabilities.json`
  (`server/bots/bot-capability-store.ts`). Absorbs
  `bot-plugins/<bot>/state.json` and `plugins/config.json`. Plugin source
  trees stay under `bot-plugins/<bot>/plugins/`.
- Person: `principals/<pid>/capabilities.enc` (lot 2). Legacy
  `connections.enc` is backed up and retired after verify.
- Installation: `installation-capabilities.enc`
  (`server/capabilities/installation-capability-store.ts`, vault key, AAD
  `sagax installation-capabilities v1`). Absorbs marketplaces state,
  skills-library index, org-flow and org-capabilities state, and
  `config.json` mcpServers. Org and marketplace GitHub tokens stay in
  `github-credentials.enc` (`migrateGithubCredentials`); lot 5 only marks
  those sources migrated.

Migration at boot: `migrateCapabilitiesStores`
(`server/capabilities/capabilities-store-migration.ts`), same shape as
`migrateGithubCredentials` (backup `.capabilities-l5.bak`, write new,
verify, retire to `.migrated`). Idempotent; crash-safe; sealing and person
isolation preserved. Bridge:
`server/capabilities/installation-capability-bridge.ts`. Optional `capabilityStore` on
`BotPlugins` and `installationStore` on `PluginMarketplaces`.
The installation store holds the ORGANIZATION's library index only
(`skills-library/`): `server/skills/skill-library.ts` consults the bridge for
that root alone (`installationLibraryBridge`). A person's Me library
(`PersonalSkills.root`, `principals/<pid>/capability-skills/index.json`)
and every other root stay on disk under their own directory; never route a
per-person or per-bot root through the installation bridge (2026-11-01:
two persons' Me skills collided and leaked into the room prompt). The
one-time repair `skills-library-person-split` returns entries a dev build
misplaced. Regression: `server/skills/skill-library.test.ts` ("library roots"),
`server/org/org-harness-commands.e2e.test.ts` (two persons, Me skills and
personal MCP secrets apart from each other and from the installation).

Canonical routes: `GET /api/me/capabilities`,
`GET /api/installation/capabilities` (plus the lot 1 resolved
`GET /api/bots/:id/capabilities`). Legacy `/api/me/connections`,
`/api/marketplaces`, `/api/skills-library` and related fragments stay as
aliases with `Deprecation` / `Link` / `Warning` headers
(`server/capabilities/capability-route-deprecation.ts`). Tests:
`server/capabilities/capabilities-store-migration.test.ts`,
`server/capabilities/capability-route-deprecation.test.ts`. Bot package store shape:
`docs/bot-package.md`.

## Connections: a Bots tab and one search (2026-10-29)

Browse Bots is Connections' Bots tab, right after Discover (Discover · Bots
· Installed · Providers · Pages · Sources, `CONNECT_APPS_TABS`). The tab is
`BotCatalogPane` with `tabLabel` (its pages' back row says Bots; its home has
no back row and no search). Everything stays: categories, Featured, Shared
with me, My Bots, Organization, Templates and their tools, the xAI Bot
Marketplace, View all, a bot's page, Open. Discover's Browse Bots link opens
the tab. Every link to Browse Bots (`openBotCatalog`, New bot's and the
wizard's Browse templates, an install link) opens Connections on that tab
(`pluginsPage: "bots"`, Templates through `botCatalogTarget`); the
standalone window (`BotCatalogModal`, `botCatalogOpen`) keeps its content.
Browse Bots' lists are read once by Connections
(`useBotCatalogSources`) for the tab and the search.

One search sits under the title and the scope, on every tab
(`ConnectAppsSearch.tsx`, model `src/lib/connect-apps-search.ts`). It looks
at plugins, apps, skills, MCP servers, bots (mine, shared, organization),
templates (xAI Bot Marketplace too), published pages and sources, groups the
matches by kind, and replaces Discover's and Browse Bots' own fields (one
option, one place). With text, the results take the tab's place; empty, every
tab shows its list. A result opens its page or its tab and empties the field.
Keyboard: arrows, Enter, Escape empties (then Escape steps back or closes as
before). The tabs' own filters (category pills) stay in their tab. Tests:
`src/lib/connect-apps-search.test.ts`, `src/components/PluginsPanel.gestures.test.ts`,
captures `scripts/capture/bots-tab.mjs`.

## A bot installs plugins, attaches MCP servers, rotates a routine's webhook key (2026-10-29)

`sagax_settings`: `bot.plugin` installs, updates, turns off or removes a
plugin of a configured marketplace for one bot (`/api/bots/:id/plugins`) or
for every bot (`everyone: true`, `/api/marketplaces/:m/plugins/:p`, the
organization's card on an organization server), as Connections does.
`bot.mcpServer` {name, attached} attaches or detaches one server (the handler
reads the bot's list; none means every server). `routine.webhook` reads a
webhook routine's address (no key in it: the key is a Bearer header) and,
with "rotate", gives it a new key that waits for the person to copy once in
the app (Show the token): a bot's replay of `POST /api/webhooks/:id/rotate`
(`x-sagax-bot-act`, or a bot act session) keeps the key pending
(`WebhookManager.rotatePending`) and never answers it. Tests:
`server/settings-actions.test.ts`, `server/triggers/webhooks.test.ts`.

## Web search with the person's own key (2026-10-26)

Decision: an engine with no web search of its own (OpenAI-compatible
endpoints and the local models served through them, Groq, Mistral,
Cerebras, MiniMax, the xAI API, pi, Cline, a custom ACP agent) searches with
the person's own provider: Brave Search, Exa, Parallel, Firecrawl, or their
SearXNG (base URL, optional key).

- Settings > Models and voice > Web search (`WebSearchSettings`): provider,
  key, Verify. The person's own setting, no admin right, also on an
  organization server (`/api/me/web-search`, `server/routes/web-search.ts`).
- The key is sealed with the vault key (AES-256-GCM, AAD `sagax web-search v1`,
  `server/web-search/store.ts`): `<data>/web-search.enc` solo,
  `principals/<id>/web-search.enc` per person on an organization server;
  left out of workspace backups. An answer carries `keyConfigured` and the
  last four characters, never the key.
- The tool is `sagax_web_search` (agents catalog,
  `server/drivers/agents-web-search-tools.ts`). It is shown only when the
  turn's engine has no native search (`server/web-search/native.ts`:
  Claude Code, Codex, Cursor, Antigravity keep theirs everywhere; Grok Build,
  Gemini, Qwen, Kimi, OpenCode, Droid and Hermes keep theirs unless an
  organization turn withholds their host tools) and the turn's person
  (speaker, or a routine's payer) saved a ready provider
  (`SAGAX_WEB_SEARCH`, a local file read, no network). An engine with its
  own search is never given it.
- `/api/internal/web-search` (`server/routes/web-search-internal.ts`) reads
  the key from the store and adds it to the HTTP request
  (`server/web-search/providers.ts`), through the one search step a research
  shares (`server/web-search/person-search.ts`). The key is never in the tool's
  arguments, its result, an error, a log line, the prompt or the transcript.
  Results come back in `wrapUntrusted("web search", ...)`.
- `sagax_settings` `connections.webSearch` reads it (configured or not) and
  sets the provider or the SearXNG address, or forgets it; it refuses a key:
  the person pastes it in Settings.
- On an organization server a SearXNG address must resolve to public
  addresses (the server's own network is not a member's to reach); a solo
  server may use one on localhost or the LAN.
- Tests: `server/web-search/*.test.ts`, `server/routes/web-search*.test.ts`,
  `server/drivers/agents-catalog-web-search.test.ts`.

## A person's own connections, plugins and skills (organization mode, 2026-10-02)

Owner report: in production nobody could add the GitHub MCP, log into GitHub or
install plugins. Why: the server-wide MCP list was admin-only, hidden with
Connected apps, shared one token by all and ran commands on the host;
`claude plugin ...` typed by a bot hit the host Bash denial whatever
`SAGAX_CLAUDE_ALLOW` said; skills routes were admin-only; the environment
had no gh. Keep these rules, each covered by `server/org/org-connections.e2e.test.ts`
(OC-1 to OC-9), `server/people/person-connections.test.ts`,
`server/org/org-person-connections.test.ts`,
`server/github/github-connect.test.ts`, `server/bots/bot-plugins.test.ts`,
`server/turns/plugin-turn.test.ts`, `server/bot-plugin-act.test.ts`,
`server/sandbox/sandbox-stdio-mcp.test.ts`, `server/sandboxd.test.ts` or
`src/components/settings/MyConnectionsSettings.test.ts`:

- Settings > Mes connexions (organization server only,
  `organizationHidesSection`): `/api/me/connections`, `/api/me/github/*`,
  `/api/me/mcp/servers/*` (`server/routes/person-connections.ts`), the
  session's person only, member scope (CLIENT_ALLOW, `orgDirectory`).
- One encrypted file per person (`principals/<pid>/capabilities.enc`,
  AES-256-GCM with the mcp-oauth vault key; `server/people/person-connections.ts`)
  holds their own MCP servers, GitHub token, plugin state and skill
  references (`connections.enc` migrates at first read); OAuth sign-ins live in
  their own `principals/<pid>/mcp-oauth.enc` (one `McpOAuthManager` per
  person, `ownsState` routes `/api/mcp-oauth/callback` to it). No answer
  carries a token. An app that registers no client but reads client identities
  gets this server's public one (`server/mcp/mcp-client-identity.ts`, #9766).
- iCloud calendar (#9803, `server/calendar/icloud-connection.ts`): one more
  entry of that same file, an Apple Account and an app-specific password.
  Apps > Add > Add a connection opens iCloud Calendar for the signed-in
  person. My connections shows the Apple account returned by the status
  route. Manage access opens the Apple Account site. The password input
  is cleared before awaiting the request, even when iCloud refuses it.
  `PUT /api/me/icloud-calendar/credentials` asks `caldav.icloud.com` who the
  account is, then saves it; a refusal keeps the connection there was. `GET`
  and `DELETE /api/me/icloud-calendar` read its state and revoke it, for the
  request's own person only, on a solo server too, with no admin. A revoke
  (or an account deletion) during the check wins over it. The password is in
  no answer, and the credentials route is off for bots' tools. Nothing reads
  the calendar yet. Tests: `server/calendar/icloud-connection.test.ts`,
  `server/routes/icloud-calendar.test.ts`, `server/icloud-calendar.e2e.test.ts`.
- A personal server mounts for the turn's person only (`mountPersonalMcp`:
  the speaker, the owner for a routine; the workplace decision's person),
  never under a name already taken, never while it needs a sign-in, a token
  or GitHub. A remote one must resolve to a public address, or live on one of
  the two places that belong to that person: their own Tailscale network (a
  MagicDNS `*.ts.net` name or an address in `100.64.0.0/10` /
  `fd7a:115c:a1e0::/48`), over `http://` as much as `https://` there, while their
  own node is on that network; or a port on their own computer (`localhost`,
  `127.0.0.0/8`, `::1`, written as such), over `http://` only, while their own
  computer is connected here. One rule, `server/people/personal-mcp-path.ts` (names and ranges, no
  DNS), which reads an address with `isTailnetAddress` from
  `shared/phone-transport.ts`, the same answer the phone transport gives for an
  inbound connection: a second copy of that test drifts, and an address of that
  range written inside an IPv6 one (`::ffff:100.64.9.9`) then reads as somebody
  else's private address. Answered per person by
  `server/people/personal-tailnet.ts`, which reads
  that principal's own sealed tailnet store (`server/bots/bot-tailscale.ts`) and
  never wakes their computer: another person's network is never an answer, and
  every other private range stays refused. The exception is granted by the TEXT
  of the address only (`personalMcpRoute`, the one function the check
  `personalMcpAddressAnswer` and the mount both read): an ordinary name whose
  DNS answers with a tailnet address is dialled by the host, so it is refused as
  `private_address`, node or no node, whenever that DNS changes. A `*.ts.net`
  name saved by a person with no connected node, or on a launch with no path
  into their network, is what it was before this rule, a public name (a
  Tailscale Funnel) the host dials when its DNS is public, over https only; any
  other answer reads `tailnet_off`, or `route_not_ready` when their node is up.
  That store answers only while its
  last look is recent (`TAILNET_SIGHTING_MS`, a day), and what renews it is a
  live sighting, their own Tailscale page or a call that came back through
  their node (`notePersonalTailnetSighting`), never the calendar: a node that
  died stops reading as connected on its own, and its tool calls answer
  honestly until then. Saving and mounting are two answers of that one rule: a
  mount also needs a path into that network (`dialable`, `tailnetRouteReady`,
  wired from this install's server environments at the first question,
  `server/index-leaves/personalTailnetRoute.ts`), because the engine connects
  from this host and this host has no node on their tailnet. The path is `server/people/personal-mcp-route.ts`: a listener bound
  to 127.0.0.1 with an unguessable path per mount, which opens the call inside
  that person's own server environment (`server/sandbox/sandbox-tailnet-dial.ts`,
  again sandboxd's signed stdio stream) and speaks it there through the proxy
  their node runs, with `CONNECT` and TLS for an https address. What the person
  saved stays what they saved and only the mounted url points at that loopback
  path, so their address never travels in an url an engine holds, and one
  mount's path answers for that person and that server alone. A path alone opens
  nothing: every call presents its person's route key (`ROUTE_KEY_HEADER`), a
  secret issued per person and per conversation (bot and thread), handed to the
  engine in the mounted server's headers and dropped before the call goes on; a
  call without it, or with another person's, answers 404 and dials nothing. A
  key is bound to its person, not to the conversation it was handed to: it opens
  any path that person holds, and no path of anyone else. A path answers only
  while the server it stands for is still in its person's list as it was
  (`TailnetRouteWiring.saved`, asked at every call): removed, turned off or given
  another address, it answers 404 from the next call on, and its paths are
  forgotten, whatever engine still holds them. A key lives as long as the engine
  that holds it may still use it, not for one
  turn: every turn of a conversation is handed the same key, so an engine kept
  warm across any number of turns still reaches its server, and the key leaves
  only after a day with no turn and no call (`MOUNT_IDLE_MS`) or at the person's
  own bound (`MAX_KEYS_PER_PERSON`: a key no call ever presented leaves first,
  then the one used longest ago, never another person's). A key that left is
  replaced at that conversation's next turn, and because the key is part of the
  engine's launch contract like any header of theirs (no mask in
  `withoutTurnTokens`), the new value launches the engine again: no engine is
  left holding a key that opens nothing. The key is for this route only: this
  server's own MCP client refuses an `endpoint` a legacy event stream names on
  another origin, for every server, so its posts and their headers never leave
  the origin a server was mounted for (`server/mcp/mcp-http.ts`), and a redirect
  that leaves that origin goes without the key (`server/public-fetch.ts`). Each
  person holds at most `MAX_MOUNTS_PER_PERSON` paths, a new one past that dropping that
  person's own oldest, never a path another person holds. What follows the
  token in a request is their server's path, byte for byte (a trailing slash
  and an empty segment included). What their answer
  advertises is said again as a path of this route, in both places it appears:
  the `endpoint` event of a streamed answer (resolved by the client against the
  loopback origin, so a bare path there loses the token and answers 404, while
  their own address would leave the route) and a `Location`. The token written in
  front is the one that stands for the address being advertised: an answer naming
  this mount's own address (its origin: scheme, name and port) keeps this mount,
  and one naming another machine of their network, or this same name on another
  port or scheme, gets a path of its own for
  that address (an `advertised` mount, which never takes the place of the path an
  engine holds for a server name), because one token stands for one address and
  the call that follows would otherwise be dialled on the wrong machine of their
  network. Such a path stands for a machine (scheme, host, port), with the path
  and query their answer named riding after the token, so a stream that names a
  new session in every answer keeps one path; every new path sweeps the map
  first, and one server holds at most `MAX_ADVERTISED_PER_SERVER` of them, a new
  one past that dropping that server's own oldest and never a path another
  person holds. An address off their network is dialled by the engine from this
  host, so it passes the private address check first (`personalMcpHostRefusal`):
  a public one is left exactly as it arrived, and any other refuses the answer (a
  `Location`: 502 with the reason; an `endpoint` event: the stream fails and the
  event is never passed on). What an answer names is read as a client reads it,
  against the path that was asked, and a `Location` is checked whether or not
  the caller sent a `Host`. The stream is read by
  `server/people/sse-endpoint-rewriter.ts`, which fails closed and judges an
  event whole, as a client does: its lines are held from the first `data:` one
  until the empty line that ends it (only an empty line does; one holding a
  space or a tab does not), so the `data:` line may come before the `event:`
  line. A byte order mark first, a carriage return alone as a line end, an
  endpoint on several lines, a field name in capitals or a field line too long
  to read never pass an address unread. What it holds is bounded: an event with
  more data than the bound goes out unheld, and the stream ends if that event
  then says `endpoint`; a line that may still name a field and passes the bound
  before it ends ends that stream. It runs in the process every person's turns
  run in, so it reads each byte a bounded number of times however their server
  cuts its stream (one byte per chunk included): a line's kind is told by its
  first bytes, a held line is joined and decoded once, a part is answered in the
  turn it came in, and after each share of work the stream waits for the event
  loop's next turn. A refused stream raises its error once: the parts queued
  behind the refusal are let go unread. The answer to a request that asked for a stream is read
  as one whatever type it claims, and a compressed stream is refused (the
  request asks for none). This reader is the second lock; the first is the
  client's own same-origin rule above. No answer of a person's server can stop
  or hold this server: every error of their socket and of the parser reading
  their answer is heard on that one call (`forwardCall`,
  `server/people/personal-mcp-response.ts`), which ends with a reason while one
  can still be said (502, or 504 when nothing answered in
  `PERSONAL_MCP_RESPONSE_MS`) and with a cut connection after the answer's
  headers went out, never with an answer ended as if it were whole. A plain
  answer is bounded in size (`MAX_REMOTE_MCP_BYTES`, refused once in the same
  way) and in silence; a streamed
  one is never cut for being quiet. A
  redirect inside their own address (the usual 307 from `/mcp` to `/mcp/`) comes
  back as this mount's loopback path, and this server's own client follows it:
  `guardedFetch` asks a redirect that stays on the origin of its first request
  the way that request was asked, and checks and pins every other, which is a
  plain read: no configured header, session or body goes with it, and a request
  that is not a read stops there with a sentence naming the address
  (`RedirectedAwayError`). So the posts
  that follow a Streamable HTTP
  server or an SSE one keep a token and reach the path their server named, at the
  address their server named. The sign-in of one of their servers
  (metadata, authorization server, token endpoint) is fetched from this host as
  well, and an address written as a tailnet's is never this host's own request
  there (`server/people/personal-mcp-fetch.ts`, the fetch of each person's OAuth
  manager, `server/index-leaves/personOAuth.ts`): it passes the address check as
  a person's own address, then takes the same path a tool call takes
  (`throughTailnetRoute`), and with no node of theirs or no path it fails before
  anything is dialed. And their network is sighted
  when their answer comes back under 500, not when the local pipe opens: their
  proxy takes a connection even while their node or their MCP server is gone,
  and answers 502 itself, and such a failure must not renew "connected" for
  another day. Without the path
  the address is saved and stays out of the turns, never mounted onto an
  address nobody can reach. The check answers with its reason, and the row
  words that reason: `private_address` (an address private to this server),
  `tailnet_off` (their own network is not connected), `route_not_ready` (their
  network is up and this launch has no path into it yet). The three are three
  different things for the person to fix, so a tailnet address is never labelled
  a private address. A port on their own computer has three more, each a
  different thing for the person to do: `computer_off` (their computer is not
  connected here), `computer_network_off` (its option "Route traffic through
  this computer" is off) and `computer_outdated` (the app on it is from before
  it could open such a port). The route `computer` is that loopback text,
  answered by `personalOwnComputerState`
  (`server/index-leaves/personalOwnComputer.ts`) from their own tunnel and their
  own option and nobody else's, afresh at every ask (a computer that came back
  or left is a live fact) and stored like any other answer, so their rows read
  it; a name
  whose DNS answers loopback is this host, never their computer, and stays
  refused as `private_address`. Such a port is mounted only in a turn whose
  network leaves from that computer: its Workspace fixed there and this server's
  egress proxy attached (an Auto turn gets none, since it may leave that
  computer mid-turn); any other turn leaves it out as `computer_only`. It is
  mounted only for an engine that gets that proxy (`ownComputerMcp` in its
  capabilities): Claude Code and Codex carry it in their own environment, and
  ACP, Pi and Muse Code pass the turn's proxy URL and credential in the
  configuration for the facade of that server (`facadeNetworkEnv`,
  `server/drivers/network-proxy.ts`). The facade uses them in its environment.
  The engine that launches it can read that configuration and keeps its
  existing network environment. The chat engines (an
  OpenAI-format provider, a local model) do not get it: their tools ride a
  shared warm session mounted before a turn has its proxy. For them the turn
  leaves the server out as `computer_engine`, no port of that computer is
  opened for it, and the bot's capabilities row reads it as not served by this
  engine with that reason. It is
  handed to the engine as `person-local.sagax.invalid.`, which that person's
  desktop tunnel answers by opening `127.0.0.1:<port>` on their machine
  (`server/desktop/desktop-egress.ts`): `127.0.0.1` and `localhost` sit in the
  turn's `NO_PROXY`, and a name under `.invalid`, written with its final dot,
  never resolves anywhere, so the call stays on their computer or fails; the
  audit line carries the name, never an address. That name is not a way into
  their loopback. The mount tells the egress proxy which ports of their computer
  this turn mounted (`ownComputerPorts`, an empty list included, also when the
  mount returns early), and the proxy asks their desktop only for one of those,
  with that person's own credential: another port, another thread, another
  person's key or a turn that mounted none is refused before any desktop is
  asked. The list is kept per bot, but the proxy's credential is the thread's
  and the person's, so the check is per thread and person: another bot of the
  same conversation, working for the same person, reaches a port one of them
  mounted. A person's servers are theirs whatever the bot, so nothing of
  anyone else's is reached that way. The
  request then carries a mark (`own: "personal-mcp"`), and the desktop side
  (`electron/desktop-tunnel.mjs`, `ownMcpVerdict`) opens its own loopback for
  that marked request only, straight and never through the system proxy, on
  `127.0.0.1` then `::1`, and never on a port of the Sagax app itself
  (`appPorts`, its own server, and the ports it always listens on beside it,
  such as the origin gateway of a managed Mobile app sidecar); every other request for
  loopback is refused there as before. Before this, the desktop refused
  loopback whatever the server asked; now it opens any other port of its own
  loopback for a marked request. A Sagax server already runs commands on that
  computer for a turn that works there (the desktop bridge), so it gains
  nothing it did not have.
  The tunnel is one person's (their session and their desktop's secret), so
  the mark never reaches another person's computer. The network option is not
  walked around: "Route traffic through this computer" off refuses this
  connection on both sides like any other, and "Local network only" opens it.
  An app that reads the mark says so on the tunnel's handshake
  (`x-sagax-tunnel-opens`); one that does not is `computer_outdated`. Their
  server is asked under `Host: 127.0.0.1:<port>`, the address it listens on, so
  what it names from that Host (a `Location`, the `endpoint` of an event
  stream) is said again under the tunnel's name (`ownComputerAddress`, the
  stream read by `sse-endpoint-rewriter.ts`): an engine dials loopback on its
  own machine, and would otherwise follow it to the Sagax host. An engine that
  tunnels plain http through `CONNECT` reaches the same port under the same
  rule, with the Host it wrote. Their answer travels through the same bounded
  pipe as the tailnet route's (`pipePersonalMcpResponse`): one that has not
  started within `PERSONAL_MCP_RESPONSE_MS` ends with a 504, a cut answer cuts
  the caller, a plain one is bounded in size and in silence, and no error of
  their server or of the caller can reach the process. A facade that sends
  plain http through the proxy follows a redirect that stays on the origin of
  its request (`plainHttpProxyFetch`), so the usual 307 from `/mcp` to `/mcp/`
  answers. https cannot work under that
  name, so it is refused at add (`https_on_computer`), and an OAuth sign-in is
  probed from this host, so a server there uses a token or no sign-in
  (`oauth_on_computer`). The add and edit forms word a refusal from its `code` with
  the same `capabilities.reason.*` keys (plus `https_required`, `unresolved`,
  `https_on_computer` and `oauth_on_computer`), the server's sentence only as a
  fallback
  (`personalServerError`). A server the check leaves out of a turn is named once
  in that turn's MCP section, with its reason (`mountPersonalMcp` returns
  `leftOut`, `customMcpPrompt` words it), on the direct and the room turn alike.
  Checked at add and, cached per person with its reason
  (`personalHostCheckKey`, so the capabilities list reads the same answer), at
  mount. A cached answer for an address of their network dies the minute that
  path arrives: the person's node was up the whole time, and the mount would
  otherwise stay out of their turns for the five minutes an answer is kept.
  `SAGAX_PERSONAL_MCP_ALLOW_PRIVATE=1` is for a lab or a test only. Two more paths are
  the person's saved choice (`via` on the entry, `shared/personal-mcp-via.ts`),
  never read from the address alone: a private address saved without it stays
  refused. `{path: "enrolled", hostId}` is a port of a computer they enrolled
  for remote access, written as that computer's own loopback;
  `{path: "network"}` is a private IPv4 or IPv6 address of their network, or a
  `.local`, `.lan`, `.home.arpa` or one-word name. `personalViaState`
  (`server/index-leaves/personalViaPath.ts`) answers for the person of the turn,
  afresh at every call, whether each is open: a computer they enrolled
  themselves and online, never one a colleague shared (`enrolled_off`); their
  own desktop tunnel (`network_computer_off`), with "Route traffic through this
  computer" on (`network_routing_off`). The rules a bot meets on those computers
  apply unchanged: Always, Never, the bots a
  computer is kept to (`path_not_allowed`), and Ask every time: the turn's first
  call raises the card, never the mount, and the answer is the turn's
  (`deviceAskContext`), a refusal included. Both ride the per-person loopback
  route of the tailnet path (`attachViaRoute`), so every engine gets a local
  address and a key bound to that person, server, address, path and
  conversation. A call to an enrolled computer holds the person's remote session
  for its length (`connectPort`, `remote-port-stream.ts`), audited by port: that
  path carries one call at a time, answers 405 to a listening stream and refuses
  the `sse` transport (`sse_on_enrolled`). A network call is opened by the Sagax
  app on their computer, never by this host. Neither can open a sign-in page
  (`oauth_on_path`), and a path not ready when the turn's wait ends is listed as
  starting. The
  person's own listing says `tailnet: true`, `ownComputer: true` or `via` (with
  the enrolled computer's name), and My connections names that path
  once, on the row of the server that takes it; while the mount leaves the
  server out, the same row says which of those states it is (`pathState`, read
  from that cache) instead of "connected". A command runs in the person's
  server environment through
  `sagax-stdio` (`server/sandbox/sandbox-stdio-mcp.ts`, sandboxd's signed stdio
  stream), never on the host; without server environments it is refused.
- A server-wide MCP command is never added (403 `org_host_command`) nor
  mounted (`withoutHostCommands`) on an organization server.
- Connecter GitHub (`server/github/github-connect.ts`): always the device
  flow first (a link and a code, owner 2026-11-08), with Sagax's built-in OAuth
  App (`server/github/builtin-client.ts`); `organization.githubClientId` from
  Settings > Organization, then `SAGAX_GITHUB_CLIENT_ID`, override it. A
  pasted token is a fallback only, under Advanced, offered by the bot only
  when the person asks or the device flow fails. The token goes into the person's environment for gh and git
  (`githubSandboxArgv`, through `SAGAX_GH_TOKEN`, never the argv), into their
  personal servers with auth `github` or with auth `none` on a GitHub address
  (`#3392`, `personalMcpPrecheck`: the plugin rule of `#3385`; without a
  connection the server is left out and the turn says so,
  `githubWithheldPrompt`), and into Sagax's own fetches for them
  (private skills, private marketplaces), and since 2026-10-28 into the
  GitHub plugin's MCP server (its `${GITHUB_PERSONAL_ACCESS_TOKEN}`, see "Providers
  > GitHub" below). One connection per person. `#1775`: `GET /api/me/connections`
  and `connect_github` call `probeStatus` (GitHub `/user`); a 401 Bad credentials
  sticks as `state: "error"` with `login` (Reconnect, never a healthy Connected)
  until a new connection or disconnect. Network blips keep Connected. Tests:
  `server/github/github-connect.test.ts`.
- Organization access tokens: since 2026-10-28 the organization's labeled
  credentials of the one list (`server/github/github-credentials.ts`, owner `org`),
  changed by an organization admin through `POST /api/me/github/credentials`
  `{ scope: "org" }` (a bot through `act` on that route). `PATCH
  /api/org/settings` no longer takes `githubTokens` and `GET /api/org` no
  longer lists them. `server/org/org-github-tokens.ts` stays as the reader the
  migration uses.
- Plugins (`server/bots/bot-plugins.ts`, `/api/bots/:id/plugins/*`): per bot, the
  owner or a person with manage changes them, use reads. One marketplace
  list (`server/plugins/plugin-marketplaces.ts`, 2026-10-09) serves both install
  scopes of Connections: everyone (a plugin's MCP servers and skills,
  `/api/marketplaces`, `apps.marketplaces`) and one bot (the whole plugin,
  the scope toggle "For <bot>", `src/lib/plugin-scope.ts`). A member adds a
  marketplace through the bot route and it joins that list (the
  organization's policy still applies); removing it from a bot uninstalls
  its plugins there and takes it off the list only for a workspace manager
  or the person who added it, once no bot nor workspace install uses it
  (the workspace route answers 409 `in_use` while a bot does). Each bot's
  older marketplaces moved into the list at boot (`migrateBotMarketplaces`,
  a clashing name gets a suffix, installs kept; tests
  `server/bots/bot-plugins.test.ts`, `server/routes/bot-plugins.test.ts`). A
  marketplace known only by its marketplace.json address cannot install on
  a bot (422 `manifest_only`). Added or fetched again through a bot, a
  private marketplace reads with the credential that bot picks for it (the
  one list, on the GitHub plugin's page), else the person's GitHub connection, then
  their other credentials and the organization's; the bot listing says
  `hasToken` (a pick), never the token, and `updateAvailable` when
  the marketplace offers another version or other files (Install again
  updates in place, its switch kept). A bot zip restored on a new bot takes
  its marketplaces into the list the way the migration does, without one
  the organization does not allow. Sagax clones the
  marketplace (git with the actor's GitHub token in an extra header, only the
  server's proxy, certificate and git config variables), copies a plugin
  without links, hooks, `.mcp.json`, `.lsp.json`, `bin/` or those manifest
  keys. Claude loads each enabled plugin with `--plugin-dir`. Every other
  harness of that bot gets the same enabled skills and commands in the skills
  section of the turn prompt. Hooks, MCP, LSP and bin stay stripped. A bot
  installs, updates, enables, disables and removes a plugin through `act`
  (plugins actions: list, add marketplace, install, set enabled, uninstall,
  remove marketplace), not an engine CLI. `organization.pluginMarketplaces`
  (any by default, or a list of owner/repo, owner/* or https URLs; PATCH
  `/api/org/settings`) applies to marketplaces and to a plugin's own repository.
- Skills routes (`/api/bots/:id/skills*`, `skill-template`) are member scope
  on an organization server: use reads, owner or manage changes; an import
  from a private repository reads with the person's GitHub connection.
- Library tab: Files | Skills (`bot-settings/LibraryTab.tsx`) and a link that
  opens Connections on that bot (`togglePlugins` with `botId`); there is no
  Plugins tab any more (`src/components/plugins/BotPluginCard.test.ts`).
- Who manages them: the person, with no admin. The Sagax permission
  `apps.ownIntegrations` is the only rule (`ownIntegrationsRefusal` in
  `server/index.ts`: a member without it reads, and every change answers
  `403 { error: "forbidden", permission: "apps.ownIntegrations" }`; plugins
  listing `canChange: false`). The Perspicax field `sagax_integrations` is
  ignored if an older Perspicax still sends it (removed 2026-10-30: no
  `managedByAdmin`, no `viewer.integrationsManagedByAdmin`, no notice).
  `run_command` in their environment and on their desktop refuses the
  engines' plugin, MCP and extension subcommands
  (`enginePluginCommandRefusal`, `server/people/person-integrations.ts`). The tool
  result tells the bot to install through Sagax `act` plugin actions. The
  check is a courtesy: a turn loads only what Sagax keeps. `/plugin` and
  `/mcp` are managed for everyone. An organization admin changes a person's
  bot plugins and skills for them.
- An organization admin lists and removes another person's connections
  (`GET /api/org/people/<principalId>/connections` and
  `POST .../connections/revoke`, `server/org/org-person-connections.ts`): admin
  scope, `orgAdminCaller` (a service loopback is not an admin), not in
  `CLIENT_ALLOW`. A solo server answers 403 `identity_perspicax`. The list
  names MCP servers (hostname or command only), the GitHub connection
  (login, never a pending `userCode`) and plugins on bots that person owns,
  with kind, created date and last stdio use when a session is open. No
  token, env value, argument, header name or path. Remove deletes the
  stored credential, forgets that server's OAuth entry, stops the stdio
  child (`closePerson`) and writes `connections.revoke` (category `people`)
  only when something was removed. One target that is missing is 404 with
  no audit; remove-all of nothing is 200 and no audit.
  Tests: `server/people/person-integrations.test.ts`,
  `server/perspicax/perspicax-link.test.ts`, `server/org/org-person-connections.test.ts`,
  OC-7, OC-8 and OC-9, `MyConnectionsSettings.test.ts`,
  `PersonConnectionsSection.test.ts`.

A change under `server/` needs the server image redeployed (sandboxd is the
same image); `deploy/sandbox/Dockerfile` (gh, node, npm) needs the sandbox
image rebuilt.

## Connections: one page, one place per subject (2026-10-27)

Owner's redesign (after #1153 and #1194): "Manage plugins and skills" moved up
into Connections, which is now one page (`src/components/plugins/ConnectAppsView.tsx`,
wired in `PluginsPanel.tsx`; iOS `ConnectAppsPage.swift`): the title with
"N connected", the install scope, then five tabs (since 2026-10-28:
Discover, Installed, Providers, Pages, Sources). No sub-page repeats a tab
(the old home, Manage and a section opened alone with View all are gone).
Tests: `src/components/plugins/ConnectAppsView.test.ts`,
`src/components/PluginsPanel.layout.test.ts`, `src/lib/installed-model.test.ts`,
`src/components/plugins/OrgSourcesAccess.test.ts`,
`src/components/settings/MyConnectionsSettings.test.ts`; captures:
`scripts/capture/connect-apps-grokbot.mjs` (`--role admin`, `--scheme light`;
gallery `connect-apps.html?view=manage|org-settings`).

- Discover (where a person lands; `DiscoverView`): the catalog that can
  still be added (`discoverItems`: not installed, no engine connector; an
  app a conversation needs stays until it connects), its search with
  Browse Bots beside it, every category pill, View all in place.
- Installed (`InstalledView`): one line per thing (`installedEntries`,
  `src/lib/installed-model.ts`): rows with the same readable name
  (`readableName`: "github-github" is "GitHub"), the same MCP address or a
  parent plugin fold into one entry with its logo (`providerMark`), what it
  brings ("app + 2 connectors", "plugin (marketplace) · 3 skills"), its
  state and a "..." menu: Update, For which bots, Remove. Private skills
  follow, only when there are some. The MCP surface opens here.
- Providers (`AccountsView`): a pill per service (All, then each engine
  with connectors: Claude, Grok, ChatGPT once the server lists Codex's, and
  My MCP servers; fewer than two services, no pills). The engines'
  connectors grouped by engine (`HarnessConnectorGroups`), each card naming
  its service; the person's own MCP servers (`MyMcpServers`, organization
  server); Claude Code on this computer (solo). The "What your engines
  reach" panel is gone. Providers was called My accounts until 2026-10-28
  (tab id `providers`; the old id `accounts`, in a `togglePlugins` page or
  `normalizeConnectAppsTab`, still leads there). GitHub is not a provider
  (2026-10-29): no pill, no card; see "GitHub: on the GitHub plugin's
  page" below.
- Pages (`PublishedPagesSettings personal`, 2026-10-28, owner: pages get
  their own tab, nothing about pages stays in Providers): "Your pages" with
  Audience, Share, versions and Delete, and the empty line when there are
  none. A link to `togglePlugins` page `pages` (Settings search, old
  Settings > Pages links) opens it. iOS keeps the pages in Settings >
  Published pages.
- Sources (`SourcesView`): a GitHub connection row first (a link to the
  GitHub plugin's page, 2026-10-29), the marketplaces (add, list, fetch
  again, remove, who sees each), then for an organization admin the allowed
  marketplaces (`OrgSourcesAccess`). The GitHub OAuth App's client id is in
  Settings > Organization (`OrgGithubApp`). Settings > Organization shows one
  link to Sources (`togglePlugins` page `sources`, also an old link to
  `organization.plugins`).
- "N connected" (`connectedTab`) opens Installed, or Providers when only
  engine connectors are connected (#1194).
- Every empty section is hidden. iOS has the same tabs (segmented) and
  pills (All, Claude, Slack, My MCP servers); its GitHub card is under Your
  connections.

## GitHub: on the GitHub plugin's page (2026-10-28, moved 2026-10-29)

Owner: Sources showed a GitHub section beside the GitHub plugin already
Connected in Installed ("that should be only marketplaces"). One GitHub
connection, the person's own (`server/people/person-connections.ts`,
`/api/me/github/*`), serves every use: private marketplace clones, gh and
git in their environment, private skills, and the GitHub plugin's MCP
server. It sat in Providers > GitHub (#1550) until the owner asked "Why is
GitHub listed as a provider?" (2026-10-29): Providers keeps the engines'
connectors and My MCP servers only.

- Where: the GitHub plugin's page (`GithubAccountSection`, first on the
  detail page of `githubPluginKey`: the marketplace plugin named github,
  else one whose server reads the GitHub account, an installed one
  first), in both scopes, installed or only listed in Discover. With no
  such plugin in any marketplace, a page of its own (`{ page: "github" }`)
  with the same section; it turns into the plugin's page once the
  marketplaces answer. Connect GitHub, the account, More credentials, Add a
  credential, Rename, Replace secret and Remove are all there.
- Every link goes through `openGithub` (PluginsPanel): Sources' GitHub
  connection row (`SourcesView`, shown whenever the connection is in
  reach), the private marketplaces' "Open the GitHub plugin", the MCP
  server page of a server that reads the account. Texts (UI, server errors,
  the bot's prompt line when a GitHub server is withheld) say "the GitHub
  plugin's page (Connections > Sources > GitHub connection)". iOS never
  listed GitHub under Providers (its GitHub is in Sources).

- The GitHub plugin (claude-plugins-official) ships its server with
  `Authorization: Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}`. Sagax never
  expanded it, so the row said Connected for nobody's account. Now
  `server/github/github-mcp-token.ts` replaces that placeholder (also
  `GITHUB_TOKEN`, `GH_TOKEN`, in headers or env) at each 1:1 and room turn
  with the turn person's GitHub connection (`githubAccountToken`: the
  person's connection on an organization server, the operator's own
  credential solo, never the organization's), never in config.json. `GET
  /api/mcp/servers` says `github: "connected" | "missing"` for that viewer;
  the Installed row and the server's page follow it, with "Open the
  GitHub plugin".
- Connection (organization server): `MyGithubConnection`, one Connect
  GitHub for everyone, with no admin step: the main button is always the
  device flow (an error says so with Try again), the token only under
  Advanced, collapsed.
- A load that meets a proxy's bare 502/503/504 (Sagax restarting behind
  Caddy during a deploy) is asked again (`retryTransient`); a failure is one
  plain line (`readableError`), never the raw status.
- One list (`server/github/github-credentials.ts`, `github-credentials.enc`, vault
  key, AAD `sagax github-credentials v1`, out of workspace backups): labeled
  credentials owned by a person (principal id, `local` solo) or by the
  organization (`org`, marked Organization). `GET/POST
  /api/me/github/credentials` (`server/routes/github-credentials.ts`, member
  scope): a person adds, renames, replaces and removes their own with no
  admin; the organization's need an organization admin. No answer carries a
  token (label, last 4). The list is only for what the GitHub account cannot
  reach (another GitHub organization, another git host).
- Each marketplace reads with the GitHub account by default (Automatic: the
  person's connection, their credentials, the organization's, a label or
  login naming the repository's owner first). A row shows a small selector
  only when the person has another credential (`PUT
  /api/bots/:id/plugins/marketplaces/:name/credential`, owner or manager;
  `PUT /api/marketplaces/:name/credential`, the workspace's managers;
  `credential` on add). The listing carries `credential: { chosen?, used? }`
  (what read it last). The former token routes (`.../token`, `token` on add)
  are gone: a credential is added on the GitHub plugin's page and picked.
- Migration at first use (`migrateGithubCredentials`): `org-github-tokens.enc`
  (ids and labels kept) and `marketplace-tokens.enc` (each token becomes an
  `onlyWhereChosen` credential of the person who added it, else the bot's
  owner; the workspace's become the organization's) move in; each
  marketplace keeps the same effective credential; idempotent; the old files
  are removed after the new one is written. Tests:
  `server/github/github-credentials.test.ts`, `server/routes/github-credentials.test.ts`,
  `server/bots/bot-plugins.test.ts`, `server/github/github-mcp-token.test.ts`,
  `src/components/plugins/GithubAccountSection.test.ts`,
  `src/components/PluginsPanel.gestures.test.ts`,
  `src/components/plugins/ConnectAppsView.test.ts`. Captures:
  `scripts/capture/github-plugin.mjs`, `docs/screenshots/github-plugin/`.

## Capabilities on iPhone and iPad (lot 1c, 2026-10-30)

Library > Capabilities opens the server's one resolved list on the iPhone
and iPad (`BotCapabilityList`, `ios/Sources/CompanionCore/BotCapabilities.swift`).
It shows scope, state, source and the engine's receipt summary, including
whole files omitted by the prompt budget. Each capability shows its own
file/byte budget, and Flow shows the loaded pack and its version (lot 3), in
this same list: no new tab. Keys and bot ids never appear. Unknown
future fields and values remain decodable. The view's identity follows the
bot, so a different bot creates a fresh state model.

`BotCapabilitiesModel` calls existing plugin, server, Role and skill routes
for switches that `canToggle` allows. Skill enablement still opens the skill
text for review. A disabled installation server and a library whose feature
is off stay unchanged. Sidecar pairings use the existing bot-plugins surface
gate. Tests: `ios/Tests/CompanionCoreTests/BotCapabilitiesTests.swift`.

## Capabilities: the same resolved list on desktop (lot 1b, 2026-10-30)

Bot panel > Capabilities and Capabilities > Installed in a bot's scope read
`GET /api/bots/:id/capabilities` through `useBotCapabilities`
(`src/lib/capabilities.ts`). The server's rows are the only list source in
that scope, including personal servers, skills, organization Flow, Roles and
account connectors. Installed preserves its existing plugin detail, update
and remove actions. A bot change or an engine preview hides the previous
list immediately; late answers cannot replace the new bot's list.

Plugins > Installed (there is no Capabilities tab in the bot panel,
2026-11-01) switches only the rows whose `canToggle` allows it through
the existing routes, and a server switch waits for `flushBotPatches` before
reading the list again. A skill still goes through its review. The detail
and the receipt summary use the shared engine matrix and say when the prompt
index omits skills. Tests: `src/lib/capabilities*.test.ts`,
`src/components/bot-settings/CapabilitiesTab.test.ts`,
`src/components/plugins/ConnectAppsView.test.ts`.

## Reserved MCP server names (2026-10-17, one rule since 2026-10-30)

One rule, `reservedMcpName` (`shared/mcp-reserved-names.ts`), for this
installation's servers (`server/mcp/mcp-registry.ts`), a person's own servers
(`addPersonalMcpServer`, `personalMcpPrecheck`) and the turn's Connectors
record (`server/turns/turn-connectors.ts`): `mcp`, any name with `__`, the
built-in names and the families `sagax`, `perspicax`, `openmausbot`,
`claude_ai`, `claude-ai-`/`claude-ai_` and `mcp`, with or without a
separator (#695; since 2026-10-30 the strictest of the three former rules,
the one a person's servers had: `mcp-github`, `mcpx` or `sagaxy` on this
installation are now reserved too). An imported name in a reserved family
takes the name without it (`mcp.example.com` is `example-com`). A server an
older build saved under such a name is never mounted, whatever a bot's own
list says, and is never switched on again under that name. It is not silent:

- the start and the first mount log `MCP server "<name>" is not mounted:
  its name is reserved by Sagax...` once per name (`warnReservedMcpServers`);
- `GET /api/mcp/servers` lists it apart (`reserved: [{ name,
  suggestedName }]`), and Connections > Installed shows a warning on it
  with a rename field (a free name offered) and Remove
  (`McpReservedServers`);
- `POST /api/mcp/servers/:name/rename {to}` (`server/routes/mcp-server-rename.ts`,
  admin) moves only a reserved name, to an allowed free one, re-reads the
  entry under it, saves it off, forgets the sign-ins of both names, and
  moves the bots that listed it (their account choice for it is dropped).
  Policy and the organization host-command refusal apply to the new name.
- A personal connection (`server/people/person-connections.ts`) saved before #695
  under a name with `__` is no longer mounted (since 2026-10-30,
  `personalMcpPrecheck`) and the capabilities list shows it `reserved`.
- Tests: `server/mcp/mcp-registry.test.ts`, `server/config.test.ts`
  (customMcpServers), `server/routes/mcp-server-rename.test.ts`,
  `src/components/McpServersPanel.reserved.test.ts`,
  `server/mcp-reserved-rename.e2e.test.ts`.

## Connectors

Any bot, on any engine, calls any connector of the person it serves
(#3286, design `docs/design/connectors-across-engines.md`). Apart from a
person's iCloud calendar account (#9803, above), Sagax builds no
GitHub, Outlook, Teams, calendar or SharePoint integration of its own (no
Graph client, no Teams bot registration, no mailbox), and stores no
provider token: each provider's CLI keeps its own sign-in.

- Whose: only the turn's connector principal (`connectorPrincipalFor` in
  `server/harness-connectors.ts`: the speaker, a routine's owner, the same
  person at a peer hop, nobody for an unknown person, the operator only on a
  solo server). Never read from tool arguments, never another person's. A
  turn paid by someone else's sign-in is told that account's own connectors
  are not this person's. A guest's confined turn and a managed policy that
  restricts MCP get none.
- Registry (`server/connectors/registry.ts`): the person's connectors over
  all of their own sign-ins (Claude, both Grok accounts, added accounts,
  Codex's ChatGPT apps), by name and state only, kept on disk per person so
  it is known right after a restart. Providers in
  `server/connectors/providers/`.
- One plan per turn (`server/connectors/turn-plan.ts`), computed once in
  turn setup for a direct and a room turn; every reader reads it.
  `server/connectors/one-source.guard.test.ts` fails when another file
  names the predicates or the provider switches.
- One list in the prompt (`server/connectors/list-prompt.ts`, the
  "claude-ai" section): the same text for the same person on every engine
  and turn kind, one line per connector with its account, its state and how
  to reach it from this turn; `open_connector_setup` when it needs a sign-in.
- The hub: `connectors` (list, find tools) and `call_connector` (one exact
  call) in the `agents` server, offered in every catalog profile, rooms and
  peer hops included (`server/drivers/agents-tools/connectors.ts`, route
  `server/routes/internal-connectors.ts`, `server/connectors/hub.ts`). One
  host per provider (`server/connectors/hosts/`: Grok, Claude, Codex) runs
  exactly the approved call on the person's own sign-in; a call whose tool
  or input differs is never run.
- Approvals: a hub call is a server-held request on the calling turn
  (`server/harness/held-requests.ts`), decided by `request.opened` exactly
  as a native call: organization Refuse and Ask first rules, the person's
  rules and Always allow, Full access, and "a read of your own connector"
  with no card. The same act gets the same verdict and rule key on every
  engine (`shared/connector-call.ts`, `server/connectors/approval-parity.test.ts`).
  A member's bot gets the member's card, never an admin's. Nothing is
  invisible: the call, its card and its error are in the bot's own chat.
- Native shortcuts, under the same rules:
  - Claude keeps the claude.ai connectors (`mcp__claude_ai_*`) of the account
    it runs on when that account is the speaker's own (organization server:
    `via: "subscription"` only; solo: the operator and the operator's
    routines). The driver then drops `--strict-mcp-config` (it also drops
    claude.ai connectors, measured on CLI 2.1.287) and keeps
    `--setting-sources project`; every other isolated turn sets
    `ENABLE_CLAUDEAI_MCP_SERVERS=false`. Their tools are never pre-allowed;
    an engine tool denial blocks host built-ins, never them.
  - Grok CLI loads its account's grok.com gateway only when the bot opted in
    (`grokAccountConnectors`, off by default, #2747) on the person's own
    sign-in, with no tool selection, and on an organization server an
    engine that withholds host tools (`grokCloudConnectorEnv` in
    `server/drivers/acp/grok.ts`). Grok reaches them through `use_tool`, and a
    server Sagax did not mount keeps its card. Any other bot on Grok reaches
    them through the hub, its tool list still holding `agents` only.
  - Codex: ChatGPT apps need Codex's own ChatGPT login (the Codex sign-in in
    Sagax), which Sagax's ChatGPT plan mode and API keys do not have. On that
    login the Codex host calls one with no model turn
    (`server/connectors/hosts/codex-host.ts`, #3353).
- Connected apps (or Model providers while Connected apps is off) shows them
  read-only (`GET /api/me/harness-connectors`, the caller's own account only,
  no email or URL) with a link to claude.ai/customize/connectors.
  It has no Connect of its own (M-20261215-006): it counts the account added in
  Settings > Account > Connected accounts (an added account too) and the
  person's own key, never the organization's key or Grok account (a member
  served by them still gets the button to add their own: Connected accounts
  hides those rows). The registry and call_connector hold the person's own
  sign-ins only (`server/connectors/own-sign-ins.guard.test.ts`): the
  organization's Grok account brings its grok.com connectors only to a Grok
  turn really running on it, in a bot that turned `grokAccountConnectors` on
  (`server/connectors/turn-plan.ts`). With no account of a provider it opens
  that provider's page there.
  Always on: there is no server switch (the admin checkbox and
  `config.harnessConnectors.claudeAi` are retired, a stored false is ignored,
  `PUT /api/harness-connectors/settings` is a no-op kept for older clients).
  `SAGAX_CLAUDE_ALLOW` is a separate thing (standing tool allow rules, see
  docs/self-hosting.md) and stays.
- What each engine's connectors reach is one pure table,
  `shared/engine-connectors.ts` (capabilities by claude.ai connector name and
  Grok cloud connector id); it also reads which calls act outside the app.
- Every outward call through a connector waits for the approval card
  (`isOutboundTool` via `connectorWriteKind`, same reading for an MCP tool):
  sends, automatic replies (out of office, mailbox
  settings), Teams posts and chats, events and meetings (create, insert,
  change, cancel), answering an invitation, every SharePoint, OneDrive or
  Google Drive write (upload, save, permissions, grant access). On an
  engine connector server (`isEngineConnectorServer`), an unclassified
  `other-write` follows the bot's level and explicit rules. Moving,
  labeling, marking or deleting mail is not an outbound send and never
  gets a draft/send hold, including with misuse guardrails in enforce.
  Deletes and bulk operations keep their destructive classification;
  organization Ask/Deny, isolation and sensitive paths still apply.
  Reads, drafts and reply drafts send nothing. Full access and the primary
  bot rule are unchanged. Regression: `server/safety/safety-review.test.ts` uses
  the measured Outlook catalog in `server/testing/`.
- An outward card offers Always allow like every card (#3294): the owner
  rule for this bot and this tool (`cardRuleCandidate`,
  `server/approvals/always-allow-sends.regressions.test.ts`), which answers
  the next call of that tool. The engine's own session-wide allow is not
  what it uses: the ACP driver answers Grok's ask once, never
  `allow_always`, since Grok's `allow_always` on `use_tool` would cover
  every other connector call too (`server/drivers/acp/connector-ask.ts`). A Grok `use_tool` call to a
  server Sagax did not mount is an engine connector: the card gets its
  `tool_input`, or says Grok did not share the details
  (`approval.held.connectorNoDetails`), and is outward unless its name
  plainly reads.
- The card shows every recipient's address (`Name <address>`; a name that
  looks like another address or a domain is dropped): a display name is
  the sender's to choose.
- Retired (#3356, lot L13): the keyword switch of 2026-10-21 (a mail,
  calendar, Teams or SharePoint word moved the request to another engine:
  `server/connector-switch.ts`, `connectorNeed`, `SAGAX_CONNECTOR_SWITCH`),
  the relay hint and its list (`connectorsElsewhereFor`, `engineReachFor`),
  the exception of #3174 (a run_with_engine part loaded the Grok gateway
  without the opt-in, `engineRelay`), and every sentence that sent a bot to
  `run_with_engine` or to `use_tool` for a connector. A request with a mail
  word runs on the bot's own engine and model
  (`server/connectors/no-connector-switch.e2e.test.ts`). Lines "Passé à ...
  pour ..." already stored still render (`tool.connectorSwitch`).
- Gates: `pnpm test:connector-matrix` (engine of the bot by provider of the
  connector, on fakes) and the launch contract of each host.
- Needs its own infrastructure, so not built here (flagged for later): a
  dedicated inbound address per bot (B21, iOS CO5), a Teams app per bot
  (B20, needs a Bot Framework registration), a free message in a Meet or
  Zoom meeting chat (G10).

## Connect a connector from the chat: open_connector_setup (2026-10-22)

Decision (Sagax 0.7.2): « peux tu le connecter » (Microsoft Teams)
took 13 tool calls and ended in "I can't". Now one call posts a card.

- Agents tool `open_connector_setup` (`server/drivers/agents-connector-setup.ts`,
  loaded directly, never deferred; Grok is told to call
  `agents__open_connector_setup` with use_tool without search_tool):
  connector by name, optional `via` (grok, claude) and `language`.
- Where (`shared/connector-setup.ts` `chooseConnectorSetupRoute`): engine
  connectors first. A bot on the Grok engine, on the person's own xAI account:
  https://grok.com/connectors (xAI documents no per-connector link). A Claude
  bot on the person's own subscription: https://claude.ai/customize/connectors.
  Else Sagax's Capabilities page (Installed). An engine account that is someone
  else's (#943 `accountConnectorsForTurn` "foreign") is refused. Only a
  person's own turn (`connectorSetupSpeaker`: person or operator, never a
  routine or a peer).
- Card (`connectorSetup` on the message, `src/components/connector-setup/`):
  one primary button "Connecter Microsoft Teams" that opens the page through
  `openExternalLink` (Electron open-external, else a new tab); nothing opens
  without the click. Hosts allowed: grok.com and claude.ai over https
  (`isConnectorSetupUrl`, checked by server and card). The row's text is the
  fallback with the link, for iOS and Android until they draw the card.
- "Connecté" only on evidence (`POST /api/connector-setup/:id/check`, the
  person the card is for only: an owner digest on the card, never their id).
  Claude: that person's own claude.ai inventory read again (cache
  refreshed), never a call. Grok (no API says which connectors are
  connected): a successful call to that connector after the card, recorded
  as it settles with whose turn and which bot (`ConnectorSetupProofs`, in
  memory, bounded) and matching the card's person and bot; `use_tool` input
  is read only for exactly that meta tool; any tool with "auth" in its name
  is no proof. Until then "Pas encore confirmé". Checked on "J'ai terminé"
  and when the window regains focus after the click.
- Desktop: the button goes through its own IPC `desktop:open-connector-setup`
  (desktopUiOnly, `connectorSetupUrl` allows grok.com and claude.ai only),
  else `openExternalLink`. That one logs a bridge refusal and falls back to
  `window.open` (a silent rejection made "Manage on Grok" do nothing); when
  neither opens, the caller shows "Ce lien ne peut pas être ouvert d'ici."
- Tests: `shared/connector-setup.test.ts`, `server/routes/connector-setup.test.ts`,
  `server/drivers/agents-connector-setup.test.ts`,
  `src/components/connector-setup/ConnectorSetupCard.test.ts`,
  `src/lib/app-links.test.ts`. Not yet: a native iOS card, the card in rooms
  (GroupView), Grok rows in iOS Connections.

## Plugins parity 2F: configuration, data centers, link (2026-10-21)

- Plugin configuration (`server/plugins/plugin-config.ts`): the `userConfig` fields a
  Claude Code plugin declares in `.claude-plugin/plugin.json`, filled per bot
  (`PUT /api/bots/:id/plugins/:key/config { values }`, owner or manager,
  `bot-plugins/<bot>/plugins/config.json` 0600). Values replace
  `${user_config.KEY}` in the plugin's skills, agents and commands, from each
  file's original kept under `.claude-plugin/sagax-originals/`; an update
  copies the plugin again and the values go back in; uninstall forgets them.
  A `sensitive` field is never stored nor written: 400 `sensitive_field`,
  the form points to Settings > Credentials.
- Data centers: a catalog entry may list `regions` (the default `url` among
  them) and a registry remote whose address has one `{variable}` with
  `choices` becomes one address per choice (`registryRegions`). Add asks
  first (`plugins/DataCenterDialog.tsx`), `POST /api/plugins/install`
  takes `region` and refuses an id the listing does not offer
  (`unknown_region`). No catalog entry has regions yet: add one only with
  the provider's documented regional addresses.
- Copy link to this plugin (`src/lib/plugin-link.ts`): a marketplace
  plugin's repository, a reviewed server's documentation, else its https
  address; nothing for a connected app or a local server.

## Connections: three kinds (#4453)

Connections opens on one control row under its title (the title line keeps the title, "..." with Refresh first, and the close button): the three kinds **Skills**, **Connectors** and **Plugins** as pill tabs (the shared `PillTabs`, no counts), a separator, **Yours** | **Discover** as a segmented control (the shared `SEGMENT_GROUP`), then, right-aligned, the search with the filter (Discover only) and the sort inside it at its right end, and **+ Add** with a caret. The search shrinks first, then is an icon button that opens over the row; below about 640 px the row may take a second line rather than cut a control. There is no scope control: the scope is chosen on each item.

A row of Yours is a list row (an icon tile, the name, a category chip, a second line "how it got there, then what it does") with, at its right in fixed columns: a state as one icon (a green check, an orange warning that opens what fixes it, a grey info; its sentence is the tooltip and the accessible name), a scope chip only when it is narrower than "All your bots", the switch (all of the person's bots, or the one bot the window was opened from, whose name the title carries) and "...". A right click opens the same menu: the first line says where it is on, then Turn on for all my bots, Choose the bots..., Turn off everywhere, See the detail, Uninstall. A row the organization requires has no switch. A person with none of their own of a kind sees "Add your first ..." first.

What comes from the organization console has its own section at the top of each kind, titled "<Console> . <Organization>" with its count, then "Added by you". The console's products are one row per vendor (`PersonProduct.group`: `{ id, name, icon?, logo? }`, plus `icon`, `logo`, `description` and `endpoints` on a product; Perspicax #2071), opening the product page. Discover has a featured set (a few curated picks and one slide per vendor the console offers, cycling, paused on hover and focus, still under reduced motion), then sections with their count as cards in two columns; Install is a square "+" with For all my bots and For the bots I choose.... Every built-in plugin, connector and skill has an icon the app ships (`src/lib/builtin-icons.ts`, a test lists them); an item with no icon at all gets one neutral tile. One type scale: 11, 12, 13, 14 and 18 (titles).

### Bundles, detail pages, Contents and failed updates (#4453, #4503, #4504)

**A vendor is one bundle.** The console files products under a vendor (`PersonProduct.group`). Under Plugins a vendor is ONE row (`VendorBundleRow`: its mark, "N connectors . M on", its worst state as one icon, one switch for all of it, "...") that opens `VendorPage`; Connectors uses the same card in Yours and Discover, including for a standalone connector. Its profile line lists distinct named profiles. The card opens the Connectors tab of the product page. The console section counts cards. A product with no mark of its own takes its vendor's (`group.icon`). Discover also lists a bundle the person has not turned on (no product on for any of their bots, `vendorOnCount`) as a card in a "From <console>" section of Plugins, on All; the featured slide stays. Tests: `VendorBundle.dom.test.ts`, `DetailParts.dom.test.ts`.

**One header on every detail page** (`DetailHeader`, `PluginPageHeader` with `named`): the window bar is only a back link that names the view the person came from ("< Skills"); the name is drawn once, in the header, with the icon tile, a grey line "from <source> . <version> . N skills" (only what is known: the marketplaces never say when an item was updated, so no "updated <when>"), a "New" badge only when the item is known to be new (nothing sends that today), and at the right the main action: Update when there is one, the switch of a connector or skill, then one "..." menu (Test, Edit, Copy link, Uninstall; Publish and Delete Skill stay visible on a skill). A page without a name of its own (the GitHub page, Mac apps) keeps its centred title. The update waiting is said once: the header's Update button, and its versions and notes in the Overview (`UpdateNote`); the Contents pill reads the same source.

**Tabs, underlined, only those with content** (`PillTabs variant="line"`): a plugin has Overview, Contents, Skills . N, Connectors . N; a bundle Overview, Skills . N (only when the console names the vendor of a skill: `MemberOrgCapability.vendor`, never guessed from a name), Connectors . N; a skill Overview and Contents; a console product Overview and Tools . N (its `endpoints`). Overview (`OverviewColumns`) is the description in 14 px type, the categories as chips (every category the data has), "Connectors & tools" at the right (`ReachPanel`; the line "Can send data to other services" only when a connector is known to be remote: a plugin's server listing says so, a bundle's products have an address), then the quiet Details block. A person's or a bot's install links no skill or server row of its own, so its Skills and Connectors tabs read what the install holds (`contents.skills`, `declaredMcpServers`: names, no state).

**Contents** (`FileExplorer`): a quiet pill "<name> <version> . current", a tree (folders fold) and the selected file: a README as formatted text (`ChatMarkdown`) with a Rendered | Source switch, any other text as the chat's `CodeBlock`; a binary file says it cannot be shown. It reads two read-only routes that list `{ files }` and read one file with `?path=` (the same readers a skill's files use, `server/plugins/plugin-files.ts`, `listFolderFiles(dir, true)`, `readSkillFolderFile`): `GET /api/me/plugins/:key/files` (the person's own install), `GET /api/bots/:id/plugins/:key/files` (who may use the bot), `GET /api/marketplaces/:name/plugins/:plugin/files` (the installation's, managers), `GET /api/me/org-capabilities/:id/files` (a plugin or skill the organization installed, for a person it is on for: the folder their turns mount; the console's section rows open `OrgItemPage`, whose Contents tab calls it) and, for a skill, the existing `/api/(me/)skills-library/:name/files`. ONE rule serves the list and the read of every files route (`folderFileHidden` in `server/skills/skill-person-edit.ts`): what the list leaves out, the read refuses. A part of a path that can hold a secret (the names `credentialLocation` in `server/safety/sensitive-path.ts` refuses: `.env*`, `*.pem`, `*.key`, credential, secret and token names, `.ssh`...), `.git`, `node_modules` and Sagax's pre-configuration copies are hidden in a plugin; a skill also hides every dotfile. A link anywhere in the path is refused (the real place must stay in the folder). A plugin read is text only and at most 512 KB (`PLUGIN_FILE_MAX_BYTES`): a binary is listed and never sent (415), a big file is 413. A download icon shows only where the app already exports the item (a skill's SKILL.md). Tests: `server/routes/bot-plugins.test.ts`.

**A failed update** is said calmly (`UpdateNotice`) on the row that failed when that row is on screen (Yours of its kind, matched by the item's `updateKey`, which the person's and the bots' plugin lists now carry); else it stays at the top of the window. Retry and close as before.

**One look**: one type scale (12, 13, 14, 18), one segmented control (`SEGMENT_GROUP`), one switch, one menu surface. The captures are `scripts/capture/connect-apps-details.mjs` (gallery params `solo`, `bundle=off`, `updates=1`).

**Reference measures and the page's rhythm** (read-only, `/Applications/Grok Bot.app/Contents/Resources/app.asar`, `dist/renderer/assets/chunk-plugin-detail-view-*.js` with the StyleX classes resolved in `index-*.css`, 2026-11-16): the detail surface stacks its sections 8 px apart (a column with `gap: 8px`); a card is 12 px by 14 px of padding with a 10 px gap inside, radius 12 px; a row is 10 px by 14 px of padding with 8 px between its parts, tiles 32 px (28 px for a small one), the header's icon and text 10 px apart; text 13 px on an 18 px line, grey lines 12 px on 16 px, a name and its grey line 1 px apart. Ours follows it: the back bar is 40 px (`h-10`), the header starts at 4 px under it, and the header, the tabs and the content sit 16 px apart (`space-y-4`); a card keeps 14 px. No band of empty space under the back link.

**No orphan rows.** What a plugin page holds is drawn as labelled sections (where it is installed, what it brings, the conversion notes) and never behind a lone disclosure row; Details is always visible: a compact list of pairs (the label, then its value, two columns at the window's width, a long value on a full row), monospace only for an id. The grey line under the name never carries the raw id (it is a row of Details). The update waiting is the header's button; the "..." has no dot. An item with no mark of its own (a connector a plugin declares, an MCP server) is the one neutral letter tile, never the same generic glyph on each. French says "Skills" for the kind everywhere in Connections.

**One menu, one tooltip, one neutral tile** (review of e3cfa533bd): a detail page's "..." is `ItemTrailer`'s menu (the header carries `columns={false}`), the same one a row has; the state icon, the nudge button and a skill row's "shared" mark share `TipBubble`/`TipHost`; an item with no mark of its own is `NeutralTile`, one quiet tile with a generic glyph per kind (connector, skill, plugin, vendor), never a letter. The tree of Contents has the tree keys (Up, Down, Left, Right, Home, End, roving tab stop); the featured set has a pause control, 24 px dot targets and reads the reduced-motion setting live; closing a page returns focus to the row that opened it (`usePluginsPanelState`). A README loads an https image only (an http one is a link, a relative or local one its words).

**Updates contract** (`src/lib/capability-updates.ts`, #4504): an item may carry `updateUnknown` (no mark, never counted) and `organizationId` (an organization row has no `updateKey`: it is joined by this id, never by its name); a result may be `unknown`, which the page says calmly ("its source could not be checked just now", `UpdateNotice`), never as a failure. The server side is on main (`server/capabilities/capability-updates.ts`, #4511); `src/lib/capability-updates.routes.test.ts` runs the page's hook and notices against the real routes and service (GET and POST `/api/me/capability-updates`, the `capability.updates` frame), not a stand-in.

The phone's account connectors use `ProviderConnectorGroups`, as the iPad
provider sections do. Each provider gets its own connector state and manage
link. `providerConnectorNoticeText` supplies the shared notices on both
layouts; connector data still comes from `HarnessConnectorsModel`.

## Connections in the reference's look (M-20261211-003)

The window opens on the **catalog** (`ConnectAppsView`, tab `discover`): the title, the stack of connected
icons with "N connected ›" (`ConnectedStack`, opens the manage page), "..." (Refresh, Pages, Sources), then a
search row that stays on top when the page scrolls (the search with its sort, Bot templates ↗, updates,
"+ Add"), the category chips (All, **Mac** in the desktop app on macOS, the main categories, More), then the
sections: Recommended for you, **This Mac** (`MacAppsInstalledSection variant="catalog"`), the engines'
connectors, the console's, the categories, and "Add a custom connector". The featured banner is gone: its
picks are Recommended's rows, its vendors the console's rows. The Mac chip shows This Mac alone with
"Your other devices are in Settings › Manage devices". "+ Add" lost "From the catalog" and "From a
marketplace" (they led to the catalog itself); a server's form opens on the manage page.

The **manage page** (tab `installed`): "‹ Connections", "Manage plugins and skills", "Connected only" (the
filter "N connected" used to toggle), the sort and the updates, then the console's section, the kinds'
sections and This Mac (green Connected). Rows everywhere are the reference's borderless rows
(`CARD_BOX`, `CARD_GRID`, `CARD_ICON` in `plugins-style.ts`; `CatalogParts.tsx`): a 40px tile, the name,
one grey line cut with an ellipsis, the action at the right; a connected state reads "✓ Connected"
(`StateIcon` tone ok, `ConnectedMark`). Arrows move across the two columns (`onGridArrows`); Escape steps
back to the catalog, then closes.

A **plugin's or connector's page** (`PluginDetailView`) has no tabs: the round back chevron (a small centred
title once the header scrolls away, `PluginPageHeader stuckTitle`), the header with Uninstall as its own
pill, the description, then cards: Accounts (green Connected, the inline add-account row), Settings (where
it is installed), Connectors N, Skills N, **Tool permissions** (`ToolPermissions`), what it brings, Contents,
then the update note, the categories and Details. Tool permissions edit the same data as before: each
tool's own rule for all the person's bots (`POST /api/approval-rules` `{ botId: null, tool: "server__tool",
target: { kind: "any" } }`, `DELETE` for Default) and Off, the tool switch every bot obeys (`disabledTools`).
Sagax has no trusted read or write mark on a connector's tools, so they are one group. The cards are the
Settings window's card (`SETTINGS_CARD_SURFACE`, `--settings-card-radius`).

A **Mac app's page** (`MacAppSetupView`, `MessagesSetupView`, `MacAppPageParts.tsx`): the head (tile, name,
"On this Mac · Works while it's online", what it does), Access ("This Mac": Connect, or Connected and
Disconnect), Tools (what this Mac lets the bots do now), then Sagax's Permissions and checks card.
The custom connector form keeps its fields in the reference's look with Cancel and Add plugin in a
bottom bar. Ways in: a plain open lands on the catalog; `togglePlugins` `page: "manage"` on the manage
page (on the bot it was opened from), a kind on its section, `page: "mac-messages"` on the Messages page.
Tests: `PluginsPanel.gestures.test.ts` ("every way in lands on its new screen"), `CatalogParts.dom.test.ts`,
`ToolPermissions.dom.test.ts`, `PluginsPanel.layout.test.ts`. Gallery: `connect-apps.html?view=manage&mac=1`
(`&solo=1&addplugins=1` for the installation's scope and a connector's tools).

## Connector call deadlines (#4467)

The Claude, Codex and Grok connector hosts share one deadline for waiting
in the engine start queue, startup and the upstream call. Reads use 30 seconds;
other calls use 90 seconds. An expired queued call cannot start later.
Timeouts name their cause and keep an uncertain write result uncertain.
A turn closing unfinished tool rows distinguishes a person stopping it from
an engine cancellation, interruption or exit. Restart recovery keeps its own
restart explanation. Native calls inside an engine keep that engine's timeout.

## A command server left out for a slow start (2026-12-12)

`server/mcp/mcp-health.ts` records when a start check ran out of time
(`timeout` on the check). Such a server is left out like one that does not
start, but when its recheck comes due the turn that finds it waits for the
recheck, and that recheck waits `AFTER_TIMEOUT_START_MS` instead of the
usual short wait (`server/host/mcp-servers-host.ts` passes it to the
probe). Any other failure keeps the background recheck. Tests:
`mcp-health.test.ts`, `mcp-servers-host.test.ts`.

## The MCP revision offered, and what a refusing server said (2026-12-12)

`RemoteMcpClient` (`server/mcp/mcp-http.ts`) offers revision 2025-11-25 and
puts the revision the server answered on later requests, only when it is
shaped like one. A refused request keeps the words of its JSON body
(`responseDetail`, read by `server/mcp/remote-error-detail.ts` within 4 KB
and one second). The connection test (`mcp-probe.ts`) and the tool proxy
(`server/mcp-remote-proxy.ts`) show them after hiding every configured
value (`configuredRemoteValues`: the address, header values, the key after
an authorization scheme), then on one line and cut short. An answered
status stays the verdict when time runs out while its body arrives. Tests:
`mcp-http.test.ts`, `mcp-probe.test.ts`, `mcp-remote-proxy.test.ts`.

## Tool result blocks for Pi (2026-12-12)

`server/mcp/mcp-tool-content.ts` turns each block of a tools/call result
into text or an image: an embedded document's text, an embedded image, a
link's name and address, and a line that names what the model cannot take.
`StdioMcp.callTool` keeps the blocks in the server's order when the text
fits its bound; text cut short comes first, then the images. Tests:
`stdio-mcp-client.test.ts`.

## A library skill's rename is safe to interrupt (2026-12-12)

`updateLibrarySkill` notes a rename in `<library>/rename-pending.json`
(`server/skills/skill-rename-pending.ts`) before it touches anything, and
copies the whole folder to the new name. `settleLibrarySkillRenames` moves
the links (the bots' `assignedSkills`, a person's references) and clears
the note; a rename the index never took is undone. The computer's library
settles when `createBotsContentRoutes` is built and before each of its
requests, a person's library in `PersonalSkills.list`. Tests:
`skill-library-edit.test.ts`, `bots-content.test.ts`,
`personal-skills.test.ts`.
