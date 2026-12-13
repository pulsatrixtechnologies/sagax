// [M-20261210-019] The app's notices are Inbox items, never drawn in the
// sidebar, with one exception [M-20261210-022]: the update, ready or failed
// [D-20261210-037], and its release notes, and the server restarting,
// upgrading or unavailable, including Perspicax unreachable [D-20261210-038],
// stay in the sidebar's stack (SidebarNoticeStack). One mounted source
// computes them all (InboxNoticesSource, in the shell) and publishes them
// here; the sidebar's bell counts the Inbox's with the requests waiting on
// the person, the Inbox lists them, the sidebar stack draws its own. One
// list, one owner of each notice's "closed" memory. The badge's digits keep
// the skin's ink for text on red [D-20261210-039].
import { useSyncExternalStore } from "react";

export type InboxNoticeFamily = "wait" | "fix" | "new" | "tip";

export interface InboxNotice {
  /** stable per occurrence: a closed one stays closed for that occurrence */
  id: string;
  family: InboxNoticeFamily;
  title: string;
  body?: string;
  /** the bot the notice is about, when it is about one: its row wears that bot's mascot */
  botId?: string;
  /** First highlighted change, when this release has pages. */
  thumb?: string | null;
  action?: { label: string; run: () => void };
  dismiss: () => void;
  /** [M-20261210-022] drawn in the sidebar's stack, not in the Inbox */
  sidebar?: boolean;
}

let inbox: readonly InboxNotice[] = [];
let sidebar: readonly InboxNotice[] = [];
let inboxSignature = "[]";
let sidebarSignature = "[]";
const latest = new Map<string, InboxNotice>();
const listeners = new Set<() => void>();

/** What a person reads of a notice: a change there is a change of the list. */
function signatureOf(notices: readonly InboxNotice[]): string {
  return JSON.stringify(notices.map((notice) => [notice.id, notice.family, notice.title, notice.body ?? "", notice.thumb ?? "", notice.action?.label ?? ""]));
}

/** A reader's copy whose action and close always run the source's latest. */
function forReaders(notice: InboxNotice): InboxNotice {
  return {
    id: notice.id,
    family: notice.family,
    title: notice.title,
    ...(notice.body ? { body: notice.body } : {}),
    ...(notice.botId ? { botId: notice.botId } : {}),
    ...(notice.thumb ? { thumb: notice.thumb } : {}),
    ...(notice.action ? { action: { label: notice.action.label, run: () => latest.get(notice.id)?.action?.run() } } : {}),
    dismiss: () => latest.get(notice.id)?.dismiss(),
    ...(notice.sidebar ? { sidebar: true } : {}),
  };
}

/** The source hands its notices over at each render; readers wake only when
 * what they read changed, and the actions always run the source's latest. */
export function publishInboxNotices(notices: readonly InboxNotice[]): void {
  latest.clear();
  for (const notice of notices) latest.set(notice.id, notice);
  const nextInbox = notices.filter((notice) => !notice.sidebar);
  const nextSidebar = notices.filter((notice) => notice.sidebar);
  let changed = false;
  const inboxNext = signatureOf(nextInbox);
  if (inboxNext !== inboxSignature) { inboxSignature = inboxNext; inbox = nextInbox.map(forReaders); changed = true; }
  const sidebarNext = signatureOf(nextSidebar);
  if (sidebarNext !== sidebarSignature) { sidebarSignature = sidebarNext; sidebar = nextSidebar.map(forReaders); changed = true; }
  if (changed) for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const readInbox = () => inbox;
const readSidebar = () => sidebar;

/** The Inbox's notices the person has not closed. */
export function useInboxNotices(): readonly InboxNotice[] {
  return useSyncExternalStore(subscribe, readInbox, readInbox);
}

/** [M-20261210-022] The few the sidebar keeps: the update, ready or failed
 * [D-20261210-037], and its release notes, the server restarting, upgrading
 * or unavailable, including Perspicax unreachable [D-20261210-038]. */
export function useSidebarNotices(): readonly InboxNotice[] {
  return useSyncExternalStore(subscribe, readSidebar, readSidebar);
}

/** The bell's badge and the Inbox's Waiting tab: the requests waiting on the
 * person (the server's count) and the notices, one number. */
export function inboxWaitingTotal(waiting: number, notices: readonly unknown[]): number {
  return Math.max(0, waiting) + notices.length;
}

/** The badge's words: nothing at zero, the count up to 99, then "99+". */
export function inboxBadgeText(count: number): string | null {
  if (!(count > 0)) return null;
  return count > 99 ? "99+" : String(Math.floor(count));
}
