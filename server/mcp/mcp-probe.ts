import { augmentedPath } from "../env-path.ts";
import { maskValues, redactSecretsInText } from "../../shared/redact.ts";
import {
  PROVIDER_CREDENTIAL_ENV,
  stripWorkspaceCredentialEnv,
} from "../config.ts";
import { createStdioFrameReader } from "./stdio-frame-reader.ts";
import { MAX_REMOTE_MCP_BYTES, McpHttpError, McpRpcError, REMOTE_MCP_STARTUP_MS, RemoteMcpClient } from "./mcp-http.ts";
import { discoverMcpAuth } from "./mcp-oauth-discovery.ts";
import { isRemoteMcpServer, type StoredMcpServer, type StoredRemoteMcpServer, type StoredStdioMcpServer } from "./mcp-registry.ts";
import { killCliTree, spawnCli } from "../procs.ts";
import { planToolNames, type ToolNameProblem } from "./mcp-tool-names.ts";
import { sendsCredentials, SIGN_IN_CHECK_TOOL } from "./mcp-sign-in-check.ts";
import { configuredRemoteValues } from "./remote-error-detail.ts";

// Leaf module (no config.ts import) so mcp-oauth stays out of the
// config > engine-api-keys > provider-keys > mcp-oauth > mcp-probe cycle.
export { sendsCredentials, SIGN_IN_CHECK_TOOL };

export interface McpProbeTool {
  name: string;
  description?: string;
}

/** Why a test failed, when the person can act on it: `keys` the server
 * refused the headers it was sent (HTTP 401 or 403 with no sign-in to offer,
 * or an MCP "unauthorized" error); `unreachable` and `timeout` may pass on a
 * second try. */
export type McpProbeFailure = "keys" | "unreachable" | "timeout";

export type McpProbeResult =
  /** `total` is set when the server advertised more tools than `tools` shows. */
  | { ok: true; tools: McpProbeTool[]; total?: number; engineNames?: EngineToolNames }
  /** `auth: "required"`: the server wants a sign-in. Either it refused initialize
   * or tools/list with HTTP 401 and offers OAuth, or it listed tools for a caller
   * with no credentials and refused a tool call with HTTP 401 from behind an
   * RFC 9728 protected-resource document. `status` is the HTTP status of a
   * refused key, never a header value. */
  | { ok: false; error: string; auth?: "required"; reason?: McpProbeFailure; status?: number };

/** Tools an engine registers under another name, or cannot register at all
 * (Grok: a second `__`, a dot, a key over 256). Shown on the server's card so
 * a connector tool is never lost without a word. */
export interface EngineToolNames {
  grok: {
    renamed: Array<{ upstream: string; registered: string; reason: ToolNameProblem }>;
    unregistrable: Array<{ upstream: string; reason: ToolNameProblem }>;
  };
}

/** The Grok naming plan for a whole catalog, or undefined when every tool
 * keeps its name. */
export function engineToolNames(serverName: string | undefined, names: readonly string[]): EngineToolNames | undefined {
  if (!serverName) return undefined;
  const plan = planToolNames(serverName, names);
  if (!plan.renamed.length && !plan.unregistrable.length) return undefined;
  return { grok: { renamed: plan.renamed.slice(0, MAX_TOOLS), unregistrable: plan.unregistrable.slice(0, MAX_TOOLS) } };
}

export const SIGN_IN_REQUIRED = "This server needs you to sign in.";
/** How MCP servers word a refused key in a JSON-RPC error when they answer it
 * with HTTP 200. */
const UNAUTHORIZED = /unauthori[sz]ed|forbidden|not authenticated|authentication (?:failed|required)|invalid (?:api[ _-]?)?(?:key|token|credentials)/i;
const SIGN_IN_CHECK_MS = 5_000;
const DISCOVERY_MS = 5_000;

/** A command that bridges to a big URL server (`npx mcp-remote …`) prints
 * the same 1.2 MB tools list the URL test reads, so it gets the same cap. */
const MAX_STDOUT_BYTES = MAX_REMOTE_MCP_BYTES;
const MAX_TOOLS = 100;
/** A command starts on this computer and answers fast. */
export const STDIO_PROBE_TIMEOUT_MS = 8_000;
/** A URL server answers over the internet, so it gets more room than a
 * command. Whop's 425-tool list measured 1 to 2 s with a real sign-in; what
 * failed it was the old 1 MiB response cap, never the clock. */
export const REMOTE_PROBE_TIMEOUT_MS = REMOTE_MCP_STARTUP_MS;

/** The environment a probed command gets: Sagax's own credentials removed,
 * the server's configured variables added. */
export function probeEnvironment(server: Pick<StoredStdioMcpServer, "env">): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: augmentedPath() };
  stripWorkspaceCredentialEnv(env);
  for (const key of PROVIDER_CREDENTIAL_ENV) delete env[key];
  Object.assign(env, server.env);
  return env;
}

function publicProbeError(kind: "spawn" | "timeout" | "protocol" | "closed" | "cancelled"): string {
  if (kind === "spawn") return "Could not start this command. Check that it is installed and executable.";
  if (kind === "timeout") return "The server did not answer in time.";
  if (kind === "closed") return "The server stopped before the MCP handshake finished.";
  if (kind === "cancelled") return "Connection test was cancelled.";
  return "The command did not return a valid MCP tools list.";
}

function redactConfiguredValues(value: string, secrets: Record<string, string>): string {
  return maskValues(value, Object.values(secrets), "[redacted]");
}

/** The bounded, redacted tool list the renderer may see, and how many tools
 * the server really advertised when that is more than the list shows.
 * `secrets` are the configured values (env or header values) a careless
 * server might echo. */
function publicTools(raw: unknown[], secrets: Record<string, string>, serverName?: string): { tools: McpProbeTool[]; total?: number; engineNames?: EngineToolNames } {
  const named = raw.filter((entry): entry is Record<string, unknown> =>
    !!entry && typeof entry === "object" && typeof (entry as { name?: unknown }).name === "string" && !!(entry as { name: string }).name.trim());
  const tools = named.slice(0, MAX_TOOLS).map((candidate) => ({
    name: redactConfiguredValues(candidate.name as string, secrets).slice(0, 200),
    ...(typeof candidate.description === "string"
      ? { description: redactConfiguredValues(candidate.description, secrets).slice(0, 500) }
      : {}),
  }));
  const engineNames = engineToolNames(serverName, named.map((candidate) => redactConfiguredValues(candidate.name as string, secrets).slice(0, 200)));
  return { tools, ...(named.length > tools.length ? { total: named.length } : {}), ...(engineNames ? { engineNames } : {}) };
}

/** Characters of a server's own words about a refused request that the person reads. */
const REMOTE_DETAIL_CHARS = 240;

/** A server's own words about a refused request, for the person: nothing configured or secret-shaped left in them,
 * hidden before they are put on one line and cut short, so no part of a key survives the cut. */
function publicRemoteDetail(detail: string | undefined, server: StoredRemoteMcpServer): string | undefined {
  if (!detail) return undefined;
  const hidden = redactSecretsInText(maskValues(detail, configuredRemoteValues(server, [server.oauth?.clientSecret]), "[redacted]")).replace(/\s+/g, " ").trim();
  return hidden.length > REMOTE_DETAIL_CHARS ? `${hidden.slice(0, REMOTE_DETAIL_CHARS - 1)}…` : hidden || undefined;
}

/** Which request the server refused with HTTP 401. */
type RefusedAt = "connect" | "call";

/** Whether a 401 asks for a sign-in rather than for keys. `connect`: any OAuth
 * metadata counts (a server that refuses initialize is unusable without a
 * sign-in). `call`: only metadata an RFC 9728 protected-resource document led
 * to, since discovery's origin fallback would flag any host that merely serves
 * openid-configuration. `url` is the server's own address, never the broker's. */
async function asksForSignIn(url: string, refusal: McpHttpError, at: RefusedAt, signal?: AbortSignal): Promise<boolean> {
  const bound = AbortSignal.timeout(DISCOVERY_MS);
  const meta = await discoverMcpAuth(url, refusal.wwwAuthenticate ?? null, {
    signal: signal ? AbortSignal.any([signal, bound]) : bound,
  }).catch(() => null);
  return meta !== null && (at === "connect" || meta.source === "protected-resource");
}

/** A tool the server itself marks read-only and not destructive, and that
 * cannot run without arguments: called with none, so a server that checks
 * arguments before it runs anything runs nothing, and any other at worst
 * does one read (port of upstream). */
export function harmlessListedTool(listed: unknown[]): string | undefined {
  for (const entry of listed) {
    const tool = entry as { name?: unknown; annotations?: { readOnlyHint?: unknown; destructiveHint?: unknown }; inputSchema?: { required?: unknown } } | null;
    if (typeof tool?.name !== "string" || !tool.name || tool.annotations?.readOnlyHint !== true || tool.annotations.destructiveHint === true) continue;
    if (Array.isArray(tool.inputSchema?.required) && tool.inputSchema.required.length > 0) return tool.name;
  }
  return undefined;
}

/** `sign-in`: an HTTP 401 behind a protected-resource document. `answered`:
 * the server replied at the MCP level, without asking who was calling.
 * `unclear`: anything else (another status, a timeout, a network failure). */
async function signInCheck(client: RemoteMcpClient, url: string, name: string, signal: AbortSignal): Promise<"sign-in" | "answered" | "unclear"> {
  try {
    await client.request("tools/call", { name, arguments: {} }, AbortSignal.any([signal, AbortSignal.timeout(SIGN_IN_CHECK_MS)]));
    return "answered";
  } catch (error) {
    if (error instanceof McpRpcError) return "answered";
    return error instanceof McpHttpError && error.kind === "status" && error.status === 401 && await asksForSignIn(url, error, "call", signal) ? "sign-in" : "unclear";
  }
}

/** After a tools/list that carried no credentials: do tool calls need a
 * sign-in? One call of SIGN_IN_CHECK_TOOL through the same client, and when
 * the server answers that without asking who is calling and `tryReadOnly` is
 * set (a person pressed Test), one call of a harmless tool of its own: some
 * servers (Gmail's) answer an unknown name but refuse every real tool with
 * HTTP 401. Only HTTP 401 behind a protected-resource document means yes;
 * any other answer, a timeout or a network failure keeps the verdict
 * Connected. A server that really lists the check's name is never called. */
export async function callsNeedSignIn(
  client: RemoteMcpClient,
  url: string,
  listed: unknown[],
  signal: AbortSignal,
  tryReadOnly = false,
): Promise<boolean> {
  if (listed.some((tool) => (tool as { name?: unknown } | null)?.name === SIGN_IN_CHECK_TOOL)) return false;
  const unknownTool = await signInCheck(client, url, SIGN_IN_CHECK_TOOL, signal);
  if (unknownTool !== "answered" || !tryReadOnly) return unknownTool === "sign-in";
  const real = harmlessListedTool(listed);
  return real !== undefined && await signInCheck(client, url, real, signal) === "sign-in";
}

export interface McpProbeOptions {
  /** Start a command server as this bot's AI would: from its own folder
   * (boxed wrap is a leftover where Sagax gains bot-box). */
  asBot?: { id: string; cwd: string };
  /** Someone asked for this test: a server that answers the unknown tool may
   * be asked once more with a real read-only tool. Background checks never
   * call a real tool. */
  tryReadOnlyTool?: boolean;
}

/** Prove the MCP handshake and list the tools of one configured server,
 * whichever way it is reached. Neither path returns anything the renderer
 * must not see: child stderr, environment values, header values. */
export function probeMcpServer(
  server: StoredMcpServer,
  timeoutMs?: number,
  signal?: AbortSignal,
  serverName?: string,
  options?: McpProbeOptions,
): Promise<McpProbeResult> {
  return isRemoteMcpServer(server)
    ? probeRemoteMcpServer(server, timeoutMs ?? REMOTE_PROBE_TIMEOUT_MS, signal, serverName, options?.tryReadOnlyTool === true)
    : probeStdioMcpServer(server, timeoutMs ?? STDIO_PROBE_TIMEOUT_MS, signal, serverName, options);
}

/** Connect to a remote server over its transport, bounded by one timeout
 * for initialize + tools/list together. HTTP status codes are safe to show
 * and are the one detail that tells a wrong token from a wrong address. */
async function probeRemoteMcpServer(
  server: StoredRemoteMcpServer,
  timeoutMs: number,
  signal?: AbortSignal,
  serverName?: string,
  tryReadOnlyTool = false,
): Promise<McpProbeResult> {
  if (signal?.aborted) return { ok: false, error: publicProbeError("cancelled") };
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  const client = new RemoteMcpClient(server, { maxBytes: MAX_REMOTE_MCP_BYTES });
  try {
    await client.initialize("Sagax", combined);
    const result = await client.request("tools/list", {}, combined);
    const tools = result && typeof result === "object" ? (result as { tools?: unknown }).tools : undefined;
    if (!Array.isArray(tools)) return { ok: false, error: "The server did not return a valid MCP tools list." };
    if (!sendsCredentials(server) && await callsNeedSignIn(client, server.url, tools, combined, tryReadOnlyTool)) {
      return { ok: false, auth: "required", error: SIGN_IN_REQUIRED };
    }
    const secrets = server.oauth?.clientSecret ? { ...server.headers, "oauth.clientSecret": server.oauth.clientSecret } : server.headers;
    return { ok: true, ...publicTools(tools, secrets, serverName) };
  } catch (error) {
    if (signal?.aborted) return { ok: false, error: publicProbeError("cancelled") };
    // A 401 that names an OAuth sign-in is not a wrong address or header:
    // the person has to sign in. A 401 or 403 without one refused the keys.
    // An answered status is the verdict even when time ran out while its body was read.
    if (error instanceof McpHttpError && error.status === 401 && await asksForSignIn(server.url, error, "connect", signal)) {
      return { ok: false, auth: "required", error: SIGN_IN_REQUIRED };
    }
    if (error instanceof McpHttpError && error.kind === "status" && (error.status === 401 || error.status === 403)) {
      return { ok: false, error: `The server didn't accept the keys (HTTP ${error.status}). Check the header values.`, reason: "keys", status: error.status };
    }
    if (error instanceof McpHttpError && error.kind === "status") {
      const detail = publicRemoteDetail(error.responseDetail, server);
      return {
        ok: false,
        error: detail ? `The server answered HTTP ${error.status}: ${detail}` : `The server answered HTTP ${error.status}. Check the address and headers.`,
        ...(error.status !== undefined && error.status >= 500 ? { reason: "unreachable" as const } : {}),
      };
    }
    if (timeout.signal.aborted) return { ok: false, error: publicProbeError("timeout"), reason: "timeout" };
    if (error instanceof McpRpcError && UNAUTHORIZED.test(error.detail)) {
      return { ok: false, error: "The server didn't accept the keys. Check the header values.", reason: "keys" };
    }
    if (error instanceof McpRpcError) {
      const detail = publicRemoteDetail(error.detail, server);
      return { ok: false, error: detail ? `The server returned an MCP error: ${detail}` : "The server did not return a valid MCP tools list." };
    }
    if (error instanceof McpHttpError && error.kind === "moved") return { ok: false, error: error.message };
    if (error instanceof McpHttpError && error.kind === "protocol") {
      return { ok: false, error: "The server did not return a valid MCP tools list." };
    }
    return { ok: false, error: "Could not reach this address. Check the URL and your network.", reason: "unreachable" };
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
  }
}

/** Start one stdio server long enough to prove the MCP handshake and list its
 * tools. It is always reaped, never inherits Sagax credentials, and never
 * returns child stderr or environment values to the renderer. */
function probeStdioMcpServer(
  server: StoredStdioMcpServer,
  timeoutMs: number,
  signal?: AbortSignal,
  serverName?: string,
  options?: McpProbeOptions,
): Promise<McpProbeResult> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, error: publicProbeError("cancelled") });
      return;
    }

    let child: ReturnType<typeof spawnCli>;
    try {
      child = spawnCli(server.command, server.args, {
        cwd: options?.asBot?.cwd ?? process.cwd(),
        env: probeEnvironment(server),
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      resolve({ ok: false, error: publicProbeError("spawn") });
      return;
    }

    let settled = false;
    let stdoutBytes = 0;
    let initialized = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => finish({ ok: false, error: publicProbeError("cancelled") });
    const finish = (result: McpProbeResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      killCliTree(child);
      resolve(result);
    };
    const write = (frame: unknown) => {
      try {
        child.stdin.write(`${JSON.stringify(frame)}\n`);
      } catch {
        finish({ ok: false, error: publicProbeError("closed") });
      }
    };
    // #6093: the shared frame reader, so a frame carrying U+2028/U+2029 or
    // cut across chunks stays whole here as everywhere else.
    const onFrame = (line: string) => {
      if (settled || !line.trim()) return;
      let frame: unknown;
      try {
        frame = JSON.parse(line);
      } catch {
        return;
      }
      if (!frame || typeof frame !== "object") return;
      const value = frame as Record<string, unknown>;
      if (value.id === 1 && value.result && !initialized) {
        initialized = true;
        write({ jsonrpc: "2.0", method: "notifications/initialized" });
        write({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        return;
      }
      if (value.id !== 2) return;
      const result = value.result as { tools?: unknown } | undefined;
      if (!Array.isArray(result?.tools)) {
        finish({ ok: false, error: publicProbeError("protocol") });
        return;
      }
      finish({ ok: true, ...publicTools(result.tools, server.env, serverName) });
    };
    const frames = createStdioFrameReader({ onFrame, onClose: () => undefined });

    timer = setTimeout(() => {
      finish({ ok: false, error: publicProbeError("timeout"), reason: "timeout" });
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        finish({ ok: false, error: publicProbeError("protocol") });
        return;
      }
      frames.write(chunk);
    });
    child.stdout.once("end", () => { if (!settled) frames.end(); });
    child.stdout.once("error", () => finish({ ok: false, error: publicProbeError("closed") }));
    // Drain without retaining it. Child stderr often contains secrets or
    // arbitrary native logs and is not part of the MCP protocol.
    child.stderr.resume();
    child.once("error", () => finish({ ok: false, error: publicProbeError("spawn") }));
    child.once("close", () => finish({ ok: false, error: publicProbeError("closed") }));

    if (signal?.aborted) {
      onAbort();
      return;
    }

    write({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "Sagax", version: "probe" },
      },
    });
  });
}
