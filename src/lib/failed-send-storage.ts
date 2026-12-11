// Each queued send has its own local storage entry, so two windows can
// queue or dismiss different sends without replacing each other's work.
import type { FailedComposerSend } from "./drafts.js";

const FAILED_SENDS_KEY = "omb-draft-failed-sends";
const SEND_PREFIX = "sagax.failedSend:";
export const FAILED_SEND_PERSON_KEY = "sagax.failedSendPerson";
let lastSavedAt = 0;
type FailedSendsByDraft = Record<string, FailedComposerSend[]>;
export type FailedSendStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function read(store: FailedSendStore, key: string): unknown {
  try {
    const raw = store.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function isSend(value: unknown): value is FailedComposerSend {
  const send = record(value);
  return typeof send.id === "string"
    && typeof send.sendId === "string"
    && typeof send.text === "string"
    && typeof send.requestText === "string"
    && typeof send.threadId === "string";
}

function personPrefix(personKey: string): string {
  return SEND_PREFIX + encodeURIComponent(personKey) + ":";
}

function sendKey(personKey: string, draftId: string, id: string): string {
  return personPrefix(personKey) + encodeURIComponent(draftId) + ":" + encodeURIComponent(id);
}

export function failedSendLastPerson(store: FailedSendStore): string | null {
  try {
    return store.getItem(FAILED_SEND_PERSON_KEY) || null;
  } catch {
    return null;
  }
}

export function rememberFailedSendPerson(store: FailedSendStore, personKey: string): void {
  try {
    if (failedSendLastPerson(store) !== personKey) store.setItem(FAILED_SEND_PERSON_KEY, personKey);
  } catch {
    // Storage may be unavailable in this window.
  }
}

export function saveFailedSends(store: FailedSendStore, personKey: string, draftId: string, sends: FailedComposerSend[]): void {
  try {
    for (const send of sends) {
      // Storage key enumeration can change after an insertion or removal.
      lastSavedAt = Math.max(Date.now() * 1000, lastSavedAt + 1);
      store.setItem(sendKey(personKey, draftId, send.id), JSON.stringify({ savedAt: lastSavedAt, send }));
    }
  } catch {
    // The send stays in memory if storage is unavailable or full.
  }
}

function legacyDrafts(store: FailedSendStore, personKey: string): Record<string, unknown> {
  return record(record(read(store, FAILED_SENDS_KEY))[personKey]);
}

/** One person's queued sends, including queues written by older versions. */
export function loadFailedSends(store: FailedSendStore, personKey: string): FailedSendsByDraft {
  const result = new Map<string, FailedComposerSend[]>();
  const prefix = personPrefix(personKey);
  const entries: { draftId: string; send: FailedComposerSend; savedAt: number }[] = [];
  try {
    for (const [draftId, value] of Object.entries(legacyDrafts(store, personKey))) {
      const sends = Array.isArray(value) ? value.filter(isSend) : [];
      const remaining = sends.filter((send) => read(store, sendKey(personKey, draftId, send.id)) === undefined);
      if (remaining.length || !sends.length) result.set(draftId, remaining);
    }
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key?.startsWith(prefix)) continue;
      const [draft] = key.slice(prefix.length).split(":");
      if (!draft) continue;
      const { savedAt, send } = record(read(store, key));
      if (typeof savedAt === "number" && isSend(send)) entries.push({ draftId: decodeURIComponent(draft), send, savedAt });
    }
  } catch {
    // Return any entries read before storage became unavailable.
  }
  entries.sort((a, b) => a.savedAt - b.savedAt || a.send.id.localeCompare(b.send.id));
  for (const { draftId, send } of entries) {
    const existing = result.get(draftId);
    if (existing) existing.push(send);
    else result.set(draftId, [send]);
  }
  return Object.fromEntries(result);
}

/** A different window dismissed this person's row. */
export function failedSendRemoval(personKey: string, event: StorageEvent): { draftId: string; id: string } | null {
  const prefix = personPrefix(personKey);
  if (!event.key?.startsWith(prefix) || (event.newValue !== null && event.newValue !== "null")) return null;
  const [draft, send] = event.key.slice(prefix.length).split(":");
  if (!draft || !send) return null;
  try {
    return { draftId: decodeURIComponent(draft), id: decodeURIComponent(send) };
  } catch {
    return null;
  }
}

export function removeFailedSend(store: FailedSendStore, personKey: string, draftId: string, id: string): void {
  try {
    const key = sendKey(personKey, draftId, id);
    const legacy = legacyDrafts(store, personKey)[draftId];
    if (Array.isArray(legacy) && legacy.some((send) => isSend(send) && send.id === id)) {
      // Hide this legacy row without rewriting any other legacy row.
      store.setItem(key, "null");
    } else {
      store.removeItem(key);
    }
  } catch {
    // Storage may be unavailable in this window.
  }
}
