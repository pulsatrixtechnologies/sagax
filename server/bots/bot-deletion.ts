// Erasing a deleted bot (#5949), once Store has taken it out of bots.json.
//
// A bot's conversations used to go one at a time in one synchronous loop:
// a helper bot with thousands of conversations held the server's event loop
// for minutes (172 s measured on a server with a long history), health
// checks timed out and a health-gated deploy rolled back. Its conversations
// now go a slice at a time, each slice one transaction sized on the cost of
// one conversation to stay near SLICE_BUDGET_MS, with the event loop free
// between slices. What only a read of a whole kind finds (their send
// receipts) is read once for the bot, never once per slice.
//
// A deletion that stops in the middle (a crash, a deploy that stops the
// process) is finished later. Before the bot leaves bots.json, its id and its
// conversations are written to bot-deletions.json; the mark goes only once
// everything of it is erased. resumeBotDeletions (run by the bot sweep, so 30
// seconds after a start and every few minutes) erases what such a mark still
// lists, never a conversation a live bot or room holds; a mark whose bot is
// still there (its removal never reached bots.json) is dropped and the bot
// keeps everything. Every step is safe to repeat: erasing what is already
// gone does nothing.
//
// That file is read back and acted on with no one asking, and its ids name
// folders that are removed whole. An unreadable journal is preserved before
// the next change. Large marks use bounded parts in bot-deletions.sqlite.
// Every id in either format must be in the store's
// canonical form (lower case, as newId() makes it) or its entry is dropped,
// counted in one line and never acted on; a bot is refused whole before its
// mark is written if one of its ids is not. Ids of the bots, rooms and
// conversations there now are compared without regard to case, as macOS and
// Windows compare folder names. Every path removed here is checked to be one
// entry inside its own folder (server/store-id.ts), whoever asked.
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";

import { renameWithRetry, writeFileAtomic } from "../atomic.ts";
import { isTemporaryBrowserSession, isTemporaryBrowserSessionId } from "../browser/browser-engine.ts";
import { conversationSendReceipts, forgetConversationSendReceipts } from "../commands.ts";
import { buildPerBotLocalVmTarget } from "../computer/per-bot-local-vm.ts";
import { DATA_DIR } from "../config.ts";
import * as mdb from "../messages/message-db.ts";
import type { WireGroup } from "../../shared/wire.ts";
import { normalizeGroupDefaultResponder } from "../rooms/group-default-responder.ts";
import { forgetBotMemoryJournal, journalFile, JOURNAL_DIR } from "../memory/memory-journal.ts";
import { idPathInside, isCanonicalStoreId, isOneSegment, storeIdKey, UnsafeIdPathError } from "../store-id.ts";
import { forgetToolKeep } from "../tools/tool-keep.ts";
import { forgetWorkspaceUsage } from "../workspace/workspace-usage.ts";
import { workspaceDir, WORKSPACES_DIR } from "../workspace/workspace.ts";
import { removeBotFolder } from "./bot-folder.ts";
import { readDeletionAudience, type BotDeletionAudience } from "./bot-deletion-audience.ts";
import { overflowBotDeletions, PENDING_FILE_CAP, setOverflowBotDeletion } from "./bot-deletion-overflow.ts";
import type { FinishBotDeletion, PendingBotDeletion } from "./bot-deletion-types.ts";

export { PENDING_FILE_CAP } from "./bot-deletion-overflow.ts";
export type { FinishBotDeletion, PendingBotDeletion } from "./bot-deletion-types.ts";

/** How long one slice of conversations may hold the event loop. */
export const SLICE_BUDGET_MS = 40;
const FIRST_SLICE = 1;
const MAX_SLICE = 256;
const SKILL_STATE_DIR = () => join(DATA_DIR, "skill-state");

/** Store's erasure of a batch of conversations. Their send receipts are
 * `sendReceipts`' keys when given, else read during the erasure. */
export type EraseConversations = (threadIds: string[], sendReceipts?: ReadonlyMap<string, readonly string[]>) => void | Promise<void>;

const BOT_DELETION_MESSAGE_LIMIT = 2048;

function fitsConversationSlice(threadIds: readonly string[]): boolean {
  let remaining = BOT_DELETION_MESSAGE_LIMIT;
  for (const threadId of threadIds) {
    remaining -= mdb.countThreadMessagesUpTo(threadId, remaining + 1);
    if (remaining < 0) return false;
  }
  return true;
}

export function canEraseBotImmediately(threadIds: readonly string[]): boolean {
  if (threadIds.length > MAX_SLICE) return false;
  try { return fitsConversationSlice(threadIds); }
  catch { return false; } // Let the marked erasure announce removal and retry a failed DB read.
}

export function eraseBotConversations(threadIds: readonly string[], deleteRecords: (ids: readonly string[]) => void,
  canErase?: (id: string) => boolean): void | Promise<void> {
  if (!fitsConversationSlice(threadIds)) return eraseMessageRanges(threadIds, deleteRecords, canErase);
  deleteRecords(threadIds);
}

async function eraseMessageRanges(threadIds: readonly string[], deleteRecords: (ids: readonly string[]) => void, canErase?: (id: string) => boolean): Promise<void> {
  const messageLimit = BOT_DELETION_MESSAGE_LIMIT;
  let batch: string[] = [];
  let rowsInBatch = 0;
  for (const threadId of threadIds) {
    let rows = mdb.countThreadMessagesUpTo(threadId, messageLimit + 1);
    if (batch.length && rowsInBatch + rows > messageLimit) {
      deleteRecords(canErase ? batch.filter(canErase) : batch);
      batch = [];
      rowsInBatch = 0;
      await yieldLoop();
      rows = mdb.countThreadMessagesUpTo(threadId, messageLimit + 1);
    }
    while (rows > messageLimit && (!canErase || canErase(threadId))) {
      mdb.deleteThreadMessageRange(threadId, messageLimit);
      await yieldLoop();
      rows = mdb.countThreadMessagesUpTo(threadId, messageLimit + 1);
    }
    if (rows > messageLimit) continue; // the guard stopped a large transcript mid-range
    batch.push(threadId);
    rowsInBatch += rows;
  }
  if (batch.length) deleteRecords(canErase ? batch.filter(canErase) : batch);
}

export function removeBotFromRooms<GroupRecord extends Pick<WireGroup, "dm" | "memberIds" | "busyBotId" | "turnStartedAt" | "defaultResponder">>(
  groups: readonly GroupRecord[],
  id: string,
): GroupRecord[] {
  // A deleted bot leaves every room it was in, and a room it led falls back
  // to its next member. Bot-to-bot channels keep their pair.
  const rooms = groups.filter((g) => !g.dm && g.memberIds.includes(id));
  for (const g of rooms) {
    g.memberIds = g.memberIds.filter((member) => member !== id);
    if (g.busyBotId === id) { g.busyBotId = null; delete g.turnStartedAt; }
    g.defaultResponder = normalizeGroupDefaultResponder(g.defaultResponder, g.memberIds);
  }
  return rooms;
}

const journal = () => join(DATA_DIR, "bot-deletions.json");
/** Bots erased right now in this process: a resume never starts a second erasure of one. */
const erasing = new Set<string>();
const retry = new Map<string, { delay: number; after: number }>();
const FIRST_RETRY_MS = 10 * 60_000;
const MAX_RETRY_MS = 60 * 60_000;
/** What was said about the file already: a dropped entry is logged once. */
const told = new Set<string>();

function tellOnce(key: string, line: string): void {
  if (told.has(key)) return;
  told.add(key);
  console.warn(line);
}

/** One entry of the file, or why it is dropped. */
function pendingEntry(value: unknown): PendingBotDeletion | string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "not an entry";
  const { botId, threadIds, temporaryBrowser, audience, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return "a field it never has";
  if (!isCanonicalStoreId(botId)) return "a bot id that is not a store id";
  if (!Array.isArray(threadIds) || !threadIds.every(isCanonicalStoreId)) return "a conversation id that is not a store id";
  const ids = [...new Set(threadIds)];
  if (temporaryBrowser !== undefined && !isTemporaryBrowserSessionId(temporaryBrowser)) return "a session id that is not a temporary browser";
  // A restored mark still owns its bot data, but its browser belongs to the original data directory.
  const visibility = readDeletionAudience(audience);
  return { botId, threadIds: ids, ...(visibility && { audience: visibility }),
    ...(temporaryBrowser && isTemporaryBrowserSession(temporaryBrowser) && { temporaryBrowser }) };
}

/** The marks on disk. An entry with any id not in the store's canonical form,
 * or a second one for the same bot, is dropped from the file: nothing is
 * erased for it, and one line counts what was dropped. */
function readPendingFile(): PendingBotDeletion[] | string {
  let raw: unknown;
  try {
    const file = lstatSync(journal());
    if (!file.isFile()) return "is not a regular file";
    if (file.size > PENDING_FILE_CAP) return `is over ${PENDING_FILE_CAP / 1024 / 1024} MiB`;
    raw = JSON.parse(readFileSync(journal(), "utf8"));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : "could not be read";
  }
  if (!Array.isArray(raw)) return "does not contain a list";
  const kept: PendingBotDeletion[] = [];
  const bots = new Set<string>();
  const dropped = new Map<string, number>();
  const drop = (why: string) => dropped.set(why, (dropped.get(why) ?? 0) + 1);
  for (const value of raw as unknown[]) {
    const entry = pendingEntry(value);
    if (typeof entry === "string") drop(entry);
    else if (bots.has(entry.botId)) drop("a second entry for the same bot");
    else { bots.add(entry.botId); kept.push(entry); }
  }
  if (dropped.size) {
    const why = [...dropped].map(([reason, count]) => `${count}: ${reason}`).join("; ");
    const line = `[bots] bot-deletions.json: ${raw.length - kept.length} of ${raw.length} entries dropped (${why}); nothing is erased for them`;
    tellOnce(line, line);
    try { writePending(kept); } catch { /* left out of every pass all the same */ }
  }
  return kept;
}

function jsonMarks(forWrite: boolean): PendingBotDeletion[] {
  const entries = readPendingFile();
  if (typeof entries !== "string") return entries;
  if (forWrite) {
    const copy = `bot-deletions.${randomUUID()}.unusable`;
    renameWithRetry(journal(), join(DATA_DIR, copy));
    console.warn(`[bots] bot-deletions.json ${entries}. Preserved as ${copy} before updating pending deletions.`);
  } else {
    tellOnce(entries, `[bots] bot-deletions.json ${entries}: nothing is resumed from it`);
  }
  return [];
}

let markRevision = 0;

/** Read once per sweep, and refresh if a deletion changes the journal during a yield. */
export function watchMarkedConversations(): () => ReadonlySet<string> | null {
  let seenRevision = -1;
  let marked: Set<string> | null = null;
  return () => {
    if (seenRevision === markRevision) return marked;
    const entries = readPendingFile();
    marked = typeof entries === "string" ? null
      : new Set([...entries, ...overflowBotDeletions()].flatMap(({ botId, threadIds }) => [botId, ...threadIds].map(storeIdKey)));
    seenRevision = markRevision;
    return marked;
  };
}

export function pendingBotDeletions(): PendingBotDeletion[] {
  const entries = jsonMarks(false);
  const overflow = overflowBotDeletions();
  if (!overflow.length) return entries;
  const inline = new Set(entries.map((entry) => entry.botId));
  return entries.concat(overflow.filter((entry) => !inline.has(entry.botId)));
}

function writePending(entries: readonly PendingBotDeletion[]): void {
  if (entries.length) writeFileAtomic(journal(), JSON.stringify(entries), { mode: 0o600 });
  else rmSync(journal(), { force: true });
}

/** On disk before the bot leaves bots.json: what is left to erase if the
 * process stops. A bot with an id, its own or a conversation's, not in the
 * store's canonical form (bots.json edited by hand) is refused whole here,
 * before its mark and its removal: read back, its mark would be dropped, and
 * its erasure would stop once the bot had left the list. */
export function notePendingBotDeletion(botId: string, threadIds: readonly string[], temporaryBrowser?: string, audience?: BotDeletionAudience): void {
  const odd = isCanonicalStoreId(botId) ? threadIds.find((id) => !isCanonicalStoreId(id)) : botId;
  if (odd !== undefined) {
    throw new UnsafeIdPathError(`Bot ${JSON.stringify(botId)} was not deleted and nothing of it was removed: ${odd === botId ? "its id" : `its conversation id ${JSON.stringify(odd)}`} is not a store id (lower-case letters, digits, "_" and "-").`);
  }
  if (temporaryBrowser !== undefined && (!isTemporaryBrowserSessionId(temporaryBrowser) || !isTemporaryBrowserSession(temporaryBrowser))) {
    throw new Error("The bot's temporary browser has an invalid session id.");
  }
  markRevision += 1;
  const entries = jsonMarks(true);
  const others = entries.filter((entry) => entry.botId !== botId);
  const unique = [...new Set(threadIds)];
  const mark = { botId, threadIds: [], temporaryBrowser, audience };
  const empty = Buffer.byteLength(JSON.stringify([...others, mark]));
  // All IDs are ASCII. Include their quotes and the commas between them
  // without ever assembling more than the JSON reader accepts.
  const bytes = empty + unique.reduce((sum, id) => sum + id.length + 3, 0) - (unique.length ? 1 : 0);
  if (bytes <= PENDING_FILE_CAP) {
    writePending([...others, { ...mark, threadIds: unique }]);
    setOverflowBotDeletion(botId, null);
  } else {
    setOverflowBotDeletion(botId, unique, temporaryBrowser, audience);
    if (others.length !== entries.length) writePending(others);
  }
}

export function clearPendingBotDeletion(botId: string): void {
  markRevision += 1;
  const entries = jsonMarks(true);
  if (entries.some((entry) => entry.botId === botId)) writePending(entries.filter((entry) => entry.botId !== botId));
  setOverflowBotDeletion(botId, null);
  retry.delete(botId);
}

/** Erase `threadIds` a slice at a time, with the loop free between slices.
 * A slice is sized on the
 * cost of one conversation: the slope between the last two slices of
 * different sizes, so work every slice does whatever its size cancels out
 * and never shrinks the slices to one conversation each. */
export async function eraseInSlices(threadIds: readonly string[], erase: (threadIds: string[]) => void | Promise<void>): Promise<void> {
  let size = FIRST_SLICE;
  let last: { size: number; took: number } | null = null;
  let perConversation = 0; // ms; 0 while not known
  for (let at = 0; at < threadIds.length;) {
    const slice = threadIds.slice(at, at + size);
    const started = performance.now();
    const work = erase(slice);
    const took = performance.now() - started;
    at += slice.length;
    if (work) {
      await work;
      await yieldLoop();
      continue;
    }
    if (last && last.size !== slice.length) perConversation = Math.max(0, (took - last.took) / (slice.length - last.size));
    // An unusually slow sample must not pin later, faster slices at the same size.
    perConversation = Math.min(perConversation, took / slice.length);
    last = { size: slice.length, took };
    const fixed = Math.max(0, took - slice.length * perConversation);
    const fits = perConversation > 0 ? Math.floor(Math.max(SLICE_BUDGET_MS - fixed, SLICE_BUDGET_MS / 2) / perConversation) : MAX_SLICE;
    size = Math.max(1, Math.min(MAX_SLICE, size * 2, fits));
    await yieldLoop();
  }
}

/** What a deleted bot keeps outside its conversations, on disk: its
 * workspace (files and memory: deleting a bot deletes what it knew), its
 * memory journal (outside the workspace) and its approval state (staged
 * proposals, manifests, native-link records). Generated task workspaces are
 * project files and stay, as do folders a person chose. Each one an entry
 * inside its own folder, or a throw before anything is removed. */
function leftoverPaths(botId: string): string[] {
  return [
    idPathInside(WORKSPACES_DIR, botId, workspaceDir(botId)),
    // The private desktop survives a mode change. Its path depends only on
    // the bot id, even when the original container is already gone.
    idPathInside(join(DATA_DIR, "vm-homes"), botId, buildPerBotLocalVmTarget(botId, "").workspaceDir),
    idPathInside(JOURNAL_DIR, botId, journalFile(botId)),
    idPathInside(SKILL_STATE_DIR(), botId, join(SKILL_STATE_DIR(), botId)),
  ];
}

/** The paths, and every conversation id, checked before anything goes. */
function checkedLeftovers(botId: string, threadIds: readonly string[]): string[] {
  const paths = leftoverPaths(botId);
  if (!threadIds.every(isOneSegment)) throw new UnsafeIdPathError();
  return paths;
}

/** The rest of what it kept: its memory index, the journal's baseline, the
 * Files usage record, the tools it kept listed and its folder (SOUL.md mirror). */
function forgetLeftovers(botId: string): void {
  mdb.deleteBotMemoryFiles(botId);
  forgetBotMemoryJournal(botId);
  forgetWorkspaceUsage(botId);
  forgetToolKeep(botId);
  removeBotFolder(botId);
}

/** A removed bot, erased on the loop (Store.deleteBot: a bot just made and
 * rolled back, a restore's leftovers). */
export function eraseRemovedBotNow(botId: string, threadIds: readonly string[], eraseThreads: (ids: string[]) => void, removed?: () => void): void {
  const paths = checkedLeftovers(botId, threadIds);
  erasing.add(botId);
  try {
    removed?.();
    if (threadIds.length) eraseThreads([...threadIds]);
    for (const path of paths) {
      try { rmSync(path, { recursive: true, force: true }); } catch { /* best effort, as before */ }
    }
    forgetLeftovers(botId);
    clearPendingBotDeletion(botId);
  } finally {
    erasing.delete(botId);
  }
}

export function deferRetry(botId: string, detail: string): void {
  const previous = retry.get(botId);
  const delay = previous ? Math.min(previous.delay * 2, MAX_RETRY_MS) : FIRST_RETRY_MS;
  retry.set(botId, { delay, after: Date.now() + delay });
  if (!previous) console.warn(`[bots] could not finish the interrupted deletion of bot ${botId}: ${detail.replace(/\s+/g, " ")}. Retrying with backoff.`);
}

/** A removed bot, erased a slice at a time (Store.deleteBotInSlices). Its
 * send receipts are found in one read before the first slice, each slice
 * dropping its own; one more read after the last finds any a send still in
 * flight wrote meanwhile. */
export async function eraseRemovedBot(botId: string, threadIds: readonly string[], eraseThreads: EraseConversations,
  finish?: FinishBotDeletion, removed?: () => void, temporaryBrowser?: string): Promise<boolean> {
  const paths = checkedLeftovers(botId, threadIds);
  erasing.add(botId);
  try {
    removed?.();
    if (threadIds.length) {
      await yieldLoop();
      const receipts = conversationSendReceipts(new Set(threadIds));
      await eraseInSlices(threadIds, (slice) => eraseThreads(slice, receipts));
      forgetConversationSendReceipts(new Set(threadIds));
    }
    for (const path of paths) await rm(path, { recursive: true, force: true });
    forgetLeftovers(botId);
    const result = temporaryBrowser === undefined ? await finish?.(botId) : await finish?.(botId, temporaryBrowser);
    if (result === false || result instanceof Error || (temporaryBrowser !== undefined && !finish)) {
      deferRetry(botId, result instanceof Error ? result.message : "a resource is still pending");
      return false;
    }
    clearPendingBotDeletion(botId);
    return true;
  } finally {
    erasing.delete(botId);
  }
}

/** Finish the deletions a stop interrupted, one bot at a time. `owners`: the
 * ids of the bots and rooms there now; a mark for one of them is dropped and
 * nothing goes. `live`: every conversation a bot or room holds now, never
 * erased. Both are compared without regard to case: where case is ignored, a
 * mark for "abc" would remove the folders of a bot "ABC". `erased`: told of
 * each bot finished. `removed` runs the deletion listeners before erasure.
 * A failed entry backs off while the others run. */
export async function resumeBotDeletions(owners: () => Iterable<string>, live: () => Iterable<string>,
  eraseThreads: EraseConversations, erased: (botId: string, audience?: BotDeletionAudience) => void,
  finish?: FinishBotDeletion, removed?: (botId: string) => void): Promise<number> {
  const keys = (ids: Iterable<string>) => new Set(Array.from(ids, storeIdKey));
  let finished = 0;
  for (const entry of pendingBotDeletions()) {
    if (erasing.has(entry.botId)) continue;
    try {
      // the deletion never reached bots.json, or a bot or room shares its folders: nothing of the bot goes
      if (keys(owners()).has(storeIdKey(entry.botId))) { clearPendingBotDeletion(entry.botId); continue; }
      if ((retry.get(entry.botId)?.after ?? 0) > Date.now()) continue;
      const held = keys(live());
      const threads = entry.threadIds.filter((threadId) => !held.has(storeIdKey(threadId)));
      if (!await eraseRemovedBot(entry.botId, threads, eraseThreads, finish, () => removed?.(entry.botId), entry.temporaryBrowser)) continue;
      erased(entry.botId, entry.audience);
      finished += 1;
    } catch (error) {
      deferRetry(entry.botId, error instanceof Error ? error.message : String(error));
    }
  }
  return finished;
}
