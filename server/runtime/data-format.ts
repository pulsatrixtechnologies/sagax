// The data folder's format number (#5898, upstream #5172): what a release
// writes, the release before it can still read. The folder says which
// format it holds (`data-format.json`); a release that finds a folder newer
// than its own stops before it touches the data, and a server that opens a
// newer runtime database than it knows stops too (bot-registry.db keeps its
// own fence, server/bots/bot-registry-fence.ts). The rule matters on a
// downgrade: data a newer release wrote is left as it is, never rewritten by
// an older one into a shape the newer release would then refuse.
//
// Raise DATA_FORMAT together with a change another release cannot read:
// - the job runtime's rows (runtime.db): a new column the new rows fill, a
//   record field a release reads by name;
// - the data folder's own layout: a file an older release does not know.
// A change every release already reads (a new file, a new setting) needs no
// new number, and no file needs rewriting when the number moves.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

/** The format of a data folder this release writes. */
export const DATA_FORMAT = 1;

/** The file inside the data folder that holds its format number. */
export const DATA_FORMAT_FILE = "data-format.json";

export class DataFormatError extends Error {
  name = "DataFormatError";
}

/** A folder this release can read, or why it cannot. A file no release wrote
 * (unreadable, not an object) does not say what the folder holds: it is left
 * alone, so a release that wrote it reads it again. */
export function checkDataFormat(dataDir: string, format: number = DATA_FORMAT): void {
  const file = join(dataDir, DATA_FORMAT_FILE);
  let stamp: unknown;
  try {
    stamp = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return;
  }
  const found = typeof stamp === "object" && stamp !== null ? (stamp as { format?: unknown }).format : undefined;
  if (!Number.isSafeInteger(found)) return;
  if ((found as number) > format) {
    throw new DataFormatError(
      `The data folder was written by a newer release (data format ${found}); update Sagax to open it. It is left as it is: ${JSON.stringify(file)}.`,
    );
  }
}

/** Writes the folder's format number when it is missing or older. A folder
 * this release cannot read (checkDataFormat) or write is left alone, and the
 * release that can read it says so when it opens the folder. */
export function stampDataFormat(dataDir: string, format: number = DATA_FORMAT): void {
  const file = join(dataDir, DATA_FORMAT_FILE);
  const text = `${JSON.stringify({ format, note: "The data format this release writes. One release back still reads it. Do not edit it." }, null, 2)}\n`;
  try {
    const current = JSON.parse(readFileSync(file, "utf8")) as { format?: unknown };
    if (Number.isSafeInteger(current?.format) && (current.format as number) >= format) return;
  } catch {
    // Missing or not a stamp: written below.
  }
  try {
    writeFileAtomic(file, text, { mode: 0o600 });
  } catch {
    // A folder this release cannot write is left unstamped.
  }
}

