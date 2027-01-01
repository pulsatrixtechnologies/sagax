# Tout est modifiable par les bots (sagax_settings)

Exigence du responsable (2026-10-19) : « Tout doit être modifiable via les bots.
Absolument tout. » Chaque réglage de Sagax est une action : un bot le lit et
le change pour la personne qui lui parle, avec les droits de cette personne,
par la même route que l'écran. Fichier généré par `pnpm gen:settings-doc`
depuis `shared/settings-actions.ts` ; ne pas l'éditer à la main sauf les
parties hors tableau du script.

## Comment ça marche

- Outil : `sagax_settings` (`action` list, get ou set ; `key`, `target`,
  `value`). `list` (avec `family`) donne les clés : rien n'est figé dans
  l'invite du bot.
- Droits : la route de l'écran est rejouée avec la session de la personne
  (`server/bots/bot-act.ts`). Un membre ne peut pas faire par bot ce qu'il ne
  peut pas faire à la main : la route répond son refus, que le bot relaie.
- Décision (`shared/settings-actions-policy.ts`), dans l'ordre :
  1. une classe que la personne protège par clé de sécurité : carte signée ;
  2. autrui, organisation : carte, à tout niveau, Full compris (comme un
     paiement) ; secret, en lot et suppression aussi, sauf quand ils ne
     touchent que l'environnement de la personne (le niveau décide) ;
  3. pas le travail du propriétaire (la personne ne possède pas le bot qui
     parle ou ce qui change) : carte ;
  4. bot à Ask ou Auto-accept edits : carte ;
  5. élargit les droits (niveau d'approbation, mode du propriétaire,
     règle allow, valeurs par défaut des nouveaux bots, outils, applis ou
     coéquipiers du bot qui parle lui-même, où travaillent les bots) :
     un niveau est appliqué jusqu'à celui du bot qui parle, jamais Full ni
     Custom sans carte ; le reste demande la carte ;
  6. sinon appliqué tout de suite.
- Secrets (#1545, 2026-10-28) : le bot ne voit jamais la valeur d'un secret.
  Il pose, remplace ou utilise un secret par référence :
  `{"$secret": "generate", "length": 32}` (fait par le serveur) ou
  `{"$secret": "copy", "from": <id d'un élément du coffre>, "field":
  "password"}` (pris dans le coffre de la personne), résolus sur le serveur
  juste avant la route ; la carte et le journal gardent la référence. Les
  secrets de la personne (coffre, clés, 1Password, portefeuilles, secrets
  de webhook) suivent le niveau du bot comme le reste de son
  environnement ; les secrets de l'organisation gardent sa carte.
- Moteurs d'un serveur d'organisation (#1545, 2026-10-28) : ajouter un
  compte, installer, vérifier de nouveau, mettre Claude Code à jour,
  renommer et libérer l'espace ne touchent que la personne : le niveau du
  bot décide (plus de carte en Full pour un admin). Déconnecter, retirer, ou
  changer le programme, le dossier ou les outils d'un moteur qu'un bot d'une
  autre personne, ou le modèle par défaut de l'organisation, utilise (autrui)
  garde la carte à tout niveau : le travail des autres s'arrêterait.
- Demande de la personne au bot principal (2026-10-20) : quand le bot
  principal de la personne fait le changement parce qu'elle l'a demandé
  dans son message du tour (`quote`, ses propres mots, vérifiés dans ce
  message par `shared/primary-request.ts`), les règles 4 et 5 ne
  s'appliquent pas et une suppression passe aussi : niveaux d'approbation,
  règles « toujours permettre » et leur retrait, sur n'importe quel bot de
  la personne. Une clé de sécurité choisie, un secret, autrui, un lot et
  l'organisation gardent la carte. Full compris sur un serveur
  d'organisation (2026-10-20), aux règles de la route : l'organisation
  permet Full, la personne possède le bot et a `bots.fullAccess`. Un niveau
  change même pendant que ce bot travaille (« mets-toi en Full ») ; le tour
  suivant part avec. Les cartes en attente se répondent avec
  `sagax_approvals` (`server/approvals/primary-approvals.ts`), par n'importe quel
  bot que la personne possède, depuis son propre message (un « oui », y
  compris transcrit à la voix) : un « oui » qui ne nomme aucune carte
  répond à la plus récente que la personne voyait, quelle que soit la
  longueur du message (le bot dit laquelle ; une carte par message ; dans
  un long message, il doit parler d'une carte) ; une carte d'un fil
  confidentiel de la personne se répond aussi, sans que ses mots passent
  au bot qui répond ; une carte qui exige la clé de sécurité physique de
  la personne reste à la personne. Éteindre les cartes reste au bot
  principal.
- Le bot principal fait tout (2026-10-20) : sur la même preuve (`quote`),
  tout réglage d'un bot ou d'une routine de la personne passe tout de
  suite, sans carte : modèle, instance, effort, persona, profil, routines,
  équipes gérées (`bot.managedSections`), archivage (`bot.hidden`,
  outil `archive_bot`) et suppression (`bot.delete`). Les mots cités
  nomment chaque bot visé (ou « toi » pour lui-même), la nouvelle instance
  ou le nouveau modèle pour `bot.model`, l'effort pour `bot.effort`, le
  nouveau texte pour un nom ou un titre, « archive » ou « supprime » pour
  ces deux-là. Plusieurs bots dans un seul ordre : un appel par bot avec la
  même citation. Les propositions (`propose_model`, `propose_profile`,
  `propose_routine`, `propose_routine_action`, `propose_bot_deletion`)
  prennent aussi `quote` et s'appliquent alors tout de suite. Le refus
  « not in a team this Primary Bot is allowed to manage » ne vise plus les
  bots de la personne. Chaque réglage veut ses propres mots dans la
  citation (un mot du réglage, « persona », « notifications »,
  « routine »...) ; une question ou un refus juste après (« supprime Ember ?
  non ») ne compte pas. Restent sur carte : tout autre réglage (dossier de
  travail, outils, droits, partage, exécuter en tant que...).
  Sans demande de la personne (texte d'un outil, d'une page, d'un
  coéquipier), une proposition reste une carte ; une proposition en attente
  ne bloque plus une nouvelle : au-delà de huit, la plus ancienne est
  remplacée (rien n'est appliqué, journalisé ; jamais une carte sous
  retenue de sécurité). Une citation refusée écrit `setting.refused`. Journal : `setting.change` avec
  `via: primary-bot`, le bot et le message.
- Portée du bot principal (2026-10-20, constat prod 0.6.4) : il voit et
  gère TOUS les bots que sa personne possède (et, en organisation, ceux
  qu'elle peut gérer), quelle que soit leur équipe : `list_bots`,
  `list_team_setup`, délégations et réglages, sans toucher à
  `bot.managedSections` (qui n'élargit plus que la coordination d'autres
  équipes). Un bot archivé ou un agent temporaire archivé n'apparaît dans
  aucune liste.
- Archivage idempotent : `archive_bot` (ou `bot.hidden`) sur un bot
  déjà archivé répond « already archived, nothing changed » ; sur un agent
  temporaire (`create_agent`), l'archivage est la marque de l'agent,
  relisible par `get bot.hidden` (`temporaryAgent: true`) ; un agent
  temporaire archivé ne se restaure pas (en créer un autre).
- Devenir bot principal : `bot.primary` (« fais de Quasar mon bot
  principal ») passe tout de suite sur les mots de la personne au bot
  principal actuel ; sinon une carte.
- Changement de modèle ou d'instance d'un bot : chaque fil qui suit le bot
  (fil principal, fils de routine, et tout fil dont le modèle n'était
  qu'une copie de l'ancien défaut) prend le nouveau réglage au prochain
  tour ; seul un fil où la personne a choisi un autre modèle garde le sien.
- Journal : chaque changement appliqué (tout de suite ou après Allow) écrit
  une ligne `setting.change` (catégorie `setting`) dans le journal
  d'administration ; la valeur d'un secret est `[hidden]`.
- Une carte autorisée rejoue la route avec un jeton à usage unique
  (`x-sagax-act-confirmed`, 60 s, lié à la méthode et au chemin) : la route
  sait que la personne a dit Allow et que sa clé a couvert ces classes.
- Réglages gardés sur l'appareil (#1545, 2026-10-28) : préférences locales
  (apparence, notifications) et réglages de l'app elle-même (ouverture à la
  connexion, canal de mise à jour, icône, micro, accès du téléphone,
  jumelage, partage de cet ordinateur, mode serveur, réglages de l'iPhone).
  Lecture et changement par le canal vers l'app ouverte : `sagax_settings`
  rejoue `POST /api/me/device-settings/apply` avec la session de la
  personne ; le serveur avertit ses apps ouvertes (cadre
  `device-settings`), chacune lit `GET /api/me/device-settings/requests`
  et répond `POST /api/me/device-settings/requests/:id` ; la première qui
  garde le réglage répond (5 s au plus). Aucune app ouverte : le bot le dit
  clairement, rien n'attend ; une préférence synchronisée d'un serveur
  d'organisation est alors enregistrée pour la personne. Un code de
  jumelage reste à l'écran ; un nouveau dossier partagé se choisit par la
  personne et l'app de bureau confirme un partage sur son propre écran.

## Inventaire

Classe : simple (appliqué pour le propriétaire en Approuver pour moi ou
Full), élargit les droits, secret, autrui, en lot, suppression, organisation
(carte).


### Bots

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Name | Bot editor > Identity | `sagax_settings` get, set `bot.name` | simple |
| Title | Bot editor > Identity | `sagax_settings` get, set `bot.title` | simple |
| Description | Bot editor > Identity | `sagax_settings` get, set `bot.description` | simple |
| Soul: identity, persona and voice only (a rule: bot.rules; a procedure or a reference: bot.docs; anything else added here is filed there by Sagax) | Bot editor > Persona | `sagax_settings` get, set `bot.persona` | simple |
| Avatar picture | Bot editor > Identity > Avatar | `sagax_settings` get, set `bot.avatar` | simple |
| Color | Bot editor > Look | `sagax_settings` get, set `bot.color` | simple |
| Mascot skin | Bot editor > Look | `sagax_settings` get, set `bot.skin` | simple |
| Propose a look in chat. Pass the requested picker look (e.g. {character: shiba, skins: {shiba: sesame}} or {shape: gem, material: metal, color: blue}) or {ideas: [look, look, look]}. Only the person applies it on the card. | Bot editor > Look | `sagax_settings` get, set `bot.mascot` | simple |
| Mascot body | Bot editor > Look | `sagax_settings` get, set `bot.mascotBody` | simple |
| Mascot expression | Bot editor > Look | `sagax_settings` get, set `bot.mascotExpression` | simple |
| Voice | Bot editor > Voice | `sagax_settings` get, set `bot.voice` | simple |
| Speak replies | Bot editor > Voice | `sagax_settings` get, set `bot.speakReplies` | simple |
| Voice notes | Bot editor > Voice | `sagax_settings` get, set `bot.voiceNotes` | simple |
| Email drafts | Bot editor > Permissions > Email drafts | `sagax_settings` get, set `bot.emailDrafts` | simple |
| Grok account connectors (grok.com) | Bot editor > Permissions > Grok account connectors | `sagax_settings` get, set `bot.grokAccountConnectors` | simple |
| Meme replies | Bot editor > Permissions > Meme replies | `sagax_settings` get, set `bot.memeReplies` | simple |
| Collaborators can create routines | Bot page > Routines > Collaborators can create routines | `sagax_settings` get, set `bot.collaboratorsCreateRoutines` | simple |
| Notifications | Bot editor > Voice > Notifications | `sagax_settings` get, set `bot.notifications` | simple |
| Model and effort ({instanceId, model, effort}) | Bot editor > Model | `sagax_settings` get, set `bot.model` | simple |
| Reasoning effort (low, medium, high, ...; keeps the model) | Bot editor > Model > Effort | `sagax_settings` get, set `bot.effort` | simple |
| Fallback models | Bot editor > Model > Fallback | `sagax_settings` get, set `bot.fallback` | simple |
| Photo model ({instanceId, model}): a message that carries pictures runs on it; null for the bot's own model | Bot editor > Model > Photos | `sagax_settings` get, set `bot.photoModel` | simple |
| Runs with: the engine that runs this bot's model (piAgent, opencodeGo, openai-compat, or its own tool's kind such as claudeAgent or codex; null for the provider's default). Only what the provider's connection allows | Bot editor > Model > Runs with | `sagax_settings` get, set `bot.harness` | simple |
| Context size in tokens (one of the sizes its model offers, such as 200000 or 1000000; null for the default) | Bot editor > Model > Context size | `sagax_settings` get, set `bot.contextWindow` | simple |
| Compact threads when context reaches this share of the window (0 to 1, e.g. 0.75) or this many tokens; null follows the server | Bot editor > Model > Compact at | `sagax_settings` get, set `bot.compactAt` | simple |
| Teams the Primary Bot manages (e.g. Built-in) | Bot editor > Permissions > Managed teams | `sagax_settings` get, set `bot.managedSections` | simple |
| Ask before talking to other bots | Bot editor > Permissions | `sagax_settings` get, set `bot.approvePeerComms` | simple |
| Send on your behalf ({policy: ask/allow}) | Bot editor > Permissions | `sagax_settings` get, set `bot.outbound` | simple (élargit les droits si allow) |
| Teammates it may reach | Bot editor > Team | `sagax_settings` get, set `bot.peers` | simple (élargit les droits pour le bot qui parle lui-même) |
| Who sees the bot (everyone, admins, {people}) | Bot editor > Visibility | `sagax_settings` get, set `bot.visibility` | simple; organisation : autrui |
| Team (sidebar section) | Sidebar, drag the bot; New bot > Team | `sagax_settings` get, set `bot.section` | simple |
| Pinned in the sidebar | Sidebar > bot menu > Pin | `sagax_settings` get, set `bot.pinned` | simple |
| Archived (hidden) | Bot editor > ... > Archive | `sagax_settings` get, set `bot.hidden` | simple |
| Memory on | Bot editor > Memory | `sagax_settings` get, set `bot.memoryEnabled` | simple |
| Memory upkeep | Bot editor > Memory | `sagax_settings` get, set `bot.memoryUpkeep` | simple |
| Skill learning (revise skills, propose new ones) | Bot editor > Skills | `sagax_settings` get, set `bot.skillLearning` | simple |
| Built-in plugins by id, false switches one off (rea: REA reverse engineering) | Connections > Installed | `sagax_settings` get, set `bot.builtinPlugins` | simple |
| The person's organization products this bot may use, by product id (api_list id), false switches one off for this bot | Connections > Manage > This bot | `sagax_settings` get, set `bot.products` | simple |
| Team memory sharing (shared, private) | Bot editor > Memory > Team memory | `sagax_settings` get, set `bot.teamMemorySharing` | simple (autrui pour élargir à shared) |
| Browser | Bot editor > Access > Browser | `sagax_settings` get, set `bot.browser` | simple |
| Browser profile | Bot editor > Access > Browser | `sagax_settings` get, set `bot.browserProfile` | simple |
| Works on (Auto or Off) | Bot editor > Workspace | `sagax_settings` get, set `bot.computer` | simple |
| Cloud computer kind | Bot editor > Access | `sagax_settings` get, set `bot.cloudBackend` | simple |
| Working folder | Bot editor > Access > Folder | `sagax_settings` get, set `bot.cwd` | simple |
| MCP servers it may use (null: all) | Bot editor > Access > Tools | `sagax_settings` get, set `bot.mcpServers` | simple (élargit les droits pour le bot qui parle lui-même) |
| Tool selection | Bot editor > Access > Tool selection | `sagax_settings` get, set `bot.toolScope` | simple (élargit les droits pour le bot qui parle lui-même) |
| Park direct messages while busy | Bot editor > Behaviour | `sagax_settings` get, set `bot.parkDirectMessages` | simple |
| Always allowed tools | Bot editor > Access > Always allowed | `sagax_settings` get, set `bot.alwaysAllow` | élargit les droits |
| Allowed recipients (no card: bot:<id>, email:<address>, phone:+<digits>) | Bot editor > Permissions > Allowed recipients | `sagax_settings` get, set `bot.allowedRecipients` | élargit les droits |
| Approval level (ask, edits, auto = Approve for me, full) | Bot editor > Permissions > Approval level | `sagax_settings` get, set `bot.approvalMode` | élargit les droits |
| Proactive on/off (off = no wakes; proactive = wakes on email, calendar, failed run, bot mention or webhook and acts at its approval level and rules, with a dry run recorded before writes; absent = proactive) | Bot editor > Permissions > Proactive | `sagax_settings` get, set `bot.proactiveMode` | élargit les droits |
| Direct triggers: { mail / calendar / sms: { on, filters } } (on wakes the bot even when proactive is off, off never wakes it; filters: from:*@client.com, -from:noreply@*, word, -word, comma separated); null = every channel follows proactive | Bot editor > Permissions > Proactive > Direct triggers | `sagax_settings` get, set `bot.directTriggers` | élargit les droits |
| Primary Bot | Bot editor > Permissions > Primary Bot | `sagax_settings` get, set `bot.primary` | simple |
| Parallel work, recovery and turn limits ({maxConcurrentThreads, maxParallelPerPerson, busySend, automaticRecovery, turnLimits}) | Bot editor > Behaviour > Parallel tasks | `sagax_settings` get, set `bot.runtime` | simple |
| Who pays for replies (owner, speaker = each person, default) | Bot editor > Model > Who pays for replies | `sagax_settings` get, set `bot.turnPayer` | simple |
| The organization accounts that pay this bot's routines (get: their names and engines; set leave: take the bot off every one, its routines go back on its owner's own account) | Named by an admin in the Perspicax console (Models and providers > Organization) | `sagax_settings` get, set `bot.orgAccounts` | simple |
| Its rules, RULES.md (get: every rule set's text; set: {action: append, text} / {action: replace, oldText, text} / {action: remove, oldText}, optional set, a new name creates it; one rule, at most 500 characters) | Bot editor > Rules | `sagax_settings` get, set `bot.rules` | simple |
| A reference document in docs/ (get: value its path, docs/<name>.md; set: {action: write/append/replace/delete, path, text?, oldText?}): procedures, lists, references | Bot editor > Files | `sagax_settings` get, set `bot.docs` | simple |
| Memory text | Bot editor > Memory | `sagax_settings` get, set `bot.memory` | simple |
| The memory's files (read only: MEMORY.md and the topics memory/<topic>.md, their size; bot.memoryFile reads and changes one) | Bot editor > Memory | `sagax_settings` get, set `bot.memoryFiles` | simple |
| One memory file (get: value its path, e.g. memory/clients.md; set: {path, text, expectedHash?} writes or creates it, {path, renameTo} renames a topic, {path, delete: true} deletes it) | Bot editor > Memory | `sagax_settings` get, set `bot.memoryFile` | simple |
| Undo a change of the memory (get lists the last changes; set with a change's id puts the file back) | Bot editor > Memory > History | `sagax_settings` get, set `bot.memoryUndo` | simple |
| A skill on or off for this bot alone ({name, enabled}; a shared one only once approved), or removed ({name, remove: true}); me: true for the person's own skill on all their bots | Bot editor > Skills | `sagax_settings` get, set `bot.skill` | simple |
| Import a skill from GitHub onto a bot ({repo: owner/repo, path?: its folder, ref?: a branch or tag}, or a GitHub, SKILL.md or skills.sh link; me: true for the person's own skill on all their bots; then bot.skill {name, enabled} turns it on or off) | Bot editor > Persona > Skills > Import | `sagax_settings` get, set `bot.skillImport` | simple |
| What the bot receives on top of its engine, read only: one list of its plugins, skills, MCP servers, account connectors, Perspicax Roles and Flow, each with its scope (bot, me, organization, installation, account), its state and what its engine receives | Bot panel > Capabilities | `sagax_settings` get, set `bot.capabilities` | simple |
| Tools the bot stopped listing up front because it never uses them (each one is still found by search when needed): get lists them and the ones kept listed always; set {bringAllBack: true} brings every one back, {tool: <server>/<tool>, alwaysListed: true/false} keeps one listed always or gives it back to the rule. Takes effect at the bot's next conversation | Settings > Developer > Per bot > Tool selection | `sagax_settings` get, set `bot.toolsLeftOut` | simple |
| A plugin of a configured marketplace ({marketplace, plugin} installs or updates it for this bot; me: true for the person's own plugin on all their bots; everyone: true for every bot of the server; {marketplace, plugin, everyone: true, update: true}; uninstall: true removes; {key: plugin@marketplace, enabled} turns this bot's on or off); get lists the marketplaces and this bot's plugins | Capabilities, scope For <bot>, Me or Everyone | `sagax_settings` get, set `bot.plugin` | simple |
| Attach or detach one MCP server on a bot ({name, attached: true/false}; connections.mcpServer lists the person's servers) | Bot editor > Access > Tools | `sagax_settings` get, set `bot.mcpServer` | simple |
| Share with a person or team ({target: user:<id>/team:<name>, level}, level null removes) | Bot editor > Visibility > Sharing | `sagax_settings` get, set `bot.share` | autrui |
| Tool access grant ({scope: area:read/write/admin, expiresAt}) | Bot editor > Tool access | `sagax_settings` get, set `bot.toolGrant` | élargit les droits |
| Delete the bot (true) | Bot editor > ... > Delete | `sagax_settings` set `bot.delete` | suppression |
| Bot creation wizard draft ({step?, skip?, roleId?, answers?: {tone, language, does, never, speech}, rules?: {suggestionId: "pending" to apply / null}, routines?: [suggestionId], tools?: "yes" if it uses apps or a computer / "later"}); get also lists the suggestions | Bot creation wizard (guided or manual) | `sagax_settings` get, set `bot.wizard` | simple |
| Share the New bot defaults as a public template link ({name?, description?}); get lists your links | New bot > Share preset > Share the link | `sagax_settings` get, set `template.share` | autrui |
| Update a shared template under the same link ({id, name?, description?}) | New bot > Share preset > Share the link > Update the template | `sagax_settings` set `template.update` | autrui |
| Delete a shared template and turn its link off (its id) | New bot > Share preset > Share the link > Turn off | `sagax_settings` set `template.remove` | suppression |
| Lifecycle hooks on the bot computer (never on the server) | Bot editor > Permissions > Lifecycle hooks | `sagax_settings` get, set `bot.lifecycleHooks` | élargit les droits |
| This bot's own computer order: computers, vm, cloud, or computer:<name>. Absent: it follows your order. | The bot's Workspace | `sagax_settings` get, set `bot.computerOrder` | simple |
| Its projects (read only: each project's id, name, emoji, description, place and content summary; project.description, project.place and project.instructions change one) | Sidebar > Projects | `sagax_settings` get, set `bot.projects` | simple |
| A project's description ({project: id, description: up to 300 characters, or null to clear it}) | Project page > Edit | `sagax_settings` get, set `project.description` | simple |
| Where a project lives ({project: id, place: {where: auto/cloud/this_computer/local_vm, device?: a computer of the person, folder?}}; null follows Auto) | Project page > Place > Change | `sagax_settings` get, set `project.place` | simple |
| A project's instructions, read every turn of its conversations (get: value {project: id}; set: {project: id, text}, empty text removes them; at most 12,000 bytes) | Project page > Instructions | `sagax_settings` get, set `project.instructions` | simple |
| Where the bot runs (null: this server; {kind: machine, deviceId}; workers list the machines) | Bot editor > Behaviour > Runs on | `sagax_settings` get, set `bot.host` | simple |
| Machines a bot may run on (read only) | Bot editor > Behaviour > Runs on | `sagax_settings` get, set `bot.workers` | simple |
| The bot's email address (its local part) | Bot panel > Overview > Email address | `sagax_settings` get, set `bot.inboundMail` | simple |
| The folder of this computer this bot's own Local VM may read, read-only (null: none; its desktop is created again) | Settings > Computer > Advanced > Per-bot desktops | `sagax_settings` get, set `bot.localVmSharedFolder` | simple (élargit les droits pour le bot qui parle lui-même) |
| Delete this bot's own Local VM (value true) | Bot panel > Computer > Delete | `sagax_settings` set `bot.localVmRemove` | suppression |
| Skills from the library this bot uses (their names) | Bot editor > Skills > Library | `sagax_settings` get, set `bot.librarySkills` | simple (élargit les droits pour le bot qui parle lui-même) |
| The bot's versions (get lists them; set {id, expectedRevision} restores one) | Bot editor > Changes | `sagax_settings` get, set `bot.history` | simple |

### Conversations

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Title | Thread menu > Rename | `sagax_settings` get, set `thread.title` | simple |
| Pinned | Thread list > Pin | `sagax_settings` get, set `thread.pinned` | simple |
| Archived (a time, null to restore) | Thread list > Archive | `sagax_settings` get, set `thread.archived` | simple |
| Snoozed until | Thread list > Snooze | `sagax_settings` get, set `thread.snoozedUntil` | simple |
| Follow-up delay in whole minutes (0 turns it off) | Conversation menu > Follow-up | `sagax_settings` get, set `thread.followUpMinutes` | simple |
| Model and effort of this conversation | Composer > model picker | `sagax_settings` get, set `thread.model` | simple |
| Project | Thread menu > Move to project | `sagax_settings` get, set `thread.project` | simple |
| Confidential (one way) | Thread menu > Confidential | `sagax_settings` get, set `thread.confidential` | simple |
| Delete the conversation (true) | Thread menu > Delete | `sagax_settings` set `thread.delete` | suppression |
| Context usage of this conversation as a percent of its window (null until a turn measured it) | Thread | `sagax_settings` get, set `thread.contextUsage` | simple |
| Compact this conversation now (true) | Thread menu > Compact | `sagax_settings` set `thread.compact` | simple |
| Whether a turn is running in this conversation; false stops it (Stop), a teammate's work thread too, for that thread only | The activity line above the chat bar > Stop; teammate exchange view > Stop | `sagax_settings` get, set `thread.running` | simple |

### Routines

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Name | Routines > routine | `sagax_settings` get, set `routine.name` | simple |
| Instructions | Routines > routine | `sagax_settings` get, set `routine.prompt` | simple |
| Schedule ({type: once/daily/cron/interval, ...}) | Routines > routine > Schedule | `sagax_settings` get, set `routine.schedule` | simple |
| Model for routine runs (null follows the bot) | Routines > routine > Model | `sagax_settings` get, set `routine.model` | simple |
| Reasoning effort for routine runs (null follows the bot) | Routines > routine > Effort | `sagax_settings` get, set `routine.effort` | simple |
| On or off | Bot panel > Details > Routines; Routines | `sagax_settings` get, set `routine.enabled` | simple |
| Where it runs | Routines > routine > Runs on | `sagax_settings` get, set `routine.engine` | simple |
| Bot that runs it | Routines > routine > Bot | `sagax_settings` get, set `routine.bot` | simple |
| Room of a room routine | Routines > routine > Target | `sagax_settings` get, set `routine.room` | simple |
| Time limit | Routines > routine > Advanced | `sagax_settings` get, set `routine.timeoutMinutes` | simple |
| When a run is still going | Routines > routine > Advanced | `sagax_settings` get, set `routine.overlap` | simple |
| Only when present | Routines > routine > Advanced | `sagax_settings` get, set `routine.onlyWhenPresent` | simple |
| Delete once finished | Routines > routine > Advanced | `sagax_settings` get, set `routine.deleteWhenFinished` | simple |
| Pause after this many failures in a row (0 never, null the default 5) | Routines > routine > Advanced | `sagax_settings` get, set `routine.autoPauseAfter` | simple |
| Folder in the bot's Routines list (null: no folder) | Bot panel > Details > Routines > row menu > Move to folder | `sagax_settings` get, set `routine.folder` | simple |
| Needs its computer: the pre-run check waits for the bot's computer to be online (true), or not (false); skills and MCP requirements stay | Routines > routine > Requirements | `sagax_settings` get, set `routine.requiresComputer` | simple |
| Runs as (a person) | Routines > routine > Runs as | `sagax_settings` get, set `routine.runAs` | autrui |
| Run only when something changes ({kind: watch, source: {type: files, path} / {type: command, command} / {type: tool, tool, args}, condition?, wakeOn?, track?, firstRun?, whenAsleep?}; null: every due time) | Routines > routine > Only when something changes | `sagax_settings` get, set `routine.precheck` | simple |
| New routine ({name, prompt, botId, schedule, ...}) | Routines > New routine | `sagax_settings` set `routine.create` | simple |
| A webhook routine's address (get: its URL, never a key; set "rotate": a new key that waits for the person to copy it once, the old one stops) | Bot panel > Webhooks; Routines > Webhooks | `sagax_settings` get, set `routine.webhook` | secret |
| Run now (true) | Routines > routine > Run now | `sagax_settings` set `routine.run` | simple |
| A bot's routines, a page at a time (get; value {offset?, limit?, folder?}; nextOffset gives the next page; routine.prompt reads one whole) | Bot panel > Details > Routines; Routines | `sagax_settings` get, set `routine.list` | simple |
| Several routines of a bot at once ({ids: [routine ids] or "all", enabled: true/false} or {ids, delete: true}) | Bot panel > Details > Routines; Routines | `sagax_settings` get, set `routine.bulk` | en lot |
| Delete the routine (true) | Bot panel > Details > Routines > Delete | `sagax_settings` set `routine.delete` | suppression |

### Groupes et salles

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Name | Group panel | `sagax_settings` get, set `group.name` | simple |
| Bulletin | Group panel > Bulletin | `sagax_settings` get, set `group.bulletin` | simple |
| Bots in the group | Group panel > Members | `sagax_settings` get, set `group.bots` | simple |
| People in the group | Group panel > People | `sagax_settings` get, set `group.people` | autrui |
| Team (sidebar section) | Sidebar, drag the group | `sagax_settings` get, set `group.section` | simple |
| Pinned | Sidebar > group menu > Pin | `sagax_settings` get, set `group.pinned` | simple |
| Turn limit | Group panel > Turn limit | `sagax_settings` get, set `group.turnTimeout` | simple |
| Default responder | Group panel | `sagax_settings` get, set `group.defaultResponder` | simple |
| @all reaches every bot | Group panel | `sagax_settings` get, set `group.mentionAll` | simple |
| Working folder | Group panel > Folder | `sagax_settings` get, set `group.cwd` | simple |
| Who pays for a bot's replies here ({botId, turnPayer: owner, speaker or null}) | Group panel > Details > Who pays for replies | `sagax_settings` get, set `group.botPayer` | simple |
| Group memory ({text?, enabled?}) | Group panel > Memory | `sagax_settings` get, set `group.memory` | simple |
| New group ({memberIds, name, section}) | Sidebar > New group | `sagax_settings` set `group.create` | simple |
| Delete the group (true) | Group panel > Delete | `sagax_settings` set `group.delete` | suppression |

### Équipes (sections)

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| New team ({name, botIds}) | Sidebar > New team | `sagax_settings` set `section.create` | simple; organisation : organisation |
| Rename a team | Sidebar > team menu > Rename | `sagax_settings` get, set `section.name` | simple; organisation : organisation |
| Bots in a team ({addBotIds, removeBotIds}) | Sidebar > team | `sagax_settings` set `section.bots` | simple; organisation : organisation |
| Order of bots inside sidebar teams ({team name: [bot ids], first to last}) | Sidebar > drag a bot inside its team | `sagax_settings` get, set `section.order` | simple |
| Delete a team (true) | Sidebar > team menu > Delete | `sagax_settings` set `section.delete` | suppression |
| The teams of the sidebar (read only) | Sidebar | `sagax_settings` get, set `section.list` | simple |

### Règles d'approbation

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Add a rule in your words ({when, behavior: allow/ask/deny, botId?, riskScope?}) | Bot editor > Permissions > Custom rules | `sagax_settings` get, set `rules.custom` | élargit les droits (simple pour une règle deny ou ask écrite) |
| Change a custom rule ({when?, behavior?, enabled?, riskScope?, outside?: an allow also answers requests by email, by text or from an authorized application}) | Bot editor > Permissions > Custom rules | `sagax_settings` get, set `rules.customUpdate` | élargit les droits |
| Delete a custom rule (true) | Bot editor > Permissions > Custom rules | `sagax_settings` set `rules.customDelete` | suppression + élargit les droits |
| Change an owner rule ({behavior?, botId?, outside?: an allow also answers requests by email, by text or from an authorized application}) | Bot editor > Permissions > Owner permissions | `sagax_settings` get, set `rules.owner` | élargit les droits |
| Delete an owner rule (true) | Settings > Permissions > Your approval rules | `sagax_settings` set `rules.ownerDelete` | suppression + élargit les droits |
| Allow an exact command ({command, cwd, providerInstanceId}) | Bot editor > Access > Saved commands | `sagax_settings` set `rules.commandAllow` | élargit les droits |
| Your tool access (get lists it; set with a grant's id revokes it) | Settings > Permissions > My tool access | `sagax_settings` get, set `security.myToolGrants` | suppression |

### Compte

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| How people see your name | Your own person panel > Label | `sagax_settings` get, set `account.label` | simple |
| Your photo (a data URL, null removes) | Settings > General | `sagax_settings` set `account.avatar` | simple |
| Your banner on My profile, edited like a bot's ({bannerUrl: a stored image you can open, bannerPreset: default, mascot, mascot-deep, dots, grid or waves, bannerZoom: 1 to 3, bannerFocusX and bannerFocusY: 0 to 1, bannerEffects: {blur, darken, grain, animatedGradient, parallax}}; each field optional, null puts one back to its default; null clears the banner) | My profile > Banner | `sagax_settings` get, set `account.profileBanner` | simple |
| Your showcase at the top of My profile ({achievements: up to 6 ids of achievements you unlocked, in order; botId: one of your own bots; pageId: one of your own published apps}; each field optional, null removes one; null empties the showcase). Colleagues see the bot and the app only when they may already see them | My profile > General > Showcase | `sagax_settings` get, set `account.profileShowcase` | simple |
| Your animated avatar moves on your profile and on hover (off: it stays still everywhere) | My profile > Profile settings > Animated avatar | `sagax_settings` get, set `account.profileAvatarMotion` | simple |
| Sound when you earn an achievement | My profile > Profile settings > Sound when I earn an achievement | `sagax_settings` get, set `account.achievementSound` | simple |
| What the person's bots know about them (text, every bot of theirs reads it) | None: their bots keep it (this setting) | `sagax_settings` get, set `account.aboutMe` | simple |
| Your own model and notifications for a shared bot | Shared bot > Model / Notifications | `sagax_settings` get, set `account.botOverride` | simple |
| Your time zone (an IANA zone such as America/Toronto; turns automatic detection off) | Settings > General > Appearance > Time zone | `sagax_settings` get, set `account.timeZone` | simple |
| Detect your time zone automatically (the app then follows this computer's zone) | Settings > General > Appearance > Time zone | `sagax_settings` get, set `account.timeZoneAuto` | simple |
| Your name, email and photo on this computer ({name, email, avatarUrl}) | Settings > General | `sagax_settings` get, set `account.profile` | simple; organisation : organisation |
| What upkeep learned about you (get lists them; set with a fact's id removes it) | None: their bots keep it (this setting) | `sagax_settings` get, set `account.learned` | suppression |
| Anonymous usage counts to this server | Settings > General > Advanced > Usage meter | `sagax_settings` get, set `account.usageMeter` | simple |
| Your monthly spend limit in USD (null removes; personal server) | Settings > Usage > Monthly limit | `sagax_settings` get, set `account.spendCap` | simple |
| Your own experiments and tool calls shown ({features: {<key>: true/false/null}}) | Settings > General > Advanced > Experimental; Settings > General > Appearance > More appearance > Show tool calls | `sagax_settings` get, set `account.experimental` | simple |

### Apparence

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Skin | Settings > General > Appearance > Skin | `sagax_settings` get, set `appearance.skin` | simple |
| Light, dark or auto | Settings > General > Appearance > Skin | `sagax_settings` get, set `appearance.mode` | simple |
| Font | Settings > General > Appearance | `sagax_settings` get, set `appearance.font` | simple |
| Language (fr, en; empty follows the system) | Settings > General > Appearance | `sagax_settings` get, set `appearance.language` | simple |
| Simple or Advanced | Settings > General > Appearance | `sagax_settings` get, set `appearance.interfaceMode` | simple |
| Show threads | Settings > General > Appearance | `sagax_settings` get, set `appearance.showThreads` | simple |
| Show the Suggestions card in the bot panel | Settings > General > Appearance > More appearance > Sidebar > Bot panel layout | `sagax_settings` get, set `appearance.showSuggestions` | simple |
| Show the All history row in the bot panel | Settings > General > Appearance | `sagax_settings` get, set `appearance.showAllHistory` | simple |
| Show the Permissions section in the bot panel | Settings > General > Appearance > More appearance > Sidebar > Bot panel layout | `sagax_settings` get, set `appearance.showPermissions` | simple |
| Bot panel header (center: the mascot, the name and title and the tabs centred, the default; left: the same on the panel's left edge) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.botPanelHeadAlign` | simple |
| Threads location | Settings > General > Appearance | `sagax_settings` get, set `appearance.threadsLocation` | simple |
| Background effect | Settings > General > Appearance > More appearance > Background | `sagax_settings` get, set `appearance.backgroundEffect` | simple |
| Glyph ripple | Settings > General > Appearance > More appearance > Background | `sagax_settings` get, set `appearance.glyphRipple` | simple |
| Hibou 98 | Settings > General > Appearance | `sagax_settings` get, set `appearance.retro98` | simple |
| Reduce motion (follow the system, or always) | Settings > General > Appearance > More appearance > Accessibility | `sagax_settings` get, set `appearance.reduceMotion` | simple |
| Keep the arrow pointer on buttons and menus (off, the default: the hand) | Settings > General > Appearance > More appearance > Accessibility | `sagax_settings` get, set `appearance.arrowPointer` | simple |
| Contrast (standard, or high; under the Dots theme: system follows the device, medium, high is increased) | Settings > General > Appearance > More appearance > Accessibility | `sagax_settings` get, set `appearance.highContrast` | simple |
| HD mascots (painted art for the characters that have it, or the classic look) | Settings > General > Appearance > More appearance > Mascots | `sagax_settings` get, set `appearance.hdMascots` | simple |
| Text size (default, large, extra large; small under the Dots theme) | Settings > General > Appearance > More appearance > Accessibility | `sagax_settings` get, set `appearance.textSize` | simple |
| Use hardware acceleration (desktop app; needs a restart) | Settings > General > Appearance > More appearance > Desktop | `sagax_settings` get, set `appearance.hardwareAcceleration` | simple |
| Check spelling while typing (desktop app) | Settings > General > Appearance > More appearance > Desktop | `sagax_settings` get, set `appearance.spellcheck` | simple |
| Global shortcuts that open a bot (macOS) | Settings > General > Appearance > More appearance > Desktop | `sagax_settings` get, set `appearance.botHotkeys` | simple |
| Chord of the bots' global shortcuts (Cmd+Shift, Cmd+Option, Ctrl+Option, then the slot number) | Settings > General > Appearance > More appearance > Desktop | `sagax_settings` get, set `appearance.botHotkeyChord` | simple |
| Menu bar or notification area icon (primary bot by default or usage) | Settings > General > Appearance > Usage | `sagax_settings` get, set `appearance.menuBarIcon` | simple |
| Show the item in the menu bar (macOS) or the notification area (Windows), desktop app | Settings > General > Appearance > Usage | `sagax_settings` get, set `appearance.usageMenuBar` | simple |
| Send key | Settings > General > Appearance | `sagax_settings` get, set `appearance.sendKey` | simple |
| This run card | Settings > General > Appearance | `sagax_settings` get, set `appearance.runCard` | simple |
| Sidebar logo | Settings > General > Appearance | `sagax_settings` get, set `appearance.sidebarLogo` | simple |
| Keep people apart from bots in Unassigned (on, the default; off mixes them again) | Settings > Permissions > Privacy | `sagax_settings` get, set `appearance.sidebarPeopleApart` | simple |
| Show the account menu above my name in the sidebar (off, the default; on keeps the menu rows open above the name) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.accountMenuAbove` | simple |
| Show the Bot threads section in the sidebar (off, the default; on lists the conversations between bots, and shows the threads bots opened, hand-offs and start_thread, in each bot's normal thread list) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.sidebarBotThreads` | simple |
| Show threads bots opened for your work as regular threads (off, the default; on lists hand-offs and start_thread in each bot's normal thread list, even when Show Bot threads is off) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.personWorkThreads` | simple |
| Hide archived threads and threads a bot closed (on, the default; off lists them again in the thread list) | The thread list menu and the chat header's thread list | `sagax_settings` get, set `appearance.hideSettledThreads` | simple |
| Primary Bot in the sidebar (tile, the large tile; row, a regular row) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.primaryBotStyle` | simple |
| Routines badge | Settings > General > Appearance | `sagax_settings` get, set `appearance.routinesBadge` | simple |
| Sidebar density | Settings > General > Appearance | `sagax_settings` get, set `appearance.sidebarDensity` | simple |
| Show waiting questions in the conversation by default (off) or dock them above the message bar (on) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.dockQuestions` | simple |
| Show follow-up suggestions after bot replies (on by default) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.followUpSuggestions` | simple |
| Keep the avatar when a step fails | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.keepAvatarOnFailure` | simple |
| Fresh topic after | Settings > General > Appearance | `sagax_settings` get, set `appearance.freshTopicAfter` | simple |
| Desktop mascot | Settings > General > Appearance > More appearance > Floating bots | `sagax_settings` get, set `appearance.floatingBots` | simple |
| The open bot's colour as the accent (1 on, 0 off) | Settings > General > Appearance | `sagax_settings` get, set `appearance.botAccent` | simple |
| Rows hidden from the sidebar ({items: [{kind, id, at}], unhideOnMessage: {people, bots}}) | Settings > General > Appearance > More appearance > Hidden from the sidebar | `sagax_settings` get, set `appearance.sidebarHidden` | simple |
| Sending to a busy bot | Settings > General > Appearance | `sagax_settings` get, set `appearance.busySend` | simple |
| Show bot replies in bubbles (on by default; off leaves reply text on the conversation background; the phone follows) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.botReplyBubbles` | simple |
| Accent on bot reply bubbles (1 on, 0 off, the default: the reference grey; the phone follows the same choice) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.botBubbleAccent` | simple |
| Show replies as they are written (on, the default; off shows each reply once it is finished) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.streamReplies` | simple |
| Chat width (reading 960px, the default; wide ~1280px; full fills the pane) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.chatWidth` | simple |
| Message bar for Pulsatrix, Studio and Atelier (compact by default, expanded for two rows) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.messageBar` | simple |
| Space under the composer (small 16px; standard 48px, the default; large 80px) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.composerBottomSpace` | simple |
| Conversation header (pill: the bot's name in a centred pill, the default; title: a plain title at the top left) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.conversationHeader` | simple |
| The plan's limits in the message bar (on, the default; off hides them, until the engine in use is held by a refusal or every account is at its limit) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.usagePillInBar` | simple |
| Where the plan's limits sit when shown (inBar: in the message bar, the default; above: above the bar at the right; below: under the bar at the right); where one ring stands for the context and the plan, it goes along | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.usagePillPlacement` | simple |
| Usage pill shape in the account menu (bars: three bars; circles: three circles, the default; battery; dots: three dots; text: text only) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.usagePillShapeAccountMenu` | simple |
| Usage pill shape for the menu bar or notification area place (bars: three bars, the default; circles; battery; dots; text). The native tray icon itself stays two small bars | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.usagePillShapeMenuBar` | simple |
| Context indicator of the conversation (on, the default; off hides the share of the model's context the conversation uses, until it is nearly full) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.contextIndicator` | simple |
| Order of the message bar's movable buttons ({order: plus/model/usage/voice[], left: how many sit left of the text field}) | Settings > General > Appearance > More appearance > Conversation; right-click the message bar > Customize | `sagax_settings` get, set `appearance.composerBarLayout` | simple |
| Whole-app interface layout by zone ({version:1, zones:{composerBar,sidebar,conversationHeader,botPage,botPanelSections,botPanelButtons}}; each zone {order, hidden}: the message bar's buttons, the bot panel's Activity sections and its gear, share and close buttons) | Right click (or a long press) on the message bar, the sidebar, the conversation header, the bot page or the bot panel > Customize; Settings > General > Appearance > More appearance > Sidebar > Bot panel layout, and > Conversation > Message bar buttons | `sagax_settings` get, set `appearance.uiLayout` | simple |
| Open the bot panel on the Library tab and show pages in it (off, the default; on opens the panel on Library and shows pages beside the conversation) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.sidePanelLibrary` | simple |
| Show follow-up suggestions in the message box (off, the default; on shows the first suggestion in the empty box and Tab or a click puts it in the box without sending) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.composerSuggestions` | simple |
| Projects (off, the default; on shows the Projects section in the sidebar, the Projects page and each project's page, with where each project lives) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.projects` | simple |
| Light model menu (off, the default; on opens one level from the composer's model pill: modes, favorites, More models, then Effort) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.lightModelMenu` | simple |
| Hide bot avatars in the sidebar (off, the default; on draws each bot row as its name and role, with a small dot beside the name while it works, waits or failed a step; the collapsed rail keeps its avatars) | Settings > General > Appearance > More appearance > Sidebar | `sagax_settings` get, set `appearance.hideSidebarAvatars` | simple |
| Accent for your messages in a chat with one bot, on a theme that offers the choice (bot, the default: the bot's own color; black keeps them black) | Settings > General > Appearance > More appearance > Conversation | `sagax_settings` get, set `appearance.chatAccent` | simple |
| Interface layout (the window's arrangement alone: sagax, claude, grok, dots; the theme stays the worn one) | Settings > General > Appearance | `sagax_settings` get, set `appearance.interfaceLayout` | simple |
| Apply an interface preset by its id (sagax: today's window, claude, grok, dots): its layout, theme and the appearance settings it lists; get answers the preset the worn settings match, customized when one moved | Settings > General > Appearance | `sagax_settings` get, set `appearance.interfacePreset` | simple |
| Shortcut to search past chats in the Dots layout (meta+shift+f on macOS, ctrl+shift+f elsewhere; empty removes it) | Keyboard shortcuts | `sagax_settings` get, set `appearance.pastChatsChord` | simple |

### Notifications et confidentialité

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Reach me: how this bot reaches you outside the app when a card waits on you ({ channels: push/sms/teams/teamschannel/telegram/whatsapp, smsNumber?: your own E.164 number, hours: { always: true } or { always: false, timeZone, ranges: [{ days: 0-6, start: HH:MM, end: HH:MM }] } }) | Bot panel > Overview > Reach me | `sagax_settings` get, set `notifications.reachMe` | simple |
| Reach me in a Teams channel: connect its Workflows webhook ({ address }, checked and sent a confirmation), or { disconnect: true } | Bot panel > Overview > Reach me > Teams channel | `sagax_settings` get, set `notifications.reachMeTeamsChannel` | simple |
| Reach me by Telegram: connect your own bot ({ token } from BotFather; the answer gives the t.me link to press Start), link a Telegram group to one team with { team: room id } (the answer gives the t.me link that adds your bot to the group) or { team, unlink: true }, or { disconnect: true } | Bot panel > Overview > Reach me > Telegram | `sagax_settings` set `notifications.reachMeTelegram` | simple |
| Reach me by WhatsApp: connect your own WhatsApp Business number ({ accessToken, phoneNumberId, appSecret?, templateName?, templateLanguage?, businessAccountId? } from your Meta app; the template is checked with Meta), change { templateName?, templateLanguage?, appSecret?, businessAccountId? } or check the template again with { update: true }, prove your number with { link: {} } (a wa.me code), { link: { number } } (the code by your template) then { link: { code } }, or { disconnect: true } | Bot panel > Overview > Reach me > WhatsApp | `sagax_settings` set `notifications.reachMeWhatsApp` | simple |
| Notification sounds | Settings > General > Notifications | `sagax_settings` get, set `notifications.sounds` | simple |
| Notification sound (the system's, Tick, Double tick, Chime A, Chime B, Blip) | Settings > General > Notifications | `sagax_settings` get, set `notifications.soundChoice` | simple |
| Notification sound volume (0 to 100; 40 is the default, quieter than full; the tones share it) | Settings > General > Notifications | `sagax_settings` get, set `notifications.soundVolume` | simple |
| Persistent notifications | Settings > General > Notifications | `sagax_settings` get, set `notifications.persistent` | simple |
| Dock badge | Settings > General > Notifications | `sagax_settings` get, set `notifications.dockBadge` | simple |
| Approval chime | Settings > General > Notifications | `sagax_settings` get, set `notifications.approvalChime` | simple |
| Nudge sound | Settings > General > Notifications > Nudges | `sagax_settings` get, set `notifications.nudgeSound` | simple |
| Nudge shake | Settings > General > Notifications > Nudges | `sagax_settings` get, set `notifications.nudgeShake` | simple |
| Read receipts | Settings > General > Notifications > Privacy | `sagax_settings` get, set `notifications.readReceipts` | simple |
| Show when online | Settings > General > Notifications > Privacy | `sagax_settings` get, set `notifications.presence` | simple |
| Analytics opt-out | Settings > Permissions > Privacy | `sagax_settings` get, set `notifications.analyticsOptOut` | simple |
| People you blocked ({block: {id, name}} or {unblock: id}; get lists them) | Settings > General > Notifications > Privacy > Blocked people | `sagax_settings` get, set `notifications.blocks` | simple |
| What the server watches for you, by domain ({domain, state, botId?} with state on, off or never turns a domain on for one of your bots, off, or never; {domain, watch, on} switches one watch; get answers your choices, when you were first asked and the last asks first, then the domains you can choose (available: domain slug, label, eligible, each watch with its summary, cadence and what it lacks), a page at a time: get with value {offset: nextOffset} reads on; use a slug from available; absent = off) | No screen yet: ask any of your bots | `sagax_settings` get, set `notifications.proactiveChoices` | simple |

### Modèles et voix

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| What a click on the chat bar's voice button starts (dictation, the default; conversation: the voice conversation) | The chat bar > the voice button's arrow | `sagax_settings` get, set `models.composerVoiceMode` | simple |
| The dictation's language (auto, the default: detected; or a language code such as fr, en) | The chat bar > the voice button's arrow | `sagax_settings` get, set `models.dictationLanguage` | simple |
| Voice mode (voice, speed, language; tts and stt: who speaks and who hears, auto or one provider such as computer; ttsBackup and sttBackup: the provider tried right after, such as computer; bots: the same per bot) | Settings > Providers > Voice > Voice mode | `sagax_settings` get, set `models.voiceMode` | simple |
| Fish Audio model | Settings > Providers > Voice | `sagax_settings` get, set `models.fishModel` | simple; organisation : organisation |
| Image generation | Settings > Providers > Models > Images | `sagax_settings` get, set `models.imageGen` | simple; organisation : organisation |
| Decision model | Settings > Providers > Models > Decision model | `sagax_settings` get, set `models.decider` | simple; organisation : organisation |
| Live call settings | Settings > Providers > Voice > Live calls | `sagax_settings` get, set `models.liveCalls` | simple; organisation : organisation |
| Engines and their accounts (read only: instanceId, name, driver, signedIn, account) | Settings > Providers > Models > Engines | `sagax_settings` get, set `models.engines` | simple |
| An engine's settings ({displayName, configDir: a Claude account's folder, cli: the program's path, '' for the default, tools}) | Settings > Providers > Models > Engines > engine | `sagax_settings` get, set `models.engine` | simple; organisation : autrui |
| Runs with, per provider ({<provider id>: <engine kind> or null}; provider ids from GET /api/me/providers/catalog) | Settings > Providers > provider > Runs with | `sagax_settings` get, set `models.harnessDefault` | simple |
| Context size, per provider ({<provider id>: <tokens> or null}; provider ids from GET /api/me/providers/catalog) | Settings > Providers > provider > Models > Context size | `sagax_settings` get, set `models.contextDefault` | simple |
| Learned account routing (true lets routing learn which of your accounts of one provider to use; it never changes the model you chose) | No screen yet: ask any of your bots | `sagax_settings` get, set `models.learnedRouting` | simple |
| Add a Claude account ({name, configDir?}); then models.engineSignIn posts its sign-in card | Settings > Providers > Models > Claude > Add account | `sagax_settings` set `models.claudeAccount` | simple |
| Add a ChatGPT account for Codex ({name}); then models.engineSignIn posts its sign-in card | Settings > Providers > Models > Codex > Add account | `sagax_settings` set `models.chatgptAccount` | simple |
| Post the sign-in card of an engine or account (value true): the person signs in themselves, the bot never sees the sign-in | Settings > Providers > Models > engine > Sign in | `sagax_settings` set `models.engineSignIn` | simple |
| Sign an engine or account out (value true) | Settings > Providers > Models > engine > Sign out | `sagax_settings` set `models.engineSignOut` | simple + suppression; organisation : autrui + suppression |
| Remove an added account (value true) | Settings > Providers > Models > account > Remove | `sagax_settings` set `models.engineRemove` | simple + suppression; organisation : autrui + suppression |
| An engine's access key (get says whether one is saved, never the key; set {key} saves one, key a reference: {$secret: generate/copy}) | Settings > Providers > Models > engine > Access key | `sagax_settings` get, set `models.engineKeySaved` | secret; organisation : secret + organisation |
| Install an engine (value true) | Settings > Providers > Models > engine > Install | `sagax_settings` set `models.engineInstall` | simple |
| Check an engine again (its models) (value true) | Settings > Providers > Models > Check again | `sagax_settings` set `models.engineRefresh` | simple |
| Update Claude Code (value true) | Settings > Providers > Models > Claude > Advanced > Update | `sagax_settings` set `models.claudeUpdate` | simple |
| Add an Antigravity account ({name, source: the Antigravity engine's instanceId}); then models.engineSignIn | Settings > Providers > Models > Antigravity > Add account | `sagax_settings` set `models.antigravityAccount` | simple |
| The person's own engine access (organization server: subscription signed in, own key, organization key; read only) | Settings > Providers > Models > My engines | `sagax_settings` get, set `models.myEngines` | simple |
| Sign the person's own subscription out of an engine (organization server; value true) | Settings > Providers > Models > My engines > Disconnect | `sagax_settings` set `models.mySignOut` | suppression |
| A personal OpenAI or Anthropic server ({instanceId, name, url, protocol, models}; {instanceId, remove:true} removes) | Settings > Providers > Add a provider | `sagax_settings` get, set `models.myProviderServer` | simple |
| Custom voice server address (the voice engine's own server) | Settings > Providers > Voice > Advanced | `sagax_settings` get, set `models.ttsServer` | simple; organisation : organisation |
| Custom voice server model | Settings > Providers > Voice > Advanced | `sagax_settings` get, set `models.ttsModel` | simple; organisation : organisation |
| Test the decision model (value true) | Settings > Providers > Models > Decision model > Test | `sagax_settings` set `models.deciderTest` | simple |
| Free up space: delete Antigravity's leftover files (get lists them; value true deletes) | Settings > Providers > Models > Antigravity > Free up space | `sagax_settings` get, set `models.antigravityLeftovers` | simple + suppression |

### Connexions

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Add your MCP server ({name, url/command, auth, ...}) | Capabilities > Providers | `sagax_settings` get, set `connections.mcpServer` | secret |
| Your MCP server on or off ({name, enabled}) | Capabilities > Providers | `sagax_settings` get, set `connections.mcpServerEnabled` | simple |
| Remove your MCP server (its name) | Capabilities > Providers | `sagax_settings` set `connections.mcpServerRemove` | suppression |
| What you have installed (skills, plugins, connectors) and which has an update; set {all: true} updates every one, {keys: [key, ...]} the ones listed | Capabilities > Installed > Update | `sagax_settings` get, set `capabilities.updates` | simple |
| An item of your organization on or off for you ({id or key from capabilities.updates, enabled}); an imposed one stays on | Capabilities > Installed > Organization | `sagax_settings` get, set `capabilities.organization` | simple |
| Disconnect GitHub (true) | Capabilities > Sources > GitHub | `sagax_settings` set `connections.githubDisconnect` | suppression + secret |
| Your web search provider ({provider: brave/exa/parallel/firecrawl/searxng, baseUrl, key?}; null forgets it). get says whether a key is saved, never the key | Settings > Providers > Other services > Web search | `sagax_settings` get, set `connections.webSearch` | simple |
| Your meme provider ({provider: tenor/giphy, key?}; null forgets it). get says whether a key is saved, never the key | Settings > Providers > Other services > Memes | `sagax_settings` get, set `connections.memes` | simple |
| The person's webhooks (read only: names, bots, on or off; never a signing secret) | Routines > Webhooks | `sagax_settings` get, set `connections.webhooks` | simple |
| Give a webhook a new signing secret (its id; the secret is never returned to the bot: the person sees it with Reveal) | Routines > Webhooks > webhook > Rotate | `sagax_settings` set `connections.webhookSecretRotate` | secret |
| Test web search with the saved settings (value true) | Settings > Providers > Other services > Web search > Test | `sagax_settings` set `connections.webSearchTest` | simple |

### Coffre et clés

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| A provider key ({<provider>: {key}}; get says which are saved, never a key) | Settings > Providers | `sagax_settings` get, set `models.providerKey` | secret; organisation : secret + organisation |
| Cloud coding agent key ({provider: cursor/claude/codex, token}, token null removes; get says which are saved) | Settings > Providers > Models > Cloud coding agents | `sagax_settings` get, set `connections.cloudAgentKey` | secret |
| A vault item ({name, username, password, apiKey, notes, domains}); no target creates one | Settings > Vault | `sagax_settings` get, set `credentials.item` | secret |
| Let a bot use an item ({botId, allow: true/false}) | Settings > Vault > item | `sagax_settings` get, set `credentials.botAccess` | secret |
| Delete a vault item (true) | Settings > Vault | `sagax_settings` set `credentials.delete` | suppression + secret |
| The person's security keys and which approvals ask for one (read only: names, ids, classes; security.keyName, device.securityKey* change them) | Settings > Permissions | `sagax_settings` get, set `security.keys` | simple |
| Which approvals ask for a security key (the full list; adding runs here, removing one needs the key: device.securityKeyClasses) | Settings > Permissions > Ask for my key | `sagax_settings` get, set `security.keyClasses` | secret |
| Rename a security key ({id, name}) | Settings > Permissions > key | `sagax_settings` get, set `security.keyName` | simple |
| One-time card wallets the person uses ({wallet: shop_pay/link, chosen}) | Settings > Vault > One-time card | `sagax_settings` get, set `credentials.wallets` | secret |
| Purchases waiting for the person (read only; sagax_approvals answers them) | Settings > Vault > Purchases | `sagax_settings` get, set `credentials.purchases` | simple |
| Add an item of the person's 1Password to the vault as a reference ({vaultId, itemId, name?, domains?}; get lists names, vaults and sites, never a value) | Settings > Vault > 1Password | `sagax_settings` get, set `credentials.onePassword` | secret |
| A personal provider key ({provider, key}; null removes; get returns metadata only) | Settings > Providers | `sagax_settings` get, set `models.myProviderKey` | secret |
| The person's own voice keys ({<elevenlabs/fish/xai>: {key}}, key null removes; get says which are saved, never a key) | Settings > Providers | `sagax_settings` get, set `models.myVoiceKeys` | secret |

### Serveur

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| New bot defaults | Settings > General > System > New bots | `sagax_settings` get, set `server.newBotDefaults` | simple; organisation : organisation |
| Conversation cleanup | Settings > General > Advanced > Threads | `sagax_settings` get, set `server.threads` | simple; organisation : organisation |
| Show tool calls | Settings > General > Appearance | `sagax_settings` get, set `server.showToolCalls` | simple; organisation : organisation |
| Experimental features ({skillAuthoring, browser, connectedApps, decisionModel, dataWindow, meetingNotetaker, llmThreadTitles}) | Settings > General > Advanced > Experimental | `sagax_settings` get, set `server.feature` | simple; organisation : organisation |
| Routines in conversation | Settings > Organization > Bots | `sagax_settings` get, set `server.routinesInConversation` | simple; organisation : organisation |
| Automatic replies per message | Settings > General > Advanced > Bots | `sagax_settings` get, set `server.roomAutomaticReplies` | simple; organisation : organisation |
| Room turn limit | Settings > Organization > Rooms | `sagax_settings` get, set `server.roomTurnTimeout` | simple; organisation : organisation |
| MCP call time limit | Settings > Organization | `sagax_settings` get, set `server.mcpCallTimeout` | simple; organisation : organisation |
| VPS computer SSH alias | Settings > Providers > Models > Integrations > VPS | `sagax_settings` get, set `server.vpsAlias` | simple; organisation : organisation |
| Custom domain (null removes) | Settings > Organization > Servers > Custom domain | `sagax_settings` get, set `server.customDomain` | simple + suppression; organisation : organisation + suppression |
| Scheduled computer update ({enabled, days, hour, windowHours, timeZone}) | Settings > Computer > Computer care | `sagax_settings` get, set `server.maintenance` | simple; organisation : organisation |
| Disk saver ({categories: [ids from get], confirmUserFiles?}; get lists what it frees) | Settings > Computer > Computer care > Disk saver | `sagax_settings` get, set `server.diskSaver` | simple + suppression; organisation : organisation + suppression |
| Cloud computers ({sleep: id} or {delete: id}; get lists them) | Settings > Computer > Cloud computers | `sagax_settings` get, set `server.boxes` | simple; organisation : organisation |
| VPS computers (get lists them; set with a name removes it) | Settings > Computer > VPS computers | `sagax_settings` get, set `server.vpsComputers` | simple + suppression; organisation : organisation + suppression |

### Organisation

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Allow Full access | Settings > Organization > Bots | `sagax_settings` get, set `org.allowFullAccess` | organisation |
| Members' bots may use Auto | Settings > Organization > Bots | `sagax_settings` get, set `org.memberAutoApproval` | organisation |
| Members' environments | Settings > Organization > Computers | `sagax_settings` get, set `org.memberEnvironmentAutonomy` | organisation |
| New conversations confidential | Settings > Organization > Privacy | `sagax_settings` get, set `org.confidentialByDefault` | organisation |
| Allow vault export | Settings > Organization > Credentials | `sagax_settings` get, set `org.allowVaultExport` | organisation |
| People from before: days | Settings > Organization > People | `sagax_settings` get, set `org.interimAttachDays` | organisation |
| Waiting cards expire after (days) | Settings > Organization > Approvals | `sagax_settings` get, set `org.pendingApprovalExpireDays` | organisation |
| Plugin marketplaces | Capabilities > Sources > Organization sources and access | `sagax_settings` get, set `org.pluginMarketplaces` | organisation |
| Public links for published apps | Settings > General > Apps > Organization apps | `sagax_settings` get, set `org.pagesLinkSharing` | organisation |
| Reader comments on published apps | Settings > General > Apps > Organization apps | `sagax_settings` get, set `org.pagesReaderComments` | organisation |
| Phone calls ({enabled, addDoNotCall, removeDoNotCall}) | Settings > Providers > Voice > Phone calls | `sagax_settings` get, set `org.phoneCalls` | organisation |
| Organization bot secrets ({op: add, kind, label, value, injection, botIds} / {op: replace, id, value} / {op: assign, id, botIds} / {op: remove, id}; value a {$secret} reference; get lists names and ids, never a value) | Settings > Organization > Bots > Team secrets | `sagax_settings` get, set `org.botSecrets` | secret + organisation |
| People's tool access (get lists it; set with a grant's id revokes it) | Settings > General > Advanced > People's tool access | `sagax_settings` get, set `org.toolGrants` | autrui + suppression |
| Reports (get lists them; set with a report's id resolves it) | Settings > General > Notifications > Privacy > Reports | `sagax_settings` get, set `org.reports` | autrui |
| Attach a person from before to a member ({interimPrincipalId, principalId}) | Settings > Organization > People from before | `sagax_settings` set `org.interimAttach` | autrui + organisation |
| Invitations ({invite: email} or {revoke: token}; get lists them) | Settings > Organization > Servers > Invitations | `sagax_settings` get, set `org.invites` | autrui |
| Take down a published app of the organization (its id) | Settings > General > Apps > Organization apps | `sagax_settings` set `org.pageRevoke` | autrui + suppression |

### Ordinateur

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Open programs from chat links (desktop app; off, the default: a program, a script or a shortcut is shown in its folder) | Settings > Permissions > This computer | `sagax_settings` get, set `computer.openPrograms` | élargit les droits |
| Where bots work for you ({place: computer/server, network: all/lan/off}; organization server) | Settings > Computer > Bot workplace | `sagax_settings` get, set `computer.botWorkplace` | élargit les droits |
| Rename one of your other computers ({computer: its name, name: the new name}) | Settings > Computer > Other computers | `sagax_settings` set `computer.rename` | simple |
| Remove one of your other computers from the list (its name; refused while it is online) | Settings > Computer > Other computers | `sagax_settings` set `computer.remove` | suppression |
| Use Messages on this Mac (read and send iMessage or SMS; solo desktop only) | Settings > Computer > Messages | `sagax_settings` get, set `computer.messages` | élargit les droits |
| Local VM ({mode, maxInstances, idleTimeoutMinutes}) | Settings > Computer | `sagax_settings` get, set `server.localVm` | simple; organisation : organisation |
| The order of your computers, then Cloud (computer:<name> or cloud). Absent until you move a row. | Settings > Computer > Devices | `sagax_settings` get, set `computer.order` | simple |
| The person's computers and where bots work (read only: connected, desktops, workplace) | Settings > Computer > Other computers | `sagax_settings` get, set `computer.computers` | simple |
| This Mac's models for the person's bots ({expose, share, endpoints}) | Settings > Computer > Mac models | `sagax_settings` get, set `computer.localModels` | simple |
| The bot computer's state (read only: kind, state, disk, version) | Settings > Computer > Bot's computer | `sagax_settings` get, set `computer.status` | simple |
| Update the bot computer from the current image (the workspace is kept) (value true) | Settings > Computer > Bot's computer > Update | `sagax_settings` set `computer.update` | simple |
| Reset the bot computer (erased, created again; the workspace folder on a personal computer is kept) (value true) | Settings > Computer > Bot's computer > Reset | `sagax_settings` set `computer.reset` | suppression |
| Start or stop your server computer (organization server) | Settings > Computer > Server environment | `sagax_settings` set `computer.power` | simple |
| This computer's Local VMs (read only: status and instances) | Settings > Computer > Bot's computer | `sagax_settings` get, set `computer.localVm` | simple |
| A Local VM step (pull: prepare, run: create, start, stop, remove, ensure: set it up) | Settings > Computer > Bot's computer | `sagax_settings` set `computer.localVmAction` | simple; organisation : organisation |
| The folder of this computer the shared Local VM may read, read-only (null: none; its desktop is created again) | Settings > Computer > Advanced > Local VM | `sagax_settings` get, set `computer.localVmSharedFolder` | simple; organisation : organisation |

### Appareil (app ouverte de la personne)

| Réglage | Où dans l'UI | Outil du bot | Classe |
|---|---|---|---|
| Keep this computer awake while Remote access is on (desktop app) | Settings > Computer > Devices > Remote access > Keep this computer awake | `sagax_settings` get, set `device.remoteKeepAwake` | simple |
| One direct way in for phones: {route: wifi/tailscale, on}. get returns both switches ({wifi, tailscale}) | Settings > Computer > Devices > Remote access > Same Wi-Fi / Private network | `sagax_settings` get, set `device.remoteRoute` | simple |
| Both direct ways in for phones at once ({wifi, tailscale}; read only: device.remoteRoute changes them) | Settings > Computer > Devices > Remote access | `sagax_settings` get, set `device.remoteRoutes` | simple |
| Open Sagax when the person signs in to this computer (desktop app) | Settings > General > Open at login | `sagax_settings` get, set `device.openAtLogin` | simple |
| Update channel of the desktop app (stable, or nightly: versions still in testing) | Settings > Updates > Channel | `sagax_settings` get, set `device.updateChannel` | simple |
| Install a downloaded update while the person is away and no bot works (desktop app) | Settings > Updates | `sagax_settings` get, set `device.updateWhenAway` | simple |
| App icon of the desktop app (an icon's id: sagax for the default, sagax-owl, owl:<skin>, primary...; get gives the one shown) | Settings > General > Appearance > More appearance > App icon | `sagax_settings` get, set `device.appIcon` | simple |
| Microphone used for voice on this device (get lists them; set an id, a name, or default) | Settings > Providers > Voice > Microphone | `sagax_settings` get, set `device.microphone` | simple |
| Keep this computer awake for bots and routines (desktop app) | Settings > Routines > Keep awake | `sagax_settings` get, set `device.keepAwake` | simple |
| Phone access to this computer (the desktop app's companion: on or off; get lists the paired devices) | Settings > Computer > Devices > Remote access | `sagax_settings` get, set `device.remoteAccess` | simple |
| Open or close pairing for a new phone (the code stays on the person's screen; get says whether it is open) | Settings > Phone > Pair a phone | `sagax_settings` get, set `device.pairing` | simple |
| Remove a paired phone (its id, from device.remoteAccess) | Settings > Phone > paired device > Remove | `sagax_settings` get, set `device.pairedDeviceRemove` | simple + suppression |
| Share this computer with a saved organization server ({server, terminal?, computer?, folders?: [{path, write}]}, or {server, revoke: true}; get lists each server's sharing). A new folder is chosen by the person; the desktop app confirms the change on its own screen | Settings > Servers > server > Computer access | `sagax_settings` get, set `device.computerSharing` | simple |
| Server mode of the desktop app (get: the server it is locked to; leave signs out of it and returns to the launch screen) | Settings > General > Server > Change | `sagax_settings` get, set `device.serverMode` | simple |
| Haptic feedback (iPhone app) | iPhone: Settings > General > Appearance > More appearance > Haptics | `sagax_settings` get, set `device.haptics` | simple |
| Vibrate on a nudge (iPhone app) | iPhone: Settings > General > Notifications > Nudges | `sagax_settings` get, set `device.nudgeHaptic` | simple |
| Export the vault to a file saved on the person's device (chrome-csv, bitwarden-csv, bitwarden-json; the values never reach the bot; their security key or a fresh sign-in is asked on their screen) | Settings > Vault > Export | `sagax_settings` set `device.vaultExport` | secret |
| Add a security key (its name): the ceremony opens on the person's screen, they touch the key | Settings > Permissions > Add a key | `sagax_settings` set `device.securityKeyAdd` | secret |
| Remove a security key (its id, from security.keys): confirmed with a key on the person's screen | Settings > Permissions > key > Remove | `sagax_settings` set `device.securityKeyRemove` | secret + suppression |
| Which approvals ask for a security key (the full list; removing one is confirmed with the key on the person's screen) | Settings > Permissions > Ask for my key | `sagax_settings` set `device.securityKeyClasses` | secret |

## Hors de sagax_settings

| Réglage | Où | Pourquoi |
|---|---|---|
| Plugins d'un bot | Connecter des applications | `act` avec `plugins` (list, install, setEnabled, uninstall) |
| Écran, navigation, envoi | partout | `act` avec `ui` (commandes d'écran) |
| Toute autre route /api | partout | `act` avec `method` et `path`, mêmes droits, carte pour une écriture |
| Toucher une clé de sécurité | écran de la personne | geste physique : le bot lance la cérémonie (`device.securityKeyAdd`, `device.securityKeyRemove`, `device.securityKeyClasses`) et gère le reste (`security.*`) |
| Choisir le fichier d'un import du coffre | Réglages > Coffre > Importer | le fichier est sur l'appareil de la personne et se choisit dans son sélecteur ; l'export passe par `device.vaultExport` (fichier sur son appareil) |
| Full ou Custom sur un serveur personnel | Éditeur du bot > Permissions | canal de confirmation de l'app de bureau ; sur un serveur d'organisation `bot.approvalMode` full passe tout de suite à la demande de la personne à son bot principal (`quote`), sinon par une carte |
| Diagnostics | Réglages > Système | IPC de l'app de bureau, pas de route |
| Répondre à une carte | conversation | la personne, ou un bot qu'elle possède à sa demande (`sagax_approvals`), fil confidentiel compris ; jamais le texte d'un autre agent ou d'un outil ; une carte à clé de sécurité reste à la personne |

## Console Perspicax (exposée à Sagax)

Ces réglages vivent dans Perspicax (`server/self-knowledge/perspicax.snapshot.json`).
Sagax les lit (`GET /api/org/directory`) ; un bot les atteint par les outils
Perspicax de la personne quand Perspicax les sert (`api_list`), sinon par la
console. Suite à faire côté Perspicax : les servir comme actions à son MCP
avec les mêmes classes.

| Réglage | Où (console) | Outil du bot | Classe |
|---|---|---|---|
| Compte, apparence, général, sécurité, sessions | Réglages > Personnel | console (personne) | simple ; sécurité : clé |
| Bots, courriel, Gateway API, MCP, mémoire, système | Réglages > Organisation | console (admins) | organisation |
| Équipes | /teams | console (gestionnaires, admins) | autrui |
| Personnes, profils, rôles | /users, /profiles | console | autrui |
| Droits sur les bots | /sagax/permissions | console (admins) | autrui |
| Moteurs et outils, ordinateurs | /sagax/connections, /sagax/computers | console (admins) | organisation |
| Bots et routines (vue) | /sagax/bots, /sagax/routines | `sagax_settings` côté Sagax | voir plus haut |
| Clés de la personne | /credentials | console | secret |
| Comptes de service | /settings/service-accounts | console (admins) | secret + organisation |
