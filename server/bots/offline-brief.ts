// The offline brief (#6579): what this computer keeps of one bot, so the
// shape of it is known even before a conversation reads it: its soul, its
// rules (RULES.md), the first lines of its memory as the turn reads them,
// the names of its skills and the model it runs on.
//
// A store of facts, never a source: rebuilt from the bot record and the
// workspace on every change and on every read, redacted like any memory
// written to disk, and saved 0600 under the data folder. The saved record
// carries the date it was saved and the hash of its content; Settings
// shows both, per bot. Secrets never travel: the texts go through the
// same scrubber as memory on its way to disk.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { redactSecretsInText } from "../redact.ts";
import { RULES_PATH, readMemoryDoc } from "../memory/memory-store.ts";
import { loadMemory } from "../workspace/workspace.ts";
import type { Store } from "../store.ts";
import { onOfflineBriefNote } from "./offline-brief-note.ts";

/** The folder of the saved briefs, under the data folder. */
export const OFFLINE_BRIEF_DIR = "offline-briefs";
/** The memory head the brief carries: the first lines a turn reads. */
export const MEMORY_HEAD_LINES = 40;

export interface OfflineBrief {
  /** The bot's soul, redacted. Empty when it has none. */
  soul: string;
  /** RULES.md, redacted. Empty when the file is absent. */
  rules: string;
  /** The head of MEMORY.md as the turn reads it, redacted. */
  memory: string;
  /** The names of the bot's assigned skills, sorted. */
  skills: string[];
  /** The engine and model the bot runs on, "instance/model", or null. */
  model: string | null;
}

export interface StoredOfflineBrief {
  /** When this content was saved, epoch milliseconds. */
  savedAt: number;
  /** SHA-256 of the canonical brief JSON: two saves with the same hash
   * carry the same facts. */
  hash: string;
  brief: OfflineBrief;
}

export function briefDir(dataDir: string = DATA_DIR): string {
  return join(dataDir, OFFLINE_BRIEF_DIR);
}

function briefFile(botId: string, dir: string): string {
  return join(dir, `${botId}.json`);
}

/** Use the same view of memory for the brief and both sides of its return. */
export function offlineMemoryHead(botId: string): string {
  const memory = loadMemory(botId)?.text ?? "";
  return redactSecretsInText(memory.split("\n").slice(0, MEMORY_HEAD_LINES).join("\n"));
}

/** The facts of one bot, redacted and shaped for storage. */
export function offlineBriefFacts(
  bot: { soul?: string; modelSelection?: { instanceId?: string; model?: string } | null },
  botId: string,
  skills: readonly string[],
): OfflineBrief {
  let rules = "";
  try { rules = readMemoryDoc(botId, RULES_PATH).text; } catch { /* an unreadable rules file is absent from the brief */ }
  let memory = "";
  try { memory = offlineMemoryHead(botId); } catch { /* a sealed memory the turn could not read stays out */ }
  const selection = bot.modelSelection;
  return {
    soul: redactSecretsInText(bot.soul ?? ""),
    rules: redactSecretsInText(rules),
    memory,
    skills: [...new Set(skills.map(name => redactSecretsInText(name)))].sort(),
    model: selection?.instanceId && selection?.model ? redactSecretsInText(`${selection.instanceId}/${selection.model}`) : null,
  };
}

/** The hash of a brief: SHA-256 of its canonical JSON. */
export function offlineBriefHash(brief: OfflineBrief): string {
  return createHash("sha256").update(JSON.stringify(brief), "utf8").digest("hex");
}

function parseStored(raw: string): StoredOfflineBrief | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredOfflineBrief>;
    if (typeof value.savedAt !== "number" || typeof value.hash !== "string" || !value.brief || typeof value.brief !== "object") return null;
    const brief = value.brief as OfflineBrief;
    if (typeof brief.soul !== "string" || typeof brief.rules !== "string" || typeof brief.memory !== "string" || !Array.isArray(brief.skills)) return null;
    return { savedAt: value.savedAt, hash: value.hash, brief };
  } catch { return null; }
}

/** The record on disk, or null when there is none. */
export function readStoredOfflineBrief(botId: string, dir: string = briefDir()): StoredOfflineBrief | null {
  try { return parseStored(readFileSync(briefFile(botId, dir), "utf8")); } catch { return null; }
}

/** Save the brief when its hash differs from the saved one; an unchanged
 * brief keeps its old save date. 0600, atomic, the folder 0700: the texts
 * describe a person's work in detail. */
export function storeOfflineBrief(botId: string, brief: OfflineBrief, dir: string = briefDir()): StoredOfflineBrief {
  const hash = offlineBriefHash(brief);
  const existing = readStoredOfflineBrief(botId, dir);
  if (existing && existing.hash === hash) return existing;
  const record: StoredOfflineBrief = { savedAt: Date.now(), hash, brief };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileAtomic(briefFile(botId, dir), JSON.stringify(record), { mode: 0o600 });
  return record;
}

/** Rebuild one bot's brief from its record and workspace and save it when
 * the content changed. Returns the record on disk. */
export function refreshOfflineBrief(
  bot: { id: string; soul?: string; modelSelection?: { instanceId?: string; model?: string } | null; assignedSkills?: string[] },
  skills?: readonly string[],
  dir: string = briefDir(),
): StoredOfflineBrief {
  const names = skills ?? bot.assignedSkills ?? [];
  return storeOfflineBrief(bot.id, offlineBriefFacts(bot, bot.id, names), dir);
}

/** Drop one bot's saved brief (its record is gone). */
export function forgetOfflineBrief(botId: string, dir: string = briefDir()): void {
  try { rmSync(briefFile(botId, dir), { force: true }); } catch { /* nothing to drop */ }
}

/** Keep every bot's brief saved as it changes: the store's bot events
 * (soul, model, skills on the record) and the noted memory and skill file
 * writes. Registered once, where the server is wired. */
export function watchOfflineBriefStores(deps: {
  store: Pick<Store, "bot" | "onChange">;
  /** The bot's assigned skill names; absent: the record's own. */
  skills?: (botId: string) => readonly string[];
  dir?: string;
  changed?: (id: string, hash?: string) => void;
}): () => void {
  const refresh = (botId: string) => {
    const bot = deps.store.bot(botId);
    if (!bot) return;
    const record = refreshOfflineBrief(bot, deps.skills?.(botId), deps.dir);
    deps.changed?.(botId, record.hash);
  };
  const unsubscribe = deps.store.onChange((change) => {
    try {
      if (change.type === "bot") refresh(change.botId);
      else if (change.type === "bot.deleted" || change.type === "bot.erased") {
        forgetOfflineBrief(change.botId, deps.dir);
        deps.changed?.(change.botId);
      }
    } catch { /* the brief follows the change, it never blocks it */ }
  });
  const unsubscribeNotes = onOfflineBriefNote((botId) => {
    try { refresh(botId); } catch { /* as above */ }
  });
  return () => { unsubscribe(); unsubscribeNotes(); };
}
