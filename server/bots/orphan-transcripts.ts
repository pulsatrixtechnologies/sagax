import { lstatSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join } from "node:path";

import { DATA_DIR, EVENTS_DIR, NATIVE_DIR } from "../config.ts";
import { conversationSendReceipts } from "../commands.ts";
import { latestMessageAts, messageThreadIdsAsync } from "../messages/message-db.ts";
import { idPathInside, isStoreId, storeIdKey } from "../store-id.ts";
import { eraseBotConversations, eraseInSlices, watchMarkedConversations } from "./bot-deletion.ts";

const RETENTION_MS = 30 * 24 * 60 * 60_000;
const transcriptFiles = [
  { dir: DATA_DIR, pattern: /^messages-(.+)\.json$/, file: (id: string) => `messages-${id}.json` },
  { dir: DATA_DIR, pattern: /^messages-(.+)\.json\.imported$/, file: (id: string) => `messages-${id}.json.imported` },
  { dir: EVENTS_DIR, pattern: /^(.+)\.ndjson$/, file: (id: string) => `${id}.ndjson` },
  { dir: NATIVE_DIR, pattern: /^(.+)\.ndjson$/, file: (id: string) => `${id}.ndjson` },
];

export const messagesFile = (id: string): string => join(DATA_DIR, transcriptFiles[0]!.file(id));

/** Each file must be one entry inside its own folder. */
export const threadFiles = (id: string): string[] =>
  transcriptFiles.map(({ dir, file }) => idPathInside(dir, id, join(dir, file(id))));

async function transcriptIds(): Promise<Set<string>> {
  const ids = new Set(await messageThreadIdsAsync());
  for (const dir of new Set(transcriptFiles.map((source) => source.dir))) {
    const sources = transcriptFiles.filter((source) => source.dir === dir);
    try {
      for await (const entry of await opendir(dir)) {
        if (!entry.isFile()) continue;
        for (const { pattern } of sources) {
          const id = pattern.exec(entry.name)?.[1];
          if (id) ids.add(id);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return ids;
}

/** Take the newest activity across the stored messages and all transcript files. */
function oldEnough(id: string, cutoff: number): boolean {
  const at = latestMessageAts([id]).get(id);
  if (at !== undefined && at > cutoff) return false;
  let found = at !== undefined;
  for (const { dir, file } of transcriptFiles) {
    const stat = lstatSync(join(dir, file(id)), { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.mtimeMs > cutoff) return false;
    found = true;
  }
  return found;
}

type Owner = { id: string; threadId: string; tasks?: ReadonlyArray<{ threadId: string }> };
export const ownedConversationIds = (owners: readonly Owner[]): string[] =>
  owners.flatMap(({ threadId, tasks }) => [threadId, ...(tasks ?? []).map((task) => task.threadId)]);

export function createOrphanTranscriptSweep(
  owners: () => readonly Owner[] | null,
  erase: (ids: readonly string[], receipts: ReadonlyMap<string, readonly string[]>) => void,
): (now: number) => Promise<void> {
  let running: Promise<void> | undefined;
  return (now) => running ??= sweep(now).finally(() => { running = undefined; });

  async function sweep(now: number): Promise<void> {
    const cutoff = now - RETENTION_MS;
    const readMarked = watchMarkedConversations();
    const referenced = (): ((id: string) => boolean) | null => {
      const records = owners();
      const marked = readMarked();
      if (!records || !marked) return null;
      const live = new Set([...ownedConversationIds(records), ...records.map(({ id }) => id)].map(storeIdKey));
      return (id) => {
        const key = storeIdKey(id);
        return marked.has(key) || live.has(key);
      };
    };

    const ids = await transcriptIds();
    const held = referenced();
    if (!held) return;
    const candidates = [...ids].filter((id) => isStoreId(id) && !held(id));
    if (!candidates.length) return;
    let receipts: ReturnType<typeof conversationSendReceipts> | undefined;
    await eraseInSlices(candidates, (slice) => {
      const heldNow = referenced();
      if (!heldNow) return;
      const ready = slice.filter((id) => !heldNow(id) && oldEnough(id, cutoff));
      if (!ready.length) return;
      // A restore or a turn may reattach or update a transcript while the
      // range eraser yields. Check again before each resumed write.
      const canErase = (id: string) => {
        const current = referenced();
        return current !== null && !current(id) && oldEnough(id, cutoff);
      };
      return eraseBotConversations(ready, (finished) => {
        if (!finished.length) return;
        receipts ??= conversationSendReceipts(new Set(candidates));
        erase(finished, receipts);
        for (const id of finished) {
          if (threadFiles(id).every((file) => !lstatSync(file, { throwIfNoEntry: false }))) {
            console.log(`[bots] erased orphan transcript ${id} after 30 days`);
          }
        }
      }, canErase);
    });
  }
}
