import { useCallback, useSyncExternalStore } from "react";
import { api } from "@/state/store/api";

/** The addresses a waiting Gmail send may leave from. The chat, its sheet and
 * the floating copy draw the same request: what one of them learns or starts
 * is kept here by request id, so all of them show and lock the same thing. */
export interface EmailSenderState {
  addresses: readonly string[];
  /** The server is checking another address: no answer may leave meanwhile. */
  changing: boolean;
  error?: unknown;
}

export interface EmailSenderTarget { requestId: string; threadId: string; botId?: string; account?: string }

interface Entry {
  target: EmailSenderTarget;
  state: EmailSenderState;
  listeners: Set<() => void>;
  read: number;
  failures: number;
  retry?: ReturnType<typeof setTimeout>;
}

const IDLE: EmailSenderState = { addresses: [], changing: false };
/** The server checks for 8 s at most at each of its two steps. */
export const SENDER_CHANGE_MS = 20_000;
/** A list that failed is asked for again on its own, then left alone. */
export const SENDER_RETRY_MS = [5_000, 15_000, 45_000, 120_000];

const entries = new Map<string, Entry>();
/** The last list read for a mail account: the card that replaces this one starts with
 * it, from its first paint, so it never folds and grows again under the
 * reader. The server checks the address again at each step. */
const known = new Map<string, EmailSenderState>();
const ownerOf = (threadId: string, botId?: string, account?: string) => JSON.stringify([threadId, botId, account]);

export const emailSenderPath = (threadId: string) => `/api/threads/${encodeURIComponent(threadId)}/email-drafts`;

function put(entry: Entry, next: Partial<EmailSenderState>) {
  entry.state = { ...entry.state, ...next };
  for (const listener of entry.listeners) listener();
}

function load(entry: Entry) {
  const { requestId, threadId, botId, account } = entry.target;
  const read = ++entry.read;
  clearTimeout(entry.retry);
  const current = () => entries.get(requestId) === entry && entry.read === read;
  void api<{ addresses: string[]; unchecked?: boolean }>(emailSenderPath(threadId), {
    method: "POST", body: JSON.stringify({ action: "senderOptions", requestId, botId }), timeoutMs: SENDER_CHANGE_MS,
  }).then((result) => {
    if (result.unchecked) throw new Error("unchecked");
    if (!current()) return;
    entry.failures = 0;
    known.set(ownerOf(threadId, botId, account), { ...IDLE, addresses: result.addresses });
    put(entry, { addresses: result.addresses });
  }).catch(() => {
    if (!current()) return;
    const wait = SENDER_RETRY_MS[entry.failures++];
    if (wait !== undefined) entry.retry = setTimeout(() => load(entry), wait);
  });
}

/** The server refused the address after the yes: read the list again. */
export function refreshEmailSender(requestId: string) {
  const entry = entries.get(requestId);
  if (entry) load(entry);
}

/** Ask for another address. The server closes this request and opens one that
 * names it, so this one stays locked until its last copy leaves the screen.
 * Resolves to the new request's id, or to nothing when it was refused. */
export async function changeEmailSender(requestId: string, from: string): Promise<string | undefined> {
  const entry = entries.get(requestId);
  if (!entry || entry.state.changing) return;
  const { threadId, botId } = entry.target;
  put(entry, { changing: true, error: undefined });
  try {
    const next = await api<{ requestId: string }>(emailSenderPath(threadId), {
      method: "POST", body: JSON.stringify({ action: "changeSender", requestId, botId, from }), timeoutMs: SENDER_CHANGE_MS,
    });
    return next.requestId;
  } catch (error) {
    put(entry, { changing: false, error });
    load(entry);
    return;
  }
}

export function useEmailSenderState(target: EmailSenderTarget | undefined): EmailSenderState {
  const { requestId, threadId, botId, account } = target ?? {};
  const subscribe = useCallback((listener: () => void) => {
    if (!requestId || !threadId) return () => {};
    let entry = entries.get(requestId);
    if (!entry) {
      entry = { target: { requestId, threadId, botId, account }, state: known.get(ownerOf(threadId, botId, account)) ?? IDLE, listeners: new Set(), read: 0, failures: 0 };
      entries.set(requestId, entry);
      load(entry);
    }
    const mine = entry;
    mine.listeners.add(listener);
    return () => {
      mine.listeners.delete(listener);
      if (mine.listeners.size) return;
      clearTimeout(mine.retry);
      entries.delete(requestId);
    };
  }, [requestId, threadId, botId, account]);
  const read = () => !requestId || !threadId ? IDLE : entries.get(requestId)?.state ?? known.get(ownerOf(threadId, botId, account)) ?? IDLE;
  return useSyncExternalStore(subscribe, read, () => IDLE);
}
