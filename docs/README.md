# Sagax documentation

Every page of this folder, by what you want to do. New here? Start with the
[README](../README.md) and the [feature tour](features.md).

## Start

- [Overview](overview.md): platforms, engines, local models and privacy.
- [Feature tour](features.md): every surface of the app, with captures.
- [Roadmap](../ROADMAP.md): what is shipping now, being built, next and later.
- [10-minute quickstart](quickstart-msp.md) (in French): from install to a first message.
- [Terminal setup](cli-onboarding.md): the `sagax` command line.
- [Install a server in one line](install.md), [self-hosting](self-hosting.md),
  [a server on a VPS](deploy-vps.md), [bring your own VPS](byo-vps.md),
  [invisible deploys](zero-downtime-deploy.md).
- [Ubuntu desktop](linux-desktop.md), [phone web app](phone-web-app.md).

## Engines and models

- [Bring your own engine](custom-engines.md), [Cursor](cursor.md),
  [OpenCode](opencode-go.md).
- [Local models](local-models.md) and [benchmarks on one machine](benchmarks.md).
- [Composer modes](model-modes.md): Auto, Fast, Expert, Heavy, Custom, Effort.
- [Decision model](decision-model.md), [tool selection](tool-selection.md),
  [Grok turn latency](grok-latency.md), [Grok approval gate](grok-approval-gate.md).
- [Credential order](credential-order.md) and [credential matrix](credential-matrix.md).

## Bots

- [Approval levels](approval-levels.md), [tool policy](tool-policy.md),
  [everything bots can change](settings-actions.md).
- [Memory](memory.md), [the bot workspace](bot-workspace.md),
  [the bot package](bot-package.md), [import an agent](import-agent.md),
  [preset bots](presets.md).
- [Mascots](mascots.md), [achievements](achievements.md),
  [avatar storage](avatar-storage.md).
- [Proactive bots](proactive.md), [notifications and proactivity QA](notification-and-proactivity-qa.md),
  [single stream orchestration](single-stream-orchestration.md),
  [team incidents](team-incidents.md).
- [Confidential threads](confidential-threads.md),
  [seen by and reactions](messages-reactions.md),
  [Markdown editor](markdown-editor.md), [open a chat from outside](desktop-chat-links.md).

## Routines and automation

- [Routine schedules](routine-schedules.md), [routine folders](routine-folders.md),
  [workflows](workflows.md), [the job runtime contract](runtime-contract.md).

## Voice, phone and reach

- [Voice mode with xAI](voice-mode-xai.md), [voice in Sagax](voice-mode.md)
  (the original decision).
- [Reach me](reach-me.md), [phone push (APNs)](ios-push.md),
  [Android push](android-push.md), [in the car](ios-carplay.md).

## Computers and the browser

- [Coding sessions on your computer](coding-sessions.md)
- [Computer use and browser use](computer-use-integration.md),
  [server environments](user-sandbox.md),
  [server environments on the production VM](user-sandbox-perspicax-infra.md),
  [Kubernetes sandboxes](sandbox-kubernetes.md).
- [Remote sessions](remote-sessions.md),
  [Remote Sessions page and unattended access](remote-sessions-admin.md),
  [Desktop app client mode](desktop-companion.md),
  [in-chat terminal](terminal-shell.md).
- [Browser-ready packages](browser-packaging.md), [signed bot visits](web-bot-auth.md),
  [media proxy](media-proxy.md).

## Connections and APIs

- [Your MCP servers](custom-mcp-servers.md), [Sagax as an MCP server](mcp-server.md),
  [MCP tool names on Grok](mcp-tool-names.md), [MCP notes](mcp/).
- [Agent-to-agent API](agent-api.md), [API document for one person](openapi-connector.md),
  [API keys Sagax sends itself](api-key-injection.md),
  [xAI Bot Marketplace](xai-marketplace.md).

## Organizations

- [Team sharing](team-sharing.md), [organization library](org-library.md),
  [the library on the desktop](desktop-library.md),
  [organization branding](organization-branding.md).
- [Application SDK](application-sdk.md): let an application act for you in one team.
- [Organization admin API](org-admin-api.md), [member API](org-member-api.md),
  [what a member needs an admin for](member-admin-audit.md).

## iPhone, iPad and privacy

- [iOS Mobile app](ios-companion.md), [iPhone and iPad privacy](ios-privacy.md).

## Security

- [Content encryption at rest](content-encryption.md), [health scan](health-scan.md),
  [security notes](security/).
- Report a vulnerability: [SECURITY.md](../SECURITY.md).

## License and agreements

- [Licensing](../LICENSING.md): who can use Sagax for free, who needs an agreement and how to
  get one. The legal text is the [Sagax Public License 1.0](../LICENSE).
- [Contributor agreement](../CLA.md) and [contributor program](legal/contributor-program.md):
  how a contribution is accepted, and how it can reduce the fee of an agreement.
- [Risk and privacy terms](legal/risk-and-privacy.md) and the
  [reseller end customer annex](legal/reseller-end-customer-annex.md).

## For contributors

- [UI schema](ui-schema.md): generated page and control map.
- [AGENTS.md](../AGENTS.md): the standing rules. [CONTRIBUTING.md](../CONTRIBUTING.md).
- [How each part of the code works](code/), [design references](design/).
- [Releasing](releasing.md), [release notes](releases/), [CI job selection](ci.md),
  [localization](localization.md), [PR evidence media](pr-assets.md),
  [backlog](TODO.md).
- [Verification recipes](verification/README.md), [captures](screenshots/),
  [README captures](readme/).
- Plans and specs still cited by the code: [plans/](plans/), [specs/](specs/),
  [superpowers/specs/](superpowers/specs/); migrations: [migration/](migration/);
  performance notes: [perf/](perf/); operations: [ops/](ops/); [notes/](notes/).
