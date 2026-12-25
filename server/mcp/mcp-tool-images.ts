import { providerMcpTool } from "../provider-tool-allow.ts";

export interface McpImageContent {
  data: string;
  mimeType: string;
}

const asMcpImage = (c: unknown): McpImageContent | null =>
  !!c &&
  typeof c === "object" &&
  (c as { type?: unknown }).type === "image" &&
  typeof (c as McpImageContent).data === "string" &&
  (c as McpImageContent).data.trim().length > 0 &&
  typeof (c as McpImageContent).mimeType === "string"
    ? (c as McpImageContent)
    : null;

// Claude CLI reformats MCP image content into Anthropic Messages API shape
// before drivers ever see it — {type:"image", source:{type:"base64",
// media_type, data}} — rather than the MCP-native {type, data, mimeType}.
// Other drivers (codex/acp) pass the MCP-native shape through unchanged.
const asAnthropicImage = (c: unknown): McpImageContent | null => {
  const source = (c as { type?: unknown; source?: unknown } | null)?.type === "image"
    ? (c as { source?: unknown }).source
    : null;
  if (!source || typeof source !== "object") return null;
  const { type, media_type, data } = source as { type?: unknown; media_type?: unknown; data?: unknown };
  return type === "base64" && typeof media_type === "string" && typeof data === "string" && data.trim().length > 0
    ? { data, mimeType: media_type }
    : null;
};

// ACP v1 wraps a ToolCallContent block in {type:"content", content}.
const asImageBlock = (c: unknown): McpImageContent | null => {
  const block = (c as { type?: unknown; content?: unknown } | null)?.type === "content"
    ? (c as { content?: unknown }).content
    : c;
  return asMcpImage(block) ?? asAnthropicImage(block);
};

/** MCP tool_result content mixes text/image blocks. toolDetailPreview redacts
 * the image bytes for the activity-log line (by design — that preview is
 * never meant to carry raw base64); this pulls the images out separately so
 * a caller can fold them into the message as attachments instead of losing
 * them. Accepts either a raw MCP content array or a `{ content: [...] }`
 * wrapper, since drivers hand this differently-shaped payloads. */
export function extractMcpImages(value: unknown): McpImageContent[] {
  const arr = Array.isArray(value)
    ? value
    : Array.isArray((value as { content?: unknown } | null)?.content)
      ? (value as { content: unknown[] }).content
      : null;
  return arr ? arr.map(asImageBlock).filter((v): v is McpImageContent => v !== null) : [];
}

const OWN_SCREEN_SERVERS: ReadonlySet<string> = new Set(["computer", "browser", "agents"]);

/** The servers among a turn's mounts that the app gave its own computer and
 * browser tools. */
export function ownScreenMounts(mounted: Iterable<string>): Set<string> {
  return new Set([...mounted].filter((name) => OWN_SCREEN_SERVERS.has(name)));
}

/**
 * The app's own computer and browser tools, mounted for this turn (`own`). The
 * bot reads their screenshots; the chat gets none of them. A same-named server
 * from the engine's own config or the project folder keeps its images.
 */
export function isOwnScreenTool(server: unknown, tool: unknown, own: ReadonlySet<string>): boolean {
  return typeof server === "string" && own.has(server) && (server !== "agents" || tool === "shared_computer");
}

const NAMESPACED_MCP_TOOL = /^((?:(?!__)[\w-])+)(?:__|\.)([\w.-]+)$/;

/** The same check for a namespaced tool name (`mcp__<server>__<tool>`,
 * `<server>__<tool>`, or `<server>.<tool>`). */
export function isOwnScreenToolName(name: unknown, own: ReadonlySet<string>): boolean {
  if (typeof name !== "string") return false;
  const parsed = providerMcpTool(name);
  if (parsed) return isOwnScreenTool(parsed.server, parsed.tool, own);
  const match = NAMESPACED_MCP_TOOL.exec(name);
  return !!match && isOwnScreenTool(match[1], match[2], own);
}
