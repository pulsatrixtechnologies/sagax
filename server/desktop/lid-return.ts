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
import { lidParts, LID_BUNDLE_FILE, isLidId, keepLidFiles, readLidHeader, type LidAtRest, type LidFileReturn } from "../lid-handoff.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";
import { desktopToolResult, PULL_CHUNK, text as resultText } from "./desktop-tool-result.ts";
import type { Context, LidReturnHost, LidReturnInput, LidReturnReport, LidRule, LidWrite } from "./lid-return-types.ts";
export type { LidReturnHost, LidReturnInput, LidReturnReport, LidRule, LidWrite } from "./lid-return-types.ts";
import { reviewGroups, type ReturnCards } from "./lid-return-groups.ts";
import { personHandoffRoot } from "./lid-capture.ts";

const JOURNAL_FILE = "return.json";
/** How many names are tried beside a taken one. */
const SIBLINGS = 999;
const MISMATCH = "the copy on the computer does not read back as sent";

/** The rule that keeps a file on the server, and the path it judged. */
type HeldBy = LidRule & { path: string };
type FileState = { declined?: boolean; saved?: boolean; queued?: boolean; again?: boolean; intended?: string; n?: number; at?: string; refused?: string; rule?: HeldBy; told?: true };
type Journal = { files: Record<string, FileState>; denied?: string; deniedTold?: true; updateTold?: true };

/** The computer could not be reached, or the person's setting refused it. */
class Unreachable extends Error {
  readonly code: unknown;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.code = (cause as { code?: unknown } | null)?.code;
  }
}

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
export function removeBundle(directory: string): void {
  rmSync(directory, { recursive: true, force: true });
  for (const parent of [dirname(directory), dirname(dirname(directory))]) {
    try { rmdirSync(parent); } catch { return; }
  }
}

/** A person connected: their bundles whose conversation is gone, or no
 * longer theirs to read, are removed, whichever computer they wait for. */
export function removeClosedBundles(handoffRoot: string, person: string, host: LidReturnHost, removed?: (directory: string) => void): void {
  for (const directory of bundlesOf(handoffRoot, person)) {
    try {
      const bundle = readLidHeader(directory, host.atRest?.read)?.bundle;
      if (bundle?.person === person && bundle.botId && !host.threadOpen({ person, botId: bundle.botId, threadId: bundle.threadId })) { removed?.(directory); removeBundle(directory); }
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

export async function returnBundle(directory: string, input: LidReturnInput, answers: Context["answers"], cards: ReturnCards = new Map()): Promise<void> {
  const atRest = input.host?.atRest;
  const read = readLidHeader(directory, atRest?.read);
  if (!read) return;
  const { bundle } = read;
  // The folders are this person's, this conversation's and this computer's; the record must say so too.
  if (bundle.person !== input.person || bundle.computerId !== input.computerId || bundle.threadId !== basename(dirname(dirname(directory))) || !bundle.botId || !bundle.returns) return;
  const where = { person: input.person, botId: bundle.botId, threadId: bundle.threadId };
  const journal = loadJournal(directory, atRest);
  const context: Context = { botId: bundle.botId, threadId: bundle.threadId, answers };
  const send = (operation: DesktopBridgeOperation) => input.send(operation, context).catch((error: unknown) => { throw new Unreachable(error); });

  const save = () => saveJournal(directory, journal, bundle.threadId, atRest);
  const note = (file: LidFileReturn, state: FileState) => {
    journal.files[file.path] = { ...journal.files[file.path], ...state };
    if (state.intended !== undefined) delete journal.files[file.path]!.rule;
    save();
  };
  const open = () => !input.host || input.host.threadOpen(where);
  const settle = (interrupted = false) => {
    if (!input.settled) return;
    const readable = open();
    for (const file of bundle.returns ?? []) {
      const state = journal.files[file.path];
      if (interrupted && readable && !state?.at && !state?.refused && !state?.rule) continue;
      input.settled(file.to, readable ? state?.at : undefined);
    }
  };
  if (!open()) { settle(); removeBundle(directory); return; }
  if (input.updateRequired) {
    settle();
    if (!journal.updateTold && bundle.returns.some(file => !journal.files[file.path]?.at)) {
      input.host?.announce({ ...where, report: { computer: input.computer, returned: [], keptBoth: [], refused: [], updateRequired: true } });
      journal.updateTold = true;
      save();
    }
    return;
  }
  // A reconnect while still online belongs to the same wake.
  if (!input.selected && journal.denied === input.wakeId && input.access() === "ask") {
    tell(journal, bundle.returns, input, where, save);
    const queued = bundle.returns.filter(file => journal.files[file.path]?.queued);
    if (!queued.length) return;
    input = { ...input, selected: new Set(queued.map(file => file.path)) };
  }
  const candidates = bundle.returns.flatMap(file => {
    const state = journal.files[file.path];
    if (input.selected && !input.selected.has(file.path)) return [];
    const upgraded = input.chunked && /1 MiB|older app/i.test(state?.refused ?? "");
    if (state?.at !== undefined || state?.saved || (state?.refused !== undefined && !state.queued && !upgraded)) return [];
    const meta = bundle.workspaceFiles.find(item => item.path === file.path)!;
    const parts = () => lidParts(directory, meta, atRest?.read);
    const write: LidWrite = { ...where, startedBy: file.startedBy, path: state?.rule?.path ?? state?.intended ?? file.to, content: meta.parts ? "" : parts().next().value ?? "", ...(meta.parts ? { parts } : {}), ...(file.encoding ? { encoding: file.encoding } : {}) };
    return [{ file, write, before: state?.queued ? undefined : state?.rule }];
  });
  // Record a no for the whole list before another write can lose its connection.
  const eligible = candidates.filter(({ write }) => !destinationRefusal(write.path, input.platform));
  const review = await reviewGroups(input, eligible, (writes, rule) => {
    if (!open()) return;
    const declined = new Set(writes);
    for (const { file, write } of eligible) {
      if (declined.has(write)) journal.files[file.path] = settled(journal.files[file.path] ?? {}, { rule: { ...rule, path: write.path } });
    }
    save();
  }, cards, JSON.stringify([bundle.sequence, bundle.writtenAt]));
  let interrupted = false;
  let closed = false;
  try {
    for (const candidate of candidates) {
      const { file, write } = candidate;
      const state = journal.files[file.path] ?? {};
      // The conversation was deleted meanwhile: nothing more is written, said or kept.
      if (!open()) { closed = true; break; }
      const outcome = await returnFile({ send, access: input.access, platform: input.platform, note: (next) => note(file, next), review: (path) => review(candidate, path), open }, file, write, state, input.chunked);
      if (!outcome) {
        if (state.queued && open()) note(file, { queued: false, again: true, declined: true });
        continue;
      }
      journal.files[file.path] = settled(journal.files[file.path] ?? {}, outcome);
      // A write that went through is their yes: an earlier no to the computer's card is over.
      if (!input.selected && !("rule" in outcome)) { delete journal.denied; delete journal.deniedTold; }
      save();
    }
  } catch (error) {
    if (error instanceof Unreachable && (error.code === "access_denied" || error.code === "access_never")) {
      journal.denied = input.wakeId;
      for (const { file } of candidates) {
        const state = journal.files[file.path] ??= {};
        if (state.at || state.rule && !state.queued) continue;
        if (state.queued) {
          state.again = true;
          delete state.queued;
          delete state.refused;
          delete state.rule;
        }
        state.declined = true;
      }
      save();
    }
    else { interrupted = true; throw error; }
  } finally {
    try {
      if (!closed && open()) tell(journal, bundle.returns, input, where, save);
    } finally {
      settle(interrupted);
    }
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
  const { rule: held, told, refused: _refused, declined: _declined, queued, ...rest } = before;
  if (queued) rest.again = true;
  if (!("rule" in outcome)) return { ...rest, ...outcome };
  const same = held !== undefined && held.id === outcome.rule.id && held.behavior === outcome.rule.behavior && held.path === outcome.rule.path;
  return { ...rest, rule: outcome.rule, ...(same && told ? { told } : {}) };
}

type FileRun = {
  access: LidReturnInput["access"];
  send: (operation: DesktopBridgeOperation) => Promise<unknown>;
  platform: string;
  note: (state: FileState) => void;
  /** The rule that holds a write at this path, or null. */
  open: () => boolean;
  review: (path: string) => Promise<HeldBy | "timeout" | null>;
};

/** One file: created at its own path, or beside it when that name is taken. */
async function returnFile(run: FileRun, file: LidFileReturn, write: LidWrite, state: FileState, chunked?: boolean): Promise<{ at: string } | { refused: string } | { rule: HeldBy } | undefined> {
  const refusal = destinationRefusal(file.to, run.platform);
  if (refusal) return { refused: refusal };
  const encoding = file.encoding ?? "utf8";
  const parts = write.parts ?? (() => [write.content]);
  const digest = createHash("sha256");
  let size = 0;
  for (const part of parts()) {
    const bytes = Buffer.from(part, encoding);
    size += bytes.length;
    digest.update(bytes);
  }
  const expected = digest.digest("hex");
  const put = async (path: string) => {
    if (!chunked || (!write.parts && size <= 1_048_576)) {
      if (size > 1_048_576) return resultText("Older app: 1 MiB per write", true);
      return desktopToolResult(await run.send({ action: "write_file", path, content: [...parts()].join(""), encoding, exclusive: true }));
    }
    const transfer = randomUUID();
    let position = 0;
    for (const part of parts()) {
      const bytes = Buffer.from(part, encoding);
      for (let start = 0; start < bytes.length; start += PULL_CHUNK) {
        if (!run.open()) throw new Unreachable("Conversation closed");
        const chunk = bytes.subarray(start, start + PULL_CHUNK);
        const result = desktopToolResult(await run.send({ action: "write_file", path, content: chunk.toString("base64"), encoding: "base64", exclusive: true, transfer, position, final: position + chunk.length === size }));
        if (result.isError) return result;
        position += chunk.length;
      }
    }
    return resultText("ok");
  };
  // A separate rule may have held the next sibling before it was tried.
  // Resume there without replaying the original path's approval.
  let candidate = state.rule?.path ?? state.intended ?? file.to;
  let n = (state.n ?? 1) + (candidate === (state.intended ?? file.to) ? 0 : 1);
  // A copy this very job may already have made: an earlier return noted this
  // name before it was cut, or the computer had taken the bot's own write.
  let own = state.intended === candidate || (candidate === file.to && file.sent === true);
  for (;;) {
    // The rules judge the path about to be written, the name beside a taken one too.
    const held = await run.review(candidate);
    if (held === "timeout" || !run.open()) return;
    if (held) {
      if (held.behavior === "deny" && run.access() === "always" && file.sent && candidate === file.to && await sameOnComputer(run.send, candidate, size, expected)) return { at: candidate };
      return { rule: held };
    }
    run.note({ intended: candidate, n });
    const result = await put(candidate);
    if (!result.isError) return (await sameOnComputer(run.send, candidate, size, expected)) ? { at: candidate } : { refused: MISMATCH };
    const said = result.content[0]?.type === "text" ? result.content[0].text : "";
    if (!/^EEXIST\b/.test(said)) return { refused: plain(said) || "the computer refused the write" };
    if (own && await sameOnComputer(run.send, candidate, size, expected)) return { at: candidate };
    own = false;
    n += 1;
    if (n > SIBLINGS) return { refused: "no free name beside the file that is there" };
    candidate = sibling(file.to, n);
  }
}

/** Whether the file at `path` on the computer holds exactly these bytes. */
async function sameOnComputer(send: FileRun["send"], path: string, size: number, expected: string): Promise<boolean> {
  try {
    const digest = createHash("sha256");
    let offset = 0;
    for (;;) {
      const read = desktopToolResult(await send({ action: "read_file", path, encoding: "base64", offset, max_bytes: PULL_CHUNK }));
      const first = read.content[0];
      if (read.isError || first?.type !== "text") return false;
      const more = /\n\[(\d+) more bytes; read again with offset (\d+)\]$/.exec(first.text);
      const data = Buffer.from(more ? first.text.slice(0, more.index) : first.text, "base64");
      digest.update(data);
      offset += data.length;
      if (!more) return offset === size && digest.digest("hex") === expected;
      if (!data.length || Number(more[2]) !== offset || offset + Number(more[1]) !== size) return false;
    }
  } catch (error) {
    if (error instanceof Unreachable) throw error;
    // Not readable, not a file, or larger than what was sent: not this file.
    return false;
  }
}

/** Why a path is not sent to this computer at all, or null. */
function destinationRefusal(to: string, platform: string): string | null {
  if (to.endsWith("/") || (platform === "win32" && to.endsWith("\\"))) return "The destination is a folder.";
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
  // Leave the settled entries untold if the conversation store fails.
  // The next connection retries the announcement without another write.
  input.host?.announce({ ...where, report });
  for (const state of fresh) state.told = true;
  if (denied) journal.deniedTold = true;
  try { save(); } catch { /* the bundle is gone, or goes next */ }
}

// oxlint-disable-next-line no-control-regex
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);



export function loadJournal(directory: string, atRest: LidAtRest | undefined): Journal {
  try {
    const file = join(directory, JOURNAL_FILE);
    const raw = JSON.parse(atRest ? atRest.read(file) : readFileSync(file, "utf8")) as Partial<Journal> | null;
    const files: Record<string, FileState> = {};
    for (const [path, value] of Object.entries(raw?.files && typeof raw.files === "object" ? raw.files : {})) {
      const state = value as FileState | null;
      if (!state || typeof state !== "object") continue;
      files[path] = {
        ...(state.declined === true ? { declined: true } : {}),
        ...(state.saved === true ? { saved: true } : {}),
        ...(state.queued === true ? { queued: true } : {}),
        ...(state.again === true ? { again: true } : {}),
        ...(typeof state.intended === "string" ? { intended: state.intended } : {}),
        ...(typeof state.n === "number" && Number.isSafeInteger(state.n) && state.n >= 1 ? { n: state.n } : {}),
        ...(typeof state.at === "string" ? { at: state.at } : {}),
        ...(typeof state.refused === "string" ? { refused: state.refused } : {}),
        ...(heldBy(state.rule) ? { rule: heldBy(state.rule)! } : {}),
        ...(state.told === true ? { told: true as const } : {}),
      };
    }
    return { files, ...(raw?.updateTold === true ? { updateTold: true as const } : {}), ...(typeof raw?.denied === "string" ? { denied: raw.denied } : {}), ...(raw?.deniedTold === true ? { deniedTold: true as const } : {}) };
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
export function saveJournal(directory: string, journal: Journal, threadId: string, atRest: LidAtRest | undefined): void {
  const file = join(directory, JOURNAL_FILE);
  writeFileAtomic(file, `${JSON.stringify(journal)}\n`, { mode: 0o600 });
  atRest?.note(file, threadId);
}
