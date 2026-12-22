import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { join, win32, extname } from "node:path";
import { MESSAGE_FILE_MAX_BYTES } from "../messages/message-file-limit.ts";
const OUTPUT_BYTES = 50 * 1024;

function preview(bytes: Buffer): string {
  let end = OUTPUT_BYTES;
  while ((bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString();
}

function boundedText(value: string, bytes = Buffer.from(value)): string {
  if (bytes.length <= OUTPUT_BYTES) return value;
  return `${preview(bytes)}\n[MCP result truncated at 50KB; request less output.]`;
}

/** Folder, inside the bot's working folder, that keeps files and large text results. */
export const SAVED_RESULTS_FOLDER = "mcp-results";
/** Only the newest saved results are kept, so repeated big results cannot fill the disk. */
export const SAVED_RESULTS_KEPT = 20;
const SAVED_RESULT_NAME = /^(?:result-[a-z0-9_]+(?=.*\.txt$)|file-[a-zA-Z0-9_-]+)-(\d+)-[0-9a-f]{6}\.[a-zA-Z0-9]+$/;

/** The file just written (`keep`) is never removed, even if the clock went back. */
async function pruneSavedResults(dir: string, keep: string): Promise<void> {
  const saved = (await readdir(dir)).flatMap((name) => {
    const match = name === keep ? null : SAVED_RESULT_NAME.exec(name);
    return match ? [{ name, at: Number(match[1]) }] : [];
  }).sort((a, b) => b.at - a.at);
  await Promise.all(saved.slice(SAVED_RESULTS_KEPT - 1).map(({ name }) => unlink(join(dir, name))));
}

async function writeResult(folder: string, name: string, data: string | Buffer): Promise<string> {
  const dir = join(folder, SAVED_RESULTS_FOLDER);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  // Never follow a link the folder's contents put here to write outside the working folder.
  if (!(await lstat(dir)).isDirectory()) throw new Error("not a folder");
  const file = join(dir, name);
  await writeFile(file, data, { flag: "wx", mode: 0o600 });
  await pruneSavedResults(dir, name).catch(() => {});
  return file;
}

/** A server supplies a display name only. Never open a returned URI or use its directories. */
export async function saveMcpFile(block: unknown, folder: string | undefined): Promise<string | undefined> {
  if (!folder || !block || typeof block !== "object" || !("type" in block)) return;
  const source = block.type === "resource" && "resource" in block ? block.resource : block.type === "file" ? block : undefined;
  if (!source || typeof source !== "object") return;
  const data = "blob" in source ? source.blob : "data" in source ? source.data : undefined;
  if (typeof data !== "string" || data.length > 4 * Math.ceil(MESSAGE_FILE_MAX_BYTES / 3)) return;
  try {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > MESSAGE_FILE_MAX_BYTES) return;
    // Buffer.from silently drops invalid characters. Accept only canonical or unpadded data.
    const encoded = bytes.toString("base64");
    if (data !== encoded && data !== encoded.replace(/={1,2}$/, "")) return;
    const raw = "name" in source ? source.name : "uri" in source ? source.uri : "";
    const leaf = typeof raw === "string" ? win32.basename(raw.split(/[?#]/)[0]) : "";
    const suffix = extname(leaf);
    const stem = win32.basename(leaf, suffix).replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 100) || "download";
    const ext = /^\.[a-zA-Z0-9]+$/.test(suffix) ? suffix.slice(0, 33) : ".bin";
    const name = `file-${stem}-${Date.now()}-${randomBytes(3).toString("hex")}${ext}`;
    return `[MCP file saved in ${await writeResult(folder, name, bytes)}]`;
  } catch {
    return;
  }
}

/** A result over the limit is kept whole (secrets masked by `scrub`) in `folder`/mcp-results and the model reads its start and the file's path.
 * Without a folder, when the file cannot be written, or when it is over the attach limit, it is cut as before. */
export async function savedOrBounded(value: string, tool: string, folder: string | undefined, scrub: (text: string) => string): Promise<string> {
  const bytes = Buffer.from(value);
  if (bytes.length <= OUTPUT_BYTES || !folder) return boundedText(value, bytes);
  try {
    const safeTool = tool.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64) || "mcp_tool";
    const name = `result-${safeTool}-${Date.now()}-${randomBytes(3).toString("hex")}.txt`;
    // Key-shaped values are masked before the result reaches disk, as for every other kept tool result.
    const kept = scrub(value);
    // A file over the attach limit could not be attached, so it is cut as before.
    if (Buffer.byteLength(kept) > MESSAGE_FILE_MAX_BYTES) return boundedText(value, bytes);
    const file = await writeResult(folder, name, kept);
    const kb = Math.ceil(bytes.length / 1024);
    const masked = kept === value ? "" : " (secret-looking values in it are masked)";
    return `${preview(bytes)}\n[MCP result is ${kb}KB; only the first 50KB is shown above. The full result is saved in ${file}${masked}]`;
  } catch {
    return boundedText(value, bytes);
  }
}
