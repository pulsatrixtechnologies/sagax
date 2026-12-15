// The data folder's mark (#5898, upstream #5172): data-format.json says the
// layout of the folder a release wrote, and what a release writes the release
// before it can still read. One module for the desktop and the server, like
// legacy-names.mjs: the desktop's lease (data-dir-lease.mjs) and the server's
// start (ensureDirs, server/config.ts) read the same mark the same way, and
// only the server writes it.
//
// One number per scope, each raised only with a change an older release could
// not read:
// - DATA_FORMAT (here): the folder's own layout, the files it holds and where;
// - RUNTIME_FORMAT (server/runtime/store.ts): the rows of runtime.db, in its
//   PRAGMA user_version;
// - REGISTRY_VERSION (server/bots/bot-registry-fence.ts): the rows of
//   bot-registry.db, in its PRAGMA user_version.
// A change every release already reads (a new file, a new setting) needs no
// new number, and no file needs rewriting when a number moves.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The layout of a data folder this release writes. */
export const DATA_FORMAT = 1;

/** The file inside the data folder that holds its mark. */
export const DATA_FORMAT_FILE = "data-format.json";

const MARK_TEXT = `${JSON.stringify({
  format: DATA_FORMAT,
  note: "The data format this release writes. One release back still reads it. Do not edit it.",
}, null, 2)}\n`;

/** A mark is a few dozen bytes: anything far larger is not one. */
const MAX_MARK_BYTES = 4096;

/** The number the folder's mark holds, or undefined when there is no mark to
 * read: no file, or a file that is not a mark (a symlink, a directory, an
 * unreadable file, not JSON, no whole number). A symlink is never followed.
 * Never throws. */
export function readDataFormat(dataDir) {
  const file = join(dataDir, DATA_FORMAT_FILE);
  let fd;
  try {
    if (!lstatSync(file).isFile()) return undefined;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_MARK_BYTES) return undefined;
    const mark = JSON.parse(readFileSync(fd, "utf8"));
    const format = typeof mark === "object" && mark !== null ? mark.format : undefined;
    return Number.isSafeInteger(format) ? format : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
    }
  }
}

/** Why this release cannot open the folder (a newer release marked it), or
 * undefined when it can. The caller refuses the start with this line. */
export function dataFormatRefusal(dataDir) {
  const found = readDataFormat(dataDir);
  if (found === undefined || found <= DATA_FORMAT) return undefined;
  return `The data folder was written by a newer release (data format ${found}); update Sagax to open it. It is left as it is: ${JSON.stringify(join(dataDir, DATA_FORMAT_FILE))}.`;
}

/** Writes this release's mark when the folder has none it can read, or an
 * older one; a folder that already carries this number (or a newer one, which
 * dataFormatRefusal refused first) is left as it is. Anything else at the
 * mark's name (a symlink, a foreign file) is replaced. writeFileAtomic is the
 * server's atomic writer (server/atomic.ts): it renames a temporary file over
 * the name, so a symlink is replaced and the file it pointed at is untouched.
 * Never throws: a mark that cannot be written (a read-only folder, a directory
 * at the mark's name) is returned for the caller to log, and the start goes
 * on with the folder unmarked. */
export function stampDataFormat(dataDir, writeFileAtomic) {
  const found = readDataFormat(dataDir);
  if (found !== undefined && found >= DATA_FORMAT) return undefined;
  try {
    writeFileAtomic(join(dataDir, DATA_FORMAT_FILE), MARK_TEXT, { mode: 0o600 });
    return undefined;
  } catch (error) {
    return error;
  }
}
