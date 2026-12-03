import { telephonyRefusal } from "../telephony-guard.ts";
import { PERSPICAX_READ_ONLY_TOOLS } from "../drivers/acp/grok-read-only-tools.ts";
import { reportBackgroundError } from "../background-error.ts";

/** Requests that only read, safe to send again on a new session. */
const READ_ONLY_METHODS = new Set(["tools/list", "resources/list", "resources/templates/list", "resources/read", "prompts/list", "prompts/get", "ping", "completion/complete"]);

/** Whether a frame may be sent again after a new session: a read-only method,
 * tools/call of a Perspicax tool reviewed as read-only (grok-read-only-tools.ts)
 * or one Perspicax itself lists as read-only (`readOnly`: its tools/list
 * `readOnlyHint`, not destructive), or a Pulsatrix Flow action call that
 * cannot write (no `confirm: true`: Perspicax sends an action's writes only
 * on a confirmed call holding its batch key, so a call without it answers
 * reads, a dry run, a choice or needs_confirmation).
 * 2026-11-03 (production): a session dropped during a long turn, and
 * cw_psa_find_schedule_entries, cw_psa_get_ticket and flow_action
 * free-slot-find, all reads, came back "did not replay this call because it
 * can change data". Writes, sends and unknown tools are still never replayed. */
export function perspicaxReplayable(frame: Record<string, unknown>, readOnly?: ReadonlySet<string>): boolean {
  const method = frame.method;
  if (typeof method !== "string") return false;
  if (READ_ONLY_METHODS.has(method)) return true;
  if (method !== "tools/call") return false;
  const params = frame.params;
  const record = params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, unknown> : {};
  const name = record.name;
  if (typeof name !== "string") return false;
  if (PERSPICAX_READ_ONLY_TOOLS.has(name) || readOnly?.has(name) === true) return true;
  const args = record.arguments && typeof record.arguments === "object" && !Array.isArray(record.arguments) ? record.arguments as Record<string, unknown> : {};
  return name === "flow_action" && args.confirm !== true;
}

/** Calls that let the caller inspect or replace a role after its explicit
 * selection could not be restored. Everything else must keep that selection
 * or remain unsent; silently using the account's default surface can have
 * different vendor permissions. */
export function roleRecoveryFrame(frame: Json): boolean {
  if (frame.method === "tools/list") return true;
  if (frame.method !== "tools/call" || !isObject(frame.params)) return false;
  return frame.params.name === "identity_switch" || frame.params.name === "profile_use";
}

/** The tools a tools/list answer marks read-only (`readOnlyHint` true and
 * not `destructiveHint`): Perspicax derives them from the vendor method. */
export function perspicaxReadOnlyToolsOf(body: unknown): string[] {
  const result = isObject(body) && isObject(body.result) ? body.result : null;
  const tools = result && Array.isArray(result.tools) ? result.tools : [];
  return tools
    .filter((tool): tool is Json => isObject(tool) && typeof tool.name === "string" && isObject(tool.annotations)
      && tool.annotations.readOnlyHint === true && tool.annotations.destructiveHint !== true)
    .map((tool) => String(tool.name));
}

/** Perspicax (rmcp streamable HTTP, legacy session mode) answers 404
 * "Session not found" for a session it no longer has (idle past its keep-alive,
 * or a restart), and 422 "Unexpected message, expect initialize request" for a
 * call that carries no session. Both mean: initialize again. */
export function perspicaxSessionLost(status: number, text: string): boolean {
  if (status === 404) return true;
  return status === 422 && /expect initialize/i.test(text);
}

/** The note a model reads in front of an answer (a text block first). */
export function withNote(answer: PerspicaxRelayAnswer, note: string): PerspicaxRelayAnswer {
  if (!isObject(answer.body) || !isObject(answer.body.result)) return answer;
  const result = answer.body.result;
  const content = Array.isArray(result.content) ? result.content : [];
  return { ...answer, body: { ...answer.body, result: { ...result, content: [{ type: "text", text: note }, ...content] } } };
}

/** A refusal the model must read as a block (#2577): the note in front of a
 * tool result, or a JSON-RPC error turned into a tool error with it. */
export function blockWith(answer: PerspicaxRelayAnswer, id: unknown, note: string): PerspicaxRelayAnswer {
  if (isObject(answer.body) && isObject(answer.body.result)) return withNote(answer, note);
  const error = isObject(answer.body) && isObject(answer.body.error) ? answer.body.error : null;
  const message = error && typeof error.message === "string" ? error.message.slice(0, 300) : "";
  return toolError(id, message ? `${note}\nVendor answer: ${message}` : note);
}

export function successfulToolAnswer(answer: PerspicaxRelayAnswer): boolean {
  return answer.status === 200 && isObject(answer.body) && isObject(answer.body.result) && answer.body.result.isError !== true;
}

export function toolError(id: unknown, text: string): PerspicaxRelayAnswer {
  return { status: 200, body: { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } } };
}

/** #3694: a dry run (`_dry_run` or `dry_run`) attempts nothing at the vendor,
 * so its refusal never arms the role logic, and a bot's dry `voice_call` goes
 * as it is (#3701: the one dry run check). */
export function dryRunCall(args: Record<string, unknown>): boolean {
  return args._dry_run === true || args.dry_run === true;
}

export interface PerspicaxRelayAnswer {
  status: number;
  /** A JSON body, absent for 202. */
  body?: unknown;
  /** The bridge emits notifications/tools/list_changed before this body. */
  toolsChanged?: true;
}

export type SentFrame =
  | { response: Response; text: string }
  | "ended"
  | "unreachable"
  | "selection_unavailable";

export interface ReopenedSession { body: Json }

/** The answer of a Perspicax tool the harness calls itself (callTool): the
 * tool's structured result and whether it is a tool error, or why no call
 * was made. */
export type PerspicaxToolAnswer =
  | { ok: true; isError: boolean; value: unknown }
  | { ok: false; code: "profile_not_mounted" | "access_ended" | "unreachable" | "rpc_error"; error: string };

/** The tool a tools/call frame names, or "". */
export function toolNameOf(frame: unknown): string {
  return isObject(frame) && isObject(frame.params) && typeof frame.params.name === "string" ? frame.params.name : "";
}

export type Json = Record<string, unknown>;

/** The telephony guard's refusal for a bot's own Twilio call
 * (server/telephony-guard.ts), or null. */
export function telephonyBlock(frame: Json, twilioTools: ReadonlySet<string> | undefined): string | null {
  if (frame.method !== "tools/call") return null;
  const params = isObject(frame.params) ? frame.params : {};
  return telephonyRefusal(String(params.name ?? ""), params.arguments, twilioTools ? { twilioTools } : {});
}

export function isObject(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The body of an answer, bounded. On an SSE stream, each request the server
 * sends (`method` and `id`) is handed to `onRequest` as it arrives, so a
 * call that waits on the client's answer can go on. Notifications (no id)
 * such as tools/list_changed go to `onNotification`. */
export async function readBounded(
  response: Response,
  max: number,
  onRequest?: (request: Json) => Promise<void>,
  onNotification?: (frame: Json) => void,
): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > max) throw new Error("the Perspicax answer is too large");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const stream = (onRequest !== undefined || onNotification !== undefined)
    && (response.headers.get("content-type") ?? "").includes("text/event-stream");
  let size = 0;
  let text = "";
  let scanned = 0;
  const pending: Promise<void>[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(reportBackgroundError);
      throw new Error("the Perspicax answer is too large");
    }
    text += decoder.decode(value, { stream: true });
    if (!stream) continue;
    // every complete line since the last read
    const end = text.lastIndexOf("\n");
    if (end < scanned) continue;
    for (const line of text.slice(scanned, end).split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      let frame: unknown;
      try { frame = JSON.parse(line.slice(5).trim()); } catch { continue; }
      if (!isObject(frame) || typeof frame.method !== "string") continue;
      if (typeof frame.id === "string" || typeof frame.id === "number") {
        if (onRequest) pending.push(onRequest(frame).catch(reportBackgroundError));
      } else if (onNotification) {
        onNotification(frame);
      }
    }
    scanned = end + 1;
  }
  await Promise.all(pending);
  return text + decoder.decode();
}

/** Rebind a cached or internally reopened JSON-RPC result to the caller's request id. */
export function rewriteResponseId(body: unknown, id: unknown): unknown {
  if (!isObject(body)) return body;
  return { ...body, id };
}

export function rpcError(id: unknown, code: number, message: string): Json {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}
