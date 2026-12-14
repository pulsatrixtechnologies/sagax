// A research started from a confidential conversation stays private with it
// (server/research/research.ts, docs/confidential-threads.md). A workspace
// backup is an export an admin downloads, so it carries neither such a run
// (research.json, principals/<person>/research.json: its question and its
// sources) nor the report page that stays in that conversation
// (published-pages.json and what the page keeps on disk). Pure: the caller
// reads and writes.

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Whether a data-relative path is a person's research file (server/research/store.ts). */
export function researchFilePath(path: string): boolean {
  return path === "research.json" || /^principals\/[^/]+\/research\.json$/.test(path);
}

/** A run that stays out of a backup: marked to stay in its conversation, or
 * of a conversation that is confidential now. An entry that is not a run
 * record cannot be judged and stays out too. */
function runStaysOut(run: unknown, threads: ReadonlyMap<string, string>): boolean {
  if (!isRecord(run)) return true;
  return run.conversationOnly !== undefined || (typeof run.conversation === "string" && threads.has(run.conversation));
}

/** The ids of the report pages that stay in a confidential conversation
 * (`conversationOnly`, the page store's own mark), from the page index. */
export function confidentialPageIds(index: unknown, threads: ReadonlyMap<string, string>): Set<string> {
  const ids = new Set<string>();
  if (!threads.size || !isRecord(index) || !Array.isArray(index.pages)) return ids;
  for (const page of index.pages) {
    if (isRecord(page) && page.conversationOnly === true && typeof page.id === "string" && typeof page.threadId === "string" && threads.has(page.threadId)) ids.add(page.id);
  }
  return ids;
}

/** Whether a data-relative path is what one of those pages keeps on disk:
 * its versions, thumbnails and live session (published-pages/<id>), its
 * readers' files (page-files/<id>), its collections (page-store/<id>.json). */
export function confidentialPagePath(path: string, pages: ReadonlySet<string>): boolean {
  if (!pages.size) return false;
  const parts = path.split("/");
  if ((parts[0] === "published-pages" || parts[0] === "page-files") && parts.length >= 2) return pages.has(parts[1]!);
  return parts[0] === "page-store" && parts.length === 2 && pages.has(parts[1]!.replace(/\.json$/, ""));
}

/** What goes into the backup in place of a research file or the page index:
 * the same record without what stays in a confidential conversation.
 * undefined when the path is neither, or holds nothing to leave out: the
 * file is then copied as it is. A research file that cannot be read as one
 * goes in empty, as the store reads it: nothing of it can be judged. */
export function confidentialResearchCopy(path: string, read: () => unknown, threads: ReadonlyMap<string, string>, pages: ReadonlySet<string>): unknown {
  if (path === "published-pages.json") {
    if (!pages.size) return undefined;
    const index = read();
    if (!isRecord(index) || !Array.isArray(index.pages)) return undefined;
    return { ...index, pages: index.pages.filter((page) => !(isRecord(page) && typeof page.id === "string" && pages.has(page.id))) };
  }
  if (!researchFilePath(path)) return undefined;
  let file: unknown;
  try { file = read(); } catch { file = null; }
  if (!isRecord(file) || !Array.isArray(file.runs)) return { version: 1, runs: [] };
  const runs = file.runs.filter((run) => !runStaysOut(run, threads));
  return runs.length === file.runs.length ? undefined : { ...file, runs };
}
