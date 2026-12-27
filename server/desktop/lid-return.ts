// A computer reconnected: the bundles its sleep left (lid-capture.ts) go
// back, each file to the full path its bot named [D-20261219-018].
//
// - Only the bundles of this person AND this computer: the folders are
//   theirs, under the bundle's conversation, and the record inside must name
//   all three.
// - Every write goes through the bridge's ordinary request route, with the
//   bundle's bot and conversation as context, so the person's access setting
//   for that computer applies (Never allow refuses, Ask every time raises one
//   card for the whole bundle).
// - The write creates the file and never replaces one, a link included (the
//   desktop's `exclusive` write). A name that is taken keeps both: the
//   returned file lands beside it as name-2, name-3 [D-20261219-019].
// - Before each write the name about to be tried is written down. A return
//   cut after the write (a second sleep, a lost answer) finds its own copy
//   by that note and adds no other. The same holds for the bot's first write
//   when the computer had already taken it before it slept.
// - Before each write, the organization's and the person's Refuse and Ask
//   first rules are read for that very path, the name beside a taken one
//   included, as for a write of an awake computer (docs/plans/lid-close.md).
//   Refuse writes nothing and says so. Ask first raises the card and waits.
// - A file the computer refuses, or a rule keeps off it, is said once and
//   stays on the server; it is not sent again at each connection. The files
//   after it still go. An unreachable computer leaves the bundle for next time.
// - What came back, under which name, is said once in the conversation, and
//   a file that is back does not stay on the server.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { isWindowsReservedName } from "../../shared/windows-reserved-name.ts";
import { writeFileAtomic } from "../atomic.ts";
import { LID_BUNDLE_FILE, isLidId, keepLidFiles, readLidHandoff, type LidAtRest, type LidFileReturn } from "../lid-handoff.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";
import { desktopToolResult, pullDesktopFile } from "./desktop-tool-result.ts";
import { personHandoffRoot } from "./lid-capture.ts";

const JOURNAL_FILE = "return.json";
/** How many names are tried beside a taken one. */
const SIBLINGS = 999;
const MISMATCH = "the copy on the computer does not read back as sent";

/** What one return did, for the line in the conversation. */
export type LidReturnReport = {
  /** The computer's name, as the person sees it. */
  computer: string;
  /** Files back at their own place. */
  returned: string[];
  /** A name that was taken: the file that was there, and where the returned one is. */
  keptBoth: Array<{ existing: string; returned: string }>;
  /** Files the computer did not take, with its reason: kept on the server. */
  refused: Array<{ path: string; reason: string }>;
  /** Files a rule keeps on the server: it refuses the write, or (`asked`)
   * the person answered no to its card. */
  ruled?: Array<{ path: string; id: string; rule: string; org?: true; own?: true; asked?: true }>;
  /** Files that wait on the server because the person answered no to the card. */
  denied?: number;
};

/** A rule that holds a write: Refuse, or Ask first. `words`: the rule as
 * its author wrote it. `org`: the organization's. `own`: the person's rule
 * on the tool itself, not one in words. */
export type LidRule = { id: string; behavior: "deny" | "ask"; words: string; org?: true; own?: true };

/** One write a return is about to make, as a rule reads it. */
export type LidWrite = { person: string; botId: string; threadId: string; path: string; content: string; encoding?: "base64" };

/** The conversation side of a return, given by the server (lid-return-host.ts). */
export type LidReturnHost = {
  /** Whether this conversation is still there and still this person's to read. */
  threadOpen(input: { person: string; botId: string; threadId: string }): boolean;
  /** One line in the conversation. */
  announce(input: { person: string; botId: string; threadId: string; report: LidReturnReport }): void;
  /** The Refuse or Ask first rule, of the organization or of the person,
   * that covers this write of this bot on this person's computer: read as
   * for a write of an awake computer. Null: none. */
  rule?(input: LidWrite): LidRule | null;
  /** The Ask first card, in the conversation: the person's answer. */
  ask?(input: LidWrite & { computer: string; rule: LidRule }): Promise<"allow" | "deny" | "timeout">;
  /** How the server keeps conversation content at rest: a bundle's files and
   * the return's notes are noted for sealing under the conversation's key,
   * and read back through its reader. Absent: read as they are. */
  atRest?: LidAtRest;
};

type Context = { botId: string; threadId: string; answers: Map<string, Promise<boolean>> };

export type LidReturnInput = {
  wakeId: string;
  person: string;
  computerId: string;
  /** The computer's name and platform, from its live registration. */
  computer: string;
  platform: string;
  chunks?: boolean;
  /** The person's setting for this computer, read when it is needed. */
  access: () => "always" | "ask" | "never";
  /** The bridge's request route, on this computer's live registration. */
  send: (operation: DesktopBridgeOperation, context: Context) => Promise<unknown>;
  host?: LidReturnHost;
};

/** The rule that keeps a file on the server, and the path it judged. */
type HeldBy = LidRule & { path: string };
type FileState = { intended?: string; n?: number; at?: string; refused?: string; rule?: HeldBy; told?: true };
type Journal = { files: Record<string, FileState>; denied?: string; deniedTold?: true };

/** The computer could not be reached, or the person's setting refused it. */
class Unreachable extends Error {
  readonly code: unknown;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.code = (cause as { code?: unknown } | null)?.code;
  }
}

/** An Ask first card nobody answered: what is left waits for the next connection. */
class Unanswered extends Error {}

/** The bundle folders of one person, for one of their computers or all. */
export function bundlesOf(handoffRoot: string, person: string, computerId?: string): string[] {
  const root = personHandoffRoot(handoffRoot, person);
  const out: string[] = [];
  if (computerId !== undefined && !isLidId(computerId)) return out;
  for (const thread of idDirs(root)) {
    for (const computer of computerId === undefined ? idDirs(join(root, thread)) : [computerId]) {
      for (const turn of idDirs(join(root, thread, computer))) out.push(join(root, thread, computer, turn));
    }
  }
  return out.sort();
}

/** The computers one person has bundles for. */
export function computersWithBundles(handoffRoot: string, person: string): string[] {
  const root = personHandoffRoot(handoffRoot, person);
  return [...new Set(idDirs(root).flatMap((thread) => idDirs(join(root, thread))))];
}

/** Everything kept for one person, or for one of their computers. */
export function removeBundles(handoffRoot: string, person: string, computerId?: string): void {
  const root = personHandoffRoot(handoffRoot, person);
  if (computerId === undefined) { rmSync(root, { recursive: true, force: true }); return; }
  if (!isLidId(computerId)) return;
  for (const thread of idDirs(root)) {
    rmSync(join(root, thread, computerId), { recursive: true, force: true });
    try { rmdirSync(join(root, thread)); } catch { /* another computer's bundles are there */ }
  }
}

/** One bundle, and the computer's and the conversation's folders when it was
 * their last: no folder named after a conversation outlives its bundles. */
function removeBundle(directory: string): void {
  rmSync(directory, { recursive: true, force: true });
  for (const parent of [dirname(directory), dirname(dirname(directory))]) {
    try { rmdirSync(parent); } catch { return; }
  }
}

/** A person connected: their bundles whose conversation is gone, or no
 * longer theirs to read, are removed, whichever computer they wait for. */
export function removeClosedBundles(handoffRoot: string, person: string, host: LidReturnHost): void {
  for (const directory of bundlesOf(handoffRoot, person)) {
    try {
      const bundle = readLidHandoff(directory, host.atRest?.read)?.bundle;
      if (bundle?.person === person && bundle.botId && !host.threadOpen({ person, botId: bundle.botId, threadId: bundle.threadId })) removeBundle(directory);
    } catch {
      // An unreadable folder is not a bundle of this person's to judge.
    }
  }
}

function idDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isLidId(entry.name)).map((entry) => entry.name);
  } catch {
    return [];
  }
}

export async function returnBundle(directory: string, input: LidReturnInput, answers: Context["answers"]): Promise<void> {
  const atRest = input.host?.atRest;
  const read = readLidHandoff(directory, atRest?.read);
  if (!read) return;
  const { bundle } = read;
  // The folders are this person's, this conversation's and this computer's; the record must say so too.
  if (bundle.person !== input.person || bundle.computerId !== input.computerId || bundle.threadId !== basename(dirname(dirname(directory))) || !bundle.botId || !bundle.returns) return;
  const where = { person: input.person, botId: bundle.botId, threadId: bundle.threadId };
  const journal = loadJournal(directory, atRest);
  // A reconnect while still online belongs to the same wake.
  if (journal.denied === input.wakeId && input.access() === "ask") return;
  const context: Context = { botId: bundle.botId, threadId: bundle.threadId, answers };
  const send = (operation: DesktopBridgeOperation) => input.send(operation, context).catch((error: unknown) => { throw new Unreachable(error); });
  const texts = new Map(read.workspace.map((file) => [file.path, file.text]));
  const save = () => saveJournal(directory, journal, bundle.threadId, atRest);
  const note = (file: LidFileReturn, state: FileState) => {
    journal.files[file.path] = { ...journal.files[file.path], ...state };
    save();
  };
  /** The rule that holds this write at this path, or null: it may go. */
  const review = async (file: LidFileReturn, path: string, content: string): Promise<HeldBy | null> => {
    const write: LidWrite = { ...where, path, content, ...(file.encoding ? { encoding: file.encoding } : {}) };
    const rule = input.host?.rule?.(write) ?? null;
    if (!rule) return null;
    if (rule.behavior === "deny") return { ...rule, path };
    // Their no to this rule's card for this very path is not asked again at each connection.
    const before = journal.files[file.path]?.rule;
    if (before?.behavior === "ask" && before.id === rule.id && before.path === path) return before;
    // No card for a write the computer's own setting will not take.
    const answer = input.host?.ask && input.access() !== "never" ? await input.host.ask({ ...write, computer: input.computer, rule }) : "timeout";
    if (answer === "allow") return null;
    if (answer === "deny") return { ...rule, path };
    throw new Unanswered();
  };
  /** Still there, and still this person's to read. */
  const open = () => !input.host || input.host.threadOpen(where);
  let closed = false;
  try {
    for (const file of bundle.returns) {
      const state = journal.files[file.path] ?? {};
      if (state.at !== undefined || state.refused !== undefined) continue;
      // The conversation was deleted meanwhile: nothing more is written, said or kept.
      if (!open()) { closed = true; break; }
      const text = texts.get(file.path) ?? "";
      const outcome = await returnFile({ send, chunks: input.chunks, platform: input.platform, note: (next) => note(file, next), review: (path) => review(file, path, text) }, file, text, state);
      journal.files[file.path] = settled(journal.files[file.path] ?? {}, outcome);
      // A write that went through is their yes: an earlier no to the computer's card is over.
      if (!("rule" in outcome)) { delete journal.denied; delete journal.deniedTold; }
      save();
    }
  } catch (error) {
    if (error instanceof Unreachable && error.code === "access_denied") { journal.denied = input.wakeId; save(); }
    else if (!(error instanceof Unanswered)) throw error;
  } finally {
    if (!closed && open()) tell(journal, bundle.returns, input, where, save);
  }
  const left = bundle.returns.filter((file) => journal.files[file.path]?.at === undefined);
  if (closed || left.length === 0) { removeBundle(directory); return; }
  if (left.length === bundle.returns.length) return;
  // What is back on the computer does not stay on the server because another file waits.
  keepLidFiles(directory, bundle, new Set(left.map((file) => file.path)));
  atRest?.note(join(directory, LID_BUNDLE_FILE), bundle.threadId);
  for (const file of bundle.returns) if (!left.includes(file)) delete journal.files[file.path];
  save();
}

/** A file's notes after one try. A rule that still holds it on the same path
 * was already said; anything else is news. */
function settled(before: FileState, outcome: { at: string } | { refused: string } | { rule: HeldBy }): FileState {
  const { rule: held, told, ...rest } = before;
  if (!("rule" in outcome)) return { ...rest, ...outcome };
  const same = held !== undefined && held.id === outcome.rule.id && held.behavior === outcome.rule.behavior && held.path === outcome.rule.path;
  return { ...rest, rule: outcome.rule, ...(same && told ? { told } : {}) };
}

type FileRun = {
  send: (operation: DesktopBridgeOperation) => Promise<unknown>;
  platform: string;
  chunks?: boolean;
  note: (state: FileState) => void;
  /** The rule that holds a write at this path, or null. */
  review: (path: string) => Promise<HeldBy | null>;
};

/** A reconnect starts the file from zero. Only its final chunk can publish it. */
async function publish(run: FileRun, path: string, file: LidFileReturn, text: string, bytes: Buffer) {
  if (!run.chunks || bytes.length <= 1024 * 1024) {
    return desktopToolResult(await run.send({ action: "write_file", path, content: text, encoding: file.encoding ?? "utf8", exclusive: true }));
  }
  const transferId = randomUUID();
  const size = 512 * 1024;
  for (let offset = 0; ; offset += size) {
    const final = offset + size >= bytes.length;
    const result = desktopToolResult(await run.send({
      action: "write_file", path, exclusive: true, encoding: "base64", transferId, offset, final,
      content: bytes.subarray(offset, offset + size).toString("base64"),
    }));
    if (result.isError || final) return result;
  }
}

/** One file: created at its own path, or beside it when that name is taken. */
async function returnFile(run: FileRun, file: LidFileReturn, text: string, state: FileState): Promise<{ at: string } | { refused: string } | { rule: HeldBy }> {
  const refusal = destinationRefusal(file.to, run.platform);
  if (refusal) return { refused: refusal };
  const bytes = Buffer.from(text, file.encoding === "base64" ? "base64" : "utf8");
  let n = state.n ?? 1;
  let candidate = state.intended ?? file.to;
  // A copy this very job may already have made: an earlier return noted this
  // name before it was cut, or the computer had taken the bot's own write.
  let own = state.intended !== undefined || file.sent === true;
  for (;;) {
    // The rules judge the path about to be written, the name beside a taken one too.
    const held = await run.review(candidate);
    if (held) return { rule: held };
    run.note({ intended: candidate, n });
    const result = await publish(run, candidate, file, text, bytes);
    if (!result.isError) return (await sameOnComputer(run, candidate, bytes)) ? { at: candidate } : { refused: MISMATCH };
    const said = result.content[0]?.type === "text" ? result.content[0].text : "";
    if (!/^EEXIST\b/.test(said)) return { refused: plain(said) || "the computer refused the write" };
    if (own && await sameOnComputer(run, candidate, bytes)) return { at: candidate };
    own = false;
    n += 1;
    if (n > SIBLINGS) return { refused: "no free name beside the file that is there" };
    candidate = sibling(file.to, n);
  }
}

/** Whether the file at `path` on the computer holds exactly these bytes. */
async function sameOnComputer(run: FileRun, path: string, bytes: Buffer): Promise<boolean> {
  try {
    const there = await pullDesktopFile(op => run.send(run.chunks ? { ...op, returnRead: true } : op), path, bytes.length);
    return there.length === bytes.length && sha256(there) === sha256(bytes);
  } catch (error) {
    if (error instanceof Unreachable) throw error;
    // Not readable, not a file, or larger than what was sent: not this file.
    return false;
  }
}

/** Why a path is not sent to this computer at all, or null. */
function destinationRefusal(to: string, platform: string): string | null {
  if (platform !== "win32") return null;
  const reserved = to.split(/[/\\]/).find((part) => isWindowsReservedName(part));
  return reserved ? `"${plain(reserved)}" is a reserved device name on Windows` : null;
}

/** name-2.ext, name-3.ext beside the file, in the path's own separators. */
function sibling(to: string, n: number): string {
  const slash = Math.max(to.lastIndexOf("/"), to.lastIndexOf("\\"));
  const base = to.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  return to.slice(0, slash + 1) + (dot > 0 ? `${base.slice(0, dot)}-${n}${base.slice(dot)}` : `${base}-${n}`);
}

/** Say once what this run changed: what landed, what was refused, what waits. */
function tell(journal: Journal, returns: readonly LidFileReturn[], input: LidReturnInput, where: { person: string; botId: string; threadId: string }, save: () => void): void {
  const report: LidReturnReport = { computer: input.computer, returned: [], keptBoth: [], refused: [] };
  const fresh: FileState[] = [];
  for (const file of returns) {
    const state = journal.files[file.path];
    if (!state || state.told) continue;
    if (state.at === file.to) report.returned.push(file.to);
    else if (state.at !== undefined) report.keptBoth.push({ existing: file.to, returned: state.at });
    else if (state.refused !== undefined) report.refused.push({ path: file.to, reason: state.refused });
    else if (state.rule !== undefined) (report.ruled ??= []).push({ path: state.rule.path, id: state.rule.id, rule: state.rule.words, ...(state.rule.org ? { org: true as const } : {}), ...(state.rule.own ? { own: true as const } : {}), ...(state.rule.behavior === "ask" ? { asked: true as const } : {}) });
    else continue;
    fresh.push(state);
  }
  const denied = journal.denied === input.wakeId && !journal.deniedTold;
  const waits = (state: FileState | undefined) => state?.at === undefined && state?.refused === undefined && state?.rule === undefined;
  if (denied) report.denied = returns.filter((file) => waits(journal.files[file.path])).length;
  if (fresh.length === 0 && !denied) return;
  try { input.host?.announce({ ...where, report }); } catch { /* the files are back either way */ }
  for (const state of fresh) state.told = true;
  if (denied) journal.deniedTold = true;
  try { save(); } catch { /* the bundle is gone, or goes next */ }
}

// oxlint-disable-next-line no-control-regex
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function loadJournal(directory: string, atRest: LidAtRest | undefined): Journal {
  try {
    const file = join(directory, JOURNAL_FILE);
    const raw = JSON.parse(atRest ? atRest.read(file) : readFileSync(file, "utf8")) as Partial<Journal> | null;
    const files: Record<string, FileState> = {};
    for (const [path, value] of Object.entries(raw?.files && typeof raw.files === "object" ? raw.files : {})) {
      const state = value as FileState | null;
      if (!state || typeof state !== "object") continue;
      files[path] = {
        ...(typeof state.intended === "string" ? { intended: state.intended } : {}),
        ...(typeof state.n === "number" && Number.isSafeInteger(state.n) && state.n >= 1 ? { n: state.n } : {}),
        ...(typeof state.at === "string" ? { at: state.at } : {}),
        ...(typeof state.refused === "string" ? { refused: state.refused } : {}),
        ...(heldBy(state.rule) ? { rule: heldBy(state.rule)! } : {}),
        ...(state.told === true ? { told: true as const } : {}),
      };
    }
    return { files, ...(typeof raw?.denied === "string" ? { denied: raw.denied } : {}), ...(raw?.deniedTold === true ? { deniedTold: true as const } : {}) };
  } catch {
    return { files: {} };
  }
}

/** A stored rule, read back whole or not at all. */
function heldBy(value: unknown): HeldBy | null {
  const rule = value as Partial<HeldBy> | null;
  if (!rule || typeof rule !== "object" || typeof rule.id !== "string" || typeof rule.words !== "string" || typeof rule.path !== "string") return null;
  if (rule.behavior !== "deny" && rule.behavior !== "ask") return null;
  return { id: rule.id, behavior: rule.behavior, words: rule.words, path: rule.path, ...(rule.org === true ? { org: true as const } : {}), ...(rule.own === true ? { own: true as const } : {}) };
}

/** The notes name paths of the person's computer: conversation content,
 * sealed under its key once written, like the bundle itself. */
function saveJournal(directory: string, journal: Journal, threadId: string, atRest: LidAtRest | undefined): void {
  const file = join(directory, JOURNAL_FILE);
  writeFileAtomic(file, `${JSON.stringify(journal)}\n`, { mode: 0o600 });
  atRest?.note(file, threadId);
}
