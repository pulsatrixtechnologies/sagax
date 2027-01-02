// What a computer's sleep leaves on the server (#8850). The bridge holds the
// desktop jobs still open for each conversation, so a sleeping disk is not
// read: every open write_file becomes one file of a bundle, with the full
// path its bot named. The bundle belongs to the person and the computer the
// work came from: it sits in that person's own folder, under its conversation,
// then that computer, and names all three. Returning it is lid-return.ts.
//
//   <root>/p-<person tag>/<conversation>/<computer>/<turn>/
//
// Only a write's own bytes and path are kept. No command, no other argument
// of a job: the queue snapshot names each write's id and kind, nothing else.
//
// A bundle is kept as its conversation is (docs/content-encryption.md, the
// pattern of server/turns/held-steers.ts): its files are written, then noted
// for the at-rest sealer under the conversation's key, and read back through
// the at-rest reader (LidAtRest, given by the server). The conversation's
// folder is what a workspace backup leaves out for a confidential one
// (server/workspace-backup.ts) and what the conversation's deletion removes
// (removeThreadBundles).
import type { TurnStart } from "../../shared/custom-rules.ts";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join, posix, win32 } from "node:path";

import { isLidId, writeLidHandoff, type LidAtRest, type LidFileReturn, type WorkspaceFile } from "../lid-handoff.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";

/** Sleeps held at once, across everyone: the oldest goes first. */
const HELD_MAX = 500;

/** One job a computer had open when it disconnected to sleep. */
export type SleepJob = {
  id: string;
  operation: DesktopBridgeOperation;
  platform?: string;
  /** The computer had taken it: it may have run. */
  sent: boolean;
  startedBy?: TurnStart;
  threadId?: string;
  botId?: string;
};

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** One person's bundles: a one-way name, so any person id is a safe folder
 * and no folder name says whose it is. */
export function personHandoffRoot(handoffRoot: string, person: string): string {
  return join(handoffRoot, `p-${digest(`sagax-lid-handoff\n${person}`).slice(0, 32)}`);
}

/** The open jobs of a computer that said it sleeps, until the server accepts
 * that very sleep: by person, computer and sequence, never anyone else's. The
 * drop rejects the jobs before the edge is confirmed, and an edge the server
 * could not record is replayed by the same computer later. */
export class HeldSleepWork {
  private held = new Map<string, { person: string; sequence: number; jobs: SleepJob[] }>();

  private static key(person: string, computerId: string) { return JSON.stringify([person, computerId]); }

  /** This computer's latest sleep replaces what it held; no open job holds nothing. */
  hold(person: string, computerId: string, sequence: number, jobs: SleepJob[]): void {
    const key = HeldSleepWork.key(person, computerId);
    this.held.delete(key);
    if (jobs.length === 0) return;
    this.held.set(key, { person, sequence, jobs });
    while (this.held.size > HELD_MAX) this.held.delete(this.held.keys().next().value!);
  }

  /** The jobs of exactly this accepted sleep, once. An accepted sleep of
   * another sequence ends the wait: that work's own edge will not come. */
  take(person: string, computerId: string, sequence: number): SleepJob[] | undefined {
    const key = HeldSleepWork.key(person, computerId);
    const entry = this.held.get(key);
    this.held.delete(key);
    return entry && entry.sequence === sequence ? entry.jobs : undefined;
  }

  forgetPerson(person: string): void {
    for (const [key, entry] of this.held) if (entry.person === person) this.held.delete(key);
  }

  /** A conversation is deleted: its open work is no longer anyone's to return. */
  forgetThread(threadId: string): void {
    for (const [key, entry] of this.held) {
      const jobs = entry.jobs.filter((job) => job.threadId !== threadId);
      if (jobs.length === 0) this.held.delete(key);
      else if (jobs.length !== entry.jobs.length) this.held.set(key, { ...entry, jobs });
    }
  }
}

/** Every file kept under one conversation's folders, whoever the person. */
function filesUnder(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : entry.isFile() ? [join(dir, entry.name)] : []));
  } catch {
    return [];
  }
}

/** The conversation folders under a handoff root: [folder, conversation]. */
function threadFolders(handoffRoot: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const person of names(handoffRoot)) {
    if (!person.startsWith("p-")) continue;
    for (const thread of names(join(handoffRoot, person))) if (isLidId(thread)) out.push([join(handoffRoot, person, thread), thread]);
  }
  return out;
}

function names(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The files the at-rest sealer looks after, each with the conversation whose key it takes. */
export function lidHandoffFiles(handoffRoot: string): Array<{ path: string; threadId: string }> {
  return threadFolders(handoffRoot).flatMap(([folder, threadId]) => filesUnder(folder).map((path) => ({ path, threadId })));
}

/** A conversation is deleted: what a sleep left for it goes now, for every
 * person who had work open in it. */
export function removeThreadBundles(handoffRoot: string, threadId: string): void {
  if (!isLidId(threadId)) return;
  for (const [folder, thread] of threadFolders(handoffRoot)) if (thread === threadId) rmSync(folder, { recursive: true, force: true });
}

type HeldTurn = { threadId: string; botId: string; jobs: SleepJob[] };

/** Publish one bundle per conversation with a write still open. A turn whose
 * ids are not ids is refused by the writer and skipped; the others still
 * publish. A bundle already there is never replaced. */
export function captureSleepWork(input: {
  handoffRoot: string;
  person: string;
  computerId: string;
  sequence: number;
  jobs: readonly SleepJob[];
  captured?(directory: string, jobs: SleepJob[]): void;
  now?: () => Date;
  /** The server's note for a file just written: sealed under its conversation's key. */
  atRest?: Pick<LidAtRest, "note">;
}): void {
  if (!input.person) return;
  const turns = new Map<string, HeldTurn>();
  for (const job of input.jobs) {
    const { threadId, botId } = job;
    if (!threadId || !botId) continue;
    const key = `${threadId}\n${botId}`;
    const turn = turns.get(key) ?? { threadId, botId, jobs: [] };
    turn.jobs.push(job);
    turns.set(key, turn);
  }
  // All bot bundles from this sleep share a timestamp, even if the sequence later restarts.
  const captured = input.now?.() ?? new Date();
  for (const [key, turn] of turns) {
    const { files, returns } = heldWrites(turn.jobs);
    if (files.length === 0 || !isLidId(turn.threadId) || !isLidId(input.computerId)) continue;
    // The person's folder, then the conversation's: what its deletion, its
    // key and a backup go by.
    const root = join(personHandoffRoot(input.handoffRoot, input.person), turn.threadId);
    // One folder per conversation and sleep, and never one that is there: a
    // later sleep, or a sequence that starts over, lands beside it.
    const base = `${digest(key).slice(0, 24)}-${input.sequence}`;
    let turnId = base;
    for (let copy = 2; existsSync(join(root, input.computerId, turnId)); copy += 1) turnId = `${base}.${copy}`;
    try {
      const written = writeLidHandoff({
        handoffRoot: root,
        computerId: input.computerId,
        work: {
          turnId,
          threadId: turn.threadId,
          partialResult: "",
          workspaceFiles: files,
          jobQueue: turn.jobs.map((job) => ({ id: job.id, kind: job.operation.action, summary: job.operation.action })),
        },
        now: () => captured,
        person: input.person,
        botId: turn.botId,
        sequence: input.sequence,
        returns,
      });
      input.captured?.(written.directory, turn.jobs);
      // Conversation content: sealed under its key once idle, as its messages are.
      for (const path of filesUnder(written.directory)) input.atRest?.note(path, turn.threadId);
    } catch {
      // One conversation that cannot be written never stops the others.
    }
  }
}

/** The open writes of one turn, each under a name of the server's own. The
 * last write to a path is the one kept, as on the computer. */
function heldWrites(jobs: readonly SleepJob[]): { files: WorkspaceFile[]; returns: LidFileReturn[] } {
  const byPath = new Map<string, { text: string; encoding?: "base64"; sent: boolean; startedBy?: TurnStart }>();
  for (const job of jobs) {
    const { action, path, content, encoding } = job.operation;
    if (action !== "write_file" || typeof content !== "string" || !path || path.length > 4096 || path.includes("\0")) continue;
    const sent = job.sent || byPath.get(path)?.sent === true;
    byPath.delete(path);
    // Text is kept as text. Bytes, and text that holds a null byte, as base64.
    if (encoding === "base64") byPath.set(path, { text: content, encoding: "base64", sent, startedBy: job.startedBy });
    else if (content.includes("\0")) byPath.set(path, { text: Buffer.from(content, "utf8").toString("base64"), encoding: "base64", sent, startedBy: job.startedBy });
    else byPath.set(path, { text: content, sent, startedBy: job.startedBy });
  }
  const files: WorkspaceFile[] = [];
  const returns: LidFileReturn[] = [];
  // The desktop names each write independently of a command's cwd. Keep
  // home-relative names for that desktop to expand, never the server.
  const desktop = jobs[0]?.platform === "win32" ? win32 : posix;
  for (const [to, held] of byPath) {
    // Electron accepts either home prefix even on a POSIX desktop.
    const target = to.startsWith("~\\") ? "~/" + to.slice(2) : to;
    const workingDirectory = desktop.isAbsolute(target) || target.startsWith("~/") ? desktop.dirname(target) : undefined;
    const path = `f${files.length + 1}`;
    files.push({ path, text: held.text });
    returns.push({ path, to, ...(workingDirectory ? { workingDirectory } : {}), ...(held.startedBy ? { startedBy: held.startedBy } : {}), ...(held.encoding ? { encoding: held.encoding } : {}), ...(held.sent ? { sent: true as const } : {}) });
  }
  return { files, returns };
}
