// When a device lid closes, the in-flight work is written where the
// always-on place can read it: workspace files, the partial result, a
// snapshot of the job queue, and a resume marker.
//
// Layout, under a handoff root:
//   <computerId>/<turnId>/bundle.json
//   <computerId>/<turnId>/resume.json
//   <computerId>/<turnId>/workspace/<relative path>
//
// resume.json is the marker. The directory is renamed into place only
// after every file is written, so a reader never sees a bundle without
// its marker. A later poll while the lid stays closed does not write
// again. Opening the lid leaves the directory where it is: taking the
// work back is a separate step (server/desktop/lid-return.ts). The sensor
// reports the lid; this module does not ask the operating system. The
// product's trigger is the computer's sleep (server/desktop/lid-capture.ts),
// which gives each person a root of their own, then each conversation a
// folder, and records where each file goes back. Folders are the server
// account's own (0700), files 0600. A bundle is conversation content: the
// server seals its files under the conversation's key once they are written
// (docs/content-encryption.md), so a reader is given the server's at-rest
// reader (LidAtRest, server/desktop/lid-return-host.ts). This module, and the
// bridge that loads it, cannot import the sealing module itself: its own
// imports reach the desktop bridge.

import { isTurnStart, type TurnStart } from "../shared/custom-rules.ts";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join, sep } from "node:path";

import { writeFileAtomic } from "./atomic.ts";

export const LID_HANDOFF_VERSION = 1;
export const LID_HANDOFF_DIR_NAME = "lid-handoff";
export const LID_BUNDLE_FILE = "bundle.json";
export const LID_MARKER_FILE = "resume.json";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
/** Whether a value is safe as one folder name of a bundle's path. */
export const isLidId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

/** How the server keeps a bundle at rest, as it keeps the rest of a
 * conversation (the pattern of server/turns/held-steers.ts): a file is
 * written, then noted for sealing under its conversation's key, and read
 * back through the at-rest reader. */
export interface LidAtRest {
  /** A file's text, opened when it is sealed. */
  read(path: string): string;
  /** A file just written: sealed under its conversation's key once idle. */
  note(path: string, threadId: string): void;
  /** Where bundles are kept and the files there, each with its conversation:
   * the sealer finds what an earlier run left. */
  register(root: string, files: () => Array<{ path: string; threadId: string }>): void;
}
type ReadText = LidAtRest["read"];
const plainText: ReadText = (path) => readFileSync(path, "utf8");

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}$/;

export type LidState = "open" | "closed" | "unknown";

export type LidHandoffCode =
  | "unsafe-id"
  | "unsafe-path"
  | "unsafe-job"
  | "duplicate-path"
  | "incomplete";

export class LidHandoffError extends Error {
  readonly code: LidHandoffCode;

  constructor(code: LidHandoffCode) {
    super(code);
    this.name = "LidHandoffError";
    this.code = code;
  }
}

export interface LidSensor {
  read(): LidState;
}

export interface WorkspaceFile {
  path: string;
  text: string;
}

export interface LidJob {
  id: string;
  kind: string;
  summary: string;
}

/** Work held on the device at the moment the lid closes. */
export interface DeviceWork {
  turnId: string;
  threadId: string;
  partialResult: string;
  workspaceFiles: readonly WorkspaceFile[];
  jobQueue: readonly LidJob[];
}

/** A device whose lid the test, or a later platform probe, can move. */
export interface SimulatedDevice {
  computerId: string;
  lid: "open" | "closed";
  work: DeviceWork | null;
}

/** Where one file of a sleep's bundle goes back on the computer. */
export interface LidFileReturn {
  /** The file's name under workspace/. */
  path: string;
  /** Its full path on the computer, as the bot's write named it. */
  to: string;
  /** This write’s desktop folder. Older bundles only have the full destination. */
  workingDirectory?: string;
  /** The stored text is the file's bytes in base64. */
  encoding?: "base64";
  /** The computer had taken the write before it slept: it may be on its disk. */
  sent?: true;
  startedBy?: TurnStart;
}

export interface LidHandoffBundle {
  version: typeof LID_HANDOFF_VERSION;
  reason: "lid-close";
  computerId: string;
  turnId: string;
  threadId: string;
  writtenAt: string;
  partialResult: string;
  jobQueue: LidJob[];
  workspaceFiles: Array<{ path: string; bytes: number; parts?: number }>;
  /** The signed-in person this work belongs to. Absent on a bundle written
   * before the sleep path recorded it. */
  person?: string;
  /** The bot whose turn was in progress. */
  botId?: string;
  /** The computer's sleep sequence this bundle was written on. */
  sequence?: number;
  /** One entry per workspace file: its own place on the computer. */
  returns?: LidFileReturn[];
}

export interface LidResumeMarker {
  version: typeof LID_HANDOFF_VERSION;
  status: "pending";
  reason: "lid-close";
  computerId: string;
  turnId: string;
  threadId: string;
  writtenAt: string;
  person?: string;
  botId?: string;
  sequence?: number;
}

export interface LidCloseResult {
  lid: LidState;
  wrote: boolean;
  directory: string | null;
  bundlePath: string | null;
  markerPath: string | null;
}

export interface ReadLidHandoff {
  bundle: LidHandoffBundle;
  marker: LidResumeMarker;
  workspace: WorkspaceFile[];
}

export function lidHandoffRoot(dataDir: string): string {
  if (typeof dataDir !== "string" || dataDir.trim() === "" || dataDir.includes("\0")) {
    throw new LidHandoffError("unsafe-path");
  }
  return join(dataDir, LID_HANDOFF_DIR_NAME);
}

/** Read the simulated device's lid and, on a close, write its handoff. */
export function observeSimulatedDevice(
  device: SimulatedDevice,
  previous: LidState,
  handoffRoot: string,
  now?: () => Date,
): LidCloseResult {
  return handoffOnLidChange({
    previous,
    sensor: { read: () => device.lid },
    computerId: device.computerId,
    work: device.work,
    handoffRoot,
    now,
  });
}

/**
 * Write the handoff only on the transition into "closed", and only when
 * the device is holding work. A thrown LidHandoffError means nothing new
 * was published; the caller keeps the previous lid so a corrected close
 * can try again.
 */
export function handoffOnLidChange(input: {
  previous: LidState;
  sensor: LidSensor;
  computerId: string;
  work: DeviceWork | null;
  handoffRoot: string;
  now?: () => Date;
  person?: string;
  botId?: string;
  sequence?: number;
  returns?: readonly LidFileReturn[];
}): LidCloseResult {
  const lid = input.sensor.read();
  const closedNow = input.previous !== "closed" && lid === "closed";
  if (!closedNow || !input.work) {
    return { lid, wrote: false, directory: null, bundlePath: null, markerPath: null };
  }
  const written = writeLidHandoff({
    computerId: input.computerId,
    work: input.work,
    handoffRoot: input.handoffRoot,
    now: input.now ?? (() => new Date()),
    person: input.person,
    botId: input.botId,
    sequence: input.sequence,
    returns: input.returns,
  });
  return { lid, wrote: true, ...written };
}

export function writeLidHandoff(input: {
  computerId: string;
  work: DeviceWork;
  handoffRoot: string;
  now: () => Date;
  person?: string;
  botId?: string;
  sequence?: number;
  returns?: readonly LidFileReturn[];
}): { directory: string; bundlePath: string; markerPath: string } {
  const computerId = assertId(input.computerId);
  const turnId = assertId(input.work.turnId);
  const threadId = assertId(input.work.threadId);
  if (typeof input.work.partialResult !== "string" || input.work.partialResult.includes("\0")) {
    throw new LidHandoffError("unsafe-path");
  }
  if (typeof input.handoffRoot !== "string" || input.handoffRoot.trim() === "" || input.handoffRoot.includes("\0")) {
    throw new LidHandoffError("unsafe-path");
  }
  const files = snapshotFiles(input.work.workspaceFiles);
  const jobQueue = snapshotJobs(input.work.jobQueue);
  const person = optionalId(input.person);
  const botId = optionalId(input.botId);
  const sequence = optionalSequence(input.sequence);
  const returns = optionalReturns(input.returns, files.map((file) => file.path));
  const writtenAt = input.now().toISOString();
  const bundle: LidHandoffBundle = {
    version: LID_HANDOFF_VERSION,
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt,
    partialResult: input.work.partialResult,
    jobQueue,
    workspaceFiles: files.map((file) => ({
      path: file.path,
      bytes: Buffer.byteLength(file.text, "utf8"),
    })),
    ...(person ? { person } : {}),
    ...(botId ? { botId } : {}),
    ...(sequence !== undefined ? { sequence } : {}),
    ...(returns ? { returns } : {}),
  };
  const marker: LidResumeMarker = {
    version: LID_HANDOFF_VERSION,
    status: "pending",
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt,
    ...(person ? { person } : {}),
    ...(botId ? { botId } : {}),
    ...(sequence !== undefined ? { sequence } : {}),
  };
  const directory = join(input.handoffRoot, computerId, turnId);
  publish(directory, (dir) => {
    for (const file of files) {
      const target = workspaceTarget(dir, file.path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      if (!returns || file.text.length <= PART) {
        writeFileAtomic(target, file.text, { mode: 0o600 });
        continue;
      }
      const meta = bundle.workspaceFiles.find(item => item.path === file.path)!;
      mkdirSync(target, { mode: 0o700 });
      let parts = 0;
      for (let start = 0; start < file.text.length;) {
        let end = Math.min(start + PART, file.text.length);
        if (end < file.text.length && /[\uD800-\uDBFF]/.test(file.text[end - 1]!)) end--;
        writeFileAtomic(join(target, String(parts++)), file.text.slice(start, end), { mode: 0o600 });
        start = end;
      }
      meta.parts = parts;
    }
    writeFileAtomic(join(dir, LID_BUNDLE_FILE), json(bundle), { mode: 0o600 });
    writeFileAtomic(join(dir, LID_MARKER_FILE), json(marker), { mode: 0o600 });
  });
  return {
    directory,
    bundlePath: join(directory, LID_BUNDLE_FILE),
    markerPath: join(directory, LID_MARKER_FILE),
  };
}

/** What the always-on place reads. Null when the marker or the bundle is
 * absent. `read`: the server's at-rest reader, for files it has sealed. */
export function readLidHandoff(directory: string, read: ReadText = plainText): ReadLidHandoff | null {
  const header = readLidHeader(directory, read);
  if (!header) return null;
  return { ...header, workspace: header.bundle.workspaceFiles.map(file => ({ path: file.path, text: [...lidParts(directory, file, read)].join("") })) };
}

// A multiple of four so base64 pieces decode independently.
const PART = 240_000;
export function* lidParts(directory: string, file: LidHandoffBundle["workspaceFiles"][number], read: ReadText = plainText) {
  if (!file.parts) { yield readWorkspaceFile(directory, file, read).text; return; }
  const dir = workspaceTarget(directory, file.path);
  if (!lstatSync(dir).isDirectory()) throw new LidHandoffError("incomplete");
  let bytes = 0;
  for (let i = 0; i < file.parts; i++) {
    const path = join(dir, String(i));
    if (!lstatSync(path).isFile()) throw new LidHandoffError("incomplete");
    const value = read(path);
    bytes += Buffer.byteLength(value);
    if (bytes > file.bytes || (i + 1 === file.parts && bytes !== file.bytes)) throw new LidHandoffError("incomplete");
    yield value;
  }
}

export function readLidHeader(directory: string, read: ReadText = plainText) {
  const markerRaw = readJsonFile(join(directory, LID_MARKER_FILE), read);
  const bundleRaw = readJsonFile(join(directory, LID_BUNDLE_FILE), read);
  if (markerRaw === undefined || bundleRaw === undefined) return null;
  const marker = parseMarker(markerRaw);
  const bundle = parseBundle(bundleRaw);
  if (!marker || !bundle || !sameHandoff(marker, bundle)) throw new LidHandoffError("incomplete");
  return { bundle, marker };
}

/** Keep only these files of a bundle: the record first, in one step, then
 * the others' text. A file that is back on its computer does not stay on the
 * server because another one of its bundle still waits. */
export function keepLidFiles(directory: string, bundle: LidHandoffBundle, keep: ReadonlySet<string>): void {
  const kept = (file: { path: string }) => keep.has(file.path);
  const next: LidHandoffBundle = { ...bundle, workspaceFiles: bundle.workspaceFiles.filter(kept), ...(bundle.returns ? { returns: bundle.returns.filter(kept) } : {}) };
  writeFileAtomic(join(directory, LID_BUNDLE_FILE), json(next), { mode: 0o600 });
  for (const file of bundle.workspaceFiles) if (!kept(file)) rmSync(workspaceTarget(directory, file.path), { force: true, recursive: Boolean(file.parts) });
}

/** Directories whose resume marker is pending, for the always-on place. */
export function listPendingLidHandoffs(handoffRoot: string): string[] {
  const found: string[] = [];
  for (const computer of namedDirs(handoffRoot)) {
    for (const turn of namedDirs(computer)) {
      try {
        const read = readLidHandoff(turn);
        if (read?.marker.status === "pending") found.push(turn);
      } catch {
        // One unreadable directory does not hide the rest of the inbox.
      }
    }
  }
  found.sort();
  return found;
}

function sameHandoff(marker: LidResumeMarker, bundle: LidHandoffBundle): boolean {
  return marker.writtenAt === bundle.writtenAt
    && marker.turnId === bundle.turnId
    && marker.threadId === bundle.threadId
    && marker.computerId === bundle.computerId
    && marker.person === bundle.person
    && marker.botId === bundle.botId
    && marker.sequence === bundle.sequence;
}

function readWorkspaceFile(directory: string, file: { path: string; bytes: number }, read: ReadText): WorkspaceFile {
  const target = workspaceTarget(directory, file.path);
  try {
    if (!lstatSync(target).isFile()) throw new LidHandoffError("incomplete");
    const text = read(target);
    if (Buffer.byteLength(text, "utf8") !== file.bytes) throw new LidHandoffError("incomplete");
    return { path: file.path, text };
  } catch (error) {
    if (error instanceof LidHandoffError) throw error;
    throw new LidHandoffError("incomplete");
  }
}

function snapshotFiles(files: readonly WorkspaceFile[]): WorkspaceFile[] {
  const seen = new Set<string>();
  const out: WorkspaceFile[] = [];
  for (const file of files) {
    const path = workspaceSegments(file.path).join("/");
    if (typeof file.text !== "string" || file.text.includes("\0")) throw new LidHandoffError("unsafe-path");
    if (seen.has(path)) throw new LidHandoffError("duplicate-path");
    seen.add(path);
    out.push({ path, text: file.text });
  }
  return out;
}

function snapshotJobs(jobs: readonly LidJob[]): LidJob[] {
  return jobs.map((job) => {
    if (!job || typeof job.summary !== "string" || job.summary.includes("\0")) {
      throw new LidHandoffError("unsafe-job");
    }
    return {
      id: assertId(job.id, "unsafe-job"),
      kind: assertId(job.kind, "unsafe-job"),
      summary: job.summary,
    };
  });
}

function assertId(value: string, code: LidHandoffCode = "unsafe-id"): string {
  if (typeof value !== "string" || !ID.test(value)) throw new LidHandoffError(code);
  return value;
}

function workspaceSegments(rel: string): string[] {
  if (typeof rel !== "string" || rel === "" || rel.includes("\0")) throw new LidHandoffError("unsafe-path");
  if (rel.startsWith("/") || rel.startsWith("\\") || /^[A-Za-z]:/.test(rel)) {
    throw new LidHandoffError("unsafe-path");
  }
  const parts = rel.split(/[/\\]/).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.some((part) => !SEGMENT.test(part))) {
    throw new LidHandoffError("unsafe-path");
  }
  return parts;
}

function workspaceTarget(turnDir: string, rel: string): string {
  const workspace = join(turnDir, "workspace");
  const target = join(workspace, ...workspaceSegments(rel));
  // The separator join produced, not a fixed slash: Windows joins with "\".
  const prefix = `${workspace}${sep}`;
  if (!target.startsWith(prefix)) throw new LidHandoffError("unsafe-path");
  return target;
}

function publish(finalDir: string, write: (dir: string) => void): void {
  const parent = dirname(finalDir);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = join(parent, `.${basename(finalDir)}.incoming`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "workspace"), { recursive: true, mode: 0o700 });
  try {
    write(staging);
    swapPublished(finalDir, staging);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function swapPublished(finalDir: string, staging: string): void {
  const backup = `${finalDir}.previous`;
  rmSync(backup, { recursive: true, force: true });
  try {
    if (lstatSync(finalDir).isDirectory()) renameSync(finalDir, backup);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== "ENOENT") throw error;
  }
  try {
    renameSync(staging, finalDir);
  } catch (error) {
    restoreBackup(finalDir, backup);
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
}

function restoreBackup(finalDir: string, backup: string): void {
  try {
    if (lstatSync(finalDir).isDirectory()) return;
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") return;
  }
  try {
    if (lstatSync(backup).isDirectory()) renameSync(backup, finalDir);
  } catch {
    // The caller still reports the publish error.
  }
}

function namedDirs(dir: string): string[] {
  let names: string[];
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (!ID.test(name)) continue;
    const path = join(dir, name);
    try {
      if (lstatSync(path).isDirectory()) out.push(path);
    } catch {
      // Gone between the listing and the stat: not a handoff.
    }
  }
  return out;
}

function readJsonFile(path: string, read: ReadText): unknown | undefined {
  try {
    if (!lstatSync(path).isFile()) throw new LidHandoffError("unsafe-path");
    return JSON.parse(read(path)) as unknown;
  } catch (error) {
    if (error instanceof LidHandoffError) throw error;
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw new LidHandoffError("incomplete");
  }
}

function parseMarker(value: unknown): LidResumeMarker | null {
  const record = asRecord(value);
  if (!record || record.version !== LID_HANDOFF_VERSION || record.reason !== "lid-close" || record.status !== "pending") {
    return null;
  }
  const computerId = idField(record.computerId);
  const turnId = idField(record.turnId);
  const threadId = idField(record.threadId);
  if (!computerId || !turnId || !threadId || typeof record.writtenAt !== "string" || record.writtenAt === "") {
    return null;
  }
  const person = optionalParsedId(record.person);
  const botId = optionalParsedId(record.botId);
  const sequence = optionalParsedSequence(record.sequence);
  if (person === false || botId === false || sequence === false) return null;
  return {
    version: LID_HANDOFF_VERSION,
    status: "pending",
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt: record.writtenAt,
    ...(person ? { person } : {}),
    ...(botId ? { botId } : {}),
    ...(sequence !== undefined ? { sequence } : {}),
  };
}

function parseBundle(value: unknown): LidHandoffBundle | null {
  const record = asRecord(value);
  if (!record || record.version !== LID_HANDOFF_VERSION || record.reason !== "lid-close") return null;
  const computerId = idField(record.computerId);
  const turnId = idField(record.turnId);
  const threadId = idField(record.threadId);
  if (!computerId || !turnId || !threadId || typeof record.writtenAt !== "string" || typeof record.partialResult !== "string") {
    return null;
  }
  if (!Array.isArray(record.jobQueue) || !Array.isArray(record.workspaceFiles)) return null;
  const jobQueue: LidJob[] = [];
  for (const item of record.jobQueue) {
    const job = asRecord(item);
    const id = job ? idField(job.id) : null;
    const kind = job ? idField(job.kind) : null;
    if (!job || !id || !kind || typeof job.summary !== "string") return null;
    jobQueue.push({ id, kind, summary: job.summary });
  }
  const workspaceFiles: Array<{ path: string; bytes: number; parts?: number }> = [];
  for (const item of record.workspaceFiles) {
    const file = asRecord(item);
    if (!file || typeof file.path !== "string" || typeof file.bytes !== "number") return null;
    if (!Number.isInteger(file.bytes) || file.bytes < 0) return null;
    let path: string;
    try {
      path = workspaceSegments(file.path).join("/");
    } catch {
      return null;
    }
    if (path !== file.path) return null;
    const parts = file.parts;
    if (parts !== undefined && (typeof parts !== "number" || !Number.isSafeInteger(parts) || parts < 1 || parts > file.bytes)) return null;
    workspaceFiles.push({ path, bytes: file.bytes, ...(parts ? { parts } : {}) });
  }
  const person = optionalParsedId(record.person);
  const botId = optionalParsedId(record.botId);
  const sequence = optionalParsedSequence(record.sequence);
  const returns = parsedReturns(record.returns, workspaceFiles.map((file) => file.path));
  if (person === false || botId === false || sequence === false || returns === false) return null;
  return {
    version: LID_HANDOFF_VERSION,
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt: record.writtenAt,
    partialResult: record.partialResult,
    jobQueue,
    workspaceFiles,
    ...(person ? { person } : {}),
    ...(botId ? { botId } : {}),
    ...(sequence !== undefined ? { sequence } : {}),
    ...(returns ? { returns } : {}),
  };
}

function idField(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value : null;
}

function optionalId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return assertId(value);
}

/** Absent is fine. Present and not an id is corrupt. */
function optionalParsedId(value: unknown): string | undefined | false {
  if (value === undefined) return undefined;
  return idField(value) ?? false;
}

function optionalSequence(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 1) throw new LidHandoffError("unsafe-id");
  return value;
}

function optionalParsedSequence(value: unknown): number | undefined | false {
  if (value === undefined) return undefined;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : false;
}

/** A path on the person's computer as a bot's write names it: any name the
 * computer takes, so only what no path can hold is refused here. */
function cleanDestination(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && !value.includes("\0");
}

/** One entry per workspace file, each naming a file that is there, once. */
function cleanReturns(value: readonly unknown[], paths: readonly string[]): LidFileReturn[] | null {
  const left = new Set(paths);
  const out: LidFileReturn[] = [];
  for (const item of value) {
    const entry = asRecord(item);
    if (!entry || typeof entry.path !== "string" || !left.delete(entry.path) || !cleanDestination(entry.to)) return null;
    if (entry.workingDirectory !== undefined && !cleanDestination(entry.workingDirectory)) return null;
    if (entry.encoding !== undefined && entry.encoding !== "base64") return null;
    if (entry.sent !== undefined && entry.sent !== true) return null;
    if (entry.startedBy !== undefined && !isTurnStart(entry.startedBy)) return null;
    out.push({ path: entry.path, to: entry.to, ...(entry.workingDirectory ? { workingDirectory: entry.workingDirectory } : {}), ...(entry.startedBy ? { startedBy: entry.startedBy } : {}), ...(entry.encoding ? { encoding: "base64" as const } : {}), ...(entry.sent ? { sent: true as const } : {}) });
  }
  return left.size === 0 ? out : null;
}

function optionalReturns(returns: readonly LidFileReturn[] | undefined, paths: readonly string[]): LidFileReturn[] | undefined {
  if (returns === undefined) return undefined;
  const clean = cleanReturns(returns, paths);
  if (!clean) throw new LidHandoffError("unsafe-path");
  return clean;
}

function parsedReturns(value: unknown, paths: readonly string[]): LidFileReturn[] | undefined | false {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? cleanReturns(value, paths) ?? false : false;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
