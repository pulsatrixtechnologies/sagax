// Erasing a deleted bot (#5949), once Store has taken it out of bots.json.
//
// A bot's conversations used to go one at a time in one synchronous loop:
// a helper bot with thousands of conversations held the server's event loop
// for minutes (172 s measured on a server with a long history), health
// checks timed out and a health-gated deploy rolled back. Its conversations
// now go a slice at a time, each slice one transaction sized to stay under
// SLICE_BUDGET_MS, with the event loop free between slices.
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
import { readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { deleteBotMemoryFiles } from "../messages/message-db.ts";
import { forgetBotMemoryJournal, journalFile } from "../memory/memory-journal.ts";
import { forgetToolKeep } from "../tools/tool-keep.ts";
import { forgetWorkspaceUsage } from "../workspace/workspace-usage.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { removeBotFolder } from "./bot-folder.ts";

/** How long one slice of conversations may hold the event loop. */
export const SLICE_BUDGET_MS = 40;
const FIRST_SLICE = 1;
const MAX_SLICE = 256;

export interface PendingBotDeletion {
  botId: string;
  threadIds: string[];
}

const journal = () => join(DATA_DIR, "bot-deletions.json");
/** Bots erased right now in this process: a resume never starts a second erasure of one. */
const erasing = new Set<string>();

export function pendingBotDeletions(): PendingBotDeletion[] {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(journal(), "utf8")); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is PendingBotDeletion => typeof entry?.botId === "string" && Array.isArray(entry.threadIds) &&
    entry.threadIds.every((threadId: unknown) => typeof threadId === "string"));
}

function writePending(entries: readonly PendingBotDeletion[]): void {
  if (entries.length) writeFileAtomic(journal(), JSON.stringify(entries), { mode: 0o600 });
  else rmSync(journal(), { force: true });
}

/** On disk before the bot leaves bots.json: what is left to erase if the process stops. */
export function notePendingBotDeletion(botId: string, threadIds: readonly string[]): void {
  writePending([...pendingBotDeletions().filter((entry) => entry.botId !== botId), { botId, threadIds: [...threadIds] }]);
}

export function clearPendingBotDeletion(botId: string): void {
  const entries = pendingBotDeletions();
  if (entries.some((entry) => entry.botId === botId)) writePending(entries.filter((entry) => entry.botId !== botId));
}

/** Erase `threadIds` a slice at a time (each slice one call of `erase`, one
 * transaction), the event loop free between slices. A slice is sized from
 * the last one's time to stay under SLICE_BUDGET_MS. */
export async function eraseInSlices(threadIds: readonly string[], erase: (threadIds: string[]) => void): Promise<void> {
  let size = FIRST_SLICE;
  for (let at = 0; at < threadIds.length;) {
    const slice = threadIds.slice(at, at + size);
    const started = performance.now();
    erase(slice);
    at += slice.length;
    const took = Math.max(performance.now() - started, 0.5);
    size = Math.max(1, Math.min(MAX_SLICE, size * 2, Math.floor((slice.length * SLICE_BUDGET_MS) / took)));
    await yieldLoop();
  }
}

/** What a deleted bot keeps outside its conversations, on disk: its
 * workspace (files and memory: deleting a bot deletes what it knew), its
 * memory journal (outside the workspace) and its approval state (staged
 * proposals, manifests, native-link records). Generated task workspaces are
 * project files and stay, as do folders a person chose. */
function leftoverPaths(botId: string): string[] {
  return [workspaceDir(botId), journalFile(botId), join(DATA_DIR, "skill-state", botId)];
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
export function eraseRemovedBotNow(botId: string, threadIds: readonly string[], eraseThreads: (threadIds: string[]) => void): void {
  if (threadIds.length) eraseThreads([...threadIds]);
  for (const path of leftoverPaths(botId)) {
    try { rmSync(path, { recursive: true, force: true }); } catch { /* best effort, as before */ }
  }
  forgetLeftovers(botId);
  clearPendingBotDeletion(botId);
}

/** A removed bot, erased a slice at a time (Store.deleteBotInSlices). */
export async function eraseRemovedBot(botId: string, threadIds: readonly string[], eraseThreads: (threadIds: string[]) => void): Promise<void> {
  erasing.add(botId);
  try {
    await eraseInSlices(threadIds, eraseThreads);
    await Promise.all(leftoverPaths(botId).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined)));
    forgetLeftovers(botId);
    clearPendingBotDeletion(botId);
  } finally {
    erasing.delete(botId);
  }
}

/** Finish the deletions a stop interrupted, one bot at a time. `live`: every
 * conversation a bot or room holds now, never erased. A bot that is still
 * there (its removal never reached bots.json) keeps everything. `erased`:
 * told of each bot finished, as a deletion that ran to its end tells. */
export async function resumeBotDeletions(botExists: (botId: string) => boolean, live: ReadonlySet<string>,
  eraseThreads: (threadIds: string[]) => void, erased: (botId: string) => void): Promise<number> {
  let finished = 0;
  for (const entry of pendingBotDeletions()) {
    if (erasing.has(entry.botId)) continue;
    // the deletion never reached bots.json: nothing of the bot goes
    if (botExists(entry.botId)) { clearPendingBotDeletion(entry.botId); continue; }
    await eraseRemovedBot(entry.botId, entry.threadIds.filter((threadId) => !live.has(threadId)), eraseThreads);
    erased(entry.botId);
    finished += 1;
  }
  return finished;
}
