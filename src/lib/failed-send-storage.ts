// Sends that failed while the network or the server was down, kept in the
// page's local draft storage beside the composer drafts and send ids, so a
// quit or a restart during the outage does not lose them. One storage key
// holds an object filed by person, then by conversation (draftId): another
// person signed in on the same page never sees nor sends the first's queue.
import type { FailedComposerSend } from "./drafts.js";

const FAILED_SENDS_KEY = "omb-draft-failed-sends";
type FailedSendsByDraft = Record<string, FailedComposerSend[]>;
type Values = Record<string, unknown>;
type Store = Pick<Storage, "getItem" | "setItem">;

function read(store: Store, key: string): Values {
  try {
    const raw = store.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Values) : {};
  } catch {
    return {};
  }
}

function isSend(value: unknown): value is FailedComposerSend {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const send = value as Partial<FailedComposerSend>;
  return typeof send.id === "string"
    && typeof send.sendId === "string"
    && typeof send.text === "string"
    && typeof send.requestText === "string"
    && typeof send.threadId === "string";
}

function write(store: Store, all: Values): void {
  try {
    store.setItem(FAILED_SENDS_KEY, JSON.stringify(all));
  } catch {
    /* quota / private mode — the send stays in memory for this session */
  }
}

/** Files sends under a person's conversation so they survive a restart. */
export function saveFailedSends(store: Store, personKey: string, draftId: string, sends: FailedComposerSend[]): void {
  const all = read(store, FAILED_SENDS_KEY);
  const people = all[personKey] && typeof all[personKey] === "object" && !Array.isArray(all[personKey])
    ? { ...(all[personKey] as Values) }
    : {};
  people[draftId] = sends;
  all[personKey] = people;
  write(store, all);
}

/** Person keys that currently have at least one queued send on this page. */
export function failedSendOwners(store: Store): string[] {
  const owners: string[] = [];
  for (const person of Object.keys(read(store, FAILED_SENDS_KEY))) {
    const byDraft = loadFailedSends(store, person);
    if (Object.values(byDraft).some((sends) => sends.length > 0)) owners.push(person);
  }
  return owners;
}

/** One person's queued sends, by conversation; never throws. */
export function loadFailedSends(store: Store, personKey: string): FailedSendsByDraft {
  const people = read(store, FAILED_SENDS_KEY)[personKey];
  if (!people || typeof people !== "object" || Array.isArray(people)) return {};
  const result: FailedSendsByDraft = {};
  for (const [draftId, value] of Object.entries(people as Values)) {
    result[draftId] = Array.isArray(value) ? value.filter(isSend) : [];
  }
  return result;
}

/** Drops one queued send; the rest of this person's and every other person's queue stay. */
export function removeFailedSend(store: Store, personKey: string, draftId: string, id: string): void {
  const all = read(store, FAILED_SENDS_KEY);
  const people = all[personKey];
  if (!people || typeof people !== "object" || Array.isArray(people)) return;
  const byDraft = people as Values;
  const value = byDraft[draftId];
  if (!Array.isArray(value)) return;
  const remaining = value.filter((send) => !(isSend(send) && send.id === id));
  if (remaining.length) byDraft[draftId] = remaining;
  else delete byDraft[draftId];
  if (Object.keys(byDraft).length === 0) delete all[personKey];
  write(store, all);
}