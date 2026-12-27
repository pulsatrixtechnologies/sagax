// A desktop's answer as a tool result, and one whole file read from the
// person's computer in chunks. Moved out of desktop-bridge-tools.ts, which
// re-exports them, so a module the bridge itself loads (lid-return.ts) can
// read a file back without importing the tools (they import the bridge).
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolResult { content: ToolContent[]; isError?: boolean }

export const text = (value: string, isError = false): ToolResult => ({ content: [{ type: "text", text: value }], ...(isError ? { isError: true } : {}) });

export const PULL_CHUNK = 768_000;

/** One whole file of the person's computer, read through their desktop app
 * in chunks (read_file, base64): a Mac app's saved attachment, or a file a
 * bot hands to the chat with attach_file (#5138). Throws with the desktop's
 * own words when it cannot be read, and a 413 above `maxBytes`. */
export async function pullDesktopFile(request: (operation: DesktopBridgeOperation) => Promise<unknown>, path: string, maxBytes: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for (let offset = 0; ;) {
    const read = desktopToolResult(await request({ action: "read_file", path, encoding: "base64", offset, max_bytes: PULL_CHUNK }));
    const body = read.content[0]?.type === "text" ? read.content[0].text : "";
    if (read.isError) throw new Error(body || "it could not be read");
    const more = /\n\[(\d+) more bytes; read again with offset (\d+)\]$/.exec(body);
    const data = Buffer.from(more ? body.slice(0, more.index) : body, "base64");
    total += data.length;
    if (total + (more ? Number(more[1]) : 0) > maxBytes) throw Object.assign(new Error(`file exceeds ${maxBytes} bytes`), { status: 413 });
    parts.push(data);
    if (!more) break;
    const next = Number(more[2]);
    // the desktop moves forward or the file changed under the read
    if (!(next > offset)) throw new Error("the file changed while it was read");
    offset = next;
  }
  return Buffer.concat(parts, total);
}

export function desktopToolResult(value: unknown): ToolResult {
  const result = value as { content?: unknown; isError?: unknown } | null;
  if (!result || !Array.isArray(result.content)) return text("Your computer answered with something unexpected.", true);
  const content: ToolContent[] = [];
  for (const item of result.content.slice(0, 20)) {
    const entry = item as Record<string, unknown> | null;
    if (entry?.type === "text" && typeof entry.text === "string") content.push({ type: "text", text: entry.text });
    else if (entry?.type === "image" && typeof entry.data === "string" && typeof entry.mimeType === "string" && /^image\/(png|jpeg|webp|gif)$/.test(entry.mimeType)) {
      content.push({ type: "image", data: entry.data, mimeType: entry.mimeType });
    }
  }
  if (!content.length) content.push({ type: "text", text: "" });
  return { content, ...(result.isError === true ? { isError: true } : {}) };
}
