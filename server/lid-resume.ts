// A lid close already wrote its bundle (server/lid-handoff.ts). This module
// reads that bundle and no other. The signed-in person is the one the
// desktop bridge authenticated. A thread, a bot or a computer that is not
// theirs is never touched and never receives a message.
//
// Resuming the turn itself is an owner choice with no written answer, so
// nothing here invents an answer from the partial result or the job queue.
// The named computer takes the workspace files back. Any other computer
// leaves that one copy where the lid close wrote it.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import {
  LID_MARKER_FILE,
  listPendingLidHandoffs,
  lidHandoffRoot,
  readLidHandoff,
  type ReadLidHandoff,
  type WorkspaceFile,
} from "./lid-handoff.ts";
import { isStoreId } from "./store-id.ts";
import { ownsThread as threadIsOwned } from "./threads/thread-privacy.ts";

const HANDOFF_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const UNREADABLE = "This lid handoff could not be read. Nothing was moved.";
const LEFT = "This lid handoff was left where it is. Nothing was moved.";

export interface LidResumeStore {
  appendMessage(threadId: string, message: { role: "bot"; kind: "text"; text: string }): unknown;
  botByThread(threadId: string): { id: string; ownerPrincipalId?: string | null } | null;
  taskByThread(botId: string, threadId: string): { ownerPrincipalId?: string | null } | null | undefined;
}

interface HeldTurn {
  person: string;
  computerId: string;
  turnId: string;
  threadId: string;
  botId: string;
  place: "cloud" | "computer";
}

interface ResumeState {
  turns: Record<string, HeldTurn>;
  told: Record<string, true>;
}

interface Access {
  ownsThread(person: string, threadId: string): boolean;
  /** Bot id when `person` owns that bot. Null when the bot is someone else's. */
  botId(person: string, threadId: string): string | null;
}

const norm = (value: string) => value.trim().toLowerCase();

function emptyState(): ResumeState {
  return { turns: {}, told: {} };
}

function loadState(file: string): ResumeState {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { return emptyState(); }
  if (!raw || typeof raw !== "object") return emptyState();
  const body = raw as { turns?: unknown; told?: unknown };
  const state = emptyState();
  if (body.turns && typeof body.turns === "object") {
    for (const [key, value] of Object.entries(body.turns)) {
      if (!value || typeof value !== "object") continue;
      const row = value as Partial<HeldTurn>;
      if (row.place !== "cloud" && row.place !== "computer") continue;
      if (typeof row.person !== "string" || typeof row.computerId !== "string" || typeof row.turnId !== "string") continue;
      if (typeof row.threadId !== "string" || typeof row.botId !== "string") continue;
      state.turns[key] = {
        person: row.person, computerId: row.computerId, turnId: row.turnId,
        threadId: row.threadId, botId: row.botId, place: row.place,
      };
    }
  }
  if (body.told && typeof body.told === "object") {
    for (const [key, value] of Object.entries(body.told)) if (value === true) state.told[key] = true;
  }
  return state;
}

function saveState(file: string, state: ResumeState): void {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

/** The thread workspace the next turn reads. Same folder as ensureTaskWorkspace when dataDir is the server's. */
function taskWorkspace(dataDir: string, botId: string, threadId: string): string {
  if (!isStoreId(botId) || !isStoreId(threadId)) throw new Error("Invalid bot or thread id for a task workspace.");
  const dir = join(dataDir, "task-workspaces", botId, threadId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function turnDirectories(root: string, computerId: string): string[] {
  if (!HANDOFF_ID.test(computerId)) return [];
  const computer = join(root, computerId);
  let names: string[];
  try {
    if (!lstatSync(computer).isDirectory()) return [];
    names = readdirSync(computer);
  } catch { return []; }
  const out: string[] = [];
  for (const name of names) {
    if (!HANDOFF_ID.test(name)) continue;
    const dir = join(computer, name);
    try { if (lstatSync(dir).isDirectory()) out.push(dir); } catch { /* gone between list and stat */ }
  }
  return out;
}

function pendingFor(root: string, computerId: string): Set<string> {
  const prefix = `${join(root, computerId)}/`;
  const found = new Set<string>();
  for (const dir of listPendingLidHandoffs(root)) if (dir.startsWith(prefix)) found.add(dir);
  return found;
}

function markerOf(directory: string): { threadId: string; computerId: string; turnId: string } | null {
  try {
    const raw = JSON.parse(readFileSync(join(directory, LID_MARKER_FILE), "utf8")) as Record<string, unknown>;
    if (typeof raw.threadId !== "string" || typeof raw.computerId !== "string" || typeof raw.turnId !== "string") return null;
    return { threadId: raw.threadId, computerId: raw.computerId, turnId: raw.turnId };
  } catch { return null; }
}

/** Move each workspace file. A problem is reported; nothing is dropped without that report. */
function moveWorkspace(dataDir: string, directory: string, files: readonly WorkspaceFile[], botId: string, threadId: string): string | null {
  let destRoot: string;
  try { destRoot = taskWorkspace(dataDir, botId, threadId); } catch { return UNREADABLE; }
  const problems: string[] = [];
  for (const file of files) {
    const parts = file.path.split("/").filter((part) => part.length > 0);
    if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) {
      problems.push(file.path);
      continue;
    }
    const source = join(directory, "workspace", ...parts);
    const dest = join(destRoot, ...parts);
    try {
      if (!existsSync(source)) {
        if (!existsSync(dest)) problems.push(file.path);
        continue;
      }
      if (existsSync(dest)) {
        problems.push(file.path);
        continue;
      }
      mkdirSync(dirname(dest), { recursive: true });
      renameSync(source, dest);
      chmodSync(dest, 0o600);
    } catch { problems.push(file.path); }
  }
  if (problems.length > 0) return UNREADABLE;
  rmSync(join(directory, "workspace"), { recursive: true, force: true });
  return null;
}

function createLidResume(options: { dataDir: string; access: Access; append(threadId: string, text: string): void }) {
  const root = lidHandoffRoot(options.dataDir);
  const stateFile = join(options.dataDir, "lid-resume-state.json");
  const state = loadState(stateFile);
  let queue: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  const persist = (): void => { saveState(stateFile, state); };

  const tell = (key: string, person: string, threadId: string, text: string): void => {
    if (state.told[key] || !options.access.ownsThread(person, threadId)) return;
    options.append(threadId, text);
    state.told[key] = true;
    persist();
  };

  const takeBack = (directory: string, row: HeldTurn, files: readonly WorkspaceFile[]): void => {
    const key = `${row.computerId}/${row.turnId}`;
    if (!options.access.ownsThread(row.person, row.threadId) || options.access.botId(row.person, row.threadId) !== row.botId) return;
    const problem = moveWorkspace(options.dataDir, directory, files, row.botId, row.threadId);
    if (problem) {
      tell(key, row.person, row.threadId, problem);
      return;
    }
    row.place = "computer";
    state.turns[key] = row;
    persist();
  };

  const claim = (directory: string, person: string, computerId: string, read: ReadLidHandoff, kind: "wake" | "sleep"): void => {
    const turnId = basename(directory);
    const key = `${computerId}/${turnId}`;
    const threadId = read.bundle.threadId;
    if (read.bundle.computerId !== computerId || read.bundle.turnId !== turnId || read.marker.computerId !== computerId) {
      if (options.access.ownsThread(person, threadId)) tell(key, person, threadId, LEFT);
      return;
    }
    if (!options.access.ownsThread(person, threadId)) return;
    const botId = options.access.botId(person, threadId);
    if (!botId) {
      tell(key, person, threadId, LEFT);
      return;
    }
    const row: HeldTurn = { person, computerId, turnId, threadId, botId, place: "cloud" };
    if (kind === "sleep") {
      state.turns[key] = row;
      persist();
      return;
    }
    takeBack(directory, row, read.workspace);
  };

  const damaged = (directory: string, person: string, computerId: string): void => {
    const marker = markerOf(directory);
    if (!marker || marker.computerId !== computerId) return;
    const key = `${computerId}/${marker.turnId}`;
    tell(key, person, marker.threadId, UNREADABLE);
  };

  const visit = (person: string, computerId: string, kind: "wake" | "sleep"): void => {
    const pending = pendingFor(root, computerId);
    for (const directory of turnDirectories(root, computerId)) {
      try {
        const key = `${computerId}/${basename(directory)}`;
        const known = state.turns[key];
        if (known && known.person !== person) continue;
        if (known?.place === "computer") continue;
        if (known?.place === "cloud" && kind === "sleep") continue;
        if (known?.place === "cloud") {
          const read = readLidHandoff(directory);
          if (read) takeBack(directory, known, read.workspace);
          continue;
        }
        if (!pending.has(directory)) {
          readLidHandoff(directory);
          continue;
        }
        const read = readLidHandoff(directory);
        if (!read || read.marker.status !== "pending") continue;
        claim(directory, person, computerId, read, kind);
      } catch {
        try { damaged(directory, person, computerId); } catch { /* the desktop connection still succeeds */ }
      }
    }
  };

  return {
    run(person: string, computerId: string, kind: "wake" | "sleep"): Promise<void> {
      if (typeof person !== "string" || typeof computerId !== "string" || !person.trim()) return Promise.resolve();
      return oneAtATime(async () => {
        try { visit(norm(person), computerId, kind); } catch { /* the desktop connection still succeeds */ }
      });
    },
  };
}

/** What the desktop bridge calls. `store` is the server's own store. */
export function lidResumeHooks(dataDir: string, store: LidResumeStore): {
  onDesktopWake: (input: { person: string; computerId: string }) => Promise<void>;
  onDesktopSleep: (input: { person: string; computerId: string }) => Promise<void>;
} {
  const access: Access = {
    ownsThread(person, threadId) {
      const bot = store.botByThread(threadId);
      if (!bot) return false;
      return threadIsOwned(person, store.taskByThread(bot.id, threadId), bot.ownerPrincipalId ?? "");
    },
    botId(person, threadId) {
      const bot = store.botByThread(threadId);
      if (!bot?.id) return null;
      const owner = typeof bot.ownerPrincipalId === "string" ? bot.ownerPrincipalId : "";
      if (!threadIsOwned(person, { ownerPrincipalId: owner }, owner)) return null;
      return bot.id;
    },
  };
  const resume = createLidResume({
    dataDir,
    access,
    append: (threadId, text) => { store.appendMessage(threadId, { role: "bot", kind: "text", text }); },
  });
  return {
    onDesktopWake: ({ person, computerId }) => resume.run(person, computerId, "wake"),
    onDesktopSleep: ({ person, computerId }) => resume.run(person, computerId, "sleep"),
  };
}
