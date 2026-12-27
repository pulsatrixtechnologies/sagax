// The writes behind rules_update and docs_update, and the Files list's
// rename. Every write goes through the memory store (containment, secret
// scrub, 0600, conflict hash) and the memory journal (an audit row the
// person can read and revert in History), exactly like a memory edit.
import { HEARTBEAT_FILE, RULES_PATH, MemoryStoreError, readMemoryDoc } from "../memory/memory-store.ts";
import { journalMemoryDelete, journalMemoryWrite, type MemoryActor, type MemoryJournalEntry } from "../memory/memory-journal.ts";
import { redactSecretsInText } from "../redact.ts";
import {
  DEFAULT_RULE_SET_ID,
  RULE_MAX_CHARS,
  RULES_MAX_BYTES,
  RULES_MAX_LINES,
  RULES_TOTAL_MAX_BYTES,
  RULES_TOTAL_MAX_LINES,
  activeRulesTotal,
  effectiveRulesText,
  findRuleSet,
  hasRules,
  listRuleSets,
  measureRules,
  planNewRuleSet,
  rulesOverBudget,
  type RuleSet,
  totalOverBudget,
  writeRuleSets,
} from "../rules/rule-sets.ts";
import { DOCS_DIR } from "./workspace-files.ts";
import { MEMORY_FILE_MAX_BYTES, isMemoryTopicName, memoryLineCount } from "./workspace.ts";
import { markWorkspaceUse } from "./workspace-usage.ts";

export type WorkspaceWriteResult =
  | { ok: true; path: string; set?: string; created?: boolean; entry?: string; lines?: number; bytes?: number; journal: MemoryJournalEntry | null }
  | { ok: false; code: "invalid" | "conflict" | "over-budget" | "exists" | "missing"; error: string };

export interface RulesUpdate {
  action: "append" | "replace" | "remove";
  text?: string;
  oldText?: string;
  /** The rule set: its name or id. Absent: the first set. An append that
   * names a set the bot does not have creates it (#5019). */
  set?: string;
}

const BULLET = /^(?:[-*•]|\d+[.)])\s+/;

/** One rule as a line: the model's own bullet dropped, folded onto one
 * line, scrubbed. */
function ruleLine(text: string): string {
  return `- ${redactSecretsInText(text).trim().replace(BULLET, "").replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ")}`;
}

/** The text RULES.md becomes after one update, or why it does not change.
 * Pure. The same guard rails as memory_update: one rule per append, an
 * exact unique old_text for replace and remove, secrets scrubbed, and a
 * write that would not load whole is refused rather than cut. */
export function applyRulesUpdate(current: string, update: RulesUpdate, file = RULES_PATH): { ok: true; next: string; entry?: string } | { ok: false; code: "invalid" | "conflict" | "over-budget"; error: string } {
  const needsText = update.action !== "remove";
  const needsOld = update.action !== "append";
  if (!["append", "replace", "remove"].includes(update.action)
    || (needsText && (typeof update.text !== "string" || !update.text.trim()))
    || (!needsText && update.text !== undefined)
    || (needsOld && (typeof update.oldText !== "string" || !update.oldText.trim()))
    || (!needsOld && update.oldText !== undefined)) {
    return { ok: false, code: "invalid", error: "Use append with text, replace with text and old_text, or remove with old_text." };
  }
  if (update.text !== undefined && update.text.length > RULE_MAX_CHARS) {
    return { ok: false, code: "invalid", error: `text is ${update.text.length} characters; keep one rule to at most ${RULE_MAX_CHARS} characters.` };
  }
  let next: string;
  let entry: string | undefined;
  if (update.action === "append") {
    entry = ruleLine(update.text!);
    const base = current.trim() ? current : "# Rules\n\n";
    next = `${base}${base.endsWith("\n") ? "" : "\n"}${entry}\n`;
  } else {
    const oldText = update.oldText!;
    const index = current.indexOf(oldText);
    if (index === -1 || current.indexOf(oldText, index + 1) !== -1) {
      return { ok: false, code: "conflict", error: `old_text must match exactly once in the current ${file}. Read it again (workspace_read ${file}) and retry with a current, unique passage.` };
    }
    if (update.action === "remove") {
      next = current.slice(0, index) + current.slice(index + oldText.length);
      const atLineStart = index === 0 || next[index - 1] === "\n";
      if (atLineStart && next[index] === "\n") next = next.slice(0, index) + next.slice(index + 1);
    } else {
      entry = redactSecretsInText(update.text!).trim();
      next = current.slice(0, index) + entry + current.slice(index + oldText.length);
    }
  }
  if (rulesOverBudget(next)) {
    const text = effectiveRulesText(next);
    return {
      ok: false,
      code: "over-budget",
      error: `${file} would be ${memoryLineCount(text)} lines and ${Buffer.byteLength(text, "utf8")} bytes, over what one rule set loads each turn (${RULES_MAX_LINES} lines / ${RULES_MAX_BYTES} bytes). Nothing was saved. Append it to another set (a new set name creates one), or ask the person which rule to shorten or remove.`,
    };
  }
  return { ok: true, next, entry };
}

/** The read-only half of updateRules: the same set resolution and the same
 * validation, with nothing written. A card must not open on a request that
 * cannot apply, and a write that lost its race still answers the same. */
type RulesPreviewFailure = { ok: false; code: "invalid" | "conflict" | "over-budget" | "exists" | "missing"; error: string };

function rulesPreview(botId: string, update: RulesUpdate):
  | { ok: true; sets: readonly RuleSet[]; set: RuleSet; created: boolean; current: { text: string; hash: string }; applied: { next: string; entry?: string } }
  | RulesPreviewFailure {
  const sets = listRuleSets(botId);
  let set = findRuleSet(sets, update.set);
  if (!set && sets.length === 0 && (update.set === undefined || !update.set.trim())) {
    set = { id: DEFAULT_RULE_SET_ID, name: null, enabled: true, file: RULES_PATH };
  }
  // #5019: an append that names a set the bot does not have yet creates it,
  // with the Rules page's own plan (name, free id, at most RULE_SETS_MAX): a
  // full RULES.md never stops a rule from being filed.
  let created = false;
  if (!set && update.action === "append" && update.set?.trim()) {
    const planned = planNewRuleSet(sets, update.set);
    if (!planned.ok) return { ok: false, code: planned.code === "exists" ? "exists" : "invalid", error: planned.error };
    set = planned.set;
    created = true;
  }
  if (!set) {
    const names = sets.map((candidate) => JSON.stringify(candidate.name ?? "Rules")).join(", ");
    return { ok: false, code: "missing", error: `There is no rule set ${JSON.stringify(update.set)}. Sets: ${names || "none"}. An append with a new set name creates that set.` };
  }
  try {
    const current = readMemoryDoc(botId, set.file);
    const applied = applyRulesUpdate(created && !current.text.trim() ? `# ${set.name}\n\n` : current.text, update, set.file);
    if (!applied.ok) return applied;
    if (set.enabled) {
      // a set created here is not listed yet: its text adds to the total
      const added = created && hasRules(effectiveRulesText(applied.next)) ? measureRules(applied.next) : null;
      const active = activeRulesTotal(botId, created ? undefined : { id: set.id, raw: applied.next });
      const total = added ? { lines: active.lines + added.lines, bytes: active.bytes + added.bytes } : active;
      const before = activeRulesTotal(botId);
      if (totalOverBudget(total) && (total.lines > before.lines || total.bytes > before.bytes)) {
        return {
          ok: false,
          code: "over-budget",
          error: `Your rule sets would be ${total.lines} lines and ${total.bytes} bytes in all, over what loads each turn (${RULES_TOTAL_MAX_LINES} lines / ${RULES_TOTAL_MAX_BYTES} bytes). Nothing was saved. Ask the person which rule to shorten or remove, or which set to switch off.`,
        };
      }
    }
    return { ok: true, sets, set, created, current, applied };
  } catch (error) {
    return storeRefusal(error) as RulesPreviewFailure;
  }
}

/** The check behind updateRules with nothing written: the verdict a card
 * shows before it opens, and the verdict a late write gets. */
export function previewRulesUpdate(botId: string, update: RulesUpdate): { ok: true; entry?: string } | RulesPreviewFailure {
  const preview = rulesPreview(botId, update);
  return preview.ok ? { ok: true, entry: preview.applied.entry } : preview;
}

/** Whether the line an append would add is already a line of what its set
 * loads (comments are not loaded), word for word: the same addition accepted
 * a second time is not written twice (server/rules/member-rules-change.ts).
 * False for anything else, and for a set the bot does not have. */
export function rulesHoldLine(botId: string, update: RulesUpdate): boolean {
  if (update.action !== "append" || typeof update.text !== "string" || !update.text.trim()) return false;
  try {
    const sets = listRuleSets(botId);
    const file = findRuleSet(sets, update.set)?.file ?? (sets.length === 0 && !update.set?.trim() ? RULES_PATH : null);
    return file !== null && effectiveRulesText(readMemoryDoc(botId, file).text).split("\n").includes(ruleLine(update.text));
  } catch {
    return false;
  }
}

/** rules_update: read, apply, write through the journal as the bot's. The
 * set is named by `update.set` (its name or id); without one, the first
 * set. A bot with no set at all gets the default one (RULES.md) back. */
export function updateRules(botId: string, update: RulesUpdate, opts: { threadId?: string; actor?: MemoryActor; via?: string } = {}): WorkspaceWriteResult {
  const preview = rulesPreview(botId, update);
  if (!preview.ok) return preview;
  const { sets, set, created, current, applied } = preview;
  try {
    const { doc, entry } = journalMemoryWrite(botId, set.file, applied.next, {
      actor: opts.actor ?? "bot",
      via: opts.via ?? "tool",
      threadId: opts.threadId,
      expectedHash: current.hash,
    });
    // a set that existed only implicitly (no manifest, no sets left) is
    // listed from now on
    if (!sets.some((candidate) => candidate.id === set!.id)) writeRuleSets(botId, [...sets, set]);
    markWorkspaceUse(botId, [set.file]);
    const text = effectiveRulesText(doc.text);
    return { ok: true, path: set.file, set: set.name ?? "Rules", ...(created ? { created: true } : {}), entry: applied.entry, lines: memoryLineCount(text), bytes: Buffer.byteLength(text, "utf8"), journal: entry };
  } catch (error) {
    return storeRefusal(error);
  }
}

function storeRefusal(error: unknown): WorkspaceWriteResult {
  if (!(error instanceof MemoryStoreError)) throw error;
  return { ok: false, code: error.code === "conflict" ? "conflict" : "invalid", error: error.message };
}

/** A document path as the tools accept it: `docs/<name>.md`, or a bare
 * `<name>.md` (placed in docs/), or HEARTBEAT.md, the heartbeat checklist
 * at the workspace root. Null when it is anything else. */
export function docPath(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim().replace(/^\.\/+/, "");
  if (trimmed === HEARTBEAT_FILE) return HEARTBEAT_FILE;
  const name = trimmed.startsWith(`${DOCS_DIR}/`) ? trimmed.slice(DOCS_DIR.length + 1) : trimmed;
  return isMemoryTopicName(name) ? `${DOCS_DIR}/${name}` : null;
}

export interface DocUpdate {
  action: "write" | "append" | "replace" | "delete";
  path: string;
  text?: string;
  oldText?: string;
}

/** Why a change to a document is refused whatever the document holds, or null. */
export function docRefusal(update: { action?: unknown; path?: unknown; text?: unknown; oldText?: unknown }): { ok: false; code: "invalid"; error: string } | null {
  if (!docPath(update.path)) return { ok: false, code: "invalid", error: "path must be docs/<name>.md or HEARTBEAT.md: letters, digits, spaces, dots, dashes or underscores, ending in .md, no folders." };
  if (!["write", "append", "replace", "delete"].includes(update.action as string)) return { ok: false, code: "invalid", error: "action is write, append, replace or delete." };
  if (update.action === "delete") return null;
  if (typeof update.text !== "string" || (update.action !== "write" && !update.text.trim())) return { ok: false, code: "invalid", error: `${update.action} needs text.` };
  return update.action === "replace" && (typeof update.oldText !== "string" || !update.oldText) ? { ok: false, code: "invalid", error: "replace needs old_text." } : null;
}

/** docs_update: write a whole document (create or overwrite), append to
 * it, replace an exact unique passage, or delete it. */
export function updateDoc(botId: string, update: DocUpdate, opts: { threadId?: string; actor?: MemoryActor; via?: string } = {}): WorkspaceWriteResult {
  const refused = docRefusal(update);
  if (refused) return refused;
  const path = docPath(update.path)!;
  const journal = { actor: opts.actor ?? "bot", via: opts.via ?? "tool", threadId: opts.threadId } as const;
  try {
    const current = readMemoryDoc(botId, path);
    if (update.action === "delete") {
      if (!current.exists) return { ok: false, code: "missing", error: `${path} does not exist.` };
      const entry = journalMemoryDelete(botId, path, journal);
      return { ok: true, path, journal: entry };
    }
    const text = update.text!;
    let next: string;
    if (update.action === "write") next = text.endsWith("\n") ? text : `${text}\n`;
    else if (update.action === "append") {
      if (!current.exists) return { ok: false, code: "missing", error: `${path} does not exist; create it with action write.` };
      next = `${current.text}${current.text && !current.text.endsWith("\n") ? "\n" : ""}${text.endsWith("\n") ? text : `${text}\n`}`;
    } else {
      const oldText = update.oldText!;
      const index = current.text.indexOf(oldText);
      if (index === -1 || current.text.indexOf(oldText, index + 1) !== -1) {
        return { ok: false, code: "conflict", error: `old_text must match exactly once in ${path}. Read it again with workspace_read and retry.` };
      }
      next = current.text.slice(0, index) + text + current.text.slice(index + oldText.length);
    }
    if (Buffer.byteLength(next, "utf8") > MEMORY_FILE_MAX_BYTES) {
      return { ok: false, code: "over-budget", error: `${path} would be over ${Math.round(MEMORY_FILE_MAX_BYTES / 1024)} KB; split it into several documents.` };
    }
    const { entry } = journalMemoryWrite(botId, path, next, { ...journal, expectedHash: current.hash });
    markWorkspaceUse(botId, [path]);
    return { ok: true, path, bytes: Buffer.byteLength(next, "utf8"), journal: entry };
  } catch (error) {
    return storeRefusal(error);
  }
}

/** The Files list's rename of a document: the new file first, then the
 * old one removed, both journaled, so a failure halfway leaves two copies
 * rather than none. */
export function renameDoc(botId: string, from: string, to: string, opts: { actor?: MemoryActor; via?: string } = {}): WorkspaceWriteResult {
  const source = docPath(from);
  const target = docPath(to);
  if (!source || !target) return { ok: false, code: "invalid", error: "Both names must be docs/<name>.md." };
  if (source === target) return { ok: true, path: target, journal: null };
  try {
    const current = readMemoryDoc(botId, source);
    if (!current.exists) return { ok: false, code: "missing", error: `${source} does not exist.` };
    if (readMemoryDoc(botId, target).exists) return { ok: false, code: "exists", error: `${target} already exists.` };
    const journal = { actor: opts.actor ?? "person", via: opts.via ?? "ui" } as const;
    const { entry } = journalMemoryWrite(botId, target, current.text, journal);
    journalMemoryDelete(botId, source, journal);
    return { ok: true, path: target, journal: entry };
  } catch (error) {
    return storeRefusal(error);
  }
}
