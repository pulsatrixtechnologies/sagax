// The capabilities resolver (lot 1a of the Capabilities migration): for ONE
// bot and ITS engine, the list of everything the bot receives on top of its
// engine (shared/capabilities.ts), read from today's stores with nothing
// migrated and nothing a turn mounts changed. Every screen reads this list
// (GET /api/bots/:id/capabilities, server/routes/bot-capabilities.ts; the
// main bot's sagax_settings `bot.capabilities`).
//
// Pure: the stores are handed in (`CapabilityInputs`, filled by
// server/index.ts). What a turn would mount comes from the same functions
// the turn calls (server/turns/turn-mounts.ts), so the list says what a turn gets
// (server/capabilities/capabilities.test.ts, "a turn mounts exactly what the list says").
// Ids never reach a name: names are readable, keys are never shown.
import type { BuiltinPlugin } from "../../shared/builtin-plugins.ts";
import { basename } from "node:path";
import type { McpServerSpec } from "../contracts.ts";
import type { GithubConnection, PersonalMcpRefusalReason, PersonalMcpServer } from "../people/person-connections.ts";
import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { urlOnOwnComputer } from "../people/personal-mcp-path.ts";
import type { PluginContents } from "../bots/bot-plugins.ts";
import { engineServerMcp, withoutHostCommands, personalMcpPrecheck, pluginMcpAsPerson, serverMcpAsPerson, turnPluginPromptDirs } from "../turns/turn-mounts.ts";
import { pluginMcpPrecheck, selectPluginScopes } from "./capability-plugin-mounts.ts";
import {
  engineReceipt,
  engineWorksInFiles,
  type BotCapabilities,
  type Capability,
  type CapabilityReason,
  type CapabilityState,
  type EngineParts,
} from "../../shared/capabilities.ts";
import { GROK_CLOUD_CONNECTORS } from "../../shared/grok-cloud-connectors.ts";
import { reservedMcpName } from "../../shared/mcp-reserved-names.ts";
import { readableName } from "../../shared/readable-name.ts";

/** Who looks at the list, and so whose turn it previews: their personal
 * servers, their GitHub connection, the Roles they hold. */
export interface CapabilityViewer {
  /** The person (organization server); absent on a personal server. */
  principalId?: string;
  /** May switch the bot's own capabilities (its owner, a manager, an
   * organization admin). */
  mayChange: boolean;
  /** #2029: the list is resolved for another person (the bot's owner, on
   * the Perspicax console), not for the one looking. Their own "Me"
   * switches are then not the viewer's to change, and the answer says
   * whose list it is. */
  computedFor?: { principalId: string; name: string };
}

export interface BotPluginInput {
  key: string;
  name: string;
  marketplace: string;
  description?: string;
  version?: string;
  enabled: boolean;
  /** readable, never an id */
  installedBy?: string;
  /** the installer's principal id, for a tooltip only (#2029) */
  installedById?: string;
  declaredMcpServers: string[];
  /** the folder a turn would load (BotPlugins.pluginDir) */
  dir: string;
  /** the folder is there (BotPlugins.pluginDirs keeps only those) */
  present: boolean;
  contents: PluginContents;
  updateAvailable?: boolean;
}

export interface WorkspacePluginInput {
  key: string;
  name: string;
  marketplace: string;
  version?: string;
  description?: string;
  /** MCP server names it added to this installation */
  servers: string[];
  /** library skills it added */
  skills: string[];
  updateAvailable?: boolean;
  folder?: { dir: string; contents: PluginContents; declaredMcpServers: string[] };
}

export interface InstallationServerInput {
  name: string;
  /** a valid entry (parseStoredMcpServer) */
  valid: boolean;
  enabled: boolean;
  remote: boolean;
  url?: string;
  /** the marketplace it came from */
  source?: string;
}

export interface SkillInput {
  name: string;
  description: string;
  enabled: boolean;
  /** private (the bot's own copy), library (Organisation assignment), me
   * (person's shared Me library; usually fed through personalSkills), or
   * native (engine folders; listing only, #3459) */
  origin: "private" | "library" | "me" | "native";
  /** manifest source (`org:` for the organization library, a URL...) */
  source: string;
}

/** Capabilities lot 4: one organization declaration from Perspicax, as the
 * resolver reads it for the person looking (server/org/org-capabilities.ts).
 * Never its configuration. */
export interface OrgDeclarationInput {
  id: string;
  mount: string;
  form: "plugin" | "skill" | "mcp";
  name: string;
  description?: string;
  mode: "offered" | "imposed";
  /** switched on in Perspicax */
  enabled: boolean;
  /** the person is an active member of the organization */
  member: boolean;
  /** on for this person: imposed, or offered and turned on in their Me state */
  active: boolean;
  /** installed (plugin, skill), declared (mcp), pending, failed, off, or a
   * Flow mount (never a second Flow line) */
  installState: "installed" | "pending" | "failed" | "declared" | "off" | "flow";
  version?: string;
  sourceLabel: string;
  /** the installed folder (plugin, skill) */
  dir?: string;
  contents?: PluginContents;
  /** its MCP server names (a plugin's declared servers, or the declaration) */
  mcpServers: string[];
}

export interface CapabilityInputs<S extends Record<string, McpServerSpec> = Record<string, McpServerSpec>> {
  organization: boolean;
  /** readable name of the organization (Perspicax), for "From <org>" */
  organizationName?: string;
  bot: { id: string; name: string; mcpServers?: string[]; assignedSkills?: string[] };
  /** `ownComputerMcp`: the engine reaches a personal server on the person's own
   * computer (server/contracts.ts, the adapter's capability of that name). */
  engine: { instanceId: string; kind: string; label: string; customMcp: boolean; agentsMcp?: boolean; ownComputerMcp?: boolean };

  // plugins
  botPlugins: BotPluginInput[];
  personalPlugins?: BotPluginInput[];
  /** Private inputs, never returned: the exact currently selected installs
   * whose MCP declarations the turn considers after the personal servers. */
  pluginMcp?: Array<{ scope: "organization" | "person" | "bot"; key: string; name: string; spec: McpServerSpec }>;
  pluginEnvironment?: boolean;
  /** Sagax's built-in plugins (shared/builtin-plugins.ts): the bot's switch,
   * and on the desktop whether the runtime to start one is missing. Their
   * servers reach `pluginMcp` with scope bot and key `builtin:<id>`. */
  builtinPlugins?: Array<{ plugin: BuiltinPlugin; enabled: boolean; runtimeMissing?: boolean }>;
  /** #4359: the bot owner's organization products (the Me scope's list,
   * read as that person) with this bot's switch. Absent: none to show (a
   * solo server, another person's bot, a list that could not be read). */
  products?: Array<{ id: string; name: string; enabled: boolean }>;
  pluginHostRefused?: (url: string) => boolean | undefined;
  /** the bot's enabled plugin folders as a turn reads them (BotPlugins.pluginDirs) */
  botPluginDirs: string[];
  workspacePlugins: WorkspacePluginInput[];
  /** Capabilities lot 4: the organization's declarations from Perspicax.
   * Their MCP servers reach `pluginMcp` with scope organization and key
   * `orgcap:<id>`. */
  orgDeclarations?: OrgDeclarationInput[];
  orgFlow: {
    /** the organization's Flow folders for this bot (OrgFlowPlugins.dirsFor) */
    dirsFor: (own: readonly string[]) => string[];
    /** the declared plugins (absent: no declaration) */
    declared?: Array<{ name: string; version: string; tenant: boolean }>;
    /** Perspicax enforces the Flow guard and the switch is on */
    guarded: boolean;
    /** the bot's owner is an active member */
    member: boolean;
    /** the folder of one declared plugin, when its copy is installed here */
    dirOf: (name: string) => string | undefined;
    aliases?: readonly string[];
    pack?: string;
    versionOf?: (name: string) => string | undefined;
    contentsOf?: (name: string) => { skills: string[]; commands: string[]; agents: string[] } | undefined;
  };

  // this installation's MCP servers
  installationServers: InstallationServerInput[];
  /** customMcpServers(cfg, bot.mcpServers): enabled, valid, not reserved, in the bot's own list */
  configured: S;
  filterPolicy: (servers: S) => S;
  /** the turn person's GitHub token for the GitHub servers (never shown) */
  githubToken?: string;
  /** a remote server's sign-in state (mcpOAuth.status) */
  serverAuth: (name: string) => string | undefined;

  // the viewer's own MCP servers (organization server)
  personal?: {
    servers: Record<string, PersonalMcpServer>;
    github?: GithubConnection;
    hasEnvironment: boolean;
    /** the address check a turn makes, as its reason (cached; undefined: not
     * checked yet or allowed, so nothing to say). A reason, not a yes or no: an
     * address on their own network that is off, or that this launch cannot dial
     * yet, is not an address private to this server (#5802) */
    hostRefused: (url: string, via?: PersonalMcpVia) => PersonalMcpRefusalReason | undefined;
    /** an OAuth server signed in and usable */
    signedIn: (name: string, server: PersonalMcpServer) => boolean;
  };

  // skills
  skills: SkillInput[];
  personalSkills?: Array<{ name: string; description: string; enabled: boolean; shadowed?: boolean }>;
  /** Current library provenance, including unassigned skills while the
   * library is off. Installed-plugin records can outlive their contents. */
  librarySkills: Array<{ name: string; source: string }>;
  skillsLibrary: boolean;
  promptIndex?: BotCapabilities["promptIndex"];
  capabilityPromptIndex?: Record<string, NonNullable<BotCapabilities["promptIndex"]>>;

  // Perspicax Roles
  roles: {
    catalog: Array<{ id: string; slug: string; name: string; description: string }>;
    /** the Role ids the viewer holds (null: not known to Perspicax) */
    held: string[] | null;
  };

  // engine account connectors
  claudeAi: { rides: boolean; connectors?: Array<{ name: string; status: string }> };
  grokCloud: boolean;
}

const has = (list: readonly string[] | undefined) => Boolean(list && list.length);

/** The one list of a bot for its engine. */
export function resolveBotCapabilities(inputs: CapabilityInputs, viewer: CapabilityViewer): BotCapabilities {
  const engine = inputs.engine;
  const kind = engine.kind;
  const receipt = (form: Capability["form"], parts: Omit<EngineParts, "customMcp">) => engineReceipt(kind, form, { customMcp: engine.customMcp, skillDiscovery: engine.agentsMcp === true, ...parts });
  const items: Capability[] = [];
  // the "Me" switches belong to the person the list is resolved for
  const ownSwitches = !viewer.computedFor;
  const push = (item: Capability) => {
    const index = inputs.capabilityPromptIndex?.[item.key];
    if (index) {
      item.promptIndex = index;
      for (const part of ["skills", "commands", "agents"] as const) {
        if (item.engine[part] === "prompt" && (index.parts ? !index.parts[part] : !index.skills)) item.engine[part] = "none";
      }
      item.engine.nothing = !(["skills", "commands", "agents", "mcp", "tools"] as const).some((part) => item.engine[part] && item.engine[part] !== "none");
    }
    // a capability the engine receives nothing of is not served, whatever
    // its own switch says (on, imposed, held)
    if ((item.state === "on" || item.state === "imposed") && item.engine.nothing) item.state = "not_served";
    items.push(item);
  };

  // ── plugins of this bot, and the organization's Flow ──────────────────
  const aliases = new Set(inputs.orgFlow.aliases ?? []);
  // Organization declarations (lot 4) that are on for this person and
  // installed claim their mount name first: organization > Me > This bot.
  const orgDeclarations = (inputs.orgDeclarations ?? []).filter((decl) => decl.installState !== "flow");
  const orgFolders = orgDeclarations.flatMap((decl) => decl.active && decl.dir && decl.installState === "installed" ? [{ name: basename(decl.dir), dir: decl.dir }] : []);
  const folders = selectPluginScopes({
    organization: [...inputs.orgFlow.dirsFor([]).map((dir) => ({ name: basename(dir), dir })), ...orgFolders, ...inputs.workspacePlugins.flatMap((plugin) => plugin.folder && !aliases.has(plugin.key) ? [{ name: plugin.name, dir: plugin.folder.dir }] : [])],
    person: (inputs.personalPlugins ?? []).filter((plugin) => plugin.enabled && plugin.present && !aliases.has(plugin.key)),
    bot: inputs.botPluginDirs.filter((dir) => !inputs.botPlugins.some((plugin) => plugin.dir === dir && aliases.has(plugin.key))).map((dir) => ({ name: basename(dir), dir })),
  });
  const dirs = new Set(kind === "claudeAgent" ? folders.map((plugin) => plugin.dir)
    : turnPluginPromptDirs(kind, folders.map((plugin) => plugin.dir)));
  for (const { plugin, scope } of [
    ...(inputs.personalPlugins ?? []).map((plugin) => ({ plugin, scope: "me" as const })),
    ...inputs.botPlugins.map((plugin) => ({ plugin, scope: "bot" as const })),
  ]) {
    if (aliases.has(plugin.key)) continue;
    const loaded = dirs.has(plugin.dir);
    const selected = folders.some((folder) => folder.dir === plugin.dir);
    const tenant = scope === "bot" && inputs.organization && inputs.orgFlow.pack && inputs.orgFlow.guarded && inputs.orgFlow.member
      ? inputs.orgFlow.declared?.find((entry) => entry.tenant && entry.name === plugin.name)
      : undefined;
    const tenantDir = tenant && inputs.orgFlow.dirOf(tenant.name);
    const tenantVersion = tenant && inputs.orgFlow.versionOf?.(tenant.name);
    const supersededBy = tenant && tenantDir && dirs.has(tenantDir) && !selected && tenantVersion && plugin.version && olderRelease(plugin.version, tenantVersion)
      ? { tenant: tenant.name.replace(/^pulsatrix-flow-/, ""), version: tenantVersion }
      : undefined;
    const state: CapabilityState = !plugin.enabled || !selected ? "off" : loaded ? "on" : plugin.present ? "not_served" : "off";
    push({
      key: `plugin:${scope}:${plugin.key}`,
      form: "plugin",
      name: readableName(plugin.name),
      ...(plugin.description ? { description: plugin.description } : {}),
      source: { kind: "marketplace", label: plugin.marketplace, ...(plugin.version ? { version: plugin.version } : {}) },
      scope,
      state,
      enabled: plugin.enabled,
      canToggle: scope === "me" ? ownSwitches : viewer.mayChange,
      ...(plugin.updateAvailable ? { updateAvailable: true } : {}),
      ...(supersededBy ? { supersededBy } : {}),
      brings: { skills: plugin.contents.skills, commands: plugin.contents.commands, agents: plugin.contents.agents, mcpServers: plugin.declaredMcpServers },
      // MCP receipts are completed below using the actual selected mounts.
      engine: receipt("plugin", { skills: has(plugin.contents.skills), commands: has(plugin.contents.commands), agents: has(plugin.contents.agents) }),
      ...(plugin.installedBy ? { installedBy: plugin.installedBy } : {}),
      ...(plugin.installedBy && plugin.installedById ? { installedById: plugin.installedById } : {}),
      ...(plugin.enabled && !plugin.present ? { reason: "not_installed" as const }
        : plugin.enabled && !folders.some((folder) => folder.dir === plugin.dir) ? { reason: "name_taken" as const } : {}),
    });
  }
  // Organization folders have already won their names over personal and
  // bot copies. A declaration without a current folder claims nothing.
  const declaredFlow = inputs.orgFlow.declared ?? [];
  const product = declaredFlow.find((plugin) => !plugin.tenant) ?? declaredFlow[0] ?? (aliases.size ? { name: "pulsatrix-flow", version: "", tenant: false } : undefined);
  if (product) {
    // Installed copies; one this engine cannot receive is not served.
    const installed = declaredFlow.filter((plugin) => inputs.orgFlow.dirOf(plugin.name) !== undefined);
    const available = installed.filter((plugin) => dirs.has(inputs.orgFlow.dirOf(plugin.name)!));
    let state: CapabilityState = "imposed";
    let reason: CapabilityReason | undefined;
    if (!inputs.orgFlow.guarded) { state = "off"; reason = "guard_off"; }
    else if (!inputs.orgFlow.member) { state = "off"; reason = "not_member"; }
    else if (!installed.length) { state = "off"; reason = "not_installed"; }
    else if (!available.length) state = "not_served";
    else if (installed.length < declaredFlow.length) reason = "not_installed";
    const contents = installed.map((plugin) => inputs.orgFlow.contentsOf?.(plugin.name));
    const union = (part: "skills" | "commands" | "agents") => [...new Set(contents.flatMap((content) => content?.[part] ?? []))];
    push({
      key: "flow:organization:pulsatrix-flow", form: "flow", name: "Pulsatrix Flow",
      source: { kind: "perspicax", label: inputs.organizationName ?? "Perspicax", version: inputs.orgFlow.versionOf?.(product.name) ?? product.version, ...(inputs.orgFlow.pack ? { pack: inputs.orgFlow.pack } : {}) },
      scope: "organization", state, enabled: state === "imposed", canToggle: false,
      brings: { skills: union("skills"), commands: union("commands"), agents: union("agents"), mcpServers: [] },
      engine: receipt("flow", { skills: true, commands: true, agents: true }),
      ...(reason ? { reason } : {}),
    });
  }

  // ── the organization's declarations (lot 4) ───────────────────────────
  const orgItemKey = new Map<string, string>();
  const orgIntended = new Map<string, CapabilityState>();
  for (const decl of orgDeclarations) {
    const key = `${decl.form}:organization:${decl.mount}`;
    orgItemKey.set(`orgcap:${decl.id}`, key);
    const loaded = Boolean(decl.dir && dirs.has(decl.dir) && folders.some((folder) => folder.dir === decl.dir));
    let state: CapabilityState = decl.mode === "imposed" ? "imposed" : "on";
    let reason: CapabilityReason | undefined;
    if (!decl.enabled) { state = "off"; reason = "disabled"; }
    else if (!decl.member) { state = "off"; reason = "not_member"; }
    else if (!decl.active) { state = "off"; reason = "offered"; }
    else if (decl.form !== "mcp" && decl.installState !== "installed") { state = "off"; reason = "not_installed"; }
    orgIntended.set(key, state);
    const contents = decl.contents ?? { skills: [], commands: [], agents: [] };
    const files = decl.form !== "mcp" && loaded;
    push({
      key,
      form: decl.form,
      name: decl.form === "plugin" ? readableName(decl.name || decl.mount) : decl.name || decl.mount,
      ...(decl.description ? { description: decl.description } : {}),
      source: { kind: "perspicax", label: decl.sourceLabel, ...(decl.version ? { version: decl.version } : {}) },
      scope: "organization",
      state,
      enabled: decl.active,
      // Offered: the person's own switch (their Me state, all their bots).
      // Imposed: a member cannot turn it off.
      canToggle: ownSwitches && decl.mode === "offered" && decl.enabled && decl.member,
      orgDeclaration: decl.id,
      brings: { skills: contents.skills, commands: contents.commands, agents: contents.agents, mcpServers: decl.mcpServers },
      // MCP receipts are completed below from the actual mounts.
      engine: receipt(decl.form, { skills: files && has(contents.skills), commands: files && has(contents.commands), agents: files && has(contents.agents) }),
      ...(reason ? { reason } : {}),
    });
  }

  // ── this installation's MCP servers, and plugins "Everyone" ───────────
  const selected = engineServerMcp({ configured: inputs.configured, organization: inputs.organization, filterPolicy: inputs.filterPolicy });
  const asPerson = serverMcpAsPerson(selected, { organization: inputs.organization, githubToken: inputs.githubToken });
  const mounted = new Set(engine.customMcp ? Object.keys(asPerson.servers) : []);
  const withheld = new Set(asPerson.githubWithheld);
  const policyKept = new Set(Object.keys(inputs.filterPolicy(withoutHostCommands(inputs.organization, inputs.configured))));
  const serverOwners = currentPluginOwners(inputs.installationServers.filter((server) => server.valid), inputs.workspacePlugins.filter((plugin) => !aliases.has(plugin.key)), (plugin) => plugin.servers);
  const skillOwners = currentPluginOwners(inputs.librarySkills, inputs.workspacePlugins.filter((plugin) => !aliases.has(plugin.key)), (plugin) => plugin.skills);
  const serverRow = (server: InstallationServerInput): { state: CapabilityState; reason?: CapabilityReason; connect?: Capability["connect"] } => {
    if (reservedMcpName(server.name)) return { state: "reserved" };
    if (!server.enabled) return { state: "off", reason: "disabled" };
    if (inputs.bot.mcpServers && !inputs.bot.mcpServers.includes(server.name)) return { state: "off", reason: "not_selected" };
    if (inputs.organization && !server.remote) return { state: "off", reason: "host_command" };
    if (!policyKept.has(server.name)) return { state: "off", reason: "policy" };
    if (withheld.has(server.name)) return { state: "to_connect", reason: "needs_github", connect: { reason: "github" } };
    if (!mounted.has(server.name)) return { state: engine.customMcp ? "off" : "not_served" };
    const auth = inputs.serverAuth(server.name);
    // mounted all the same: its tools refuse until the sign-in (C-18)
    if (auth === "required" || auth === "expired" || auth === "error") return { state: "on", reason: "needs_sign_in", connect: { reason: "sign_in" } };
    return { state: "on" };
  };
  const serverItems = new Map<string, ReturnType<typeof serverRow>>();
  for (const server of inputs.installationServers) {
    if (!server.valid) continue;
    const row = serverRow(server);
    serverItems.set(server.name, row);
    if (serverOwners.has(server.name)) continue; // folded into its current, unique plugin below
    push({
      key: `mcp:installation:${server.name}`,
      form: "mcp",
      name: readableName(server.name),
      source: server.source ? { kind: "marketplace", label: server.source } : { kind: "installation", label: "Sagax" },
      scope: "installation",
      state: row.state,
      enabled: !(row.state === "off" && (row.reason === "not_selected" || row.reason === "disabled")),
      // the bot's own list of servers (bot.mcpServers) is the bot's switch
      canToggle: viewer.mayChange && row.state !== "reserved",
      engine: receipt("mcp", { mcp: true }),
      ...(row.connect ? { connect: row.connect } : {}),
      ...(row.reason ? { reason: row.reason } : {}),
      ...(row.state === "on" ? { mounts: [server.name] } : {}),
    });
  }
  const skillByName = new Map(inputs.skills.map((skill) => [skill.name, skill] as const));
  const pluginSkills = new Set<string>();
  for (const plugin of inputs.workspacePlugins) {
    if (aliases.has(plugin.key)) continue;
    const servers = [...new Set(plugin.servers)].filter((name) => serverOwners.get(name) === plugin.key);
    const ownedSkills = [...new Set(plugin.skills)].filter((name) => skillOwners.get(name) === plugin.key);
    const on = servers.filter((name) => serverItems.get(name)!.state === "on");
    const skills = ownedSkills.filter((name) => skillByName.get(name)?.origin === "library" && skillByName.get(name)!.source === plugin.marketplace && skillByName.get(name)!.enabled);
    if (engineWorksInFiles(kind)) for (const name of ownedSkills) pluginSkills.add(name);
    const needs = servers.map((name) => serverItems.get(name)!).find((row) => row.state === "to_connect" || row.connect);
    const complete = plugin.folder && dirs.has(plugin.folder.dir);
    let state: CapabilityState = complete || on.length || skills.length ? "on" : needs?.state === "to_connect" ? "to_connect" : "off";
    let reason: CapabilityReason | undefined = needs?.reason;
    // its skills wait in the library: off, or not assigned to this bot (C-2)
    if (state === "off" && ownedSkills.length && !servers.length) reason = inputs.skillsLibrary ? "not_assigned" : "library_off";
    if (state === "off" && !reason && servers.length) reason = servers.map((name) => serverItems.get(name)!.reason).find(Boolean);
    if (state === "on" && !engine.customMcp && !skills.length && !complete) state = "not_served";
    push({
      key: `plugin:installation:${plugin.key}`,
      form: "plugin",
      name: readableName(plugin.name),
      ...(plugin.description ? { description: plugin.description } : {}),
      source: { kind: "marketplace", label: plugin.marketplace, ...(plugin.version ? { version: plugin.version } : {}) },
      scope: "installation",
      state,
      enabled: state !== "off",
      canToggle: false,
      ...(plugin.updateAvailable ? { updateAvailable: true } : {}),
      brings: { skills: plugin.folder?.contents.skills ?? ownedSkills, commands: plugin.folder?.contents.commands ?? [], agents: plugin.folder?.contents.agents ?? [], mcpServers: [...new Set([...servers, ...(plugin.folder?.declaredMcpServers ?? [])])] },
      engine: receipt("plugin", { mcp: on.length > 0, skills: complete ? has(plugin.folder!.contents.skills) : skills.length > 0, commands: complete && has(plugin.folder!.contents.commands), agents: complete && has(plugin.folder!.contents.agents), indexOnly: !plugin.folder }),
      ...(needs?.connect ? { connect: needs.connect } : {}),
      ...(reason ? { reason } : {}),
      ...(on.length ? { mounts: on } : {}),
    });
  }

  // ── The account's main Perspicax connection and held Roles ────────────
  const taken = new Set(mounted);
  if (inputs.organization) {
    const held = new Set(inputs.roles.held ?? []);
    const mount = engine.customMcp ? "perspicax" : undefined;
    if (mount) taken.add(mount);
    push({
      key: "mcp:account:perspicax",
      form: "mcp",
      name: "Perspicax",
      description: "Your account connection. Sagax starts each turn under its role and shows it on every step; switch with identity_switch once, only when the work needs another held role.",
      source: { kind: "perspicax", label: inputs.organizationName ?? "Perspicax" },
      scope: "account",
      state: engine.customMcp ? "on" : "not_served",
      enabled: true,
      canToggle: false,
      engine: receipt("mcp", { mcp: true }),
      ...(mount ? { mounts: [mount] } : {}),
    });
    for (const role of [...inputs.roles.catalog].sort((a, b) => a.id.localeCompare(b.id))) {
      const state: CapabilityState = held.has(role.id) ? "on" : "not_held";
      push({
        key: `role:account:${role.id}`,
        form: "role",
        name: role.name || readableName(role.slug),
        ...(role.description ? { description: role.description } : {}),
        source: { kind: "perspicax", label: inputs.organizationName ?? "Perspicax" },
        scope: "account",
        state,
        enabled: true,
        canToggle: false,
        engine: receipt("role", { mcp: held.has(role.id) }),
        ...(mount && held.has(role.id) ? { mounts: [mount] } : {}),
      });
    }
  }

  // ── the viewer's own MCP servers (mountPersonalMcp) ───────────────────
  // The organization's active declarations claim their server names before
  // the person's own servers (organization > Me), as the turn mounts them.
  const orgClaimed = new Set(orgDeclarations.filter((decl) => decl.active && decl.enabled && decl.member).flatMap((decl) => decl.mcpServers));
  if (inputs.organization && inputs.personal && viewer.principalId) {
    const personal = inputs.personal;
    for (const [name, server] of Object.entries(personal.servers)) {
      const check = personalMcpPrecheck(name, server, { taken: (other) => taken.has(other) || orgClaimed.has(other), hasEnvironment: personal.hasEnvironment, github: personal.github });
      let state: CapabilityState = "on";
      let reason: CapabilityReason | undefined;
      let connect: Capability["connect"] | undefined;
      // a macOS-only command server in the Linux server environment: hidden,
      // never a row (#3181)
      if ("skip" in check && check.skip === "not_here") continue;
      if ("skip" in check) {
        switch (check.skip) {
          case "off": state = "off"; reason = "disabled"; break;
          // a name another server of the turn has: it was skipped in silence (C-18)
          case "name_taken": state = "off"; reason = "name_taken"; break;
          case "reserved": state = "reserved"; break;
          case "no_environment": state = "to_connect"; reason = "no_environment"; connect = { reason: "environment" }; break;
          case "needs_github": state = "to_connect"; reason = "needs_github"; connect = { reason: "github" }; break;
          case "needs_token": state = "to_connect"; reason = "needs_token"; connect = { reason: "token" }; break;
        }
      } else if (server.kind === "remote") {
        // the check's own reason: an address on their network that is off, or
        // that this launch cannot dial yet, says that, not "a private address"
        const refusal = personal.hostRefused(server.url, server.via);
        if (refusal) { state = "off"; reason = refusal; }
        else if (server.auth === "oauth" && !personal.signedIn(name, server)) { state = "to_connect"; reason = "needs_sign_in"; connect = { reason: "sign_in" }; }
      }
      if (state === "on" && !engine.customMcp) state = "not_served";
      // a port on their own computer, for an engine that never gets the proxy
      // that reaches it: the turn leaves it out (mountPersonalMcp), so does the row
      if (state === "on" && server.kind === "remote" && engine.ownComputerMcp !== true && !server.via && urlOnOwnComputer(server.url)) { state = "not_served"; reason = "computer_engine"; }
      if (state === "on") taken.add(name);
      push({
        key: `mcp:me:${name}`,
        form: "mcp",
        name: readableName(name),
        source: { kind: "file", label: server.kind === "remote" ? hostOf(server.url) : "command" },
        scope: "me",
        state,
        enabled: server.enabled,
        // the person's own switch is in Mes connexions, for all their bots
        canToggle: false,
        engine: receipt("mcp", { mcp: true }),
        ...(connect ? { connect } : {}),
        ...(reason ? { reason } : {}),
        ...(state === "on" ? { mounts: [name] } : {}),
      });
    }
  }

  // Built-in plugins: on for every bot unless switched off; the loop below
  // attaches the mount when the turn would carry it.
  for (const { plugin, enabled, runtimeMissing } of inputs.builtinPlugins ?? []) {
    push({
      key: `plugin:bot:${plugin.key}`,
      form: "plugin",
      name: plugin.name,
      description: plugin.description,
      source: { kind: "installation", label: "Sagax", version: plugin.version },
      scope: "bot",
      state: enabled && !engine.customMcp ? "not_served" : "off",
      enabled,
      canToggle: viewer.mayChange,
      brings: { skills: [], commands: [], agents: [], mcpServers: [plugin.mcpName] },
      engine: { mcp: "none", nothing: !enabled || !engine.customMcp },
      builtin: plugin.id,
      ...(!enabled ? { reason: "disabled" as const } : runtimeMissing ? { reason: "needs_runtime" as const } : {}),
    });
  }

  // #4359: the person's organization products, one switch each for this
  // bot. They ride the account's main Perspicax connection: an off product's
  // tools are left out of it for this bot (bot-products-filter.ts).
  if (inputs.organization) {
    const mount = engine.customMcp ? "perspicax" : undefined;
    for (const product of inputs.products ?? []) {
      push({
        key: `product:bot:${product.id}`,
        form: "product",
        name: product.name,
        source: { kind: "perspicax", label: inputs.organizationName ?? "Perspicax" },
        scope: "bot",
        state: product.enabled ? "on" : "off",
        enabled: product.enabled,
        canToggle: viewer.mayChange && ownSwitches,
        engine: receipt("product", { mcp: product.enabled && Boolean(mount) }),
        product: product.id,
        ...(!product.enabled ? { reason: "disabled" as const } : {}),
        ...(product.enabled && mount ? { mounts: [mount] } : {}),
      });
    }
  }

  // Complete-plugin MCP servers, in the runtime's exact order. The
  // selected plugin folder has already resolved organization/person/bot.
  for (const candidate of inputs.pluginMcp ?? []) {
    const orgKey = orgItemKey.get(candidate.key);
    const row = items.find((item) => item.key === (orgKey ?? `plugin:${candidate.scope === "organization" ? "installation" : candidate.scope === "person" ? "me" : "bot"}:${candidate.key}`));
    if (!row) continue;
    // an organization declaration switched off, offered and not chosen, or
    // not installed: named in its row, never mounted
    if (orgKey && orgIntended.get(orgKey) === "off") continue;
    const check = pluginMcpPrecheck(candidate.name, candidate.spec, {
      taken: (name) => taken.has(name), organization: inputs.organization,
      hasEnvironment: inputs.pluginEnvironment ?? inputs.personal?.hasEnvironment ?? !inputs.organization,
    });
    // a macOS-only command server where it cannot start: hidden, its name
    // leaves what the plugin brings (#3181)
    if (check === "not_here") {
      if (row.brings) row.brings = { ...row.brings, mcpServers: row.brings.mcpServers.filter((name) => name !== candidate.name) };
      continue;
    }
    const allowed = Object.hasOwn(inputs.filterPolicy({ [candidate.name]: candidate.spec }), candidate.name);
    const privateAddress = "url" in candidate.spec && inputs.organization && inputs.pluginHostRefused?.(candidate.spec.url);
    if (check || !allowed || privateAddress || !engine.customMcp) {
      if (!row.reason && check !== "invalid" && check !== "reserved") row.reason = check ?? (!allowed ? "policy" : privateAddress ? "private_address" : undefined);
      continue;
    }
    // #3385: a plugin's GitHub server goes as the person (mountPluginMcp);
    // without their GitHub connection on an organization server it is left out.
    if (!pluginMcpAsPerson(candidate.name, candidate.spec, { organization: inputs.organization, githubToken: () => inputs.githubToken })) {
      row.state = "to_connect";
      row.reason = "needs_github";
      row.connect = { reason: "github" };
      continue;
    }
    taken.add(candidate.name);
    row.mounts = [...(row.mounts ?? []), candidate.name];
    row.engine = { ...row.engine, mcp: receipt("mcp", { mcp: true }).mcp, nothing: false };
    row.state = orgKey ? orgIntended.get(orgKey)! : "on";
  }

  // ── skills of the bot and of the library ──────────────────────────────
  for (const skill of inputs.personalSkills ?? []) {
    push({
      key: `skill:me:${skill.name}`, form: "skill", name: skill.name,
      description: skill.description, source: { kind: "file", label: "Me" },
      scope: "me", state: skill.enabled && !skill.shadowed ? "on" : "off", enabled: skill.enabled,
      ...(skill.shadowed ? { reason: "name_taken" as const } : {}),
      canToggle: ownSwitches, engine: receipt("skill", { skills: true, indexOnly: true }),
    });
  }
  const assigned = new Set(inputs.bot.assignedSkills ?? []);
  for (const skill of inputs.skills) {
    // Me rows arrive through personalSkills (one shared copy, scope me).
    if (skill.origin === "me") continue;
    if (skill.origin === "library" && pluginSkills.has(skill.name)
      && inputs.librarySkills.some((current) => current.name === skill.name && current.source === skill.source)) continue; // folded into its current plugin
    const fromOrg = skill.origin === "private" && skill.source.startsWith("org:");
    push({
      key: `skill:${skill.origin === "library" ? "installation" : fromOrg ? "organization" : "bot"}:${skill.name}`,
      form: "skill",
      name: skill.name,
      ...(skill.description ? { description: skill.description } : {}),
      source: fromOrg
        ? { kind: "perspicax", label: inputs.organizationName ?? "Organization" }
        : skill.origin === "library" ? { kind: "installation", label: "Library" } : { kind: "file", label: sourceLabel(skill.source) },
      scope: skill.origin === "library" ? "installation" : fromOrg ? "organization" : "bot",
      state: skill.enabled && !inputs.personalSkills?.some((own) => own.enabled && !own.shadowed && own.name === skill.name) ? "on" : "off",
      ...(inputs.personalSkills?.some((own) => own.enabled && !own.shadowed && own.name === skill.name) ? { reason: "name_taken" as const } : {}),
      enabled: skill.enabled,
      canToggle: viewer.mayChange,
      engine: receipt("skill", { skills: true, indexOnly: skill.origin === "library" }),
    });
  }
  // assigned while the library is off: kept on the bot, read by no turn (C-2)
  if (!inputs.skillsLibrary) {
    for (const name of [...assigned].sort()) {
      if (inputs.skills.some((skill) => skill.name === name) || pluginSkills.has(name)) continue;
      push({
        key: `skill:installation:${name}`,
        form: "skill",
        name,
        source: { kind: "installation", label: "Library" },
        scope: "installation",
        state: "off",
        enabled: true,
        canToggle: viewer.mayChange,
        engine: receipt("skill", { skills: true, indexOnly: true }),
        reason: "library_off",
      });
    }
  }

  // ── engine account connectors ─────────────────────────────────────────
  if (inputs.claudeAi.rides) {
    for (const connector of inputs.claudeAi.connectors ?? []) {
      if (connector.status === "unknown") continue;
      const connected = connector.status === "connected";
      push({
        key: `connector:account:claude:${connector.name}`,
        form: "connector",
        name: connector.name,
        source: { kind: "account", label: "Claude" },
        scope: "account",
        state: connected ? "on" : "to_connect",
        enabled: true,
        canToggle: false,
        engine: receipt("connector", { account: "claude" }),
        ...(connected ? {} : { connect: { reason: "account" as const }, reason: "needs_sign_in" as const }),
      });
    }
  }
  if (inputs.grokCloud) {
    for (const connector of GROK_CLOUD_CONNECTORS) {
      items.push({
        key: `connector:account:grok:${connector.id}`,
        form: "connector",
        name: connector.name,
        source: { kind: "catalog", label: "Grok" },
        scope: "account",
        // a static catalog of grok.com: nothing here says it is connected
        state: "unverifiable",
        enabled: true,
        canToggle: false,
        engine: receipt("connector", { account: "grok" }),
      });
    }
  }

  return {
    botId: inputs.bot.id,
    engine: { kind, label: engine.label },
    items,
    ...(inputs.promptIndex ? { promptIndex: inputs.promptIndex } : {}),
    ...(viewer.computedFor ? { computedFor: { principalId: viewer.computedFor.principalId, name: viewer.computedFor.name } } : {}),
  };
}

/** Flow publishes stable release versions. An unrecognized version is not
 * evidence that an installed copy is older. */
function olderRelease(installed: string, replacement: string): boolean {
  if (![installed, replacement].every((version) => /^\d+\.\d+\.\d+$/.test(version))) return false;
  const a = installed.split(".").map(BigInt);
  const b = replacement.split(".").map(BigInt);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]!;
  }
  return false;
}

/** Installed records keep names after a resource is removed or replaced.
 * Fold only when its current provenance identifies exactly one owner.
 * Two historical claims from one marketplace are ambiguous: the resource
 * stays a separate row rather than being credited to either plugin. */
function currentPluginOwners(resources: ReadonlyArray<{ name: string; source?: string }>, plugins: readonly WorkspacePluginInput[], names: (plugin: WorkspacePluginInput) => readonly string[]): Map<string, string> {
  const owners = new Map<string, string>();
  for (const resource of resources) {
    if (!resource.source) continue;
    const candidates = plugins.filter((plugin) => plugin.marketplace === resource.source && names(plugin).includes(resource.name));
    if (candidates.length === 1) owners.set(resource.name, candidates[0]!.key);
  }
  return owners;
}

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return "remote"; }
}

/** A skill's source as a short label: the repository or host, never a
 * local path. */
function sourceLabel(source: string): string {
  if (source.startsWith("learn:") || source.startsWith("learned")) return "Learned";
  try {
    const url = new URL(source);
    const parts = url.pathname.split("/").filter(Boolean);
    return url.hostname === "github.com" && parts.length >= 2 ? `${parts[0]}/${parts[1]}` : url.hostname;
  } catch {
    return source.includes("/") && !source.startsWith("/") ? source.split("@")[0]!.slice(0, 80) : "File";
  }
}

/** The MCP server names a turn of this bot gets from the list: what the
 * test compares with the turn functions. */
export function listedMounts(capabilities: BotCapabilities): string[] {
  return [...new Set(capabilities.items.filter((item) => (item.state === "on" || item.state === "imposed") && item.mounts).flatMap((item) => item.mounts!))].sort();
}
