// A research run belongs to the person who started it.
// Solo: one file in the data folder. Organization: one file under that person,
// the same split as web search (server/web-search/store.ts). Mode 0600.
// The file stores the run and its journal. It stores no key, no token and no
// provider secret. Another person's read is an empty list.
import { randomBytes } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeSync, type Dirent } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

export const RESEARCH_FILE = "research.json";

const PRINCIPAL = /^[a-z0-9][a-z0-9_-]{0,80}$/;
const RUN_ID = /^[\w-]{1,80}$/;
const BOT_ID = /^[\w-]{1,128}$/;
const CONVERSATION_ID = /^[\w-]{1,200}$/;
const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;
const BOOT_ID = /^[\w-]{1,80}$/;
const STATUSES = new Set(["running", "done", "stopped", "blocked"]);
const STALE_LOCK_MS = 5_000;

export type ResearchStatus = "running" | "done" | "stopped" | "blocked";

export interface ResearchHit {
  title: string;
  address: string;
  excerpt: string;
}

export type ResearchStep =
  | { kind: "plan"; note: string; done: boolean }
  | { kind: "search"; query: string; results: ResearchHit[]; done: boolean }
  | { kind: "read"; address: string; excerpt: string | null; done: boolean }
  | { kind: "write"; pageVersion: number | null; done: boolean };

export interface ResearchRun {
  id: string;
  person: string;
  bot: string;
  conversation: string;
  pageId: string | null;
  status: ResearchStatus;
  question: string;
  bootId: string | null;
  journal: ResearchStep[];
  /** Started from a confidential conversation: the run stays in that
   * conversation, as its page does. Once set it stays, and the run goes when
   * the conversation is deleted. */
  conversationOnly?: true;
}

export type ResearchScope = { organization: false } | { organization: true; principalId: string };

export interface ResearchDraft {
  id?: string;
  bot: string;
  conversation: string;
  pageId?: string | null;
  status?: ResearchStatus;
  question: string;
  bootId?: string | null;
  journal?: ResearchStep[];
  conversationOnly?: true;
}

export class ResearchStoreError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ResearchStoreError";
    this.status = status;
    this.code = code;
  }
}

export type ResearchAdvance = { written: true; run: ResearchRun } | { written: false; run: ResearchRun | null };

export interface ResearchStore {
  list(scope: ResearchScope): ResearchRun[];
  get(scope: ResearchScope, id: string): ResearchRun | null;
  /** Insert a run. The person is the scope, never a field the caller picks. */
  create(scope: ResearchScope, draft: ResearchDraft): ResearchRun;
  /** Replace one run this person owns. A page id, once set, stays. */
  save(scope: ResearchScope, run: ResearchRun): ResearchRun;
  /** Change one run only while it is still running, read as it is kept now
   * under the file's lock: what a step that waited (a search) writes when it
   * comes back. A run its person stopped or dropped meanwhile is left as it
   * is, `written` false, with the kept record (null when it is gone). */
  advance(scope: ResearchScope, id: string, change: (kept: ResearchRun) => ResearchRun): ResearchAdvance;
  /** Status becomes stopped. The page id stays. The in-flight boot id is cleared. */
  stop(scope: ResearchScope, id: string): ResearchRun | null;
  /** Drop one run of this person. The page it made is left: deleting the
   * page is delete_page, as it works today. */
  remove(scope: ResearchScope, id: string): boolean;
  /** Deleted conversations take the runs that stayed in them, in every
   * person's file. Any other run is left, as its page is. */
  removeConversationRuns(conversations: readonly string[]): number;
  /** Running runs whose boot id is not this one. The same boot takes each run once. */
  claim(scope: ResearchScope, bootId: string): ResearchRun[];
  /** Every file under this data folder. A person's list is still only their own. */
  claimOnBoot(bootId: string): ResearchRun[];
}

/** Who this file belongs to. An organization needs a person. */
export function researchScope(organization: boolean, principalId: string | null | undefined): ResearchScope | null {
  if (!organization) return { organization: false };
  const id = principalId?.trim().toLowerCase() ?? "";
  return PRINCIPAL.test(id) ? { organization: true, principalId: id } : null;
}

export function researchPath(dataDir: string, scope: ResearchScope): string {
  const checked = checkedScope(scope);
  return checked.organization ? join(dataDir, "principals", checked.principalId, RESEARCH_FILE) : join(dataDir, RESEARCH_FILE);
}

function personOf(scope: ResearchScope): string {
  return scope.organization ? scope.principalId : "";
}

function checkedScope(scope: ResearchScope): ResearchScope {
  if (!scope.organization) return { organization: false };
  const checked = researchScope(true, scope.principalId);
  if (!checked) throw new ResearchStoreError("The research record is not valid.", 400, "invalid_record");
  return checked;
}

function unavailable(message: string): ResearchStoreError {
  return new ResearchStoreError(message, 503, "store_unavailable");
}

type FileKind = "file" | "dir" | "symlink" | "missing" | "other";

function fileKind(path: string): FileKind {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return "symlink";
    if (stat.isFile()) return "file";
    if (stat.isDirectory()) return "dir";
    return "other";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw unavailable("The research file could not be read. Try again.");
  }
}

function refuseSymlink(path: string): void {
  if (fileKind(path) === "symlink") throw unavailable("The research file could not be saved. Try again.");
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.split("\0").join("");
}

function token(value: unknown, pattern: RegExp): string | null {
  const text = cleanText(value)?.trim() ?? null;
  if (text === null || !pattern.test(text)) return null;
  return text;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function pageVersionOf(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

function parseHit(value: unknown): ResearchHit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const title = cleanText(row.title);
  const address = cleanText(row.address);
  const excerpt = cleanText(row.excerpt);
  if (!title || !address || excerpt === null) return null;
  return { title, address, excerpt };
}

function parseStep(value: unknown): ResearchStep | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const done = flag(row.done);
  if (done === null) return null;
  if (row.kind === "plan") {
    const note = cleanText(row.note);
    return note === null ? null : { kind: "plan", note, done };
  }
  if (row.kind === "search") {
    const query = cleanText(row.query)?.trim() ?? "";
    if (!query || !Array.isArray(row.results)) return null;
    const results: ResearchHit[] = [];
    for (const hit of row.results) {
      const parsed = parseHit(hit);
      if (!parsed) return null;
      results.push(parsed);
    }
    return { kind: "search", query, results, done };
  }
  if (row.kind === "read") {
    const address = cleanText(row.address)?.trim() ?? "";
    if (!address) return null;
    if (row.excerpt === null) return { kind: "read", address, excerpt: null, done };
    const excerpt = cleanText(row.excerpt);
    return excerpt === null ? null : { kind: "read", address, excerpt, done };
  }
  if (row.kind === "write") {
    if (row.pageVersion === null) return { kind: "write", pageVersion: null, done };
    const pageVersion = pageVersionOf(row.pageVersion);
    return pageVersion === null ? null : { kind: "write", pageVersion, done };
  }
  return null;
}

function parseRun(value: unknown, person: string): ResearchRun | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = token(row.id, RUN_ID);
  const bot = token(row.bot, BOT_ID);
  const conversation = token(row.conversation, CONVERSATION_ID);
  const question = cleanText(row.question)?.trim() ?? "";
  const status = typeof row.status === "string" && STATUSES.has(row.status) ? row.status as ResearchStatus : null;
  if (!id || !bot || !conversation || !question || !status) return null;
  const pageId = row.pageId === null || row.pageId === undefined ? null : token(row.pageId, PAGE_ID);
  if (row.pageId !== null && row.pageId !== undefined && pageId === null) return null;
  const bootId = row.bootId === null || row.bootId === undefined ? null : token(row.bootId, BOOT_ID);
  if (row.bootId !== null && row.bootId !== undefined && bootId === null) return null;
  if (!Array.isArray(row.journal)) return null;
  const journal: ResearchStep[] = [];
  for (const step of row.journal) {
    const parsed = parseStep(step);
    if (!parsed) return null;
    journal.push(parsed);
  }
  // a mark that is not `true` is a record this store did not write
  if (row.conversationOnly !== undefined && row.conversationOnly !== true) return null;
  return { id, person, bot, conversation, pageId, status, question, bootId, journal, ...(row.conversationOnly === true ? { conversationOnly: true as const } : {}) };
}

function stepToDisk(step: ResearchStep): ResearchStep {
  if (step.kind === "plan") return { kind: "plan", note: step.note, done: step.done };
  if (step.kind === "search") {
    return {
      kind: "search",
      query: step.query,
      done: step.done,
      results: step.results.map((hit) => ({ title: hit.title, address: hit.address, excerpt: hit.excerpt })),
    };
  }
  if (step.kind === "read") return { kind: "read", address: step.address, excerpt: step.excerpt, done: step.done };
  return { kind: "write", pageVersion: step.pageVersion, done: step.done };
}

function runToDisk(run: ResearchRun): ResearchRun {
  return {
    id: run.id,
    person: run.person,
    bot: run.bot,
    conversation: run.conversation,
    pageId: run.pageId,
    status: run.status,
    question: run.question,
    bootId: run.bootId,
    journal: run.journal.map(stepToDisk),
    ...(run.conversationOnly ? { conversationOnly: true as const } : {}),
  };
}

function serialize(runs: ResearchRun[]): string {
  return `${JSON.stringify({ version: 1, runs: runs.map(runToDisk) }, null, 2)}\n`;
}

function readRuns(path: string, person: string): { runs: ResearchRun[]; invalid: boolean } {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { runs: [], invalid: false };
    throw unavailable("The research file could not be read. Try again.");
  }
  if (raw.trim() === "") return { runs: [], invalid: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { runs: [], invalid: true };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { runs: [], invalid: true };
  const body = parsed as Record<string, unknown>;
  if (body.version !== 1 || !Array.isArray(body.runs)) return { runs: [], invalid: true };
  const runs: ResearchRun[] = [];
  for (const entry of body.runs) {
    const run = parseRun(entry, person);
    if (!run) return { runs: [], invalid: true };
    runs.push(run);
  }
  return { runs, invalid: false };
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withLock<T>(path: string, fn: () => T): T {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  const deadline = Date.now() + 10_000;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lock, "wx", 0o600);
      writeSync(fd, String(process.pid));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) unlinkSync(lock);
      } catch { /* released meanwhile */ }
      if (Date.now() > deadline) throw unavailable("The research file is busy. Try again.");
      pause(5);
    }
  }
  try {
    return fn();
  } finally {
    closeSync(fd);
    try { unlinkSync(lock); } catch { /* already gone */ }
  }
}

interface Mutation<T> {
  next: ResearchRun[];
  result: T;
  write: boolean;
}

function mutate<T>(dataDir: string, scope: ResearchScope, change: (runs: ResearchRun[]) => Mutation<T>): T {
  const checked = checkedScope(scope);
  const path = researchPath(dataDir, checked);
  return withLock(path, () => {
    refuseSymlink(path);
    const current = readRuns(path, personOf(checked));
    if (current.invalid) throw unavailable("The research file could not be read. Try again.");
    const outcome = change(current.runs);
    if (outcome.write) {
      refuseSymlink(path);
      writeFileAtomic(path, serialize(outcome.next), { mode: 0o600 });
    }
    return outcome.result;
  });
}

function runFrom(scope: ResearchScope, input: ResearchDraft & { id: string }): ResearchRun {
  const run = parseRun({
    id: input.id,
    bot: input.bot,
    conversation: input.conversation,
    pageId: input.pageId ?? null,
    status: input.status ?? "running",
    question: input.question,
    bootId: input.bootId ?? null,
    journal: input.journal ?? [],
    ...(input.conversationOnly ? { conversationOnly: true } : {}),
  }, personOf(scope));
  if (!run) throw new ResearchStoreError("The research record is not valid.", 400, "invalid_record");
  return run;
}

/** A run that stays in its conversation never loses that mark to a later write. */
function keepingMark(before: ResearchRun, run: ResearchRun): ResearchRun {
  return before.conversationOnly && !run.conversationOnly ? { ...run, conversationOnly: true } : run;
}

function requireBootId(bootId: string): string {
  const id = token(bootId, BOOT_ID);
  if (!id) throw new ResearchStoreError("The boot id is not valid.", 400, "boot_id");
  return id;
}

function scopesWithFile(dataDir: string): ResearchScope[] {
  const scopes: ResearchScope[] = [];
  if (fileKind(join(dataDir, RESEARCH_FILE)) === "file") scopes.push({ organization: false });
  const root = join(dataDir, "principals");
  if (fileKind(root) !== "dir") return scopes;
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return scopes;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory() || !PRINCIPAL.test(entry.name)) continue;
    const scope: ResearchScope = { organization: true, principalId: entry.name };
    if (fileKind(researchPath(dataDir, scope)) === "file") scopes.push(scope);
  }
  return scopes;
}

export function createResearchStore(dataDir: string): ResearchStore {
  function list(scope: ResearchScope): ResearchRun[] {
    const checked = checkedScope(scope);
    const path = researchPath(dataDir, checked);
    if (fileKind(path) !== "file") return [];
    const current = readRuns(path, personOf(checked));
    return current.invalid ? [] : current.runs;
  }

  function claim(scope: ResearchScope, bootId: string): ResearchRun[] {
    const boot = requireBootId(bootId);
    const checked = checkedScope(scope);
    if (fileKind(researchPath(dataDir, checked)) !== "file") return [];
    return mutate(dataDir, checked, (runs) => {
      const taken: ResearchRun[] = [];
      let changed = false;
      const next = runs.map((run) => {
        if (run.status !== "running" || run.bootId === boot) return run;
        changed = true;
        const claimed: ResearchRun = { ...run, bootId: boot };
        taken.push(claimed);
        return claimed;
      });
      return { next, result: taken, write: changed };
    });
  }

  return {
    list,
    get(scope, id) {
      return list(scope).find((run) => run.id === id) ?? null;
    },
    create(scope, draft) {
      const checked = checkedScope(scope);
      const id = draft.id === undefined ? randomBytes(8).toString("hex") : token(draft.id, RUN_ID);
      if (!id) throw new ResearchStoreError("The research record is not valid.", 400, "invalid_record");
      const run = runFrom(checked, { ...draft, id });
      return mutate(dataDir, checked, (runs) => {
        if (runs.some((existing) => existing.id === run.id)) throw new ResearchStoreError("That research already exists.", 409, "exists");
        return { next: [...runs, run], result: run, write: true };
      });
    },
    save(scope, input) {
      const checked = checkedScope(scope);
      const run = runFrom(checked, input);
      return mutate(dataDir, checked, (runs) => {
        const index = runs.findIndex((existing) => existing.id === run.id);
        if (index < 0) throw new ResearchStoreError("That research does not exist.", 404, "not_found");
        const before = runs[index];
        if (!before) throw new ResearchStoreError("That research does not exist.", 404, "not_found");
        if (before.pageId !== null && before.pageId !== run.pageId) throw new ResearchStoreError("This research keeps its page.", 409, "page_kept");
        const next = runs.slice();
        const saved = keepingMark(before, run);
        next[index] = saved;
        return { next, result: saved, write: true };
      });
    },
    advance(scope, id, change) {
      const checked = checkedScope(scope);
      if (!token(id, RUN_ID) || fileKind(researchPath(dataDir, checked)) !== "file") return { run: null, written: false };
      return mutate<ResearchAdvance>(dataDir, checked, (runs) => {
        const index = runs.findIndex((existing) => existing.id === id);
        const kept = index < 0 ? undefined : runs[index];
        if (!kept || kept.status !== "running") return { next: runs, result: { run: kept ?? null, written: false }, write: false };
        const run = keepingMark(kept, runFrom(checked, { ...change(kept), id: kept.id }));
        if (kept.pageId !== null && kept.pageId !== run.pageId) throw new ResearchStoreError("This research keeps its page.", 409, "page_kept");
        const next = runs.slice();
        next[index] = run;
        return { next, result: { run, written: true }, write: true };
      });
    },
    stop(scope, id) {
      const checked = checkedScope(scope);
      if (!token(id, RUN_ID) || fileKind(researchPath(dataDir, checked)) !== "file") return null;
      return mutate(dataDir, checked, (runs) => {
        const index = runs.findIndex((existing) => existing.id === id);
        if (index < 0) return { next: runs, result: null, write: false };
        const before = runs[index];
        if (!before) return { next: runs, result: null, write: false };
        const stopped: ResearchRun = { ...before, status: "stopped", bootId: null };
        const next = runs.slice();
        next[index] = stopped;
        return { next, result: stopped, write: true };
      });
    },
    remove(scope, id) {
      const checked = checkedScope(scope);
      if (!token(id, RUN_ID) || fileKind(researchPath(dataDir, checked)) !== "file") return false;
      return mutate(dataDir, checked, (runs) => {
        const index = runs.findIndex((existing) => existing.id === id);
        if (index < 0) return { next: runs, result: false, write: false };
        const next = runs.slice();
        next.splice(index, 1);
        return { next, result: true, write: true };
      });
    },
    removeConversationRuns(conversations) {
      const gone = new Set(conversations);
      let removed = 0;
      if (!gone.size) return removed;
      for (const scope of scopesWithFile(dataDir)) {
        try {
          removed += mutate(dataDir, scope, (runs) => {
            const next = runs.filter((run) => !(run.conversationOnly && gone.has(run.conversation)));
            return { next, result: runs.length - next.length, write: next.length !== runs.length };
          });
        } catch (error) {
          if (!(error instanceof ResearchStoreError)) throw error;
        }
      }
      return removed;
    },
    claim,
    claimOnBoot(bootId) {
      const boot = requireBootId(bootId);
      const claimed: ResearchRun[] = [];
      for (const scope of scopesWithFile(dataDir)) {
        try {
          claimed.push(...claim(scope, boot));
        } catch (error) {
          if (!(error instanceof ResearchStoreError)) throw error;
        }
      }
      return claimed;
    },
  };
}
