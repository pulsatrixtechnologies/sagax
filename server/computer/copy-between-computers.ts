// Copy one file or folder between two of the person's own shared computers,
// on demand (#8508). Server-side orchestration only: every byte is read from
// the source computer with read_file (which returns its sha256) and written
// to the destination with write_file under that hash, so a mismatch or a
// corrupted copy is reported and the copy is refused. No new authority: each
// operation keeps its own scope check on the lending desktop, nothing runs on
// the server's filesystem, and a destination file that changed while the copy
// ran is refused (expected_sha256). Pure, so the rule is tested on its own
// (copy-between-computers.test.ts).
//
// Bounds (reported, never silently truncated): at most COPY_MAX_FILES files,
// each at most COPY_MAX_FILE_BYTES, COPY_MAX_TOTAL_BYTES in total, depth 8.

/** One file action on a shared computer, the subset of sharedComputerOperation
 * the copy uses. The router decides whose computer a call may reach. */
export interface CopyComputerRequest {
  (operation: {
    computer_id: string;
    action: "list_files" | "read_file" | "write_file";
    folder_id: string;
    path?: string;
    content?: string;
    encoding?: "base64";
    expected_sha256?: string;
  }): Promise<unknown>;
}

export interface CopyEndpoint { computer_id: string; folder_id: string; path: string }

export interface CopyOptions {
  request: CopyComputerRequest;
  /** The source: a file, or a folder copied recursively. */
  from: CopyEndpoint;
  /** The destination folder; each source file lands here under its path. */
  to: CopyEndpoint;
  /** False once the requesting turn ended: queued jobs stop. */
  active: () => boolean;
}

export interface CopiedFile { path: string; bytes: number; sha256: string }
export interface SkippedEntry { path: string; reason: string }
export interface CopyReport { copied: CopiedFile[]; skipped: SkippedEntry[]; bytes: number }

export const COPY_MAX_FILES = 100;
/** The desktop's operation content cap is 350,000 base64 characters, about 262 KB of file. */
export const COPY_MAX_FILE_BYTES = 260_000;
export const COPY_MAX_TOTAL_BYTES = 2_000_000;
const COPY_MAX_DEPTH = 8;
const SHA = /^[a-f0-9]{64}$/;

type ReadResult = { content?: unknown; bytes?: unknown; sha256?: unknown };
type WriteResult = { written?: unknown; bytes?: unknown; sha256?: unknown };
type ListResult = { entries?: Array<{ name?: unknown; type?: unknown }>; truncated?: unknown };

const refusal = (message: string) => Object.assign(new Error(message), { status: 409, code: "copy_refused" });
const alreadyExists = (error: unknown) => /EEXIST|exists/i.test(String((error as Error)?.message ?? error));
const join = (prefix: string, name: string) => (prefix ? `${prefix}/${name}` : name);

/** Read one source file's content and hash. */
async function readSource(opts: CopyOptions, path: string): Promise<ReadResult & { sha256: string; content: string }> {
  const result = (await opts.request({
    computer_id: opts.from.computer_id, action: "read_file", folder_id: opts.from.folder_id, path, encoding: "base64",
  })) as ReadResult;
  const sha256 = String(result.sha256 ?? "");
  const content = String(result.content ?? "");
  if (!SHA.test(sha256) || typeof result.content !== "string") {
    throw refusal(`The source did not return a hash for ${path}. The copy was refused.`);
  }
  return { ...result, sha256, content };
}

/** Write one file to the destination under the source's hash and verify what
 * landed. An existing destination file must not have changed while the copy
 * ran (its own hash guards the overwrite); any mismatch is refused. */
async function writeVerified(opts: CopyOptions, path: string, content: string, sha256: string): Promise<CopiedFile> {
  const base = { computer_id: opts.to.computer_id, action: "write_file" as const, folder_id: opts.to.folder_id, path };
  let written: WriteResult;
  try {
    written = (await opts.request({ ...base, content, encoding: "base64" })) as WriteResult;
  } catch (error) {
    // An existing destination file is overwritten, never silently kept: the
    // overwrite carries the file's current hash, so one that changes while
    // the copy runs is refused by the desktop itself.
    if (!alreadyExists(error)) throw error;
    const current = (await opts.request({
      computer_id: opts.to.computer_id, action: "read_file", folder_id: opts.to.folder_id, path, encoding: "base64",
    })) as ReadResult;
    const currentSha = String(current.sha256 ?? "");
    if (!SHA.test(currentSha)) throw refusal(`The destination file ${path} could not be hashed. The copy was refused.`);
    written = (await opts.request({ ...base, content, encoding: "base64", expected_sha256: currentSha })) as WriteResult;
  }
  if (String(written.sha256 ?? "") !== sha256) {
    throw refusal(`Hash mismatch for ${path}: the copy landed as ${written.sha256}, not ${sha256}. The copy was refused.`);
  }
  const bytes = Number(written.bytes ?? Buffer.byteLength(content, "base64"));
  return { path, bytes, sha256 };
}

/** One file: read it from the source, write it to the destination under its hash. */
async function copyOneFile(opts: CopyOptions, path: string, copied: CopiedFile[], bytes: number): Promise<number> {
  const source = await readSource(opts, path);
  if (source.bytes !== undefined && Number(source.bytes) > COPY_MAX_FILE_BYTES) {
    throw refusal(`${path} is larger than the ${COPY_MAX_FILE_BYTES} bytes one file may carry. The copy was refused.`);
  }
  const file = await writeVerified(opts, path, source.content, source.sha256);
  const total = bytes + file.bytes;
  if (total > COPY_MAX_TOTAL_BYTES) throw refusal(`The copy passed ${COPY_MAX_TOTAL_BYTES} bytes at ${path}. It was refused before anything else moved.`);
  copied.push(file);
  return total;
}

/** Every file under a source folder, depth-first, with the bounds above.
 * `listPrefix` is where the listing reads on the source; `relPrefix` is the
 * path a file lands under on the destination. */
async function listFolder(opts: CopyOptions, listPrefix: string, relPrefix: string, depth: number): Promise<{ files: string[]; skipped: SkippedEntry[] }> {
  const files: string[] = [];
  const skipped: SkippedEntry[] = [];
  const result = (await opts.request({
    computer_id: opts.from.computer_id, action: "list_files", folder_id: opts.from.folder_id, ...(listPrefix ? { path: listPrefix } : {}),
  })) as ListResult;
  if (result.truncated) throw refusal(`The folder ${opts.from.path} has more than 200 entries at ${listPrefix || "its root"}. Narrow the copy to a smaller folder.`);
  for (const entry of result.entries ?? []) {
    const name = String(entry.name ?? "");
    if (!name || name.startsWith(".")) continue;
    const rel = join(relPrefix, name);
    if (entry.type === "directory") {
      if (depth >= COPY_MAX_DEPTH) { skipped.push({ path: rel, reason: "deeper than the copy goes" }); continue; }
      const nested = await listFolder(opts, join(listPrefix, name), rel, depth + 1);
      files.push(...nested.files);
      skipped.push(...nested.skipped);
    } else if (entry.type === "file") {
      files.push(rel);
    } else {
      skipped.push({ path: rel, reason: entry.type === "protected" ? "protected on the source computer" : "a link, never followed" });
    }
  }
  return { files, skipped };
}

/** Copy one file or folder between the person's two computers. A mismatch is
 * reported and the copy refused; a folder copies file by file, and a refusal
 * partway leaves the files already copied in place (each was verified). */
export async function copyBetweenComputers(opts: CopyOptions): Promise<CopyReport> {
  if (!opts.active()) throw refusal("The requesting turn ended");
  const source = opts.from.path.trim();
  const copied: CopiedFile[] = [];
  let bytes = 0;
  // A folder is a path that lists: the desktop lists it (entries back, an
  // empty folder lists nothing), while a file path fails the listing with
  // ENOTDIR and anything else (a missing path, ENOENT) is rethrown. The
  // desktop's read_file probe is not used to tell the two apart: it fails a
  // folder read with its own "Only regular, single-link files..." error, a
  // message this must not depend on.
  let listed: ListResult | undefined;
  try {
    listed = (await opts.request({
      computer_id: opts.from.computer_id, action: "list_files", folder_id: opts.from.folder_id, ...(source ? { path: source } : {}),
    })) as ListResult;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOTDIR") throw error;
  }
  if (!listed) {
    bytes = await copyOneFile(opts, source, copied, bytes);
    return { copied, skipped: [], bytes };
  }
  const { files, skipped } = await listFolder(opts, source, "", 0);
  if (files.length > COPY_MAX_FILES) {
    throw refusal(`The folder ${opts.from.path} holds more than ${COPY_MAX_FILES} files. Narrow the copy to a smaller folder.`);
  }
  if (!files.length) return { copied, skipped, bytes };
  for (const file of files) {
    if (!opts.active()) throw refusal("The requesting turn ended");
    // `file` is relative to the source folder; on the source it sits under it.
    const read = await readSource(opts, join(source, file));
    if (read.bytes !== undefined && Number(read.bytes) > COPY_MAX_FILE_BYTES) {
      throw refusal(`${file} is larger than the ${COPY_MAX_FILE_BYTES} bytes one file may carry. The copy was refused; the files already copied are in place and verified.`);
    }
    const landed = await writeVerified(opts, file, read.content, read.sha256);
    bytes += landed.bytes;
    if (bytes > COPY_MAX_TOTAL_BYTES) throw refusal(`The copy passed ${COPY_MAX_TOTAL_BYTES} bytes at ${file}. It was refused; the files already copied are in place and verified.`);
    copied.push(landed);
  }
  return { copied, skipped, bytes };
}