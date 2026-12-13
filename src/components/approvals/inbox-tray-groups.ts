// The Inbox tray's groups [D-20261212-052, D-20261212-104]: requests that
// ask the same thing sit under the newest one, behind a line that opens
// them. The rule is the shared one (shared/waiting-card-groups.ts); this
// only places the rows. Nothing is closed or answered here: each request
// keeps its own row, its own card and its own answer.
import type { InboxApproval } from "../../../shared/approvals-inbox";
import { groupWaitingCards, inboxWaitingFace } from "../../../shared/waiting-items";

/** The line under a request that has older requests asking the same thing. */
export interface InboxFoldLine {
  /** the newest request's key: the line opens and closes its group */
  head: string;
  /** how many older requests sit under it */
  count: number;
  open: boolean;
}

/** One placed row: a request, with the line that follows it when it heads a group. */
export interface InboxPlaced<T> {
  item: T;
  /** set on an older request listed under its group's newest one */
  under?: string;
  fold?: InboxFoldLine;
}

/**
 * Places the stack's rows. `entryOf` gives a row's waiting request, or
 * null for a row that is never grouped (an outcome, a notice). An older
 * request is listed right after its group's newest one, and only while the
 * group is open. A group is open when the person opened it, or when the
 * request that is selected is inside it: the open request is never hidden.
 */
export function placeInboxGroups<T>(rows: readonly T[], entryOf: (row: T) => InboxApproval | null, open: ReadonlySet<string>, selected: string | null): InboxPlaced<T>[] {
  const waiting = rows.flatMap((row) => { const entry = entryOf(row); return entry ? [{ row, entry }] : []; });
  const olderOf = new Map<string, readonly { row: T; entry: InboxApproval }[]>();
  const folded = new Set<string>();
  for (const group of groupWaitingCards(waiting, (each) => inboxWaitingFace(each.entry))) {
    if (group.folded.length === 0) continue;
    olderOf.set(group.visible.entry.key, group.folded);
    for (const older of group.folded) folded.add(older.entry.key);
  }
  const out: InboxPlaced<T>[] = [];
  for (const row of rows) {
    const entry = entryOf(row);
    if (entry && folded.has(entry.key)) continue;
    const older = entry ? olderOf.get(entry.key) : undefined;
    if (!entry || !older) { out.push({ item: row }); continue; }
    const isOpen = open.has(entry.key) || older.some((each) => each.entry.key === selected);
    out.push({ item: row, fold: { head: entry.key, count: older.length, open: isOpen } });
    if (isOpen) for (const each of older) out.push({ item: each.row, under: entry.key });
  }
  return out;
}
