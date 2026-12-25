// A stdio facade for HTTP/SSE MCP servers: how every engine except Claude
// Code reaches them. Its upstream handshake is OMB's own (RemoteMcpClient,
// the one Settings → Test uses), never the engine's: an engine's client adds
// capability fields a strict server refuses. Configuration stays in private
// environment data; stdout contains only protocol frames.
//
// A driver whose engine cannot search tools on its own also sets
// SAGAX_REMOTE_MCP_DIRECTORY. Then a big catalog is searched instead of listed
// (mcp-directory.ts): tools/list answers search_tools, describe_tool and
// call_tool, the upstream catalog is read once per process and again after
// the server says it changed, and a small catalog still passes through. The
// same setting carries the bot's tool selection, so search, describe and
// call_tool only ever see the tools the bot may use.
import { attachStdioFrameReader } from "./mcp/stdio-frame-reader.ts";
import { maskValues, redactSecretsInText } from "../shared/redact.ts";
import { allowsTool, MCP_SERVER_NAME, parseToolScope, type ToolScope } from "../shared/tool-scope.ts";

import type { ValidateFunction } from "ajv";
import {
  CALL_TOOL,
  DESCRIBE_TOOL,
  INSTRUCTIONS_CHARS,
  SEARCH_TOOL,
  SELECTION_EXCLUDES,
  isDirectoryTool, ToolDirectory,
  bounded,
  searchesCatalog,
  type CatalogTool,
  type DirectoryContext,
} from "./mcp/mcp-directory.ts";
import {
  MAX_REMOTE_MCP_BYTES,
  McpHttpError,
  McpRpcError,
  REMOTE_MCP_CONFIG_ENV,
  RemoteMcpClient,
  plainHttpProxyFetch,
  remoteMcpSpec,
} from "./mcp/mcp-http.ts";
import { configuredRemoteValues } from "./mcp/remote-error-detail.ts";
// #3515: the refusal's words, read back in the reader's language (shared/connector-refusal.ts)
import { MCP_CREDENTIALS_REFUSED } from "../shared/connector-refusal.ts";
import { resolutionProposal, closeNamesSentence, closeServedNames, isUnknownToolText, resolveServedTool, unknownToolResultText } from "./mcp/mcp-tool-resolve.ts";
import { lenientToolValidator, schemaProblems } from "./mcp/mcp-schema-validator.ts";
import { fitToolListResult } from "./mcp/mcp-tool-schema.ts";
import { toolSchemaProfileFromEnv } from "./tool-schema-profile.ts";
import { rateLimitGaveUpText, rateLimitRetryText, rateLimitWait, sleepUnlessAborted } from "./usage/rate-limit-retry.ts";
import { reportBackgroundError } from "./background-error.ts";

type Json = Record<string, unknown>;
function isRecord(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function requestKey(id: unknown): string | undefined {
  return typeof id === "string" || (typeof id === "number" && Number.isFinite(id)) ? `${typeof id}:${id}` : undefined;
}
function send(frame: unknown): void { process.stdout.write(`${JSON.stringify(frame)}\n`); }
function error(id: unknown, code: number, message: string): void {
  send({ jsonrpc: "2.0", id: requestKey(id) ? id : null, error: { code, message } });
}
function fail(message: string): never {
  process.stderr.write(`mcp-remote-proxy: ${message}\n`);
  process.exit(1);
}

/** A refusal of our own: its words carry nothing remote, so they are relayed. */
class Refusal extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const SETTINGS = ["SAGAX_REMOTE_MCP_SERVER", "SAGAX_REMOTE_MCP_DIRECTORY"];
/** Codex hands every MCP child one shared environment, so a mount there
 * names its own private record (`--config-env NAME`) holding the same
 * settings. Either way they leave this process's environment once read. */
function privateSettings(): Record<string, string | undefined> {
  if (process.argv.length === 2) {
    const settings = Object.fromEntries(SETTINGS.map((name) => [name, process.env[name]]));
    for (const name of SETTINGS) delete process.env[name];
    return settings;
  }
  const key = process.argv[3];
  if (process.argv.length !== 4 || process.argv[2] !== "--config-env" || !key || !REMOTE_MCP_CONFIG_ENV.test(key)) return {};
  const raw = process.env[key];
  delete process.env[key];
  try {
    const value: unknown = JSON.parse(raw ?? "");
    if (isRecord(value) && Object.entries(value).every(([name, setting]) => SETTINGS.includes(name) && typeof setting === "string")) {
      return value as Record<string, string>;
    }
  } catch { /* invalid private config */ }
  return {};
}

const settings = privateSettings();
let spec;
try { spec = remoteMcpSpec(JSON.parse(settings.SAGAX_REMOTE_MCP_SERVER ?? "")); } catch { /* invalid private config */ }
if (!spec) fail("invalid remote MCP configuration");

/** The directory's settings: which server this is (the name tool selections
 * use) and the bot's selection. Present but invalid never becomes a proxy
 * without them: a selection that cannot be read must not widen to all. */
function directorySettings(raw: string | undefined): { server: string; scope: ToolScope | undefined } | undefined {
  if (raw === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && typeof value.name === "string" && MCP_SERVER_NAME.test(value.name)
      && Object.keys(value).every((key) => key === "name" || key === "toolScope")) {
      const parsed = parseToolScope(value.toolScope);
      if (parsed.ok) return { server: value.name, scope: parsed.scope };
    }
  } catch { /* reported below */ }
  return fail("invalid tool directory configuration");
}
const directory = directorySettings(settings.SAGAX_REMOTE_MCP_DIRECTORY);
const SCHEMA_PROFILE = toolSchemaProfileFromEnv(process.env);
const logFit = (line: string) => { process.stderr.write(`mcp-remote-proxy: ${line}\n`); };

/** Characters of a server's own error message the engine may read. */
const REMOTE_ERROR_CHARS = 1_000;
/** Everything configured for this server that a remote error must not echo. */
const configured: string[] = configuredRemoteValues(spec);
/** A server's own error text, for the engine: what the model needs to fix
 * a call (a missing argument, an unknown id), with nothing configured and
 * nothing secret-shaped left in it, and bounded. */
function remoteErrorText(detail: string): string {
  let text = detail.slice(0, REMOTE_ERROR_CHARS * 8);
  text = maskValues(text, configured, "«redacted»");
  text = redactSecretsInText(text).trim();
  if (text.length > REMOTE_ERROR_CHARS) text = `${text.slice(0, REMOTE_ERROR_CHARS - 1)}…`;
  return text || "Remote MCP request failed";
}
/** What a refused HTTP request means, in words a person can act on. The status code itself carries no secret. */
function remoteStatusText(status: number | undefined, retryAfterMs?: number, detail?: string): string {
  if (status === 403) {
    return "This MCP server refused the request (HTTP 403). Its sign-in may be missing a permission (scope) it needs, "
      + "or the service may not be turned on for that account or project.";
  }
  if (status === 404) return "This MCP server's address was not found (HTTP 404). Check its URL in Capabilities > Installed.";
  if (status === 429) return rateLimitGaveUpText(serverLabel(), retryAfterMs);
  if (status !== undefined && status >= 500) return `This MCP server had a problem on its side (HTTP ${status}). Try again later.`;
  // What the server said in a JSON body (which revision it supports, what was wrong with the request), on one line.
  const said = detail ? remoteErrorText(detail).replace(/\s+/g, " ") : undefined;
  if (status === undefined) return said ?? "Remote MCP request failed";
  return said ? `Remote MCP request failed (HTTP ${status}): ${said}` : `Remote MCP request failed (HTTP ${status})`;
}
/** What a person calls this server in a notice. */
function serverLabel(): string { return context.title ?? (directory?.server ? `The ${directory.server} connector` : "This MCP server"); }
/** Tells the engine (a logging notification) the call waits, then waits; false when cancelled meanwhile. */
async function announceAndWait(wait: number, signal: AbortSignal): Promise<boolean> {
  send({ jsonrpc: "2.0", method: "notifications/message", params: { level: "warning", logger: "sagax", data: rateLimitRetryText(serverLabel(), wait) } });
  return sleepUnlessAborted(wait, signal);
}
const allowed = (name: string) => !directory?.scope || allowsTool(directory.scope, { kind: "mcp", server: directory.server, name });

// ── the directory (only with SAGAX_REMOTE_MCP_DIRECTORY) ──

/** The bot's part of the upstream catalog, and whether it is searched. */
interface Catalog { tools: ToolDirectory; searched: boolean }
const CATALOG_PAGES = 100;
const CATALOG_MS = 120_000;
let catalog: Catalog | undefined;
let loading: Promise<Catalog> | undefined;
let generation = 0;
/** Once searched, always searched in this process: the engine was handed
 * call_tool, and a tool it found must stay reachable through it. */
let searching = false;
const context: DirectoryContext = { server: directory?.server ?? "" };

const closed = new AbortController();
/** An http:// server behind the person's HTTP proxy is reached through it.
 * Never a server the address check let through at one address: Sagax's own
 * client connects to that address itself (RemoteMcpClient), so no proxy and no
 * second answer of its name can send it anywhere else. */
const viaProxy = spec.address ? undefined : plainHttpProxyFetch(process.env);
const client = new RemoteMcpClient(spec, {
  maxBytes: MAX_REMOTE_MCP_BYTES,
  ...(viaProxy ? { fetch: viaProxy } : {}),
  onNotification: (message) => {
    // The catalog changed upstream: read it again on the next request.
    if (directory && message.method === "notifications/tools/list_changed") {
      generation += 1;
      catalog = undefined;
      loading = undefined;
    }
    send(message);
  },
});
const pending = new Map<string, AbortController>();
const tasks = new Set<Promise<void>>();
let initialized = false;
let closing = false;

/** Every page of the upstream catalog, read under its own deadline so a
 * cancelled first request does not cancel it for the next one. */
async function readCatalog(): Promise<CatalogTool[]> {
  const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(CATALOG_MS)]);
  const tools: CatalogTool[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < CATALOG_PAGES; page += 1) {
    const result = await client.request("tools/list", cursor === undefined ? {} : { cursor }, signal);
    if (!isRecord(result) || !Array.isArray(result.tools)) throw new Error("invalid tool catalog");
    for (const tool of result.tools) {
      if (isRecord(tool) && typeof tool.name === "string" && tool.name.trim()) tools.push(tool as CatalogTool);
    }
    const next = result.nextCursor;
    if (next === undefined || next === null || next === "") return tools;
    if (typeof next !== "string" || cursors.has(next)) throw new Error("invalid catalog cursor");
    cursors.add(next);
    cursor = next;
  }
  throw new Error("tool catalog has too many pages");
}

/** One forgiving validator per tool definition (lenientToolValidator), or
 * null where there is none worth running. The server enforces its own
 * schema either way: a tool without a validator, or one whose validator
 * throws (a schema that refers to itself forever), is called unchecked. */
const validators = new WeakMap<CatalogTool, ValidateFunction | null>();
function argumentProblems(tool: CatalogTool, args: Json): string[] | undefined {
  let validate = validators.get(tool);
  if (validate === undefined) {
    validate = lenientToolValidator(tool.inputSchema);
    validators.set(tool, validate);
  }
  if (!validate) return undefined;
  try { return validate(args) ? undefined : schemaProblems(validate.errors); }
  catch { return undefined; }
}

/** Settles with `promise`, or rejects when this request's own signal fires. */
function raced<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort)).catch(reportBackgroundError);
  });
}

function buildCatalog(upstream: CatalogTool[]): Catalog {
  const tools = new ToolDirectory(upstream.filter((tool) => allowed(tool.name)), {
    withheld: upstream.filter((tool) => !allowed(tool.name)).map((tool) => tool.name),
    check: argumentProblems,
  });
  searching ||= searchesCatalog(tools.tools);
  return { tools, searched: searching };
}

function currentCatalog(signal: AbortSignal): Promise<Catalog> {
  if (catalog) return Promise.resolve(catalog);
  if (!loading) {
    const started = generation;
    const read = readCatalog().then((upstream) => {
      const built = buildCatalog(upstream);
      if (generation === started) catalog = built;
      return built;
    });
    loading = read;
    void read.catch(reportBackgroundError).finally(() => { if (loading === read) loading = undefined; }).catch(reportBackgroundError);
  }
  return raced(loading, signal);
}

async function callTool(params: unknown, signal: AbortSignal, background = false): Promise<unknown> {
  if (!isRecord(params) || typeof params.name !== "string" || (params.arguments !== undefined && !isRecord(params.arguments))) {
    throw new Refusal(-32602, "Invalid tool call");
  }
  // With the directory on these names always mean the directory: a catalog
  // that uses one of them itself is searched, never listed.
  if (params.name === SEARCH_TOOL) return (await currentCatalog(signal)).tools.search(params.arguments);
  if (params.name === DESCRIBE_TOOL) return (await currentCatalog(signal)).tools.describe(params.arguments);
  if (params.name === CALL_TOOL) {
    const { tools } = await currentCatalog(signal);
    const call = tools.call(params.arguments, background);
    if ("answer" in call) return call.answer;
    // The catalog holds only selected tools; checked again all the same.
    if (!allowed(call.name)) return { content: [{ type: "text", text: SELECTION_EXCLUDES }], isError: true };
    return client.request("tools/call", { ...(isRecord(params._meta) ? { _meta: params._meta } : {}), ...call }, signal);
  }
  // A tool listed while the catalog was small stays callable by its name.
  if (!allowed(params.name)) throw new Refusal(-32602, SELECTION_EXCLUDES);
  return client.request("tools/call", params, signal);
}

/** #4837: a call answered only by "unknown tool" ran nothing, so one more try
 * is safe for any tool. The whole catalog (every page) is read again once; an
 * exact name now served is sent once more as it is; another name it resolves
 * to (folded, namespaced, unique suffix) is sent once, after the bot's tool
 * selection judged the RESOLVED name (a resolved tool the selection excludes
 * is never sent). A failed retry, like a name that fits nothing, lists the
 * close served names. Any other failure, one that mentions an unknown tool
 * inside a longer text or a structured result included, is never retried,
 * and a catalog that cannot be read whole decides nothing. */
async function resolvingCall(message: Json, signal: AbortSignal, run: () => Promise<unknown>): Promise<unknown> {
  const params = message.params;
  if (!isRecord(params) || typeof params.name !== "string") return run();
  const wrapped = directory && params.name === CALL_TOOL && isRecord(params.arguments) ? params.arguments : undefined;
  const asked = wrapped ? wrapped.name : params.name;
  if (typeof asked !== "string" || !asked || (directory && isDirectoryTool(asked))) return run();
  if (!allowed(asked)) return run();
  const unknownOf = unknownToolResultText;
  let first: unknown;
  let unknown: string | undefined;
  try { first = await run(); unknown = unknownOf(first, asked);
  }
  catch (failure) {
    if (!(failure instanceof McpRpcError) || !isUnknownToolText(failure.detail, asked)) throw failure;
    unknown = failure.detail;
  }
  if (unknown === undefined) return first;
  generation += 1;
  catalog = undefined;
  loading = undefined;
  let served: string[];
  try {
    const revision = generation;
    const upstream = await raced(readCatalog(), signal);
    if (directory && revision === generation) catalog = buildCatalog(upstream);
    served = upstream.map(tool => tool.name);
  }
  catch { return reportUnknown(first, unknown, []); }
  const close = closeServedNames(asked, served.filter(allowed));
  // all served names decide the match: a tool the selection excludes is
  // refused below, never replaced by a weaker match among the allowed ones
  const found = resolveServedTool(asked, served);
  if (found.kind === "none") return reportUnknown(first, unknown, close);
  if (!allowed(found.name)) throw new Refusal(-32602, SELECTION_EXCLUDES);
  if (typeof message.sagaxToolResolution === "string" && found.name !== asked) {
    return resolutionProposal(message.sagaxToolResolution, found.name, close);
  }
  const next = wrapped ? { ...params, arguments: { ...wrapped, name: found.name } } : { ...params, name: found.name };
  let again: unknown;
  try { again = directory ? await callTool(next, signal, message.sagaxBackground === true) : await client.request("tools/call", next, signal); }
  catch (failure) {
    if (failure instanceof McpRpcError) throw new Refusal(failure.code ?? -32603, `${remoteErrorText(failure.detail)}${closeNamesSentence(close)}`);
    throw failure;
  }
  if (isRecord(again) && again.isError === true && close.length && Array.isArray(again.content)) {
    return { ...again, content: [...again.content, { type: "text", text: closeNamesSentence(close).trim() }] };
  }
  return again;
}

/** The unknown tool answer again, with the close served names: an error
 * result stays one, a JSON-RPC error becomes a refusal with the same code. */
function reportUnknown(answer: unknown, text: string, close: string[]): unknown {
  const said = `${remoteErrorText(text)}${closeNamesSentence(close)}`;
  if (isRecord(answer) && Array.isArray(answer.content)) return { ...answer, content: [{ type: "text", text: said }] };
  throw new Refusal(-32602, said);
}

async function directed(message: Json, signal: AbortSignal): Promise<unknown> {
  if (message.method === "initialize") {
    const result = await client.initialize("Sagax tool proxy", signal);
    if (!isRecord(result)) return result;
    const info = isRecord(result.serverInfo) ? result.serverInfo : {};
    const title = typeof info.title === "string" ? info.title : typeof info.name === "string" ? info.name : undefined;
    if (title) context.title = title;
    if (typeof result.instructions !== "string") return result;
    context.instructions = result.instructions;
    return { ...result, instructions: bounded(result.instructions, INSTRUCTIONS_CHARS) };
  }
  if (message.method === "tools/list") {
    // One page holds everything; a cursor is one this proxy never gave.
    if (isRecord(message.params) && message.params.cursor !== undefined) throw new Refusal(-32602, "Invalid cursor");
    const { tools, searched } = await currentCatalog(signal);
    return { tools: searched ? tools.listed(context) : tools.tools };
  }
  if (message.method === "tools/call") return callTool(message.params, signal, message.sagaxBackground === true);
  return client.request(message.method as string, message.params, signal);
}

async function handle(message: Json): Promise<void> {
  const id = requestKey(message.id);
  if (typeof message.method !== "string" || message.jsonrpc !== "2.0") {
    error(message.id, -32600, "Invalid JSON-RPC request");
    return;
  }
  if (message.method === "notifications/cancelled") {
    const key = isRecord(message.params) ? requestKey(message.params.requestId) : undefined;
    if (key) pending.get(key)?.abort();
    return;
  }
  if (!id) {
    // initialize() has already sent this once with its negotiated version.
    if (message.method === "notifications/initialized" && initialized) return;
    try { await client.notify(message.method, message.params, AbortSignal.timeout(30_000)); }
    catch { /* notifications have no reply and must not print remote details */ }
    return;
  }
  if (pending.has(id)) { error(message.id, -32600, "Duplicate request ID"); return; }
  const controller = new AbortController();
  pending.set(id, controller);
  // An explicit tool deadline overrides the directory default. Direct calls rely on caller cancellation.
  // Catalog reads retain their independent timeout.
  const wait = message.sagaxTimeoutMs;
  const deadline = message.method !== "tools/call" ? 30_000
    : typeof wait === "number" && Number.isSafeInteger(wait) && wait > 0 ? wait
    : directory ? 120_000 : undefined;
  const signal = deadline === undefined ? controller.signal : AbortSignal.any([controller.signal, AbortSignal.timeout(deadline)]);
  try {
    const run = () => directory
      ? directed(message, signal)
      : message.method === "initialize"
        ? client.initialize("Sagax tool proxy", signal)
        : client.request(message.method as string, message.params, signal);
    const attempt = () => (message.method === "tools/call" && message.sagaxToolResolution !== false ? resolvingCall(message, signal, run) : run());
    // A 429 refused the request before anything ran (R1): wait the server's
    // own Retry-After, say so, and ask again, a few times at most.
    let result: unknown;
    for (let retries = 0; ; retries += 1) {
      try { result = await attempt(); break; }
      catch (failure) {
        const wait = failure instanceof McpHttpError && failure.status === 429 && message.method === "tools/call" && !signal.aborted ? rateLimitWait(failure.retryAfterMs, retries) : null;
        if (wait === null || !await announceAndWait(wait, signal)) throw failure;
      }
    }
    if (message.method === "initialize") initialized = true;
    send({ jsonrpc: "2.0", id: message.id, result: message.method === "tools/list" ? fitToolListResult(result, SCHEMA_PROFILE, logFit) : result });
  } catch (failure) {
    // Transport failures may carry URLs or header values: never relayed. A
    // server's own JSON-RPC error is its answer (a bad argument, an unknown
    // id), relayed with its code once nothing configured or secret is left.
    if (failure instanceof Refusal) error(message.id, failure.code, failure.message);
    else if (failure instanceof McpRpcError) error(message.id, failure.code ?? -32603, remoteErrorText(failure.detail));
    else if (failure instanceof McpHttpError && failure.status === 401) error(message.id, -32603, MCP_CREDENTIALS_REFUSED);
    else if (failure instanceof McpHttpError && failure.kind === "status" && !signal.aborted) error(message.id, -32603, remoteStatusText(failure.status, failure.retryAfterMs, failure.responseDetail));
    else if (failure instanceof McpHttpError && failure.kind === "network" && failure.message === "request failed" && !signal.aborted) error(message.id, -32603, "Could not reach this MCP server. Check its URL and that it is online.");
    else if (failure instanceof McpHttpError && failure.kind === "moved" && !signal.aborted) error(message.id, -32603, "This MCP server sends its requests to another address. Its address must be changed in its settings.");
    else if (failure instanceof McpHttpError && failure.kind === "protocol" && !signal.aborted) error(message.id, -32603, remoteErrorText(failure.message));
    else error(message.id, signal.aborted ? -32800 : -32603, signal.aborted ? "MCP request cancelled" : "Remote MCP request failed");
  } finally { pending.delete(id); }
}

const input = attachStdioFrameReader(process.stdin, (line) => {
  if (closing || !line.trim()) return;
  let value: unknown;
  try { value = JSON.parse(line); } catch { error(null, -32700, "Invalid JSON-RPC frame"); return; }
  if (!isRecord(value)) { error(null, -32600, "Invalid JSON-RPC frame"); return; }
  const task = handle(value);
  tasks.add(task);
  void task.finally(() => tasks.delete(task)).catch(reportBackgroundError);
}, () => { void shutdown().catch(reportBackgroundError); });
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  input.close();
  for (const controller of pending.values()) controller.abort();
  closed.abort();
  await Promise.allSettled(tasks);
  await client.close();
  process.exit(0);
}
process.on("SIGTERM", () => { void shutdown().catch(reportBackgroundError); });
process.on("SIGINT", () => { void shutdown().catch(reportBackgroundError); });
