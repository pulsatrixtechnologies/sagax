// A lid close wrote its bundle on the server (server/lid-handoff.ts). When
// the computer the bundle names connects again, the files of that bundle
// are copied to that computer through the desktop bridge, each one checked
// by its hash once it is there (server/desktop/lid-return-copy.ts).
//
// The person is the one the desktop bridge authenticated. A thread, a bot
// or a computer that is not theirs is never touched and never receives a
// message. The per-device setting (Always allow, Ask every time, Never
// allow) applies because every operation goes through the bridge's own
// request, as a bot's file call does.
//
// A file counts as returned only on the proof that it arrived. A return
// that stops partway says which files are on the computer and which are
// still on the server, and the next connection picks up what is left. The
// turn is recorded with place "computer" only when every file has its
// proof, and the handoff folder is removed then.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

import { writeFileAtomic } from "./atomic.ts";
import type { DesktopBridges } from "./desktop/desktop-bridge.ts";
import { returnFileToComputer, type BridgeSend } from "./desktop/lid-return-copy.ts";
import {
  lidHandoffRoot,
  lidHandoffTurnDirs,
  lidWorkspaceTarget,
  readLidHandoffBundle,
  readLidHandoffMarker,
  type LidHandoffBundle,
} from "./lid-handoff.ts";
import { ownsThread as threadIsOwned } from "./threads/thread-privacy.ts";

/** Where returned files land on the computer: one folder per thread, under
 * the person's home folder. */
const LID_RETURN_FOLDER = "~/Sagax/returned";
/** What one handoff folder keeps about its own return, beside the bundle. */
export const LID_RETURN_FILE = "return.json";
/** The turns whose files are all on their computer. */
export const LID_RESUME_STATE_FILE = "lid-resume-state.json";

const OTHER_COMPUTER = "This lid handoff names another computer than the one that just connected. Nothing was copied.";
const OTHER_BOT = "This lid handoff is on a thread whose bot is not yours. Nothing was copied.";
/** Bridge refusals that every later file would meet too. */
const STOPS = new Set(["not_connected", "not_taken", "access_never", "access_denied", "no_person", "capability"]);

export interface LidResumeStore {
  appendMessage(threadId: string, message: { role: "bot"; kind: "text"; text: string }): unknown;
  botByThread(threadId: string): { id: string; ownerPrincipalId?: string | null } | null;
  taskByThread(botId: string, threadId: string): { ownerPrincipalId?: string | null } | null | undefined;
}

type LidReturnBridge = Pick<DesktopBridges, "request">;

interface ReturnedFile { path: string; bytes: number; sha256: string }
interface LeftFile { path: string; reason: string }
/** The return of one handoff so far: its proven files and the last message. */
interface Progress { returned: ReturnedFile[]; told: string }

export interface ReturnedTurn {
  person: string;
  computerId: string;
  turnId: string;
  threadId: string;
  botId: string;
  place: "computer";
  destination: string;
  files: ReturnedFile[];
}

interface Access {
  ownsThread(person: string, threadId: string): boolean;
  /** Bot id when `person` owns that bot. Null when the bot is someone else's. */
  botId(person: string, threadId: string): string | null;
}

const norm = (value: string) => value.trim().toLowerCase();
const isReturned = (row: Partial<ReturnedFile> | null): row is ReturnedFile =>
  !!row && typeof row.path === "string" && typeof row.bytes === "number" && typeof row.sha256 === "string";

function loadProgress(directory: string): Progress {
  try {
    const raw = JSON.parse(readFileSync(join(directory, LID_RETURN_FILE), "utf8")) as { returned?: unknown; told?: unknown };
    const returned = Array.isArray(raw.returned) ? (raw.returned as Array<Partial<ReturnedFile> | null>).filter(isReturned) : [];
    return { returned: returned.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })), told: typeof raw.told === "string" ? raw.told : "" };
  } catch { return { returned: [], told: "" }; }
}

function saveProgress(directory: string, progress: Progress): void {
  writeFileAtomic(join(directory, LID_RETURN_FILE), `${JSON.stringify(progress)}\n`, { mode: 0o600 });
}

function recordReturned(stateFile: string, row: ReturnedTurn): void {
  let turns: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(readFileSync(stateFile, "utf8")) as { turns?: unknown };
    if (raw.turns && typeof raw.turns === "object" && !Array.isArray(raw.turns)) turns = raw.turns as Record<string, unknown>;
  } catch { /* no file yet, or one that is not ours: start again */ }
  turns[`${row.computerId}/${row.turnId}`] = row;
  writeFileAtomic(stateFile, `${JSON.stringify({ turns })}\n`, { mode: 0o600 });
}

/** A reason this module words itself, safe to show: no server path in it. */
class HandoffFileError extends Error {}

function openHandoffFile(directory: string, rel: string): number {
  const target = lidWorkspaceTarget(directory, rel);
  let current = join(directory, "workspace");
  const parts = target.slice(current.length + 1).split("/");
  if (!lstatSync(current).isDirectory()) throw new HandoffFileError("its folder on the server is not a folder");
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current);
    if (info.isSymbolicLink()) throw new HandoffFileError("a link stands in its path on the server, and no link is followed");
    if (index < parts.length - 1 && !info.isDirectory()) throw new HandoffFileError("its path on the server is not a folder");
  }
  return openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
}

/** One workspace file of the handoff, as the server holds it. No link is
 * followed at any part of its path, and its size is the one the bundle wrote. */
function readHandoffFile(directory: string, file: { path: string; bytes: number }): Buffer {
  let handle: number;
  try { handle = openHandoffFile(directory, file.path); } catch (error) {
    throw error instanceof HandoffFileError ? error : new HandoffFileError("it is missing from the handoff on the server");
  }
  try {
    if (!fstatSync(handle).isFile()) throw new HandoffFileError("it is not a file on the server");
    const data = readFileSync(handle);
    if (data.length !== file.bytes) throw new HandoffFileError("its size on the server is not the size the handoff recorded");
    return data;
  } catch (error) {
    throw error instanceof HandoffFileError ? error : new HandoffFileError("it could not be read on the server");
  } finally { closeSync(handle); }
}

const names = (files: ReadonlyArray<{ path: string }>) => files.map((file) => file.path).join(", ");
const reasons = (left: readonly LeftFile[]) => left.map((file) => `${file.path} (${file.reason})`).join("; ");

/** What happened, said as it is: what is on the computer, what is not. */
function outcomeText(destination: string, returned: readonly ReturnedFile[], left: readonly LeftFile[]): string {
  const where = `${destination} on your computer`;
  if (left.length === 0 && returned.length === 0) return "Your computer is back. This lid handoff held no file to copy.";
  if (left.length === 0) {
    return `Your computer is back. The files kept on the server while its lid was closed were copied to ${where}, each checked by its hash there: ${names(returned)}.`;
  }
  const tail = `Still on the server, not copied: ${reasons(left)}. The next time this computer connects, the copy picks up what is left.`;
  if (returned.length === 0) return `Nothing was copied to ${where}. ${tail}`;
  return `Copied to ${where} and checked by hash there: ${names(returned)}. ${tail}`;
}

function unreadableText(destination: string, returned: readonly ReturnedFile[]): string {
  if (returned.length === 0) return "This lid handoff could not be read on the server. Nothing was copied to your computer.";
  return `This lid handoff can no longer be read on the server. Copied earlier to ${destination} on your computer and checked by hash there: ${names(returned)}. Nothing else was copied.`;
}

function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().replace(/\.$/, "") || "the copy failed";
}

/** Copy the files that have no proof yet, one at a time. Each proof is saved
 * as it comes, so a return cut short starts again after its last proven file. */
async function copyRemaining(input: {
  directory: string;
  bundle: LidHandoffBundle;
  progress: Progress;
  send: BridgeSend;
  destination: string;
}): Promise<LeftFile[]> {
  const done = new Set(input.progress.returned.map((file) => file.path));
  const verified = new Set<string>();
  const left: LeftFile[] = [];
  let stopped: string | null = null;
  for (const file of input.bundle.workspaceFiles) {
    if (done.has(file.path)) continue;
    if (stopped !== null) { left.push({ path: file.path, reason: stopped }); continue; }
    let data: Buffer;
    try { data = readHandoffFile(input.directory, file); } catch (error) {
      left.push({ path: file.path, reason: reasonOf(error) });
      continue;
    }
    try {
      const landed = await returnFileToComputer({ send: input.send, verified, root: input.destination, path: file.path, data });
      input.progress.returned.push({ path: file.path, bytes: landed.bytes, sha256: landed.sha256 });
      saveProgress(input.directory, input.progress);
    } catch (error) {
      left.push({ path: file.path, reason: reasonOf(error) });
      if (STOPS.has(String((error as { code?: unknown } | null)?.code ?? ""))) stopped = reasonOf(error);
    }
  }
  return left;
}

function createLidResume(options: { dataDir: string; access: Access; bridges: LidReturnBridge; append(threadId: string, text: string): void }) {
  const root = lidHandoffRoot(options.dataDir);
  const stateFile = join(options.dataDir, LID_RESUME_STATE_FILE);
  const running = new Map<string, Promise<void>>();

  /** One message per change: the same words are not posted at every connection. */
  const tell = (directory: string, progress: Progress, threadId: string, text: string): void => {
    if (progress.told === text) return;
    options.append(threadId, text);
    progress.told = text;
    saveProgress(directory, progress);
  };

  const returnOne = async (directory: string, person: string, computerId: string): Promise<void> => {
    const marker = readLidHandoffMarker(directory);
    if (!marker || !options.access.ownsThread(person, marker.threadId)) return;
    const threadId = marker.threadId;
    const progress = loadProgress(directory);
    if (marker.computerId !== computerId || marker.turnId !== basename(directory)) return tell(directory, progress, threadId, OTHER_COMPUTER);
    const botId = options.access.botId(person, threadId);
    if (!botId) return tell(directory, progress, threadId, OTHER_BOT);
    const destination = `${LID_RETURN_FOLDER}/${threadId}`;
    let bundle: LidHandoffBundle | null = null;
    try { bundle = readLidHandoffBundle(directory)?.bundle ?? null; } catch { /* said below */ }
    if (!bundle) return tell(directory, progress, threadId, unreadableText(destination, progress.returned));
    const context = { botId, threadId, answers: new Map<string, Promise<boolean>>() };
    const send: BridgeSend = (operation) => options.bridges.request(person, operation, () => true, undefined, computerId, context);
    const left = await copyRemaining({ directory, bundle, progress, send, destination });
    tell(directory, progress, threadId, outcomeText(destination, progress.returned, left));
    if (left.length > 0) return;
    recordReturned(stateFile, { person, computerId, turnId: marker.turnId, threadId, botId, place: "computer", destination, files: progress.returned });
    rmSync(directory, { recursive: true, force: true });
  };

  const visit = async (person: string, computerId: string): Promise<void> => {
    for (const directory of lidHandoffTurnDirs(root, computerId)) {
      try { await returnOne(directory, person, computerId); } catch { /* one handoff never stops the next */ }
    }
  };

  return {
    /** Start the return for this person's computer and come back at once:
     * the copy needs the computer to poll, so it never runs inside the
     * request that connects it. One return at a time per computer. */
    wake(person: string, computerId: string): Promise<void> {
      if (typeof person !== "string" || typeof computerId !== "string" || !person.trim()) return Promise.resolve();
      const key = `${norm(person)}\n${computerId}`;
      const before = running.get(key) ?? new Promise<void>((resolve) => { setImmediate(resolve); });
      const run = before.then(() => visit(norm(person), computerId)).catch(() => undefined);
      running.set(key, run);
      void run.then(() => { if (running.get(key) === run) running.delete(key); });
      return run;
    },
  };
}

/** What the desktop bridge calls when a computer connects. `store` is the
 * server's own store and `bridges` its desktop bridges. */
export function lidResumeHooks(dataDir: string, store: LidResumeStore, bridges: LidReturnBridge): {
  onDesktopWake: (input: { person: string; computerId: string }) => void;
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
    bridges,
    append: (threadId, text) => { store.appendMessage(threadId, { role: "bot", kind: "text", text }); },
  });
  return { onDesktopWake: ({ person, computerId }) => { void resume.wake(person, computerId); } };
}
