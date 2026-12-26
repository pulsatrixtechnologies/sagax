// A computer reconnected: the bundles its sleep left (lid-capture.ts) go
// back, each file to the full path its bot named [D-20261219-018].
//
// - Only the bundles of this person AND this computer: the folder is theirs,
//   and the record inside must name both.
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
// - A file the computer refuses is said and not sent again; the files after
//   it still go. An unreachable computer leaves the bundle for next time.
// - What came back, under which name, is said once in the conversation.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { isWindowsReservedName } from "../../shared/windows-reserved-name.ts";
import { writeFileAtomic } from "../atomic.ts";
import { readLidHandoff, type LidFileReturn } from "../lid-handoff.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";
import { desktopToolResult, pullDesktopFile } from "./desktop-tool-result.ts";
import { personHandoffRoot } from "./lid-capture.ts";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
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
  /** Files the computer did not take, with its reason. */
  refused: Array<{ path: string; reason: string }>;
  /** Files that wait on the server because the person answered no to the card. */
  denied?: number;
};

/** The conversation side of a return, given by the server (lid-return-host.ts). */
export type LidReturnHost = {
  /** Whether this conversation is still there and still this person's to read. */
  threadOpen(input: { person: string; botId: string; threadId: string }): boolean;
  /** One line in the conversation. */
  announce(input: { person: string; botId: string; threadId: string; report: LidReturnReport }): void;
};

type Context = { botId: string; threadId: string; answers: Map<string, Promise<boolean>> };

export type LidReturnInput = {
  handoffRoot: string;
  person: string;
  computerId: string;
  /** The computer's name and platform, from its live registration. */
  computer: string;
  platform: string;
  /** The person's setting for this computer, read when it is needed. */
  access: () => "always" | "ask" | "never";
  /** The bridge's request route, on this computer's live registration. */
  send: (operation: DesktopBridgeOperation, context: Context) => Promise<unknown>;
  host?: LidReturnHost;
};

type FileState = { intended?: string; n?: number; at?: string; refused?: string; told?: true };
type Journal = { files: Record<string, FileState>; denied?: true; deniedTold?: true };

/** The computer could not be reached, or the person's setting refused it. */
class Unreachable extends Error {
  readonly code: unknown;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.code = (cause as { code?: unknown } | null)?.code;
  }
}

/** Return this person's bundles for this computer. One bundle that fails
 * never stops the next. */
export async function returnSleepWork(input: LidReturnInput): Promise<void> {
  for (const directory of bundlesOf(input.handoffRoot, input.person, input.computerId)) {
    try {
      await returnBundle(directory, input);
    } catch {
      // Left as it is: the next connection takes it up where its notes say.
    }
  }
}

/** The bundle folders of one person, for one of their computers or all. */
export function bundlesOf(handoffRoot: string, person: string, computerId?: string): string[] {
  const root = personHandoffRoot(handoffRoot, person);
  const out: string[] = [];
  for (const computer of computerId === undefined ? idDirs(root) : ID.test(computerId) ? [computerId] : []) {
    for (const turn of idDirs(join(root, computer))) out.push(join(root, computer, turn));
  }
  return out.sort();
}

/** The computers one person has bundles for. */
export function computersWithBundles(handoffRoot: string, person: string): string[] {
  return idDirs(personHandoffRoot(handoffRoot, person));
}

/** Everything kept for one person, or for one of their computers. */
export function removeBundles(handoffRoot: string, person: string, computerId?: string): void {
  const root = personHandoffRoot(handoffRoot, person);
  if (computerId !== undefined && !ID.test(computerId)) return;
  rmSync(computerId === undefined ? root : join(root, computerId), { recursive: true, force: true });
}

/** A person connected: their bundles whose conversation is gone, or no
 * longer theirs to read, are removed, whichever computer they wait for. */
export function removeClosedBundles(handoffRoot: string, person: string, host: LidReturnHost): void {
  for (const directory of bundlesOf(handoffRoot, person)) {
    try {
      const bundle = readLidHandoff(directory)?.bundle;
      if (bundle?.person === person && bundle.botId && !host.threadOpen({ person, botId: bundle.botId, threadId: bundle.threadId })) {
        rmSync(directory, { recursive: true, force: true });
      }
    } catch {
      // An unreadable folder is not a bundle of this person's to judge.
    }
  }
}

function idDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && ID.test(entry.name)).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function returnBundle(directory: string, input: LidReturnInput): Promise<void> {
  const read = readLidHandoff(directory);
  if (!read) return;
  const { bundle } = read;
  // The folder is this person's and this computer's; the record must say so too.
  if (bundle.person !== input.person || bundle.computerId !== input.computerId || !bundle.botId || !bundle.returns) return;
  const where = { person: input.person, botId: bundle.botId, threadId: bundle.threadId };
  const journal = loadJournal(directory);
  // Their no to the card stands until they change the computer's setting.
  if (journal.denied && input.access() === "ask") return;
  const context: Context = { botId: bundle.botId, threadId: bundle.threadId, answers: new Map() };
  const send = (operation: DesktopBridgeOperation) => input.send(operation, context).catch((error: unknown) => { throw new Unreachable(error); });
  const texts = new Map(read.workspace.map((file) => [file.path, file.text]));
  const note = (file: LidFileReturn, state: FileState) => {
    journal.files[file.path] = { ...journal.files[file.path], ...state };
    saveJournal(directory, journal);
  };
  try {
    for (const file of bundle.returns) {
      const state = journal.files[file.path] ?? {};
      if (state.at !== undefined || state.refused !== undefined) continue;
      const outcome = await returnFile({ send, platform: input.platform, note: (next) => note(file, next) }, file, texts.get(file.path) ?? "", state);
      note(file, outcome);
      if (journal.denied) { delete journal.denied; delete journal.deniedTold; saveJournal(directory, journal); }
    }
  } catch (error) {
    if (!(error instanceof Unreachable) || error.code !== "access_denied") throw error;
    journal.denied = true;
    saveJournal(directory, journal);
  } finally {
    tell(directory, journal, bundle.returns, input, where);
  }
  if (bundle.returns.every((file) => journal.files[file.path]?.at !== undefined || journal.files[file.path]?.refused !== undefined)) {
    rmSync(directory, { recursive: true, force: true });
  }
}

type FileRun = {
  send: (operation: DesktopBridgeOperation) => Promise<unknown>;
  platform: string;
  note: (state: FileState) => void;
};

/** One file: created at its own path, or beside it when that name is taken. */
async function returnFile(run: FileRun, file: LidFileReturn, text: string, state: FileState): Promise<{ at: string } | { refused: string }> {
  const refusal = destinationRefusal(file.to, run.platform);
  if (refusal) return { refused: refusal };
  const bytes = Buffer.from(text, file.encoding === "base64" ? "base64" : "utf8");
  let n = state.n ?? 1;
  let candidate = state.intended ?? file.to;
  // A copy this very job may already have made: an earlier return noted this
  // name before it was cut, or the computer had taken the bot's own write.
  let own = state.intended !== undefined || file.sent === true;
  for (;;) {
    run.note({ intended: candidate, n });
    const result = desktopToolResult(await run.send({ action: "write_file", path: candidate, content: text, encoding: file.encoding ?? "utf8", exclusive: true }));
    if (!result.isError) return (await sameOnComputer(run.send, candidate, bytes)) ? { at: candidate } : { refused: MISMATCH };
    const said = result.content[0]?.type === "text" ? result.content[0].text : "";
    if (!/^EEXIST\b/.test(said)) return { refused: plain(said) || "the computer refused the write" };
    if (own && await sameOnComputer(run.send, candidate, bytes)) return { at: candidate };
    own = false;
    n += 1;
    if (n > SIBLINGS) return { refused: "no free name beside the file that is there" };
    candidate = sibling(file.to, n);
  }
}

/** Whether the file at `path` on the computer holds exactly these bytes. */
async function sameOnComputer(send: FileRun["send"], path: string, bytes: Buffer): Promise<boolean> {
  try {
    const there = await pullDesktopFile(send, path, bytes.length);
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
function tell(directory: string, journal: Journal, returns: readonly LidFileReturn[], input: LidReturnInput, where: { person: string; botId: string; threadId: string }): void {
  const report: LidReturnReport = { computer: input.computer, returned: [], keptBoth: [], refused: [] };
  const fresh: FileState[] = [];
  for (const file of returns) {
    const state = journal.files[file.path];
    if (!state || state.told) continue;
    if (state.at === file.to) report.returned.push(file.to);
    else if (state.at !== undefined) report.keptBoth.push({ existing: file.to, returned: state.at });
    else if (state.refused !== undefined) report.refused.push({ path: file.to, reason: state.refused });
    else continue;
    fresh.push(state);
  }
  const denied = journal.denied === true && !journal.deniedTold;
  if (denied) report.denied = returns.filter((file) => journal.files[file.path]?.at === undefined && journal.files[file.path]?.refused === undefined).length;
  if (fresh.length === 0 && !denied) return;
  try { input.host?.announce({ ...where, report }); } catch { /* the files are back either way */ }
  for (const state of fresh) state.told = true;
  if (denied) journal.deniedTold = true;
  try { saveJournal(directory, journal); } catch { /* the bundle is gone, or goes next */ }
}

// oxlint-disable-next-line no-control-regex
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function loadJournal(directory: string): Journal {
  try {
    const raw = JSON.parse(readFileSync(join(directory, JOURNAL_FILE), "utf8")) as Partial<Journal> | null;
    const files: Record<string, FileState> = {};
    for (const [path, value] of Object.entries(raw?.files && typeof raw.files === "object" ? raw.files : {})) {
      const state = value as FileState | null;
      if (!state || typeof state !== "object") continue;
      files[path] = {
        ...(typeof state.intended === "string" ? { intended: state.intended } : {}),
        ...(typeof state.n === "number" && Number.isSafeInteger(state.n) && state.n >= 1 ? { n: state.n } : {}),
        ...(typeof state.at === "string" ? { at: state.at } : {}),
        ...(typeof state.refused === "string" ? { refused: state.refused } : {}),
        ...(state.told === true ? { told: true as const } : {}),
      };
    }
    return { files, ...(raw?.denied === true ? { denied: true as const } : {}), ...(raw?.deniedTold === true ? { deniedTold: true as const } : {}) };
  } catch {
    return { files: {} };
  }
}

function saveJournal(directory: string, journal: Journal): void {
  writeFileAtomic(join(directory, JOURNAL_FILE), `${JSON.stringify(journal)}\n`, { mode: 0o600 });
}
