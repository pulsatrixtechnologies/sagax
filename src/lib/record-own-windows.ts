// A record's window outside the app, in a desktop window of its own
// (M-20261210-006). The record window floats inside the app's window
// (record-window/RecordWindow.tsx) and cannot leave its edges; in the desktop
// app its head offers « Open in a window » (the page's own words and glyph,
// src/components/PageOpenWindowItem.tsx), and the record then lives in a
// system window that goes anywhere on any screen, the app staying behind.
//
// No second mechanism: it rides the artifact window bridge as a page or a bot's
// chat does (electron/artifact-window.mjs, src/lib/page-windows.ts,
// src/lib/chat-windows.ts). One window per person (D-20261210-023): asking
// again brings it forward, the desktop app keeps its size and place, and it
// opens the app's own page (`/artifact-window`) in the same
// session as the main window, so it reads as the signed-in person through the
// same cookie and nothing else: no address carries a token.
//
// The window learns which record it shows from the signed-in person's list of
// the records they kept in a window (`sagax.recordOwnWindows.v1:<person>`,
// localStorage of this server, read by the window's page only once the server
// has named that person). Another person signing in on the same server does
// not receive the previous person's labels, titles or conversation ids, and
// the previous person's windows close. The list is also what opens their
// windows again at the next start, without taking the focus, as every page
// kept in its window does (D-20261209-042); the person closing a window takes
// it off their list.
//
// The window speaks to the main window as the detached artifact window does
// (postAcrossWindows, src/lib/artifact-events.ts): Ask puts the record in the
// composer of the conversation it was opened from, « Put back in the app »
// opens it inside again, Connect and Sign in happen in the main window.
// Where there is no desktop bridge (a browser, iPhone, iPad) nothing here is
// offered: an option that cannot work is hidden
// (docs/design/ux-reference-grokbot-cursor.md, « une option impossible est masquée »).
import { listenAcrossWindows, postAcrossWindows } from "@/lib/artifact-events";
import { RECORD_WINDOW_PREFIX } from "@/components/artifacts/artifact-windows";
import { t } from "@/lib/i18n";
import { applySkin, applySkinDepth, applySkinTexture, readSkin, readSkinDepth, readSkinTexture } from "@/lib/skins";
import type { RecordCard, RecordRef } from "../../shared/record-cards";

export const RECORD_OWN_WINDOWS_KEY = "sagax.recordOwnWindows.v1";
/** The channel a record's window and the main window speak on. */
export const RECORD_WINDOW_CHANNEL = "sagax-record-window";
/** The bridge's ids are short: a record's key is hashed into one. */
const PENDING_RECORD_SUFFIX = ":pending";
const ACTIVE_RECORD_PERSON_KEY = "sagax.recordOwnWindows.activePerson";
const WINDOW_ID = /^record:window:[a-z0-9]{6,16}$/;
const LEGACY_WINDOW_ID = /^record:[a-z0-9]{6,16}$/;
const NAME = /^[a-z][a-z0-9_]{1,40}$/;
const RECORD_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const BOT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const DRAFT_ID = /^[A-Za-z0-9:_-]{1,200}$/;
const TEXT_MAX = 200;
/** A record's window with no conversation behind it still names a bot for the bridge. */
const NO_BOT = "record";
/** A new window shows itself within this long; past it the record inside goes anyway. */
export const RECORD_WINDOW_SHOWN_WAIT_MS = 4_000;

export interface RecordOwnWindow {
  windowId: string;
  /** the signed-in person this window belongs to */
  owner: string;
  /** the bot of the conversation it was opened from (the bridge's own field) */
  botId: string;
  record: RecordRef;
  /** the chip's words: the head's number while the card loads, and what Ask writes */
  label: string;
  /** the composer of the conversation it was opened from (`bot:<botId>:<threadId>`, a room's) */
  draftId?: string;
  /** the message that named the record */
  messageId?: string;
  /** the window's title: kind, number and title */
  title: string;
  at: number;
}

/** What a record's window says to the main window. */
export type RecordWindowMessage = { windowId: string; stamp: number } & (
  | { type: "ask" | "return"; record: RecordRef; label: string }
  | { type: "connect" | "sign-in" | "shown" }
  | { type: "title"; title: string }
);

function cyrb53(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Each signed-in person has one reusable desktop record window. */
export function recordWindowId(personId: string): string {
  return `${RECORD_WINDOW_PREFIX}window:${cyrb53(personId).padStart(6, "0")}`;
}

function legacyRecordWindowId(ref: RecordRef, person: string): string {
  return `${RECORD_WINDOW_PREFIX}${cyrb53(`${person}\u0000${ref.product}\u0000${ref.kind}\u0000${ref.id}`).padStart(6, "0")}`;
}

export function isRecordWindowId(id: unknown): id is string {
  return typeof id === "string" && WINDOW_ID.test(id);
}

const plain = (value: unknown, max = TEXT_MAX): string =>
  // eslint-disable-next-line no-control-regex
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

export function readRecordRef(raw: unknown): RecordRef | null {
  if (!raw || typeof raw !== "object") return null;
  const { product, kind, id } = raw as Partial<RecordRef>;
  return typeof product === "string" && NAME.test(product) && typeof kind === "string" && NAME.test(kind) && typeof id === "string" && RECORD_ID.test(id)
    ? { product, kind, id }
    : null;
}

/** The signed-in person's id, or null when the server has not named one. */
export function recordWindowPersonId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim().toLowerCase();
  return id || null;
}

/** That person's own list. The origin-wide key is not one: it named nobody. */
export function recordOwnWindowsKey(personId: string | null | undefined): string | null {
  const person = recordWindowPersonId(personId);
  return person ? `${RECORD_OWN_WINDOWS_KEY}:${person}` : null;
}

function readEntry(raw: unknown, person: string): RecordOwnWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const record = readRecordRef(value.record);
  const windowId = recordWindowId(person);
  if (!record || value.owner !== person) return null;
  if (value.windowId !== windowId && value.windowId !== legacyRecordWindowId(record, person)) return null;
  const botId = typeof value.botId === "string" && BOT_ID.test(value.botId) ? value.botId : NO_BOT;
  const label = plain(value.label) || record.id;
  const draftId = typeof value.draftId === "string" && DRAFT_ID.test(value.draftId) ? value.draftId : undefined;
  const messageId = typeof value.messageId === "string" && RECORD_ID.test(value.messageId) ? value.messageId : undefined;
  const title = plain(value.title, 120) || label;
  const at = typeof value.at === "number" && Number.isSafeInteger(value.at) && value.at > 0 ? value.at : 0;
  return { windowId, owner: person, botId, record, label, title, at, ...(draftId ? { draftId } : {}), ...(messageId ? { messageId } : {}) };
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The records this person kept in a window on this device, oldest first.
 * Anything malformed is dropped. Nobody named: nothing, and no other person's list is read. */
export function readRecordOwnWindows(personId: string | null | undefined): RecordOwnWindow[] {
  const key = recordOwnWindowsKey(personId);
  const person = recordWindowPersonId(personId);
  if (!key || !person) return [];
  try {
    const raw = storage()?.getItem(key);
    const value = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(value)) return [];
    // Keep the most recent owned record when upgrading from one window per record.
    const entry = value.map((item) => readEntry(item, person)).findLast((item) => item !== null);
    return entry ? [entry] : [];
  } catch {
    return [];
  }
}

function writeRecordOwnWindows(personId: string, list: readonly RecordOwnWindow[]): boolean {
  const key = recordOwnWindowsKey(personId);
  try {
    const store = storage();
    if (!store || !key) return false;
    if (list.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** The record a window shows for this person, or null. */
export function recordOwnWindow(windowId: string, personId: string | null | undefined): RecordOwnWindow | null {
  return readRecordOwnWindows(personId).find((entry) => entry.windowId === windowId) ?? null;
}

function keep(entry: RecordOwnWindow): boolean {
  return writeRecordOwnWindows(entry.owner, [entry]);
}

/** A requested replacement is separate from the last record the window accepted. */
export function recordWindowRequestKey(person: string): string {
  return `${RECORD_OWN_WINDOWS_KEY}${PENDING_RECORD_SUFFIX}:${person}`;
}

export function pendingRecordWindowRequest(person: string): RecordOwnWindow | null {
  try {
    const raw = storage()?.getItem(recordWindowRequestKey(person));
    return raw ? readEntry(JSON.parse(raw), person) : null;
  } catch {
    return null;
  }
}

export function listenRecordWindowRequests(person: string, onRequest: () => void): () => void {
  const key = recordWindowRequestKey(person);
  const onStorage = (event: StorageEvent) => { if (event.key === key) onRequest(); };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/** Only the latest pending request may be accepted or discarded. */
export function settleRecordWindowRequest(entry: RecordOwnWindow, accepted: boolean): boolean {
  if (pendingRecordWindowRequest(entry.owner)?.at !== entry.at) return false;
  if (accepted && !keep(entry)) return false;
  clearPendingRecordWindow(entry.owner);
  return true;
}

function clearPendingRecordWindow(person: string): void {
  try { storage()?.removeItem(recordWindowRequestKey(person)); } catch { /* storage unavailable */ }
}

/** The person closed a record's window: it does not come back next start. */
export function forgetRecordOwnWindow(windowId: string, personId: string | null | undefined): void {
  const person = recordWindowPersonId(personId);
  if (!person || windowId !== recordWindowId(person)) return;
  clearPendingRecordWindow(person);
  const list = readRecordOwnWindows(person);
  if (list.some((entry) => entry.windowId === windowId)) writeRecordOwnWindows(person, list.filter((entry) => entry.windowId !== windowId));
}

/** Close the desktop windows this person kept open. Their list stays, so the
 * windows come back when they sign in again (D-20261209-042). */
function closeRecordOwnWindows(person: string): void {
  clearPendingRecordWindow(person);
  void bridge()?.close(recordWindowId(person)).catch(() => {});
}

/** A list kept before windows were scoped to a person names nobody. Close those
 * windows and drop it. It is not copied onto whoever signs in next. */
function closeUnscopedRecordWindows(store: Storage): void {
  const ids: string[] = [];
  try {
    const raw = store.getItem(RECORD_OWN_WINDOWS_KEY);
    if (raw === null) return;
    store.removeItem(RECORD_OWN_WINDOWS_KEY);
    const value = JSON.parse(raw) as unknown;
    if (Array.isArray(value)) {
      for (const one of value) {
        if (!one || typeof one !== "object") continue;
        const id = (one as { windowId?: unknown }).windowId;
        if (typeof id === "string" && LEGACY_WINDOW_ID.test(id)) ids.push(id);
      }
    }
  } catch { /* a list that does not parse is still dropped */ }
  const desktop = bridge();
  for (const id of ids) void desktop?.close(id).catch(() => {});
}

/** Reconcile windows even when account navigation remounted the main renderer. */
export function syncRecordOwnWindowsPerson(person: string | null, previous: string | null): void {
  if (!bridge()) return;
  try {
    const store = storage();
    previous ??= store?.getItem(ACTIVE_RECORD_PERSON_KEY) ?? null;
    if (store) {
      closeUnscopedRecordWindows(store);
      if (person) store.setItem(ACTIVE_RECORD_PERSON_KEY, person);
      else if (previous) store.removeItem(ACTIVE_RECORD_PERSON_KEY);
    }
  } catch { /* storage unavailable */ } finally {
    if (previous && previous !== person) closeRecordOwnWindows(previous);
  }
  if (person) {
    // A request that was still waiting for confirmation when the app stopped
    // must never take the accepted record's place on restore.
    clearPendingRecordWindow(person);
    reopenRecordOwnWindows(person);
  }
}

/** Returning is handled by the main window before it closes the detached one. */
export function closeReturnedRecordWindow(entry: RecordOwnWindow): void {
  forgetRecordOwnWindow(entry.windowId, entry.owner);
  void bridge()?.close(entry.windowId).catch(() => {});
}

function bridge() {
  return typeof window !== "undefined" ? window.ogb?.artifactWindow : undefined;
}

/** Whether a record can go in a window of its own here: the desktop app only.
 * A browser, iPhone and iPad have no such window, and the control is not shown. */
export function canOpenRecordInOwnWindow(): boolean {
  return typeof bridge()?.open === "function" || typeof window !== "undefined" && typeof window.artifactWindowSelf?.requestRecordOpen === "function";
}

/** The window's title: the kind, the number and the record's title, from its card. */
export function recordWindowTitle(card: Pick<RecordCard, "kind" | "number" | "title"> | null | undefined, fallback: { kind: string; label: string }): string {
  const kind = card?.kind.name || fallback.kind;
  const number = card?.number || fallback.label;
  const title = card?.title?.trim();
  if (!title || title === number) return plain(t("recordCard.dialogName", { kind, number }), 120);
  return plain(t("recordCard.ownWindow.title", { kind, number, title }), 120);
}

/** The bot a record's window is filed under: the conversation's, else none. */
function botOfDraft(draftId: string | undefined): string {
  const [surface, botId] = (draftId ?? "").split(":");
  return surface === "bot" && botId && BOT_ID.test(botId) ? botId : NO_BOT;
}

export interface OpenRecordOwnWindow {
  record: RecordRef;
  label: string;
  draftId?: string;
  messageId?: string;
  title: string;
  /** the signed-in person: without one the window is refused and nothing is kept */
  personId: string;
  /** the size of the record window inside the app: the new window takes it */
  width?: number;
  height?: number;
}

export type RecordWindowOpenResult = "created" | "focused" | "refused";

/** Detached chats delegate to the main renderer through their narrow desktop bridge. */
export async function requestRecordWindowOpen(request: OpenRecordOwnWindow): Promise<RecordWindowOpenResult> {
  if (bridge()) return openRecordInOwnWindow(request);
  return window.artifactWindowSelf?.requestRecordOpen?.(request).catch(() => "refused" as const) ?? "refused";
}

function openDesktopRecord(entry: RecordOwnWindow, size: Pick<OpenRecordOwnWindow, "width" | "height">, focus: boolean, keepTitle = false): Promise<RecordWindowOpenResult> {
  const desktop = bridge();
  if (!desktop) return Promise.resolve("refused");
  return desktop.open({
    botId: entry.botId, artifactId: entry.windowId, title: entry.title, ...size,
    ...(focus ? {} : { focus: false }),
    ...(keepTitle ? { keepRecordTitle: true } : {}),
  }).catch(() => "refused" as const);
}

let lastRecordRequestStamp = 0;

export async function openRecordInOwnWindow(request: OpenRecordOwnWindow): Promise<RecordWindowOpenResult> {
  const person = recordWindowPersonId(request.personId);
  const store = storage();
  if (!bridge() || !person || !store) return "refused";
  const windowId = recordWindowId(person);
  const before = recordOwnWindow(windowId, person);
  const at = Math.max(Date.now(), (before?.at ?? 0) + 1, lastRecordRequestStamp + 1);
  lastRecordRequestStamp = at;
  const entry = readEntry({ ...request, windowId, owner: person, botId: botOfDraft(request.draftId), at }, person);
  if (!entry) return "refused";
  const size = (value: number | undefined) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined);
  const result = await openDesktopRecord(entry, { width: size(request.width), height: size(request.height) }, true, true);
  if (result === "refused") return result;
  try {
    // A late reply must not replace a newer pending or accepted request.
    if (at !== lastRecordRequestStamp) return result;
    const activePerson = store.getItem(ACTIVE_RECORD_PERSON_KEY);
    if (activePerson && activePerson !== person) return "refused";
    const current = recordOwnWindow(windowId, person);
    const pending = pendingRecordWindowRequest(person);
    if (at > Math.max(current?.at ?? 0, pending?.at ?? 0)) store.setItem(recordWindowRequestKey(person), JSON.stringify(entry));
  } catch {
    if (result === "created") void bridge()?.close(windowId).catch(() => {});
    return "refused";
  }
  return result;
}

/** Restore only the accepted record without taking the focus. */
export function reopenRecordOwnWindows(personId: string | null | undefined): void {
  for (const entry of readRecordOwnWindows(personId)) void openDesktopRecord(entry, {}, false);
}

/** Update the accepted snapshot and native title together. The request stamp stays put. */
export function retitleRecordOwnWindow(entry: RecordOwnWindow, title: string): void {
  const next = plain(title, 120);
  if (!next) return;
  const accepted = { ...entry, title: next };
  if (entry.title !== next) keep(accepted);
  void openDesktopRecord(accepted, {}, false);
}

function readMessage(raw: unknown): RecordWindowMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!isRecordWindowId(value.windowId)) return null;
  const { windowId, stamp } = value;
  if (typeof stamp !== "number" || !Number.isSafeInteger(stamp) || stamp < 0) return null;
  if (value.type === "ask" || value.type === "return") {
    const record = readRecordRef(value.record);
    const label = plain(value.label);
    return record ? { type: value.type, windowId, stamp, record, label: label || record.id } : null;
  }
  if (value.type === "connect" || value.type === "sign-in" || value.type === "shown") return { type: value.type, windowId, stamp };
  if (value.type === "title") {
    const title = plain(value.title, 120);
    return title ? { type: "title", windowId, stamp, title } : null;
  }
  return null;
}

/** A record's window speaks to the main window (and the main window's opener). */
export function postRecordWindowMessage(message: RecordWindowMessage): void {
  postAcrossWindows(RECORD_WINDOW_CHANNEL, message);
}

export function listenRecordWindowMessages(onMessage: (message: RecordWindowMessage) => void): () => void {
  return listenAcrossWindows(RECORD_WINDOW_CHANNEL, readMessage, onMessage);
}

/** Resolves once the record's new window says it shows the record, or after
 * `ms`: the record inside goes then, so it never leaves an empty screen. */
export function whenRecordWindowShown(windowId: string, ms = RECORD_WINDOW_SHOWN_WAIT_MS): Promise<void> {
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = setTimeout(() => { stop(); resolve(); }, ms);
    stop = listenRecordWindowMessages((message) => {
      if (message.type !== "shown" || message.windowId !== windowId) return;
      clearTimeout(timer);
      stop();
      resolve();
    });
  });
}

/** From a record's own window: bring the app's window forward (its Ask, Put back). */
export function showMainWindow(): void {
  void window.artifactWindowSelf?.showMain?.().catch(() => {});
}

/** The record skeleton is drawn and the desktop app can reveal the window. */
export function recordWindowReady(): void {
  void window.artifactWindowSelf?.ready?.().catch(() => {});
}

/** A record's own window wears the skin chosen in the app's window at once:
 * the choice is in this server's storage (`omb-skin*`), and its change reaches
 * this window as a storage event. The language follows the same way
 * (useLanguageChoice, ArtifactStandaloneWindow.tsx). Returns the remover. */
export function followSkinAcrossWindows(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && !event.key.startsWith("omb-skin")) return;
    applySkin(readSkin());
    applySkinDepth(readSkinDepth());
    applySkinTexture(readSkinTexture());
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
