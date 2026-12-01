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
// folders that are removed whole. A file over PENDING_FILE_CAP is left as it
// is and nothing is resumed from it. Every id in it must be in the store's
// canonical form (lower case, as newId() makes it) or its entry is dropped,
// counted in one line and never acted on; a bot is refused whole before its
// mark is written if one of its ids is not. Ids of the bots, rooms and
// conversations there now are compared without regard to case, as macOS and
// Windows compare folder names. Every path removed here is checked to be one
// entry inside its own folder (server/store-id.ts), whoever asked.
import { readFileSync, rmSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";

import { writeFileAtomic } from "../atomic.ts";
import { conversationSendReceipts, forgetConversationSendReceipts } from "../commands.ts";
import { DATA_DIR } from "../config.ts";
import { deleteBotMemoryFiles } from "../messages/message-db.ts";
import { forgetBotMemoryJournal, journalFile, JOURNAL_DIR } from "../memory/memory-journal.ts";
import { idPathInside, isCanonicalStoreId, isOneSegment, storeIdKey, UnsafeIdPathError } from "../store-id.ts";
import { forgetToolKeep } from "../tools/tool-keep.ts";
import { forgetWorkspaceUsage } from "../workspace/workspace-usage.ts";
import { workspaceDir, WORKSPACES_DIR } from "../workspace/workspace.ts";
import { removeBotFolder } from "./bot-folder.ts";

/** How long one slice of conversations may hold the event loop. */
export const SLICE_BUDGET_MS = 40;
const FIRST_SLICE = 1;
const MAX_SLICE = 256;
const SKILL_STATE_DIR = () => join(DATA_DIR, "skill-state");
/** The largest bot-deletions.json read: a mark lists every conversation of
 * its bot, about 40 bytes each, so 4 MiB holds some 100,000. A larger file is
 * left as it is, said once, and nothing is resumed from it. */
export const PENDING_FILE_CAP = 4 * 1024 * 1024;

export interface PendingBotDeletion {
  botId: string;
  threadIds: string[];
}

/** Store's erasure of a batch of conversations, one transaction: their send
 * receipts are `sendReceipts`' keys when given, else read in it. */
export type EraseConversations = (threadIds: string[], sendReceipts?: ReadonlyMap<string, readonly string[]>) => void;

const journal = () => join(DATA_DIR, "bot-deletions.json");
/** Bots erased right now in this process: a resume never starts a second erasure of one. */
const erasing = new Set<string>();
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
  const { botId, threadIds, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return "a field it never has";
  if (!isCanonicalStoreId(botId)) return "a bot id that is not a store id";
  if (!Array.isArray(threadIds) || !threadIds.every(isCanonicalStoreId)) return "a conversation id that is not a store id";
  return { botId, threadIds: [...new Set(threadIds)] };
}

/** The marks on disk. An entry with any id not in the store's canonical form,
 * or a second one for the same bot, is dropped from the file: nothing is
 * erased for it, and one line counts what was dropped. */
export function pendingBotDeletions(): PendingBotDeletion[] {
  let raw: unknown;
  try {
    if (statSync(journal()).size > PENDING_FILE_CAP) {
      tellOnce("too big", `[bots] bot-deletions.json is over ${PENDING_FILE_CAP / 1024 / 1024} MiB: nothing is resumed from it, and it is left as it is`);
      return [];
    }
    raw = JSON.parse(readFileSync(journal(), "utf8"));
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "ENOENT") tellOnce("unreadable", "[bots] bot-deletions.json could not be read: nothing is resumed from it");
    return [];
  }
  if (!Array.isArray(raw)) {
    tellOnce("unreadable", "[bots] bot-deletions.json could not be read: nothing is resumed from it");
    return [];
  }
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

function writePending(entries: readonly PendingBotDeletion[]): void {
  if (entries.length) writeFileAtomic(journal(), JSON.stringify(entries), { mode: 0o600 });
  else rmSync(journal(), { force: true });
}

/** On disk before the bot leaves bots.json: what is left to erase if the
 * process stops. A bot with an id, its own or a conversation's, not in the
 * store's canonical form (bots.json edited by hand) is refused whole here,
 * before its mark and its removal: read back, its mark would be dropped, and
 * its erasure would stop once the bot had left the list. */
export function notePendingBotDeletion(botId: string, threadIds: readonly string[]): void {
  const odd = [botId, ...threadIds].find((id) => !isCanonicalStoreId(id));
  if (odd !== undefined) {
    throw new UnsafeIdPathError(`Bot ${JSON.stringify(botId)} was not deleted and nothing of it was removed: ${odd === botId ? "its id" : `its conversation id ${JSON.stringify(odd)}`} is not a store id (lower-case letters, digits, "_" and "-").`);
  }
  writePending([...pendingBotDeletions().filter((entry) => entry.botId !== botId), { botId, threadIds: [...threadIds] }]);
}

export function clearPendingBotDeletion(botId: string): void {
  const entries = pendingBotDeletions();
  if (entries.some((entry) => entry.botId === botId)) writePending(entries.filter((entry) => entry.botId !== botId));
}

/** Erase `threadIds` a slice at a time (each slice one call of `erase`, one
 * transaction), the event loop free between slices. A slice is sized on the
 * cost of one conversation: the slope between the last two slices of
 * different sizes, so work every slice does whatever its size cancels out
 * and never shrinks the slices to one conversation each. */
export async function eraseInSlices(threadIds: readonly string[], erase: (threadIds: string[]) => void): Promise<void> {
  let size = FIRST_SLICE;
  let last: { size: number; took: number } | null = null;
  let perConversation = 0; // ms; 0 while not known
  for (let at = 0; at < threadIds.length;) {
    const slice = threadIds.slice(at, at + size);
    const started = performance.now();
    erase(slice);
    const took = performance.now() - started;
    at += slice.length;
    if (last && last.size !== slice.length) perConversation = Math.max(0, (took - last.took) / (slice.length - last.size));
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
  deleteBotMemoryFiles(botId);
  forgetBotMemoryJournal(botId);
  forgetWorkspaceUsage(botId);
  forgetToolKeep(botId);
  removeBotFolder(botId);
}

/** A removed bot, erased on the loop (Store.deleteBot: a bot just made and
 * rolled back, a restore's leftovers). */
export function eraseRemovedBotNow(botId: string, threadIds: readonly string[], eraseThreads: EraseConversations): void {
  const paths = checkedLeftovers(botId, threadIds);
  if (threadIds.length) eraseThreads([...threadIds]);
  for (const path of paths) {
    try { rmSync(path, { recursive: true, force: true }); } catch { /* best effort, as before */ }
  }
  forgetLeftovers(botId);
  clearPendingBotDeletion(botId);
}

/** A removed bot, erased a slice at a time (Store.deleteBotInSlices). Its
 * send receipts are found in one read before the first slice, each slice
 * dropping its own; one more read after the last finds any a send still in
 * flight wrote meanwhile. */
export async function eraseRemovedBot(botId: string, threadIds: readonly string[], eraseThreads: EraseConversations): Promise<void> {
  const paths = checkedLeftovers(botId, threadIds);
  erasing.add(botId);
  try {
    if (threadIds.length) {
      await yieldLoop();
      const receipts = conversationSendReceipts(new Set(threadIds));
      await eraseInSlices(threadIds, (slice) => eraseThreads(slice, receipts));
      forgetConversationSendReceipts(new Set(threadIds));
    }
    await Promise.all(paths.map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined)));
    forgetLeftovers(botId);
    clearPendingBotDeletion(botId);
  } finally {
    erasing.delete(botId);
  }
}

/** Finish the deletions a stop interrupted, one bot at a time. `owners`: the
 * ids of the bots and rooms there now; a mark for one of them is dropped and
 * nothing goes. `live`: every conversation a bot or room holds now, never
 * erased. Both are compared without regard to case: where case is ignored, a
 * mark for "abc" would remove the folders of a bot "ABC". `erased`: told of
 * each bot finished, as a deletion that ran to its end tells. One entry that
 * fails is logged and the next ones still run. */
export async function resumeBotDeletions(owners: () => Iterable<string>, live: () => Iterable<string>,
  eraseThreads: EraseConversations, erased: (botId: string) => void): Promise<number> {
  const keys = (ids: Iterable<string>) => new Set(Array.from(ids, storeIdKey));
  let finished = 0;
  for (const entry of pendingBotDeletions()) {
    if (erasing.has(entry.botId)) continue;
    try {
      // the deletion never reached bots.json, or a bot or room shares its folders: nothing of the bot goes
      if (keys(owners()).has(storeIdKey(entry.botId))) { clearPendingBotDeletion(entry.botId); continue; }
      const held = keys(live());
      await eraseRemovedBot(entry.botId, entry.threadIds.filter((threadId) => !held.has(storeIdKey(threadId))), eraseThreads);
      erased(entry.botId);
      finished += 1;
    } catch (error) {
      console.warn(`[bots] could not finish the interrupted deletion of bot ${entry.botId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return finished;
}
