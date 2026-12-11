// A record's window outside the app, in a desktop window of its own
// (M-20261210-006). The record window floats inside the app's window
// (record-window/RecordWindow.tsx) and cannot leave its edges; in the desktop
// app its head offers « Open in a window » (the page's own words and glyph,
// src/components/PageOpenWindowItem.tsx), and the record then lives in a
// system window that goes anywhere on any screen, the app staying behind.
//
// No second mechanism: it rides the artifact window bridge as a page or a bot's
// chat does (electron/artifact-window.mjs, src/lib/page-windows.ts,
// src/lib/chat-windows.ts). One window per record, keyed `record:<key>`:
// asking again brings it forward, the desktop app keeps its size and place per
// window and it opens the app's own page (`/artifact-window`) in the same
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
/** As many as the desktop app opens (MAX_ARTIFACT_WINDOWS). */
export const RECORD_OWN_WINDOWS_MAX = 24;
/** The bridge's ids are short: a record's key is hashed into one. */
const ACTIVE_RECORD_PERSON_KEY = "sagax.recordOwnWindows.activePerson";
const WINDOW_ID = /^record:[a-z0-9]{6,16}$/;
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
  /** the window's title: kind, number and title */
  title: string;
}

/** What a record's window says to the main window. */
export type RecordWindowMessage =
  | { type: "ask"; windowId: string; record: RecordRef; label: string }
  | { type: "return"; windowId: string; record: RecordRef; label: string }
  | { type: "connect" | "sign-in" | "shown"; windowId: string }
  | { type: "title"; windowId: string; title: string };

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

/** The one window of a record: the same record always gets the same id. Pure. */
export function recordWindowId(ref: RecordRef, personId: string): string {
  return `${RECORD_WINDOW_PREFIX}${cyrb53(`${personId}\u0000${ref.product}\u0000${ref.kind}\u0000${ref.id}`).padStart(6, "0")}`;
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
  if (!record || value.windowId !== recordWindowId(record, person)) return null;
  if (value.owner !== person) return null;
  const botId = typeof value.botId === "string" && BOT_ID.test(value.botId) ? value.botId : NO_BOT;
  const label = plain(value.label) || record.id;
  const draftId = typeof value.draftId === "string" && DRAFT_ID.test(value.draftId) ? value.draftId : undefined;
  const title = plain(value.title, 120) || label;
  return { windowId: value.windowId, owner: person, botId, record, label, title, ...(draftId ? { draftId } : {}) };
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
    const seen = new Set<string>();
    return value.flatMap((one) => {
      const entry = readEntry(one, person);
      if (!entry || seen.has(entry.windowId)) return [];
      seen.add(entry.windowId);
      return [entry];
    }).slice(-RECORD_OWN_WINDOWS_MAX);
  } catch {
    return [];
  }
}

function writeRecordOwnWindows(personId: string, list: readonly RecordOwnWindow[]): void {
  const key = recordOwnWindowsKey(personId);
  try {
    const store = storage();
    if (!store || !key) return;
    if (list.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(list.slice(-RECORD_OWN_WINDOWS_MAX)));
  } catch {
    /* private mode: the window still opens, it does not come back next start */
  }
}

/** The record a window shows for this person, or null. */
export function recordOwnWindow(windowId: string, personId: string | null | undefined): RecordOwnWindow | null {
  return readRecordOwnWindows(personId).find((entry) => entry.windowId === windowId) ?? null;
}

function keep(entry: RecordOwnWindow): void {
  writeRecordOwnWindows(entry.owner, [...readRecordOwnWindows(entry.owner).filter((one) => one.windowId !== entry.windowId), entry]);
}

/** The person closed a record's window: it does not come back next start. */
export function forgetRecordOwnWindow(windowId: string, personId: string | null | undefined): void {
  const person = recordWindowPersonId(personId);
  if (!person) return;
  const list = readRecordOwnWindows(person);
  if (list.some((entry) => entry.windowId === windowId)) writeRecordOwnWindows(person, list.filter((entry) => entry.windowId !== windowId));
}

/** Close the desktop windows this person kept open. Their list stays, so the
 * windows come back when they sign in again (D-20261209-042). */
function closeRecordOwnWindows(personId: string | null | undefined): void {
  const desktop = bridge();
  for (const entry of readRecordOwnWindows(personId)) void desktop?.close(entry.windowId).catch(() => {});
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
        if (isRecordWindowId(id)) ids.push(id);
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
  if (person) reopenRecordOwnWindows(person);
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
  return typeof bridge()?.open === "function";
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
  title: string;
  /** the signed-in person: without one the window is refused and nothing is kept */
  personId: string;
  /** the size of the record window inside the app: the new window takes it */
  width?: number;
  height?: number;
}

/** Put a record in its own desktop window, or bring that window forward.
 * Resolves "created", "focused" or "refused" (no desktop bridge, a bad record,
 * too many windows): refused leaves nothing behind. */
export async function openRecordInOwnWindow(request: OpenRecordOwnWindow, options: { focus?: boolean } = {}): Promise<"created" | "focused" | "refused"> {
  const desktop = bridge();
  const person = recordWindowPersonId(request.personId);
  const record = readRecordRef(request.record);
  if (!desktop || !person || !record) return "refused";
  const windowId = recordWindowId(record, person);
  const before = recordOwnWindow(windowId, person);
  const entry = readEntry({ windowId, owner: person, botId: botOfDraft(request.draftId), record, label: request.label, draftId: request.draftId, title: request.title }, person);
  if (!entry) return "refused";
  // the window reads this entry as it opens: it is kept first, and only for this person
  keep(entry);
  const size = (value: number | undefined) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? { value: Math.round(value) } : null);
  const width = size(request.width), height = size(request.height);
  const result = await desktop.open({
    botId: entry.botId,
    artifactId: windowId,
    title: entry.title,
    ...(width ? { width: width.value } : {}),
    ...(height ? { height: height.value } : {}),
    ...(options.focus === false ? { focus: false } : {}),
  }).catch(() => "refused" as const);
  if (result === "refused") {
    if (before) keep(before);
    else forgetRecordOwnWindow(windowId, person);
  }
  return result;
}

/** Once per start: every record this person kept in its window comes back in
 * it, without taking the focus (D-20261209-042, as a page kept in its window
 * does). Another person's list is not opened. */
export function reopenRecordOwnWindows(personId: string | null | undefined): void {
  const person = recordWindowPersonId(personId);
  if (!person || !canOpenRecordInOwnWindow()) return;
  for (const entry of readRecordOwnWindows(person)) {
    void openRecordInOwnWindow({ ...entry, personId: person }, { focus: false });
  }
}

/** A record's window shows another title (its card was read, or another
 * record opened in it): the desktop window and this person's list take it. */
export function retitleRecordOwnWindow(windowId: string, title: string, personId: string | null | undefined): void {
  const person = recordWindowPersonId(personId);
  if (!person) return;
  const entry = recordOwnWindow(windowId, person);
  const next = plain(title, 120);
  if (!entry || !next || entry.title === next) return;
  void openRecordInOwnWindow({ ...entry, title: next, personId: person }, { focus: false });
}

function readMessage(raw: unknown): RecordWindowMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!isRecordWindowId(value.windowId)) return null;
  const windowId = value.windowId;
  if (value.type === "ask" || value.type === "return") {
    const record = readRecordRef(value.record);
    const label = plain(value.label);
    return record ? { type: value.type, windowId, record, label: label || record.id } : null;
  }
  if (value.type === "connect" || value.type === "sign-in" || value.type === "shown") return { type: value.type, windowId };
  if (value.type === "title") {
    const title = plain(value.title, 120);
    return title ? { type: "title", windowId, title } : null;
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
