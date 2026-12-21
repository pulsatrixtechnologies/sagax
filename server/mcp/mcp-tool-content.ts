import { saveMcpFile } from "./chat-results.ts";

// The content blocks of an MCP tools/call result, for an adapter whose model reads only text and images (Pi). Every
// block gives one output, so nothing a server sent vanishes: an embedded document's text is read, an embedded image is
// seen, and what the model cannot take (audio, another binary document, an unknown kind) leaves a line that names it.

/** Model-facing content: text and base64 images. */
export type PiToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const line = (text: string): PiToolContent => ({ type: "text", text });

function oneContentBlock(block: unknown): PiToolContent {
  if (!isRecord(block)) return line("[unsupported MCP content]");
  const type = typeof block.type === "string" ? block.type : "";
  if (type === "text") return line(String(block.text ?? ""));
  if (type === "image") {
    return typeof block.data === "string" && typeof block.mimeType === "string"
      ? { type: "image", data: block.data, mimeType: block.mimeType }
      : line("[unsupported MCP content image]");
  }
  if (type === "audio") return line(`[audio ${String(block.mimeType ?? "unknown type")} omitted]`);
  if (type === "resource_link") return line(`${String(block.name ?? "resource")}: ${String(block.uri ?? "")}`);
  if (type !== "resource") return line(`[unsupported MCP content ${type || "unknown"}]`);
  const resource = isRecord(block.resource) ? block.resource : {};
  const mime = typeof resource.mimeType === "string" ? resource.mimeType : "unknown type";
  if (typeof resource.text === "string") return line(resource.text);
  if (typeof resource.blob === "string" && mime.startsWith("image/")) return { type: "image", data: resource.blob, mimeType: mime };
  return line(`[binary resource ${typeof resource.uri === "string" ? resource.uri : ""} (${mime}) omitted]`);
}

/** The blocks of a tools/call result as model content, one output per block, in the server's order. */
export async function mcpContentToPiContent(content: unknown, folder?: string): Promise<PiToolContent[]> {
  const result: PiToolContent[] = [];
  for (const block of Array.isArray(content) ? content : []) {
    const converted = oneContentBlock(block);
    const saved = converted.type === "image" ? undefined : await saveMcpFile(block, folder);
    result.push(saved ? line(saved) : converted);
  }
  return result;
}

/** `content` with each run of text between two images joined into one block, and no empty text. */
export function joinTextRuns(content: readonly PiToolContent[]): PiToolContent[] {
  const joined: PiToolContent[] = [];
  for (const item of content) {
    const last = joined.at(-1);
    if (item.type === "text" && last?.type === "text") last.text = `${last.text}\n${item.text}`;
    else joined.push({ ...item });
  }
  return joined.filter((item) => item.type !== "text" || item.text !== "");
}
