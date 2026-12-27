// A small MCP client for servers Sagax does not start itself: the
// current streamable HTTP transport and the older SSE one. It runs the
// Test button (prove the handshake, list the tools) and the stdio proxy
// (mcp-remote-proxy.ts) every engine except Claude Code reaches these
// servers through, so a bot's turn opens the connection with the same
// minimal handshake Test proved. It never logs a header value.
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

import type { RemoteMcpSpec } from "../contracts.ts";
import { isPublicDomainAddress } from "../custom-domain.ts";
import { guardedFetch, pinnedFetch, RedirectedAwayError } from "../public-fetch.ts";
import { parseRetryAfter } from "../usage/rate-limit-retry.ts";
import { reportBackgroundError } from "../background-error.ts";
import { EventEnvelope, tooLargeText, type SkippedMessage } from "./oversize-message.ts";
import { readHttpErrorDetail } from "./remote-error-detail.ts";

/** `moved`: the server redirects its requests to another server; nothing was
 * sent there and the message names that address. */
export type McpHttpFailure = "network" | "status" | "protocol" | "moved";

export class McpHttpError extends Error {
  readonly kind: McpHttpFailure;
  readonly status: number | undefined;
  /** The server's `WWW-Authenticate` challenge on a 401: where to sign in. */
  readonly wwwAuthenticate: string | undefined;
  /** A 429 or 503's Retry-After, in milliseconds. */
  readonly retryAfterMs: number | undefined;
  /** What the server said in the JSON body of a refused request, as sent: hide what is configured before showing it. */
  readonly responseDetail: string | undefined;
  /** JSON-RPC code from that same body, when the server sent a whole number. */
  readonly responseCode: number | undefined;

  constructor(kind: McpHttpFailure, message: string, status?: number, wwwAuthenticate?: string, retryAfterMs?: number, responseDetail?: string, responseCode?: number) {
    super(message);
    this.name = "McpHttpError";
    this.kind = kind;
    this.status = status;
    this.wwwAuthenticate = wwwAuthenticate;
    this.retryAfterMs = retryAfterMs;
    this.responseDetail = responseDetail;
    this.responseCode = responseCode;
  }
}

/** The server answered the request with a JSON-RPC error object: its own
 * code (when it gave a whole number) and its own words. Unlike the other
 * protocol failures these are the server's reply, which a caller may relay
 * to the engine once it has removed anything secret. */
export class McpRpcError extends McpHttpError {
  readonly code: number | undefined;
  readonly detail: string;

  constructor(code: number | undefined, detail: string) {
    super("protocol", `MCP error: ${detail}`);
    this.name = "McpRpcError";
    this.code = code;
    this.detail = detail;
  }
}

/** Bytes of one response (or one SSE stream) this client reads, for the
 * Test button and for the stdio proxy alike. Whop's official server answers
 * tools/list with 425 tools in 1.2 MB of JSON, its largest single tool alone
 * ~51 KB, so a 1 MB cap refused it outright. Still bounded: a server that
 * keeps talking cannot fill memory. */
export const MAX_REMOTE_MCP_BYTES = 32 * 1024 * 1024;
const PROTOCOL_VERSION = "2025-11-25";
/** Asked once more when a server explicitly refuses the revision above. */
const PRIOR_PROTOCOL_VERSION = "2025-06-18";

/** How long a URL server may take to initialize and list its tools, over
 * the internet: the Test button's budget, and a searched server's at a bot's
 * startup. Command servers start on this computer and keep 8 s. */
export const REMOTE_MCP_STARTUP_MS = 30_000;

/** The private environment record one remote-proxy mount reads its settings
 * from, when several mounts share one environment (Codex): only this name
 * reaches argv, never the address or a header value. */
export const REMOTE_MCP_CONFIG_ENV = /^SAGAX_REMOTE_MCP_CONFIG_[a-f0-9]{64}$/;

interface JsonRpcMessage {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** JSON-RPC code a server sends when the protocol revision it was offered is one it refuses. */
const REVISION_REFUSED = -32022;

/** The offered revision was refused: that code, whatever language the words use, or words that name the protocol
 * revision. Any other refusal stands. A later call is not asked again; only initialize uses this. */
function explicitVersionRefusal(error: unknown): boolean {
  const named = (text: string) => /protocol[\s_-]?version/i.test(text);
  if (error instanceof McpRpcError) return error.code === REVISION_REFUSED || named(error.detail);
  return error instanceof McpHttpError && error.kind === "status" && error.status === 400 && (error.responseCode === REVISION_REFUSED || named(error.responseDetail ?? ""));
}

/** Validate private proxy configuration without including secrets in errors. */
export function remoteMcpSpec(value: unknown): RemoteMcpSpec | undefined {
  if (!isRecord(value) || (value.type !== "http" && value.type !== "sse") || typeof value.url !== "string") return;
  try {
    const url = new URL(value.url);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return;
    const headers = value.headers ?? {};
    if (!isRecord(headers) || !Object.values(headers).every((header) => typeof header === "string")) return;
    new Headers(headers as Record<string, string>);
    // the address the check let through is kept only as a public address: a
    // spec that names any other is refused whole, never dialled by its name
    const address = value.address;
    if (address !== undefined && (typeof address !== "string" || !isIP(address) || !isPublicDomainAddress(address))) return;
    return { type: value.type, url: value.url, headers: headers as Record<string, string>, ...(address ? { address } : {}) };
  } catch { return; }
}

function unwrap(message: JsonRpcMessage): unknown {
  if (message.error !== undefined) {
    const detail = isRecord(message.error) && typeof message.error.message === "string" ? message.error.message : "request failed";
    const code = isRecord(message.error) && Number.isSafeInteger(message.error.code) ? message.error.code as number : undefined;
    throw new McpRpcError(code, detail);
  }
  return message.result;
}

function isResponse(message: JsonRpcMessage): boolean {
  return message.method === undefined && (Object.hasOwn(message, "result") || Object.hasOwn(message, "error"));
}

function parseMessage(text: string): JsonRpcMessage | JsonRpcMessage[] | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.filter(isRecord) as JsonRpcMessage[];
    return isRecord(parsed) ? (parsed as JsonRpcMessage) : null;
  } catch {
    return null;
  }
}

/** One SSE event: its type (default "message") and joined data lines. */
export interface SseEvent {
  event: string;
  data: string;
}

function parseSseBlock(block: string): SseEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  // An empty event type is the default one, as the event stream standard says.
  return data.length ? { event: event || "message", data: data.join("\n") } : null;
}

/** Read an event stream until the handler says stop, the server ends it,
 * or the signal fires. Bounded, so a chatty server cannot fill memory: by
 * default the cap bounds the stream's whole traffic in wire bytes, as one
 * request's reply needs. A long-lived stream (`perEventLimit`) is bounded
 * per event instead: each event, and the text read but not yet split into
 * events, may hold at most the cap in UTF-8 bytes, so it is never cut once
 * its total traffic passes the cap. Exported for tests. */
export async function readSse(
  response: Response,
  signal: AbortSignal,
  onEvent: (event: SseEvent) => "stop" | undefined,
  maxBytes = MAX_REMOTE_MCP_BYTES,
  /** One POST's reply: a stateless server may hang up right after its last
   * event, leaving off the closing blank line. */
  lastEventAtEnd = false,
  /** The long-lived shared stream: the cap applies to each event and to the
   * undrained tail, not to the connection's whole traffic. */
  perEventLimit = false,
  /** #9768, with `perEventLimit`: skip an event over the cap and keep the
   * stream, instead of failing it. */
  onOversized?: (message: SkippedMessage) => void,
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new McpHttpError("protocol", "empty event stream");
  const decoder = new TextDecoder();
  let buffer = "";
  // A CRLF split between two chunks: the LF that opens the next chunk ends
  // the line the CR already ended, not a second (blank) line.
  let afterCr = false;
  /** Default mode: wire bytes read so far. */
  let total = 0;
  /** `perEventLimit`: UTF-8 bytes of `buffer`, the undrained tail. */
  let held = 0;
  let skipped: EventEnvelope | undefined;
  const onAbort = () => void reader.cancel().catch(reportBackgroundError);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        const last = lastEventAtEnd ? parseSseBlock((buffer + decoder.decode()).replace(/\r\n?/g, "\n")) : null;
        if (last) onEvent(last);
        return;
      }
      if (!perEventLimit) {
        total += value.byteLength;
        if (total > maxBytes) throw new McpHttpError("protocol", "event stream too large");
      }
      const chunk = decoder.decode(value, { stream: true });
      if (chunk) {
        const start = afterCr && chunk.startsWith("\n") ? 1 : 0;
        afterCr = chunk.endsWith("\r");
        const text = chunk.slice(start).replace(/\r\n?/g, "\n");
        buffer += text;
        if (perEventLimit) held += Buffer.byteLength(text);
      }
      if (skipped) {
        const end = buffer.indexOf("\n\n");
        // A last "\n" may be half of the blank line that ends the event.
        const upTo = end !== -1 ? end : buffer.length - (buffer.endsWith("\n") ? 1 : 0);
        skipped.push(buffer.slice(0, upTo));
        buffer = buffer.slice(end !== -1 ? end + 2 : upTo);
        held = Buffer.byteLength(buffer);
        if (end === -1) continue;
        onOversized!(skipped.result());
        skipped = undefined;
      }
      let separator: number;
      while ((separator = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        if (perEventLimit) {
          const blockBytes = Buffer.byteLength(block);
          held -= blockBytes + 2;
          if (blockBytes > maxBytes) {
            if (!onOversized) throw new McpHttpError("protocol", "event stream too large");
            const envelope = new EventEnvelope();
            envelope.push(block);
            onOversized(envelope.result());
            continue;
          }
        }
        const event = parseSseBlock(block);
        if (event && onEvent(event) === "stop") {
          return;
        }
      }
      // Checked once complete events are drained: only what is still held
      // counts, so one read carrying many small events is not refused.
      if (perEventLimit && held > maxBytes) {
        if (!onOversized) throw new McpHttpError("protocol", "event stream too large");
        skipped = new EventEnvelope();
        const upTo = buffer.length - (buffer.endsWith("\n") ? 1 : 0);
        skipped.push(buffer.slice(0, upTo));
        buffer = buffer.slice(upTo);
        held = buffer.length;
      }
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    void reader.cancel().catch(reportBackgroundError);
    reader.releaseLock();
  }
}

async function readBounded(response: Response, maxBytes = MAX_REMOTE_MCP_BYTES): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new McpHttpError("protocol", "response too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(reportBackgroundError);
    reader.releaseLock();
  }
}

function drain(response: Response): void {
  void response.body?.cancel().catch(reportBackgroundError);
}

/** The failure for a request the server refused: its status, its sign-in challenge, how long it asks to wait, and what
 * it said in a JSON body. */
async function refused(response: Response, signal: AbortSignal): Promise<McpHttpError> {
  const body = await readHttpErrorDetail(response, signal);
  return new McpHttpError("status", `HTTP ${response.status}`, response.status, response.headers.get("www-authenticate") ?? undefined, parseRetryAfter(response.headers.get("retry-after")), body?.detail, body?.code);
}

export class RemoteMcpClient {
  private readonly target: RemoteMcpSpec;
  private readonly fetchImpl: typeof fetch;
  private readonly maxBytes: number;
  private readonly onNotification: ((message: JsonRpcMessage) => void) | undefined;
  private sessionId: string | null = null;
  private protocolVersion: string | null = null;
  private discoveryMeta?: Record<string, unknown>;
  private nextId = 1;
  private closed = false;
  /** Legacy SSE: one long GET stream carries every response. */
  private readonly pending = new Map<number, Pending>();
  private sseEndpoint: Promise<string> | null = null;
  private readonly sseAbort = new AbortController();
  /** Legacy SSE reconnect (#1732): each GET stream has a generation, so a
   * stale stream's end never clears a newer one. After a cut the next
   * request runs initialize again on the new stream, shared by concurrent
   * callers, before it sends its own frame once. */
  private sseGeneration = 0;
  private sseNeedsInitialize = false;
  private sseInitializing: Promise<unknown> | null = null;
  private clientName: string | null = null;

  constructor(target: RemoteMcpSpec, options: { fetch?: typeof fetch; maxBytes?: number; onNotification?: (message: JsonRpcMessage) => void } = {}) {
    this.target = target;
    // a server the address check let through at one address is connected
    // there, its redirects inside its origin included (public-fetch.ts)
    this.fetchImpl = options.fetch ?? (target.address ? pinnedFetch(target.url, target.address) : (input, init) => guardedFetch(input, init ?? {}));
    this.maxBytes = options.maxBytes ?? MAX_REMOTE_MCP_BYTES;
    this.onNotification = options.onNotification;
  }

  /** The MCP handshake: initialize, then the initialized notification. */
  initialize(clientName: string, signal: AbortSignal): Promise<unknown> {
    this.clientName = clientName;
    if (this.target.type !== "sse") return this.initializeSession(clientName, signal);
    if (this.sseInitializing) return this.sseInitializing;
    const operation = this.initializeSession(clientName, signal);
    this.sseInitializing = operation;
    const finished = () => { if (this.sseInitializing === operation) this.sseInitializing = null; };
    void operation.then(finished, finished).catch(reportBackgroundError);
    return operation;
  }

  private async initializeSession(clientName: string, signal: AbortSignal): Promise<unknown> {
    const handshake = (revision: string) => ({
      protocolVersion: revision,
      capabilities: {},
      clientInfo: { name: clientName, version: "1" },
    });
    let result: unknown;
    try {
      result = await this.request("initialize", handshake(PROTOCOL_VERSION), signal);
    } catch (error) {
      // One more try, with the previous revision, only when the server says the revision is what it refused.
      // A server that answers with an older revision does not throw, so a connection it already accepted is not opened again.
      if (!explicitVersionRefusal(error)) throw error;
      result = await this.request("initialize", handshake(PRIOR_PROTOCOL_VERSION), signal);
    }
    this.discoveryMeta = undefined;
    const generation = this.sseGeneration;
    // Only a revision shaped like one goes on later requests: the answer is the server's text, and it becomes a header.
    if (isRecord(result) && typeof result.protocolVersion === "string" && /^\d{4}-\d{2}-\d{2}$/.test(result.protocolVersion)) this.protocolVersion = result.protocolVersion;
    await this.notify("notifications/initialized", undefined, signal);
    if (this.target.type === "sse") {
      if (!this.sseEndpoint || generation !== this.sseGeneration) throw new McpHttpError("network", "event stream ended during initialize");
      this.sseNeedsInitialize = false;
    }
    return result;
  }

  // Discovery identifies the session even on catalog pages built by the proxy.
  // Request-specific fields such as progressToken belong to one exchange only.
  private acceptDiscovery(params: unknown): void {
    if (!isRecord(params) || !isRecord(params._meta)) return;
    const versionKey = "io.modelcontextprotocol/protocolVersion";
    const fields: Record<string, unknown> = {};
    for (const key of [versionKey, "io.modelcontextprotocol/clientInfo", "io.modelcontextprotocol/clientCapabilities"]) {
      if (Object.hasOwn(params._meta, key)) fields[key] = params._meta[key];
    }
    if (!Object.keys(fields).length) return;
    const version = fields[versionKey];
    if (typeof version === "string" && /^\d{4}-\d{2}-\d{2}$/.test(version) && (!this.protocolVersion || version > this.protocolVersion)) {
      this.protocolVersion = version;
    }
    this.discoveryMeta = fields;
  }

  request(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new McpHttpError("protocol", "client closed"));
    if (signal.aborted) return Promise.reject(new McpHttpError("network", "aborted"));
    // A failed call is never replayed. A later request establishes a new
    // session and its handshake before sending that new request once.
    if (this.target.type === "sse" && method !== "initialize" && this.clientName && (this.sseNeedsInitialize || this.sseInitializing)) {
      return (this.sseInitializing ?? this.initialize(this.clientName, signal)).then(() => this.request(method, params, signal));
    }
    if (this.discoveryMeta && method !== "initialize" && method !== "server/discover") {
      const input = isRecord(params) ? params : {};
      params = { ...input, _meta: { ...(isRecord(input._meta) ? input._meta : {}), ...this.discoveryMeta } };
    }
    const id = this.nextId++;
    const frame = { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
    const onAbort = () => {
      void this.notify("notifications/cancelled", { requestId: id, reason: "Request cancelled" }, AbortSignal.timeout(2_000)).catch(reportBackgroundError);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const reply = this.target.type === "sse" ? this.sseRequest(id, frame, signal) : this.streamableRequest(id, frame, signal);
    const result = reply.finally(() => signal.removeEventListener("abort", onAbort));
    if (method !== "server/discover") return result;
    return result.then(answer => {
      this.acceptDiscovery(params);
      return answer;
    });
  }

  async notify(method: string, params: unknown, signal: AbortSignal): Promise<void> {
    if (this.closed) throw new McpHttpError("protocol", "client closed");
    const frame = { jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) };
    if (this.target.type === "sse") {
      await this.ssePost(frame, signal);
      return;
    }
    const response = await this.post(this.target.url, frame, signal);
    drain(response);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.sseAbort.abort();
    for (const entry of this.pending.values()) entry.reject(new McpHttpError("network", "client closed"));
    this.pending.clear();
    // Streamable HTTP: tell the server its session is over. Best effort —
    // many servers answer 405 here, and a probe has nothing left to lose.
    if (this.sessionId && this.target.type !== "sse") {
      try {
        const headers = this.headers();
        headers.set("mcp-session-id", this.sessionId);
        const response = await this.fetchImpl(this.target.url, { method: "DELETE", headers, signal: AbortSignal.timeout(2_000) });
        drain(response);
      } catch {
        // the session lapses on its own
      }
    }
  }

  private headers(): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(this.target.headers)) headers.set(name, value);
    headers.set("accept", "application/json, text/event-stream");
    if (this.sessionId) headers.set("mcp-session-id", this.sessionId);
    if (this.protocolVersion) headers.set("mcp-protocol-version", this.protocolVersion);
    return headers;
  }

  private async post(url: string, frame: unknown, signal: AbortSignal): Promise<Response> {
    const headers = this.headers();
    headers.set("content-type", "application/json");
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "POST", headers, body: JSON.stringify(frame), signal });
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof RedirectedAwayError) throw new McpHttpError("moved", error.message);
      throw new McpHttpError("network", "request failed");
    }
    if (!response.ok) throw await refused(response, signal);
    const session = response.headers.get("mcp-session-id");
    if (session) this.sessionId = session;
    return response;
  }

  // ── streamable HTTP: each request is one POST; the answer is JSON or a
  //    short event stream that carries the response among server messages ──
  private async streamableRequest(id: number, frame: unknown, signal: AbortSignal): Promise<unknown> {
    const response = await this.post(this.target.url, frame, signal);
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type.startsWith("application/json")) {
      const parsed = parseMessage(await readBounded(response, this.maxBytes));
      this.deliverNotifications(parsed);
      const message = (Array.isArray(parsed) ? parsed : parsed ? [parsed] : []).find((entry) => entry.id === id && isResponse(entry));
      if (!message) throw new McpHttpError("protocol", "response did not answer the request");
      return unwrap(message);
    }
    if (type.startsWith("text/event-stream")) {
      let found: JsonRpcMessage | undefined;
      await readSse(response, signal, (event) => {
        if (event.event !== "message") return undefined;
        const parsed = parseMessage(event.data);
        this.deliverNotifications(parsed);
        const message = (Array.isArray(parsed) ? parsed : parsed ? [parsed] : []).find((entry) => entry.id === id && isResponse(entry));
        if (!message) return undefined;
        found = message;
        return "stop";
      }, this.maxBytes, true);
      if (signal.aborted) throw new McpHttpError("network", "aborted");
      if (!found) throw new McpHttpError("protocol", "event stream ended without the response");
      return unwrap(found);
    }
    drain(response);
    throw new McpHttpError("protocol", "unexpected content type");
  }

  // ── legacy SSE: a GET opens the stream, its first event names where to
  //    POST, and every response comes back over the stream ──
  private openSseStream(signal: AbortSignal): Promise<string> {
    if (this.sseEndpoint) return this.sseEndpoint;
    const generation = ++this.sseGeneration;
    const connection = new AbortController();
    const abortOpening = () => connection.abort();
    const abortConnection = () => connection.abort();
    signal.addEventListener("abort", abortOpening, { once: true });
    this.sseAbort.signal.addEventListener("abort", abortConnection, { once: true });
    if (signal.aborted || this.sseAbort.signal.aborted) connection.abort();
    this.sseEndpoint = new Promise<string>((resolveEndpoint, rejectEndpoint) => {
      let settled = false;
      const fail = (error: Error) => {
        signal.removeEventListener("abort", abortOpening);
        this.sseAbort.signal.removeEventListener("abort", abortConnection);
        connection.abort();
        if (generation !== this.sseGeneration) return;
        // Drop the cached endpoint so the next call opens a fresh GET
        // instead of POSTing to a dead stream (#1732).
        this.sseEndpoint = null;
        this.sessionId = null;
        this.sseNeedsInitialize = !this.closed && this.clientName !== null;
        if (!settled) {
          settled = true;
          rejectEndpoint(error);
        }
        for (const entry of this.pending.values()) entry.reject(error);
        this.pending.clear();
      };
      const headers = this.headers();
      headers.set("accept", "text/event-stream");
      // the caller's signal covers the opening; once open, the stream lives
      // until close(), because later requests are answered on it
      Promise.resolve().then(() => this.fetchImpl(this.target.url, { method: "GET", headers, signal: connection.signal }))
        .then(async (response) => {
          if (!response.ok) throw await refused(response, connection.signal);
          await readSse(response, connection.signal, (event) => {
            if (event.event === "endpoint") {
              if (!settled) {
                // The posts of a stream go where its server lives: an endpoint
                // on another origin is refused, so no stream can send this
                // client's posts (and the headers they carry) anywhere else.
                const origin = new URL(this.target.url).origin;
                let endpoint: URL;
                try { endpoint = new URL(event.data, this.target.url); }
                catch { throw new McpHttpError("protocol", "invalid endpoint event"); }
                if (endpoint.origin !== origin) throw new McpHttpError("protocol", "event stream endpoint changed origin");
                settled = true;
                signal.removeEventListener("abort", abortOpening);
                resolveEndpoint(endpoint.href);
              }
              return undefined;
            }
            if (event.event !== "message") return undefined;
            const parsed = parseMessage(event.data);
            this.deliverNotifications(parsed);
            for (const message of Array.isArray(parsed) ? parsed : parsed ? [parsed] : []) {
              if (!isResponse(message)) continue;
              const entry = typeof message.id === "number" ? this.pending.get(message.id) : undefined;
              if (!entry) continue;
              this.pending.delete(message.id as number);
              try {
                entry.resolve(unwrap(message));
              } catch (error) {
                entry.reject(error instanceof Error ? error : new McpHttpError("protocol", String(error)));
              }
            }
            return undefined;
          }, this.maxBytes, false, /* perEventLimit */ true, (message) => this.oversizedEvent(message));
          fail(new McpHttpError("network", "event stream ended"));
        })
        .catch((error: unknown) => {
          fail(error instanceof McpHttpError ? error : new McpHttpError("network", "event stream failed"));
        });
    });
    return this.sseEndpoint;
  }

  /** #9768: an answer over the size limit fails its own request; the stream
   * stays open. One that names no request fails those waiting. */
  private oversizedEvent({ id, method }: SkippedMessage): void {
    const tooLarge = new McpHttpError("protocol", tooLargeText(this.maxBytes));
    if (method) {
      if (id !== undefined) this.deliverNotifications({ id, method: "oversized" });
      return;
    }
    for (const [waiting, entry] of this.pending) {
      if (id !== undefined && waiting !== id) continue;
      this.pending.delete(waiting);
      entry.reject(tooLarge);
    }
  }

  private async ssePost(frame: unknown, signal: AbortSignal): Promise<void> {
    const endpoint = await this.openSseStream(signal);
    const response = await this.post(endpoint, frame, signal);
    drain(response);
  }

  private sseRequest(id: number, frame: unknown, signal: AbortSignal): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        reject(new McpHttpError("network", "aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: (value) => {
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        reject: (error) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      });
      this.ssePost(frame, signal).catch((error: unknown) => {
        this.pending.delete(id);
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new McpHttpError("network", String(error)));
      });
    });
  }

  /** Server messages that are not this client's responses: notifications
   * go to the caller; a ping is answered, as every MCP party must; any other
   * request (elicitation, sampling, roots…) is refused at once, since this
   * client offers none of them. Left unanswered, a server waiting on one
   * holds its own reply until the call times out. */
  private deliverNotifications(parsed: JsonRpcMessage | JsonRpcMessage[] | null): void {
    for (const message of Array.isArray(parsed) ? parsed : parsed ? [parsed] : []) {
      if (typeof message.method !== "string") continue;
      if (message.id === undefined) this.onNotification?.(message);
      else if (typeof message.id === "string" || typeof message.id === "number") void this.answerRequest(message.id, message.method).catch(reportBackgroundError);
    }
  }

  private async answerRequest(id: string | number, method: string): Promise<void> {
    if (this.closed) return;
    const frame = method === "ping"
      ? { jsonrpc: "2.0", id, result: {} }
      : { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not supported by this client" } };
    try {
      if (this.target.type === "sse") await this.ssePost(frame, AbortSignal.timeout(10_000));
      else drain(await this.post(this.target.url, frame, AbortSignal.timeout(10_000)));
    } catch {
      // the server's own timeout ends what it was waiting for
    }
  }
}

// ── plain http:// through the person's HTTP_PROXY ──
// Node's own env-proxy mode is kept off for an http:// server (Node 24's
// fetch hangs on a plain request sent through it; mcp-gate-config.ts), yet
// an internal http:// server may be reachable only through that proxy, as
// it was for an engine's own client. So such a request is sent to the proxy
// itself, in absolute form, the way curl and the engines do. https:// stays
// with fetch and its CONNECT tunnel.

/** Hosts never sent through a proxy: this computer. */
function isLoopback(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** Whether NO_PROXY (curl's rules: names match themselves and subdomains,
 * IP literals match same-family CIDR entries, `*` matches all, and a port
 * must match) or loopback keeps `target` off the proxy. */
export function bypassesProxy(target: URL, noProxy: string): boolean {
  const host = target.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isLoopback(host)) return true;
  const port = target.port || (target.protocol === "https:" ? "443" : "80");
  for (const raw of noProxy.split(/[\s,]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    const cidr = /^([^/%]+)\/(\d+)$/.exec(entry);
    if (cidr) {
      const family = isIP(cidr[1]!);
      const prefix = Number(cidr[2]);
      if (family && isIP(host) === family && prefix <= (family === 4 ? 32 : 128)) {
        const type = family === 4 ? "ipv4" : "ipv6";
        const subnet = new BlockList();
        subnet.addSubnet(cidr[1]!, prefix, type);
        if (subnet.check(host, type)) return true;
      }
      continue;
    }
    const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(entry);
    const hostPort = !bracketed && entry.split(":").length === 2 ? entry.split(":") : undefined;
    const name = (bracketed?.[1] ?? hostPort?.[0] ?? entry).replace(/^\*?\./, "");
    const entryPort = bracketed?.[2] ?? hostPort?.[1];
    if (entryPort && entryPort !== port) continue;
    if (name && (host === name || host.endsWith(`.${name}`))) return true;
  }
  return false;
}

/** A fetch that sends plain http:// requests through `env`'s HTTP proxy
 * (http_proxy, then HTTP_PROXY) unless NO_PROXY or loopback exempts them;
 * everything else goes to `fallback`, by default the `guardedFetch` every
 * other connection uses. Undefined when no HTTP proxy is set.
 *
 * A redirect that stays on the origin of its request (the usual 307 from
 * `/mcp` to `/mcp/`) is followed, as `guardedFetch` follows one, at most
 * `MAX_PROXY_REDIRECTS` times; one that leaves that origin comes back as it
 * arrived, and the caller's headers never go anywhere else. */
export function plainHttpProxyFetch(env: Record<string, string | undefined>, fallback: typeof fetch = (input, init) => guardedFetch(input, init ?? {})): typeof fetch | undefined {
  const configured = env.http_proxy || env.HTTP_PROXY;
  if (!configured) return undefined;
  let proxy: URL;
  try {
    proxy = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(configured) ? configured : `http://${configured}`);
    if (proxy.protocol !== "http:" && proxy.protocol !== "https:") return undefined;
  } catch { return undefined; }
  const noProxy = [env.no_proxy, env.NO_PROXY].filter(Boolean).join(",");
  const authorization = proxy.username
    ? `Basic ${Buffer.from(`${proxyField(proxy.username)}:${proxyField(proxy.password)}`).toString("base64")}`
    : undefined;
  const proxied = async (input: string | URL | Request, init: RequestInit = {}, hops = 0): Promise<Response> => {
    const target = new URL(input instanceof Request ? input.url : String(input));
    const body = init.body;
    if (input instanceof Request || target.protocol !== "http:" || bypassesProxy(target, noProxy) || (body != null && typeof body !== "string")) {
      return fallback(input, init);
    }
    const response = await sendThroughProxy(proxy, authorization, target, init);
    const next = sameOriginRedirect(response, target, init, hops);
    if (!next) return response;
    await response.body?.cancel().catch(() => undefined);
    return proxied(next.url, next.init, hops + 1);
  };
  return proxied as typeof fetch;
}

const PROXY_REDIRECTS = new Set([301, 302, 303, 307, 308]);
function proxyField(raw: string): string {
  try { return decodeURIComponent(raw.replace(/%(?![\da-f]{2})/gi, "%25")); }
  catch { return raw; }
}

/** How many redirects inside one origin the proxy fetch follows. */
export const MAX_PROXY_REDIRECTS = 3;

/** The request a redirect asks for, when it stays on the origin of the one
 * that was answered; null to hand the answer back as it is. A 307 or a 308
 * asks again with the same method and body; the others, as fetch reads them,
 * with a GET and no body. */
function sameOriginRedirect(response: Response, target: URL, init: RequestInit, hops: number): { url: URL; init: RequestInit } | null {
  if (!PROXY_REDIRECTS.has(response.status) || hops >= MAX_PROXY_REDIRECTS || init.redirect === "manual" || init.redirect === "error") return null;
  const location = response.headers.get("location");
  let next: URL;
  try { next = new URL(location ?? "", target); } catch { return null; }
  if (!location || next.origin !== target.origin) return null;
  const keeps = response.status === 307 || response.status === 308 || (init.method ?? "GET").toUpperCase() === "HEAD";
  return { url: next, init: keeps ? init : { ...init, method: "GET", body: null } };
}

/** One plain http:// request, in absolute form, to the proxy. */
function sendThroughProxy(proxy: URL, authorization: string | undefined, target: URL, init: RequestInit): Promise<Response> {
  const body = init.body as string | null | undefined;
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, name) => { headers[name] = value; });
  headers.host = target.host;
  if (authorization) headers["proxy-authorization"] = authorization;
  if (typeof body === "string") headers["content-length"] = String(Buffer.byteLength(body));
  else delete headers["content-length"];
  return new Promise<Response>((resolve, reject) => {
    const send = proxy.protocol === "https:" ? httpsRequest : httpRequest;
    const request = send({
      host: proxy.hostname.replace(/^\[|\]$/g, ""),
      port: proxy.port || (proxy.protocol === "https:" ? 443 : 80),
      method: init.method ?? "GET",
      path: target.href,
      headers,
      ...(init.signal ? { signal: init.signal } : {}),
    });
    request.on("response", (response: IncomingMessage) => {
      const status = response.statusCode ?? 502;
      const received = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) received.append(name, entry);
      }
      const empty = status === 204 || status === 205 || status === 304;
      if (empty) response.resume();
      try {
        resolve(new Response(empty ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, statusText: response.statusMessage, headers: received }));
      } catch (error) {
        response.destroy();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    request.on("error", reject);
    request.end(body ?? undefined);
  });
}
