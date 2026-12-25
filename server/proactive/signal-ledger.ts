/** #4250 (S1): the signal ledger, the one store per person of what was
 * noticed and told (docs/proactive.md, "Signal ledger").
 *
 * One entry per (bot, key): `{key, kind, level, bot, firstAt, lastAt,
 * count, toldAt, channels, state, answer}`. The key is the one already used
 * by the writer: a waker event key, `engine-sign-in:<engine>`,
 * `owner-notice:<cause>`, `routine-problem:<routineId>`, a reach-me card or
 * notice id. It replaces the in-memory and per-feature "told once" memories
 * (the waker's event keys, the engine reconnect and owner notices, the reach
 * reminders and sent notices, the streak's told state), so a restart neither
 * wakes twice, rings twice nor starts a reminder clock over.
 *
 * On disk: one file per person under the ledger's folder, named by a hash of
 * the person (never their id in a file name), written whole and atomically on
 * the next tick after a change and at shutdown (`flush`).
 *
 * `tellPerson` (createTellPerson) is the one way a proactive item reaches
 * `notify`: it rings once per key and step, records what each channel
 * answered, and ends in one log line. A send that failed is not told. */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { SignalLevel } from "../../shared/signal-levels.ts";
import { writeFileAtomic } from "../atomic.ts";

export type SignalState = "open" | "told" | "answered" | "retired" | "expired";

/** What one channel answered. `ok` is false when that channel refused the send. */
export interface ChannelAnswer {
  channel: string;
  ok: boolean;
  /** How many sends in a row this channel refused (a refusal only; absent means one). */
  refusals?: number;
}

export const SIGNAL_STATES: readonly SignalState[] = ["open", "told", "answered", "retired", "expired"];
const LEVELS: readonly SignalLevel[] = ["fyi", "card", "urgent"];

export interface SignalEntry {
  key: string;
  /** What the entry is, for the readers (Today, metrics, learning). */
  kind: string;
  level: SignalLevel;
  /** The bot it belongs to; "" for a signal of the person alone (an engine). */
  bot: string;
  firstAt: number;
  lastAt: number;
  /** Times it was noted (an event offered, a notice heard, a card raised). */
  count: number;
  /** When it was last told to the person. */
  toldAt?: number;
  /** The channels it was told by. Only a channel that arrived is listed. */
  channels: string[];
  /** Channels a send was handed to, before the answer came back. */
  attempts?: string[];
  /** What each channel answered, including a refusal. */
  answers?: ChannelAnswer[];
  state: SignalState;
  answer?: string;
  /** S9: when the person answered it (the metrics' time to answer runs
   * from `firstAt`, the spell's start, to here). */
  answeredAt?: number;
  /** Reminder steps already told (the escalation ladder's clock). */
  reminded?: number;
  /** A short human label, never content (a card's title). */
  label?: string;
  /** Where the item lives (a card's conversation and request). */
  ref?: { threadId: string; requestId?: string };
  /** #4558: the card an entry is about, in the person's words: its
   * question and options (a person's "always" answer names them). */
  card?: SignalCardWords;
}

export interface SignalCardWords {
  question: string;
  options: string[];
}

export interface SignalNote {
  key: string;
  kind: string;
  level?: SignalLevel;
  bot?: string;
  label?: string;
  ref?: { threadId: string; requestId?: string };
  card?: SignalCardWords;
}

const CARD_QUESTION_MAX = 300;
const CARD_OPTION_MAX = 120;
const CARD_OPTIONS_MAX = 12;

function readAttempts(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const attempts = value.filter((channel): channel is string => typeof channel === "string" && channel.length > 0 && channel.length <= 40).slice(0, 10);
  return attempts.length ? attempts : undefined;
}

function readAnswers(value: unknown): ChannelAnswer[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const answers: ChannelAnswer[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { channel?: unknown; ok?: unknown };
    if (typeof raw.channel !== "string" || !raw.channel || raw.channel.length > 40 || typeof raw.ok !== "boolean") continue;
    const refusals = (raw as { refusals?: unknown }).refusals;
    answers.push({ channel: raw.channel, ok: raw.ok, ...(!raw.ok && Number.isInteger(refusals) && (refusals as number) > 1 ? { refusals: Math.min(refusals as number, 99) } : {}) });
    if (answers.length >= 10) break;
  }
  return answers.length ? answers : undefined;
}

function cardWords(value: unknown): SignalCardWords | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as { question?: unknown; options?: unknown };
  if (typeof raw.question !== "string" || !Array.isArray(raw.options)) return undefined;
  return {
    question: raw.question.slice(0, CARD_QUESTION_MAX),
    options: raw.options.filter((option): option is string => typeof option === "string").slice(0, CARD_OPTIONS_MAX).map((option) => option.slice(0, CARD_OPTION_MAX)),
  };
}

export interface SignalLedgerStorage {
  /** Account deletion: the person's whole store goes. */
  remove?(person: string): void;
  /** Every person's entries, or null when nothing was stored. */
  load(): Map<string, SignalEntry[]> | null;
  save(person: string, entries: readonly SignalEntry[]): void;
}

export interface SignalLedgerOptions {
  storage?: SignalLedgerStorage;
  now?: () => number;
  /** Entries kept per person and kind; the oldest (by lastAt) go first. */
  maxPerKind?: number;
  /** Schedules the coalesced write (tests run it at once). */
  schedule?: (fn: () => void) => void;
}

export const SIGNAL_LEDGER_MAX_PER_KIND = 2_000;

const id = (bot: string, key: string) => `${bot}\u0000${key}`;

export class SignalLedger {
  private readonly people = new Map<string, Map<string, SignalEntry>>();
  private readonly dirty = new Set<string>();
  private readonly storage: SignalLedgerStorage | undefined;
  private readonly now: () => number;
  private readonly maxPerKind: number;
  private readonly schedule: (fn: () => void) => void;
  private scheduled = false;

  constructor(options: SignalLedgerOptions = {}) {
    this.storage = options.storage;
    this.now = options.now ?? Date.now;
    this.maxPerKind = options.maxPerKind ?? SIGNAL_LEDGER_MAX_PER_KIND;
    this.schedule = options.schedule ?? ((fn) => {
      const handle = setTimeout(fn, 0);
      (handle as { unref?: () => void }).unref?.();
    });
    let stored: Map<string, SignalEntry[]> | null = null;
    try {
      stored = this.storage?.load() ?? null;
    } catch {
      stored = null;
    }
    for (const [person, entries] of stored ?? []) {
      const book = this.book(person);
      for (const entry of entries) {
        const clean = readEntry(entry);
        if (clean) book.set(id(clean.bot, clean.key), clean);
      }
    }
  }

  get(person: string, bot: string, key: string): SignalEntry | undefined {
    return this.people.get(norm(person))?.get(id(bot, key));
  }

  /** The entry for (bot, key) in any person's store (a bot's own notice). */
  find(bot: string, key: string): { person: string; entry: SignalEntry } | undefined {
    for (const [person, book] of this.people) {
      const entry = book.get(id(bot, key));
      if (entry) return { person, entry };
    }
    return undefined;
  }

  /** Every entry, or one person's, optionally of one kind. */
  entries(filter: { person?: string; kind?: string; bot?: string } = {}): Array<{ person: string; entry: SignalEntry }> {
    const out: Array<{ person: string; entry: SignalEntry }> = [];
    const people = filter.person !== undefined ? [[norm(filter.person), this.people.get(norm(filter.person))] as const] : [...this.people];
    for (const [person, book] of people) {
      if (!book) continue;
      for (const entry of book.values()) {
        if (filter.kind !== undefined && entry.kind !== filter.kind) continue;
        if (filter.bot !== undefined && entry.bot !== filter.bot) continue;
        out.push({ person, entry });
      }
    }
    return out;
  }

  /** Something happened: a new entry opens, a known one counts once more.
   * `fresh` says it was not in the ledger. */
  note(person: string, note: SignalNote): { entry: SignalEntry; fresh: boolean } {
    const book = this.book(person);
    const bot = note.bot ?? "";
    const at = this.now();
    const known = book.get(id(bot, note.key));
    if (known) {
      known.lastAt = at;
      known.count += 1;
      if (note.label) known.label = note.label.slice(0, 160);
      if (note.ref) known.ref = note.ref;
      const card = cardWords(note.card);
      if (card) known.card = card;
      this.changed(person, known.kind);
      return { entry: known, fresh: false };
    }
    const entry: SignalEntry = {
      key: note.key, kind: note.kind, level: note.level ?? "card", bot,
      firstAt: at, lastAt: at, count: 1, channels: [], state: "open",
      ...(note.label ? { label: note.label.slice(0, 160) } : {}),
      ...(note.ref ? { ref: note.ref } : {}),
      ...(cardWords(note.card) ? { card: cardWords(note.card)! } : {}),
    };
    book.set(id(bot, note.key), entry);
    this.changed(person, entry.kind);
    return { entry, fresh: true };
  }

  /** It was told to the person (by these channels). A retired, answered or
   * expired entry opens a new spell: told again, its reminders start over. */
  told(person: string, note: SignalNote, channels: readonly string[] = [], toldAt?: number): SignalEntry {
    const known = this.get(person, note.bot ?? "", note.key);
    const reopened = Boolean(known && known.state !== "open" && known.state !== "told");
    // An entry already opened for this spell (a send handed out) keeps its count.
    const entry = known?.state === "open" ? known : this.note(person, note).entry;
    const at = toldAt ?? this.now();
    if (reopened) {
      entry.firstAt = at;
      delete entry.reminded;
      delete entry.answer;
      delete entry.answeredAt;
    }
    entry.state = "told";
    entry.toldAt = at;
    entry.lastAt = at;
    if (note.level) entry.level = note.level;
    for (const channel of channels) if (!entry.channels.includes(channel)) entry.channels.push(channel);
    this.changed(person, entry.kind);
    return entry;
  }

  /** A send was handed to these channels. The entry stays open until one arrives. */
  handed(person: string, note: SignalNote, channels: readonly string[]): SignalEntry {
    const known = this.get(person, note.bot ?? "", note.key);
    const entry = known ?? this.note(person, note).entry;
    const attempts = entry.attempts ?? [];
    for (const channel of channels) {
      if (channel && !attempts.includes(channel)) attempts.push(channel);
    }
    entry.attempts = attempts.slice(0, 10);
    this.changed(person, entry.kind);
    return entry;
  }

  /** What each channel answered. This does not by itself mark the entry told. */
  recordAnswers(person: string, bot: string, key: string, answers: readonly ChannelAnswer[]): void {
    const entry = this.get(person, bot, key);
    if (!entry) return;
    const next = [...(entry.answers ?? [])];
    for (const answer of answers) {
      if (!answer.channel || typeof answer.ok !== "boolean") continue;
      const index = next.findIndex((item) => item.channel === answer.channel);
      const clean: ChannelAnswer = { channel: answer.channel.slice(0, 40), ok: answer.ok };
      // A refusal after a refusal is counted, so a channel tried once more is not tried forever.
      const before = index >= 0 ? next[index] : undefined;
      if (!clean.ok && before && !before.ok) clean.refusals = Math.min((before.refusals ?? 1) + 1, 99);
      if (index >= 0) next[index] = clean;
      else next.push(clean);
    }
    entry.answers = next.slice(0, 10);
    this.changed(person, entry.kind);
  }

  /** Whether (bot, key) is told and not settled since. */
  isTold(person: string, bot: string, key: string): boolean {
    return this.get(person, bot, key)?.state === "told";
  }

  /** A reminder step was told. */
  reminded(person: string, bot: string, key: string, step: number, channels: readonly string[] = []): void {
    const entry = this.get(person, bot, key);
    if (!entry) return;
    entry.reminded = Math.max(entry.reminded ?? 0, step);
    entry.toldAt = this.now();
    entry.lastAt = entry.toldAt;
    for (const channel of channels) if (!entry.channels.includes(channel)) entry.channels.push(channel);
    this.changed(person, entry.kind);
  }

  /** The item ended: answered, retired (its cause is gone) or expired. */
  settle(person: string, bot: string, key: string, state: Exclude<SignalState, "open" | "told">, answer?: string): boolean {
    const entry = this.get(person, bot, key);
    if (!entry || entry.state === state) return false;
    entry.state = state;
    entry.lastAt = this.now();
    if (state === "answered") entry.answeredAt = entry.lastAt;
    if (answer !== undefined) entry.answer = answer.slice(0, 200);
    this.changed(person, entry.kind);
    return true;
  }

  /** Settles every entry that matches (all people when none is named). */
  settleWhere(filter: { person?: string; kind?: string; bot?: string; key?: string; keyPrefix?: string }, state: Exclude<SignalState, "open" | "told">): number {
    let settled = 0;
    for (const { person, entry } of this.entries(filter)) {
      if (filter.key !== undefined && entry.key !== filter.key) continue;
      if (filter.keyPrefix !== undefined && !entry.key.startsWith(filter.keyPrefix)) continue;
      if (entry.state !== "open" && entry.state !== "told") continue;
      if (this.settle(person, entry.bot, entry.key, state)) settled += 1;
    }
    return settled;
  }

  /** The entry is gone, as if never seen (a dropped watch is offered again). */
  forget(person: string, bot: string, key: string): boolean {
    const book = this.people.get(norm(person));
    const entry = book?.get(id(bot, key));
    if (!book || !entry) return false;
    book.delete(id(bot, key));
    this.changed(person, entry.kind);
    return true;
  }

  /** Account deletion: every entry of this person, in memory and on disk. */
  forgetPerson(person: string): void {
    const key = norm(person);
    this.people.delete(key);
    this.dirty.delete(key);
    this.storage?.remove?.(key);
  }

  /** Writes every changed person's store now (shutdown, tests). */
  flush(): void {
    this.scheduled = false;
    if (!this.storage) {
      this.dirty.clear();
      return;
    }
    for (const person of this.dirty) {
      this.dirty.delete(person);
      try {
        this.storage.save(person, [...(this.people.get(person)?.values() ?? [])]);
      } catch (error) {
        console.warn(`signal ledger: a store could not be written (${error instanceof Error ? error.message : "error"})`);
      }
    }
  }

  private book(person: string): Map<string, SignalEntry> {
    const key = norm(person);
    let book = this.people.get(key);
    if (!book) {
      book = new Map();
      this.people.set(key, book);
    }
    return book;
  }

  private changed(person: string, kind: string): void {
    const key = norm(person);
    this.trim(key, kind);
    this.dirty.add(key);
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => this.flush());
  }

  /** Keeps at most maxPerKind entries of a kind per person: a flood of one
   * kind (mail events) never pushes out another (an owner notice). */
  private trim(person: string, kind: string): void {
    const book = this.people.get(person);
    if (!book) return;
    const ofKind = [...book.entries()].filter(([, entry]) => entry.kind === kind);
    if (ofKind.length <= this.maxPerKind) return;
    ofKind.sort((left, right) => left[1].lastAt - right[1].lastAt);
    for (const [key] of ofKind.slice(0, ofKind.length - this.maxPerKind)) book.delete(key);
  }
}

/** A person's id as the stores read it (trimmed, case kept: a principal id
 * is exact). */
function norm(person: string): string {
  return person.trim();
}

function readEntry(value: unknown): SignalEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.key !== "string" || !raw.key || raw.key.length > 600) return null;
  if (typeof raw.kind !== "string" || typeof raw.bot !== "string") return null;
  if (!Number.isFinite(raw.firstAt) || !Number.isFinite(raw.lastAt)) return null;
  const state = SIGNAL_STATES.includes(raw.state as SignalState) ? raw.state as SignalState : "open";
  const level = LEVELS.includes(raw.level as SignalLevel) ? raw.level as SignalLevel : "card";
  const ref = raw.ref && typeof raw.ref === "object" && typeof (raw.ref as { threadId?: unknown }).threadId === "string"
    ? { threadId: (raw.ref as { threadId: string }).threadId, ...(typeof (raw.ref as { requestId?: unknown }).requestId === "string" ? { requestId: (raw.ref as { requestId: string }).requestId } : {}) }
    : undefined;
  const attempts = readAttempts(raw.attempts);
  const answers = readAnswers(raw.answers);
  return {
    key: raw.key, kind: raw.kind, level, bot: raw.bot,
    firstAt: raw.firstAt as number, lastAt: raw.lastAt as number,
    count: Number.isFinite(raw.count) ? Math.max(1, raw.count as number) : 1,
    ...(Number.isFinite(raw.toldAt) ? { toldAt: raw.toldAt as number } : {}),
    channels: Array.isArray(raw.channels) ? raw.channels.filter((channel): channel is string => typeof channel === "string").slice(0, 10) : [],
    ...(attempts ? { attempts } : {}),
    ...(answers ? { answers } : {}),
    state,
    ...(typeof raw.answer === "string" ? { answer: raw.answer } : {}),
    ...(Number.isFinite(raw.answeredAt) ? { answeredAt: raw.answeredAt as number } : {}),
    ...(Number.isFinite(raw.reminded) ? { reminded: raw.reminded as number } : {}),
    ...(typeof raw.label === "string" ? { label: raw.label } : {}),
    ...(ref ? { ref } : {}),
    ...(cardWords(raw.card) ? { card: cardWords(raw.card)! } : {}),
  };
}

/** The file name of a person's store: a hash, never their id. */
export function signalLedgerFileName(person: string): string {
  return `${createHash("sha256").update(norm(person)).digest("hex").slice(0, 32)}.json`;
}

/** One JSON file per person under `dir` (mode 0600). */
export function signalLedgerDirStorage(dir: string): SignalLedgerStorage {
  return {
    load() {
      let names: string[];
      try {
        names = readdirSync(dir).filter((name) => /^[0-9a-f]{32}\.json$/.test(name));
      } catch {
        return null;
      }
      const people = new Map<string, SignalEntry[]>();
      for (const name of names) {
        try {
          const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as { person?: unknown; entries?: unknown };
          if (typeof parsed.person !== "string" || !Array.isArray(parsed.entries)) continue;
          people.set(parsed.person, parsed.entries as SignalEntry[]);
        } catch {
          // one unreadable store never hides the others
        }
      }
      return people;
    },
    save(person, entries) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileAtomic(join(dir, signalLedgerFileName(person)), JSON.stringify({ version: 1, person, entries }), { mode: 0o600, durable: false });
    },
    remove(person) {
      rmSync(join(dir, signalLedgerFileName(person)), { force: true });
    },
  };
}

/** A proactive item the person is told about. */
export interface TellItem<N> {
  key: string;
  kind: string;
  level?: SignalLevel;
  bot?: string;
  label?: string;
  ref?: { threadId: string; requestId?: string };
  /** 0 (or absent): the item itself; 1, 2...: its reminder steps. Each
   * step rings once. */
  step?: number;
  /** What `notify` gets. */
  notification: N;
}

export interface TellPersonDeps<N> {
  ledger: SignalLedger;
  /** The one notify of the server (and its access variant). A list is what
   * each channel answered. Nothing means the app itself accepted it. */
  notify(notification: N, item: TellItem<N>): void | readonly ChannelAnswer[];
  log?(line: string): void;
}

export type TellVerdict = "told" | "already_told" | "not_told";

/** A text and a WhatsApp message are never handed twice. A push may be tried once more. */
function retryPushOnly(answers: readonly ChannelAnswer[]): boolean {
  const pushFails = answers.filter((answer) => answer.channel === "push" && !answer.ok);
  const money = answers.some((answer) => answer.channel === "sms" || answer.channel === "whatsapp");
  return !money && pushFails.length === 1 && (pushFails[0]!.refusals ?? 1) < 2 && answers.every((answer) => answer.channel === "push");
}

/** #4250: the one way a proactive item reaches `notify`. Rings once per key
 * and step (a restart included: the ledger is on disk) and ends in one log
 * line. #4528: what each channel answered is stored, and a failed send is
 * not told, so the ladder does not treat it as delivered. */
export function createTellPerson<N>(deps: TellPersonDeps<N>): (person: string, item: TellItem<N>) => TellVerdict {
  const log = deps.log ?? ((line: string) => console.info(line));
  return (person, item) => {
    const bot = item.bot ?? "";
    const step = item.step ?? 0;
    const known = deps.ledger.get(person, bot, item.key);
    const already = known?.state === "told" && (step === 0 || (known.reminded ?? 0) >= step);
    const where = `kind=${item.kind} key=${item.key}${bot ? ` bot=${bot}` : ""} level=${item.level ?? known?.level ?? "card"}${step ? ` step=${step}` : ""}`;
    if (already) {
      log(`[signal] ${where} verdict=already_told`);
      return "already_told";
    }
    if (known?.answers?.length && !known.answers.some((answer) => answer.ok) && !retryPushOnly(known.answers)) {
      log(`[signal] ${where} verdict=not_told`);
      return "not_told";
    }
    const note: SignalNote = { key: item.key, kind: item.kind, bot, ...(item.level ? { level: item.level } : {}), ...(item.label ? { label: item.label } : {}), ...(item.ref ? { ref: item.ref } : {}) };
    let answers: void | readonly ChannelAnswer[];
    try {
      answers = deps.notify(item.notification, item);
    } catch {
      log(`[signal] ${where} verdict=not_told`);
      return "not_told";
    }
    const delivered = Array.isArray(answers) ? recordChannelAnswers(deps.ledger, person, bot, step, item.key, note, answers) : recordNotify(deps.ledger, person, bot, step, item.key, note);
    log(`[signal] ${where} verdict=${delivered ? "told" : "not_told"}`);
    return delivered ? "told" : "not_told";
  };
}

/** The in-app notify returned no channel list: the app itself is the channel. */
function recordNotify(ledger: SignalLedger, person: string, bot: string, step: number, key: string, note: SignalNote): boolean {
  if (step === 0) ledger.told(person, note, ["notify"]);
  else {
    if (!ledger.get(person, bot, key)) ledger.told(person, note, ["notify"]);
    ledger.reminded(person, bot, key, step, ["notify"]);
  }
  return true;
}

/** Store every answer. Told only when at least one channel arrived. */
function recordChannelAnswers(ledger: SignalLedger, person: string, bot: string, step: number, key: string, note: SignalNote, answers: readonly ChannelAnswer[]): boolean {
  const list = answers.filter((answer) => answer.channel && typeof answer.ok === "boolean").slice(0, 10);
  ledger.handed(person, note, list.map((answer) => answer.channel));
  ledger.recordAnswers(person, bot, key, list);
  const arrived = list.filter((answer) => answer.ok).map((answer) => answer.channel);
  if (!arrived.length) return false;
  if (step === 0 || ledger.get(person, bot, key)?.state !== "told") ledger.told(person, note, arrived);
  if (step > 0) ledger.reminded(person, bot, key, step, arrived);
  return true;
}

/** #4250 (S2): the item's level on the notification it rings with, so the
 * one attention policy reads the writer's level, not one derived from the
 * kind. A frame the bot marked FYI stays FYI. */
export function withItemLevel<T extends { level?: unknown } | null | undefined>(note: T, level: SignalLevel | undefined): T {
  if (!note || !level || note.level === "fyi") return note;
  return { ...note, level };
}

/** #4250: the keys the server tells its proactive items under. Each names
 * the one occurrence the person is told about, so the next occurrence (a new
 * away period, a new message, another conversation) rings again. */
export const signalKeys = {
  /** A run's failure or block: once per run and status. */
  runProblem: (runId: string, status: string) => `run-problem:${runId}:${status}`,
  /** Runs skipped while the person was away: once per away period (its
   * first skipped occurrence). */
  awaySkips: (routineId: string, skips: { firstAt: number }) => `away-skips:${routineId}:${skips.firstAt}`,
  /** A run's own attention card ("needs you" on its row): once per run and
   * card. */
  runNeedsYou: (runId: string, cardId: string) => `needs-you:run:${runId}:${cardId}`,
  /** A routine paused (its person signed out, or no longer allowed): once
   * per pause, the next pause rings again. */
  routineSuspended: (routineId: string, suspension: { reason: string; at: number }) => `routine-suspended:${routineId}:${suspension.reason}:${suspension.at}`,
  /** A daily suggestion card: once per proposal. */
  proposal: (proposalId: string) => `proposal:${proposalId}`,
  /** A question or a "needs you" card: once per bot message it is about. */
  needsYou: (source: { threadId: string; messageId: string }) => `needs-you:${source.threadId}:${source.messageId}`,
  /** A keyed card told in one of several conversations under one person
   * (the administrators' homes of a server engine): once per conversation. */
  inHome: (key: string, threadId: string) => `${key}@${threadId}`,
} as const;

/** #4250: settles a keyed card's entries, the one told under the key itself
 * and those told per conversation (signalKeys.inHome). */
export function settleKeyed(ledger: SignalLedger, filter: { kind: string; key: string }, state: Exclude<SignalState, "open" | "told">): number {
  return ledger.settleWhere(filter, state) + ledger.settleWhere({ kind: filter.kind, keyPrefix: `${filter.key}@` }, state);
}

/** #4250 (S9): how a card or an attention row ended, for the signal
 * ledger. `answered` only for the person's own act: a choice, a skip, a
 * "handled". `expired`: it waited past its delay unanswered. `retired`: the
 * server or the bot closed it without the person (a stalled turn, an
 * interrupt, a restart, a newer proposal, an automatic apply, a card put
 * away), which is neither answered nor ignored. */
export type CardSignalState = "answered" | "expired" | "retired";

export interface CardSignalEnding {
  state: CardSignalState;
  requestId?: string;
  bot?: string;
  /** A keyed card's key (signalKeys keys of keyed and fix cards). */
  askKey?: string;
  /** An attention row: the bot message it was read from. */
  source?: { threadId: string; messageId: string };
}

/** #4250 (S9): how a message's card or attention ended; null while it
 * waits (or for a message with neither). */
export function cardSignalEnding(message: unknown): CardSignalEnding | null {
  if (!message || typeof message !== "object") return null;
  const row = message as {
    from?: { botId?: unknown };
    card?: { requestId?: unknown; askKey?: unknown; answered?: unknown; dismissed?: unknown; expired?: unknown; skipped?: unknown; autoApplied?: unknown };
    attention?: { botId?: unknown; threadId?: unknown; sourceMessageId?: unknown; handledAt?: unknown; closed?: unknown };
  };
  const bot = typeof row.from?.botId === "string" && row.from.botId ? row.from.botId : undefined;
  const card = row.card;
  if (card) {
    const answered = typeof card.answered === "string" ? card.answered : card.answered === true ? "yes" : "";
    // the person skipped it (#3471): their own act
    const state: CardSignalState | null = card.skipped === true ? "answered"
      : answered === "unavailable" || card.autoApplied === true ? "retired"
      // a verdict on a card closed as stale (a restart, a newer proposal) is the server's
      : answered ? (card.expired === true ? "retired" : "answered")
      : card.expired === true ? "expired"
      // closed with no choice: put away (an automatic apply, a passive card)
      : card.dismissed === true ? "retired"
      : null;
    if (!state) return null;
    return {
      state,
      ...(typeof card.requestId === "string" && card.requestId ? { requestId: card.requestId } : {}),
      ...(bot ? { bot } : {}),
      ...(typeof card.askKey === "string" && card.askKey ? { askKey: card.askKey } : {}),
    };
  }
  const attention = row.attention;
  if (!attention || !Number.isFinite(attention.handledAt)) return null;
  const state: CardSignalState = attention.closed === "expired" ? "expired" : "answered";
  const attentionBot = typeof attention.botId === "string" && attention.botId ? attention.botId : bot;
  return {
    state,
    ...(attentionBot ? { bot: attentionBot } : {}),
    ...(typeof attention.threadId === "string" && typeof attention.sourceMessageId === "string" ? { source: { threadId: attention.threadId, messageId: attention.sourceMessageId } } : {}),
  };
}

/** #4250 (S9): a card ended (the message `messageId` of `threadId`, its
 * request `requestId` for an approval): the person answered it, it expired
 * unanswered, or it was closed without them (retired). The items told
 * about it end the same way, and an answer ends their time to answer. An
 * item is about the card when it points at it (its `ref`), when it is the
 * card's own "needs you" signal (signalKeys.needsYou of the message or of
 * the attention row's source, signalKeys.runNeedsYou for a run's card), or
 * when it is the keyed card's own entry (its `askKey`, or that key told per
 * conversation, signalKeys.inHome). Only the card's bot's entries are
 * read. Returns how many were settled. */
export function settleCardSignals(
  ledger: SignalLedger,
  card: { person?: string; bot?: string; threadId: string; messageId: string; requestId?: string; askKey?: string; source?: { threadId: string; messageId: string } },
  state: CardSignalState,
  answer?: string,
): number {
  const own = new Set([signalKeys.needsYou(card), ...(card.source ? [signalKeys.needsYou(card.source)] : [])]);
  if (card.askKey) {
    own.add(card.askKey);
    own.add(signalKeys.inHome(card.askKey, card.threadId));
  }
  const runCard = `:${card.messageId}`;
  let settled = 0;
  for (const { person, entry } of ledger.entries({ ...(card.person !== undefined ? { person: card.person } : {}), ...(card.bot !== undefined ? { bot: card.bot } : {}) })) {
    if (entry.state !== "open" && entry.state !== "told") continue;
    const ref = entry.ref;
    const points = ref?.threadId === card.threadId && ref.requestId !== undefined && (ref.requestId === card.messageId || ref.requestId === card.requestId);
    const isOwn = own.has(entry.key) || (entry.key.startsWith("needs-you:run:") && entry.key.endsWith(runCard));
    if (!points && !isOwn) continue;
    if (ledger.settle(person, entry.bot, entry.key, state, state === "answered" ? answer : undefined)) settled += 1;
  }
  return settled;
}
