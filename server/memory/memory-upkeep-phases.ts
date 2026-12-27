// Capture, filing and tidy phases for memory upkeep (#1383).
// createMemoryUpkeep keeps the queue, the worker and the scheduler.
// The capture call's answer is read twice: once for the bot's own notes
// (fileCandidatesPhase, as before) and once for the person's records
// (recordFilingPhase, lot 4 of the single Memory).
import { notebook } from "./notebook-wiring.ts";
import type { Candidate, CaptureBatch } from "./memory-capture.ts";
import { captureItemLimit, capturePrompt, parseCandidates, splitCandidates, statedInConversation } from "./memory-capture.ts";
import { checkCapturedFact } from "./memory-fact-checks.ts";
import { factIdentity, notebookIdentities } from "./memory-entries.ts";
import { mergeTopicText } from "./memory-topics.ts";
import { recordMemoryChange } from "./memory-journal.ts";
import { applyTidy, contradictionCandidates, contradictionPrompt, parseContradictions, planChanges, planTidy, type Contradiction } from "./memory-tidy.ts";
import { ARCHIVE_TOPIC, ensureWorkspace, listMemoryTopics, memoryDate, memoryEntry, memoryTopicIndex, updateMemory, writeMemoryFile, writeMemoryTopic } from "../workspace/workspace.ts";
import type { PersonRecords } from "../person-memory/record-store.ts";
import { OWN_RECORD_ID, addFact, emptyRecord, parseRecord, serializeRecord, type RecordDoc, type RecordKind } from "../person-memory/record-format.ts";
import { CALL_SOURCE, CALL_SOURCE_ID, CONVERSATION_SOURCE, CONVERSATION_SOURCE_ID, type CallPromise } from "../person-memory/call-promises.ts";
import {
  MAX_RECORDS_PER_CALL,
  MAYBE_LINE,
  contextNames,
  datedFreeId,
  decisionsReplaced,
  matchRecords,
  parseRecordFilings,
  plannedFreeId,
  resolveFiling,
  type KnownRecord,
  type RawFiling,
} from "./record-capture-filing.ts";

interface DreamReport {
  at: number;
  promoted: number;
  merged: number;
  archived: number;
}

interface TidyReport {
  at: number;
  expired: number;
  duplicates: number;
  superseded: number;
  deferred: number;
  organized?: number;
  contradictionsChecked: boolean;
  topicChecks?: number;
  topicsDeferred?: number;
  note?: string;
  dream?: DreamReport;
}

interface CaptureReport {
  at: number;
  added: number;
  topics: number;
  aboutMe: number;
  /** Facts filed into the person's records (lot 4). */
  records?: number;
  organized?: number;
  known?: number;
  note?: string;
}

interface PhaseBot {
  id: string;
  name: string;
  memoryUpkeep?: boolean;
  memoryEnabled?: boolean;
}

interface PhaseEngine {
  generateText?: (prompt: string, options?: { signal?: AbortSignal; noThinking?: boolean }) => Promise<string>;
}

interface PhaseDeps {
  bot: (id: string) => PhaseBot | undefined;
  engine: (botId: string) => PhaseEngine | null;
  addToAboutMe: (from: { botId: string; botName: string }, texts: readonly string[]) => number;
  sourceLabel: (botId: string, threadId: string) => string;
  capturable?: (threadId: string) => boolean;
  /** Whether this thread may still feed this bot's memory (Learn from group chats). */
  mayCapture?: (botId: string, threadId: string) => boolean;
  /** The person's records a conversation of this bot fills, opened with
   * its thread as a turn in it opens them. Null when the conversation is
   * not the bot's own person's or they have none: its facts then go to the
   * bot's notes only, as before. */
  records?: (botId: string, threadId: string) => PersonRecords | null;
}

export interface MemoryPhaseHost {
  deps: PhaseDeps;
  now: () => Date;
  log: (line: string) => void;
  pause: { readonly on: boolean };
  queue: { batch: CaptureBatch }[];
  record: (botId: string, patch: { lastTidy?: TidyReport; lastCapture?: CaptureReport; topicCursor?: string }) => void;
  topicCursorOf: (botId: string) => string | undefined;
  writing: <T>(botId: string, write: () => T) => T;
  attribute: (candidates: readonly Candidate[], conversations: readonly CaptureBatch[], still: readonly boolean[]) => { candidate: Candidate; at: number; aboutMe: boolean }[];
  fileCandidates: (botId: string, threadId: string, candidates: readonly Candidate[]) => { added: number; topics: number; known: number };
  organize: (botId: string) => Promise<number>;
  appendArchive: (botId: string, archived: readonly string[]) => void;
  runDream: (botId: string) => DreamReport;
  readRaw: (botId: string, relative: string) => string | null;
  askModel: (engine: PhaseEngine, prompt: string, timeoutMs?: number) => Promise<string | null>;
  upkeepEnabled: (bot: PhaseBot | undefined) => bot is PhaseBot;
  ARCHIVE_PATH: string;
  TOPIC_MAX_BYTES: number;
  NO_TEXT_ENGINE: string;
  MIN_ENTRIES_FOR_CONTRADICTIONS: number;
  MAX_TOPIC_CHECKS: number;
  MODEL_TIMEOUT_MS: number;
}

export function fileCandidatesPhase(host: MemoryPhaseHost, botId: string, threadId: string, candidates: readonly Candidate[]): { added: number; topics: number; known: number } {
  const { deps, now, readRaw, ARCHIVE_PATH, TOPIC_MAX_BYTES } = host;
  const before = readRaw(botId, "MEMORY.md");
  const archiveBefore = readRaw(botId, ARCHIVE_PATH);
  const { fresh, known: inNotebook } = splitCandidates(candidates, before ?? "");
  let known = inNotebook;
  const source = `${deps.sourceLabel(botId, threadId)} (noticed)`;
  let added = 0;
  const byTopic = new Map<string, Candidate[]>();
  for (const candidate of fresh) {
    if (candidate.topic) {
      byTopic.set(candidate.topic, [...(byTopic.get(candidate.topic) ?? []), candidate]);
      continue;
    }
    if (updateMemory(botId, { action: "append", text: candidate.text, ...(candidate.until ? { until: candidate.until } : {}) }, { source, now: now(), readers: { kind: "person" } }).ok) added += 1;
  }
  // Older entries the appends moved out are journaled first, as the
  // tidy-up does, so undoing the newest row (MEMORY.md) brings them back.
  recordMemoryChange(botId, { path: ARCHIVE_PATH, actor: "upkeep", via: "capture", threadId, before: archiveBefore, after: readRaw(botId, ARCHIVE_PATH) });
  if (added) recordMemoryChange(botId, { path: "MEMORY.md", actor: "upkeep", via: "capture", threadId, before, after: readRaw(botId, "MEMORY.md") });
  // Detail goes to a topic file the bot keeps for that subject, created
  // with a header (title and other words for it) the first time.
  const existing = new Map(listMemoryTopics(botId).map((topic) => [topic.name.toLowerCase(), topic.name]));
  let topics = 0;
  for (const [wanted, group] of byTopic) {
    const name = existing.get(wanted) ?? wanted;
    const path = `memory/${name}`;
    const current = readRaw(botId, path);
    if (current !== null && Buffer.byteLength(current, "utf8") > TOPIC_MAX_BYTES) continue;
    const seen = notebookIdentities(current ?? "");
    const unseen = group.filter((candidate) => !seen.has(factIdentity(candidate.text)));
    known += group.length - unseen.length;
    const lines = unseen
      .map((candidate) => memoryEntry(candidate.text, { source, now: now(), readers: { kind: "person" }, ...(candidate.until ? { until: candidate.until } : {}) }));
    if (!lines.length) continue;
    const title = name.replace(/\.md$/, "").replace(/-/g, " ");
    const aliases = [...new Set(group.flatMap((candidate) => candidate.topicAliases ?? []))];
    try {
      writeMemoryTopic(botId, name, mergeTopicText(current, { title, aliases, lines }));
    } catch {
      continue;
    }
    recordMemoryChange(botId, { path, actor: "upkeep", via: "capture", threadId, before: current, after: readRaw(botId, path) });
    existing.set(name.toLowerCase(), name);
    topics += lines.length;
  }
  return { added, topics, known };
}

export async function captureCallPhase(
  host: MemoryPhaseHost,
  batches: readonly CaptureBatch[],
  /** Takes the finished phone calls' commitments for these conversations.
   * Called only at the records write, after every check and every await, so
   * a capture that stops early (no engine, no answer, a backup, a refusal)
   * leaves them waiting for the next one. */
  takeCalls?: (conversations: readonly CaptureBatch[]) => readonly RecordCall[],
  /** The second reading of the capture (lot 4): which record each fact goes
   * to, asked per conversation with the facts that survived the capture's
   * own checks, each under its key. Returns the answer per thread. A
   * confidential or dropped conversation never reaches it. */
  recordFiling?: (asking: readonly RecordAsk[]) => Promise<ReadonlyMap<string, string>>,
): Promise<CaptureReport> {
  const { deps, now, log, pause, queue, record, writing, attribute, fileCandidates, organize, readRaw, askModel, upkeepEnabled, NO_TEXT_ENGINE } = host;
  const bot = deps.bot(batches[0]!.botId);
  const at = now().getTime();
  const off: CaptureReport = { at, added: 0, topics: 0, aboutMe: 0, note: "upkeep is off" };
  if (!upkeepEnabled(bot)) return off;
  const confidential = (threadId: string) => Boolean(deps.capturable && !deps.capturable(threadId));
  // A room turn queued before Learn from group chats was switched off, or
  // before the room or the bot changed who can see them, is dropped too.
  const allowed = (threadId: string) => !confidential(threadId) && (deps.mayCapture?.(bot.id, threadId) ?? true);
  const refusal = (threadIds: readonly string[]): CaptureReport => ({
    ...off,
    note: threadIds.some(confidential) ? "the conversation is confidential" : "this conversation no longer feeds the bot's memory",
  });
  const byThread = new Map<string, CaptureBatch>();
  for (const batch of batches) {
    if (!allowed(batch.threadId)) continue;
    const same = byThread.get(batch.threadId);
    if (same) same.turns.push(...batch.turns);
    else byThread.set(batch.threadId, { ...batch, turns: [...batch.turns] });
  }
  const conversations = [...byThread.values()];
  if (!conversations.length) return refusal(batches.map((batch) => batch.threadId));
  const engine = deps.engine(bot.id);
  if (!engine?.generateText) {
    const report = { at, added: 0, topics: 0, aboutMe: 0, note: NO_TEXT_ENGINE };
    record(bot.id, { lastCapture: report });
    return report;
  }
  ensureWorkspace(bot.id);
  const today = memoryDate(now());
  // The person's records each conversation fills (lot 4): only a
  // conversation of the person themself (every turn theirs), opened with its
  // thread as a turn in it opens them. Another person's conversation with
  // this bot fills no one's records: never the bot owner's.
  const stores = conversations.map((conversation) =>
    (conversation.turns.every((turn) => turn.owner !== false) ? deps.records?.(bot.id, conversation.threadId) ?? null : null));
  // Each fact carries its number when the person's records file these facts
  // too: the filing answer pairs with them by that key.
  const answer = await askModel(engine, capturePrompt({
    botName: bot.name,
    conversations: conversations.map((conversation) => conversation.turns),
    notebook: readRaw(bot.id, "MEMORY.md") ?? "",
    today,
    topics: memoryTopicIndex(bot.id),
    ...(stores.some(Boolean) ? { filesFacts: true } : {}),
  }));
  if (answer === null) {
    const report = { at, added: 0, topics: 0, aboutMe: 0, note: "The capture call did not answer in time." };
    record(bot.id, { lastCapture: report });
    return report;
  }
  if (pause.on) {
    // a backup began while the model answered: ask again after it
    queue.unshift(...conversations.map((batch) => ({ batch })));
    return { at, added: 0, topics: 0, aboutMe: 0, note: "deferred until the backup finishes" };
  }
  // Re-read after the await: the bot or the person may have written since,
  // and a thread may have turned confidential while the model answered.
  // From here to the journal rows there is no await, so no write interleaves.
  if (!upkeepEnabled(deps.bot(bot.id))) return off;
  const still = conversations.map((conversation) => allowed(conversation.threadId));
  const refused = refusal(conversations.filter((_, i) => !still[i]).map((conversation) => conversation.threadId));
  if (!still.some(Boolean)) return refused;
  // A thread turned confidential (or stopped feeding this bot's memory)
  // while the model read it beside others: the model may have filed its
  // facts under another conversation, so the whole answer goes and the
  // others are read again without it.
  if (!still.every(Boolean)) {
    for (const [i, conversation] of conversations.entries()) if (still[i]) queue.push({ batch: conversation });
    return refused;
  }
  // Keep a preference/fact only with an exact quote of what the person
  // said, and anchor tomorrow-type dates to today. Dream never invents
  // from chats; capture is where that gate belongs.
  const filed = attribute(parseCandidates(answer, today, captureItemLimit(conversations.length)), conversations, still).flatMap((item) => {
    const turns = conversations[item.at]!.turns;
    const checked = checkCapturedFact(item.candidate, turns, today);
    if (!checked) return [];
    return [{ ...item, candidate: checked, aboutMe: item.aboutMe && statedInConversation(checked, turns, true) }];
  });
  // The same answer is read a second way (lot 4): a fact that lands in the
  // person's records is kept there, the conversation as its source, and only
  // there; the rest goes to the bot's notes as before. One home per fact.
  // The filing question is asked now, after the checks above, with the
  // facts that survived, each under one key unique in this capture.
  keyFacts(filed);
  const asking: RecordAsk[] = recordFiling ? conversations.flatMap((conversation, i) => {
    const facts = filed.filter((item) => item.at === i).map((item) => item.candidate);
    const store = stores[i];
    return store && facts.length ? [{ conversation, store, facts }] : [];
  }) : [];
  const filings = asking.length ? await recordFiling!(asking) : new Map<string, string>();
  if (asking.length) {
    // the same checks as after the capture answer: a backup, the switch, a
    // thread that turned confidential while the filing question was out
    if (pause.on) {
      queue.unshift(...conversations.map((batch) => ({ batch })));
      return { at, added: 0, topics: 0, aboutMe: 0, note: "deferred until the backup finishes" };
    }
    if (!upkeepEnabled(deps.bot(bot.id))) return off;
    const again = conversations.map((conversation) => allowed(conversation.threadId));
    if (!again.every(Boolean)) {
      for (const [i, conversation] of conversations.entries()) if (again[i]) queue.push({ batch: conversation });
      return refusal(conversations.filter((_, i) => !again[i]).map((conversation) => conversation.threadId));
    }
  }
  // The person's records first: what the filing question placed, by each
  // fact's key, and the finished phone calls' promises. An error in the
  // records stops the filing, never the rest of the capture: its facts then
  // go to the bot's notes.
  let records = 0;
  const kept = new Set<Candidate>();
  // only the conversations whose records are open take a call's commitments
  const calls = takeCalls?.(conversations.filter((_, i) => stores[i])) ?? [];
  try {
    records = writing(bot.id, () => {
      let filedCount = 0;
      for (const [i, conversation] of conversations.entries()) {
        const answer = filings.get(conversation.threadId);
        const store = stores[i];
        if (answer === undefined || !store) continue;
        const items = filed.filter((item) => item.at === i).map((item) => item.candidate);
        filedCount += writeRecordFilings(store, items, parseRecordFilings(answer), conversation, today, bot, kept);
      }
      for (const call of calls) {
        const at = conversations.findIndex((conversation) => conversation.threadId === call.threadId);
        const store = at >= 0 ? stores[at] : null;
        if (store) filedCount += writeCallPromises(store, call.promises, today, bot);
      }
      return filedCount;
    });
  } catch (error) {
    kept.clear();
    log(`memory upkeep: the records were not written for ${bot.id}: ${(error as Error).message}`);
  }
  const notes = filed.filter((item) => !kept.has(item.candidate));
  // Keep expiring facts local so the expiry date remains enforceable.
  const retained = new Set<Candidate>();
  for (const [i, conversation] of conversations.entries()) {
    if (!notebook || !stores[i] || !allowed(conversation.threadId)) continue;
    const batch = notes.filter(item => item.at === i && !item.candidate.until);
    if (!batch.length) continue;
    if (await notebook.retain(bot.id, conversation.threadId, batch.map(item => item.candidate.text).join("\n"))) {
      for (const item of batch) retained.add(item.candidate);
    }
    if (pause.on || !upkeepEnabled(deps.bot(bot.id))) return off;
    if (!conversations.every(item => allowed(item.threadId))) return refusal(conversations.map(item => item.threadId));
  }
  const { added, topics, known } = writing(bot.id, () => {
    let added = retained.size;
    let topics = 0;
    let known = 0;
    conversations.forEach((conversation, i) => {
      const own = notes.filter((item) => item.at === i && !retained.has(item.candidate)).map((item) => item.candidate);
      if (!own.length) return;
      const result = fileCandidates(bot.id, conversation.threadId, own);
      added += result.added;
      topics += result.topics;
      known += result.known;
    });
    return { added, topics, known };
  });
  // Every parsed fact counts for About me, not only new ones: the bot may
  // already have noted it in its own memory, and About me is where every
  // other bot learns it. A fact the person's records keep is read from
  // there by every bot, so it is not copied into About me.
  const learned = notes.filter((item) => item.aboutMe).map((item) => item.candidate.text);
  const aboutMe = learned.length ? deps.addToAboutMe({ botId: bot.id, botName: bot.name }, learned) : 0;
  // whoever wrote MEMORY.md (the bot, the person or this capture), detail
  // that is not core moves to its topic now, not only at night
  const organized = await organize(bot.id);
  const report: CaptureReport = { at, added, topics, aboutMe, organized, known, ...(records ? { records } : {}) };
  record(bot.id, { lastCapture: report });
  if (added || topics || aboutMe || records) log(`memory upkeep: noticed ${added} fact(s) for MEMORY.md, ${topics} for topic files, ${aboutMe} for About me and ${records} for the records: ${bot.name} (${bot.id}) from ${conversations.map((conversation) => conversation.threadId).join(", ")}`);
  return report;
}

export async function runTidyPhase(host: MemoryPhaseHost, botId: string): Promise<TidyReport> {
  const { deps, now, log, pause, record, topicCursorOf, writing, organize, appendArchive, runDream, readRaw, askModel, upkeepEnabled, NO_TEXT_ENGINE, MIN_ENTRIES_FOR_CONTRADICTIONS, MAX_TOPIC_CHECKS, MODEL_TIMEOUT_MS } = host;
  const bot = deps.bot(botId);
  const at = now().getTime();
  const today = memoryDate(now());
  const stopped: TidyReport = { at, expired: 0, duplicates: 0, superseded: 0, deferred: 0, contradictionsChecked: false, note: "Memory upkeep is off or pause.on; no further changes were made." };
  if (pause.on || !upkeepEnabled(bot)) return stopped;
  ensureWorkspace(botId);
  const organized = await organize(botId);
  if (pause.on || !upkeepEnabled(deps.bot(botId))) return stopped;
  const first = readRaw(botId, "MEMORY.md") ?? "";
  const engine = deps.engine(botId);
  const candidates = contradictionCandidates(first, today);
  let contradictions: Contradiction[] = [];
  let contradictionsChecked = false;
  let note: string | undefined;
  if (!engine?.generateText) note = NO_TEXT_ENGINE;
  else if (candidates.length < MIN_ENTRIES_FOR_CONTRADICTIONS) note = `Contradictions are checked from ${MIN_ENTRIES_FOR_CONTRADICTIONS} notes on.`;
  else {
    const answer = await askModel(engine, contradictionPrompt(candidates));
    if (answer === null) note = "The contradiction check did not answer in time.";
    else {
      contradictions = parseContradictions(answer, candidates.length);
      contradictionsChecked = true;
    }
  }
  if (pause.on || !upkeepEnabled(deps.bot(botId))) return stopped;
  // Re-read after the await. If the notes changed meanwhile, the model's
  // line numbers no longer point at the same facts: keep only the
  // deterministic steps this time.
  const before = readRaw(botId, "MEMORY.md") ?? "";
  if (before !== first && contradictions.length) {
    contradictions = [];
    note = "The notes changed during the check; contradictions wait for the next tidy-up.";
  }
  const plan = planTidy(before, today, contradictions);
  if (planChanges(plan)) {
    const { text, archived } = applyTidy(before, plan, today);
    // The archive is written first: a line is never out of MEMORY.md
    // before it is in the archive, and the newest journal row — the one a
    // person undoes — is MEMORY.md, whose undo brings the line back.
    writing(botId, () => {
      if (archived.length) appendArchive(botId, archived);
      writeMemoryFile(botId, text);
    });
    recordMemoryChange(botId, { path: "MEMORY.md", actor: "upkeep", via: "tidy", before, after: readRaw(botId, "MEMORY.md") });
  }
  // Project topics also reconcile contradictory decisions; re-read after every model call.
  let topicExpired = 0;
  let topicDuplicates = 0;
  let topicSuperseded = 0;
  let topicDeferred = 0;
  let topicChecks = 0;
  let topicsDeferred = 0;
  let topicCursor = topicCursorOf(botId);
  const deadline = Date.now() + MODEL_TIMEOUT_MS;
  const topics = listMemoryTopics(botId).filter((topic) => topic.name !== ARCHIVE_TOPIC).sort((a, b) => a.name.localeCompare(b.name));
  const cursorAt = topics.findIndex((topic) => topic.name === topicCursor) + 1;
  for (const topic of [...topics.slice(cursorAt), ...topics.slice(0, cursorAt)]) {
    const path = `memory/${topic.name}`;
    const topicBefore = readRaw(botId, path);
    if (topicBefore === null) continue;
    const topicCandidates = contradictionCandidates(topicBefore, today);
    let topicContradictions: Contradiction[] = [];
    if (engine?.generateText && topicCandidates.length >= 2) {
      const remaining = deadline - Date.now();
      if (topicChecks >= MAX_TOPIC_CHECKS || remaining <= 0) topicsDeferred++;
      else {
        topicChecks++;
        topicCursor = topic.name;
        const answer = await askModel(engine, contradictionPrompt(topicCandidates), remaining);
        if (pause.on || !upkeepEnabled(deps.bot(botId))) return stopped;
        if (readRaw(botId, path) !== topicBefore) {
          topicsDeferred++;
          continue;
        }
        if (answer !== null) {
          topicContradictions = parseContradictions(answer, topicCandidates.length);
          contradictionsChecked = true;
          if (note?.startsWith("Contradictions are checked from")) note = undefined;
        } else topicsDeferred++;
      }
    }
    const topicPlan = planTidy(topicBefore, today, topicContradictions, 1);
    topicSuperseded += topicPlan.superseded.length;
    topicDeferred += topicPlan.deferred;
    if (!planChanges(topicPlan)) continue;
    const tidied = applyTidy(topicBefore, topicPlan, today);
    writing(botId, () => {
      if (tidied.archived.length) appendArchive(botId, tidied.archived);
      writeMemoryTopic(botId, topic.name, tidied.text);
    });
    recordMemoryChange(botId, { path, actor: "upkeep", via: "tidy", before: topicBefore, after: readRaw(botId, path) });
    topicExpired += topicPlan.expired.length;
    topicDuplicates += topicPlan.duplicates.length;
  }
  if (topicsDeferred) note = [note, `${topicsDeferred} topic checks deferred because of the budget, a timeout or concurrent edits.`].filter(Boolean).join(" ");
  let dream: DreamReport | undefined;
  try {
    const dreamed = runDream(botId);
    if (dreamed.promoted || dreamed.merged || dreamed.archived) dream = dreamed;
  } catch (error) {
    log(`memory upkeep: dream failed for ${bot?.name ?? botId}: ${(error as Error).message}`);
  }
  const report: TidyReport = {
    at,
    expired: plan.expired.length + topicExpired,
    duplicates: plan.duplicates.length + topicDuplicates,
    superseded: plan.superseded.length + topicSuperseded,
    deferred: plan.deferred + topicDeferred,
    ...(organized ? { organized } : {}),
    contradictionsChecked,
    topicChecks,
    topicsDeferred,
    ...(note ? { note } : {}),
    ...(dream ? { dream } : {}),
  };
  record(botId, { lastTidy: report, topicCursor });
  if (report.expired || report.duplicates || report.superseded || organized) log(`memory upkeep: tidied ${bot?.name ?? botId} — ${report.expired} expired, ${report.duplicates} duplicate(s), ${report.superseded} contradicted`);
  return report;
}

// ── the person's records (lot 4) ──────────────────────────────────────

/** One finished phone call carried with a capture call: what was committed,
 * filed in the records of the conversation that took it. */
export interface RecordCall {
  /** The conversation that took the call, matched by its thread. */
  threadId: string;
  /** The call's commitments, already cleaned. */
  promises: readonly CallPromise[];
}

/** One conversation whose facts the person's records may keep: the filing
 * question is asked with these facts, each under its key (`id`). */
export interface RecordAsk {
  conversation: CaptureBatch;
  /** The records this conversation fills: the ones the question lists. */
  store: PersonRecords;
  facts: readonly Candidate[];
}

/** Gives every fact of a capture one key, unique in it: the number the
 * capture answer gave it, or the next free one when it gave none or gave the
 * same to two facts. The filing answer names a fact by this key. */
function keyFacts(filed: { candidate: Candidate }[]): void {
  const used = new Set<number>();
  let spare = Math.max(0, ...filed.map((item) => item.candidate.id ?? 0)) + 1;
  for (const item of filed) {
    const id = item.candidate.id;
    if (id === undefined || used.has(id)) item.candidate = { ...item.candidate, id: spare++ };
    used.add(item.candidate.id!);
  }
}

/** The records this capture call may already know: every record of the
 * person, each as the names a fact could match. */
function knownRecords(store: PersonRecords): KnownRecord[] {
  return store.list().map((record) => ({ id: record.id, kind: record.kind, title: record.title, aliases: record.aliases }));
}

/** The text of a record file, read fresh: the person may have corrected it
 * while the model answered. */
function readRecordText(store: PersonRecords, id: string): string | null {
  return store.read(id)?.text ?? null;
}

/** Writes what the record filing call placed: each item as a dated line of
 * its record, the conversation as its source, one journal row for the whole
 * filing. A fact a record already holds in the same words is not written
 * twice. Returns how many facts were filed; `kept` gets every fact a record
 * now keeps, new or already there, so it is kept nowhere else. */
function writeRecordFilings(
  store: PersonRecords,
  items: readonly Candidate[],
  filings: readonly RawFiling[],
  conversation: CaptureBatch,
  today: string,
  bot: { id: string; name: string },
  kept: Set<Candidate>,
): number {
  const known = knownRecords(store);
  const texts = items.map((item) => item.text);
  const context = contextNames(texts.map((text) => [text]), known);
  /** The files of one filing act, each read once, each written once. */
  const files = new Map<string, { id: string; before: string | null; doc: RecordDoc | null }>();
  const fileOf = (id: string): { id: string; before: string | null; doc: RecordDoc | null } => {
    let file = files.get(id);
    if (!file) {
      const before = readRecordText(store, id);
      file = { id, before, doc: before === null ? null : parseRecord(before) };
      files.set(id, file);
    }
    return file;
  };
  const created = new Set<string>(store.recordIds());
  /** One free id for a record this filing creates, counted among them. */
  const newRecordId = (kind: RecordKind, title: string): string => {
    const dated = kind === "decision" || kind === "promise";
    const id = dated ? datedFreeId(kind, title, today, created) : plannedFreeId(kind, title, created);
    created.add(id);
    return id;
  };
  const changed = new Set<string>();
  let count = 0;
  for (const filing of filings) {
    // facts and records are paired by the fact's own key, which both
    // answers carry; a filing whose key matches no fact files nothing,
    // never by position
    const at = filing.id === undefined ? -1 : items.findIndex((item) => item.id === filing.id);
    if (at < 0) continue;
    const text = texts[at]!;
    const placement = resolveFiling({ candidate: items[at]!, filing }, { known, context, at });
    if (!placement) continue;
    let id = placement.id;
    let file: { id: string; before: string | null; doc: RecordDoc | null };
    if (id) {
      file = fileOf(id);
      // the person's own record is always there to fill, even before its
      // file exists: a fact about them is never a second "me" beside it
      if (file.doc === null && id === OWN_RECORD_ID) file.doc = emptyRecord("me", "Me");
      if (file.doc === null) continue;
    } else {
      // a new record: at most MAX_RECORDS_PER_CALL per filing
      if (created.size - store.recordIds().size >= MAX_RECORDS_PER_CALL) continue;
      const kind = placement.kind === "me" ? "person" : placement.kind;
      id = newRecordId(kind as RecordKind, placement.title);
      file = fileOf(id);
      file.doc = emptyRecord(placement.kind, placement.title);
      for (const alias of placement.aliases) if (!file.doc.header.aliases.includes(alias)) file.doc.header.aliases.push(alias);
    }
    // the person may have corrected the record while the model answered:
    // the file on disk decides, never what was read before
    const now = store.read(id);
    if (now) file.doc = parseRecord(now.text);
    const doc = file.doc!;
    // "may be the same as": a mark the person merges or ignores in one click
    if (placement.maybe && placement.maybe !== id) {
      const line = MAYBE_LINE(placement.maybe);
      if (!doc.header.extra.includes(line)) doc.header.extra.push(line);
    }
    // the record already holds the wording, live or struck: nothing to file,
    // not even a second source line (addFact would tie it back and revive it)
    const held = doc.facts.some((item) => item.kind === "fact" && factIdentity(item.text) === factIdentity(text));
    if (held) {
      kept.add(items[at]!);
      continue;
    }
    const from = { source: CONVERSATION_SOURCE_ID, item: conversation.threadId, read: today, sure: 0.7, quote: items[at]!.evidence ?? null };
    const result = addFact(doc, { date: today, source: CONVERSATION_SOURCE, text, from });
    if (result.changed) {
      changed.add(id);
      kept.add(items[at]!);
      if (result.added) count += 1;
    }
    // a promise's header says who owes what, to whom, for when
    if (doc.header.kind === "promise") {
      if (filing.owed && !doc.header.owes) doc.header.owes = filing.owed;
      if (filing.to && !doc.header.to) doc.header.to = filing.to;
      if (filing.due && !doc.header.due) doc.header.due = filing.due;
      if (!doc.header.state) doc.header.state = "open";
    }
    // a decision that stands in for another: the old one struck, both marked.
    // Read from this filing, the one keyed to this fact, never from another
    // filing that sits at the fact's place in the list.
    const old = decisionsReplaced(known, filing)[0]?.id;
    if (old && old !== id) {
      const previous = fileOf(old);
      const oldDoc = previous.doc;
      const held = oldDoc ? oldDoc.facts.filter((item): item is Extract<typeof item, { kind: "fact" }> => item.kind === "fact" && !item.struck) : [];
      // the decision's own line, when the conversation named no older decision
      const named = filing.replaces && oldDoc ? matchRecords([filing.replaces], [{ id: old, kind: "decision", title: oldDoc.header.title, aliases: [] }]).length > 0 : false;
      const fact = oldDoc && (filing.replaces === undefined || named) ? held[0] : held.find((item) => matchRecords([oldDoc!.header.title], [{ id: old, kind: "decision", title: item.text, aliases: [] }]).length > 0);
      if (previous.doc && fact && fact.kind === "fact" && fact.mark && !fact.replacedBy) {
        fact.struck = true;
        fact.replacedBy = result.mark || fact.mark;
        changed.add(old);
      }
    }
  }
  const rows = [...changed].map((rid) => {
    const file = files.get(rid)!;
    return { id: rid, text: serializeRecord(file.doc!) };
  });
  // machine: a fact filed from a conversation is the Memory's own writing,
  // never a change the person made by hand (record-store.ts)
  if (rows.length) store.apply(rows, { actor: "upkeep", via: "capture-records", machine: true, botId: bot.id, label: `${rows.length} record(s) from a conversation` });
  return count;
}

/** A phone call's commitments as open promises, one record each, one
 * journal row for all of them. A commitment the person's records already
 * hold (the same call as its source, the same words) is not written twice:
 * a call result delivered twice makes one promise. */
function writeCallPromises(store: PersonRecords, promises: readonly CallPromise[], today: string, bot: { id: string; name: string }): number {
  if (!promises.length) return 0;
  const known = knownRecords(store);
  const created = new Set<string>(store.recordIds());
  const held = heldCallPromises(store);
  const rows: Array<{ id: string; text: string }> = [];
  let count = 0;
  for (const promise of promises) {
    const same = `${promise.item}\n${factIdentity(promise.text)}`;
    if (held.has(same)) continue;
    held.add(same);
    const id = datedFreeId("promise", promise.text, today, created);
    created.add(id);
    const doc = emptyRecord("promise", promise.text);
    doc.header.owes = promise.owed;
    // the call's other side, when a record already knows them
    const people = promise.to ? matchRecords([promise.to], known.filter((record) => record.kind === "person" || record.kind === "company")) : [];
    if (people.length) {
      doc.header.to = people[0]!.title;
      doc.header.links = [people[0]!.id];
    }
    if (promise.due) doc.header.due = promise.due;
    doc.header.state = "open";
    const result = addFact(doc, {
      date: promise.date,
      source: CALL_SOURCE,
      text: promise.text,
      from: { source: CALL_SOURCE_ID, item: promise.item, read: promise.date, sure: 0.9, quote: promise.quote },
    });
    if (!result.added) continue;
    count += 1;
    rows.push({ id, text: serializeRecord(doc) });
  }
  if (rows.length) store.apply(rows, { actor: "upkeep", via: "call-promises", machine: true, botId: bot.id, label: `${rows.length} promise(s) from a phone call` });
  return count;
}

/** The commitments the person's promises already hold, each as its call
 * (the source item) and its words. */
function heldCallPromises(store: PersonRecords): Set<string> {
  const held = new Set<string>();
  for (const record of store.list("promise")) {
    const text = readRecordText(store, record.id);
    if (text === null) continue;
    const doc = parseRecord(text);
    // a source line carries its fact's mark
    const calls = new Map(doc.sources.flatMap((item) => (item.kind === "source" && item.source === CALL_SOURCE_ID && item.item ? [[item.mark, item.item] as const] : [])));
    for (const item of doc.facts) {
      const call = item.kind === "fact" ? calls.get(item.mark) : undefined;
      if (call && item.kind === "fact") held.add(`${call}\n${factIdentity(item.text)}`);
    }
  }
  return held;
}
