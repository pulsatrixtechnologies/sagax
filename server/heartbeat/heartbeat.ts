// Per-bot heartbeat (#2692): HEARTBEAT.md at the root of a bot's workspace is
// a checklist the person and the bot both edit. Every beat, the deterministic
// probes run first (a page, a file, a process, a time of day: the same probes
// as wait_until, server/waits/wait-probes.ts). The model is woken only when a
// probe finds a gap, and the run lands in the bot's main chat (unified chat,
// never a separate thread). An empty checklist does nothing. Notes (lines no
// probe understands) never wake the model on their own: with only notes, a
// beat costs nothing; in a mixed list they ride along as context when a probe
// finds a gap (#2820).
//
// #4250 (S5 `one-probe-engine`, step b): the lines are the pre-check of a
// routine. A bot whose checklist has a line to check has one routine
// « Checklist » (code check `heartbeat`, its interval the `every:` line), listed,
// paused and edited like any routine; the routine scheduler beats, there is
// no heartbeat timer any more. The check runs the probes and starts the run
// only on a new gap, with the gaps and the notes as the run's data.

import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import type { RoutinePrecheckVerdict } from "../routines/routine-precheck.ts";
import type { RoutineRunProactive } from "../routines/routine-run-types.ts";
import type { Routine, RoutineInput } from "../routines/routines.ts";
import { DATA_DIR } from "../config.ts";
import { noteAtRestWrite, readAtRestTextSync } from "../encryption/content-at-rest.ts";
import type { MemoryWritten } from "../memory/memory-journal.ts";
import { workingFor } from "../messages/work-source.ts";
import {
  expandHome,
  fetchPageText,
  fileChanged,
  fileStamp,
  listProcesses,
  readProbe,
  type FileStamp,
  type ProbeReaders,
  type ProcessEntry,
} from "../waits/wait-probes.ts";

export const HEARTBEAT_PATH = "HEARTBEAT.md";
export const HEARTBEAT_DEFAULT_EVERY_MS = 30 * 60_000;
export const HEARTBEAT_MIN_EVERY_MS = 5 * 60_000;
export const HEARTBEAT_MAX_EVERY_MS = 24 * 60 * 60_000;
/** A checklist past this many lines is cut: a beat stays cheap. */
export const HEARTBEAT_MAX_ITEMS = 40;
/** The removed lines a confined turn had written that are remembered, the newest. */
const HEARTBEAT_REMOVED_KEPT = 200;

export type HeartbeatProbe =
  | { kind: "page"; url: string; text: string; want: "contains" | "missing" }
  | { kind: "file"; path: string; want: "exists" | "missing" | "changed" }
  | { kind: "process"; name: string; want: "running" | "gone" }
  | { kind: "at"; hour: number; minute: number; task: string };

export interface HeartbeatItem {
  /** The line as written, trimmed: the key the state remembers. */
  line: string;
  probe: HeartbeatProbe;
}

export interface HeartbeatChecklist {
  everyMs: number;
  items: HeartbeatItem[];
  /** Lines no probe understands: context for the model, never probed. */
  notes: string[];
}

const QUOTED = String.raw`"([^"]+)"|'([^']+)'|“([^”]+)”`;
const PAGE = new RegExp(String.raw`^page\s+(\S+)\s+(contains|missing)\s+(?:${QUOTED})\s*$`, "i");
const FILE = /^file\s+(.+?)\s+(exists|missing|changed)\s*$/i;
const PROCESS = /^process\s+(.+?)\s+(running|gone)\s*$/i;
const AT = /^at\s+([01]?\d|2[0-3])[:h]([0-5]\d)\s+(.+)$/i;
const BULLET = /^(?:[-*+]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?(.*)$/;
const EVERY = /^every\s*:?\s*(\d+)\s*(m|min|minutes?|h|hours?)\s*$/i;

function parseItem(body: string): HeartbeatProbe | null {
  const page = PAGE.exec(body);
  if (page) {
    const text = page[3] ?? page[4] ?? page[5] ?? "";
    if (/^https?:\/\//i.test(page[1]) && text.trim()) {
      return { kind: "page", url: page[1], text: text.trim(), want: page[2].toLowerCase() as "contains" | "missing" };
    }
    return null;
  }
  const file = FILE.exec(body);
  if (file) return { kind: "file", path: unquote(file[1]), want: file[2].toLowerCase() as "exists" | "missing" | "changed" };
  const proc = PROCESS.exec(body);
  if (proc) return { kind: "process", name: unquote(proc[1]), want: proc[2].toLowerCase() as "running" | "gone" };
  const at = AT.exec(body);
  if (at) return { kind: "at", hour: Number(at[1]), minute: Number(at[2]), task: at[3].trim() };
  return null;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return /^(["'`]).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
}

/** Pure: HEARTBEAT.md as text to a checklist. Headings, blank lines, HTML
 * comments and checked boxes (`- [x]`) are skipped. */
export function parseHeartbeat(text: string): HeartbeatChecklist {
  const items: HeartbeatItem[] = [];
  const notes: string[] = [];
  let everyMs = HEARTBEAT_DEFAULT_EVERY_MS;
  const stripped = text.replace(/<!--[\s\S]*?-->/g, "");
  for (const raw of stripped.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(">")) continue;
    const every = EVERY.exec(line.replace(/^[-*]\s+/, ""));
    if (every) {
      const amount = Number(every[1]);
      const ms = amount * (every[2].toLowerCase().startsWith("h") ? 3_600_000 : 60_000);
      everyMs = Math.min(HEARTBEAT_MAX_EVERY_MS, Math.max(HEARTBEAT_MIN_EVERY_MS, ms));
      continue;
    }
    const bullet = BULLET.exec(line);
    if (!bullet) continue;
    if (bullet[1] === "x" || bullet[1] === "X") continue;
    const body = bullet[2].trim();
    if (!body) continue;
    if (items.length + notes.length >= HEARTBEAT_MAX_ITEMS) break;
    const probe = parseItem(body);
    if (probe) items.push({ line: body, probe });
    else notes.push(body);
  }
  return { everyMs, items, notes };
}

export function heartbeatEmpty(list: HeartbeatChecklist): boolean {
  return list.items.length === 0 && list.notes.length === 0;
}

export interface HeartbeatBotState {
  lastBeatAt: number;
  /** Lines whose probe was in gap at the last beat: a gap wakes the model once, on its way in. */
  gaps: string[];
  stamps: Record<string, FileStamp | null>;
  /** `at` lines: the local day (YYYY-MM-DD) each was last handed to the model. */
  atDone: Record<string, string>;
}

/** The readers of the one probe reader (wait-probes.ts `ProbeReaders`). */
export type HeartbeatProbes = ProbeReaders;

export interface HeartbeatGap {
  line: string;
  detail: string;
}

function localDay(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Runs every probe once and says which lines are in gap now, which gaps are
 * new since the last beat (only those wake the model) and the next state. */
export async function evaluateHeartbeat(
  list: HeartbeatChecklist,
  previous: HeartbeatBotState | undefined,
  probes: HeartbeatProbes,
  now: number,
): Promise<{ fresh: HeartbeatGap[]; state: HeartbeatBotState }> {
  const before = previous ?? { lastBeatAt: 0, gaps: [], stamps: {}, atDone: {} };
  const state: HeartbeatBotState = { lastBeatAt: now, gaps: [], stamps: {}, atDone: {} };
  const fresh: HeartbeatGap[] = [];
  // one reader for every line (wait-probes.ts readProbe), the program list read once a beat
  let processes: Promise<ProcessEntry[]> | undefined;
  const readers: HeartbeatProbes = { ...probes, processes: () => (processes ??= probes.processes()) };
  const today = localDay(new Date(now));
  for (const { line, probe } of list.items) {
    let gap: string | null = null;
    let event = false;
    switch (probe.kind) {
      case "page": {
        const read = await readProbe({ kind: "page", url: probe.url, text: probe.text }, readers);
        if (read.kind !== "page") break;
        if (!read.ok) gap = `${probe.url} did not answer (${read.page.error || "unreachable"})`;
        else if (probe.want === "contains" && !read.says) gap = `${probe.url} no longer says "${probe.text}"`;
        else if (probe.want === "missing" && read.says) gap = `${probe.url} now says "${probe.text}"`;
        break;
      }
      case "file": {
        const read = await readProbe({ kind: "file", path: probe.path }, readers);
        const stamp = read.kind === "file" ? read.stamp : null;
        if (probe.want === "exists" && !stamp) gap = `${probe.path} is missing`;
        else if (probe.want === "missing" && stamp) gap = `${probe.path} exists`;
        else if (probe.want === "changed") {
          state.stamps[line] = stamp;
          event = true;
          if (line in before.stamps && fileChanged(before.stamps[line] ?? null, stamp)) gap = `${probe.path} changed`;
        }
        break;
      }
      case "process": {
        const read = await readProbe({ kind: "process", name: probe.name }, readers);
        if (read.kind !== "process" || !read.listed) gap = "the process list could not be read";
        else if (probe.want === "running" && !read.running) gap = `${probe.name} is not running`;
        else if (probe.want === "gone" && read.running) gap = `${probe.name} is still running`;
        break;
      }
      case "at": {
        event = true;
        const due = new Date(now);
        due.setHours(probe.hour, probe.minute, 0, 0);
        const done = before.atDone[line];
        if (done) state.atDone[line] = done;
        if (now >= due.getTime() && done !== today) {
          gap = `it is past ${String(probe.hour).padStart(2, "0")}:${String(probe.minute).padStart(2, "0")}: ${probe.task}`;
          state.atDone[line] = today;
        }
        break;
      }
    }
    if (!gap) continue;
    if (event) {
      fresh.push({ line, detail: gap });
      continue;
    }
    state.gaps.push(line);
    if (!before.gaps.includes(line)) fresh.push({ line, detail: gap });
  }
  return { fresh, state };
}

/** Every line of the file that does something or would once a box, a comment or the lines before it change, as the
 * checklist reads it: what `written` remembers a line by. */
function writtenLines(text: string): Set<string> {
  const lines = [text, text.replace(/<!--[\s\S]*?-->/g, "")].flatMap((one) => one.split(/\r?\n/));
  return new Set(lines.map((line) => BULLET.exec(line.trim())?.[2].trim() ?? "").filter(Boolean));
}

/** `state` with what was known of the lines it did not check. */
function withOthers(state: HeartbeatBotState, known: HeartbeatBotState | undefined, others: readonly HeartbeatItem[]): HeartbeatBotState {
  if (!known) return state;
  const lines = new Set(others.map((item) => item.line));
  const kept = <T>(row: Record<string, T>) => Object.fromEntries(Object.entries(row).filter(([line]) => lines.has(line)));
  return { ...state, gaps: [...known.gaps.filter((line) => lines.has(line)), ...state.gaps], stamps: { ...kept(known.stamps), ...state.stamps }, atDone: { ...kept(known.atDone), ...state.atDone } };
}

/** The gaps and the notes, as the data the routine's run reads. */
export function heartbeatNote(fresh: readonly HeartbeatGap[], notes: readonly string[]): string {
  const lines = [
    `Your ${HEARTBEAT_PATH} checklist found ${fresh.length === 1 ? "a gap" : `${fresh.length} gaps`}:`,
    ...fresh.map((gap) => `- ${gap.detail} (checklist: ${gap.line})`),
  ];
  if (notes.length) lines.push("", "Notes from the checklist:", ...notes.map((note) => `- ${note}`));
  return lines.join("\n");
}

/** What the bot reads after it wrote the checklist, while it holds lines a confined turn wrote. */
export const HEARTBEAT_CONFINED_NOTE = "The lines a turn that came from an email, a phone message or a trigger added run without saved secrets, shell or hand-off. Tell the person, and that a line they write themselves in the file runs as usual.";

/** What the bot reads after a write, while the checklist holds lines someone other than its owner had it add. */
export const HEARTBEAT_OTHERS_NOTE = "This checklist runs as this bot's owner, so the lines someone else had you add are kept but not checked, until the owner writes them. Tell the person, and offer them a routine of their own instead (propose_routine): it runs as them.";

/** #4250: the routines' code check that beats a bot's checklist. */
export const HEARTBEAT_CHECK = "heartbeat" as const;

export type HeartbeatLanguage = "fr" | "en";

export function heartbeatRoutineName(language: HeartbeatLanguage): string {
  return language === "fr" ? "Liste de contrôle" : "Checklist";
}

/** The routine's instructions; the gaps reach the run as its data. */
export function heartbeatRoutinePrompt(): string {
  return `[Heartbeat] Your ${HEARTBEAT_PATH} checklist found a gap (what it found is below). Handle what you can now and tell the person in this chat what you did or what they need to do. Keep it short. You can edit ${HEARTBEAT_PATH} with docs_update when an item is done or no longer needed.`;
}

/** #4250 (S5): the wake identity a checklist run carries (its run's
 * `proactive`): the topic "heartbeat" (routine-run-card.ts wakeTopicOf), so
 * the thumbs and « never » on its card still reach the checklist (#2694);
 * its report posts, as the heartbeat's run in the main chat did. */
export const HEARTBEAT_WAKE: RoutineRunProactive = { mode: "proactive", hops: 0, sources: [HEARTBEAT_CHECK], alwaysReport: true };

export function isHeartbeatRoutine(routine: Pick<Routine, "precheck">): boolean {
  const precheck = routine.precheck as { kind?: string; check?: string } | undefined;
  return precheck?.kind === "code" && precheck.check === HEARTBEAT_CHECK;
}

function heartbeatSchedule(everyMs: number, now: number): { type: "interval"; everyMinutes: number; anchorAt: number } {
  return { type: "interval", everyMinutes: Math.min(1_440, Math.max(5, Math.round(everyMs / 60_000))), anchorAt: now };
}

/** What the checklist routines need of the routine manager. */
export interface HeartbeatRoutineManager {
  list(): readonly Routine[];
  create(input: RoutineInput, runAs?: string): Routine;
  update(id: string, patch: Partial<RoutineInput>): Routine | null;
}

export interface HeartbeatDeps {
  /** Bots that can beat: visible, with a main chat. */
  bots(): Array<{ id: string; name: string }>;
  /** HEARTBEAT.md as text, "" when the bot has none. */
  read(botId: string): string;
  routines(): HeartbeatRoutineManager | null;
  /** The person the routine runs as (an organization server), if any. */
  runAs?(botId: string): string | undefined;
  language?(botId: string): HeartbeatLanguage;
  /** #2694: the person said "never" to heartbeat wakes, or voted them down
   * past the mute line. #4250: that is the checklist routine's pause (one
   * switch): read once, it pauses the routine and is cleared. */
  muted?(botId: string): boolean;
  /** Set or clear that mute. */
  setMuted?(botId: string, muted: boolean): void;
  /** Whether a turn that may have written the file was confined (botmailConfined.setOff). One is enough. */
  writtenConfined?(threadId: string): boolean;
  /** Whether a turn that may have written the file worked for someone other than the bot's owner, or for nobody known
   * (server/people/turn-person.ts). The checklist runs with the owner's rights. One is enough. */
  writtenForOther?(botId: string, threadId: string): boolean;
  /** What a turn under way may have written in the file is told to `written` now (settleOpenTurnFile). */
  settle?(botId: string): void;
  probes?: Partial<HeartbeatProbes>;
  file?: string;
  now?: () => number;
}

/** How often the checklists are read again for a routine to make or move
 * (an edit outside the journal, by a shell in the bot's folder). */
export const HEARTBEAT_SYNC_MS = 60 * 60_000;

export class HeartbeatManager {
  private readonly deps: HeartbeatDeps;
  private readonly file: string;
  private readonly now: () => number;
  private readonly probes: HeartbeatProbes;
  private state: Record<string, HeartbeatBotState> = {};
  /** The lines a confined turn wrote, by bot, the ones since removed included (a revert puts them back): what one of
   * them starts is confined (server/index-leaves/botmailConfined.ts). A line stops being one when the person or an
   * ordinary turn writes it again. */
  private confined: Record<string, string[]> = {};
  /** The lines a turn for someone other than the bot's owner wrote, kept the same way: they start nothing. */
  private others: Record<string, string[]> = {};
  private syncedAt = Number.NEGATIVE_INFINITY;

  constructor(deps: HeartbeatDeps) {
    this.deps = deps;
    this.file = deps.file ?? join(DATA_DIR, "heartbeat.json");
    this.now = deps.now ?? Date.now;
    this.probes = {
      page: (url) => fetchPageText(url),
      stamp: (path) => fileStamp(expandHome(path, homedir())),
      processes: () => listProcesses(),
      ...deps.probes,
    };
    try {
      let raw: string;
      try {
        raw = readAtRestTextSync(this.file);
      } catch {
        raw = readFileSync(this.file, "utf8");
      }
      const parsed = JSON.parse(raw) as { version?: number; bots?: Record<string, HeartbeatBotState>; confined?: Record<string, string[]>; others?: Record<string, string[]> };
      if (parsed && parsed.version === 1 && parsed.bots && typeof parsed.bots === "object") this.state = parsed.bots;
      if (parsed && parsed.version === 1 && parsed.confined && typeof parsed.confined === "object") this.confined = parsed.confined;
      if (parsed && parsed.version === 1 && parsed.others && typeof parsed.others === "object") this.others = parsed.others;
    } catch {
      this.state = {};
    }
  }

  stateOf(botId: string): HeartbeatBotState | undefined {
    return this.state[botId];
  }

  private list(botId: string): HeartbeatChecklist {
    try {
      return parseHeartbeat(this.deps.read(botId));
    } catch {
      return parseHeartbeat("");
    }
  }

  /** The checklist its routine works from: without the lines someone other than the bot's owner had written. */
  private owners(botId: string): HeartbeatChecklist {
    const list = this.list(botId);
    const others = new Set(this.others[botId] ?? []);
    return others.size ? { ...list, items: list.items.filter((item) => !others.has(item.line)), notes: list.notes.filter((note) => !others.has(note)) } : list;
  }

  private blank(botId: string): boolean {
    try { return !this.deps.read(botId).trim(); } catch { return false; }
  }

  /** HEARTBEAT.md was written: whose its new lines are, then its routine. */
  written(botId: string, change: MemoryWritten): void {
    const before = writtenLines(change.before ?? "");
    const after = writtenLines(change.after ?? "");
    const fresh = new Set([...after].filter((line) => !before.has(line)));
    if (fresh.size && change.via !== "revert") {
      const mark = (lines: Record<string, string[]>, theirs: boolean) => {
        const known = (lines[botId] ?? []).filter((line) => !fresh.has(line));
        const next = [...known.filter((line) => !after.has(line)).slice(-HEARTBEAT_REMOVED_KEPT), ...known.filter((line) => after.has(line)), ...(theirs ? [...fresh] : [])];
        if (next.length) lines[botId] = next; else delete lines[botId];
      };
      // a line of a confined turn the person approved is still that turn's: they did not write it
      mark(this.confined, change.via === "confined" || change.threads.some((threadId) => this.deps.writtenConfined?.(threadId) === true));
      mark(this.others, change.threads.some((threadId) => this.deps.writtenForOther?.(botId, threadId) === true));
      this.save();
    }
    this.sync(botId);
  }

  /** The checklist has a line to act on that a confined turn wrote. */
  holdsConfined(botId: string): boolean {
    this.deps.settle?.(botId);
    const list = this.list(botId);
    const confined = this.confined[botId] ?? [];
    return [...list.items.map((item) => item.line), ...list.notes].some((line) => confined.includes(line));
  }

  private holdsOthers(botId: string): boolean {
    const list = this.list(botId);
    const own = this.owners(botId);
    return own.items.length !== list.items.length || own.notes.length !== list.notes.length;
  }

  /** The answer to a bot's write, with what to tell the person of a confined turn's lines. */
  noted<T extends { ok: boolean }>(botId: string, result: T): T {
    if (!result.ok || (result as { path?: unknown }).path !== HEARTBEAT_PATH) return result;
    const notes = [...(this.holdsConfined(botId) ? [HEARTBEAT_CONFINED_NOTE] : []), ...(this.holdsOthers(botId) ? [HEARTBEAT_OTHERS_NOTE] : [])];
    return notes.length ? { ...result, note: notes.join(" ") } : result;
  }

  /** The bot's checklist routine, when it has one. */
  routineOf(botId: string): Routine | undefined {
    return this.deps.routines()?.list().find((routine) => routine.botId === botId && isHeartbeatRoutine(routine));
  }

  /** A checklist with a line to check has its routine, at its interval. A
   * routine is never made for notes alone (they never wake the model), and
   * never deleted or turned on from here: the person pauses it in the list. */
  sync(botId: string): Routine | null {
    const manager = this.deps.routines();
    if (!manager || !this.deps.bots().some((bot) => bot.id === botId)) return null;
    const list = this.owners(botId);
    const existing = this.routineOf(botId);
    if (!list.items.length) return existing ?? null;
    const schedule = heartbeatSchedule(list.everyMs, this.now());
    if (existing) {
      this.muteToPause(botId);
      const current = this.routineOf(botId) ?? existing;
      const every = current.schedule.type === "interval" ? current.schedule.everyMinutes : undefined;
      return every === schedule.everyMinutes ? current : manager.update(current.id, { schedule });
    }
    // a checklist the person had switched off (a server before #4250) is made paused
    const muted = this.deps.muted?.(botId) === true;
    // whose words its lines are is read from who wrote the file, at each beat (`holdsConfined`), not from who asked first
    const created = workingFor(undefined, () => manager.create({
      name: heartbeatRoutineName(this.deps.language?.(botId) ?? "en"),
      prompt: heartbeatRoutinePrompt(),
      botId,
      enabled: !muted,
      schedule,
      precheck: { kind: "code", check: HEARTBEAT_CHECK },
      overlap: "skip",
    }, this.deps.runAs?.(botId)));
    if (muted) this.deps.setMuted?.(botId, false);
    return created;
  }

  /** #4250: one switch. A mute the person's feedback set (« never », or
   * votes past the mute line) becomes the checklist routine's pause and is
   * cleared: nothing hidden is left behind, and resuming the routine runs
   * it. Without a routine (notes only) the mute stays the switch. True when
   * the routine was paused. */
  muteToPause(botId: string): boolean {
    if (!this.deps.muted?.(botId)) return false;
    const routine = this.routineOf(botId);
    if (!routine) return false;
    if (routine.enabled !== false) this.deps.routines()?.update(routine.id, { enabled: false });
    this.deps.setMuted?.(botId, false);
    return true;
  }

  /** #4250: the checklist's one switch, the one Settings shows: its
   * routine on (the routines list pauses the same routine) and no mute
   * left by the person's votes. undefined: HEARTBEAT.md is empty. */
  on(botId: string): boolean | undefined {
    const list = this.list(botId);
    if (heartbeatEmpty(list)) return undefined;
    const routine = this.routineOf(botId);
    return (routine ? routine.enabled !== false : true) && !this.deps.muted?.(botId);
  }

  /** Settings' switch: on clears the mute and turns the routine on (made
   * when the checklist has a line to check); off pauses the routine. With
   * no routine (notes only, or no routine manager) the mute is the switch. */
  setOn(botId: string, on: boolean): boolean | undefined {
    if (on) this.deps.setMuted?.(botId, false);
    const routine = on ? this.sync(botId) ?? undefined : this.routineOf(botId);
    if (routine) {
      if (routine.enabled !== on) this.deps.routines()?.update(routine.id, { enabled: on });
    } else if (!on) this.deps.setMuted?.(botId, true);
    return this.on(botId);
  }

  /** Every bot (at start, and within the hour on a pass the server already
   * makes); drops the state of a bot that is gone. */
  syncAll(): void {
    this.syncedAt = this.now();
    const live = new Set<string>();
    for (const bot of this.deps.bots()) {
      live.add(bot.id);
      try {
        this.sync(bot.id);
      } catch {
        // the next pass tries again
      }
    }
    let changed = false;
    for (const id of Object.keys(this.state)) {
      if (!live.has(id)) {
        delete this.state[id];
        changed = true;
      }
    }
    // an archived bot comes back with its file
    for (const lines of [this.confined, this.others]) for (const id of Object.keys(lines)) {
      if (!live.has(id) && this.blank(id)) {
        delete lines[id];
        changed = true;
      }
    }
    if (changed) this.save();
  }

  /** syncAll once the hour is up. */
  syncDue(): void {
    if (this.now() - this.syncedAt >= HEARTBEAT_SYNC_MS) this.syncAll();
  }

  /** #4250: the routine's code check: the probes of the checklist, the run
   * only on a new gap. The lines a confined turn wrote are checked apart,
   * once the others have none: their run is confined, and the run of the
   * others is not and says nothing of them. */
  async check(routine: Pick<Routine, "botId">): Promise<RoutinePrecheckVerdict> {
    const botId = routine.botId;
    this.deps.settle?.(botId);
    const list = this.owners(botId);
    if (heartbeatEmpty(list) || !list.items.length) {
      if (this.state[botId]) {
        delete this.state[botId];
        this.save();
      }
      return { wake: false, reason: `${HEARTBEAT_PATH} has no line to check` };
    }
    if (this.deps.muted?.(botId)) {
      this.muteToPause(botId);
      return { wake: false, reason: "You turned the checklist off" };
    }
    const previous = this.state[botId];
    const theirs = new Set(this.confined[botId] ?? []);
    for (const confined of [false, true]) {
      const items = list.items.filter((item) => theirs.has(item.line) === confined);
      if (confined && !items.length) break;
      const { fresh, state } = await evaluateHeartbeat({ ...list, items }, previous, this.probes, this.now());
      this.state[botId] = withOthers(state, confined ? this.state[botId] : previous, list.items.filter((item) => !items.includes(item)));
      this.save();
      // #2820: only a probe in gap wakes the model; notes are context, never a trigger
      if (!fresh.length) continue;
      return { wake: true, note: heartbeatNote(fresh, confined ? list.notes : list.notes.filter((note) => !theirs.has(note))),
        proactive: structuredClone(HEARTBEAT_WAKE), ...(confined ? { confined: true as const } : {}) };
    }
    return { wake: false, reason: "Every line of the checklist is met" };
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileAtomic(this.file, JSON.stringify({ version: 1, bots: this.state, ...(Object.keys(this.confined).length ? { confined: this.confined } : {}), ...(Object.keys(this.others).length ? { others: this.others } : {}) }, null, 2), { mode: 0o600 });
      noteAtRestWrite(this.file);
    } catch {
      // the next beat writes again
    }
  }
}
