// Wires the in-memory composer queue to the page's draft storage (#6615),
// so a message queued while the network or the server is down survives a
// quit or a restart. Sending still goes through the composer's usual retry:
// the same route, the same send id, the same conversation and bot.
import { t } from "@/lib/i18n";
import {
  bindFailedSendPersistence,
  failedComposerSends,
  forgetFailedComposerSend,
  isNetworkOffline,
  rememberFailedComposerSend,
  restoreFailedComposerSends,
  sendFailedUnanswered,
  type FailedComposerSend,
} from "./drafts";
import { claimSendsToResend, type SendToResend } from "./failed-send-return";
import { failedSendOwners, loadFailedSends, removeFailedSend, saveFailedSends } from "./failed-send-storage";

type Store = Pick<Storage, "getItem" | "setItem">;

type RetryCommon = {
  text: string;
  sendId: string;
  replyToId?: string;
  threadId?: string;
  onSent?: () => void;
  onError?: (reason: string, failure?: unknown) => boolean | void;
};
export type RetryAction =
  | (RetryCommon & { type: "send"; botId: string })
  | (RetryCommon & { type: "sendGroup"; groupId: string; mode: "chat" | "goal" });

export type LaunchRow = { personKey: string; draftId: string; send: FailedComposerSend };

type FlushDeps = {
  streamDown: () => boolean;
  onSent: (send: FailedComposerSend) => void;
};

const claimed = new Set<string>();
const reserved = new Set<string>();
const restoredPersons = new Set<string>();
const listeners = new Set<() => void>();
let cachedRows: LaunchRow[] = [];
let cachedKey = "";
let snapshotDirty = true;

function durable(sends: readonly FailedComposerSend[]): FailedComposerSend[] {
  return sends.filter((send) => send.offline === true || send.serverDown === true);
}

function writeDurable(store: Store, personKey: string, draftId: string, sends: readonly FailedComposerSend[]): void {
  const kept = durable(sends);
  if (kept.length === 0) {
    for (const send of loadFailedSends(store, personKey)[draftId] ?? []) {
      removeFailedSend(store, personKey, draftId, send.id);
    }
    return;
  }
  saveFailedSends(store, personKey, draftId, kept);
}

function notify(): void {
  snapshotDirty = true;
  for (const listener of listeners) listener();
}

/** Remember and forget write this person's queue. A null person stops writing. */
export function installFailedSendPersistence(personKey: string | null, store: Store | null): void {
  if (!personKey || !store) {
    bindFailedSendPersistence(null);
    return;
  }
  bindFailedSendPersistence((draftId, sends) => {
    writeDurable(store, personKey, draftId, sends);
    notify();
  });
}

/** One person, once per page load: a later call must not put back a line
 * the person already removed. */
export function restoreDurableQueue(store: Store, personKey: string): void {
  if (!personKey || restoredPersons.has(personKey)) return;
  restoredPersons.add(personKey);
  for (const [draftId, sends] of Object.entries(loadFailedSends(store, personKey))) {
    restoreFailedComposerSends(draftId, durable(sends));
  }
}

export function localDraftStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The line the composer already uses for this send. */
export function waitingLabel(send: FailedComposerSend): string {
  const text = send.text.trim() || t("composer.failed.attachment");
  if (send.serverDown) return t("composer.failed.waitingServer", { text });
  if (send.offline) return t("composer.failed.offline", { text });
  return t("composer.failed.notSent", { text });
}

/** Rows to show before the server has answered. With no signed-in person,
 * only a page that holds a single person's queue shows it: two people on
 * the same page stay hidden until the server says who is signed in.
 * A different signed-in person gets nothing. */
export function launchWaitingRows(store: Store, signedInKey: string | null): LaunchRow[] {
  const owners = failedSendOwners(store);
  const person = signedInKey
    ? (owners.includes(signedInKey) ? signedInKey : null)
    : (owners.length === 1 ? owners[0] ?? null : null);
  if (!person) return [];
  const rows: LaunchRow[] = [];
  for (const [draftId, sends] of Object.entries(loadFailedSends(store, person))) {
    for (const send of durable(sends)) rows.push({ personKey: person, draftId, send });
  }
  return rows;
}

export function launchWaitingSnapshot(): LaunchRow[] {
  if (!snapshotDirty) return cachedRows;
  const store = localDraftStore();
  const rows = store ? launchWaitingRows(store, null) : [];
  const key = rows.map((row) => `${row.personKey}\t${row.draftId}\t${row.send.id}`).join("\n");
  snapshotDirty = false;
  if (key === cachedKey) return cachedRows;
  cachedKey = key;
  cachedRows = rows;
  return cachedRows;
}

export function subscribeLaunchQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Removes one queued send from storage and, when it is on screen, from the
 * composer queue too. */
export function dismissQueuedSend(store: Store, personKey: string, draftId: string, id: string): void {
  if (failedComposerSends(draftId).some((send) => send.id === id)) forgetFailedComposerSend(draftId, id);
  removeFailedSend(store, personKey, draftId, id);
  notify();
}

/** First caller sends this id. The composer and the page flush share it, so
 * a reconnect does not post the same send twice. */
export function reserveFailedSendRetry(id: string): boolean {
  if (reserved.has(id)) return false;
  reserved.add(id);
  return true;
}

function routeOf(draftId: string): { kind: "bot" | "group"; id: string } | null {
  const match = /^(bot|group):([^:]+):/.exec(draftId);
  if (!match?.[1] || !match[2]) return null;
  return { kind: match[1] as "bot" | "group", id: match[2] };
}

function retryAction(item: SendToResend, deps: FlushDeps): RetryAction | null {
  const route = routeOf(item.draftId);
  if (!route) return null;
  const send = item.send;
  const common = {
    text: send.requestText,
    sendId: send.sendId,
    ...(send.replyToId ? { replyToId: send.replyToId } : {}),
    threadId: send.threadId,
    onSent: () => deps.onSent(send),
    onError: (_reason: string, failure?: unknown) => {
      const serverDown = sendFailedUnanswered(failure, deps.streamDown()) && !isNetworkOffline();
      rememberFailedComposerSend(item.draftId, {
        ...(serverDown ? { offline: true, serverDown: true as const } : {}),
        sendId: send.sendId,
        text: send.text,
        requestText: send.requestText,
        replyToId: send.replyToId,
        threadId: send.threadId,
        channelMode: send.channelMode,
        attachmentIds: send.attachmentIds,
      });
      // The composer owns the line. A server that is still down stays quiet;
      // any other refusal is the "not sent" line, not a second toast.
      return true;
    },
  };
  if (route.kind === "group") {
    return { type: "sendGroup", groupId: route.id, mode: send.channelMode ?? "chat", ...common };
  }
  return { type: "send", botId: route.id, ...common };
}

/** Hands this person's still-unclaimed queue to the usual retry, once. */
export function flushDurableQueue(
  store: Store,
  personKey: string,
  dispatch: (action: RetryAction) => void,
  deps: FlushDeps,
): void {
  if (!personKey) return;
  for (const item of claimSendsToResend(store, personKey, personKey, claimed)) {
    if (!reserveFailedSendRetry(item.send.id)) continue;
    const action = retryAction(item, deps);
    if (!action) continue;
    forgetFailedComposerSend(item.draftId, item.send.id);
    dispatch(action);
  }
}

export function resetFailedSendKeepForTests(): void {
  claimed.clear();
  reserved.clear();
  restoredPersons.clear();
  listeners.clear();
  cachedRows = [];
  cachedKey = "";
  snapshotDirty = true;
  bindFailedSendPersistence(null);
}
