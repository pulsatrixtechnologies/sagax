// [D-20261212-052] The Inbox is a tray that opens above the sidebar's bell,
// over the conversation; Expand opens the same list as a full page (#11389). This is its open state,
// outside the store because it changes no view: the bell toggles it, and every
// other entry to the Inbox (the address `#approvals…`, a widget's "open the
// approvals" button, the avatar's waiting dot, the `?view=inbox` link) asks
// it to open on a tab, with filters, on one request. The tray itself is
// src/components/approvals/InboxTray.tsx, mounted once in the shell
// (InboxTrayHost).
import { useSyncExternalStore } from "react";

import { DEFAULT_INBOX_FILTERS, type InboxFilters } from "../../shared/approvals-inbox";

export interface InboxTrayRequest {
  /** the tab and the filters to open on; what is left out is the default (Waiting, everything) */
  filters?: Partial<InboxFilters>;
  /** the request to open in the tray (its inbox key), when the entry names one */
  key?: string;
}

export interface InboxTrayOpen {
  /** grows with every request, so an open tray follows a second entry */
  nonce: number;
  filters: InboxFilters;
  key: string | null;
}

let open: InboxTrayOpen | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

function publish(next: InboxTrayOpen | null): void {
  open = next;
  for (const listener of listeners) listener();
}

/** Opens the tray, or moves an open tray to what this entry asks for. */
export function openInboxTray(request: InboxTrayRequest = {}): void {
  publish({
    nonce: ++nonce,
    filters: { ...DEFAULT_INBOX_FILTERS, ...request.filters },
    key: request.key ?? null,
  });
}

export function closeInboxTray(): void {
  if (open) publish(null);
}

/** The bell: opens on Waiting, closes an open tray. */
export function toggleInboxTray(request: InboxTrayRequest = {}): void {
  if (open) closeInboxTray();
  else openInboxTray(request);
}

export function inboxTrayOpen(): InboxTrayOpen | null {
  return open;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the tray was last asked to show, or null while it is closed. */
export function useInboxTrayOpen(): InboxTrayOpen | null {
  return useSyncExternalStore(subscribe, inboxTrayOpen, inboxTrayOpen);
}

// The full page (#11389) is asked the same way: what it was last asked to show,
// kept so that coming back to it finds the same filters.
let page: InboxTrayOpen = { nonce: 0, filters: DEFAULT_INBOX_FILTERS, key: null };

/** Opens the Inbox as a full page, or moves an open page to what this entry asks for. */
export function openInboxPage(dispatch: (action: { type: "showInbox" }) => void, request: InboxTrayRequest = {}): void {
  page = { nonce: ++nonce, filters: { ...DEFAULT_INBOX_FILTERS, ...request.filters }, key: request.key ?? null };
  for (const listener of listeners) listener();
  dispatch({ type: "showInbox" });
}

const readPage = () => page;

export function useInboxPageRequest(): InboxTrayOpen {
  return useSyncExternalStore(subscribe, readPage, readPage);
}

// One count, said once: while the tray is open and has read its list, the
// number on its Waiting tab is the bell's number too, so an answer lowers
// both in the same frame (the bell's own read of the server comes later).
let waiting: number | null = null;

/** The open tray's Waiting count, or null when it has none to say (closed, or still loading). */
export function publishInboxTrayCount(count: number | null): void {
  if (count === waiting) return;
  waiting = count;
  for (const listener of listeners) listener();
}

const readWaiting = () => waiting;

export function useInboxTrayCount(): number | null {
  return useSyncExternalStore(subscribe, readWaiting, readWaiting);
}
