// #6093: the minimal stdio JSON-RPC 2.0 MCP client, moved out of the pi
// extension so every production MCP stream reads frames the same way. It ran
// its own newline loop before; now it reads through the shared frame reader
// (./stdio-frame-reader.ts), which splits on "\n" only — node:readline's
// U+2028/U+2029 cuts do not apply, and a frame or a multi byte character cut
// across chunks stays whole.
//
// Behaviour kept exactly: the 32 MB frame ceiling on the raw bytes of one
// frame (completed or not), the final unterminated frame is dropped when the
// server exits (only an input `end` delivers it), a server→client request is
// answered -32601, a tools/list_changed bumps the catalog version.
import { type ChildProcessWithoutNullStreams } from "node:child_process";

import { spawnChild } from "../process/spawn-helper.ts";
import { REMOTE_MCP_STARTUP_MS } from "./mcp-http.ts";
import { attachStdioFrameReader, type AttachedStdioFrames } from "./stdio-frame-reader.ts";
import { withoutSignIns } from "../drivers/pi-mcp-extension.ts";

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

interface McpTextContent {
  type: "text";
  text: unknown;
}

interface McpImageContent {
  type: "image";
  data: unknown;
  mimeType: unknown;
}

export type PiToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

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
  private child: ChildProcessWithoutNullStreams;
  private frames: AttachedStdioFrames;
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
    this.child = spawnChild(def.command, def.args ?? [], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...withoutSignIns(process.env), ...def.env },
    });
    this.child.stderr.on("data", () => {
      /* best-effort drain so a chatty server never blocks */
    });
    // #6093: the shared frame reader. The byte ceiling runs on the raw bytes
    // of each frame before it is decoded or delivered, and a frame that grows
    // past it while still unfinished halts the stream too.
    this.frames = attachStdioFrameReader(this.child.stdout, (frame) => this.onFrame(frame), undefined, {
      maxFrameBytes: MCP_MAX_FRAME_BYTES,
      onFrameTooLarge: () => this.closeWithError(new Error(`MCP frame exceeded ${MCP_MAX_FRAME_BYTES} bytes`)),
    });
    this.child.on("error", (err) => this.closeWithError(err));
    // A server that starts and then dies emits `exit`, never `error`; without
    // settling on it, an in-flight init/listTools would hang the extension
    // load for the whole turn. The final unterminated frame is dropped, as
    // before: only an input `end` delivers it.
    this.child.on("exit", (code) => {
      this.frames.close();
      this.closeWithError(new Error(`MCP server exited (code ${code ?? "?"})`));
    });
    // A write to a dead child errors asynchronously on the stream; an
    // unhandled stream error would kill the pi process (the same hazard
    // spawnCli documents for driver-spawned children in procs.ts).
    this.child.stdin.on("error", () => this.closeWithError(new Error("MCP server stdin closed")));
  }

  private failAll(err: Error): void {
    for (const [, p] of this.pending) p.reject(err);
    this.pending.clear();
  }

  private closeWithError(err: Error): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failAll(err);
    try {
      this.child.kill();
    } catch {
      /* already gone */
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
    if (this.disposed || this.child.stdin.destroyed || !this.child.stdin.writable) {
      throw new Error("MCP server stdin is closed");
    }
    this.child.stdin.write(JSON.stringify(frame) + "\n");
  }

  private call(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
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
      const timer = setTimeout(() => cancel(`MCP ${method} timed out after ${timeoutMs}ms`), timeoutMs);
      timer.unref?.();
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

  async init(): Promise<void> {
    const budget = this.remote ? REMOTE_MCP_STARTUP_MS : MCP_STARTUP_TIMEOUT_MS;
    this.listDeadline = this.remote ? Date.now() + budget : undefined;
    await this.call(
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "openmausbot-pi", version: "1" },
      },
      budget,
    );
    this.notify("notifications/initialized");
  }

  async listTools(): Promise<McpTool[]> {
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

  /** tools/call → Pi content, preserving screenshots and bounding text so a
   * remote server cannot flood the model context. */
  async callTool(name: string, args: unknown, signal?: AbortSignal): Promise<{ content: PiToolContent[]; isError: boolean }> {
    const res = (await this.call(
      "tools/call",
      { name, arguments: args ?? {} },
      MCP_TOOL_TIMEOUT_MS,
      signal,
    )) as { content?: unknown; isError?: boolean } | undefined;
    const rawContent = Array.isArray(res?.content) ? res.content : [];
    const text = rawContent
      .filter((c): c is McpTextContent => Boolean(c) && (c as { type?: unknown }).type === "text")
      .map((c) => String(c.text ?? ""))
      .join("\n");
    const images = rawContent
      .filter(
        (c): c is McpImageContent =>
          Boolean(c) &&
          (c as { type?: unknown }).type === "image" &&
          typeof (c as { data?: unknown }).data === "string" &&
          typeof (c as { mimeType?: unknown }).mimeType === "string",
      )
      .map((c) => ({ type: "image" as const, data: String(c.data), mimeType: String(c.mimeType) }));
    const unsupported = rawContent.length - rawContent.filter((c) => (c as { type?: unknown })?.type === "text").length - images.length;
    let boundedText = truncateToolText(text || (images.length ? "" : "(empty result)"));
    if (unsupported > 0) boundedText += `${boundedText ? "\n" : ""}[${unsupported} unsupported MCP content item(s) omitted]`;
    return {
      content: [...(boundedText ? [{ type: "text" as const, text: boundedText }] : []), ...images],
      isError: Boolean(res?.isError),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failAll(new Error("MCP client disposed"));
    this.frames.close();
    try {
      this.child.kill();
    } catch {
      /* already gone */
    }
  }
}