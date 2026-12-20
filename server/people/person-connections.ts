// A person's own capabilities: plugins, library references, MCP servers and
// their GitHub account. One encrypted file per person
// (DATA_DIR/principals/<pid>/capabilities.enc, AES-256-GCM with the
// server's vault key, the one mcp-oauth.enc uses), never shared with another
// person, never listed with a secret (a token or an env value only reads as
// configured). OAuth sign-ins of their remote servers live in their own
// mcp-oauth.enc beside it (server/mcp/mcp-oauth.ts, one manager per person).
//
// Where a personal server runs: a remote one is reached by the engine like
// any remote MCP server; a local command runs in the person's server
// environment (server/sandbox/sandbox-stdio-mcp.ts), never on the Sagax host.
import type { CredentialVault } from "../vault/credential-vault.ts";
import { forgetMcpKeys, forgetOrphanMcpKeys, forgetUnusedMcpKeys, mcpKeyPointers, storeMcpKeys } from "../mcp/mcp-key-storage.ts";
import { readMcpKey, resolveMcpServerKeys, resolveVaultKeyValues } from "../mcp/mcp-vault-keys.ts";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { capabilityPluginStateSchema, capabilityPluginValuesSchema, type CapabilityPluginState, type CapabilityPluginValues } from "../capabilities/capability-plugin-state.ts";
import { isPublicDomainAddress } from "../custom-domain.ts";
import { returnAddressSchema, isReservedMcpEnvEntry, mcpServerNameError } from "../mcp/mcp-registry.ts";
import { isTailnetHostname, personalMcpRoute, urlHost, urlOnOwnComputer, urlOnTailnet, type PersonalMcpRoute } from "./personal-mcp-path.ts";
import type { VaultKeySource } from "../vault/vault-key-source.ts";

export const MAX_PERSONAL_MCP_SERVERS = 20;
const AAD = Buffer.from("sagax person-capabilities v2");
const LEGACY_AAD = Buffer.from("sagax person-connections v1");
const FILE = "capabilities.enc";
const LEGACY_FILE = "connections.enc";
const PRINCIPAL_ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;

/** How a remote personal server proves who the person is. */
export const PERSONAL_MCP_AUTH = ["none", "token", "oauth", "github"] as const;
export type PersonalMcpAuth = (typeof PERSONAL_MCP_AUTH)[number];

const remoteSchema = z.object({
  callTimeoutMinutes: z.number().int().min(1).max(60).optional(),
  kind: z.literal("remote"),
  redirectUri: returnAddressSchema.optional(),
  type: z.enum(["http", "sse"]),
  url: z.string().min(1).max(2_048),
  auth: z.enum(PERSONAL_MCP_AUTH),
  /** The header a token goes in (auth "token"); Authorization by default. */
  headerName: z.string().regex(HEADER_NAME).optional(),
  /** The token (auth "token"): sent as `Bearer <token>` in Authorization,
   * as is in any other header. */
  token: z.string().min(1).max(16_384).optional(),
  enabled: z.boolean(),
  addedAt: z.number(),
}).strict();

const stdioSchema = z.object({
  callTimeoutMinutes: z.number().int().min(1).max(60).optional(),
  kind: z.literal("stdio"),
  command: z.string().min(1).max(1_024),
  args: z.array(z.string().max(4_096)).max(64),
  env: z.record(z.string(), z.string().max(16_384)),
  /** Where the command runs: the person's server environment. */
  runsIn: z.literal("environment"),
  enabled: z.boolean(),
  addedAt: z.number(),
}).strict();

const serverSchema = z.discriminatedUnion("kind", [remoteSchema, stdioSchema]);

const githubSchema = z.object({
  token: z.string().min(1).max(4_096),
  login: z.string().min(1).max(100),
  name: z.string().max(200).optional(),
  scopes: z.array(z.string().max(100)).max(50).optional(),
  via: z.enum(["device", "token"]),
  connectedAt: z.number(),
  /** #4155: a device-flow sign-in through a GitHub App whose user tokens
   * expire (8 hours) comes with a refresh token (6 months). Without these the
   * account died hours after each sign-in. The client id is the app the
   * token belongs to (public), so a refresh still works after the server's
   * client id changes. */
  refreshToken: z.string().min(1).max(4_096).optional(),
  expiresAt: z.number().optional(),
  refreshTokenExpiresAt: z.number().optional(),
  clientId: z.string().min(1).max(200).optional(),
}).strict();

const legacyDocumentSchema = z.object({
  version: z.literal(1),
  mcpServers: z.record(z.string(), serverSchema),
  github: githubSchema.optional(),
}).strict();

const documentSchema = z.object({
  version: z.literal(2),
  mcpServers: z.record(z.string(), serverSchema),
  github: githubSchema.optional(),
  plugins: capabilityPluginStateSchema,
  pluginValues: capabilityPluginValuesSchema,
  assignedSkills: z.array(z.string()),
  /** Capabilities lot 4: the organization's offered declarations this person
   * turned on (true) or off (false), by Perspicax declaration id. Absent:
   * none chosen (offered stays off). Imposed ones never read it. */
  orgCapabilities: z.record(z.string().max(128), z.boolean()).optional(),
}).strict();

export type PersonalRemoteMcpServer = z.infer<typeof remoteSchema>;
export type PersonalStdioMcpServer = z.infer<typeof stdioSchema>;
export type PersonalMcpServer = z.infer<typeof serverSchema>;
export type GithubConnection = z.infer<typeof githubSchema>;
export type PersonCapabilitiesDocument = z.infer<typeof documentSchema>;
const emptyDocument = (): PersonCapabilitiesDocument => ({ version: 2, mcpServers: {}, plugins: { version: 2, plugins: {} }, pluginValues: {}, assignedSkills: [] });

/** What the person's own screen sees: names of secrets, never values. A remote
 * listing carries the path its address takes, named once from the address
 * itself: `tailnet: true` for a Tailscale network (theirs, reached through
 * their own node and nobody else's), `ownComputer: true` for a port on their
 * own computer (reached through their own desktop tunnel). */
export type PersonalMcpListing =
  | { callTimeoutMinutes?: number; name: string; kind: "remote"; redirectUri?: string; type: "http" | "sse"; url: string; domain: string; tailnet: boolean; ownComputer: boolean; auth: PersonalMcpAuth; headerName?: string; tokenConfigured: boolean; enabled: boolean; addedAt: number }
  | { callTimeoutMinutes?: number; name: string; kind: "stdio"; command: string; args: string[]; envKeys: string[]; runsIn: "environment"; enabled: boolean; addedAt: number };

export class PersonConnectionsError extends Error {
  readonly code: string;
  readonly status: number;
  /** The store file is there and the key is too, but it does not open with
   * that key (sealed under another one, or damaged): a reconnect sets it
   * aside (#4155). False when no key could be read on this launch. */
  readonly sealed: boolean;
  constructor(message: string, code: string, status = 400, sealed = false) {
    super(message);
    this.code = code;
    this.status = status;
    this.sealed = sealed;
  }
}

/** Why a saved GitHub account could not be read on this launch (#4155):
 * `key`, no key this launch (the account is safe and comes back with the
 * key); `sealed`, the store does not open with the key there is (Connect
 * GitHub again sets it aside and saves the new account). */
export type GithubUnreadable = "key" | "sealed";

/** The folder of one person's own files (engine logins live there too). */
export function principalDir(dataDir: string, principalId: string): string {
  if (!PRINCIPAL_ID.test(principalId) || principalId === "." || principalId === "..") throw new PersonConnectionsError("invalid person", "invalid_person");
  return join(dataDir, "principals", principalId);
}

/** A lab or a test only (SAGAX_PERSONAL_MCP_ALLOW_PRIVATE=1): a personal
 * server may then be http and on a private or loopback address. Never on a
 * shared server: the engine connects from the Sagax host, so a private
 * address would reach the host's own neighbours. */
export function personalMcpPrivateAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE === "1";
}

const PRIVATE_ADDRESS_REFUSAL = "A personal MCP server must be on the public internet: this address is private to the server's network.";
/** Said the same way wherever a tailnet address meets a person who has no node
 * of their own on that network yet. */
export const PERSONAL_MCP_TAILNET_REFUSAL = "That address is on a Tailscale network: your bots reach it only through your own network, so connect Tailscale first (Connections > Tailscale).";
/** Said when the network is theirs and connected, but this launch has no path to
 * it: the route (server/people/personal-mcp-route.ts) is attached only for an
 * install that has server environments to dial through. The address stays saved
 * and stays out of the turns until that path is open, never mounted onto an
 * address this host cannot join. */
export const PERSONAL_MCP_TAILNET_ROUTE_REFUSAL = "That address is on your Tailscale network, and this server cannot open a path to it yet: your server keeps it saved and does not mount it for now.";

/** Said wherever an address on the person's own computer meets a person whose
 * computer is not connected to this server right now. It names what to do
 * rather than refusing in silence; once their computer is back, the same
 * address saves and mounts. */
export const PERSONAL_MCP_LOCAL_REFUSAL = "That address is on your own computer: your bots reach it only through Sagax running there, so start Sagax on that computer and connect it first (Settings > My connections shows it connected).";
/** Said when their computer is connected and its option "Route traffic through
 * this computer" is off: the option governs every connection a bot makes
 * through their computer, this one included, and it is theirs to turn on. */
export const PERSONAL_MCP_LOCAL_NETWORK_REFUSAL = "That address is on your own computer, and \"Route traffic through this computer\" is off: turn it on in your computer's settings in Sagax so your bots can reach it.";
/** Said when the Sagax app on their computer is from before it could open a
 * port of that computer for its own person: it refuses every such call. */
export const PERSONAL_MCP_LOCAL_OUTDATED_REFUSAL = "That address is on your own computer, and the Sagax app there is too old to reach it: update Sagax on that computer.";

/** Which refusal this is, as a code a screen words in its own language: the
 * capabilities row and the My connections row say *why* an address is out, so
 * an address on their network that is off, with no path yet, or on their own
 * computer while that computer is away, is never labelled as an address
 * private to this server (different facts, different things for the person to
 * do). */
export type PersonalMcpRefusalReason = "private_address" | "tailnet_off" | "route_not_ready" | PersonalMcpComputerRefusal;
/** Why a port on the person's own computer is out of their turns: their
 * computer is not connected (`computer_off`), its option "Route traffic through
 * this computer" is off (`computer_network_off`), or the app on it is from
 * before it could open such a port (`computer_outdated`). */
export type PersonalMcpComputerRefusal = "computer_off" | "computer_network_off" | "computer_outdated";
/** Why a turn left one of the person's own servers out: a refusal of the address
 * check, `computer_only` (an address on their own computer, in a turn that
 * does not work on that computer) or `computer_engine` (an address on their own
 * computer, for an engine that cannot reach that computer: no `ownComputerMcp`).
 * Said once in the turn's MCP section. */
export type PersonalMcpLeftOutReason = PersonalMcpRefusalReason | "computer_only" | "computer_engine";

export interface PersonalMcpRefusal {
  /** the sentence for the person who saved or mounted the address */
  message: string;
  /** the same fact as a code, for a row that has its own words; null when
   * none of the reasons fits (an address that does not resolve at all) */
  reason: PersonalMcpRefusalReason | null;
}

function refusal(message: string, reason: PersonalMcpRefusalReason | null): PersonalMcpRefusal {
  return { message, reason };
}

/** The answer for a destination that belongs to that person's own network:
 * theirs when their node is on it, and mounted only when this launch can dial
 * it for them. `dialable` is asked by a mount and left out when a person saves
 * an address, so saving is never held back by a path that is not up yet. */
function tailnetAnswer(tailnet: boolean | undefined, dialable: boolean | undefined): PersonalMcpRefusal | null {
  if (!tailnet) return refusal(PERSONAL_MCP_TAILNET_REFUSAL, "tailnet_off");
  return dialable === false ? refusal(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, "route_not_ready") : null;
}

/** The answer for a port on that person's own computer: theirs to use while
 * their computer is connected to this server, routes traffic for their bots and
 * runs an app that opens such a port, and saved-but-unmounted at any other
 * moment, with the reason. `ownComputer` is read per person from their own
 * desktop tunnel and their own option
 * (server/index-leaves/personalOwnComputer.ts), so one person's computer is
 * never another person's route. */
const OWN_COMPUTER_REFUSAL: Record<PersonalMcpComputerRefusal, string> = {
  computer_off: PERSONAL_MCP_LOCAL_REFUSAL,
  computer_network_off: PERSONAL_MCP_LOCAL_NETWORK_REFUSAL,
  computer_outdated: PERSONAL_MCP_LOCAL_OUTDATED_REFUSAL,
};
function ownComputerAnswer(ownComputer: boolean | PersonalMcpComputerRefusal | undefined): PersonalMcpRefusal | null {
  if (ownComputer === true) return null;
  const reason = ownComputer || "computer_off";
  return refusal(OWN_COMPUTER_REFUSAL[reason], reason);
}

/** What one address check answers: the path a turn takes to the address
 * (`personalMcpRoute`), and why the engine must not connect to it, or null. */
export interface PersonalMcpAddressAnswer {
  route: PersonalMcpRoute;
  refusal: PersonalMcpRefusal | null;
  /** The public address this check let through, for an address the Sagax host
   * dials itself: every connection to that server goes to it, never to a second
   * answer of its name, so a name that answers a private address after the
   * check reaches nothing private (`pinnedFetch`, server/public-fetch.ts). Left
   * out for a refusal, the other routes and a lab. */
  address?: string;
}

export interface PersonalMcpAddressOptions {
  /** a lab or a test: no private rule at all, every address dialled as written */
  allowPrivate?: boolean;
  /** this person's own Tailscale network is up (server/people/personal-tailnet.ts) */
  tailnet?: boolean;
  /** this launch can dial their network for them right now (asked by a mount) */
  dialable?: boolean;
  /** this person's own computer can be asked for one of its ports right now
   * (true), or why not (server/index-leaves/personalOwnComputer.ts) */
  ownComputer?: boolean | PersonalMcpComputerRefusal;
  /** the address is a person's own saved server: `http://` goes only through
   * their node, never from the host in the clear */
  personal?: boolean;
  lookup?: (hostname: string) => Promise<LookupAddress[]>;
}

/** The one address check of a person's own MCP server, and of every caller that
 * asks whether the Sagax host may connect to an address (a plugin's own server,
 * a public fetch): the route it takes, and the refusal, with the reason that
 * fact carries.
 *
 * The route is `personalMcpRoute`, read from the TEXT of the address: the
 * exception for a person's own network is granted only to an address written
 * as theirs (a tailnet range, or a MagicDNS name while their node is up), and
 * then their node dials it, never the host. Without their node such an address
 * is refused, which is what keeps one person's network out of another
 * person's turns; the reason says it was their network that was not up, not an
 * address private to this server. `dialable` is the second half of a mount's
 * answer: whether this launch can reach that network for them right now
 * (server/index-leaves/personalHostRefusalCached.ts). A loopback address
 * written as such is their own computer, reached through their own desktop
 * tunnel while it can be asked (`ownComputer`), and refused with the reason
 * otherwise (`computer_off`, `computer_network_off`, `computer_outdated`).
 *
 * Every other address is dialled by the host, so whatever its DNS answers must
 * be public: an ordinary name whose DNS answers with a tailnet address, a
 * loopback, a LAN, a link-local or a reserved one is refused as a private
 * address, node or no node. A MagicDNS name with no node of theirs, or on a
 * launch with no path into their network, is such an address, as before this
 * rule (a Tailscale Funnel is public); when it does not pass, the reason says
 * what is missing: their network, or the path into it. */
export async function personalMcpAddressAnswer(url: string, options: PersonalMcpAddressOptions = {}): Promise<PersonalMcpAddressAnswer> {
  if (options.allowPrivate) return { route: "host", refusal: null };
  const route = personalMcpRoute(url, { tailnet: options.tailnet === true, dialable: options.dialable });
  const hostname = urlHost(url);
  if (!hostname) return { route, refusal: refusal("That address is not valid.", null) };
  if (route === "tailnet") return { route, refusal: tailnetAnswer(options.tailnet, options.dialable) };
  // their own computer is an answer for a person's own server only: for any other
  // caller (a plugin's own server, a public fetch) loopback is this host's own
  if (route === "computer") return { route, refusal: options.personal ? ownComputerAnswer(options.ownComputer) : refusal(PRIVATE_ADDRESS_REFUSAL, "private_address") };
  // From here the Sagax host dials it itself.
  const named = isTailnetHostname(hostname);
  // Their node is up and this launch has no path into their network: the name
  // is judged as the public address it may be (a Funnel), and when it is not
  // one, what is missing is the path, not their network.
  const notTheirs = !named ? null : options.tailnet ? refusal(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, "route_not_ready") : refusal(PERSONAL_MCP_TAILNET_REFUSAL, "tailnet_off");
  // a saved `http://` address goes only through their node (urlError)
  if (named && options.personal && new URL(url).protocol !== "https:") return { route, refusal: notTheirs };
  let addresses: string[];
  if (isIP(hostname)) addresses = [hostname];
  else {
    try {
      addresses = (await (options.lookup ?? ((name) => dnsLookup(name, { all: true, verbatim: true })))(hostname)).map((entry) => entry.address);
    } catch {
      return { route, refusal: notTheirs ?? refusal(`The name ${hostname} could not be resolved from the server.`, null) };
    }
  }
  if (addresses.length && addresses.every((address) => isPublicDomainAddress(address))) return { route, refusal: null, address: addresses[0] };
  return { route, refusal: notTheirs ?? refusal(PRIVATE_ADDRESS_REFUSAL, "private_address") };
}

/** The refusal of `personalMcpAddressAnswer`, without the route. */
export async function personalMcpHostRefusalDetail(url: string, options: PersonalMcpAddressOptions = {}): Promise<PersonalMcpRefusal | null> {
  return (await personalMcpAddressAnswer(url, options)).refusal;
}

/** The sentence to say, without the code: for a caller who only shows or
 * throws what the rule already words (the add path, a plugin's own server). */
export async function personalMcpHostRefusal(url: string, options: PersonalMcpAddressOptions = {}): Promise<string | null> {
  return (await personalMcpHostRefusalDetail(url, options))?.message ?? null;
}

/** What is wrong with a saved address's text, with the code a screen words in
 * its own language (`https_required` for the scheme rule), or null. */
function urlError(value: string, allowPrivate = false): { message: string; code: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { message: "Use a full address, like https://example.com/mcp.", code: "invalid_url" };
  }
  // A tailnet address already travels inside WireGuard, and a loopback port is
  // only ever dialled on the person's own computer, inside their own tunnel:
  // `http://` is fine on both paths. Everywhere else a personal server goes
  // over https, because the Sagax host would send it in the clear.
  const httpAllowed = allowPrivate || urlOnTailnet(value) || urlOnOwnComputer(value);
  if (parsed.protocol !== "https:" && !(httpAllowed && parsed.protocol === "http:")) {
    return { message: "A personal MCP server must use https://, or http:// on your own computer or your Tailscale network.", code: "https_required" };
  }
  // A server on their own computer is reached under the name their desktop
  // tunnel answers, which no certificate names: https cannot work there, so it
  // is said here rather than saved to fail at every call.
  if (!allowPrivate && urlOnOwnComputer(value) && parsed.protocol !== "http:") {
    return { message: "A server on your own computer is reached with http://: https:// cannot work there.", code: "https_on_computer" };
  }
  if (parsed.username || parsed.password) return { message: "Put credentials in the token, not in the address.", code: "invalid_url" };
  return null;
}

/** Whether this saved address lives on a tailnet: shown to the person as the
 * path their server takes, and read by the add form and the mount to ask the
 * right question about it. */
export function personalMcpOnTailnet(url: string): boolean {
  return urlOnTailnet(url);
}

/** Whether this saved address is a port on the person's own computer: shown to
 * them as the path their server takes, and read by the add form, the mount and
 * the capabilities list to ask the right question about it. */
export function personalMcpOwnComputer(url: string): boolean {
  return urlOnOwnComputer(url);
}

/** A new personal server from the person's form. */
export const personalMcpInputSchema = z.union([
  z.object({
    name: z.string(),
    callTimeoutMinutes: z.number().int().min(1).max(60).optional(),
    url: z.string().trim().min(1).max(2_048),
    redirectUri: returnAddressSchema.optional(),
    type: z.enum(["http", "sse"]).optional(),
    auth: z.enum(PERSONAL_MCP_AUTH).optional(),
    headerName: z.string().trim().max(128).optional(),
    token: z.string().trim().max(16_384).optional(),
  }).strict(),
  z.object({
    name: z.string(),
    callTimeoutMinutes: z.number().int().min(1).max(60).optional(),
    command: z.string().trim().min(1).max(1_024),
    args: z.array(z.string().max(4_096)).max(64).optional(),
    env: z.record(z.string(), z.string().max(16_384)).optional(),
    runsIn: z.literal("environment").optional(),
  }).strict(),
]);
export type PersonalMcpInput = z.infer<typeof personalMcpInputSchema>;

/** 2026-10-28: an add_mcp_server call (agents-catalog.ts) as the person's
 * own server (Settings > Connections), never the server's shared list. A
 * remote URL with no header, one header (its token), or OAuth with dynamic
 * sign-in; or a command, which runs in the person's own environment. Pure:
 * parsePersonalMcpInput still validates what this returns. A string says
 * why it cannot be one. */
export function personalMcpInputFromAgent(body: unknown): PersonalMcpInput | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Send name with a url or a command.";
  const value = body as Record<string, unknown>;
  const name = typeof value.name === "string" ? value.name : "";
  if (typeof value.url === "string" && value.command === undefined) {
    const headers = value.headers && typeof value.headers === "object" && !Array.isArray(value.headers)
      ? Object.entries(value.headers as Record<string, unknown>) : [];
    if (headers.length > 1) return "Your own servers take one header (a token). Add this one in Settings > Connections, where you can name its header.";
    if (headers.some(([, header]) => typeof header !== "string")) return "Header values must be text.";
    const oauth = value.oauth && typeof value.oauth === "object" ? value.oauth as Record<string, unknown> : undefined;
    if (oauth && (oauth.clientId !== undefined || oauth.clientSecret !== undefined)) {
      return "Your own servers sign in without a pre-registered app. Add this one without oauth, then sign in from Settings > Connections.";
    }
    const type = value.type === "sse" ? "sse" as const : value.type === undefined || value.type === "http" ? "http" as const : null;
    if (!type) return "type is http or sse.";
    if (oauth) return { name, url: value.url, type, auth: "oauth" };
    const [header] = headers;
    return header
      ? { name, url: value.url, type, auth: "token", headerName: header[0], token: String(header[1]) }
      : { name, url: value.url, type, auth: "none" };
  }
  if (typeof value.command === "string" && value.url === undefined) {
    const args = Array.isArray(value.args) && value.args.every((arg) => typeof arg === "string") ? value.args as string[] : value.args === undefined ? [] : null;
    if (!args) return "args is a list of text values.";
    const env = value.env && typeof value.env === "object" && !Array.isArray(value.env) ? value.env as Record<string, string> : value.env === undefined ? {} : null;
    if (!env) return "env maps names to text values.";
    return { name, command: value.command, args, env, runsIn: "environment" };
  }
  return "Send a remote url or a local command, not both.";
}

/** Validate one new personal server, or say why not. */
export function parsePersonalMcpInput(input: unknown, now = Date.now(), allowPrivate = false): { name: string; server: PersonalMcpServer } {
  const parsed = personalMcpInputSchema.safeParse(input);
  if (!parsed.success) throw new PersonConnectionsError("Send { name, url, auth } for a remote server or { name, command, args } for a command.", "invalid_server");
  const value = parsed.data;
  const wait = value.callTimeoutMinutes ? { callTimeoutMinutes: value.callTimeoutMinutes } : {};
  const nameError = mcpServerNameError(value.name);
  if (nameError) throw new PersonConnectionsError(nameError, "invalid_name");
  if ("url" in value) {
    const bad = urlError(value.url, allowPrivate);
    if (bad) throw new PersonConnectionsError(bad.message, bad.code);
    const auth = value.auth ?? (value.token ? "token" : "none");
    const headerName = value.headerName || undefined;
    if (headerName && !HEADER_NAME.test(headerName)) throw new PersonConnectionsError(`Header “${headerName}” is not a valid header name.`, "invalid_header");
    if (auth === "token" && !value.token) throw new PersonConnectionsError("Paste the token this server expects.", "token_required");
    if (value.token && /[\r\n]/.test(value.token)) throw new PersonConnectionsError("The token must be a single line.", "invalid_token");
    return {
      name: value.name,
      server: {
        ...wait,
        ...(auth === "oauth" && value.redirectUri ? { redirectUri: value.redirectUri } : {}),
        kind: "remote", type: value.type ?? "http", url: value.url, auth,
        ...(auth === "token" && headerName ? { headerName } : {}),
        ...(auth === "token" ? { token: value.token } : {}),
        enabled: true, addedAt: now,
      },
    };
  }
  const env = value.env ?? {};
  if (Object.keys(env).length > 64) throw new PersonConnectionsError("Use at most 64 environment variables.", "invalid_env");
  for (const [key, val] of Object.entries(env)) {
    if (!ENV_NAME.test(key)) throw new PersonConnectionsError(`Environment variable “${key}” is not valid.`, "invalid_env");
    if (isReservedMcpEnvEntry(key, String(val))) throw new PersonConnectionsError(`Environment variable “${key}” is reserved by Sagax.`, "invalid_env");
  }
  return { name: value.name, server: { ...wait, kind: "stdio", command: value.command, args: value.args ?? [], env, runsIn: "environment", enabled: true, addedAt: now } };
}

export function listingOf(name: string, server: PersonalMcpServer): PersonalMcpListing {
  const wait = server.callTimeoutMinutes ? { callTimeoutMinutes: server.callTimeoutMinutes } : {};
  if (server.kind === "stdio") {
    return { ...wait, name, kind: "stdio", command: server.command, args: server.args, envKeys: Object.keys(server.env).sort(), runsIn: "environment", enabled: server.enabled, addedAt: server.addedAt };
  }
  return {
    ...wait,
    ...(server.redirectUri ? { redirectUri: server.redirectUri } : {}),
    name, kind: "remote", type: server.type, url: server.url, domain: new URL(server.url).hostname,
    tailnet: urlOnTailnet(server.url), ownComputer: urlOnOwnComputer(server.url), auth: server.auth,
    ...(server.headerName ? { headerName: server.headerName } : {}),
    tokenConfigured: Boolean(server.token), enabled: server.enabled, addedAt: server.addedAt,
  };
}

/** The header a remote personal server is sent for a token or a GitHub
 * connection. OAuth headers come from the person's sign-in manager. */
export function personalAuthHeaders(server: PersonalRemoteMcpServer, github: GithubConnection | undefined): Record<string, string> | null {
  if (server.auth === "none" || server.auth === "oauth") return {};
  if (server.auth === "github") return github ? { Authorization: `Bearer ${github.token}` } : null;
  if (!server.token) return null;
  const header = server.headerName ?? "Authorization";
  return { [header]: header.toLowerCase() === "authorization" && !/^\w+\s/.test(server.token) ? `Bearer ${server.token}` : server.token };
}

/** One encrypted file per person. Read through a small cache; a file that
 * cannot be decrypted is never overwritten with an empty one. */
export class PersonConnections {
  private readonly vault?: Pick<CredentialVault, "create" | "reveal"> & Partial<Pick<CredentialVault, "removeMcpKey" | "mcpKeyIds">>;
  private readonly dataDir: string;
  private readonly keySource: () => VaultKeySource;
  private readonly cache = new Map<string, PersonCapabilitiesDocument>();

  constructor(dataDir: string, keySource: () => VaultKeySource, vault?: Pick<CredentialVault, "create" | "reveal"> & Partial<Pick<CredentialVault, "removeMcpKey" | "mcpKeyIds">>) {
    this.vault = vault;
    this.dataDir = dataDir;
    this.keySource = keySource;
  }

  private file(principalId: string): string {
    return join(principalDir(this.dataDir, principalId), FILE);
  }

  private key(): Buffer {
    const source = this.keySource();
    if (source.kind === "unavailable") throw new PersonConnectionsError(source.reason, "store_unavailable", 503);
    return source.key;
  }

  read(principalId: string): PersonCapabilitiesDocument {
    const cached = this.cache.get(principalId);
    if (cached) return structuredClone(cached);
    const file = this.file(principalId);
    let raw: string;
    let legacy = false;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new PersonConnectionsError("Your capabilities could not be read.", "store_unavailable", 503);
      try {
        raw = readFileSync(join(principalDir(this.dataDir, principalId), LEGACY_FILE), "utf8");
        legacy = true;
      } catch (oldError) {
        if ((oldError as NodeJS.ErrnoException).code === "ENOENT") {
          // #4456: a person with no saved connections is read many times a
          // turn: kept like a saved document, until this store writes one
          const empty = emptyDocument();
          this.cache.set(principalId, empty);
          return structuredClone(empty);
        }
        throw new PersonConnectionsError("Your saved connections could not be read.", "store_unavailable", 503);
      }
    }
    try {
      const envelope = JSON.parse(raw) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
      if (envelope.v !== 1 || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.data !== "string") throw new Error("format");
      const key = this.key();
      const open = (aad: Buffer): string => {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv as string, "base64"));
        decipher.setAAD(aad);
        decipher.setAuthTag(Buffer.from(envelope.tag as string, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(envelope.data as string, "base64")), decipher.final()]).toString("utf8");
      };
      let plain: string;
      try {
        plain = open(legacy ? LEGACY_AAD : AAD);
      } catch (sealed) {
        // #4155: the store move of a newer version's first start
        // (capabilities-store-migration.ts) copied connections.enc's sealed
        // bytes as capabilities.enc, which then never opened under this file's
        // AAD: the person's GitHub account and servers looked gone. Those bytes
        // are the legacy document; they open as one and are sealed again below.
        // This also opens any capabilities.enc sealed with the legacy AAD by
        // other means: same key, same person's folder, so the same document.
        if (legacy) throw sealed;
        plain = open(LEGACY_AAD);
        legacy = true;
      }
      const document = legacy
        ? (() => {
          const old = legacyDocumentSchema.parse(JSON.parse(plain));
          return { ...emptyDocument(), mcpServers: old.mcpServers, ...(old.github ? { github: old.github } : {}) };
        })()
        : documentSchema.parse(JSON.parse(plain));
      // First successful legacy read writes the new store atomically. Keep
      // the original for recovery; the new file always takes precedence.
      if (legacy) this.write(principalId, document);
      this.sealKeys(principalId, document);
      this.cache.set(principalId, document);
      return structuredClone(document);
    } catch (error) {
      if (error instanceof PersonConnectionsError) throw error;
      throw new PersonConnectionsError("Your saved connections could not be decrypted on this launch.", "store_unavailable", 503, true);
    }
  }

  /** #8623: secrets saved in clear by an earlier version move to this
   * person's own vault, where only their turns read them. Run again, it
   * finds only pointers. A failure leaves the document as it was read. */
  private sealKeys(principalId: string, document: PersonCapabilitiesDocument): void {
    if (!this.vault) return;
    const clear = document.mcpServers;
    let sealed = clear;
    try {
      sealed = storeMcpKeys(clear, this.vault, principalId, undefined, "personal");
      if (sealed !== clear) {
        document.mcpServers = sealed;
        this.write(principalId, document);
      }
    } catch {
      document.mcpServers = clear;
      forgetMcpKeys(this.vault, principalId, [...mcpKeyPointers(sealed)].filter((pointer) => !mcpKeyPointers(clear).has(pointer)));
      console.warn("[mcp-keys] the keys of a person's own MCP servers could not be moved to the credential vault; they stay where they were until the next start");
    }
    // an item whose removal failed on an earlier run goes now
    forgetOrphanMcpKeys(this.vault, principalId, "personal", document.mcpServers);
  }

  private write(principalId: string, document: PersonCapabilitiesDocument): void {
    const parsed = documentSchema.parse(document);
    const file = this.file(principalId);
    // Keep even an empty document: deleting it would resurrect an older
    // connections.enc at the next read after the person removed everything.
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(AAD);
    const data = Buffer.concat([cipher.update(JSON.stringify(parsed), "utf8"), cipher.final()]);
    mkdirSync(principalDir(this.dataDir, principalId), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") }), { mode: 0o600 });
    this.cache.set(principalId, parsed);
  }

  // ── MCP servers ────────────────────────────────────────────────────────

  servers(principalId: string): Record<string, PersonalMcpServer> {
    return this.read(principalId).mcpServers;
  }

  runtimeServer(principalId: string, name: string, stored = this.servers(principalId)[name]): PersonalMcpServer | undefined {
    const vault = this.vault;
    if (!vault || !stored) return stored;
    const read = (id: string) => readMcpKey(vault, principalId, id);
    if (stored.kind === "stdio") return resolveMcpServerKeys(name, stored, read);
    if (!stored.token) return stored;
    const { token } = resolveVaultKeyValues({ token: stored.token }, read, name).values;
    return { ...stored, token };
  }

  list(principalId: string): PersonalMcpListing[] {
    return Object.entries(this.servers(principalId)).map(([name, server]) => listingOf(name, server)).sort((a, b) => a.name.localeCompare(b.name));
  }

  add(principalId: string, name: string, server: PersonalMcpServer): void {
    const document = this.read(principalId);
    if (Object.hasOwn(document.mcpServers, name)) throw new PersonConnectionsError("You already have a server with that name.", "name_taken", 409);
    if (Object.keys(document.mcpServers).length >= MAX_PERSONAL_MCP_SERVERS) throw new PersonConnectionsError(`You can add at most ${MAX_PERSONAL_MCP_SERVERS} servers.`, "too_many", 400);
    const stored = this.vault ? storeMcpKeys({ [name]: server }, this.vault, principalId, undefined, "personal")[name] : server;
    document.mcpServers[name] = stored;
    try {
      this.write(principalId, document);
    } catch (error) {
      // not saved: the items made for this server go
      if (this.vault) forgetMcpKeys(this.vault, principalId, [...mcpKeyPointers(stored)].filter((pointer) => !mcpKeyPointers(server).has(pointer)));
      throw error;
    }
  }

  clearRedirect(principalId: string, name: string): boolean {
    const document = this.read(principalId);
    const server = document.mcpServers[name];
    if (server?.kind !== "remote") return false;
    delete server.redirectUri;
    this.write(principalId, document);
    return true;
  }

  setEnabled(principalId: string, name: string, enabled: boolean): void {
    const document = this.read(principalId);
    const server = document.mcpServers[name];
    if (!server) throw new PersonConnectionsError("No server with that name.", "not_found", 404);
    document.mcpServers[name] = { ...server, enabled };
    this.write(principalId, document);
  }

  /** `keepKeys`: an Edit removes then adds the server again with the kept
   * pointers; it calls forgetUnusedKeys once the new one is saved. */
  remove(principalId: string, name: string, options: { keepKeys?: boolean } = {}): boolean {
    const document = this.read(principalId);
    if (!Object.hasOwn(document.mcpServers, name)) return false;
    const removed = document.mcpServers[name];
    delete document.mcpServers[name];
    this.write(principalId, document);
    if (!options.keepKeys) this.forgetUnusedKeys(principalId, removed);
    return true;
  }

  /** #8623: the vault items that saving `removed` created and that none of
   * the person's servers uses any more go; one the person made stays. */
  forgetUnusedKeys(principalId: string, removed: unknown): void {
    if (this.vault) forgetUnusedMcpKeys(this.vault, principalId, removed, this.read(principalId).mcpServers);
  }

  // ── GitHub ─────────────────────────────────────────────────────────────

  github(principalId: string): GithubConnection | undefined {
    return this.read(principalId).github;
  }

  /** The connection, or why the saved one could not be read on this launch
   * (#4155): the status says it, never a plain "not connected". */
  readGithub(principalId: string): { connection?: GithubConnection; unreadable?: GithubUnreadable } {
    try {
      return { connection: this.github(principalId) };
    } catch (error) {
      return { unreadable: error instanceof PersonConnectionsError && error.sealed ? "sealed" : "key" };
    }
  }

  /** Connecting GitHub over a store that does not open with this launch's
   * key (#4155): that file is kept beside as capabilities.enc.unreadable-<ms>
   * (it opens again if its key comes back) and the person starts a new store
   * holding the new account. Without a key nothing is set aside or saved. */
  setGithub(principalId: string, connection: GithubConnection | undefined): void {
    let document: PersonCapabilitiesDocument;
    try {
      document = this.read(principalId);
    } catch (error) {
      if (!connection || !(error instanceof PersonConnectionsError) || !error.sealed) throw error;
      const file = this.file(principalId);
      try {
        renameSync(file, `${file}.unreadable-${Date.now()}`);
      } catch (moved) {
        // Only connections.enc was there: it stays, the new file wins over it.
        if ((moved as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      this.cache.delete(principalId);
      document = emptyDocument();
    }
    if (connection) document.github = connection;
    else delete document.github;
    this.write(principalId, document);
  }

  pluginState(principalId: string): CapabilityPluginState {
    return this.read(principalId).plugins;
  }

  setPluginState(principalId: string, state: CapabilityPluginState): void {
    const document = this.read(principalId);
    document.plugins = capabilityPluginStateSchema.parse(state);
    this.write(principalId, document);
  }

  pluginValues(principalId: string): CapabilityPluginValues {
    return this.read(principalId).pluginValues;
  }

  setPluginValues(principalId: string, values: CapabilityPluginValues): void {
    const document = this.read(principalId);
    document.pluginValues = capabilityPluginValuesSchema.parse(values);
    this.write(principalId, document);
  }

  assignedSkills(principalId: string): string[] {
    return this.read(principalId).assignedSkills;
  }

  setAssignedSkills(principalId: string, names: readonly string[]): void {
    const document = this.read(principalId);
    document.assignedSkills = [...new Set(names)].sort();
    this.write(principalId, document);
  }

  // ── the organization's offered capabilities (lot 4) ───────────────────

  /** The offered declarations this person turned on or off, by id. */
  orgCapabilityChoices(principalId: string): Record<string, boolean> {
    return { ...this.read(principalId).orgCapabilities };
  }

  /** Turn one offered declaration on or off for this person (all their
   * bots). Only their own state: never another person's, never global. */
  setOrgCapability(principalId: string, id: string, enabled: boolean): void {
    const document = this.read(principalId);
    document.orgCapabilities = { ...document.orgCapabilities, [id]: enabled };
    this.write(principalId, document);
  }
}

/** Existing connection routes keep their class name while reading the one
 * personal capabilities store. */
export { PersonConnections as PersonCapabilities };
