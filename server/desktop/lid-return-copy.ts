// One file of a lid handoff, copied from the server to the person's own
// computer through the desktop bridge. The transfer and its hash check are
// the copy between computers (server/computer/copy-between-computers.ts):
// this file only answers that copy's two ends. The source end serves the
// bytes the server holds. The destination end sends the bridge's own
// read_file, write_file and list_files to the computer, then reads the file
// back from the computer and hashes what is really there, so a file is
// declared copied only on that proof.
//
// Nothing is written through a link: before a write, every folder from the
// home folder down to the file is listed on the computer, and a link at any
// step refuses the file. The computer's own protected paths and its own
// write size stay the computer's to refuse, in its own words.
import { createHash } from "node:crypto";

import { copyBetweenComputers, type CopiedFile, type CopyComputerRequest } from "../computer/copy-between-computers.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";

/** One operation on the person's computer. A rejection (offline, Never
 * allow, a refused Ask card) carries the bridge's own status and code. */
export type BridgeSend = (operation: DesktopBridgeOperation) => Promise<unknown>;

type Answer = { content?: Array<{ text?: unknown }>; isError?: unknown };
type Operation = Parameters<CopyComputerRequest>[0];
type Listing = { entries: Array<{ name: string; type: string }>; truncated: boolean };

const SERVER_END = "server";
const COMPUTER_END = "computer";
/** The bridge's read_file returns at most this many bytes in one answer. */
const READ_PAGE = 1_000_000;
const MORE = /\n\[\d+ more bytes; read again with offset (\d+)\]$/;

const answer = (value: unknown) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });
const refused = (message: string) => ({ ...answer(message), isError: true });
const textOf = (result: unknown) => String((result as Answer | null)?.content?.[0]?.text ?? "");
const isRefusal = (result: unknown) => (result as Answer | null)?.isError === true;
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const fold = (name: string) => name.normalize("NFC").toLowerCase();
/** A rejection of the bridge itself, not an answer of the computer. */
const fromBridge = (error: unknown) => typeof (error as { status?: unknown } | null)?.status === "number";

async function listOnComputer(send: BridgeSend, dir: string): Promise<Listing | null> {
  const result = await send({ action: "list_files", path: dir });
  if (isRefusal(result)) {
    if (/ENOENT|no such file/i.test(textOf(result))) return null;
    throw new Error(`Listing ${dir} on the computer was refused: ${textOf(result)}`);
  }
  let parsed: { entries?: unknown; truncated?: unknown };
  try { parsed = JSON.parse(textOf(result)) as typeof parsed; } catch { throw new Error(`Listing ${dir} on the computer did not come back as a list.`); }
  const entries = Array.isArray(parsed?.entries) ? parsed.entries as Listing["entries"] : [];
  return { entries, truncated: parsed?.truncated === true };
}

/** What stands at `path` on the computer. A link at the path or at any
 * folder above it, up to the home folder, refuses it. `verified` keeps the
 * folders already seen as plain folders during one return. */
async function kindOnComputer(send: BridgeSend, verified: Set<string>, path: string): Promise<"missing" | "file" | "directory"> {
  const [home = "~", ...names] = path.split("/");
  let dir = home;
  for (const [index, name] of names.entries()) {
    const next = `${dir}/${name}`;
    const last = index === names.length - 1;
    if (!last && verified.has(next)) { dir = next; continue; }
    const listing = await listOnComputer(send, dir);
    if (!listing) return "missing";
    const found = listing.entries.filter((entry) => fold(String(entry.name)) === fold(name));
    if (found.some((entry) => entry.type === "link")) throw new Error(`${next} is a link on the computer. Nothing is written through a link.`);
    const type = found[0]?.type;
    if (type === undefined) {
      if (listing.truncated) throw new Error(`${dir} lists more entries than the computer returns, so ${name} could not be checked for a link.`);
      return "missing";
    }
    if (last) {
      if (type === "file" || type === "directory") return type;
      throw new Error(`${next} is not a file on the computer.`);
    }
    if (type !== "directory") throw new Error(`${next} is not a folder on the computer.`);
    verified.add(next);
    dir = next;
  }
  return "directory";
}

/** The whole file as it is on the computer now, read page by page. */
async function readOnComputer(send: BridgeSend, path: string): Promise<Buffer> {
  const pages: Buffer[] = [];
  let offset = 0;
  for (;;) {
    const result = await send({ action: "read_file", path, encoding: "base64", max_bytes: READ_PAGE, offset });
    if (isRefusal(result)) throw new Error(textOf(result));
    const body = textOf(result);
    const more = MORE.exec(body);
    pages.push(Buffer.from(more ? body.slice(0, more.index) : body, "base64"));
    const next = more ? Number(more[1]) : offset;
    if (!more || next <= offset) return Buffer.concat(pages);
    offset = next;
  }
}

/** A write the way the copy between computers expects one answered: a file
 * that exists is refused until the copy sends the hash it read there. */
async function writeOnComputer(send: BridgeSend, verified: Set<string>, path: string, operation: Operation): Promise<unknown> {
  const kind = await kindOnComputer(send, verified, path);
  if (kind === "directory") return refused(`${path} is a folder on the computer.`);
  if (operation.expected_sha256 === undefined) {
    if (kind === "file") return refused("EEXIST: file exists");
  } else if (kind !== "file" || sha256(await readOnComputer(send, path)) !== operation.expected_sha256) {
    return refused("File changed. Read it again before overwriting it.");
  }
  const written = await send({ action: "write_file", path, content: operation.content ?? "", encoding: "base64" });
  if (isRefusal(written)) return written;
  const landed = await readOnComputer(send, path);
  return answer({ written: true, bytes: landed.length, sha256: sha256(landed) });
}

async function computerEnd(send: BridgeSend, verified: Set<string>, root: string, operation: Operation): Promise<unknown> {
  const path = `${root}/${operation.path ?? ""}`;
  try {
    if (operation.action === "write_file") return await writeOnComputer(send, verified, path, operation);
    if (operation.action !== "read_file") return refused("Only files are copied back.");
    const data = await readOnComputer(send, path);
    return answer({ content: data.toString("base64"), encoding: "base64", bytes: data.length, sha256: sha256(data) });
  } catch (error) {
    if (fromBridge(error)) throw error;
    return refused(error instanceof Error ? error.message : String(error));
  }
}

function serverEnd(data: Buffer, operation: Operation): unknown {
  // A file path does not list: this is how the copy tells a file from a folder.
  if (operation.action === "list_files") return refused("ENOTDIR: not a directory");
  if (operation.action !== "read_file") return refused("The handoff on the server is read only.");
  return answer({ content: data.toString("base64"), encoding: "base64", bytes: data.length, sha256: sha256(data) });
}

/** Copy one file to `root/path` on the computer. Resolves only when the
 * hash read back from the computer is the hash of `data`; rejects with the
 * reason otherwise, and the file is then not copied as far as anyone knows. */
export async function returnFileToComputer(input: {
  send: BridgeSend;
  /** Folders already seen as plain folders in this return. */
  verified: Set<string>;
  /** The destination folder on the computer, from the home folder ("~/..."). */
  root: string;
  /** The file's path under that folder, "/" between its parts. */
  path: string;
  data: Buffer;
}): Promise<CopiedFile> {
  const request: CopyComputerRequest = async (operation) => (operation.computer_id === SERVER_END
    ? serverEnd(input.data, operation)
    : computerEnd(input.send, input.verified, input.root, operation));
  const report = await copyBetweenComputers({
    request,
    from: { computer_id: SERVER_END, folder_id: "", path: input.path },
    to: { computer_id: COMPUTER_END, folder_id: "", path: input.path },
    active: () => true,
  });
  const landed = report.copied[0];
  if (!landed || landed.sha256 !== sha256(input.data)) throw new Error(`${input.path} did not land on the computer.`);
  return landed;
}
