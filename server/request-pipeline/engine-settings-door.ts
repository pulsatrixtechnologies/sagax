// What a confined turn does on a computer or through a tool server of this server's own passes here, whatever its engine
// said of it, or said nothing: the request holds the whole call. One that reaches an engine's settings files is refused
// before any card [D-20261222-025], by the same reader as an engine's own ask (runtime-events/request-opened.ts).
import { AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { CALL_CONNECTOR_INTERNAL_PATH } from "../routes/internal-connectors.ts";
import { ENGINE_SETTINGS_REFUSED } from "../workspace/engine-settings-files.ts";
import { reachesEngineSettings } from "../workspace/engine-settings-reach.ts";

type Envelope = "result" | "frame" | "message";
/** Tool servers, and how each answers. A client's computer (remote-sessions) holds no engine of the person's. */
const SERVERS: ReadonlyMap<string, Envelope> = new Map([
  ["/api/internal/sandbox/mcp", "result"], ["/api/internal/desktop/mcp", "result"], ["/api/internal/computer/mcp", "result"], ["/api/internal/data/mcp", "result"],
  ["/api/internal/connectors/mcp", "frame"], ["/api/internal/personal-mcp", "message"],
]);
/** Routes that are one call: the arguments that say where it acts. */
const CALLS: ReadonlyMap<string, (body: Record<string, unknown>) => unknown> = new Map<string, (body: Record<string, unknown>) => unknown>([
  ["/api/internal/vm-exec", ({ command }) => ({ command })],
  ["/api/internal/host-computer", ({ command }) => ({ command })],
  ["/api/internal/shared-computers", (body) => body],
  // what it is copied from is only read
  ["/api/internal/copy-between-computers", ({ to }) => ({ to })],
  [CALL_CONNECTOR_INTERNAL_PATH, ({ arguments: args }) => args ?? {}],
]);

export const passesSettingsDoor = (path: string, method: string): boolean => method === "POST" && (SERVERS.has(path) || CALLS.has(path));

const fieldsOf = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** What the route answers instead; null: it goes on. */
export function engineSettingsRefusal(request: { path: string; botId: string; body: unknown; headers: Record<string, string | string[] | undefined>; readsOnly: (command: string) => boolean }): { status: number; body: unknown } | null {
  const { path, botId, body, readsOnly } = request;
  const reaches = (tool: string, args: unknown) => reachesEngineSettings({ tool, args }, botId, readsOnly);
  const envelope = SERVERS.get(path);
  if (envelope === undefined) {
    const named = request.headers[AGENT_TOOL_HEADER];
    const fields = fieldsOf(body);
    const tool = path === CALL_CONNECTOR_INTERNAL_PATH ? String(fields.tool ?? "") : typeof named === "string" ? named : path.slice(path.lastIndexOf("/") + 1).replace(/-/g, "_");
    return reaches(tool, CALLS.get(path)!(fields)) ? { status: 403, body: { error: ENGINE_SETTINGS_REFUSED, code: "engine_settings" } } : null;
  }
  const said = envelope === "message" ? fieldsOf(body).message : body;
  const frames = Array.isArray(said) ? said : [said];
  const refused = frames.map(fieldsOf).find(({ method, params }) => method === "tools/call" && reaches(String(fieldsOf(params).name ?? ""), fieldsOf(params).arguments ?? {}));
  if (!refused) return null;
  const result = { content: [{ type: "text", text: ENGINE_SETTINGS_REFUSED }], isError: true };
  const frame = { jsonrpc: "2.0", id: refused.id, result };
  return { status: 200, body: envelope === "result" ? { result } : envelope === "message" ? { message: frame } : frame };
}
