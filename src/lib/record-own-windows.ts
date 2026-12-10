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
// The window learns which record it shows from this device's list of the
// records kept in a window (`sagax.recordOwnWindows.v1`, localStorage of this
// server's origin, read by the window's page only). The list is also what
// opens them again at the next start, without taking the focus, as every page
// kept in its window does (D-20261209-042); the person closing a window takes
// it off the list.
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
export function recordWindowId(ref: RecordRef): string {
  return `${RECORD_WINDOW_PREFIX}${cyrb53(`${ref.product}\u0000${ref.kind}\u0000${ref.id}`).padStart(6, "0")}`;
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

function readEntry(raw: unknown): RecordOwnWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const record = readRecordRef(value.record);
  if (!record || value.windowId !== recordWindowId(record)) return null;
  const botId = typeof value.botId === "string" && BOT_ID.test(value.botId) ? value.botId : NO_BOT;
  const label = plain(value.label) || record.id;
  const draftId = typeof value.draftId === "string" && DRAFT_ID.test(value.draftId) ? value.draftId : undefined;
  const title = plain(value.title, 120) || label;
  return { windowId: value.windowId, botId, record, label, title, ...(draftId ? { draftId } : {}) };
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The records kept in a window on this device, oldest first. Anything malformed is dropped. */
export function readRecordOwnWindows(): RecordOwnWindow[] {
  try {
    const raw = storage()?.getItem(RECORD_OWN_WINDOWS_KEY);
    const value = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    return value.flatMap((one) => {
      const entry = readEntry(one);
      if (!entry || seen.has(entry.windowId)) return [];
      seen.add(entry.windowId);
      return [entry];
    }).slice(-RECORD_OWN_WINDOWS_MAX);
  } catch {
    return [];
  }
}

function writeRecordOwnWindows(list: readonly RecordOwnWindow[]): void {
  try {
    const store = storage();
    if (!store) return;
    if (list.length === 0) store.removeItem(RECORD_OWN_WINDOWS_KEY);
    else store.setItem(RECORD_OWN_WINDOWS_KEY, JSON.stringify(list.slice(-RECORD_OWN_WINDOWS_MAX)));
  } catch {
    /* private mode: the window still opens, it does not come back next start */
  }
}

/** The record a window shows, or null. */
export function recordOwnWindow(windowId: string): RecordOwnWindow | null {
  return readRecordOwnWindows().find((entry) => entry.windowId === windowId) ?? null;
}

function keep(entry: RecordOwnWindow): void {
  writeRecordOwnWindows([...readRecordOwnWindows().filter((one) => one.windowId !== entry.windowId), entry]);
}

/** The person closed a record's window: it does not come back next start. */
export function forgetRecordOwnWindow(windowId: string): void {
  const list = readRecordOwnWindows();
  if (list.some((entry) => entry.windowId === windowId)) writeRecordOwnWindows(list.filter((entry) => entry.windowId !== windowId));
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
  /** the size of the record window inside the app: the new window takes it */
  width?: number;
  height?: number;
}

/** Put a record in its own desktop window, or bring that window forward.
 * Resolves "created", "focused" or "refused" (no desktop bridge, a bad record,
 * too many windows): refused leaves nothing behind. */
export async function openRecordInOwnWindow(request: OpenRecordOwnWindow, options: { focus?: boolean } = {}): Promise<"created" | "focused" | "refused"> {
  const desktop = bridge();
  const record = readRecordRef(request.record);
  if (!desktop || !record) return "refused";
  const windowId = recordWindowId(record);
  const before = recordOwnWindow(windowId);
  const entry = readEntry({ windowId, botId: botOfDraft(request.draftId), record, label: request.label, draftId: request.draftId, title: request.title });
  if (!entry) return "refused";
  // the window reads this entry as it opens: it is kept first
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
    else forgetRecordOwnWindow(windowId);
  }
  return result;
}

/** Once per start: every record kept in its window comes back in it, without
 * taking the focus (D-20261209-042, as a page kept in its window does). */
export function reopenRecordOwnWindows(): void {
  if (!canOpenRecordInOwnWindow()) return;
  for (const entry of readRecordOwnWindows()) {
    void openRecordInOwnWindow(entry, { focus: false });
  }
}

/** A record's window shows another title (its card was read, or another
 * record opened in it): the desktop window and the list take it. */
export function retitleRecordOwnWindow(windowId: string, title: string): void {
  const entry = recordOwnWindow(windowId);
  const next = plain(title, 120);
  if (!entry || !next || entry.title === next) return;
  void openRecordInOwnWindow({ ...entry, title: next }, { focus: false });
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
