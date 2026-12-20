// The offline brief (#8606, lot 2 of #5951's plan, with #6579): one bot's
// soul, its rules, the first lines of its memory as the turn reads them, the
// names of its skills and the model it uses, kept on this computer as files
// only the person can read. The organization server computes and redacts a
// brief; this module is the computer's half: it stores it, reads it, and
// marks a conversation as answered from it while the organization server is
// down. Secrets never travel: a brief carries what memory written to disk
// carries, after the same redaction.

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { writeFileAtomic } from "./atomic.ts";

export const OFFLINE_BRIEF_DIR = "offline-briefs";
const CONVERSATIONS_FILE = "conversations.json";

const briefSchema = z.object({
  botId: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  model: z.string().min(1).max(200),
  soul: z.string().max(20_000),
  rules: z.string().max(20_000),
  memoryLines: z.array(z.string().max(500)).max(40),
  skillNames: z.array(z.string().max(120)).max(40),
  updatedAt: z.number(),
}).strict();

export type OfflineBrief = z.infer<typeof briefSchema>;

export interface OfflineOwner { origin: string; principalId: string }

export interface OfflineBatch extends OfflineOwner {
  id: string;
  botId: string;
  at: number;
  base: string;
  localStart: string;
  requests: string[];
  sent?: boolean;
}

export interface OfflineConversation {
  batches?: OfflineBatch[];
  botId: string;
  at: number;
}

/** A bot id names one file: no path, no separator, nothing that escapes. */
function safeBotId(botId: string): string | null {
  const trimmed = botId.trim();
  if (!trimmed || trimmed.length > 120 || trimmed.startsWith(".") || !/^[\w.-]+$/.test(trimmed)) return null;
  return trimmed;
}

export function offlineBriefPath(root: string, botId: string): string | null {
  const safe = safeBotId(botId);
  return safe ? join(root, OFFLINE_BRIEF_DIR, `${safe}.json`) : null;
}

export function saveOfflineBrief(root: string, brief: OfflineBrief): OfflineBrief {
  const checked = briefSchema.parse(brief);
  const path = offlineBriefPath(root, checked.botId);
  if (!path) throw new Error("A brief is stored under the bot's own id.");
  mkdirSync(join(root, OFFLINE_BRIEF_DIR), { recursive: true });
  writeFileAtomic(path, JSON.stringify(checked), { mode: 0o600 });
  return checked;
}

/** The stored brief of one bot, or null: absent, unreadable or not a brief. */
export function readOfflineBrief(root: string, botId: string): OfflineBrief | null {
  const path = offlineBriefPath(root, botId);
  if (!path) return null;
  try {
    const parsed = briefSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Every stored brief, newest first. */
export function listOfflineBriefs(root: string): OfflineBrief[] {
  let names: string[];
  try {
    names = readdirSync(join(root, OFFLINE_BRIEF_DIR));
  } catch {
    return [];
  }
  const briefs: OfflineBrief[] = [];
  for (const name of names) {
    if (!name.endsWith(".json") || name === CONVERSATIONS_FILE) continue;
    try {
      const parsed = briefSchema.safeParse(JSON.parse(readFileSync(join(root, OFFLINE_BRIEF_DIR, name), "utf8")));
      if (parsed.success) briefs.push(parsed.data);
    } catch { /* a file that is not a brief is not listed */ }
  }
  return briefs.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** What the brief carries, as one hash: shown beside it where it is stored
 * (#8609), so the person can see when it changed. */
export function offlineBriefFingerprint(brief: OfflineBrief): string {
  return createHash("sha256").update(JSON.stringify(brief)).digest("hex").slice(0, 16);
}

export function readConversations(root: string): Record<string, OfflineConversation> {
  try {
    const parsed = JSON.parse(readFileSync(join(root, OFFLINE_BRIEF_DIR, CONVERSATIONS_FILE), "utf8"));
    return parsed && typeof parsed === "object" ? parsed as Record<string, OfflineConversation> : {};
  } catch {
    return {};
  }
}

/** A conversation answered from a brief while the organization server is
 * down carries the mark: the computer knows which ones are offline answers. */
export function markOfflineConversation(root: string, threadId: string, botId: string, owner?: OfflineOwner | null, requestId?: string, localStart = ""): void {
  if (!threadId.trim()) throw new Error("A mark needs a conversation.");
  mkdirSync(join(root, OFFLINE_BRIEF_DIR), { recursive: true });
  const conversations = readConversations(root);
  const at = Date.now();
  const batches = conversations[threadId]?.batches ?? [];
  const brief = readOfflineBrief(root, botId);
  if (owner && requestId && brief?.botId === botId) {
    const { origin, principalId } = owner;
    const current = batches.find(row => !row.sent && row.botId === botId && row.origin === origin && row.principalId === principalId);
    if (current) current.requests.push(requestId);
    else batches.push({ origin, principalId, botId, at, id: randomUUID(), requests: [requestId],
      base: brief.memoryLines.join("\n"), localStart });
  }
  conversations[threadId] = { botId, at, batches };
  saveConversations(root, conversations);
}

export function saveConversations(root: string, conversations: Record<string, OfflineConversation>): void {
  writeFileAtomic(join(root, OFFLINE_BRIEF_DIR, CONVERSATIONS_FILE), JSON.stringify(conversations), { mode: 0o600 });
}

export function readOfflineConversation(root: string, threadId: string): OfflineConversation | null {
  return readConversations(root)[threadId] ?? null;
}