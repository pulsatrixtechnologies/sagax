// Why a pooled engine process could not be reused for the next turn
// (docs/voice-mode-xai.md, "Latency"). A relaunch costs the engine's whole
// cold start (process boot, every MCP server reconnected, the session read
// back), which on a call is the largest share of the pause before the bot
// answers. The driver compares the spawn contract of the live process with
// the next turn's and logs the names of the fields that differ, never their
// values (a contract carries tokens and keys).
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic, writeFileAtomicIfChanged } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";

/** The dotted paths of the leaves that differ between two contracts, at
 * most `limit` of them. Values are never returned. */
export function contractChanges(before: unknown, after: unknown, limit = 8, path = ""): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, at: string) => {
    if (out.length >= limit) return;
    if (a === b) return;
    const objects = a !== null && b !== null && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b);
    if (!objects) {
      out.push(at || "(root)");
      return;
    }
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    for (const key of keys) walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], at ? `${at}.${key}` : key);
  };
  walk(before, after, path);
  return out;
}

/** Levels a running Claude process takes (apply_flag_settings). Any other
 * one is a launch of its own. */
const LIVE_EFFORTS: ReadonlySet<string> = new Set(["low", "medium", "high", "xhigh"]);

/** What a live process is told so that it can take the next turn: `model`
 * when that changes, `effort` when that does (null: back to the model's own
 * level). */
export interface LiveChange {
  model?: string;
  effort?: string | null;
}

/** The change a live process takes without a relaunch, when the model (the
 * `model` field and the value after `--model`) and the effort (`--effort` and
 * its value) are all that differ between the two contracts. Null for any
 * other difference, for none, and when a changed model has no name. */
export function liveChange(live: unknown, next: unknown): LiveChange | null {
  type Launch = { args?: unknown; model?: unknown };
  const before = live as Launch | null | undefined;
  const after = next as Launch | null | undefined;
  if (!before || !after || !Array.isArray(before.args) || !Array.isArray(after.args)) return null;
  const named = typeof before.model === "string" && typeof after.model === "string" && after.model !== "";
  const effortOf = (args: unknown[]) => (args.includes("--effort") ? String(args[args.indexOf("--effort") + 1]) : null);
  const rest = (launch: Launch) => {
    const args = [...(launch.args as unknown[])];
    const at = args.indexOf("--effort");
    if (at >= 0) args.splice(at, 2);
    if (named && args.includes("--model")) args[args.indexOf("--model") + 1] = "";
    return { ...launch, args, ...(named ? { model: "" } : {}) };
  };
  if (contractChanges(rest(before), rest(after), 1).length) return null;
  const change: LiveChange = {};
  if (before.model !== after.model) change.model = after.model as string;
  const effort = effortOf(after.args);
  if (effortOf(before.args) !== effort) {
    if (effort !== null && !LIVE_EFFORTS.has(effort)) return null;
    change.effort = effort;
  }
  return Object.keys(change).length ? change : null;
}

/** Environment entries of an MCP server that hold a per-turn credential:
 * they are handed to a long-lived process through a file the harness
 * rewrites each turn instead (see `withoutTurnTokens`). */
export const TURN_TOKEN_ENV = ["SAGAX_COMMS_TOKEN", "SAGAX_TURN_DEPTH"] as const;

/** Agents switches a reused process may keep from its launch when the turn
 * needs no more than it has (2026-10-19 perf parity): a teammate's reply
 * that resumes a person's turn (depth 1, no route_message, no own threads)
 * runs in the process the person's turn launched; the server refuses what
 * this turn may not do whatever the tool list shows. A turn that needs a
 * switch the live process lacks still gets a fresh one. */
export const TURN_SWITCH_ENV = ["SAGAX_ROUTE_MESSAGES", "SAGAX_OWN_THREAD_CREATION", "SAGAX_SINGLE_STREAM", "SAGAX_PROACTIVE_ASK"] as const;

/** D-20261210-015: per-turn agents switches that only take tools away,
 * masked in the Claude spawn contract like TURN_SWITCH_ENV (withoutTurnTokens
 * with coveredSwitches). A card reply, a routine step or a teammate's turn
 * turned select_computer off (and a teammate's turn skill_manage), which
 * relaunched the engine with another tool list and re-wrote the whole
 * conversation into the provider's cache; the claim tools, the Grok bridge
 * and the phone tools follow what is connected at that moment. A process
 * launched with a tool keeps serving a turn without it, whose route refuses
 * the call. Each of those routes re-checks the turn, except select_computer's
 * host pick and its machine-by-name pick, which do not: a card answer or a
 * teammate's turn served by a reused process can still make them. Those picks
 * stay within the speaking person's own hosts, and the surface switch still
 * refuses (403). A turn that needs a tool the process lacks still relaunches
 * (switchesCover). SAGAX_PHONE_TOOLS is a list: each
 * of its tools is a switch of its own. Not here: SAGAX_VOICE_CALL and
 * SAGAX_GROUP_TURN also ADD and rename tools, so a process of one kind can
 * never serve the other. */
export const COVERED_SWITCH_ENV = ["SAGAX_SELECT_COMPUTER", "SAGAX_SKILL_AUTHORING_ENABLED", "SAGAX_CLAIMS", "SAGAX_GROK_BRIDGE"] as const;
export const PHONE_TOOLS_ENV = "SAGAX_PHONE_TOOLS";

/** A switch the agents server turns OFF for a teammate's turn one hop away
 * (SAGAX_PEER_HOP=1, #1443): the peer tools are left out of its list. A
 * process launched for a person's turn lists them and may serve a teammate's
 * reply, since the routes refuse a second hop whatever the list shows; a
 * process launched without them never serves a person's turn. */
export const PEER_TOOLS_SWITCH = "SAGAX_PEER_TOOLS";

/** The agents server's own env: inside the tool gate's upstream when the
 * gate wraps it (SAGAX_GATE_UPSTREAM, or a private SAGAX_GATE_CONFIG_*). */
export function agentsEnvOf(servers: Record<string, unknown>): Record<string, unknown> {
  const env = (servers.agents as { env?: Record<string, unknown> } | null | undefined)?.env ?? {};
  const gate = gateEnvOf(env);
  if (!gate) return env;
  const upstream = parseJson(gate.SAGAX_GATE_UPSTREAM);
  const inner = upstream && typeof upstream === "object" ? (upstream as { env?: unknown }).env : undefined;
  return inner && typeof inner === "object" ? inner as Record<string, unknown> : {};
}

/** The switches one turn needs, from its agents server's env. */
export function turnSwitches(servers: Record<string, unknown>): Record<string, boolean> {
  const env = agentsEnvOf(servers);
  const phoneTools = typeof env[PHONE_TOOLS_ENV] === "string" ? (env[PHONE_TOOLS_ENV] as string).split(",").map((tool) => tool.trim()).filter(Boolean) : [];
  return {
    ...Object.fromEntries(TURN_SWITCH_ENV.map((key) => [key, env[key] === "1"])),
    ...("SAGAX_PEER_HOP" in env ? { [PEER_TOOLS_SWITCH]: env.SAGAX_PEER_HOP !== "1" } : {}),
    ...Object.fromEntries(COVERED_SWITCH_ENV.filter((key) => key in env).map((key) => [key, env[key] === "1"])),
    ...Object.fromEntries(phoneTools.map((tool) => [`${PHONE_TOOLS_ENV}:${tool}`, true])),
  };
}

/** A live process launched with `live` switches can run a turn needing `want`. */
export function switchesCover(live: Record<string, boolean> | undefined, want: Record<string, boolean>): boolean {
  return Object.entries(want).every(([key, on]) => !on || live?.[key] === true);
}

/** The turn capability of the Perspicax main bridge
 * (server/perspicax-mcp-bridge.ts). It is minted per turn; the Perspicax
 * tokens themselves never leave the harness. */
export const PERSPICAX_TOKEN_ENV = "SAGAX_PERSPICAX_TOKEN";

/** The turn capability of a person's own MCP server (or their server
 * environment / computer) relayed through user-sandbox-proxy.ts. Minted
 * per turn; the proxy re-reads it from a file when one is named. */
export const SANDBOX_TOKEN_ENV = "SAGAX_SANDBOX_TOKEN";
export const SANDBOX_TOKEN_FILE_ENV = "SAGAX_SANDBOX_TOKEN_FILE";

/** The MCP servers of a contract with each per-turn token's value masked:
 * two turns of one call then make the same contract. */
export function withoutTurnTokens(servers: Record<string, unknown>, options: { coveredSwitches?: boolean } = {}): Record<string, unknown> {
  const out: Record<string, unknown> = { ...servers };
  // A Perspicax bridge reads its turn capability from a file the harness
  // rewrites each turn (warmPerspicaxEnv): a pre-warmed process is then the
  // same process the next turn needs. Without the file, the value stays.
  // A relayed stdio server (and the person's environment / computer
  // proxies) do the same with SAGAX_SANDBOX_TOKEN: without the mask, every
  // turn's capability relaunched the engine (#5976, same kind as #1485).
  for (const [name, server] of Object.entries(servers)) {
    const env = (server as { env?: Record<string, unknown> } | null | undefined)?.env;
    if (!env) continue;
    let next = env;
    if (env.SAGAX_PERSPICAX_TOKEN_FILE && PERSPICAX_TOKEN_ENV in env) {
      next = { ...next, [PERSPICAX_TOKEN_ENV]: "(turn token)" };
    }
    if (env[SANDBOX_TOKEN_FILE_ENV] && SANDBOX_TOKEN_ENV in env) {
      next = { ...next, [SANDBOX_TOKEN_ENV]: "(turn token)" };
    }
    const gated = maskGatedTurnTokens(next, options.coveredSwitches === true);
    if (gated) next = gated;
    else if (name === "agents") {
      const agentsMasked = maskAgentsEnv(next, options.coveredSwitches === true);
      if (agentsMasked) next = agentsMasked;
    }
    if (next !== env) out[name] = { ...(server as object), env: next };
  }
  return out;
}

/** Behind the tool gate, per-turn tokens ride inside SAGAX_GATE_UPSTREAM
 * (or a private SAGAX_GATE_CONFIG_*): mask them there the same way, or
 * every turn's capability relaunches the process. */
function maskGatedTurnTokens(env: Record<string, unknown>, coveredSwitches: boolean): Record<string, unknown> | null {
  const gate = gateEnvOf(env);
  if (!gate) return null;
  const upstream = parseJson(gate.SAGAX_GATE_UPSTREAM) as { env?: Record<string, unknown> } | undefined;
  if (!upstream?.env || typeof upstream.env !== "object") return null;
  let inner = upstream.env;
  let changed = false;
  if (inner[SANDBOX_TOKEN_FILE_ENV] && SANDBOX_TOKEN_ENV in inner) {
    inner = { ...inner, [SANDBOX_TOKEN_ENV]: "(turn token)" };
    changed = true;
  }
  if (inner.SAGAX_PERSPICAX_TOKEN_FILE && PERSPICAX_TOKEN_ENV in inner) {
    inner = { ...inner, [PERSPICAX_TOKEN_ENV]: "(turn token)" };
    changed = true;
  }
  const agentsMasked = maskAgentsEnv(inner, coveredSwitches);
  if (agentsMasked) {
    inner = agentsMasked;
    changed = true;
  }
  if (!changed) return null;
  const maskedGate = { ...gate, SAGAX_GATE_UPSTREAM: JSON.stringify({ ...upstream, env: inner }) };
  const configKey = Object.keys(env).find((key) => key.startsWith("SAGAX_GATE_CONFIG_"));
  return configKey ? { ...env, [configKey]: JSON.stringify(maskedGate) } : { ...env, ...maskedGate };
}

/** The agents env with its per-turn values masked, or null when they are not
 * read from files (the values then stay, and a changed one relaunches). */
function maskAgentsEnv(env: Record<string, unknown>, coveredSwitches = false): Record<string, unknown> | null {
  if (!env.SAGAX_COMMS_TOKEN_FILE) return null;
  const masked = { ...env };
  masked.SAGAX_COMMS_TOKEN = "(turn token)";
  if (env.SAGAX_TURN_DEPTH_FILE && "SAGAX_TURN_DEPTH" in masked) masked.SAGAX_TURN_DEPTH = "(turn token)";
  for (const key of TURN_SWITCH_ENV) if (key in masked) masked[key] = "(turn switch)";
  if (coveredSwitches) for (const key of [...COVERED_SWITCH_ENV, PHONE_TOOLS_ENV]) if (key in masked) masked[key] = "(turn switch)";
  // the hop flag is a switch too (PEER_TOOLS_SWITCH, switchesCover)
  if ("SAGAX_PEER_HOP" in masked) masked.SAGAX_PEER_HOP = "(turn switch)";
  return masked;
}

/** The tool gate's own env when it wraps a server, else null. */
function gateEnvOf(env: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof env.SAGAX_GATE_UPSTREAM === "string") return env;
  const configKey = Object.keys(env).find((key) => key.startsWith("SAGAX_GATE_CONFIG_"));
  const config = configKey ? parseJson(env[configKey]) : undefined;
  return config && typeof config === "object" && typeof (config as Record<string, unknown>).SAGAX_GATE_UPSTREAM === "string"
    ? config as Record<string, unknown> : null;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** The turn files a process's agents server (and its relayed mounts) read,
 * to remove with it. A stale capability must never be accepted after the
 * process ends (#5976). */
export function turnFiles(servers: Record<string, unknown>): string[] {
  const env = agentsEnvOf(servers);
  const files: unknown[] = [env.SAGAX_COMMS_TOKEN_FILE, env.SAGAX_TURN_DEPTH_FILE];
  for (const server of Object.values(servers)) {
    const serverEnv = (server as { env?: Record<string, unknown> } | null | undefined)?.env;
    if (!serverEnv) continue;
    files.push(serverEnv.SAGAX_PERSPICAX_TOKEN_FILE, serverEnv[SANDBOX_TOKEN_FILE_ENV]);
    const gate = gateEnvOf(serverEnv);
    if (!gate) continue;
    const upstream = parseJson(gate.SAGAX_GATE_UPSTREAM) as { env?: Record<string, unknown> } | undefined;
    if (upstream?.env && typeof upstream.env === "object") {
      files.push(upstream.env.SAGAX_PERSPICAX_TOKEN_FILE, upstream.env[SANDBOX_TOKEN_FILE_ENV], upstream.env.SAGAX_COMMS_TOKEN_FILE, upstream.env.SAGAX_TURN_DEPTH_FILE);
    }
  }
  return [...new Set(files.filter((file): file is string => typeof file === "string"))];
}

/** Where a warm (call) session's agents proxy reads the current turn's
 * comms token: per thread, 0600, rewritten every turn. Shared by every
 * driver that keeps one engine process through a call (Claude, ACP). */
export function commsTokenFile(threadId: string, botId?: string): string {
  const digest = createHash("sha256").update(`${botId ?? ""}\0${threadId}`).digest("hex").slice(0, 24);
  return join(DATA_DIR, "comms-tokens", `${digest}.token`);
}

/** Write this turn's comms token where the warm process's agents proxy
 * reads it (server/drivers/agents-client.ts commsToken) and return the
 * agents server env that names the file. The launch token stays in the env
 * as the fallback the proxy uses when the file cannot be read. */
export function warmCommsEnv(threadId: string, botId: string | undefined, env: Record<string, string>): Record<string, string> {
  const token = env.SAGAX_COMMS_TOKEN;
  if (!token) return env;
  const tokenPath = commsTokenFile(threadId, botId);
  try {
    mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });
    // The turn's comms depth rides beside the token: the harness checks it
    // against the token's own (a resumed turn is one deeper). Written first,
    // so a token file never pairs with an older depth.
    // Both values live only in this process's memory, so a restart voids
    // the files anyway: no fsync on the send path (#1971), and a depth equal
    // to last turn's is not rewritten. The rename still keeps every read whole.
    if (env.SAGAX_TURN_DEPTH !== undefined) writeFileAtomicIfChanged(`${tokenPath}.depth`, env.SAGAX_TURN_DEPTH, { mode: 0o600, durable: false });
    writeFileAtomic(tokenPath, token, { mode: 0o600, durable: false });
  } catch {
    // A full or read-only disk: the env carries this turn's values, and the
    // contract (withoutTurnTokens) then keeps them, so nothing reuses a
    // process holding an older token.
    return env;
  }
  return env.SAGAX_TURN_DEPTH === undefined
    ? { ...env, SAGAX_COMMS_TOKEN_FILE: tokenPath }
    : { ...env, SAGAX_COMMS_TOKEN_FILE: tokenPath, SAGAX_TURN_DEPTH_FILE: `${tokenPath}.depth` };
}

/** Where the Perspicax bridge of a kept process reads the current turn's
 * capability: beside the thread's comms token, 0600, rewritten every turn. */
export function perspicaxTokenFile(threadId: string, botId: string | undefined): string {
  return `${commsTokenFile(threadId, botId)}.px-main`;
}

/** Write this turn's Perspicax bridge capability where the bridge reads it
 * on every frame (server/perspicax-mcp-bridge.ts) and return the bridge env
 * that names the file. A pre-warmed (or kept) process then serves the next
 * turn as is: the capability alone no longer relaunches it. The launch value
 * stays in the env as the bridge's fallback; on a write failure the env is
 * returned unchanged and the contract keeps the value (a relaunch, never a
 * stale capability). */
export function warmPerspicaxEnv(threadId: string, botId: string | undefined, env: Record<string, string>): Record<string, string> {
  const token = env[PERSPICAX_TOKEN_ENV];
  if (!token) return env;
  const tokenPath = perspicaxTokenFile(threadId, botId);
  try {
    mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });
    writeFileAtomic(tokenPath, token, { mode: 0o600, durable: false });
  } catch {
    return env;
  }
  return { ...env, SAGAX_PERSPICAX_TOKEN_FILE: tokenPath };
}

/** Where a kept process's user-sandbox proxy reads the current turn's
 * capability: beside the thread's comms token, one file per mount name
 * (a turn can hold several relayed servers), 0600, rewritten every turn. */
export function sandboxTokenFile(threadId: string, botId: string | undefined, serverName: string): string {
  const digest = createHash("sha256").update(`${botId ?? ""}\0${threadId}\0${serverName}`).digest("hex").slice(0, 24);
  return join(DATA_DIR, "comms-tokens", `${digest}.sandbox`);
}

/** Write this turn's sandbox / relayed-stdio capability where the proxy
 * reads it on every frame (server/user-sandbox-proxy.ts) and return the
 * env that names the file. A kept engine process then serves the next
 * turn as is: the capability alone no longer relaunches it (#5976). The
 * launch value stays as the proxy's fallback; on a write failure the env
 * is returned unchanged and the contract keeps the value (a relaunch,
 * never a stale capability). Isolation between people stays whole: each
 * process has its own file, and turnFiles removes it when the process
 * ends. */
export function warmSandboxEnv(threadId: string, botId: string | undefined, serverName: string, env: Record<string, string>): Record<string, string> {
  const token = env[SANDBOX_TOKEN_ENV];
  if (!token) return env;
  const tokenPath = sandboxTokenFile(threadId, botId, serverName);
  try {
    mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });
    writeFileAtomic(tokenPath, token, { mode: 0o600, durable: false });
  } catch {
    return env;
  }
  return { ...env, [SANDBOX_TOKEN_FILE_ENV]: tokenPath };
}
