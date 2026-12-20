import { z } from "zod";

import { MCP_OAUTH_CALLBACK_PATH } from "./mcp-oauth-path.ts";
import { vaultKeyPointerError } from "./mcp-vault-keys.ts";
import { MAX_BOT_MCP_SERVERS, mcpServersRefusal } from "./mcp-server-cap.ts";
import type { McpServerSpec, RemoteMcpSpec, StdioMcpSpec } from "../contracts.ts";
import { RESERVED_MCP_PREFIX, reservedMcpName } from "../../shared/mcp-reserved-names.ts";

/** One server as kept in config.json `mcpServers`. The shape is the block
 * Claude Code, Cursor and Claude Desktop write, so a pasted entry is a
 * stored entry: a command this machine runs, or a URL to connect to. */
export interface StoredStdioMcpServer extends StdioMcpSpec {
  enabled: boolean;
  callTimeoutMinutes?: number;
  /** Characters of one tool result allowed into a model's context; 0 = never
   * trim. Absent = the app default (SAGAX_MCP_RESULT_BUDGET, else 8,000). */
  resultBudget?: number;
  /** Tools of this server bots never see (the Plugins detail page's
   * switches). Absent or empty: every tool. */
  disabledTools?: string[];
  /** The marketplace it was added from (Plugins); absent: added by hand. */
  source?: string;
  /** The id of the bot whose own server this is: its program or files are in
   * that bot's folder, so it starts only for that bot. Absent: every bot's. */
  bot?: string;
}
/** An app registered in advance with the server's authorization server,
 * for servers that do not let apps register themselves. The secret is a
 * credential like a header value: kept in config.json, never listed. */
export interface McpOAuthClientConfig {
  clientId: string;
  clientSecret?: string;
  scopes?: string[];
}
export interface StoredRemoteMcpServer extends RemoteMcpSpec {
  enabled: boolean;
  redirectUri?: string;
  oauth?: McpOAuthClientConfig;
  /** as on StoredStdioMcpServer */
  callTimeoutMinutes?: number;
  resultBudget?: number;
  disabledTools?: string[];
  source?: string;
  /** The id of the bot this connection is for: only that bot reaches it. Absent: every bot's. */
  bot?: string;
}
export type StoredMcpServer = StoredStdioMcpServer | StoredRemoteMcpServer;

/** What the renderer sees: names of secrets, never their values. */
export interface StdioMcpServerListing {
  name: string;
  command: string;
  args: string[];
  envKeys: string[];
  enabled: boolean;
  callTimeoutMinutes?: number;
  resultBudget?: number;
  disabledTools?: string[];
  source?: string;
  bot?: string;
}
export interface RemoteMcpServerListing {
  name: string;
  type: "http" | "sse";
  url: string;
  headerKeys: string[];
  enabled: boolean;
  callTimeoutMinutes?: number;
  resultBudget?: number;
  redirectUri?: string;
  /** present when a pre-registered sign-in app is set */
  oauth?: { clientId: string; scopes: string[]; clientSecretConfigured: boolean };
  disabledTools?: string[];
  source?: string;
  bot?: string;
}
export type McpServerListing = StdioMcpServerListing | RemoteMcpServerListing;

/** The two kinds tell apart by shape, as they do on disk and in every
 * client's config: a remote server has a `url`, a local one a `command`. */
export function isRemoteMcpServer(server: McpServerSpec): server is RemoteMcpSpec {
  return "url" in server;
}

/** Whether `botId` may start this server: every bot may start one that is no bot's own. */
export function mcpServerServes(server: McpServerSpec & { bot?: string }, botId: string | undefined): boolean {
  return !server.bot || server.bot === botId;
}

/** The installation holds at most this many MCP servers; a bot reaches at most MAX_BOT_MCP_SERVERS of them. Both
 * live with the one limit check in ./mcp-server-cap.ts, which every adding path goes through. */
export { MAX_MCP_SERVERS, MAX_BOT_MCP_SERVERS } from "./mcp-server-cap.ts";
const MAX_ARGS = 64;
const MAX_ENV = 64;
const MAX_HEADERS = 32;
/** The largest per-server result budget: 2,000,000 characters is ~500k
 * tokens, more than any model's context, so anything above it means "never". */
export const MAX_RESULT_BUDGET = 2_000_000;

const resultBudgetSchema = z.number({ message: "The result size limit must be a whole number of characters." })
  .int("The result size limit must be a whole number of characters.")
  .min(0, "The result size limit cannot be negative.")
  .max(MAX_RESULT_BUDGET, `The result size limit can be at most ${MAX_RESULT_BUDGET.toLocaleString("en-US")} characters; use 0 for no limit.`);
/** One tool selector per disabled tool must fit a tool scope (256). */
export const MAX_DISABLED_TOOLS = 256;
// eslint-disable-next-line no-control-regex
const TOOL_NAME = /^[^*\x00-\x1f\x7f]{1,256}$/;
const disabledToolsSchema = z.array(z.string().regex(TOOL_NAME, "A tool name is one line of text without *."))
  .max(MAX_DISABLED_TOOLS, `Disable at most ${MAX_DISABLED_TOOLS} tools per server.`);

const sourceSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "A source is a marketplace name.");

/** The marketplace a server came from: a new one, else the saved one. */
function sourceFor(incoming: string | undefined, existing?: StoredMcpServer): { source?: string } {
  const source = incoming ?? existing?.source;
  return source ? { source } : {};
}

/** The disabled tool list to store: a new one, else the saved one. */
function disabledToolsFor(incoming: string[] | undefined, existing?: StoredMcpServer): { disabledTools?: string[] } {
  const list = [...new Set(incoming ?? existing?.disabledTools ?? [])].sort();
  return list.length ? { disabledTools: list } : {};
}
const MCP_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

/** A server the request named is not saved here: its name, in the words
 * every route answers with (port of upstream). */
export const mcpServerNotFound = (name: string): string => `MCP server "${name}" not found. It may have been removed.`;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** An HTTP header field name: RFC 9110 token characters. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;

/** Names used to route Sagax's built-in MCP proxies and their ephemeral
 * capabilities. Codex exposes MCP env names through one app-server process;
 * a custom server must never request one of these names or it could redirect
 * a built-in proxy or receive that proxy's bearer. */
export function isHarnessOwnedMcpEnvName(name: string): boolean {
  return name === "ELECTRON_RUN_AS_NODE" || name.startsWith("SAGAX_") || name.startsWith("OGB_");
}

/** The variable a restart adds to a command server's environment, counting restarts since this server started. Sagax
 * adds it itself, so a driver that refuses harness names in a custom server's environment lets this one through; a
 * person still cannot set it (isReservedMcpEnvEntry keeps refusing it). */
export const MCP_RESTART_ENV = "SAGAX_MCP_RESTART";

/** Port de l'amont : a server bundled inside an Electron app (its
 * binary as the command) needs ELECTRON_RUN_AS_NODE=1 to run as node. That
 * value is the one the built-in proxies use, so it is accepted; any other
 * value would overwrite what they need. The other harness names stay
 * reserved whatever their value. */
export function isReservedMcpEnvEntry(name: string, value: string): boolean {
  if (name === "ELECTRON_RUN_AS_NODE") return value !== "1";
  return isHarnessOwnedMcpEnvName(name);
}

function environmentEntryError(name: string, value: string): string | null {
  if (!ENV_NAME.test(name)) return `Environment variable “${name}” is not valid.`;
  if (isReservedMcpEnvEntry(name, value)) {
    return name === "ELECTRON_RUN_AS_NODE"
      ? `Environment variable “${name}” is reserved by Sagax; a custom server may set it to “1” only.`
      : `Environment variable “${name}” is reserved by Sagax.`;
  }
  return null;
}

function headerError(name: string, value: string): string | null {
  if (!HEADER_NAME.test(name)) return `Header “${name}” is not a valid header name.`;
  if (/[\r\n]/.test(value)) return `Header “${name}” must be a single line.`;
  return null;
}

/** A remote server's address: a full http(s) URL. Credentials belong in a
 * header, where the app keeps them write-only, not in the address the
 * listing shows. */
function urlError(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "Use a full address, like https://example.com/mcp.";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "The address must start with http:// or https://.";
  if (parsed.username || parsed.password) return "Put credentials in a header, not in the address.";
  return null;
}

// The reserved names: one rule for the installation's servers, a person's
// own servers and the turn's Connectors record (shared/mcp-reserved-names.ts).

const BOT_ID = /^[A-Za-z0-9_-]{1,128}$/u;

const stdioEntrySchema = z.object({
  /** Optional, as other MCP clients write it; a command always runs over stdio, so it is not stored. */
  type: z.literal("stdio").optional(),
  command: z.string().trim().min(1).max(1_024),
  args: z.array(z.string().max(4_096)).max(MAX_ARGS).optional(),
  env: z.record(z.string(), z.string().max(16_384)).optional(),
  enabled: z.boolean().optional(),
  callTimeoutMinutes: z.number().int().min(1).max(60).optional(),
  resultBudget: resultBudgetSchema.optional(),
  disabledTools: disabledToolsSchema.optional(),
  source: sourceSchema.optional(),
  bot: z.string().regex(BOT_ID).optional(),
}).strict();

/** Left out, an edit keeps the bot it is for. */
const stdioMutationSchema = stdioEntrySchema.extend({
  env: z.record(z.string(), z.union([z.string().max(16_384), z.literal(true)])).optional(),
});

/** RFC 6749 §A: a client id is visible ASCII; a scope is one token without
 * spaces, quotes or backslashes. */
const CLIENT_ID = /^[\x20-\x7e]+$/;
const SCOPE = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
const CLIENT_SECRET_MAX = 4_096;

const oauthClientSchema = z.object({
  clientId: z.string().trim().min(1, "Enter the client ID of the app registered with this server's sign-in provider.").max(512)
    .regex(CLIENT_ID, "A client ID is printable text on one line."),
  clientSecret: z.string().min(1).max(CLIENT_SECRET_MAX).regex(CLIENT_ID, "A client secret is printable text on one line.").optional(),
  scopes: z.array(z.string().max(256).regex(SCOPE, "Scopes are single words, like offline_access or api://my-app/mcp.read.")).max(32).optional(),
}).strict();

export const returnAddressSchema = z.string().trim().max(2048).refine(value => {
  if (!value) return true;
  try {
    const uri = new URL(value);
    return (uri.protocol === "https:" || (uri.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname)))
      && !uri.username && !uri.password && !value.includes("?") && !value.includes("#")
      && uri.pathname === MCP_OAUTH_CALLBACK_PATH;
  } catch { return false; }
}, "Use the HTTPS address of this installation ending in /api/mcp-oauth/callback.");

const remoteEntrySchema = z.object({
  redirectUri: returnAddressSchema.optional(),
  /** Streamable HTTP unless the entry says the older SSE transport. */
  type: z.enum(["http", "sse"]).optional(),
  url: z.string().trim().min(1).max(2_048),
  headers: z.record(z.string(), z.string().max(16_384)).optional(),
  oauth: oauthClientSchema.optional(),
  enabled: z.boolean().optional(),
  callTimeoutMinutes: z.number().int().min(1).max(60).optional(),
  resultBudget: resultBudgetSchema.optional(),
  disabledTools: disabledToolsSchema.optional(),
  source: sourceSchema.optional(),
  bot: z.string().regex(BOT_ID).optional(),
}).strict();

const remoteMutationSchema = remoteEntrySchema.extend({
  headers: z.record(z.string(), z.union([z.string().max(16_384), z.literal(true)])).optional(),
  oauth: oauthClientSchema.extend({
    clientSecret: z.union([z.string().min(1).max(CLIENT_SECRET_MAX).regex(CLIENT_ID, "A client secret is printable text on one line."), z.literal(true)]).optional(),
  }).optional(),
});

/** The sign-in app for a mutation: a `true` secret keeps the saved one, but
 * only for the same client ID — a secret never moves to another app. */
function resolveOAuthClient(
  incoming: z.infer<typeof remoteMutationSchema>["oauth"],
  saved: McpOAuthClientConfig | undefined,
): { ok: true; value: McpOAuthClientConfig | undefined } | { ok: false; error: string } {
  if (!incoming) return { ok: true, value: undefined };
  let clientSecret: string | undefined;
  if (incoming.clientSecret === true) {
    if (!saved?.clientSecret || saved.clientId !== incoming.clientId) {
      return { ok: false, error: "No client secret is saved for this client ID. Enter it again, or leave it out for an app without one." };
    }
    clientSecret = saved.clientSecret;
  } else {
    clientSecret = incoming.clientSecret;
  }
  const scopes = [...new Set(incoming.scopes ?? [])];
  return {
    ok: true,
    value: { clientId: incoming.clientId, ...(clientSecret ? { clientSecret } : {}), ...(scopes.length ? { scopes } : {}) },
  };
}

/** Which shape an entry means to be. `url` decides, as it does for every
 * client that reads these blocks; a `type` of http/sse without a url is
 * still a remote entry, so its error talks about the address. */
function looksRemote(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  return "url" in record || record.type === "http" || record.type === "sse";
}

export function mcpServerNameError(name: string): string | null {
  if (!MCP_NAME.test(name)) {
    return "Use 1–32 lowercase letters, numbers, underscores, or hyphens, starting with a letter.";
  }
  if (reservedMcpName(name)) return "That name is reserved by Sagax.";
  return null;
}

/** A well-formed name Sagax reserves (2026-10-17, #695): a server saved
 * under it by an older build is never mounted. */
export function reservedMcpServerName(name: string): boolean {
  return MCP_NAME.test(name) && reservedMcpName(name);
}

/** A free, allowed name close to a reserved one: the reserved family
 * dropped, `__` folded, then `-server` or a number added. */
export function suggestMcpServerName(name: string, taken: ReadonlySet<string> | readonly string[]): string | undefined {
  const used = new Set(taken);
  const trim = (value: string) => value.slice(0, 32).replace(/[-_]+$/, "");
  let base = name.replace(RESERVED_MCP_PREFIX, "").replace(/_{2,}/g, "_").replace(/^[^a-z]+/, "");
  base = trim(base) || "server";
  const candidates = [base, `${trim(base.slice(0, 25))}-server`];
  for (let index = 2; index < 100; index++) candidates.push(`${trim(base.slice(0, 28))}-${index}`);
  return candidates.find((candidate) => mcpServerNameError(candidate) === null && !used.has(candidate));
}

/** What the MCP settings show about a stored server whose name is now
 * reserved: it is not mounted until it is renamed (or removed). */
export interface ReservedMcpServerListing {
  name: string;
  suggestedName?: string;
}

/** The stored servers whose name is reserved, with a free name to offer. */
export function reservedMcpServers(raw: Record<string, unknown> | undefined): ReservedMcpServerListing[] {
  const names = Object.keys(raw ?? {});
  return names.filter(reservedMcpServerName).map((name) => {
    const suggestedName = suggestMcpServerName(name, names);
    return { name, ...(suggestedName ? { suggestedName } : {}) };
  });
}

/** The log line for a stored server skipped because its name is reserved. */
export function reservedMcpServerLog(name: string): string {
  return `MCP server ${JSON.stringify(name)} is not mounted: its name is reserved by Sagax. Rename or remove it in Connections > MCP servers.`;
}

export type McpServerRename =
  | { ok: true; next: Record<string, unknown>; server: StoredMcpServer }
  | { ok: false; status: number; error: string };

/** Move a stored server whose name is reserved to an allowed name. Only a
 * reserved name may move here; the entry is re-read under its new name and
 * saved off, so it never runs again without the person turning it on. */
export function renameReservedMcpServer(current: Record<string, unknown>, from: string, to: unknown): McpServerRename {
  if (!Object.hasOwn(current, from)) return { ok: false, status: 404, error: mcpServerNotFound(from) };
  if (!reservedMcpServerName(from)) return { ok: false, status: 400, error: "Only a server whose name is reserved can be renamed here." };
  if (typeof to !== "string") return { ok: false, status: 400, error: "Send the new name as { \"to\": \"name\" }." };
  const nameError = mcpServerNameError(to);
  if (nameError) return { ok: false, status: 400, error: nameError };
  if (Object.hasOwn(current, to)) return { ok: false, status: 409, error: "An MCP server with that name already exists." };
  const parsed = parseStoredMcpServer(to, current[from]);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const server: StoredMcpServer = { ...parsed.server, enabled: false };
  const next: Record<string, unknown> = {};
  // keep the list's order: the renamed entry takes the old one's place
  for (const [name, value] of Object.entries(current)) {
    if (name === from) next[to] = server;
    else next[name] = value;
  }
  return { ok: true, next, server };
}

type Parsed = { ok: true; server: StoredMcpServer } | { ok: false; error: string };

/** Resolve a `true` placeholder ("keep the saved value") against what is
 * stored, or refuse it: a placeholder for a value that was never saved
 * would silently store the literal `true`. */
function resolveSecrets(
  incoming: Record<string, string | true>,
  saved: Record<string, string> | undefined,
): { ok: true; values: Record<string, string> } | { ok: false; error: string } {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === true) {
      const kept = saved?.[key];
      if (kept === undefined) return { ok: false, error: `No saved value exists for ${key}.` };
      values[key] = kept;
    } else {
      values[key] = value;
    }
  }
  return { ok: true, values };
}

function parseStdio(raw: unknown, mutation: boolean, existing?: StoredMcpServer): Parsed {
  const parsed = (mutation ? stdioMutationSchema : stdioEntrySchema).safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid MCP server." };
  }
  const incoming = parsed.data.env ?? {};
  const invalidName = Object.keys(incoming).find((name) => !ENV_NAME.test(name));
  if (invalidName !== undefined) return { ok: false, error: `Environment variable “${invalidName}” is not valid.` };
  if (Object.keys(incoming).length > MAX_ENV) {
    return { ok: false, error: `Use at most ${MAX_ENV} environment variables.` };
  }
  const env = resolveSecrets(incoming, existing && !isRemoteMcpServer(existing) ? existing.env : undefined);
  if (!env.ok) return env;
  // #8623: a key may be a vault pointer ("vault:<id>"), never a malformed one.
  const badPointerName = Object.keys(env.values).find((name) => vaultKeyPointerError(env.values[name]) !== null);
  if (badPointerName !== undefined) return { ok: false, error: `Environment variable “${badPointerName}”: ${vaultKeyPointerError(env.values[badPointerName])}` };
  const refused = commandLaunchError(parsed.data.command);
  if (refused) return { ok: false, error: refused };
  // Judged after resolving, so a kept write-only value counts as what would run.
  const invalidEnv = Object.entries(env.values).map(([name, value]) => environmentEntryError(name, value)).find((error) => error !== null);
  if (invalidEnv) return { ok: false, error: invalidEnv };
  return {
    ok: true,
    server: {
      command: parsed.data.command,
      args: parsed.data.args ?? [],
      env: env.values,
      enabled: enabledFor(parsed.data.enabled, mutation, existing),
      ...(parsed.data.callTimeoutMinutes !== undefined ? { callTimeoutMinutes: parsed.data.callTimeoutMinutes } : {}),
      ...(parsed.data.resultBudget !== undefined ? { resultBudget: parsed.data.resultBudget } : {}),
      ...disabledToolsFor(parsed.data.disabledTools, existing),
      ...sourceFor(parsed.data.source, existing),
      ...botFor(parsed.data.bot, mutation, existing),
    },
  };
}

function botFor(value: string | undefined, mutation: boolean, existing?: StoredMcpServer): { bot?: string } {
  const bot = value ?? (mutation ? existing?.bot : undefined);
  return bot ? { bot } : {};
}

function parseRemote(raw: unknown, mutation: boolean, existing?: StoredMcpServer): Parsed {
  const parsed = (mutation ? remoteMutationSchema : remoteEntrySchema).safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid MCP server." };
  }
  const badUrl = urlError(parsed.data.url);
  if (badUrl) return { ok: false, error: badUrl };
  const incoming = parsed.data.headers ?? {};
  if (Object.keys(incoming).length > MAX_HEADERS) {
    return { ok: false, error: `Use at most ${MAX_HEADERS} headers.` };
  }
  const headers = resolveSecrets(incoming, existing && isRemoteMcpServer(existing) ? existing.headers : undefined);
  if (!headers.ok) return headers;
  // #8623: a header key may be a vault pointer ("vault:<id>"), never a malformed one.
  const badPointerName = Object.keys(headers.values).find((name) => vaultKeyPointerError(headers.values[name]) !== null);
  if (badPointerName !== undefined) return { ok: false, error: `Header “${badPointerName}”: ${vaultKeyPointerError(headers.values[badPointerName])}` };
  const invalidHeader = Object.entries(headers.values).map(([name, value]) => headerError(name, value)).find((error) => error !== null);
  if (invalidHeader) return { ok: false, error: invalidHeader };
  const oauth = resolveOAuthClient(parsed.data.oauth, existing && isRemoteMcpServer(existing) ? existing.oauth : undefined);
  if (!oauth.ok) return oauth;
  return {
    ok: true,
    server: {
      type: parsed.data.type ?? "http",
      url: parsed.data.url,
      headers: headers.values,
      ...(parsed.data.redirectUri ? { redirectUri: parsed.data.redirectUri } : {}),
      ...(oauth.value ? { oauth: oauth.value } : {}),
      enabled: enabledFor(parsed.data.enabled, mutation, existing),
      ...(parsed.data.callTimeoutMinutes !== undefined ? { callTimeoutMinutes: parsed.data.callTimeoutMinutes } : {}),
      ...(parsed.data.resultBudget !== undefined ? { resultBudget: parsed.data.resultBudget } : {}),
      ...disabledToolsFor(parsed.data.disabledTools, existing),
      ...sourceFor(parsed.data.source, existing),
      ...botFor(parsed.data.bot, mutation, existing),
    },
  };
}

/** File-authored entries are on unless they say otherwise. A newly added
 * server from the app is inert until explicitly enabled; an edit keeps the
 * current switch unless the mutation moves it. */
function enabledFor(value: boolean | undefined, mutation: boolean, existing?: StoredMcpServer): boolean {
  if (!mutation) return value !== false;
  return existing ? (value ?? existing.enabled) : false;
}

export function parseStoredMcpServer(name: string, raw: unknown): Parsed {
  const nameError = mcpServerNameError(name);
  if (nameError) return { ok: false, error: nameError };
  return looksRemote(raw) ? parseRemote(raw, false) : parseStdio(raw, false);
}

/** Parse a renderer mutation. `true` is a write-only placeholder meaning
 * “keep this already stored value”; it is never accepted for a new key. */
export function parseMcpServerMutation(
  name: string,
  raw: unknown,
  existing?: StoredMcpServer,
): Parsed {
  const nameError = mcpServerNameError(name);
  if (nameError) return { ok: false, error: nameError };
  return looksRemote(raw) ? parseRemote(raw, true, existing) : parseStdio(raw, true, existing);
}

/** The fields POST /api/mcp/servers keeps (`mcpServerBody` in server/index.ts),
 * minus `enabled`. A bot is not allowed to send that switch at all. */
// No resultBudget: a bot never lifts the trim on a server it adds; the person sets it in the editor.
const BOT_MCP_SERVER_KEYS = ["command", "args", "env", "type", "url", "headers", "oauth"] as const;

function pickMcpServerFields(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of BOT_MCP_SERVER_KEYS) if (record[key] !== undefined) out[key] = record[key];
  return out;
}

export type DisabledMcpServerAdd =
  | { ok: true; name: string; server: StoredMcpServer; next: Record<string, unknown> }
  | { ok: false; status: number; error: string };

const BOT_CANNOT_SWITCH = "A bot cannot change the on/off switch. Send the server without it: on Auto or Full access it is saved on, otherwise off until the user turns it on in MCP server settings.";

/** File one new MCP server as a disabled row, shared by every bot. Does not
 * probe, does not launch, and does not touch a server that is already stored.
 * The caller still applies organisation policy before writing the returned map. */
export function addDisabledMcpServer(current: Record<string, unknown>, body: unknown): DisabledMcpServerAdd {
  const added = parseDisabledMcpServer(current, body);
  if (!added.ok) return added;
  // The one limit check (server/mcp/mcp-server-cap.ts).
  const room = mcpServersRefusal(current, [{ server: added.server }]);
  return room ? { ok: false, status: room.status, error: room.error } : added;
}

/** addDisabledMcpServer without the limit check, for a bot's own add (server/mcp/mcp-bot-servers.ts), which runs it
 * once it knows whether the server is that bot's own or shared. */
export function parseDisabledMcpServer(current: Record<string, unknown>, body: unknown): DisabledMcpServerAdd {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Expected an MCP server object with a name." };
  }
  const record = body as Record<string, unknown>;
  if (Object.hasOwn(record, "enabled")) return { ok: false, status: 400, error: BOT_CANNOT_SWITCH };
  const name = typeof record.name === "string" ? record.name : "";
  if (name && Object.hasOwn(current, name)) {
    return { ok: false, status: 409, error: "An MCP server with that name already exists." };
  }
  const parsed = parseMcpServerMutation(name, pickMcpServerFields(record));
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  if (parsed.server.enabled !== false) return { ok: false, status: 400, error: BOT_CANNOT_SWITCH };
  return { ok: true, name, server: parsed.server, next: { ...current, [name]: parsed.server } };
}

/** 2026-10-27 (#1098): whether a server a bot added (`add_mcp_server`) is
 * saved switched on. A bot on Auto or Full access adds it on: it is the
 * person's own setup, at the level they chose. Ask and Edits keep it off
 * until the person turns it on. On an organization server a command
 * (stdio) would run on the shared host, so it stays off there at any
 * level; a remote URL is switched on. */
export function botAddedMcpServerEnabled(input: { approvalMode: string; organization: boolean; remote: boolean }): boolean {
  if (input.approvalMode !== "auto" && input.approvalMode !== "full") return false;
  return !input.organization || input.remote;
}

export function listMcpServers(raw: Record<string, unknown> | undefined): McpServerListing[] {
  return Object.entries(raw ?? {}).flatMap(([name, value]): McpServerListing[] => {
    const parsed = parseStoredMcpServer(name, value);
    if (!parsed.ok) return [];
    const { server } = parsed;
    if (isRemoteMcpServer(server)) {
      return [{
        name,
        type: server.type,
        url: server.url,
        ...(server.redirectUri ? { redirectUri: server.redirectUri } : {}),
        headerKeys: Object.keys(server.headers).sort(),
        enabled: server.enabled,
        ...(server.callTimeoutMinutes !== undefined ? { callTimeoutMinutes: server.callTimeoutMinutes } : {}),
        ...(server.resultBudget !== undefined ? { resultBudget: server.resultBudget } : {}),
        ...(server.oauth ? {
          oauth: { clientId: server.oauth.clientId, scopes: server.oauth.scopes ?? [], clientSecretConfigured: Boolean(server.oauth.clientSecret) },
        } : {}),
        ...(server.disabledTools?.length ? { disabledTools: server.disabledTools } : {}),
        ...(server.source ? { source: server.source } : {}),
        ...(server.bot ? { bot: server.bot } : {}),
      }];
    }
    return [{
      name,
      command: server.command,
      args: server.args,
      envKeys: Object.keys(server.env).sort(),
      enabled: server.enabled,
      ...(server.callTimeoutMinutes !== undefined ? { callTimeoutMinutes: server.callTimeoutMinutes } : {}),
      ...(server.resultBudget !== undefined ? { resultBudget: server.resultBudget } : {}),
      ...(server.disabledTools?.length ? { disabledTools: server.disabledTools } : {}),
      ...(server.source ? { source: server.source } : {}),
      ...(server.bot ? { bot: server.bot } : {}),
    }];
  });
}

/** Only the keys a stored entry may carry, and only when the pasted block
 * set them: a strict schema must not see `command: undefined` on a remote
 * entry or `url: undefined` on a local one. */
function pickEntry(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (record[key] !== undefined) out[key] = record[key];
  return out;
}

const MCP_SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "cmd", "cmd.exe", "powershell", "powershell.exe", "pwsh", "pwsh.exe"]);
const MCP_LAUNCHERS = new Set(["npx", "npm", "pnpm", "node", "python", "python3", "uvx", "uv", "deno", "bun"]);

/** A program Sagax may launch: not a shell, and not an address. An address
 * is a remote server, stored with a url, never as the command of a process. */
function commandLaunchError(command: string): string | null {
  if (command.includes("://")) {
    return "An address is not a program. Paste the https address on its own line, or a JSON block with a url.";
  }
  const base = command.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  if (MCP_SHELLS.has(base)) return "A shell is not a server command. Paste the program itself, for example npx.";
  return null;
}

/** Split one command line into a program and arguments. Not a shell: no
 * pipes, redirects or substitutions, and the program is a path or a known
 * launcher such as npx. */
export function parseMcpCommandLine(line: string): { ok: true; command: string; args: string[] } | { ok: false; error: string } {
  const text = line.trim();
  if (!text || /[\r\n]/.test(line)) return { ok: false, error: "Paste one command on one line, or a JSON block." };
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | "\"" | null = null;
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === "'" || char === "\"") { quote = char; continue; }
    if (char === " " || char === "\t") {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    if ("|&;<>`$".includes(char)) return { ok: false, error: "This is a program and its arguments, not a shell line." };
    current += char;
  }
  if (quote) return { ok: false, error: "The quotes in that command do not close." };
  if (current) tokens.push(current);
  if (tokens.length === 0 || tokens.length > 65) return { ok: false, error: "Paste one program and at most 64 arguments." };
  const [command, ...args] = tokens;
  if (!command || command.includes("=")) return { ok: false, error: "Set environment variables in the form, not in front of the command." };
  const refused = commandLaunchError(command);
  if (refused) return { ok: false, error: refused };
  const base = command.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  const pathLike = command.includes("/") || command.includes("\\");
  if (!pathLike && !MCP_LAUNCHERS.has(base)) {
    return { ok: false, error: "That is not valid JSON, and it is not a server command. Paste a JSON block, or one line that starts with npx, node, or a path." };
  }
  if (command.length > 1_024 || args.some((arg) => arg.length > 4_096)) return { ok: false, error: "That command is too long." };
  return { ok: true, command, args };
}

/** A pasted https address becomes a remote server, switched off, never a
 * command. The name comes from the host, so a path of /mcp is not the
 * reserved name mcp. */
function importPastedUrl(text: string): { ok: true; servers: Record<string, StoredMcpServer> } | { ok: false; error: string } {
  const bad = urlError(text);
  if (bad) return { ok: false, error: bad };
  const url = new URL(text);
  const name = slugMcpName(url.hostname.replace(/^www\./i, ""));
  if (!name) return { ok: false, error: "That address needs a host name. Paste a JSON block and give the server a name." };
  const result = parseMcpServerMutation(name, { type: "http", url: text });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, servers: { [name]: result.server } };
}

function mcpCommandServerName(command: string, args: string[]): string {
  const base = command.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  const packageArg = MCP_LAUNCHERS.has(base) ? args.find((arg) => arg && !arg.startsWith("-")) : base;
  const leaf = (packageArg ?? base).split("/").pop()?.replace(/^@/, "") ?? "";
  return slugMcpName(leaf);
}

/**
 * Turn a pasted config block into servers this registry can store. Accepts
 * the {"mcpServers": {...}} shape Claude Code, Cursor and Claude Desktop
 * write, a bare {name: entry} map, a single {name, command|url, ...} entry,
 * or one https address. A command line is a program and its arguments, already
 * checked, never a shell and never an address. Names are slugged into the
 * registry's format; every entry goes through the same rules as the form and
 * lands disabled until explicitly enabled.
 */
export function parseMcpServersImport(
  text: string,
): { ok: true; servers: Record<string, StoredMcpServer> } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    if (/^https?:\/\//i.test(trimmed)) return importPastedUrl(trimmed);
    const command = parseMcpCommandLine(trimmed);
    if (!command.ok) return command;
    const name = mcpCommandServerName(command.command, command.args);
    const result = parseMcpServerMutation(name, { command: command.command, args: command.args });
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, servers: { [name]: result.server } };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "That is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: 'Expected an object like {"mcpServers": {"name": {"command": "npx", "args": [...]}}}.' };
  }
  const root = parsed as Record<string, unknown>;
  let entries: Record<string, unknown>;
  if (root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)) {
    entries = root.mcpServers as Record<string, unknown>;
  } else if (typeof root.command === "string" || typeof root.url === "string") {
    const name = typeof root.name === "string" ? root.name : "";
    if (!name) return { ok: false, error: 'A single server needs a "name".' };
    const { name: _omit, ...rest } = root;
    entries = { [name]: rest };
  } else {
    entries = root;
  }
  const names = Object.keys(entries);
  if (names.length === 0) return { ok: false, error: "No servers found in that JSON." };
  // Main's own bound on one paste: an import adds shared servers, and a bot reaches at most this many.
  if (names.length > MAX_BOT_MCP_SERVERS) {
    return { ok: false, error: `Import at most ${MAX_BOT_MCP_SERVERS} servers at once.` };
  }
  const servers: Record<string, StoredMcpServer> = {};
  for (const rawName of names) {
    const entry = entries[rawName];
    const name = slugMcpName(rawName);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: `"${rawName}" is not a server entry.` };
    }
    const record = entry as Record<string, unknown>;
    if (Object.hasOwn(servers, name)) return { ok: false, error: `"${rawName}" appears twice.` };
    // The command is an executable path, not a shell line; spaces are valid
    // in paths on every supported platform. The probe reports missing files.
    // A remote entry keeps its transport and headers; `enabled` from the
    // paste is deliberately dropped so nothing runs before it was tested.
    const result = parseMcpServerMutation(name, looksRemote(record)
      ? pickEntry(record, ["type", "url", "headers", "resultBudget", "callTimeoutMinutes"])
      : pickEntry(record, ["command", "args", "env", "resultBudget", "callTimeoutMinutes"]));
    if (!result.ok) return { ok: false, error: `"${rawName}": ${result.error}` };
    servers[name] = result.server;
  }
  return { ok: true, servers };
}

/** At most 32 characters, and never ending in a hyphen the length cut created. */
function clipMcpSlug(value: string): string {
  return value.slice(0, 32).replace(/-+$/, "");
}

function slugMcpName(raw: string): string {
  let slug = clipMcpSlug(raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, ""));
  if (slug && !/^[a-z]/.test(slug)) slug = clipMcpSlug(`server-${slug}`);
  // 2026-10-30 (one reserved-name rule, shared/mcp-reserved-names.ts): an
  // imported name in a reserved family (`mcp-atlassian`, the host
  // `mcp.example.com`) takes the name without it; a built-in name stays
  // refused.
  if (slug && RESERVED_MCP_PREFIX.test(slug)) {
    const rest = clipMcpSlug(slug.replace(RESERVED_MCP_PREFIX, "").replace(/^[^a-z]+/, "").replace(/[-_]+$/, ""));
    if (rest && !reservedMcpName(rest)) slug = rest;
  }
  return slug;
}
