// Copy one file or folder between two of the person's own shared computers,
// on demand (#8508). Server-side orchestration only: every byte is read from
// the source computer with read_file (which returns its sha256) and written
// to the destination with write_file under that hash, so a mismatch or a
// corrupted copy is reported and the copy is refused. No new authority: each
// operation keeps its own scope check on the lending desktop, nothing runs on
// the server's filesystem, and a destination file that changed while the copy
// ran is refused (expected_sha256). Pure, so the rule is tested on its own
// (copy-between-computers.test.ts, driven by the desktop's own code).
//
// The computer answers every operation the way electron/shared-computer-access.mjs
// answers it: a resolved { content: [{ text: '<json>' }] }, and a refusal the
// same way as a resolved { isError: true, content } carrying its message. No
// error code crosses the bridge, only that message. A copy that moved nothing
// is never a success: a source that cannot be read or listed is refused with
// the computer's own words, naming the file.
//
// No ceilings of our own: the only per-file cap is the computer's own (256 KiB
// in one read, which the bridge cannot page), reported here as the refusal it
// is, naming the file. Progress is reported per file through onProgress and
// the stop is clean: active() false ends the copy between two files.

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
  /** The source: a file, or a folder copied recursively with its tree. */
  from: CopyEndpoint;
  /** The destination: where from.path lands. An empty path is the
   * destination folder's root; each source file keeps its path under it. */
  to: CopyEndpoint;
  /** False once the requesting turn ended: queued jobs stop. */
  active: () => boolean;
  /** Called after each file lands, in copy order, so progress is visible
   * while a long copy runs (no ceiling stands in its place). */
  onProgress?: (file: CopiedFile, index: number) => void;
}

export interface CopiedFile { path: string; bytes: number; sha256: string }
export interface SkippedEntry { path: string; reason: string }
export interface CopyReport { copied: CopiedFile[]; skipped: SkippedEntry[]; bytes: number }

const SHA = /^[a-f0-9]{64}$/;

type BridgeAnswer = { content?: Array<{ text?: unknown }>; isError?: unknown };

const refusal = (message: string) => Object.assign(new Error(message), { status: 409, code: "copy_refused" });
const join = (prefix: string, name: string) => (prefix ? `${prefix}/${name}` : name);
const bridgeText = (answer: BridgeAnswer) => String(answer.content?.[0]?.text ?? "");

/** The computer's refusal message when the answer is one, else undefined. */
function bridgeRefusal(result: unknown): string | undefined {
  const answer = result as BridgeAnswer;
  return answer?.isError === true ? bridgeText(answer) : undefined;
}

/** The JSON payload of one answer. A refusal (isError) is refused here, with
 * the computer's own words, naming what the copy was doing. */
function payload(result: unknown, doing: string): Record<string, unknown> {
  const refused = bridgeRefusal(result);
  if (refused !== undefined) throw refusal(`${doing} on the computer was refused: ${refused}`);
  const answer = result as BridgeAnswer;
  let parsed: unknown;
  try { parsed = JSON.parse(bridgeText(answer)); } catch {
    throw refusal(`${doing} did not come back as one JSON answer. The copy was refused.`);
  }
  if (!parsed || typeof parsed !== "object") throw refusal(`${doing} did not come back as one JSON answer. The copy was refused.`);
  return parsed as Record<string, unknown>;
}

/** Read one source file's content and hash. The computer's own per-read cap
 * (256 KiB, which the bridge cannot page) surfaces here as a refusal naming
 * the file. */
async function readSource(opts: CopyOptions, path: string): Promise<{ sha256: string; content: string }> {
  const read = payload(
    await opts.request({
      computer_id: opts.from.computer_id, action: "read_file", folder_id: opts.from.folder_id, path, encoding: "base64",
    }),
    `Reading ${path}`,
  );
  const sha256 = String(read.sha256 ?? "");
  const content = read.content;
  if (!SHA.test(sha256) || typeof content !== "string") {
    throw refusal(`The source computer did not return a hash for ${path}. The copy was refused.`);
  }
  return { sha256, content };
}

/** Write one file to the destination under the source's hash and verify what
 * landed. An existing destination file is overwritten, never silently kept:
 * the overwrite carries the file's current hash, so one that changes while
 * the copy runs is refused by the computer itself. */
async function writeVerified(opts: CopyOptions, path: string, content: string, sha256: string): Promise<CopiedFile> {
  const base = { computer_id: opts.to.computer_id, action: "write_file" as const, folder_id: opts.to.folder_id, path };
  const first = await opts.request({ ...base, content, encoding: "base64" });
  const exists = bridgeRefusal(first);
  if (exists === undefined) {
    const written = payload(first, `Writing ${path}`);
    if (String(written.sha256 ?? "") !== sha256) {
      throw refusal(`Hash mismatch for ${path}: the copy landed as ${written.sha256}, not ${sha256}. The copy was refused.`);
    }
    return { path, bytes: Number(written.bytes ?? Buffer.byteLength(content, "base64")), sha256 };
  }
  if (!/EEXIST|exists/i.test(exists)) {
    // The destination folder is read-only, protected, or the path is not a
    // file there: the computer's own words, naming the file.
    throw refusal(`Writing ${path} on the computer was refused: ${exists}`);
  }
  const current = payload(
    await opts.request({
      computer_id: opts.to.computer_id, action: "read_file", folder_id: opts.to.folder_id, path, encoding: "base64",
    }),
    `Reading the existing ${path}`,
  );
  const currentSha = String(current.sha256 ?? "");
  if (!SHA.test(currentSha)) throw refusal(`The destination file ${path} could not be hashed. The copy was refused.`);
  const rewritten = payload(
    await opts.request({ ...base, content, encoding: "base64", expected_sha256: currentSha }),
    `Overwriting ${path}`,
  );
  if (String(rewritten.sha256 ?? "") !== sha256) {
    throw refusal(`Hash mismatch for ${path}: the copy landed as ${rewritten.sha256}, not ${sha256}. The copy was refused.`);
  }
  return { path, bytes: Number(rewritten.bytes ?? Buffer.byteLength(content, "base64")), sha256 };
}

/** Every file under a source folder, depth-first, with the tree kept: `from`
 * is where the file lists on the source, `to` is the path it keeps under
 * `to.path` on the destination. Dot-prefixed names copy like any other.
 * Entries the source computer marks protected or a link are skipped, and the
 * report says so. */
async function collectFolder(opts: CopyOptions, listPrefix: string, relPrefix: string): Promise<{ files: Array<{ from: string; to: string }>; skipped: SkippedEntry[] }> {
  const files: Array<{ from: string; to: string }> = [];
  const skipped: SkippedEntry[] = [];
  const listed = payload(
    await opts.request({
      computer_id: opts.from.computer_id, action: "list_files", folder_id: opts.from.folder_id, ...(listPrefix ? { path: listPrefix } : {}),
    }),
    `Listing ${listPrefix || "the source folder"}`,
  );
  if (listed.truncated === true) {
    throw refusal(`The folder ${opts.from.path} lists more than 200 entries at ${listPrefix || "its root"}. Narrow the copy to a smaller folder.`);
  }
  for (const entry of Array.isArray(listed.entries) ? listed.entries : []) {
    const { name, type } = entry as { name?: unknown; type?: unknown };
    const src = join(listPrefix, String(name ?? ""));
    const rel = join(relPrefix, String(name ?? ""));
    if (type === "directory") {
      const nested = await collectFolder(opts, src, rel);
      files.push(...nested.files);
      skipped.push(...nested.skipped);
    } else if (type === "file") {
      files.push({ from: src, to: rel });
    } else {
      skipped.push({ path: rel, reason: type === "protected" ? "protected on the source computer" : "a link, never followed" });
    }
  }
  return { files, skipped };
}

/** Copy one file or folder between the person's two computers. A mismatch is
 * reported and the copy refused; a folder copies file by file with its tree,
 * and a refusal partway leaves the files already copied in place (each was
 * verified). */
export async function copyBetweenComputers(opts: CopyOptions): Promise<CopyReport> {
  if (!opts.active()) throw refusal("The requesting turn ended");
  const source = opts.from.path.trim();
  const dest = opts.to.path.trim();
  const copied: CopiedFile[] = [];
  let bytes = 0;
  // A folder is a path that lists: entries back, a file path fails the listing
  // (the computer's readdir says "not a directory", the only signal the bridge
  // carries), and anything else (a missing path, a refused or protected path)
  // is a refusal, never a silent success.
  const listed = await opts.request({
    computer_id: opts.from.computer_id, action: "list_files", folder_id: opts.from.folder_id, ...(source ? { path: source } : {}),
  });
  const refused = bridgeRefusal(listed);
  if (refused !== undefined && !/ENOTDIR|not a directory/i.test(refused)) {
    throw refusal(`The source ${source || "(the folder root)"} was refused by the computer: ${refused}`);
  }
  if (refused === undefined) {
    const { files, skipped } = await collectFolder(opts, source, "");
    for (const file of files) {
      if (!opts.active()) throw refusal("The requesting turn ended");
      const read = await readSource(opts, file.from);
      const landed = await writeVerified(opts, join(dest, file.to), read.content, read.sha256);
      copied.push(landed);
      bytes += landed.bytes;
      opts.onProgress?.(landed, copied.length);
    }
    return { copied, skipped, bytes };
  }
  // A file: read it, write it under to.path, verified. A source that cannot be
  // read refuses the copy here; nothing that moves nothing answers success.
  const read = await readSource(opts, source);
  const landed = await writeVerified(opts, dest, read.content, read.sha256);
  copied.push(landed);
  bytes += landed.bytes;
  opts.onProgress?.(landed, 1);
  return { copied, skipped: [], bytes };
}