// #6093: the minimal stdio JSON-RPC 2.0 MCP client, moved out of the pi
// extension so every production MCP stream reads frames the same way. It ran
// its own newline loop before; now it reads through the shared frame reader
// (./stdio-frame-reader.ts), which splits on "\n" only — node:readline's
// U+2028/U+2029 cuts do not apply, and a frame or a multi byte character cut
// across chunks stays whole.
//
// The 32 MB ceiling covers complete and unfinished frames. A final
// unterminated response is delivered when stdout drains.
import { type ChildProcessWithoutNullStreams } from "node:child_process";

import { spawnChild } from "../process/spawn-helper.ts";
import { REMOTE_MCP_STARTUP_MS } from "./mcp-http.ts";
import { joinTextRuns, mcpContentToPiContent, type PiToolContent } from "./mcp-tool-content.ts";
import { tooLargeText, type SkippedMessage } from "./oversize-message.ts";
import { attachStdioFrameReader, type AttachedStdioFrames } from "./stdio-frame-reader.ts";
import { withoutSignIns } from "../drivers/pi-sign-in-env.ts";

const MCP_STARTUP_TIMEOUT_MS = 8_000;
export const MCP_TOOL_TIMEOUT_MS = 10 * 60_000;
const MCP_MAX_LIST_PAGES = 100;
const MCP_MAX_FRAME_BYTES = 32 * 1024 * 1024;
const TOOL_OUTPUT_MAX_BYTES = 50 * 1024;
const TOOL_OUTPUT_MAX_LINES = 2_000;

export interface McpServerDef {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** "local-computer" marks the user's real host desktop: every tool on such
   * a server is gated behind a permission card before it executes. Full
   * also confirms (#1982); Sagax's gate Full-approves unless a rule holds. */
  scope?: string;
  /** A URL server behind the remote proxy's tool directory: a big catalog
   * arrives as search_tools, describe_tool and call_tool (mcp-directory.ts). */
  directory?: boolean;
  /** #1276: a catalog searched by the gate, or the agents catalog in a
   * compact prompt: the same three tools, read the same way as a directory's
   * (call_tool is the tool it runs, for the tool scope and the card). */
  searched?: boolean;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export type { PiToolContent };

export function truncateToolText(text: string): string {
  const lines = text.split("\n");
  const lineLimited = lines.slice(0, TOOL_OUTPUT_MAX_LINES).join("\n");
  const bytes = Buffer.from(lineLimited, "utf8");
  let byteEnd = Math.min(bytes.length, TOOL_OUTPUT_MAX_BYTES);
  // Avoid returning a replacement character when the byte limit lands in the
  // middle of a UTF-8 code point.
  while (byteEnd > 0 && byteEnd < bytes.length && (bytes[byteEnd] & 0xc0) === 0x80) byteEnd -= 1;
  const content = bytes.subarray(0, byteEnd).toString("utf8");
  const truncatedByLines = lines.length > TOOL_OUTPUT_MAX_LINES;
  const truncatedByBytes = bytes.length > TOOL_OUTPUT_MAX_BYTES;
  if (!truncatedByLines && !truncatedByBytes) return content;
  const reasons = [
    ...(truncatedByLines ? [`${TOOL_OUTPUT_MAX_LINES}-line limit`] : []),
    ...(truncatedByBytes ? [`${TOOL_OUTPUT_MAX_BYTES / 1024}KB limit`] : []),
  ];
  return `${content}\n\n[MCP output truncated: ${reasons.join(" and ")}. Refine the request for less output.]`;
}

/** A minimal stdio JSON-RPC 2.0 MCP client, matched to Sagax's
 * newline-delimited house protocol. */
export class StdioMcp {
  private readonly def: McpServerDef;
  private child?: ChildProcessWithoutNullStreams;
  private reconnecting?: Promise<void>;
  private frames?: AttachedStdioFrames;
  private nextId = 1;
  private disposed = false;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  /** A searched URL server answers over the internet: initialize and its
   * whole tools/list share one longer budget. Others keep 8 s for each. */
  private readonly remote: boolean;
  private listDeadline: number | undefined;
  private catalogVersion = 0;

  toolsVersion(): number { return this.catalogVersion; }

  constructor(def: McpServerDef) {
    this.remote = def.directory === true;
    this.def = def;
    this.start();
  }

  private start(): void {
    const def = this.def;
    const child = spawnChild(def.command, def.args ?? [], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...withoutSignIns(process.env), ...def.env },
    });
    this.child = child;
    // A late close from a failed process must not tear down its replacement.
    const disconnect = (error: Error) => {
      if (this.child === child) this.closeWithError(error);
    };
    child.stderr.on("data", () => {
      /* best-effort drain so a chatty server never blocks */
    });
    // #6093: the shared frame reader. The byte ceiling runs on the raw bytes
    // of each frame before it is decoded or delivered, and a frame that grows
    // past it while still unfinished halts the stream too.
    const frames = attachStdioFrameReader(child.stdout, (frame) => this.onFrame(frame), undefined, {
      maxFrameBytes: MCP_MAX_FRAME_BYTES,
      onOversizedFrame: (message) => this.onOversized(message),
    });
    this.frames = frames;
    child.on("error", disconnect);
    // Exit can precede the last stdout bytes. Close follows stdio drain.
    child.on("close", (code) => {
      frames.close();
      disconnect(new Error(`MCP server exited (code ${code ?? "?"})`));
    });
    // A write to a dead child errors asynchronously on the stream; an
    // unhandled stream error would kill the pi process (the same hazard
    // spawnCli documents for driver-spawned children in procs.ts).
    child.stdin.on("error", () => disconnect(new Error("MCP server stdin closed")));
  }

  private failAll(err: Error): void {
    for (const [, p] of this.pending) p.reject(err);
    this.pending.clear();
  }

  private closeWithError(err: Error): void {
    const child = this.child;
    if (!child) return;
    this.child = undefined;
    this.failAll(err);
    this.frames?.close();
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }

  /** #9768: an answer over the size limit fails its own request; the server
   * stays connected. One that names no request fails those waiting. */
  private onOversized({ id, method }: SkippedMessage): void {
    const tooLarge = new Error(tooLargeText(MCP_MAX_FRAME_BYTES));
    // The server's own request: answered as any other it sends.
    if (method) {
      if (id !== undefined) this.onFrame(JSON.stringify({ id, method: "oversized" }));
    } else if (id === undefined) {
      this.failAll(tooLarge);
    } else if (typeof id === "number") {
      this.pending.get(id)?.reject(tooLarge);
      this.pending.delete(id);
    }
  }

  private onFrame(frame: string): void {
    let msg: { id?: unknown; method?: unknown; error?: { message?: string }; result?: unknown };
    try {
      msg = JSON.parse(frame);
    } catch {
      return;
    }
    if (typeof msg.id === "number" && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message ?? "MCP error"));
      else p.resolve(msg.result);
      return;
    }
    // This minimal client does not implement server→client requests. Reply
    // explicitly instead of leaving a conforming server waiting forever.
    if (msg.id !== undefined && typeof msg.method === "string") {
      try {
        this.write({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Client method not supported" } });
      } catch (err) {
        this.closeWithError(err instanceof Error ? err : new Error(String(err)));
        return;
      }
    }
    if (msg.method === "notifications/tools/list_changed") this.catalogVersion += 1;
  }

  private write(frame: unknown): void {
    if (!this.child || this.child.stdin.destroyed || !this.child.stdin.writable) {
      throw new Error("MCP server stdin is closed");
    }
    this.child.stdin.write(JSON.stringify(frame) + "\n");
  }

  private call(method: string, params: unknown, timeoutMs: number | undefined, signal?: AbortSignal): Promise<unknown> {
    if (this.disposed) return Promise.reject(new Error("MCP client is closed"));
    if (signal?.aborted) return Promise.reject(new Error(`MCP ${method} aborted`));

    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };
      const cancel = (reason: string) => {
        this.pending.delete(id);
        try {
          this.notify("notifications/cancelled", { requestId: id, reason });
        } catch {
          /* the transport may already be gone */
        }
        settle(() => reject(new Error(reason)));
      };
      const onAbort = () => cancel(`MCP ${method} aborted`);
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => cancel(`MCP ${method} timed out after ${timeoutMs}ms`), timeoutMs);
      timer?.unref?.();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: (value) => settle(() => resolve(value)),
        reject: (err) => settle(() => reject(err)),
      });
      try {
        this.write({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        this.pending.delete(id);
        settle(() => reject(err instanceof Error ? err : new Error(String(err))));
      }
    });
  }

  private notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  // Only a new request reconnects. An interrupted tool may already have
  // taken effect, so never send it a second time.
  private reconnect(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("MCP client is closed"));
    this.reconnecting ??= (async () => {
      this.start();
      await this.init();
      this.catalogVersion += 1;
    })().catch((error) => {
      this.closeWithError(error);
      throw error;
    }).finally(() => { this.reconnecting = undefined; });
    return this.reconnecting;
  }

  async init(): Promise<void> {
    const budget = this.remote ? REMOTE_MCP_STARTUP_MS : MCP_STARTUP_TIMEOUT_MS;
    this.listDeadline = this.remote ? Date.now() + budget : undefined;
    await this.call(
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "sagax-pi", version: "1" },
      },
      budget,
    );
    this.notify("notifications/initialized");
  }

  async listTools(): Promise<McpTool[]> {
    if (!this.child || this.reconnecting) await this.reconnect();
    const tools: McpTool[] = [];
    const seenCursors = new Set<string>();
    const deadline = this.listDeadline ?? Date.now() + (this.remote ? REMOTE_MCP_STARTUP_MS : MCP_STARTUP_TIMEOUT_MS);
    this.listDeadline = undefined;
    let cursor: string | undefined;
    for (let page = 0; page < MCP_MAX_LIST_PAGES; page += 1) {
      const remainingMs = Math.max(1, deadline - Date.now());
      const res = (await this.call(
        "tools/list",
        cursor ? { cursor } : {},
        remainingMs,
      )) as { tools?: unknown; nextCursor?: unknown } | undefined;
      if (!Array.isArray(res?.tools)) throw new Error("MCP tools/list returned no tools array");
      tools.push(...(res.tools as McpTool[]));
      if (typeof res.nextCursor !== "string" || !res.nextCursor) return tools;
      if (seenCursors.has(res.nextCursor)) throw new Error("MCP tools/list repeated a pagination cursor");
      seenCursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }
    throw new Error(`MCP tools/list exceeded ${MCP_MAX_LIST_PAGES} pages`);
  }

  /** tools/call → Pi content. Every block the server sent is kept in a form the model reads (mcp-tool-content.ts),
   * and text is bounded so a remote server cannot flood the model context. Text within its bound keeps its place
   * among the images; text cut short comes first, as one block, with the images after it. */
  async callTool(name: string, args: unknown, signal?: AbortSignal, folder?: string): Promise<{ content: PiToolContent[]; isError: boolean }> {
    if (!signal?.aborted && (!this.child || this.reconnecting)) {
      await this.reconnect();
      // A long tool call must not consume the next catalog refresh's budget.
      this.listDeadline = undefined;
    }
    const res = (await this.call(
      "tools/call",
      { name, arguments: args ?? {} },
      // Match the desktop proxy. The server bounds the sleep wait and
      // the turn's abort signal still cancels this request.
      this.def.env?.SAGAX_TOOL_SERVER === "sagax-desktop" && name === "write_file" ? undefined : MCP_TOOL_TIMEOUT_MS,
      signal,
    )) as { content?: unknown; structuredContent?: unknown; isError?: boolean } | undefined;
    const converted = await mcpContentToPiContent(res?.content, folder);
    const text = converted.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
    const images = converted.filter((item) => item.type === "image");
    // A structured result with no content blocks is shown as its JSON, so the model reads it too.
    const nothing = res?.structuredContent !== undefined ? JSON.stringify(res.structuredContent, null, 2) : "(empty result)";
    const boundedText = truncateToolText(text || (images.length ? "" : nothing));
    return {
      content: images.length && boundedText === text ? joinTextRuns(converted) : [...(boundedText ? [{ type: "text" as const, text: boundedText }] : []), ...images],
      isError: Boolean(res?.isError),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closeWithError(new Error("MCP client disposed"));
  }
}
