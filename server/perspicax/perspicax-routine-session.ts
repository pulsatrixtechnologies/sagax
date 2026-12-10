import { randomUUID } from "node:crypto";
import { reportBackgroundError } from "../background-error.ts";
import { PERSPICAX_READ_ONLY_TOOLS } from "../drivers/acp/grok-read-only-tools.ts";
import { closeNamesSentence, closeServedNames, readToolPages, resolveServedTool } from "../mcp/mcp-tool-resolve.ts";
import { classifyProactiveActionKind } from "../proactive/proactive.ts";
import { isObject, perspicaxReadOnlyToolsOf, readBounded, type Json, type PerspicaxToolAnswer } from "./mcp-relay-protocol.ts";
import type { PerspicaxMcpLink } from "./perspicax-mcp-link.ts";
import { isGoForm, parseMcpBody, unknownToolText, withCloseNames } from "./perspicax-mcp-helpers.ts";
import { PERSPICAX_RELAY_MAX_BYTES } from "./perspicax-mcp-rules.ts";

/** One short-lived routine connection (withRoutineSession). */
export interface PerspicaxRoutineSession {
  /** Every tool the connection serves. */
  tools: ReadonlySet<string>;
  /** The served tools Perspicax marks read-only (readOnlyHint, or known reads). */
  readOnly: ReadonlySet<string>;
  schemas: ReadonlyMap<string, Json>;
  callExact(name: string, args: Json): Promise<PerspicaxToolAnswer>;
  call(name: string, args: Record<string, unknown>): Promise<PerspicaxToolAnswer>;
}

/** One exchanged, short-lived account session outside a bot turn. */
export async function runPerspicaxRoutineSession<T>(input: {
  link: PerspicaxMcpLink;
  token: string;
  botId: string;
  signal: AbortSignal;
  fn: (session: PerspicaxRoutineSession) => Promise<T>;
  confirm?: (message: string) => Promise<"allow" | "deny" | "timeout">;
  nextCallId(): number;
  fetcher: typeof fetch;
  version: string;
  protocolVersion: string;
}): Promise<T> {
  const { link, token, botId, signal, fn, confirm, nextCallId, fetcher, version, protocolVersion } = input;
  let session: string | null = null;
  const rpc = async (method: string, params: Json): Promise<Json> => {
    signal.throwIfAborted();
    const id = `sagax-watch-${nextCallId()}`;
    const response = await fetcher(link.mcpEndpoint(), { method: "POST", redirect: "error", signal,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, ...(session ? { "mcp-session-id": session } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", ...(method === "notifications/initialized" ? {} : { id }), method, params }) });
    session = response.headers.get("mcp-session-id") ?? session;
    const onRequest = confirm ? async (frame: Json) => {
      const params = isObject(frame.params) ? frame.params : {};
      const message = typeof params.message === "string" ? params.message.trim() : "";
      const decision = frame.method === "elicitation/create" && message && isGoForm(params.requestedSchema)
        ? await confirm(message.slice(0, 2_000)).catch(() => "deny")
        : "deny";
      const result = frame.method === "ping" ? {} : decision === "allow"
        ? { action: "accept", content: { decision: "allow" } }
        : { action: decision === "timeout" ? "cancel" : "decline" };
      const ack = await fetcher(link.mcpEndpoint(), { method: "POST", redirect: "error", signal, headers: {
        "content-type": "application/json", authorization: `Bearer ${token}`, ...(session ? { "mcp-session-id": session } : {}),
      }, body: JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }) });
      await ack.body?.cancel();
    } : undefined;
    const text = await readBounded(response, PERSPICAX_RELAY_MAX_BYTES, onRequest);
    if (!response.ok) throw new Error(`Perspicax watch HTTP ${response.status}`);
    if (method === "notifications/initialized") return {};
    const body = parseMcpBody(text, id);
    if (!isObject(body)) throw new Error("Perspicax watch returned an invalid MCP response.");
    return body;
  };
  try {
    await rpc("initialize", { protocolVersion, capabilities: confirm ? { elicitation: { form: {} } } : {}, clientInfo: { name: `Sagax proactive watch (${botId}; ${randomUUID()})`, version } });
    await rpc("notifications/initialized", {});
    // every page, with the read-only marks of each (a partial catalog decides no name)
    const readCatalog = async (): Promise<{ names: Set<string>; readOnly: Set<string>; schemas: Map<string, Json> }> => {
      const pages: Json[] = [];
      const schemas = new Map<string, Json>();
      const names = new Set(await readToolPages(async (cursor) => {
        const body = await rpc("tools/list", cursor ? { cursor } : {});
        const result = isObject(body.result) ? body.result : null;
        if (!result || !Array.isArray(result.tools)) throw new Error("Perspicax watch returned an invalid tool list.");
        pages.push(body);
        for (const tool of result.tools.filter(isObject)) {
          if (typeof tool.name === "string" && isObject(tool.inputSchema)) schemas.set(tool.name, tool.inputSchema);
        }
        return { names: result.tools.filter(isObject).map((tool) => String(tool.name)), nextCursor: result.nextCursor };
      }));
      return { names, schemas, readOnly: new Set([...pages.flatMap((page) => perspicaxReadOnlyToolsOf(page)), ...[...names].filter((name) => PERSPICAX_READ_ONLY_TOOLS.has(name))]) };
    };
    const first = await readCatalog();
    const tools = first.names;
    const readOnly = first.readOnly;
    const read = (body: Json): PerspicaxToolAnswer => {
      if (isObject(body.error)) return { ok: false, code: "rpc_error", error: typeof body.error.message === "string" ? body.error.message : "Perspicax refused the call" };
      const result = isObject(body.result) ? body.result : {};
      let value: unknown = result.structuredContent;
      if (value === undefined && Array.isArray(result.content)) {
        const block = result.content.find((item): item is Json => isObject(item) && item.type === "text");
        try { value = typeof block?.text === "string" ? (JSON.parse(block.text) as unknown) : null; } catch { value = block?.text ?? null; }
      }
      return { ok: true, isError: result.isError === true, value: value ?? null };
    };
    const hinted = (body: Json, close: string[]): PerspicaxToolAnswer => read(withCloseNames(body, close) as Json);
    // #4837: the same semantics as the relay and the remote proxy. A call
    // answered only by "unknown tool" ran nothing: the whole catalog is read
    // again once; an exact name now served is sent once more as it is; a
    // name it resolves to is sent once when it is a read (this session
    // sends no write under a name it chose); a failed retry and a name
    // that fits nothing list the close served names. Any other failure is
    // never retried.
    const call = async (name: string, args: Json): Promise<PerspicaxToolAnswer> => {
      try {
        const resolved = resolveServedTool(name, tools);
        const sent = resolved.kind === "exact" || resolved.kind === "folded" ? resolved.name : name;
        const body = await rpc("tools/call", { name: sent, arguments: args });
        if (unknownToolText(body, sent) === undefined) return read(body);
        const fresh = await readCatalog();
        tools.clear(); for (const tool of fresh.names) tools.add(tool);
        readOnly.clear(); for (const tool of fresh.readOnly) readOnly.add(tool);
        const close = closeServedNames(name, tools);
        const found = resolveServedTool(name, tools);
        if (found.kind === "none") return hinted(body, close);
        if (found.name !== name && !readOnly.has(found.name) && classifyProactiveActionKind({ tool: found.name }) !== "read") {
          return { ok: false, code: "rpc_error", error: `Not sent: ${found.name} is not a read tool.${closeNamesSentence(close)}` };
        }
        const again = await rpc("tools/call", { name: found.name, arguments: args });
        return hinted(again, close);
      } catch (error) {
        if (signal.aborted) throw error;
        return { ok: false, code: "unreachable", error: error instanceof Error ? error.message.slice(0, 160) : "Perspicax is unavailable" };
      }
    };
    const callExact = async (name: string, args: Json): Promise<PerspicaxToolAnswer> => {
      if (!tools.has(name)) return { ok: false, code: "profile_not_mounted", error: "This tool is no longer served." };
      return read(await rpc("tools/call", { name, arguments: args }));
    };
    return await fn({ tools, readOnly, schemas: first.schemas, callExact, call });
  } finally {
    if (session) await fetcher(link.mcpEndpoint(), { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(200), headers: { authorization: `Bearer ${token}`, "mcp-session-id": session } }).then(response => response.body?.cancel()).catch(reportBackgroundError);
    void link.revokeExchanged(token).catch(reportBackgroundError);
  }
}
