// The offline brief (#8606, lot 2 of #5951's plan, with #6579): one bot's
// soul, its rules, the first lines of its memory as the turn reads them, the
// names of its skills and the model it uses, kept on this computer as files
// only the person can read. The organization server computes and redacts a
// brief; this module is the computer's half: it stores it, reads it, and
// marks a conversation as answered from it while the organization server is
// down. Secrets never travel: a brief carries what memory written to disk
// carries, after the same redaction.

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { writeFileAtomic } from "./atomic.ts";

export const OFFLINE_BRIEF_DIR = "offline-briefs";
const CONVERSATIONS_FILE = "conversations.json";

const briefSchema = z.object({
  botId: z.string().min(1).max(120),
  name: z.string().max(120),
  model: z.string().max(200).nullable(),
  hash: z.string().optional(),
  soul: z.string().max(24_000),
  rules: z.string().max(256 * 1024),
  memoryLines: z.array(z.string()).max(40),
  skillNames: z.array(z.string().max(120)).max(200),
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

// A desktop can switch people or organizations. Never mix their bot ids.
function cacheDir(root: string) {
  const base = join(root, OFFLINE_BRIEF_DIR);
  try {
    const key = readFileSync(join(base, ".active"), "utf8");
    if (/^[a-f0-9]{64}$/.test(key)) return join(base, key);
  } catch { /* older installations have no account marker */ }
  return base;
}

const ACCOUNTS_FILE = ".accounts.json";

function accountScopes(root: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(join(root, OFFLINE_BRIEF_DIR, ACCOUNTS_FILE), "utf8"));
    return parsed && typeof parsed === "object" ? parsed as Record<string, string> : {};
  } catch { return {}; }
}

/** Point the cache at an account before the server answers: the origin's
 * last synced scope, or a scope of its own when it never synced, so a
 * switch never serves the previous account's briefs while it is down. */
function selectScope(root: string, origin: string): string {
  const scope = accountScopes(root)[origin] ?? digest([origin, ""]);
  const base = join(root, OFFLINE_BRIEF_DIR);
  const target = join(base, scope);
  if (cacheDir(root) !== target) {
    mkdirSync(target, { recursive: true, mode: 0o700 });
    writeFileAtomic(join(base, ".active"), scope, { mode: 0o600 });
  }
  return scope;
}

function rememberScope(root: string, origin: string, scope: string): void {
  const scopes = accountScopes(root);
  if (scopes[origin] === scope) return;
  scopes[origin] = scope;
  mkdirSync(join(root, OFFLINE_BRIEF_DIR), { recursive: true, mode: 0o700 });
  writeFileAtomic(join(root, OFFLINE_BRIEF_DIR, ACCOUNTS_FILE), JSON.stringify(scopes), { mode: 0o600 });
}

/** Invalidate the previous session even if the organization is unreachable. */
export function clearOfflineBriefScope(root: string, origin: string) {
  const scope = accountScopes(root)[origin];
  if (!scope || scope === digest([origin, ""]) || !/^[a-f0-9]{64}$/.test(scope)) return;
  rememberScope(root, origin, digest([origin, ""]));
  if (cacheDir(root) === join(root, OFFLINE_BRIEF_DIR, scope)) selectScope(root, origin);
  rmSync(join(root, OFFLINE_BRIEF_DIR, scope), { recursive: true, force: true });
}

export function offlineBriefPath(root: string, botId: string): string | null {
  const safe = safeBotId(botId);
  return safe ? join(cacheDir(root), `${safe}.json`) : null;
}

export function saveOfflineBrief(root: string, brief: OfflineBrief): OfflineBrief {
  const checked = briefSchema.parse(brief);
  const path = offlineBriefPath(root, checked.botId);
  if (!path) throw new Error("A brief is stored under the bot's own id.");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileAtomic(path, JSON.stringify(checked), { mode: 0o600 });
  return checked;
}

/** The stored brief of one bot, or null: absent, unreadable or not a brief. */
export function readOfflineBrief(root: string, botId: string): OfflineBrief | null {
  const path = offlineBriefPath(root, botId);
  if (!path) return null;
  try {
    const parsed = briefSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success && parsed.data.botId === botId ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Every stored brief, newest first. */
export function listOfflineBriefs(root: string): OfflineBrief[] {
  let names: string[];
  try {
    names = readdirSync(cacheDir(root));
  } catch {
    return [];
  }
  const briefs: OfflineBrief[] = [];
  for (const name of names) {
    if (!name.endsWith(".json") || name === CONVERSATIONS_FILE) continue;
    try {
      const parsed = briefSchema.safeParse(JSON.parse(readFileSync(join(cacheDir(root), name), "utf8")));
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
  mkdirSync(join(root, OFFLINE_BRIEF_DIR), { recursive: true, mode: 0o700 });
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
const manifest = z.object({
  person: z.string().min(1), cursor: z.string().min(1),
  entries: z.array(z.object({ id: z.string(), name: z.string(), revision: z.string() })),
});
const response = z.object({
  person: z.string(), botId: z.string(), savedAt: z.number(), hash: z.string(),
  brief: z.object({
    soul: z.string(), rules: z.string(), memory: z.string(),
    skills: z.array(z.string()), model: z.string().nullable(),
  }),
});

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

class InvalidBrief extends Error {}
export class BriefAccessDenied extends Error {}

/** Run serially. A waiting request returns only a wake-up, so the next
 * request checks the current session again before receiving any facts. */
export function createOfflineBriefSync(root: string, origin: string, request: (path: string) => Promise<unknown>, signal?: AbortSignal) {
  let cursor = "";
  let previous = new Map<string, string>();
  // A switch follows the cache before the first answer: while the new
  // organization is down, the old account's briefs must not be served.
  selectScope(root, origin);
  return async function sync(wait = false) {
    const result = await request("/api/bots?offlineBriefs=" + (wait ? cursor : ""));
    signal?.throwIfAborted();
    if (result && typeof result === "object" && "retry" in result) {
      cursor = "";
      return;
    }
    const page = manifest.parse(result);
    const scope = digest([origin, page.person]);
    if (accountScopes(root)[origin] !== scope) {
      previous.clear();
      clearOfflineBriefScope(root, origin);
    }
    rememberScope(root, origin, scope);
    const target = join(root, OFFLINE_BRIEF_DIR, selectScope(root, origin));
    const authorized = new Set(page.entries.map(entry => entry.id));
    for (const file of readdirSync(target)) {
      if (file.endsWith(".json") && !authorized.has(file.slice(0, -5))) rmSync(join(target, file), { force: true });
    }
    const next = new Map<string, string>();
    let failed = false;
    for (const { id, name, revision } of page.entries) {
      const key = digest([scope, name, revision]);
      if (previous.get(id) !== key) {
        try {
          const row = response.parse(await request(`/api/bots/${encodeURIComponent(id)}/offline-brief`));
          signal?.throwIfAborted();
          if (cacheDir(root) !== target) return;
          if (row.person !== page.person) {
            clearOfflineBriefScope(root, origin);
            return;
          }
          if (row.botId !== id || digest(row.brief) !== row.hash) throw new InvalidBrief();
          const { soul, rules, memory, skills, model } = row.brief;
          saveOfflineBrief(root, {
            botId: id, name, soul, rules, memoryLines: memory ? memory.split("\n") : [],
            skillNames: skills, model: model?.slice(model.indexOf("/") + 1) ?? null,
            updatedAt: row.savedAt, hash: row.hash,
          });
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof z.ZodError || error instanceof InvalidBrief) {
            next.set(id, key);
            console.warn("Offline brief rejected. Waiting for a new revision.");
          }
          if (error instanceof BriefAccessDenied) {
            if (cacheDir(root) !== target) throw error;
            const file = offlineBriefPath(root, id);
            if (file) rmSync(file, { force: true });
          }
          failed = true;
          continue;
        }
      }
      next.set(id, key);
    }
    previous = next;
    cursor = failed ? "" : page.cursor;
    if (failed) throw new Error("Brief sync incomplete");
  };
}
