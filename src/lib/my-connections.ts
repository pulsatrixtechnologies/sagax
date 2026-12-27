// A person's own connections on an organization server (Settings > Mes
// connexions): their GitHub account and their own MCP servers
// (server/routes/person-connections.ts), and a bot's Claude Code plugins
// (server/routes/bot-plugins.ts). Nothing here ever holds a token the
// server sent: the server never sends one.
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { readableError } from "./plain-error";
import type { PersonalMcpVia } from "../../shared/personal-mcp-via";
import type { MarketplaceCredentialView } from "../../shared/github-credentials";

export type GithubStatus =
  | { state: "none"; deviceFlow: boolean }
  | { state: "pending"; deviceFlow: true; userCode: string; verificationUri: string; expiresAt: number }
  | { state: "connected"; deviceFlow: boolean; login: string; name?: string; scopes?: string[]; via: "device" | "token"; connectedAt: number; fineGrained?: boolean; orgAccessUrl?: string }
  /** Stored token refused by GitHub (401): Reconnect, never a healthy Connected. `code` (#4155): the saved
   * account could not be read on this launch; `store_sealed`, Connect GitHub again works; `store_unavailable`,
   * the server has no key this launch and the account comes back with it. */
  | { state: "error"; deviceFlow: boolean; error: string; login?: string; code?: "store_sealed" | "store_unavailable" };

/** #4155: the person's saved GitHub account could not be read on this launch (one verdict, read by every surface that
 * says whether GitHub is connected). */
export function githubUnreadable(status: GithubStatus): boolean {
  return status.state === "error" && (status.code === "store_sealed" || status.code === "store_unavailable");
}

export type PersonalAuthState = "connected" | "ready" | "needs_sign_in" | "needs_github" | "needs_token" | "expired" | "error" | "no_environment";

// Why a saved address is out of the turns right now, as the server's own
// address check says it: their Tailscale network is not connected, this launch
// has no path into it yet, their own computer is not connected to this server,
// routes no traffic for their bots or runs an app too old to open the port, the
// path they chose (an enrolled computer, their private network) is closed, or
// the address is private to this server. The same codes the capabilities
// list words (shared/capabilities.ts).
export type PersonalMcpPathState = "private_address" | "tailnet_off" | "route_not_ready" | "computer_off" | "computer_network_off" | "computer_outdated"
  | "enrolled_off" | "path_not_allowed" | "network_computer_off" | "network_routing_off";

/** The refusals of a personal server's address, worded here from the code the
 * server sends (server/people/person-connections.ts): the same sentences as
 * the capabilities rows, so French and English say it; the server's English
 * text is only the fallback for a code this build does not know. */
const ADDRESS_REFUSAL_KEY: Readonly<Record<string, LocaleKey>> = {
  private_address: "capabilities.reason.privateAddress",
  tailnet_off: "capabilities.reason.tailnetOff",
  route_not_ready: "capabilities.reason.routeNotReady",
  no_environment: "capabilities.reason.noEnvironment",
  https_required: "capabilities.reason.httpsRequired",
  unresolved: "capabilities.reason.unresolved",
  computer_off: "capabilities.reason.computerOff",
  computer_network_off: "capabilities.reason.computerNetworkOff",
  computer_outdated: "capabilities.reason.computerOutdated",
  https_on_computer: "capabilities.reason.httpsOnComputer",
  oauth_on_computer: "capabilities.reason.oauthOnComputer",
  enrolled_off: "capabilities.reason.enrolledOff",
  path_not_allowed: "capabilities.reason.pathNotAllowed",
  network_computer_off: "capabilities.reason.networkComputerOff",
  network_routing_off: "capabilities.reason.networkRoutingOff",
  enrolled_address: "capabilities.reason.enrolledAddress",
  network_address: "capabilities.reason.networkAddress",
  oauth_on_path: "capabilities.reason.oauthOnPath",
  sse_on_enrolled: "capabilities.reason.sseOnEnrolled",
};

/** What the add and edit forms of a personal server show for a failure. */
export function personalServerError(failure: unknown): string {
  const code = (failure as { body?: { code?: unknown } } | null)?.body?.code;
  const key = typeof code === "string" && Object.hasOwn(ADDRESS_REFUSAL_KEY, code) ? ADDRESS_REFUSAL_KEY[code] : undefined;
  return key ? t(key) : readableError(failure);
}

// `tailnet`: the server's address is on a Tailscale network, so the person's
// bots reach it through their own node and nobody else's. `ownComputer`: the
// address is a port on the person's own computer, so their bots reach it
// through their own desktop tunnel and nobody else's. `via`: the path the person
// chose, with the enrolled computer's name in `computer`. The server answers them,
// per person; the row says which path the server takes. `pathState`: that
// address is out of the turns, with the reason; absent: nothing to say, the
// row shows its sign-in state.
export type PersonalServer =
  | { callTimeoutMinutes?: number; name: string; kind: "remote"; type: "http" | "sse"; url: string; redirectUri?: string; domain: string; tailnet: boolean; ownComputer: boolean; via?: PersonalMcpVia; computer?: string; pathState?: PersonalMcpPathState; auth: "none" | "token" | "oauth" | "github"; headerName?: string; tokenConfigured: boolean; enabled: boolean; addedAt: number; authState: PersonalAuthState; authError?: string; authPending?: boolean; authClient?: "needed" }
  | { callTimeoutMinutes?: number; name: string; kind: "stdio"; command: string; args: string[]; envKeys: string[]; runsIn: "environment"; enabled: boolean; addedAt: number; authState: PersonalAuthState; /** Technical status and scrubbed stderr from the last failed start. */ startError?: { status: string; tail?: string } };

export interface MyConnections {
  github: GithubStatus;
  servers: PersonalServer[];
  /** This server gives each person a server environment (commands run there). */
  sandbox: boolean;
}

export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";

export const loadMyConnections = () => api<MyConnections>("/api/me/connections");
export const startGithubDevice = () => api<{ userCode: string; verificationUri: string; expiresAt: number }>("/api/me/github/device", { method: "POST", body: "{}" });
export const connectGithubToken = (token: string) => api<{ github: GithubStatus }>("/api/me/github/token", { method: "POST", body: JSON.stringify({ token }) });
export const disconnectGithub = () => api<{ github: GithubStatus }>("/api/me/github", { method: "DELETE" });

export type NewPersonalServer =
  | { callTimeoutMinutes?: number; name: string; url: string; via?: PersonalMcpVia | null; redirectUri?: string; auth: "none" | "token" | "oauth" | "github"; token?: string; headerName?: string }
  | { callTimeoutMinutes?: number; name: string; command: string; args: string[]; env: Record<string, string> };

export const addPersonalServer = (server: NewPersonalServer) => api<{ servers: PersonalServer[] }>("/api/me/mcp/servers", { method: "POST", body: JSON.stringify(server) });
/** Plugins > Me > Add > Paste config: every server of the block is the person's own. */
export const importPersonalServers = (json: string) =>
  api<{ servers: PersonalServer[]; added: string[] }>("/api/me/mcp/servers/import", { method: "POST", body: JSON.stringify({ json }) });
/** Edit one: the add body; a token or variables left out are kept. */
export const updatePersonalServer = (name: string, server: NewPersonalServer) =>
  api<{ servers: PersonalServer[] }>(`/api/me/mcp/servers/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify(server) });
export const setPersonalServerEnabled = (name: string, enabled: boolean) =>
  api<{ servers: PersonalServer[] }>(`/api/me/mcp/servers/${encodeURIComponent(name)}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
export const removePersonalServer = (name: string) => api<{ servers: PersonalServer[] }>(`/api/me/mcp/servers/${encodeURIComponent(name)}`, { method: "DELETE" });
export const startPersonalServerSignIn = (name: string, client?: { clientId: string; clientSecret?: string }) =>
  api<{ authorizationUrl: string; redirectUri: string }>(`/api/me/mcp/servers/${encodeURIComponent(name)}/oauth/start`, { method: "POST", body: JSON.stringify(client ?? {}) });
export const disconnectPersonalServer = (name: string) => api<{ servers: PersonalServer[] }>(`/api/me/mcp/servers/${encodeURIComponent(name)}/oauth/disconnect`, { method: "POST", body: "{}" });

/** A name for a server from its address or command: lowercase, safe. */
export function suggestServerName(source: string): string {
  let base = source.trim();
  try {
    const url = new URL(base);
    base = url.hostname.replace(/^(?:www|mcp|api)\./, "").split(".")[0] ?? "";
  } catch {
    base = base.split(/[\s/@]+/).filter(Boolean).pop() ?? "";
  }
  const name = base.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "").slice(0, 32);
  return name || "server";
}

/** "KEY=value" lines into variables; a line without "=" is refused. */
export function parseEnvLines(text: string): { ok: true; env: Record<string, string> } | { ok: false; line: string } {
  const env: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const index = line.indexOf("=");
    if (index <= 0) return { ok: false, line };
    const value = line.slice(index + 1);
    const commented = /^\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*#/.exec(value);
    env[line.slice(0, index).trim()] = commented?.[1] ?? commented?.[2] ?? value;
  }
  return { ok: true, env };
}

/** Arguments typed on one line: spaces split them, quotes keep them whole. */
export function parseArgsLine(text: string): string[] {
  const out: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of text.matchAll(pattern)) out.push(match[1] ?? match[2] ?? match[3] ?? "");
  return out;
}

// ── a bot's plugins (Connect apps, scope "For this bot") ─────────────────

/** What a plugin brings to a bot, by name. */
export interface PluginContents {
  agents: string[];
  commands: string[];
  skills: string[];
}

/** A marketplace of the installation's one list, with this bot's installs. */
export type MarketplaceVisibility = "private" | "org";

export interface MarketplaceListing {
  name: string;
  source: string;
  /** This bot picks a credential for it (never the token itself). */
  hasToken?: boolean;
  /** The credential it picks (absent: Automatic) and the one that read it last. */
  credential?: MarketplaceCredentialView;
  /** "private" (the person who added it) or "org" (shared with everyone) */
  visibility?: MarketplaceVisibility;
  /** this viewer added it, so may change its visibility */
  mine?: boolean;
  description?: string;
  addedAt: number;
  updatedAt: number;
  plugins: Array<{
    name: string; description?: string; version?: string; category?: string; homepage?: string; icon?: string; installed: boolean; external: boolean; contents?: PluginContents; updateKey?: string;
    /** #2759: converted from another format (Cursor), and what did not convert */
    convertedFrom?: string; notConverted?: string[];
    /** the version this bot has, when it differs from `version` */
    installedVersion?: string;
    /** the marketplace offers another version or other files: Install again updates in place */
    updateAvailable?: boolean;
  }>;
}

export interface InstalledPlugin {
  key: string;
  name: string;
  marketplace: string;
  description?: string;
  version?: string;
  enabled: boolean;
  removed: string[];
  declaredMcpServers: string[];
  /** the fields the plugin declares and this bot's values (server/plugins/plugin-config.ts) */
  config?: PluginConfigView;
}

export interface PluginConfigField {
  key: string;
  type: "string" | "number" | "boolean" | "directory" | "file";
  title: string;
  description?: string;
  sensitive: boolean;
  required: boolean;
  default?: string | number | boolean;
}
export interface PluginConfigView { fields: PluginConfigField[]; values: Record<string, string | number | boolean> }

export interface BotPluginsView {
  marketplaces: MarketplaceListing[];
  plugins: InstalledPlugin[];
  policy: { mode: "any" } | { mode: "list"; allow: string[] };
  engine: { loadsPlugins: boolean };
  canChange: boolean;
  /** after a remove from this bot: the marketplace also left the one list */
  sharedRemoved?: boolean;
}

export type PluginTarget = string | { scope: "me" };
export const PERSONAL_PLUGIN_TARGET: PluginTarget = { scope: "me" };
export const pluginsPath = (target: PluginTarget) => typeof target === "string" ? `/api/bots/${encodeURIComponent(target)}/plugins` : "/api/me/plugins";
export const loadBotPlugins = (botId: PluginTarget) => api<BotPluginsView>(pluginsPath(botId));
export const addMarketplace = (botId: PluginTarget, source: string, options: { ref?: string; credential?: string; visibility?: MarketplaceVisibility } = {}) =>
  api<BotPluginsView>(`${pluginsPath(botId)}/marketplaces`, {
    method: "POST", body: JSON.stringify({ source, ...(options.ref ? { ref: options.ref } : {}), ...(options.credential ? { credential: options.credential } : {}), ...(options.visibility ? { visibility: options.visibility } : {}) }), timeoutMs: 180_000,
  });
/** The credential of the one list this bot picks for a marketplace (null: Automatic). */
export const chooseMarketplaceCredential = (botId: PluginTarget, name: string, credential: string | null) =>
  api<BotPluginsView>(`${pluginsPath(botId)}/marketplaces/${encodeURIComponent(name)}/credential`, { method: "PUT", body: JSON.stringify({ credential }) });
/** Refusals of a private repository that a token (or a GitHub connection) fixes. */
export const MARKETPLACE_ACCESS_CODES = new Set(["private_needs_token", "not_found_or_no_access", "bad_token", "forbidden", "sso_required", "repository_unreadable", "org_not_covered"]);
export const updateMarketplace = (botId: PluginTarget, name: string) => api<BotPluginsView>(`${pluginsPath(botId)}/marketplaces/${encodeURIComponent(name)}/update`, { method: "POST", timeoutMs: 180_000 });
export const removeMarketplace = (botId: PluginTarget, name: string) => api<BotPluginsView>(`${pluginsPath(botId)}/marketplaces/${encodeURIComponent(name)}`, { method: "DELETE" });
export const installPlugin = (botId: PluginTarget, marketplace: string, plugin: string) =>
  api<BotPluginsView>(`${pluginsPath(botId)}/install`, { method: "POST", body: JSON.stringify({ marketplace, plugin }), timeoutMs: 180_000 });
export const setPluginEnabled = (botId: PluginTarget, key: string, enabled: boolean) =>
  api<BotPluginsView>(`${pluginsPath(botId)}/${encodeURIComponent(key)}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
export const setPluginConfig = (botId: PluginTarget, key: string, values: Record<string, string | number | boolean>) =>
  api<BotPluginsView>(`${pluginsPath(botId)}/${encodeURIComponent(key)}/config`, { method: "PUT", body: JSON.stringify({ values }) });
export const uninstallPlugin = (botId: PluginTarget, key: string) => api<BotPluginsView>(`${pluginsPath(botId)}/${encodeURIComponent(key)}`, { method: "DELETE" });
