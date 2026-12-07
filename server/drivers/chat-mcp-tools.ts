// Per-turn MCP transport for the shared Chat Completions runtime. Approval is
// owned by the caller; only registered, schema-validated calls reach this file.
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ValidateFunction } from "ajv";
import { stripControlPlaneEnv } from "../config.ts";
import type { CompactPromptInput, SendTurnInput } from "../contracts.ts";
import { redactSecretsInText } from "../redact.ts";
import { createStdioStderrCapture, stdioStartSecrets } from "../sandbox/stdio-mcp-start-detail.ts";
import { MESSAGE_FILE_MAX_BYTES } from "../messages/message-file.ts";
import { augmentedPath } from "../env-path.ts";
import { killCliTree, spawnCli } from "../procs.ts";
import { listsComputerTool } from "../computer/computer-tool-list.ts";
import { READ_OPEN_PAGE_ONLY, readsAroundBrowser } from "../browser/browser-tool-shape.ts";
import { chatImage, type ChatImagePart } from "./chat-images.ts";
import { CALL_TOOL, bm25Ranker, directoryCallTarget, inputSignature, isDirectoryTool, oneLine, type CatalogTool } from "../mcp/mcp-directory.ts";
import { gateServer, mcpStdioServer } from "../mcp/mcp-gate-config.ts";
import { compactGateSearch, connectorKeptGate, gateMaySearch } from "../mcp/mcp-gate-search.ts";
import { compactToolsEnv } from "./agents-catalog.ts";
import { isPerspicaxBridge } from "./acp/grok-read-only-tools.ts";
import { REMOTE_MCP_STARTUP_MS, remoteMcpSpec } from "../mcp/mcp-http.ts";
import { serverToolValidator } from "../mcp/mcp-schema-validator.ts";
import { agentsPreferredToolNames, filterToolsPreferringAgents, resolvedServerLog } from "../mcp/agents-tool-priority.ts";
import { fitToolList, withoutDanglingReferences } from "../mcp/mcp-tool-schema.ts";
import type { ToolSchemaProfile } from "../tool-schema-profile.ts";
import { allowsTool, canUseMcpServer, parseToolScope, type ToolScope } from "../../shared/tool-scope.ts";
import { SPAWNED_PROXIES } from "../proxy-paths.ts";
import { closeNamesSentence, closeServedNames, isUnknownToolText, resolveServedTool, unknownToolResultText } from "../mcp/mcp-tool-resolve.ts";
import { openApiWriteToolNames } from "../mcp/openapi-tools.ts";
import { agentsSearchedFromEnv, mcpCallToolId } from "../../shared/searched-tool-call.ts";

export interface ChatToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface ChatToolResult { text: string; ok: boolean; images?: ChatImagePart[] }
/** How one call is shown to the person: the tool named on its approval card
 * and in the transcript, the input previewed there, whether a card is needed
 * at all, and what "Always allow this session" on that card keeps allowed:
 * the exact tool on its exact server, the server as launched (a changed
 * command, URL or credential is another server, as it is a new process to a
 * warm Claude). No grant for the person's own computer, which no engine lets
 * a session-wide allow cover. */
/** `mcpTool`: `<server>__<tool>` by the mount's own name and the tool's
 * upstream name (never the model's words), for the server's approval
 * routing (member-environment.ts, member-tool-scope.ts). */
/** `toolId`: the id of the tool the call runs, `<server>/<tool>`
 * (shared/searched-tool-call.ts), for its use count (#4527). */
export interface ChatToolCallView { title: string; input: Record<string, unknown>; ask: boolean; grant?: string; mcpTool?: string; toolId?: string }
/** The transport cannot safely continue this turn. A dispatched operation may
 * already have taken effect, so callers must not retry it through a new round. */
export class ChatToolSessionError extends Error {}
/** A configured (custom) MCP server that could not mount this turn. */
export interface SkippedChatMcpServer { server: string; reason: string }
export interface ChatToolSession {
  /** A retained mount is transferred to another turn's cancellation owner. */
  detachAbort?(): void;
  /** Process roots and retained catalog bytes for the shared warm budget. */
  resources?(): { pids: number[]; bytes: number; stopped?: boolean };
  definitions: ChatToolDefinition[];
  /** Custom servers left out of this turn because they failed to start or advertised an unusable catalog. */
  skipped: SkippedChatMcpServer[];
  validate(name: string, args: unknown): void;
  /** A searched server's search_tools and describe_tool read only its
   * catalog, so they need no card; call_tool is shown as the tool it runs.
   * Sagax's own agents server needs none either, as on Claude
   * (pre-allowed mcp__agents) and Codex (auto-approved mount): the harness
   * authorizes each of its routes itself. Its Data server asks: Sagax's
   * approval path answers what stays in the bot's workspace. */
  view(name: string, args: Record<string, unknown>): ChatToolCallView;
  /** `approve` is asked, with the call as it will be shown, before a call is
   * sent again under a name the server serves instead of the one asked
   * (#4837): the caller applies its usual approval decision. Without it a
   * renamed call is never sent. */
  execute(name: string, args: Record<string, unknown>, signal: AbortSignal, approve?: (view: ChatToolCallView) => Promise<boolean>): Promise<ChatToolResult>;
  /** A kept mount writes the next turn's big results into this folder, after this scrub. */
  bindResultSave?(folder: string | undefined, scrub: (text: string) => string): void;
  /** Refresh the account catalog before reusing this session in a new turn. */
  refresh?(signal: AbortSignal): Promise<void>;
  isClosed?(): boolean;
  close(): Promise<void>;
}

type Server = { command: string; args: string[]; env: Record<string, string> };
type RegisteredTool = { client: ChatMcpClient; owned: boolean; server: string; launch: string; builtInBrowser: boolean; agents: boolean; data: boolean; name: string; schema: ValidateFunction; searched: boolean };
/** A provider-safe tool name: the server's name and the tool's, joined. */
export function chatToolName(server: string, tool: string): string {
  return `${server}_${tool}`.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64) || "mcp_tool";
}
const STARTUP_MS = 8_000;
const STARTUP_TIMED_OUT = "MCP startup timed out";
const REQUEST_TIMED_OUT = "MCP request timed out; execution outcome may be uncertain";
/** Bound stderr retention and the single diagnostic line shown after a server exits. */
const STDERR_TAIL_BYTES = 4_000, STDERR_LINE_CHARS = 300;
/** Built-ins a turn goes on without, saying so: one dead helper never fails
 * every later turn. A turn can't run without the agents server. */
const OPTIONAL_BUILT_INS: ReadonlySet<string> = new Set(["computer", "browser", "data", "messages"]);
/** Historic per-call ceiling for a bot's MCP tools; a turn can override it
 * with SendTurnInput.mcpCallTimeoutMs (server config `mcp.callTimeoutMinutes`). */
const DEFAULT_CALL_MS = 10 * 60_000;
const FRAME_BYTES = 2 * 1024 * 1024;
const OUTPUT_BYTES = 50 * 1024;
/** Tools one server may list before it is refused: a sanity bound on a
 * catalog, not the provider's limit, which the session meets by deferring. */
const SERVER_TOOL_COUNT = 1_000;
/** Most tools a chat-completions provider takes in one request. xAI (Grok)
 * and OpenAI document 128 functions per request; the others served through
 * this runtime are held to the same bound until a different one is known. */
export const DEFAULT_TOOL_LIMIT = 128;
export const PROVIDER_TOOL_LIMITS: Readonly<Record<string, number>> = {
  grok: 128, "openai-compat": 128, groq: 128, mistral: 128, cerebras: 128, minimax: 128,
};
export function providerToolLimit(driverKind: string): number {
  return PROVIDER_TOOL_LIMITS[driverKind] ?? DEFAULT_TOOL_LIMIT;
}
/** The two tools that stand in for every deferred one. */
export const DEFERRED_SEARCH_TOOL = "tool_search";
export const DEFERRED_CALL_TOOL = "tool_call";
const DEFERRED_SEARCH_DEFAULT = 8;
const DEFERRED_SEARCH_MAX = 20;
const DEFERRED_SCHEMA_CHARS = 4_000;
const MAX_PAGES = 100;
const SCHEMA_BYTES = 64 * 1024;
const CATALOG_BYTES = 1024 * 1024;
const DEFERRED_CATALOG_BYTES = 8 * 1024 * 1024;
const MAX_FRAMES = 10_000;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function aborted(): Error { return new Error("MCP operation cancelled"); }

/** These servers are a chat-runtime bot's tools, the counterpart of an engine
 * CLI's children: the operator's control-plane secrets never ride along. What
 * the server entry itself names is a deliberate grant and is applied last. */
export function chatMcpEnvironment(serverEnv: Record<string, string>, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...source, PATH: augmentedPath() };
  stripControlPlaneEnv(env);
  return { ...env, ...serverEnv };
}

/** A JSON-RPC error answer: the server answered, so the session is intact.
 * Its text stays in `detail` for the unknown tool check only; the message
 * names the method and JSON-RPC code and never carries the server's words. */
export class McpRpcFailure extends Error {
  readonly code: unknown;
  readonly detail: string;

  constructor(code: unknown, detail: string, method?: string) {
    const codeText = typeof code === "number" && Number.isFinite(code) ? code : "?";
    super(`MCP request failed; inspect the configured integration (method ${method ?? "?"}, JSON-RPC code ${codeText})`);
    this.code = code;
    this.detail = detail;
  }
}

/** The served name an owned relay proposes for a call, when its answer carries
 * this call's challenge; any other answer is the vendor's own result. */
function proposalName(result: unknown, challenge: string, asked: string | undefined): string | undefined {
  if (!object(result) || result.isError !== true || !object(result._meta)) return undefined;
  const proposal = result._meta.sagaxToolResolution;
  if (!object(proposal) || proposal.challenge !== challenge) return undefined;
  const name = proposal.name;
  return typeof name === "string" && name && name.length <= 256 && name !== asked ? name : undefined;
}

/** The close served names an owned relay put at the end of its unknown tool
 * error, each checked to look like a tool name; the rest of its text is dropped. */
function namesAfterClose(detail: string): string[] {
  const at = detail.indexOf("Close served names:");
  if (at < 0) return [];
  return detail.slice(at + "Close served names:".length).replace(/\.\s*$/, "").split(",").map(part => part.trim())
    .filter(part => /^[A-Za-z0-9_.:/-]{1,128}$/.test(part)).slice(0, 5);
}

/** The launch of one of our own relays, which negotiate a renamed call. */
function ownsToolResolution(server: Server): boolean {
  const first = server.args[0];
  return server.command === process.execPath
    && (first === SPAWNED_PROXIES.mcpRemote || first === SPAWNED_PROXIES.perspicax || first === SPAWNED_PROXIES.mcpGate);
}

/** Stdio MCP client used by chat tool mounts and by saved-steps replay. */
export class ChatMcpClient {
  resourcePid(): number | undefined {
    // A root's exit does not confirm that its process tree is gone.
    return this.treeStopped ? undefined : this.child.pid;
  }
  private treeStopped = false;
  private readonly frameBytes: number;
  private child: ReturnType<typeof spawnCli>;
  private buffer = "";
  private nextId = 1;
  private initialized = false;
  toolsRevision = 0;
  private frames = 0;
  private closed = false;
  private closing?: Promise<void>;
  /** Why the session failed, for every later call to say. */
  private failure?: string;
  private pending = new Map<number, { method: string; resolve(value: unknown): void; reject(error: Error): void }>();

  constructor(server: Server, computerUse = false) {
    this.frameBytes = computerUse ? 32 * 1024 * 1024 : FRAME_BYTES;
    const stderr = createStdioStderrCapture(stdioStartSecrets(server), STDERR_TAIL_BYTES);
    try {
      // The desktop shell inherits Finder's bare PATH, where `npx`-style
      // servers cannot find `node` and exit at once. Widen it the way the
      // Claude and Codex drivers do; a PATH the user set on the server wins.
      this.child = spawnCli(server.command, server.args, {
        stdio: ["pipe", "pipe", "pipe"], env: chatMcpEnvironment(server.env),
      }, "bot");
    } catch { throw new Error("MCP server could not start; check its command and installation"); }
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.stderr.on("data", stderr.write);
    this.child.on("error", () => this.fail(new Error("MCP server could not start; check its command and installation")));
    this.child.on("exit", () => {
      const message = "MCP server exited before the session closed.";
      const failOnExit = () => {
        if (this.closed) return;
        this.child.stderr.off("data", stderr.write);
        const tail = stderr.finish();
        const whole = stderr.truncated ? tail.slice(tail.indexOf("\n") + 1 || tail.length) : tail;
        const line = whole.split("\n").map((entry) => entry.trim()).filter(Boolean).at(-1);
        this.fail(new Error(line ? `${message} It last said: ${line.slice(0, STDERR_LINE_CHARS)}` : message));
      };
      this.child.once("close", failOnExit);
      setTimeout(failOnExit, 200).unref(); // A helper can keep stderr open after exit.
    });
    this.child.stdin.on("error", () => this.fail(new Error("MCP server input closed")));
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.failure = error.message;
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
    // Capture rejection here; mount/execute finally await close and surface it.
    void this.close().catch(() => {});
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    // Check for pending calls before rejecting them below. Only a
    // call still in flight now can have an uncertain outcome; a slow exit
    // with nothing in flight changes nothing the turn did.
    const inFlight = this.pending.size > 0;
    for (const entry of this.pending.values()) entry.reject(new Error("MCP session closed"));
    this.pending.clear();
    this.buffer = "";
    // Windows reaps the tree via taskkill /T, which can exceed shorter
    // budgets on a loaded machine; elsewhere the budget is the TERM grace
    // before KILL, so it stays short.
    this.closing = killCliTree(this.child, process.platform === "win32" ? 15_000 : 5_000).then((stopped) => {
      this.treeStopped = stopped;
      if (stopped) return;
      this.closing = undefined; // A later budget sweep must retry the real kill.
      if (!inFlight) {
        console.warn("chat-mcp: shutdown could not be confirmed within its budget; no call was in flight, so the turn outcome is unaffected");
        return;
      }
      throw new Error("MCP server shutdown could not be confirmed; execution outcome may be uncertain");
    });
    return this.closing;
  }

  private write(frame: unknown): void {
    if (this.closed || !this.child.stdin.writable || this.child.stdin.destroyed) throw new Error("MCP session closed");
    const encoded = JSON.stringify(frame) + "\n";
    if (Buffer.byteLength(encoded) > this.frameBytes) throw new Error("MCP request exceeds the frame limit");
    this.child.stdin.write(encoded);
  }

  private onData(chunk: string): void {
    if (this.closed) return;
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (++this.frames > MAX_FRAMES) return this.fail(new Error("MCP session exceeded the response frame count limit"));
      if (Buffer.byteLength(line) > this.frameBytes) return this.fail(new Error("MCP response exceeds the frame limit"));
      if (!line.trim()) continue;
      let message: unknown;
      try { message = JSON.parse(line); }
      catch { return this.fail(new Error("MCP server returned invalid JSON")); }
      if (!object(message) || message.jsonrpc !== "2.0") return this.fail(new Error("MCP server returned an invalid RPC envelope"));
      if (typeof message.method === "string") {
        if (message.id === undefined && message.method === "notifications/tools/list_changed") this.toolsRevision += 1;
        if (typeof message.id === "number" || typeof message.id === "string") {
          try { this.write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Client method not supported" } }); }
          catch { return this.fail(new Error("MCP server input closed")); }
        }
        continue;
      }
      if (typeof message.id !== "number") return this.fail(new Error("MCP server returned an invalid response ID"));
      const entry = this.pending.get(message.id);
      if (!entry) continue;
      this.pending.delete(message.id);
      if ("error" in message) {
        const error = object(message.error) ? message.error : {};
        entry.reject(new McpRpcFailure(error.code, typeof error.message === "string" ? error.message.slice(0, 1_000) : "", entry.method));
      }
      else if (!("result" in message)) entry.reject(new Error("MCP response has no result"));
      else entry.resolve(message.result);
    }
    if (Buffer.byteLength(this.buffer) > this.frameBytes) this.fail(new Error("MCP response exceeds the frame limit"));
  }

  /** `extra`: top-level frame fields beside params. `keepOnRpcError`: a
   * JSON-RPC error answer leaves the session open for the next call. */
  async call(method: string, params: unknown, signal: AbortSignal, timeout: number, options: { extra?: Record<string, unknown>; keepOnRpcError?: boolean; timedOut?: string } = {}): Promise<unknown> {
    if (signal.aborted) { await this.close(); throw aborted(); }
    if (this.closed) throw new Error(this.failure ?? "MCP session closed");
    const id = this.nextId++;
    try {
      return await new Promise((resolve, reject) => {
        const finish = (error?: Error, value?: unknown) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          this.pending.delete(id);
          if (error) reject(error); else resolve(value);
        };
        const cancel = () => {
          try { this.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "Cancelled" } }); }
          catch { /* cleanup owns transport failure */ }
          finish(aborted());
        };
        const timer = setTimeout(() => finish(new Error(options.timedOut ?? REQUEST_TIMED_OUT)), timeout);
        timer.unref();
        signal.addEventListener("abort", cancel, { once: true });
        this.pending.set(id, { method, resolve: (value) => finish(undefined, value), reject: (error) => finish(error) });
        try { this.write({ jsonrpc: "2.0", id, method, params, ...options.extra }); }
        catch { finish(new Error("MCP request could not be sent")); }
      });
    } catch (error) {
      if (!(options.keepOnRpcError && error instanceof McpRpcFailure)) await this.close();
      throw error;
    }
  }

  async tools(signal: AbortSignal, include: (tool: unknown) => boolean = () => true, startupMs = STARTUP_MS): Promise<unknown[]> {
    const deadline = Date.now() + startupMs;
    const remaining = () => {
      if (Date.now() >= deadline) throw new Error(STARTUP_TIMED_OUT);
      return deadline - Date.now();
    };
    if (!this.initialized) {
      const initialized = await this.call("initialize", {
        protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "openmausbot-chat", version: "1" },
      }, signal, remaining(), { timedOut: STARTUP_TIMED_OUT });
      if (!object(initialized)) throw new Error("MCP initialization returned an invalid result");
      if (signal.aborted) throw aborted();
      this.write({ jsonrpc: "2.0", method: "notifications/initialized" });
      this.initialized = true;
    }
    const tools: unknown[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await this.call("tools/list", cursor ? { cursor } : {}, signal, remaining(), { timedOut: STARTUP_TIMED_OUT });
      if (!object(result) || !Array.isArray(result.tools)) throw new Error("MCP tools/list returned an invalid result");
      tools.push(...result.tools.filter(include));
      if (tools.length > SERVER_TOOL_COUNT) throw new Error("MCP server lists more than 1000 tools");
      if (result.nextCursor === undefined) return tools;
      if (typeof result.nextCursor !== "string" || !result.nextCursor || cursors.has(result.nextCursor)) throw new Error("MCP tools/list returned an invalid pagination cursor");
      cursors.add(result.nextCursor);
      cursor = result.nextCursor;
    }
    throw new Error("MCP tools/list exceeded the pagination limit");
  }
}

function preview(bytes: Buffer): string {
  let end = OUTPUT_BYTES;
  while ((bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString();
}

function boundedText(value: string, bytes = Buffer.from(value)): string {
  if (bytes.length <= OUTPUT_BYTES) return value;
  return `${preview(bytes)}\n[MCP result truncated at 50KB; request less output.]`;
}

/** Folder, inside the bot's working folder, that keeps tool results too big to show the model whole. */
export const SAVED_RESULTS_FOLDER = "mcp-results";
/** Only the newest saved results are kept, so repeated big results cannot fill the disk. */
export const SAVED_RESULTS_KEPT = 20;
const SAVED_RESULT_NAME = /^result-.+-(\d+)-[0-9a-f]{6}\.txt$/;

/** The file just written (`keep`) is never removed, even if the clock went back. */
async function pruneSavedResults(dir: string, keep: string): Promise<void> {
  const saved = (await readdir(dir)).flatMap((name) => {
    const match = name === keep ? null : SAVED_RESULT_NAME.exec(name);
    return match ? [{ name, at: Number(match[1]) }] : [];
  }).sort((a, b) => b.at - a.at);
  await Promise.all(saved.slice(SAVED_RESULTS_KEPT - 1).map(({ name }) => unlink(join(dir, name))));
}

/** A result over the limit is kept whole (secrets masked by `scrub`) in `folder`/mcp-results and the model reads its start and the file's path.
 * Without a folder, when the file cannot be written, or when it is over the attach limit, it is cut as before. */
async function savedOrBounded(value: string, tool: string, folder: string | undefined, scrub: (text: string) => string): Promise<string> {
  const bytes = Buffer.from(value);
  if (bytes.length <= OUTPUT_BYTES || !folder) return boundedText(value, bytes);
  try {
    const dir = join(folder, SAVED_RESULTS_FOLDER);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // Never follow a link the folder's contents put here to write outside the working folder.
    if (!(await lstat(dir)).isDirectory()) throw new Error("not a folder");
    const safeTool = tool.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64) || "mcp_tool";
    const name = `result-${safeTool}-${Date.now()}-${randomBytes(3).toString("hex")}.txt`;
    const file = join(dir, name);
    // Key-shaped values are masked before the result reaches disk, as for every other kept tool result.
    const kept = scrub(value);
    // A file over the attach limit could not be attached, so it is cut as before.
    if (Buffer.byteLength(kept) > MESSAGE_FILE_MAX_BYTES) return boundedText(value, bytes);
    await writeFile(file, kept, { flag: "wx", mode: 0o600 });
    await pruneSavedResults(dir, name).catch(() => {});
    const kb = Math.ceil(bytes.length / 1024);
    const masked = kept === value ? "" : " (secret-looking values in it are masked)";
    return `${preview(bytes)}\n[MCP result is ${kb}KB; only the first 50KB is shown above. The full result is saved in ${file}${masked}]`;
  } catch {
    return boundedText(value, bytes);
  }
}

/** Optional fields a tool documents as "omit to use the default", where a
 * blank string is an error instead. Smaller models fill optional fields with
 * "" rather than leaving them out; dropping the blank restores the documented
 * call. agent_browser_read: "Omit url to read the active tab." */
const BUILT_IN_BROWSER_BLANK_MEANS_OMITTED: Record<string, readonly string[]> = {
  agent_browser_read: ["url"],
  agent_browser_screenshot: ["ref", "selector"],
};

const ROUTE_LOOPBACK = /^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/iu;

/** A screenshot names one target; a model that fills `ref` and `selector` (or a point) means the first, and the rest
 * would otherwise fail the call as "Pass only one of ref, selector, or x and y." */
export function normalizeBuiltInBrowserArgs(tool: string, args: unknown): void {
  if (!object(args)) return;
  for (const field of BUILT_IN_BROWSER_BLANK_MEANS_OMITTED[tool] ?? []) {
    const value = args[field];
    if (typeof value === "string" && !value.trim()) delete args[field];
  }
  if (tool !== "agent_browser_screenshot") return;
  if (args.ref !== undefined && args.selector !== undefined) delete args.selector;
  if (args.ref !== undefined || args.selector !== undefined) { delete args.x; delete args.y; }
}

/** The browser runs on the server; 127.0.0.1 there is the server itself, not the person's computer. Say so on the
 * failed navigation instead of leaving only ERR_SOCKS_CONNECTION_FAILED, and point at the LAN address to use. */
export function loopbackNavigationHint(tool: string, args: unknown, text: string): string {
  if (!/^agent_browser_(?:open|navigate)$/u.test(tool) || !object(args) || typeof args.url !== "string") return "";
  if (!ROUTE_LOOPBACK.test(args.url.trim()) || !/(?:ERR_[A-Z_]+|failed)/u.test(text)) return "";
  return " That address is the loopback of the machine running this browser, not your own computer: open the site by the LAN address it answers on (for example http://192.168.1.20:8188), which must be reachable from the server, and allow it under Settings → Browser → Open sites on this server.";
}

function omitBlankDefaults(builtInBrowser: boolean, tool: string, args: unknown) {
  if (!builtInBrowser) return;
  normalizeBuiltInBrowserArgs(tool, args);
}

/** agent-browser's read hides `url`: a call whose only misfit is a string url gets the way to read an address instead of the bare schema misfit. */
function readsAddressOnly(tool: RegisteredTool, args: unknown): boolean {
  if (!tool.builtInBrowser || !readsAroundBrowser({ name: tool.name, arguments: args }) || !object(args) || typeof args.url !== "string") return false;
  const { url: _url, ...rest } = args;
  return tool.schema(rest);
}

/** READ_OPEN_PAGE_ONLY with the tool names this chat registered for the browser server. */
function readOpenPageOnly(server: string): string {
  return READ_OPEN_PAGE_ONLY.replace(/agent_browser_(?:open|read)/gu, (tool) => chatToolName(server, tool));
}

const ARGUMENTS_MISFIT = "Tool arguments do not match the advertised input schema; use its required fields and types";


/** Which tools ride every request when a turn has more than the provider
 * takes: the person's computer and browser first, then Sagax's own agents
 * server and each searched server's three directory tools, then every other
 * server in its configured order. Ties keep mount order, so the cut is the
 * same on every turn. */
function toolTier(entry: { hostTool: boolean; agents: boolean; directory: boolean }): number {
  if (entry.hostTool) return 0;
  if (entry.agents || entry.directory) return 1;
  return 2;
}

/** The MCP servers a chat turn mounts under its tool scope: the harness's
 * own (computer, browser, agents, data, messages), then the person's.
 * #5927: in a compact prompt (a model server of this network) they are
 * mounted as pi mounts them on a local model (pi.ts buildMcpServers): the
 * agents core and the bot's pins listed whole, a big catalog of the bot's
 * own servers behind its gate's search; every tool stays one search away. */
function chatMcpServers(integrations: SendTurnInput["integrations"], computerUse: boolean, toolScope: ToolScope | undefined, compact?: CompactPromptInput) {
  const parsed = parseToolScope(toolScope);
  if (!parsed.ok) throw new Error(parsed.error);
  const scope = parsed.scope;
  const servers: Array<[string, Server]> = [];
  /** URL servers this runtime searches rather than lists (mcp-directory.ts):
   * past the provider's tool limit, the session defers the rest. */
  const searchable = new Set<string>();
  const eligible = (server: string) => scope === undefined || canUseMcpServer(scope, server);
  if (computerUse && integrations?.localComputer && eligible("computer")) servers.push(["computer", integrations.localComputer]);
  if (computerUse && integrations?.browser && eligible("browser")) servers.push(["browser", integrations.browser]);
  if (integrations?.agents && eligible("agents")) {
    const agents = compact ? { ...integrations.agents, env: { ...integrations.agents.env, SAGAX_COMPACT_TOOLS: compactToolsEnv(compact.agents) } } : integrations.agents;
    servers.push(["agents", agents]);
    // #4527 lot C: the tools its session leaves out wait behind its own
    // call_tool, read as the tool it runs (scope, card, use count)
    if (agentsSearchedFromEnv((agents as { env?: Record<string, string> }).env)) searchable.add("agents");
  }
  if (integrations?.data && eligible("data")) servers.push(["data", integrations.data]);
  if (integrations?.messages && eligible("messages")) servers.push(["messages", integrations.messages]);
  const besideBrowser = servers.some(([, descriptor]) => descriptor === integrations?.browser);
  for (const [name, server] of Object.entries(integrations?.custom ?? {})) {
    if (!eligible(name)) continue;
    const remote = remoteMcpSpec(server) !== undefined;
    // #4527 lot D: a gate lists every tool but the ones the bot's session
    // leaves out (the rest behind its own search_tools / call_tool, read as
    // the tool it runs), and notes what the server offered, for the count.
    // A URL server keeps the proxy's directory over a big catalog.
    const kept = connectorKeptGate(integrations?.connectorsKept, name, { mount: true });
    // #1276 / #5927: a compact prompt lists whole only the tools the
    // person's bots use (and the Perspicax bridge's own core); a URL server
    // keeps the proxy's directory
    const search = compact
      ? remote ? undefined : compactGateSearch(Object.hasOwn(compact.pinned, name) ? compact.pinned[name]! : [], isPerspicaxBridge(server))
      : kept.search;
    const stdio = search
      ? gateServer({ name, server, threadId: `chat-${name}`, budget: 0, nodeEnv: { ELECTRON_RUN_AS_NODE: "1" }, search, directory: remote,
        ...(kept.offered ? { offered: kept.offered } : {}), ...(scope ? { toolScope: scope } : {}) })
      : mcpStdioServer(server, { nodeEnv: { ELECTRON_RUN_AS_NODE: "1" }, ...(remote ? { directory: { name, ...(scope ? { toolScope: scope } : {}) } } : {}) });
    if (!stdio) throw new Error("MCP server configuration is invalid");
    if (remote || gateMaySearch(search)) searchable.add(name);
    servers.push([name, { command: stdio.command, args: stdio.args ?? [], env: stdio.env ?? {} }]);
  }
  if (servers.length > 32) throw new Error("MCP server count exceeds the 32-server limit");
  return { scope, servers, searchable, besideBrowser };
}

/** A tool result over 50KB is saved whole in `resultFolder`, the bot's working folder, after `scrub` masks secrets (see savedOrBounded).
 * A warm mount is reused: `bindResultSave` points the next turn's results at that turn's folder and mask.
 * Under `schemaProfile` the model reads each tool's schema fitted to its provider; calls are still checked against the full one. */
export async function mountChatTools(integrations: SendTurnInput["integrations"], signal: AbortSignal, computerUse = false, toolScope?: ToolScope, callTimeoutMs: number = DEFAULT_CALL_MS, toolLimit: number = DEFAULT_TOOL_LIMIT, resultFolder?: string, scrub: (text: string) => string = redactSecretsInText,
  schemaProfile?: ToolSchemaProfile, compact?: CompactPromptInput): Promise<ChatToolSession> {
  let saveFolder = resultFolder;
  let saveScrub = scrub;
  const { scope, servers, searchable, besideBrowser } = chatMcpServers(integrations, computerUse, toolScope, compact);
  const clients: ChatMcpClient[] = [];
  // If a configured server or optional built-in cannot mount, skip it and tell
  // the model so the other tools remain usable;
  // only the agents server still fails the turn.
  const skippable = new Set([...Object.keys(integrations?.custom ?? {}),
    ...OPTIONAL_BUILT_INS]);
  const skipped: SkippedChatMcpServer[] = [];
  const started = new Map<string, ChatMcpClient>();
  let closed = false;
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closing) return closing;
    closed = true;
    signal.removeEventListener("abort", cancel);
    closing = Promise.allSettled(clients.map((client) => client.close())).then((results) => {
      if (clients.some(client => client.resourcePid())) closing = undefined;
      if (results.some((result) => result.status === "rejected")) throw new ChatToolSessionError("MCP server shutdown could not be confirmed; execution outcome may be uncertain");
    });
    return closing;
  };
  const cancel = () => { void close().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const definitions: ChatToolDefinition[] = [];
  const candidates: Array<{ definition: ChatToolDefinition; tier: number }> = [];
  /** Tools past the provider's limit: reached through tool_search and tool_call. */
  const deferred = new Map<string, ChatToolDefinition>();
  let searchName: string | undefined;
  let callName: string | undefined;
  const registered = new Map<string, RegisteredTool>();
  // A name the model already saw keeps its exact upstream identity, even
  // after a role removes it. Later catalogs cannot recycle that address.
  const allocatedNames = new Map<string, string>();
  const reservedNames = new Set<string>();
  let allocatedSearchName: string | undefined;
  let allocatedCallName: string | undefined;
  const agentsEnv = (integrations?.agents as { env?: Record<string, string> } | undefined)?.env;
  const openApiWrites = new Set(openApiWriteToolNames(agentsEnv?.SAGAX_OPENAPI_TOOLS));
  type CatalogMount = {
    name: string; client: ChatMcpClient; launch: string; builtInBrowser: boolean;
    agents: boolean; data: boolean; computer: boolean; owned: boolean; tools: unknown[]; revision: number;
  };
  const catalogs = new Map<string, CatalogMount>();
  const includeTool = (server: string, tool: unknown) => {
    // #3811: Filter Cua upkeep (and the driver's own browser when the built-in browser is also mounted) before scope checks.
    if (server === "computer" && object(tool) && typeof tool.name === "string" && !listsComputerTool(tool.name, besideBrowser)) {
      return false;
    }
    return scope === undefined || (object(tool) && typeof tool.name === "string"
      && ((searchable.has(server) && isDirectoryTool(tool.name)) || allowsTool(scope, { kind: "mcp", server, name: tool.name })));
  };
  // #2189: agents bare names win over the same name on a connector.
  const agentsPreferred = new Set(integrations?.agents ? agentsPreferredToolNames((integrations.agents as { env?: Record<string, string> }).env) : []);
  const registerCatalog = (mount: CatalogMount) => {
    const { name: server, client, owned, launch, builtInBrowser, agents, data, tools: advertised } = mount;
    const hostTool = builtInBrowser || mount.computer;
    const listed = server === "agents" || !agentsPreferred.size
      ? advertised
      : filterToolsPreferringAgents(
        advertised.filter((tool): tool is Record<string, unknown> & { name: string } => object(tool) && typeof tool.name === "string" && Boolean(tool.name.trim())),
        agentsPreferred,
      ).tools;
    // Staged so a server that fails halfway leaves none of its tools behind.
    const staged: Array<{ tool: RegisteredTool; candidate: { definition: ChatToolDefinition; tier: number } }> = [];
    const originalNames = new Set<string>();
    for (const tool of listed) {
      if (!object(tool) || typeof tool.name !== "string" || !tool.name.trim() || originalNames.has(tool.name)) throw new Error("MCP server advertised an invalid or duplicate tool name");
      originalNames.add(tool.name);
      if (!object(tool.inputSchema) || tool.inputSchema.type !== "object") throw new Error("MCP tools require an object input schema");
      if (Buffer.byteLength(JSON.stringify(tool.inputSchema)) > SCHEMA_BYTES) throw new Error("MCP tool schema exceeds the 64KB limit");
      // If a tool schema cannot compile, use the checks this client supports
      // and let the server validate the call. Other tools remain available.
      const { validate: schema, check } = serverToolValidator(tool.inputSchema);
      if (check !== "full") console.warn(`chat-mcp: "${server}" tool "${tool.name}": its input schema could not be compiled whole; ${check === "lenient" ? "a lenient copy is checked" : "only an object is checked"}, the server checks the rest`);
      const [listed] = schemaProfile ? fitToolList([tool], schemaProfile, (line) => console.warn(`chat-mcp: ${server}: ${line}`)) : [tool];
      if (!object(listed) || !object(listed.inputSchema)) continue;
      const parameters = check === "full" ? { ...listed.inputSchema } : { ...withoutDanglingReferences(listed.inputSchema) };
      const constraints: Record<string, unknown> = {};
      if (computerUse) {
        for (const key of ["anyOf", "oneOf", "allOf", "not"]) {
          if (key in parameters) { constraints[key] = parameters[key]; delete parameters[key]; }
        }
      }
      const description = (typeof listed.description === "string" ? listed.description : "Configured MCP tool") +
        (Object.keys(constraints).length ? " Additional argument constraints (validated before execution): " + JSON.stringify(constraints) : "");
      const base = chatToolName(server, tool.name);
      let name = allocatedNames.get(JSON.stringify([server, tool.name])) ?? base;
      const taken = (candidate: string) => reservedNames.has(candidate) || staged.some((entry) => entry.candidate.definition.function.name === candidate);
      if (!allocatedNames.has(JSON.stringify([server, tool.name]))) {
        for (let index = 2; taken(name); index += 1) { const suffix = `_${index}`; name = base.slice(0, 64 - suffix.length) + suffix; }
      }
      staged.push({ tool: { client, owned, server, launch, builtInBrowser, agents, data, name: tool.name, schema, searched: searchable.has(server) },
        candidate: { definition: { type: "function", function: { name, description, parameters } },
          tier: toolTier({ hostTool, agents, directory: searchable.has(server) && isDirectoryTool(tool.name) }) } });
    }
    // One server's own catalog may not exceed the limit: a custom server that does is skipped alone.
    if (Buffer.byteLength(JSON.stringify(staged.map((entry) => entry.candidate.definition))) > CATALOG_BYTES) throw new Error("MCP tool catalog exceeds the 1MB limit");
    for (const { tool, candidate } of staged) {
      allocatedNames.set(JSON.stringify([tool.server, tool.name]), candidate.definition.function.name);
      reservedNames.add(candidate.definition.function.name);
      registered.set(candidate.definition.function.name, tool);
      candidates.push(candidate);
    }
  };
  const publishDefinitions = (extra: ChatToolDefinition[] = []) => {
    definitions.length = 0;
    deferred.clear();
    searchName = undefined;
    callName = undefined;
    const limit = Math.max(0, Math.floor(toolLimit));
    // Within the provider's limit every tool is listed, as before. Past it,
    // the highest tiers ride every request and the rest are deferred behind
    // two tools of their own, so the request never names more than `limit`.
    const ranked = candidates.length > limit ? candidates.map((entry, index) => ({ ...entry, index })).sort((a, b) => a.tier - b.tier || a.index - b.index) : candidates;
    const listed = candidates.length > limit ? Math.max(0, limit - 2) : candidates.length;
    for (const [index, { definition }] of ranked.entries()) {
      if (index < listed) definitions.push(definition);
      else deferred.set(definition.function.name, definition);
    }
    if (Buffer.byteLength(JSON.stringify(definitions)) > CATALOG_BYTES) throw new Error("MCP tool catalog exceeds the 1MB limit");
    if (Buffer.byteLength(JSON.stringify([...deferred.values()])) > DEFERRED_CATALOG_BYTES) throw new Error("MCP deferred tool catalog exceeds the 8MB limit");
    if (deferred.size) {
      const free = (base: string) => { let name = base; for (let index = 2; reservedNames.has(name); index += 1) name = `${base}_${index}`; reservedNames.add(name); return name; };
      searchName = allocatedSearchName ??= free(DEFERRED_SEARCH_TOOL);
      callName = allocatedCallName ??= free(DEFERRED_CALL_TOOL);
      if (limit >= 2) {
        definitions.push({ type: "function", function: { name: searchName, description:
          `Find more tools. ${deferred.size} tools of this turn are not listed here, to stay within the model provider's limit of ${limit} tools. Search them by what you want to do; each match gives its name, what it does and its input. Then run it with ${callName}.`,
        parameters: { type: "object", additionalProperties: false, required: ["query"], properties: {
          query: { type: "string", description: "What the tool should do, in a few words (for example: create a ticket, recall memory, send an SMS)." },
          limit: { type: "integer", minimum: 1, maximum: DEFERRED_SEARCH_MAX, description: `How many matches (default ${DEFERRED_SEARCH_DEFAULT}).` },
        } } } });
        definitions.push({ type: "function", function: { name: callName, description:
          `Run a tool found with ${searchName}, by its exact name, with arguments that match its input. Approval works as for any listed tool.`,
        parameters: { type: "object", additionalProperties: false, required: ["name", "arguments"], properties: {
          name: { type: "string", description: `The exact tool name ${searchName} returned.` },
          arguments: { type: "object", description: "The tool's arguments." },
        } } } });
      }
      console.warn(`chat-mcp-tools: ${candidates.length} tools exceed the provider limit of ${limit}; listing ${definitions.length}, deferring ${deferred.size} behind ${searchName}/${callName}`);
    }
    definitions.push(...extra);
  };
  let refreshing: Promise<void> | undefined;
  /** Every definition and deferred schema again from the catalogs read. The
   * caller can append native tools such as ask_user to the definitions
   * array: those stay. */
  const rebuild = () => {
    const extra = definitions.filter(entry => !registered.has(entry.function.name)
      && entry.function.name !== searchName && entry.function.name !== callName);
    for (const entry of extra) reservedNames.add(entry.function.name);
    registered.clear();
    candidates.length = 0;
    for (const row of catalogs.values()) registerCatalog(row);
    publishDefinitions(extra);
  };
  const refreshCatalogs = async (callSignal: AbortSignal, newTurn = false): Promise<void> => {
    if (refreshing) await refreshing;
    const stale = [...catalogs.values()].filter(row => row.revision !== row.client.toolsRevision
      || (newTurn && row.name === "perspicax"));
    if (!stale.length) return;
    refreshing = (async () => {
      for (const row of stale) {
        const revision = row.client.toolsRevision;
        row.tools = await row.client.tools(AbortSignal.any([signal, callSignal]), tool => includeTool(row.name, tool),
          searchable.has(row.name) && row.name !== "agents" ? REMOTE_MCP_STARTUP_MS : STARTUP_MS);
        row.revision = revision;
      }
      rebuild();
    })();
    try { await refreshing; }
    catch (error) {
      registered.clear();
      deferred.clear();
      definitions.length = 0;
      await close();
      throw error;
    }
    finally { refreshing = undefined; }
  };
  try {
    if (signal.aborted) throw aborted();
    // Start independent servers concurrently; consume results in config order
    // so names and collision suffixes remain stable across startup timings.
    const mounts = await Promise.allSettled(servers.map(async ([name, descriptor]) => {
      if (signal.aborted || closed) throw aborted();
      // Every mounted MCP server can return images when the caller enables
      // image delivery, including custom servers. Text stays bounded below.
      const client = new ChatMcpClient(descriptor, computerUse);
      clients.push(client);
      started.set(name, client);
      // A searched server's three directory tools are already narrowed to
      // the selection by the proxy, which checks call_tool's target as well.
      const include = (tool: unknown) => includeTool(name, tool);
      // A searched URL server answers over the internet: its initialize and
      // whole tools/list get the URL budget; command servers keep theirs.
      const tools = await client.tools(signal, include, searchable.has(name) && name !== "agents" ? REMOTE_MCP_STARTUP_MS : STARTUP_MS);
      // Report an empty Local VM mount so the turn can explain the missing tools.
      if (!tools.length && scope === undefined && descriptor === integrations?.localComputer) throw new Error("The Local VM listed no tools");
      // Harness mounts are known by the descriptor the harness passed, never
      // by a name a configured server could also claim.
      // What the server is, for a grant: hashed, so no credential is kept.
      // A bridge into a machine minted a fresh bearer this turn, so its
      // grants last a turn, as a warm engine restarts for it (perTurn).
      const launch = createHash("sha256").update(JSON.stringify(descriptor)).digest("hex");
      return { name, client, launch, builtInBrowser: descriptor === integrations?.browser, agents: descriptor === integrations?.agents, data: descriptor === integrations?.data,
        computer: descriptor === integrations?.localComputer, owned: ownsToolResolution(descriptor), tools };
    }));
    for (const [index, mount] of mounts.entries()) {
      const configured = servers[index]![0];
      if (signal.aborted || closed) throw aborted();
      const skip = async (error: unknown) => {
        const reason = error instanceof Error ? error.message : "MCP server failed to start";
        skipped.push({ server: configured, reason });
        console.warn(`chat-mcp: skipping MCP server "${configured}" for this turn: ${reason}`);
        await started.get(configured)?.close().catch(() => {});
      };
      if (mount.status === "rejected") {
        if (!skippable.has(configured)) throw new Error(`MCP server "${configured}" didn't start: ${mount.reason instanceof Error ? mount.reason.message : "no reason given"}`);
        await skip(mount.reason);
        continue;
      }
      const catalog = { ...mount.value, revision: mount.value.client.toolsRevision };
      try { registerCatalog(catalog); }
      catch (error) {
        if (!skippable.has(catalog.name)) throw error;
        await skip(error);
        continue;
      }
      catalogs.set(catalog.name, catalog);
    }
    if (signal.aborted || closed) throw aborted();
    publishDefinitions();
  } catch (error) { await close(); throw error; }
  /** The upstream tool a call runs (see directoryCallTarget). */
  const target = (tool: { name: string; searched: boolean }, args: unknown) => tool.searched ? directoryCallTarget(tool.name, args) : tool.name;
  const validateTool = (name: string, args: unknown) => {
    if (closed || signal.aborted) throw new ChatToolSessionError("MCP session closed");
    const tool = registered.get(name);
    if (!tool) throw new Error(`The requested tool was not advertised for this turn.${closeFor(name)}`);
    const excluded = (runs: string | undefined) => scope !== undefined && runs !== undefined
      && !allowsTool(scope, { kind: "mcp", server: tool.server, name: runs });
    // A searched server's directory checks its own tools' arguments and
    // answers a mistake with guidance: a wrong name or a malformed search
    // ran nothing, and must not end the turn as a failed tool call.
    const directory = tool.searched && isDirectoryTool(tool.name);
    if (!directory && excluded(tool.name)) throw new Error("Tool selection excludes this tool");
    omitBlankDefaults(tool.builtInBrowser, tool.name, args);
    if (!object(args) || (!directory && !tool.schema(args))) {
      throw new Error(readsAddressOnly(tool, args) ? readOpenPageOnly(tool.server) : ARGUMENTS_MISFIT);
    }
    if (tool.searched && excluded(target(tool, args))) throw new Error("Tool selection excludes this tool");
  };
  /** #4527: the shown call with the id of the tool it runs (`toolId`). */
  const viewTool = (name: string, args: Record<string, unknown>): ChatToolCallView => {
    const shown = viewToolShown(name, args);
    const tool = registered.get(name);
    const runs = tool ? target(tool, args) : undefined;
    const toolId = tool && runs !== undefined ? mcpCallToolId(tool.server, runs, shown.input) : null;
    return toolId ? { ...shown, toolId } : shown;
  };
  const viewToolShown = (name: string, args: Record<string, unknown>): ChatToolCallView => {
    const tool = registered.get(name);
    const runs = tool ? target(tool, args) : name;
    // Sagax's own Data tools go to Sagax's approval path like any other
    // server (2026-10-16 security review): the person's rules, the safety
    // review and the security keys apply there, and a call that stays in the
    // bot's workspace is answered without a card (sagax-internal-tools.ts).
    if (runs === undefined) return { title: name, input: args, ask: false };
    // The agents server is otherwise pre-allowed. A write to the person's API
    // is not: Ask shows a card, the same as a tool that was not pre-allowed.
    if (tool?.agents) {
      if (openApiWrites.has(runs)) {
        const grant = JSON.stringify([tool.server, tool.launch, runs]);
        const direct = runs === tool.name;
        return {
          title: direct ? name : chatToolName(tool.server, runs),
          input: direct ? args : (object(args.arguments) ? args.arguments : {}),
          ask: true,
          grant,
          mcpTool: `${tool.server}__${runs}`,
        };
      }
      return { title: name, input: args, ask: false };
    }
    // Messages posts its own send card, including under Full access, and
    // reads only after the person turned Use Messages on. A broker card
    // would ask a second time.
    if (tool?.server === "messages") return { title: name, input: args, ask: false, ...(tool ? { mcpTool: `${tool.server}__${tool.name}` } : {}) };
    // "Always allow this session" covers this tool of this server as
    // launched, for this thread and bot only (openai-chat.ts keys the set).
    // The person's own computer has its own descriptor, so its grant is
    // never the sandbox's or another machine's.
    const grant = tool ? JSON.stringify([tool.server, tool.launch, runs]) : undefined;
    if (!tool?.searched || tool.name !== CALL_TOOL) return { title: name, input: args, ask: true, ...(grant ? { grant } : {}), ...(tool ? { mcpTool: `${tool.server}__${tool.name}` } : {}) };
    return { title: chatToolName(tool.server, runs), input: object(args.arguments) ? args.arguments : {}, ask: true, ...(grant ? { grant } : {}), mcpTool: `${tool.server}__${runs}` };
  };
  const closeFor = (name: string): string => {
    const found = name ? resolveServedTool(name, registered.keys()) : undefined;
    return found?.kind === "none" ? closeNamesSentence(found.close) : "";
  };
  const deferredCall = (args: unknown): { name: string; args: Record<string, unknown> } => {
    const named = object(args) && typeof args.name === "string" ? args.name : "";
    if (!object(args) || !named || !registered.has(named)) {
      throw new Error(`Unknown tool name; search with ${searchName} and pass a name it returned.${closeFor(object(args) && typeof args.name === "string" ? args.name : "")}`);
    }
    if (args.arguments !== undefined && !object(args.arguments)) throw new Error("arguments must be a JSON object");
    return { name: named, args: object(args.arguments) ? args.arguments : {} };
  };
  const search = (args: Record<string, unknown>): ChatToolResult => {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const count = typeof args.limit === "number" && Number.isInteger(args.limit) ? Math.min(DEFERRED_SEARCH_MAX, Math.max(1, args.limit)) : DEFERRED_SEARCH_DEFAULT;
    const catalog: CatalogTool[] = [...deferred.values()].map(({ function: tool }) => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters }));
    const matches = query ? bm25Ranker(query, catalog, count) as readonly CatalogTool[] : catalog.slice(0, count);
    if (!matches.length) return { ok: true, text: `No tool matches "${oneLine(query, 200)}". Try other words.` };
    const lines = matches.map((tool) => {
      const schema = JSON.stringify(tool.inputSchema);
      const input = schema.length <= DEFERRED_SCHEMA_CHARS ? `input schema: ${schema}` : `input: ${inputSignature(tool.inputSchema)}`;
      return `- ${tool.name}: ${oneLine(tool.description, 300)}\n  ${input}`;
    });
    return { ok: true, text: `Run one with ${callName} { "name": "<tool>", "arguments": { ... } }.\n${lines.join("\n")}` };
  };
  const validate = (asked: string, args: unknown) => {
    const name = asked;
    if (closed || signal.aborted) throw new ChatToolSessionError("MCP session closed");
    if (name === searchName) {
      if (!object(args) || typeof args.query !== "string") throw new Error("Pass a query string");
      return;
    }
    if (name === callName) {
      const call = deferredCall(args);
      return validateTool(call.name, call.args);
    }
    validateTool(name, args);
  };
  const view = (asked: string, args: Record<string, unknown>): ChatToolCallView => {
    const name = asked;
    if (name === searchName) return { title: name, input: args, ask: false };
    if (name === callName && object(args) && typeof args.name === "string" && registered.has(args.name)) {
      return viewTool(args.name, object(args.arguments) ? args.arguments : {});
    }
    return viewTool(name, args);
  };
  return {
    definitions, skipped, validate, view, close,
    detachAbort: () => {
      signal.removeEventListener("abort", cancel);
      // Validation/search and execute read the mount's lifetime signal too.
      // A former warm/turn signal no longer owns this retained transport.
      signal = new AbortController().signal;
    },
    resources: () => ({ pids: clients.flatMap(client => client.resourcePid() ? [client.resourcePid()!] : []), stopped: clients.every(client => !client.resourcePid()),
      bytes: Math.max(DEFERRED_CATALOG_BYTES, Buffer.byteLength(JSON.stringify(definitions)) + Buffer.byteLength(JSON.stringify([...deferred.values()]))) }),
    isClosed: () => closed,
    bindResultSave(folder, nextScrub) {
      saveFolder = folder;
      saveScrub = nextScrub;
    },
    refresh: callSignal => refreshCatalogs(callSignal, true),
    async execute(asked, args, callSignal, approve) {
      // the catalog is read again first, when its server said it changed
      await refreshCatalogs(callSignal);
      let name = asked;
      if (name === searchName) { validate(name, args); return search(args); }
      if (name === callName) {
        validate(name, args);
        const call = deferredCall(args);
        name = call.name;
        args = call.args;
      }
      validateTool(name, args);
      if (callSignal.aborted) { await close(); throw aborted(); }
      let tool = registered.get(name)!;
      try {
        process.stderr.write(resolvedServerLog(tool.server, tool.name));
        const callSignals = AbortSignal.any([signal, callSignal]);
        const runs = target(tool, args);
        // #4837: our own relays answer a renamed call with a proposal that
        // only this per-call challenge makes trusted; it never reaches a vendor.
        const challenge = tool.owned ? randomBytes(16).toString("hex") : undefined;
        const send = async (to: RegisteredTool, params: Record<string, unknown>, resolution?: string | false) => {
          try {
            return { result: await to.client.call("tools/call", params, callSignals, callTimeoutMs,
              { keepOnRpcError: true, ...(to.owned && resolution !== undefined ? { extra: { sagaxToolResolution: resolution } } : {}) }) };
          } catch (failure) {
            // the server answered "unknown tool": nothing ran and the session stays
            if (failure instanceof McpRpcFailure && runs !== undefined && isUnknownToolText(failure.detail, runs)) return { unknown: failure.detail };
            throw failure;
          }
        };
        const unknownAnswer = (close: readonly string[]): ChatToolResult =>
          ({ ok: false, text: `The tool ${oneLine(runs ?? tool.name, 100)} is not served by ${tool.server}.${closeNamesSentence(close)}` });
        const first = await send(tool, { name: tool.name, arguments: args }, challenge);
        let result: unknown;
        let proposed: string | undefined;
        if ("result" in first) {
          proposed = challenge ? proposalName(first.result, challenge, runs) : undefined;
          if (proposed === undefined && (challenge || unknownToolResultText(first.result, runs ?? "") === undefined)) result = first.result;
        } else if (challenge) {
          // an owned relay refreshed already and found no match: its close names are the answer
          return unknownAnswer(namesAfterClose(first.unknown));
        }
        if (result === undefined) {
          // Only this connection is listed, once; the answer decides nothing until it is read whole.
          let resolved = proposed;
          let close: string[] = [];
          let next = tool;
          let nextArgs = args;
          if (!tool.searched) {
            const row = catalogs.get(tool.server);
            if (!row || runs === undefined) return unknownAnswer([]);
            // a catalog that cannot be read whole decides nothing; the answer stays "unknown"
            try {
              row.tools = await row.client.tools(callSignals, entry => includeTool(row.name, entry), searchable.has(row.name) && row.name !== "agents" ? REMOTE_MCP_STARTUP_MS : STARTUP_MS);
              row.revision = row.client.toolsRevision;
              rebuild();
            } catch { if (callSignal.aborted) throw aborted(); return unknownAnswer([]); }
            const served = row.tools.flatMap(entry => object(entry) && typeof entry.name === "string" ? [entry.name] : []);
            close = closeServedNames(runs, served);
            const found = proposed === undefined ? resolveServedTool(runs, served) : { kind: "owned" as const, name: proposed };
            resolved = found.kind === "none" || !served.includes(found.name) ? undefined : found.name;
          }
          if (resolved === undefined || resolved === runs) return unknownAnswer(close);
          // schema and tool selection judge the name that would run
          let chatName: string | undefined;
          if (tool.searched) {
            if (scope !== undefined && !allowsTool(scope, { kind: "mcp", server: tool.server, name: resolved })) return { ok: false, text: "Tool selection excludes this tool" };
            nextArgs = { ...args, name: resolved };
          } else {
            chatName = [...registered].find(([, entry]) => entry.client === tool.client && entry.name === resolved)?.[0];
            if (chatName === undefined) return unknownAnswer(close);
            try { validateTool(chatName, args); }
            catch (failure) { return { ok: false, text: failure instanceof Error ? failure.message : "Tool arguments do not match the advertised input schema" }; }
            next = registered.get(chatName)!;
          }
          // a different name is a different tool: the person's usual approval decides
          const view = viewTool(chatName ?? name, nextArgs);
          if (!approve) return { ok: false, text: `The server now serves this tool as ${oneLine(resolved, 100)}; it was not run.` };
          const allowed = !view.ask || await approve(view);
          if (callSignal.aborted) throw aborted();
          if (!allowed) return { ok: false, text: "Permission denied or expired; the tool was not executed." };
          process.stderr.write(resolvedServerLog(next.server, resolved));
          // exactly one more try, with any further recovery switched off
          const again = await send(next, { name: tool.searched ? tool.name : resolved, arguments: tool.searched ? nextArgs : args }, false);
          if (!("result" in again) || unknownToolResultText(again.result, resolved) !== undefined) return unknownAnswer(close);
          result = again.result;
          tool = next;
        }
        if (signal.aborted || callSignal.aborted) throw aborted();
        if (!object(result) || !Array.isArray(result.content) || (result.isError !== undefined && typeof result.isError !== "boolean")) throw new Error("MCP tool returned an invalid result; execution outcome may be uncertain");
        const parts: string[] = [];
        const images: ChatImagePart[] = [];
        let unsupported = 0;
        for (const item of result.content) {
          if (!object(item) || typeof item.type !== "string" || (item.type === "text" && typeof item.text !== "string")) throw new Error("MCP tool returned invalid content; execution outcome may be uncertain");
          if (item.type === "text") parts.push(item.text as string);
          else if (computerUse && item.type === "image") images.push(chatImage(item));
          else unsupported += 1;
        }
        if (result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
        if (unsupported) parts.unshift(`[${unsupported} unsupported MCP content item(s) omitted. The operation may have taken effect, but its full result cannot be represented; inspect its state before retrying.]`);
        try { await refreshCatalogs(callSignal); }
        catch {
          // The operation already answered. Keep that evidence so a failed
          // discovery cannot turn a completed write into a request to retry.
          parts.push("[The tool completed, but refreshing its tool catalog failed. Its result above is final; do not repeat the operation. MCP tools are closed for this turn.]");
        }
        const body = parts.join("\n") || (images.length ? "Screenshot captured." : "(empty result)");
        const hint = tool.builtInBrowser ? loopbackNavigationHint(tool.name, args, body) : "";
        return { text: await savedOrBounded(body, chatToolName(tool.server, tool.name), saveFolder, saveScrub) + hint, ok: result.isError !== true && unsupported === 0,
          ...(images.length ? { images } : {}) };
      } catch (error) {
        const reason = error instanceof Error ? error.message : "MCP transport failed; execution outcome may be uncertain";
        if (signal.aborted || callSignal.aborted || closed) {
          await close();
          throw new ChatToolSessionError(reason);
        }
        // A tool error is a valid reply, so the server
        // stays. Any other failure ends that server for this turn, so a call
        // whose outcome is uncertain can't run twice on it, and every other
        // server carries on.
        if (error instanceof McpRpcFailure) return { ok: false, text: `${reason} That was the MCP server "${tool.server}".` };
        console.warn(`chat-mcp: MCP server "${tool.server}" stopped for this turn: ${reason}`);
        await tool.client.close().catch(() => {});
        return { ok: false, text: `${reason} That was the MCP server "${tool.server}". It is stopped for the rest of this turn; your other tools still work.` };
      }
    },
  };
}
