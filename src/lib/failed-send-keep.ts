// Wires the composer's failed sends to the page's durable queue (#6615).
import { t } from "@/lib/i18n";
import {
  bindFailedSendPersistence,
  clearFailedComposerSends,
  failedComposerSends,
  forgetFailedComposerSend,
  restoreFailedComposerSends,
  type FailedComposerSend,
} from "./drafts";
import { claimSendsToResend } from "./failed-send-return";
import { buildFailedSendRetry, type RetryAction, type RetryRoute } from "./failed-send-retry";
import {
  failedSendLastPerson,
  failedSendRemoval,
  loadFailedSends,
  rememberFailedSendPerson,
  removeFailedSend,
  saveFailedSends,
  type FailedSendStore,
} from "./failed-send-storage";

type LaunchRow = { personKey: string; draftId: string; send: FailedComposerSend };

type FlushDeps = {
  streamDown: () => boolean;
  imageTargetsSupport: (route: RetryRoute, send: FailedComposerSend, message: string, mode: "chat" | "goal") => boolean | undefined;
  showRefusal: (reason: string) => void;
};

const claimed = new Set<string>();
const reserved = new Set<string>();
const listeners = new Set<() => void>();
let activePerson: string | null = null;
let cachedRows: LaunchRow[] = [];
let cachedKey = "";
let cachedPerson: string | null = null;
let snapshotDirty = true;

function durable(send: FailedComposerSend): boolean {
  return send.offline === true || send.serverDown === true;
}

function notify(): void {
  snapshotDirty = true;
  for (const listener of listeners) listener();
}

/** Bind this page's live queue to the identity supplied by its config. */
export function installFailedSendPersistence(personKey: string | null, store: FailedSendStore | null): void {
  if (activePerson !== personKey) {
    if (activePerson) clearFailedComposerSends();
    claimed.clear();
    reserved.clear();
    activePerson = personKey;
  }
  if (!personKey || !store) {
    bindFailedSendPersistence(null);
    return;
  }
  rememberFailedSendPerson(store, personKey);
  bindFailedSendPersistence((draftId, change) => {
    if ("removed" in change) removeFailedSend(store, personKey, draftId, change.removed);
    else if (durable(change.added)) saveFailedSends(store, personKey, draftId, [change.added]);
    notify();
  });
  notify();
}

export function restoreDurableQueue(store: FailedSendStore, personKey: string): void {
  for (const [draftId, sends] of Object.entries(loadFailedSends(store, personKey))) {
    restoreFailedComposerSends(draftId, sends.filter((send) => durable(send) && !reserved.has(send.id)));
  }
}

export function followFailedSendDismissals(store: FailedSendStore, personKey: string): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== store || activePerson !== personKey) return;
    const removed = failedSendRemoval(personKey, event);
    if (removed) forgetFailedComposerSend(removed.draftId, removed.id, true);
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

export function localDraftStore(): FailedSendStore | null {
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

export function launchWaitingRows(store: FailedSendStore, personKey: string | null): LaunchRow[] {
  if (!personKey) return [];
  return Object.entries(loadFailedSends(store, personKey)).flatMap(([draftId, sends]) =>
    sends.filter(durable).map((send) => ({ personKey, draftId, send })));
}

export function launchWaitingSnapshot(): LaunchRow[] {
  const store = localDraftStore();
  const person = store && (activePerson ?? failedSendLastPerson(store));
  if (!snapshotDirty && person === cachedPerson) return cachedRows;
  cachedPerson = person;
  const rows = store ? launchWaitingRows(store, person) : [];
  const key = JSON.stringify(rows);
  snapshotDirty = false;
  if (key === cachedKey) return cachedRows;
  cachedKey = key;
  cachedRows = rows;
  return cachedRows;
}

export function subscribeLaunchQueue(listener: () => void): () => void {
  if (listeners.size === 0) snapshotDirty = true;
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea === localDraftStore()) {
      snapshotDirty = true;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    listeners.delete(listener);
  };
}

export function dismissQueuedSend(store: FailedSendStore, personKey: string, draftId: string, id: string): void {
  if ((activePerson ?? failedSendLastPerson(store)) !== personKey) return;
  if (activePerson === personKey && failedComposerSends(draftId).some((send) => send.id === id)) {
    forgetFailedComposerSend(draftId, id, true);
  }
  removeFailedSend(store, personKey, draftId, id);
  notify();
}

/** The composer and the page flush share a reservation for each retry. */
export function reserveFailedSendRetry(id: string): boolean {
  if (reserved.has(id)) return false;
  reserved.add(id);
  return true;
}

export function releaseFailedSendRetry(id: string): void {
  claimed.delete(id);
  reserved.delete(id);
}

function routeOf(draftId: string): RetryRoute | null {
  const match = /^(bot|group):([^:]+):/.exec(draftId);
  if (!match?.[2]) return null;
  return match[1] === "group" ? { type: "sendGroup", groupId: match[2] } : { type: "send", botId: match[2] };
}

export function flushDurableQueue(
  store: FailedSendStore,
  personKey: string,
  dispatch: (action: RetryAction) => void,
  deps: FlushDeps,
): void {
  if (!personKey || personKey !== activePerson) return;
  for (const { draftId, send } of claimSendsToResend(store, personKey, personKey, claimed)) {
    const route = routeOf(draftId);
    if (!route || !durable(send) || !reserveFailedSendRetry(send.id)) continue;
    const action = buildFailedSendRetry(route, draftId, send, {
      streamDown: deps.streamDown,
      isCurrentPerson: () => activePerson === personKey,
      imageTargetsSupport: (message, mode) => deps.imageTargetsSupport(route, send, message, mode),
      showRefusal: deps.showRefusal,
      onDeferred: () => releaseFailedSendRetry(send.id),
    });
    if (action) dispatch(action);
  }
}

export function resetFailedSendKeepForTests(): void {
  installFailedSendPersistence(null, null);
  listeners.clear();
  cachedRows = [];
  cachedKey = "";
  cachedPerson = null;
  snapshotDirty = true;
}
